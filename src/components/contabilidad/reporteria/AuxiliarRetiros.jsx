import React, { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Plus, Loader2 } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { toast } from '@/components/ui/use-toast';
import { useAuth } from '@/hooks/useAuth';
import { hoyChile } from '@/lib/hoyChile';
import { crearRetiroApi, eliminarRetiroApi } from '@/services/reporteriaService';
import {
  useReporte, Cargando, ErrorReporte, Panel, Kpi, Tabla, Pestanas, Buscador, BotonExcel, BotonPrimario, CuadreMayor,
  useFiltro, exportarExcel, formatCLP, formatFecha, mostrarRut, Campo, claseInput,
} from './comunes';

const VACIO = { fecha: hoyChile(), rutSocio: '', nombreSocio: '', tipo: 'retiro', monto: '', medioPago: 'transferencia', glosa: '' };

// Libro auxiliar de RETIROS de los socios o del dueño (1111-01 retiros,
// 1111-02 retiros para reinversión). Se cuadra por ejercicio.
const AuxiliarRetiros = ({ empresaId, rango }) => {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [vista, setVista] = useState('socio');
  const [abierto, setAbierto] = useState(false);
  const [form, setForm] = useState(VACIO);
  const [guardando, setGuardando] = useState(false);
  const { data, isLoading, error } = useReporte('retiros', empresaId, rango);
  const [retiros, q, setQ] = useFiltro(data?.retiros, ['rut', 'nombre', 'glosa']);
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
  const anio = data.corte.slice(0, 4);

  const excel = () => exportarExcel(`Retiros_${data.desde}_${data.corte}`, [
    { nombre: 'Por socio', filas: data.porSocio.map((s) => ({ RUT: s.rut, Socio: s.nombre, 'Período': s.periodo, [`Ejercicio ${anio}`]: s.ejercicio, Retiros: s.retiro, Reinversión: s.reinversion, Histórico: s.historico })) },
    { nombre: 'Retiros', filas: data.retiros.map((r) => ({ Fecha: r.fecha, RUT: r.rut, Socio: r.nombre, Tipo: r.tipo, Monto: r.monto, Medio: r.medioPago, Glosa: r.glosa || '', Comprobante: r.numeroAsiento || '', 'Registrado por': r.creadoPor || '' })) },
  ]);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Kpi label="Retiros del período" valor={formatCLP(t.periodo)} sub={`${t.cantidad} ${t.cantidad === 1 ? 'retiro' : 'retiros'}`} tono="violeta" />
        <Kpi label={`Retiros ejercicio ${anio}`} valor={formatCLP(t.ejercicio)} />
        <Kpi label="Socios con retiros" valor={data.porSocio.length} />
        <Kpi label="Mayor retiro del período" valor={formatCLP(Math.max(0, ...data.retiros.map((r) => r.monto)))} />
      </div>
      <CuadreMayor cuadre={data.cuadre} explicacion="Cada retiro registrado aquí ya deja su asiento (Debe 1111-01 o 1111-02 · Haber Caja/Banco). Si hay diferencia, en 1111 hay asientos manuales sin retiro en este libro." />

      <Panel titulo="Libro auxiliar de retiros" subtitulo={`${data.empresa} · ${formatFecha(data.desde)} al ${formatFecha(data.corte)}`}
        acciones={<>
          <Pestanas valor={vista} onChange={setVista} opciones={[
            { id: 'socio', label: 'Por socio', n: data.porSocio.length },
            { id: 'detalle', label: 'Retiros', n: data.retiros.length },
          ]} />
          {vista === 'detalle' && <Buscador valor={q} onChange={setQ} />}
          <BotonExcel onClick={excel} />
          <BotonPrimario onClick={() => setAbierto(true)}><Plus className="h-3.5 w-3.5" /> Registrar retiro</BotonPrimario>
        </>}>
        {vista === 'socio' && (
          <Tabla filas={data.porSocio} vacio="No hay retiros registrados." columnas={[
            { key: 'rut', label: 'RUT', fmt: (v) => <span className="font-mono whitespace-nowrap">{mostrarRut(v)}</span> },
            { key: 'nombre', label: 'Socio', className: 'font-bold text-slate-900' },
            { key: 'periodo', label: 'Período', align: 'right', fmt: formatCLP, total: true },
            { key: 'retiro', label: `Retiros ${anio}`, align: 'right', fmt: formatCLP, total: true },
            { key: 'reinversion', label: `Reinversión ${anio}`, align: 'right', fmt: formatCLP, total: true },
            { key: 'ejercicio', label: `Ejercicio ${anio}`, align: 'right', fmt: (v) => <b>{formatCLP(v)}</b>, total: true },
            { key: 'historico', label: 'Histórico', align: 'right', fmt: formatCLP, total: true },
          ]} />
        )}
        {vista === 'detalle' && (
          <Tabla filas={retiros} maxAlto="60vh" vacio="No hay retiros en el período." columnas={[
            { key: 'fecha', label: 'Fecha', fmt: formatFecha },
            { key: 'rut', label: 'RUT', fmt: (v) => <span className="font-mono whitespace-nowrap">{mostrarRut(v)}</span> },
            { key: 'nombre', label: 'Socio', className: 'font-bold text-slate-900' },
            { key: 'tipo', label: 'Tipo', fmt: (v) => (v === 'reinversion' ? 'Reinversión (1111-02)' : 'Retiro (1111-01)') },
            { key: 'medioPago', label: 'Medio', fmt: (v) => <span className="capitalize">{v}</span> },
            { key: 'glosa', label: 'Glosa' },
            { key: 'monto', label: 'Monto', align: 'right', fmt: (v) => <b>{formatCLP(v)}</b>, total: true },
            { key: 'numeroAsiento', label: 'Asiento', align: 'center', fmt: (v) => (v ? <span className="font-mono whitespace-nowrap">N° {v}</span> : '—') },
            { key: 'acc', label: '', align: 'right', fmt: (_, r) => (
              <button type="button" className="text-[10px] text-slate-400 hover:text-red-600 underline"
                onClick={() => { if (window.confirm(`¿Eliminar el retiro de ${formatCLP(r.monto)} del ${formatFecha(r.fecha)}? Se borra también su asiento.`)) ejecutar(() => eliminarRetiroApi(user.sessionId, empresaId, r.id), 'Retiro eliminado'); }}>eliminar</button>) },
          ]} />
        )}
      </Panel>

      <Dialog open={abierto} onOpenChange={setAbierto}>
        <DialogContent className="sm:max-w-[520px] bg-white border-[#efe8dd] text-slate-700">
          <DialogHeader><DialogTitle>Registrar retiro de socio</DialogTitle></DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            <Campo label="Fecha"><input type="date" className={claseInput} value={form.fecha} onChange={(e) => setForm({ ...form, fecha: e.target.value })} /></Campo>
            <Campo label="Monto"><input inputMode="numeric" className={claseInput} value={form.monto} onChange={(e) => setForm({ ...form, monto: e.target.value.replace(/\D/g, '') })} /></Campo>
            <Campo label="RUT socio"><input className={claseInput} placeholder="12.345.678-9" value={form.rutSocio} onChange={(e) => setForm({ ...form, rutSocio: e.target.value })} /></Campo>
            <Campo label="Nombre socio"><input className={claseInput} value={form.nombreSocio} onChange={(e) => setForm({ ...form, nombreSocio: e.target.value })} /></Campo>
            <Campo label="Tipo">
              <select className={claseInput} value={form.tipo} onChange={(e) => setForm({ ...form, tipo: e.target.value })}>
                <option value="retiro">Retiro (1111-01)</option>
                <option value="reinversion">Retiro para reinversión (1111-02)</option>
              </select>
            </Campo>
            <Campo label="Medio de pago">
              <select className={claseInput} value={form.medioPago} onChange={(e) => setForm({ ...form, medioPago: e.target.value })}>
                {['transferencia', 'efectivo', 'cheque', 'tarjeta', 'otro'].map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
            </Campo>
            <div className="col-span-2"><Campo label="Glosa"><input className={claseInput} value={form.glosa} onChange={(e) => setForm({ ...form, glosa: e.target.value })} /></Campo></div>
          </div>
          <DialogFooter>
            <BotonPrimario disabled={guardando || !form.monto || !form.rutSocio || !form.nombreSocio}
              onClick={() => ejecutar(() => crearRetiroApi(user.sessionId, empresaId, form), 'Retiro registrado', () => { setAbierto(false); setForm(VACIO); })}>
              {guardando ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />} Guardar
            </BotonPrimario>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default AuxiliarRetiros;
