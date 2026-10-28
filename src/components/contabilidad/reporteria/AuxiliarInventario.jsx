import React, { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Plus, Loader2, AlertTriangle, ArrowLeft } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { toast } from '@/components/ui/use-toast';
import { useAuth } from '@/hooks/useAuth';
import { hoyChile } from '@/lib/hoyChile';
import { crearProductoApi, crearMovInventarioApi, eliminarMovInventarioApi } from '@/services/reporteriaService';
import {
  useReporte, Cargando, ErrorReporte, Panel, Kpi, Tabla, Buscador, BotonExcel, BotonPrimario, CuadreMayor,
  useFiltro, exportarExcel, formatCLP, formatNum, formatFecha, Campo, claseInput,
} from './comunes';

const MOV_VACIO = { fecha: hoyChile(), tipo: 'entrada', cantidad: '', costoUnitario: '', documento: '', glosa: '' };

// Libro auxiliar de EXISTENCIAS / MERCADERÍAS: maestro de productos y kardex a
// costo promedio ponderado. La suma de los saldos valorizados es la 1109.
const AuxiliarInventario = ({ empresaId, rango }) => {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [selId, setSelId] = useState(null);
  const [nuevo, setNuevo] = useState(null);
  const [mov, setMov] = useState(MOV_VACIO);
  const [guardando, setGuardando] = useState(false);
  const { data, isLoading, error } = useReporte('inventario', empresaId, rango);
  const [productos, q, setQ] = useFiltro(data?.productos, ['codigo', 'descripcion']);
  const refrescar = () => qc.invalidateQueries({ queryKey: ['reporteria'] });

  const ejecutar = async (fn, ok, despues) => {
    setGuardando(true);
    try { await fn(); toast({ title: ok }); despues?.(); refrescar(); }
    catch (e) { toast({ title: 'No se pudo', description: e.message, variant: 'destructive' }); }
    finally { setGuardando(false); }
  };

  if (isLoading) return <Cargando />;
  if (error) return <ErrorReporte error={error} />;
  const t = data.totales;
  const sel = data.productos.find((p) => p.id === selId);

  const excel = () => exportarExcel(`Inventario_al_${data.corte}`, [
    { nombre: 'Existencias', filas: data.productos.map((p) => ({ Código: p.codigo, Producto: p.descripcion, Unidad: p.unidad, Cantidad: p.cantidad, 'Costo promedio': p.costoPromedio, 'Valor': p.valor, 'Entradas período': p.entradasPeriodo, 'Salidas período': p.salidasPeriodo, 'Costo de venta período': p.costoVentaPeriodo, 'Stock negativo': p.stockNegativo ? 'Sí' : '' })) },
    ...data.productos.filter((p) => p.kardex.length).slice(0, 50).map((p) => ({
      nombre: `Kardex ${p.codigo}`,
      filas: p.kardex.map((k) => ({ Fecha: k.fecha, Tipo: k.tipo, Documento: k.documento, Entrada: k.entrada, Salida: k.salida, 'Costo unitario': k.costoUnitario, 'Valor movimiento': k.valorMovimiento, 'Saldo cantidad': k.saldoCantidad, 'Saldo valor': k.saldoValor, 'Costo promedio': k.costoPromedio })),
    })),
  ]);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Kpi label="Existencias valorizadas" valor={formatCLP(t.valor)} sub={`al ${formatFecha(data.corte)}`} tono="verde" />
        <Kpi label="Productos" valor={t.productos} />
        <Kpi label="Costo de venta del período" valor={formatCLP(t.costoVentaPeriodo)} sub="salidas al costo promedio" />
        <Kpi label="Con stock negativo" valor={t.conStockNegativo} tono={t.conStockNegativo ? 'rojo' : 'slate'} sub={t.conStockNegativo ? 'salidas sin entrada previa' : 'sin observaciones'} />
      </div>
      <CuadreMayor cuadre={data.cuadre} explicacion="El kardex no genera asientos: las compras de mercadería deben ir a 1109-01 y el costo de venta a resultados para que cuadre." />

      {!sel && (
        <Panel titulo="Libro auxiliar de existencias" subtitulo={`${data.empresa} · costo promedio ponderado · haz clic en un producto para ver su kardex`}
          acciones={<>
            <Buscador valor={q} onChange={setQ} placeholder="Buscar código o producto…" />
            <BotonExcel onClick={excel} />
            <BotonPrimario onClick={() => setNuevo({ codigo: '', descripcion: '', unidad: 'UN' })}><Plus className="h-3.5 w-3.5" /> Nuevo producto</BotonPrimario>
          </>}>
          <Tabla filas={productos} maxAlto="60vh" onFila={(p) => { setSelId(p.id); setMov(MOV_VACIO); }}
            vacio="No hay productos. Crea el primero con «Nuevo producto»." columnas={[
              { key: 'codigo', label: 'Código', fmt: (v) => <span className="font-mono font-bold">{v}</span> },
              { key: 'descripcion', label: 'Producto', className: 'font-bold text-slate-900', fmt: (v, p) => <span>{v}{p.stockNegativo && <AlertTriangle className="inline h-3.5 w-3.5 ml-1 text-red-600" aria-label="stock negativo" />}</span> },
              { key: 'unidad', label: 'Unidad' },
              { key: 'entradasPeriodo', label: 'Entradas', align: 'right', fmt: (v) => formatNum(v, 3) },
              { key: 'salidasPeriodo', label: 'Salidas', align: 'right', fmt: (v) => formatNum(v, 3) },
              { key: 'cantidad', label: 'Saldo', align: 'right', fmt: (v) => <b>{formatNum(v, 3)}</b> },
              { key: 'costoPromedio', label: 'Costo prom.', align: 'right', fmt: (v) => formatCLP(v) },
              { key: 'costoVentaPeriodo', label: 'Costo venta', align: 'right', fmt: formatCLP, total: true },
              { key: 'valor', label: 'Valor', align: 'right', fmt: (v) => <b>{formatCLP(v)}</b>, total: true },
            ]} />
        </Panel>
      )}

      {sel && (
        <Panel titulo={`Kardex · ${sel.codigo} ${sel.descripcion}`} subtitulo={`Saldo ${formatNum(sel.cantidad, 3)} ${sel.unidad} · costo promedio ${formatCLP(sel.costoPromedio)} · valor ${formatCLP(sel.valor)}`}
          acciones={<button type="button" onClick={() => setSelId(null)} className="flex items-center gap-1 text-[10px] font-black uppercase tracking-widest text-slate-500 hover:text-slate-900"><ArrowLeft className="h-3.5 w-3.5" /> Volver</button>}>
          <div className="p-4 border-b border-[#efe8dd] grid grid-cols-2 md:grid-cols-6 gap-2 items-end">
            <Campo label="Fecha"><input type="date" className={claseInput} value={mov.fecha} onChange={(e) => setMov({ ...mov, fecha: e.target.value })} /></Campo>
            <Campo label="Tipo">
              <select className={claseInput} value={mov.tipo} onChange={(e) => setMov({ ...mov, tipo: e.target.value })}>
                <option value="entrada">Entrada (compra)</option>
                <option value="salida">Salida (venta/consumo)</option>
                <option value="ajuste">Ajuste (+/−)</option>
              </select>
            </Campo>
            <Campo label="Cantidad"><input inputMode="decimal" className={claseInput} value={mov.cantidad} onChange={(e) => setMov({ ...mov, cantidad: e.target.value })} /></Campo>
            <Campo label="Costo unit. neto">
              <input inputMode="decimal" className={claseInput} disabled={mov.tipo !== 'entrada'} placeholder={mov.tipo !== 'entrada' ? 'al promedio' : ''}
                value={mov.tipo === 'entrada' ? mov.costoUnitario : ''} onChange={(e) => setMov({ ...mov, costoUnitario: e.target.value })} />
            </Campo>
            <Campo label="Documento"><input className={claseInput} placeholder="FC 1520" value={mov.documento} onChange={(e) => setMov({ ...mov, documento: e.target.value })} /></Campo>
            <BotonPrimario disabled={guardando || !mov.cantidad || (mov.tipo === 'entrada' && mov.costoUnitario === '')}
              onClick={() => ejecutar(() => crearMovInventarioApi(user.sessionId, empresaId, sel.id, {
                ...mov, cantidad: Number(String(mov.cantidad).replace(',', '.')),
                costoUnitario: mov.tipo === 'entrada' ? Number(String(mov.costoUnitario).replace(',', '.')) : null,
              }), 'Movimiento registrado', () => setMov({ ...MOV_VACIO, fecha: mov.fecha, tipo: mov.tipo }))}>
              {guardando ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />} Registrar
            </BotonPrimario>
          </div>
          <Tabla filas={[...sel.kardex].reverse()} maxAlto="55vh" minWidth={1100} vacio="Sin movimientos." filaClase={(k) => (k.saldoCantidad < 0 ? 'bg-red-50' : '')} columnas={[
            { key: 'fecha', label: 'Fecha', fmt: formatFecha },
            { key: 'tipo', label: 'Tipo', fmt: (v) => <span className="capitalize">{v}</span> },
            { key: 'documento', label: 'Documento' },
            { key: 'entrada', label: 'Entrada', align: 'right', fmt: (v) => (v ? formatNum(v, 3) : '—') },
            { key: 'salida', label: 'Salida', align: 'right', fmt: (v) => (v ? formatNum(v, 3) : '—') },
            { key: 'costoUnitario', label: 'Costo unit.', align: 'right', fmt: formatCLP },
            { key: 'valorMovimiento', label: 'Valor mov.', align: 'right', fmt: formatCLP },
            { key: 'saldoCantidad', label: 'Saldo cant.', align: 'right', fmt: (v) => <b>{formatNum(v, 3)}</b> },
            { key: 'costoPromedio', label: 'CPP', align: 'right', fmt: formatCLP },
            { key: 'saldoValor', label: 'Saldo valor', align: 'right', fmt: (v) => <b>{formatCLP(v)}</b> },
            { key: 'acc', label: '', align: 'right', fmt: (_, k) => (
              <button type="button" className="text-[10px] text-slate-400 hover:text-red-600 underline"
                onClick={() => { if (window.confirm('¿Eliminar este movimiento? El costo promedio de los siguientes se recalcula.')) ejecutar(() => eliminarMovInventarioApi(user.sessionId, empresaId, k.id), 'Movimiento eliminado'); }}>eliminar</button>) },
          ]} />
        </Panel>
      )}

      <Dialog open={!!nuevo} onOpenChange={(o) => !o && setNuevo(null)}>
        <DialogContent className="sm:max-w-[460px] bg-white border-[#efe8dd] text-slate-700">
          <DialogHeader><DialogTitle>Nuevo producto</DialogTitle></DialogHeader>
          {nuevo && (
            <div className="grid grid-cols-3 gap-3">
              <Campo label="Código"><input className={claseInput} value={nuevo.codigo} onChange={(e) => setNuevo({ ...nuevo, codigo: e.target.value })} /></Campo>
              <div className="col-span-2"><Campo label="Descripción"><input className={claseInput} value={nuevo.descripcion} onChange={(e) => setNuevo({ ...nuevo, descripcion: e.target.value })} /></Campo></div>
              <Campo label="Unidad">
                <select className={claseInput} value={nuevo.unidad} onChange={(e) => setNuevo({ ...nuevo, unidad: e.target.value })}>
                  {['UN', 'KG', 'LT', 'MT', 'M2', 'CJ', 'PAQ'].map((u) => <option key={u}>{u}</option>)}
                </select>
              </Campo>
            </div>
          )}
          <DialogFooter>
            <BotonPrimario disabled={guardando || !nuevo?.codigo || !nuevo?.descripcion}
              onClick={() => ejecutar(() => crearProductoApi(user.sessionId, empresaId, nuevo), 'Producto creado', () => setNuevo(null))}>
              Guardar
            </BotonPrimario>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default AuxiliarInventario;
