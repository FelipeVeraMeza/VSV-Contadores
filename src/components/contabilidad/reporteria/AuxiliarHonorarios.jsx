import React, { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Plus, Loader2 } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { toast } from '@/components/ui/use-toast';
import { useAuth } from '@/hooks/useAuth';
import { hoyChile } from '@/lib/hoyChile';
import { crearHonorarioApi, editarHonorarioApi } from '@/services/reporteriaService';
import {
  useReporte, Cargando, ErrorReporte, Panel, Kpi, Tabla, Pestanas, Buscador, BotonExcel, BotonPrimario, CuadreMayor,
  useFiltro, exportarExcel, formatCLP, formatNum, formatFecha, formatMes, mostrarRut, Campo, claseInput,
} from './comunes';

const VACIO = { fecha: hoyChile(), folio: '', tipo: 'BHE', rutPrestador: '', nombrePrestador: '', descripcion: '', montoBruto: '', fechaPago: '', medioPago: 'transferencia' };
const MEDIOS = ['transferencia', 'efectivo', 'cheque', 'tarjeta', 'otro'];

const SelectorMedio = ({ valor, onChange }) => (
  <select className={claseInput} value={valor} onChange={(e) => onChange(e.target.value)}>
    {MEDIOS.map((m) => <option key={m} value={m}>{m}</option>)}
  </select>
);

// Libro auxiliar de HONORARIOS: boletas recibidas (BHE) y las de terceros que
// emite la propia empresa (BTE). La retención va al F29 (código 151); lo líquido
// impago es la cuenta 2105-04. Registrar la boleta y pagarla dejan cada uno su
// asiento (el servidor los crea junto con el registro).
const AuxiliarHonorarios = ({ empresaId, rango }) => {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [vista, setVista] = useState('boletas');
  const [abierto, setAbierto] = useState(false);
  const [form, setForm] = useState(VACIO);
  const [guardando, setGuardando] = useState(false);
  const [pagando, setPagando] = useState(null); // { boleta, fecha, medio }
  const { data, isLoading, error } = useReporte('honorarios', empresaId, rango);
  const [boletas, q, setQ] = useFiltro(data?.boletas, ['rut', 'nombre', 'folio']);

  const refrescar = () => qc.invalidateQueries({ queryKey: ['reporteria'] });
  const guardar = async () => {
    setGuardando(true);
    try {
      const res = await crearHonorarioApi(user.sessionId, empresaId, { ...form, fechaPago: form.fechaPago || null });
      const d = await res.json();
      toast({ title: `Boleta registrada · comprobante N° ${d.numeroAsiento}`, description: `Retención ${formatNum(d.tasa, 2)}%: ${formatCLP(d.retencion)} · líquido ${formatCLP(d.liquido)}` });
      setAbierto(false); setForm(VACIO); refrescar();
    } catch (e) { toast({ title: 'No se guardó', description: e.message, variant: 'destructive' }); }
    finally { setGuardando(false); }
  };
  const accion = async (b, cambio, ok) => {
    setGuardando(true);
    try { await editarHonorarioApi(user.sessionId, empresaId, b.id, cambio); toast({ title: ok }); setPagando(null); refrescar(); }
    catch (e) { toast({ title: 'No se pudo', description: e.message, variant: 'destructive' }); }
    finally { setGuardando(false); }
  };

  if (isLoading) return <Cargando />;
  if (error) return <ErrorReporte error={error} />;
  const t = data.totales;
  const enPeriodo = boletas.filter((b) => b.fecha >= data.desde && b.fecha <= data.hasta);

  const excel = () => exportarExcel(`Auxiliar_honorarios_${data.desde}_${data.hasta}`, [
    { nombre: 'Boletas', filas: data.boletas.filter((b) => b.fecha >= data.desde && b.fecha <= data.hasta).map((b) => ({ Fecha: b.fecha, Tipo: b.tipo, Folio: Number(b.folio), RUT: b.rut, Prestador: b.nombre, Bruto: b.bruto, 'Tasa %': b.tasa, Retención: b.retencion, Líquido: b.liquido, 'Fecha pago': b.fechaPago || '', 'Medio de pago': b.medioPago || '', 'Comprobante': b.numeroAsiento || '', 'Comprobante pago': b.numeroAsientoPago || '', Anulada: b.anulada ? 'Sí' : '' })) },
    { nombre: 'Por prestador', filas: data.porRut.map((f) => ({ RUT: f.rut, Prestador: f.nombre, Boletas: f.boletas, Bruto: f.bruto, Retención: f.retencion, Líquido: f.liquido, 'Por pagar': f.porPagar })) },
    { nombre: 'Por mes (F29 cód. 151)', filas: data.porMes.map((m) => ({ Mes: m.mes, Boletas: m.boletas, Bruto: m.bruto, Retención: m.retencion, Líquido: m.liquido })) },
  ]);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Kpi label="Honorarios brutos" valor={formatCLP(t.bruto)} sub={`${t.boletas} ${t.boletas === 1 ? 'boleta' : 'boletas'} en el período`} tono="verde" />
        <Kpi label="Retención (F29 cód. 151)" valor={formatCLP(t.retencion)} />
        <Kpi label="Líquido de las boletas" valor={formatCLP(t.liquido)} sub="bruto menos retención" />
        <Kpi label="Por pagar al corte" valor={formatCLP(t.porPagar)} tono={t.porPagar > 0 ? 'ambar' : 'slate'} />
      </div>
      <CuadreMayor cuadre={data.cuadre} explicacion="Cada boleta registrada aquí ya deja su asiento. Si hay diferencia, en 2105-04 hay asientos manuales sin boleta en este libro, o movimientos de otra fecha de corte." />

      <Panel titulo="Libro auxiliar de honorarios" subtitulo={`${data.empresa} · ${formatFecha(data.desde)} al ${formatFecha(data.hasta)}`}
        acciones={<>
          <Pestanas valor={vista} onChange={setVista} opciones={[
            { id: 'boletas', label: 'Boletas', n: enPeriodo.length },
            { id: 'rut', label: 'Por prestador', n: data.porRut.length },
            { id: 'mes', label: 'Por mes', n: data.porMes.length },
          ]} />
          {vista === 'boletas' && <Buscador valor={q} onChange={setQ} />}
          <BotonExcel onClick={excel} />
          <BotonPrimario onClick={() => setAbierto(true)}><Plus className="h-3.5 w-3.5" /> Registrar boleta</BotonPrimario>
        </>}>
        {vista === 'boletas' && (
          <Tabla filas={enPeriodo} maxAlto="60vh" minWidth={1000} filaClase={(b) => (b.anulada ? 'line-through text-slate-400' : '')}
            vacio="No hay boletas de honorarios registradas en el período." columnas={[
              { key: 'fecha', label: 'Fecha', fmt: formatFecha },
              { key: 'tipo', label: 'Tipo' },
              { key: 'folio', label: 'Folio', align: 'right', fmt: (v) => <span className="font-mono">{v}</span> },
              { key: 'rut', label: 'RUT', fmt: (v) => <span className="font-mono whitespace-nowrap">{mostrarRut(v)}</span> },
              { key: 'nombre', label: 'Prestador', className: 'font-bold text-slate-900' },
              { key: 'bruto', label: 'Bruto', align: 'right', fmt: formatCLP, total: (l) => formatCLP(l.filter((b) => !b.anulada).reduce((s, b) => s + b.bruto, 0)) },
              { key: 'tasa', label: 'Tasa', align: 'right', fmt: (v) => `${formatNum(v, 2)}%` },
              { key: 'retencion', label: 'Retención', align: 'right', fmt: formatCLP, total: (l) => formatCLP(l.filter((b) => !b.anulada).reduce((s, b) => s + b.retencion, 0)) },
              { key: 'liquido', label: 'Líquido', align: 'right', fmt: (v) => <b>{formatCLP(v)}</b>, total: (l) => formatCLP(l.filter((b) => !b.anulada).reduce((s, b) => s + b.liquido, 0)) },
              { key: 'fechaPago', label: 'Pago', align: 'center', fmt: (v, b) => (b.anulada ? 'anulada'
                : v ? <span className="whitespace-nowrap">{formatFecha(v)}<span className="block text-[10px] text-slate-400">{b.medioPago || ''}</span></span>
                : <button type="button" className="text-emerald-700 font-bold underline" onClick={() => setPagando({ boleta: b, fecha: hoyChile(), medio: 'transferencia' })}>marcar pagada</button>) },
              { key: 'numeroAsiento', label: 'Asiento', align: 'center', fmt: (v, b) => (v
                ? <span className="font-mono whitespace-nowrap">N° {v}{b.numeroAsientoPago ? ` · ${b.numeroAsientoPago}` : ''}</span>
                : '—') },
              { key: 'acc', label: '', align: 'right', fmt: (_, b) => (b.fechaPago && !b.anulada
                ? <button type="button" className="text-[10px] text-slate-400 hover:text-red-600 underline"
                    onClick={() => { if (window.confirm(`¿Quitar el pago de la boleta ${b.folio}? Se borra también su asiento de pago.`)) accion(b, { fechaPago: null }, 'Pago quitado'); }}>quitar pago</button>
                : <button type="button" className="text-[10px] text-slate-400 hover:text-red-600 underline"
                    onClick={() => accion(b, { anulada: !b.anulada }, b.anulada ? 'Boleta restituida' : 'Boleta anulada')}>{b.anulada ? 'restituir' : 'anular'}</button>) },
            ]} />
        )}
        {vista === 'rut' && (
          <Tabla filas={data.porRut} columnas={[
            { key: 'rut', label: 'RUT', fmt: (v) => <span className="font-mono whitespace-nowrap">{mostrarRut(v)}</span> },
            { key: 'nombre', label: 'Prestador', className: 'font-bold text-slate-900' },
            { key: 'boletas', label: 'Boletas', align: 'right', total: true },
            { key: 'bruto', label: 'Bruto', align: 'right', fmt: formatCLP, total: true },
            { key: 'retencion', label: 'Retención', align: 'right', fmt: formatCLP, total: true },
            { key: 'liquido', label: 'Líquido', align: 'right', fmt: formatCLP, total: true },
            { key: 'porPagar', label: 'Por pagar', align: 'right', fmt: (v) => <b>{formatCLP(v)}</b>, total: true },
          ]} />
        )}
        {vista === 'mes' && (
          <Tabla filas={data.porMes} columnas={[
            { key: 'mes', label: 'Mes', fmt: (v) => <b className="capitalize">{formatMes(v)}</b> },
            { key: 'boletas', label: 'Boletas', align: 'right', total: true },
            { key: 'bruto', label: 'Bruto', align: 'right', fmt: formatCLP, total: true },
            { key: 'retencion', label: 'Retención (F29 151)', align: 'right', fmt: (v) => <b>{formatCLP(v)}</b>, total: true },
            { key: 'liquido', label: 'Líquido', align: 'right', fmt: formatCLP, total: true },
          ]} />
        )}
      </Panel>

      <Dialog open={abierto} onOpenChange={setAbierto}>
        <DialogContent className="sm:max-w-[560px] bg-white border-[#efe8dd] text-slate-700">
          <DialogHeader><DialogTitle>Registrar boleta de honorarios</DialogTitle></DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            <Campo label="Fecha"><input type="date" className={claseInput} value={form.fecha} onChange={(e) => setForm({ ...form, fecha: e.target.value })} /></Campo>
            <Campo label="Tipo">
              <select className={claseInput} value={form.tipo} onChange={(e) => setForm({ ...form, tipo: e.target.value })}>
                <option value="BHE">BHE · la emite el prestador</option>
                <option value="BTE">BTE · de terceros (la emite la empresa)</option>
              </select>
            </Campo>
            <Campo label="Folio"><input inputMode="numeric" className={claseInput} value={form.folio} onChange={(e) => setForm({ ...form, folio: e.target.value.replace(/\D/g, '') })} /></Campo>
            <Campo label="Monto bruto"><input inputMode="numeric" className={claseInput} value={form.montoBruto} onChange={(e) => setForm({ ...form, montoBruto: e.target.value.replace(/\D/g, '') })} /></Campo>
            <Campo label="RUT prestador"><input className={claseInput} placeholder="12.345.678-9" value={form.rutPrestador} onChange={(e) => setForm({ ...form, rutPrestador: e.target.value })} /></Campo>
            <Campo label="Nombre prestador"><input className={claseInput} value={form.nombrePrestador} onChange={(e) => setForm({ ...form, nombrePrestador: e.target.value })} /></Campo>
            <div className="col-span-2"><Campo label="Descripción del servicio"><input className={claseInput} value={form.descripcion} onChange={(e) => setForm({ ...form, descripcion: e.target.value })} /></Campo></div>
            <Campo label="Fecha de pago (opcional)" ayuda="Vacía = queda por pagar."><input type="date" className={claseInput} value={form.fechaPago} onChange={(e) => setForm({ ...form, fechaPago: e.target.value })} /></Campo>
            {form.fechaPago
              ? <Campo label="Medio de pago" ayuda="Efectivo va a Caja; el resto, a Banco."><SelectorMedio valor={form.medioPago} onChange={(medioPago) => setForm({ ...form, medioPago })} /></Campo>
              : <span />}
            <p className="col-span-2 text-[11px] text-slate-500">La retención se calcula con la tasa del año de la boleta. Al guardar se crea el asiento: Debe 4201-02 · Haber 2108-04 (retención) y 2105-04 (líquido).</p>
          </div>
          <DialogFooter>
            <BotonPrimario onClick={guardar} disabled={guardando || !form.folio || !form.montoBruto || !form.rutPrestador || !form.nombrePrestador}>
              {guardando ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />} Guardar
            </BotonPrimario>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!pagando} onOpenChange={(o) => !o && setPagando(null)}>
        <DialogContent className="sm:max-w-[440px] bg-white border-[#efe8dd] text-slate-700">
          <DialogHeader><DialogTitle>Pagar boleta {pagando?.boleta.folio}</DialogTitle></DialogHeader>
          {pagando && (
            <div className="space-y-3">
              <p className="text-sm">{pagando.boleta.nombre} · líquido <b>{formatCLP(pagando.boleta.liquido)}</b></p>
              <div className="grid grid-cols-2 gap-3">
                <Campo label="Fecha de pago"><input type="date" className={claseInput} min={pagando.boleta.fecha} value={pagando.fecha} onChange={(e) => setPagando({ ...pagando, fecha: e.target.value })} /></Campo>
                <Campo label="Medio de pago"><SelectorMedio valor={pagando.medio} onChange={(medio) => setPagando({ ...pagando, medio })} /></Campo>
              </div>
              <p className="text-[11px] text-slate-500">Se crea el asiento: Debe 2105-04 · Haber {pagando.medio === 'efectivo' ? 'Caja (1101-01)' : 'Banco (1101-02)'}. La retención no se paga aquí: se salda con el F29.</p>
            </div>
          )}
          <DialogFooter>
            <BotonPrimario disabled={guardando || !pagando?.fecha}
              onClick={() => accion(pagando.boleta, { fechaPago: pagando.fecha, medioPago: pagando.medio }, 'Boleta pagada')}>
              {guardando ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />} Registrar pago
            </BotonPrimario>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default AuxiliarHonorarios;
