import React, { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Plus, Loader2 } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { toast } from '@/components/ui/use-toast';
import { useAuth } from '@/hooks/useAuth';
import { hoyChile } from '@/lib/hoyChile';
import { crearActivoApi, bajaActivoApi, eliminarActivoApi } from '@/services/reporteriaService';
import {
  useReporte, Cargando, ErrorReporte, Panel, Kpi, Tabla, Pestanas, Buscador, BotonExcel, BotonPrimario, CuadreMayor,
  useFiltro, exportarExcel, formatCLP, formatFecha, Campo, claseInput,
} from './comunes';

const CUENTAS = [
  { id: '1202-01', label: '1202-01 Bienes raíces' },
  { id: '1204-01', label: '1204-01 Vehículos' },
  { id: '1205-01', label: '1205-01 Maquinarias' },
  { id: '1209-01', label: '1209-01 Muebles, útiles e instalaciones' },
  { id: '1209-02', label: '1209-02 Herramientas y enseres' },
];

// Vidas útiles NORMALES de referencia (tabla del SII, Res. Ex. 43/2002). Son
// una sugerencia: la que vale es la que corresponda al bien concreto.
const VIDAS = [
  { label: 'Vehículos motorizados', anios: 7, cuenta: '1204-01' },
  { label: 'Camiones de uso general', anios: 7, cuenta: '1204-01' },
  { label: 'Maquinarias y equipos en general', anios: 15, cuenta: '1205-01' },
  { label: 'Equipos computacionales', anios: 6, cuenta: '1209-01' },
  { label: 'Muebles y enseres', anios: 7, cuenta: '1209-01' },
  { label: 'Herramientas pesadas', anios: 8, cuenta: '1209-02' },
  { label: 'Herramientas livianas', anios: 3, cuenta: '1209-02' },
  { label: 'Construcciones de hormigón', anios: 80, cuenta: '1202-01' },
];

const VACIO = { codigo: '', descripcion: '', cuentaCodigo: '1209-01', fechaAdquisicion: hoyChile(), valorAdquisicion: '', vidaUtilAnios: '7', metodo: 'normal', valorResidual: '1', rutProveedor: '', folioFactura: '' };

// Libro auxiliar de ACTIVO FIJO: ficha de cada bien y su depreciación lineal
// calculada a la fecha de corte.
const AuxiliarActivoFijo = ({ empresaId, rango }) => {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [vista, setVista] = useState('bienes');
  const [abierto, setAbierto] = useState(false);
  const [baja, setBaja] = useState(null);
  const [form, setForm] = useState(VACIO);
  const [guardando, setGuardando] = useState(false);
  const { data, isLoading, error } = useReporte('activos', empresaId, rango);
  const [activos, q, setQ] = useFiltro(data?.activos, ['codigo', 'descripcion', 'cuentaNombre']);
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

  const excel = () => exportarExcel(`Activo_fijo_al_${data.corte}`, [
    { nombre: 'Bienes', filas: data.activos.map((a) => ({ Código: a.codigo, Descripción: a.descripcion, Cuenta: a.cuentaCodigo, Adquisición: a.fechaAdquisicion, 'Valor adquisición': a.valorAdquisicion, Método: a.metodo, 'Vida útil (meses)': a.vidaMeses, 'Meses de uso': a.mesesUso, 'Cuota mensual': a.cuotaMensual, 'Dep. ejercicio': a.depEjercicio, 'Dep. acumulada': a.depAcumulada, 'Valor libro': a.valorLibro, Baja: a.fechaBaja || '', 'Motivo baja': a.motivoBaja || '' })) },
    { nombre: 'Por cuenta', filas: data.porCuenta.map((c) => ({ Cuenta: c.cuenta, Nombre: c.nombre, Bienes: c.bienes, Costo: c.costo, 'Dep. ejercicio': c.depEjercicio, 'Dep. acumulada': c.depAcumulada, 'Valor libro': c.valorLibro })) },
  ]);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Kpi label="Costo de los bienes" valor={formatCLP(t.costo)} sub={`${t.bienes} bienes vigentes`} />
        <Kpi label="Depreciación del ejercicio" valor={formatCLP(t.depEjercicio)} sub={`enero a ${formatFecha(data.corte)}`} />
        <Kpi label="Depreciación acumulada" valor={formatCLP(t.depAcumulada)} />
        <Kpi label="Valor libro neto" valor={formatCLP(t.valorLibro)} tono="verde" />
      </div>
      <div className="grid lg:grid-cols-2 gap-3">
        <CuadreMayor cuadre={data.cuadre} explicacion="Compara el costo de los bienes con el saldo de las cuentas 12xx. Contabiliza la compra del bien (y su baja) para que cuadre." />
        <CuadreMayor cuadre={data.cuadreDepreciacion} explicacion="La depreciación se calcula aquí pero no se asienta sola: registra Debe gasto por depreciación · Haber 1207-01." />
      </div>

      <Panel titulo="Libro auxiliar de activo fijo" subtitulo={`${data.empresa} · al ${formatFecha(data.corte)} · lineal por meses de uso (incluye el de adquisición), sin corrección monetaria`}
        acciones={<>
          <Pestanas valor={vista} onChange={setVista} opciones={[
            { id: 'bienes', label: 'Bienes', n: data.activos.length },
            { id: 'cuenta', label: 'Por cuenta', n: data.porCuenta.length },
          ]} />
          {vista === 'bienes' && <Buscador valor={q} onChange={setQ} placeholder="Buscar código o bien…" />}
          <BotonExcel onClick={excel} />
          <BotonPrimario onClick={() => setAbierto(true)}><Plus className="h-3.5 w-3.5" /> Agregar bien</BotonPrimario>
        </>}>
        {vista === 'bienes' && (
          <Tabla filas={activos} maxAlto="60vh" minWidth={1300} filaClase={(a) => (a.dadoDeBaja ? 'text-slate-400' : '')}
            vacio="No hay bienes registrados. Agrega el primero con «Agregar bien»." columnas={[
              { key: 'codigo', label: 'Código', fmt: (v) => <span className="font-mono font-bold">{v}</span> },
              { key: 'descripcion', label: 'Bien', fmt: (v, a) => <span>{v}<span className="block text-[10px] text-slate-400">{a.cuentaNombre}</span></span> },
              { key: 'fechaAdquisicion', label: 'Adquisición', fmt: formatFecha },
              { key: 'valorAdquisicion', label: 'Costo', align: 'right', fmt: formatCLP },
              { key: 'metodo', label: 'Método', fmt: (v, a) => (v === 'sin' ? 'No deprecia' : `${v} · ${a.vidaMeses / 12} años`) },
              { key: 'mesesUso', label: 'Meses uso', align: 'right' },
              { key: 'cuotaMensual', label: 'Cuota mes', align: 'right', fmt: formatCLP },
              { key: 'depEjercicio', label: 'Dep. ejercicio', align: 'right', fmt: formatCLP, total: (l) => formatCLP(l.filter((a) => a.vigente).reduce((s, a) => s + a.depEjercicio, 0)) },
              { key: 'depAcumulada', label: 'Dep. acumulada', align: 'right', fmt: formatCLP, total: (l) => formatCLP(l.filter((a) => a.vigente).reduce((s, a) => s + a.depAcumulada, 0)) },
              { key: 'valorLibro', label: 'Valor libro', align: 'right', fmt: (v) => <b>{formatCLP(v)}</b>, total: true },
              { key: 'acc', label: '', align: 'right', fmt: (_, a) => (a.dadoDeBaja
                ? <span className="text-[10px]">baja {formatFecha(a.fechaBaja)} · {a.motivoBaja} · <button type="button" className="underline" onClick={() => ejecutar(() => bajaActivoApi(user.sessionId, empresaId, a.id, { fechaBaja: null }), 'Baja revertida')}>revertir</button></span>
                : <span className="flex gap-2 justify-end text-[10px]">
                    <button type="button" className="text-amber-700 underline" onClick={() => setBaja({ ...a, fechaBaja: hoyChile(), motivoBaja: '' })}>dar de baja</button>
                    <button type="button" className="text-slate-400 hover:text-red-600 underline" onClick={() => { if (window.confirm(`¿Eliminar ${a.codigo}? Úsalo solo si se registró por error; si el bien se vendió o se perdió, dalo de baja.`)) ejecutar(() => eliminarActivoApi(user.sessionId, empresaId, a.id), 'Bien eliminado'); }}>eliminar</button>
                  </span>) },
            ]} />
        )}
        {vista === 'cuenta' && (
          <Tabla filas={data.porCuenta.map((c) => ({ ...c, id: c.cuenta }))} columnas={[
            { key: 'cuenta', label: 'Cuenta', fmt: (v) => <span className="font-mono">{v}</span> },
            { key: 'nombre', label: 'Nombre', className: 'font-bold text-slate-900' },
            { key: 'bienes', label: 'Bienes', align: 'right', total: true },
            { key: 'costo', label: 'Costo', align: 'right', fmt: formatCLP, total: true },
            { key: 'depEjercicio', label: 'Dep. ejercicio', align: 'right', fmt: formatCLP, total: true },
            { key: 'depAcumulada', label: 'Dep. acumulada', align: 'right', fmt: formatCLP, total: true },
            { key: 'valorLibro', label: 'Valor libro', align: 'right', fmt: (v) => <b>{formatCLP(v)}</b>, total: true },
          ]} />
        )}
      </Panel>

      <Dialog open={abierto} onOpenChange={setAbierto}>
        <DialogContent className="sm:max-w-[600px] bg-white border-[#efe8dd] text-slate-700">
          <DialogHeader><DialogTitle>Agregar bien al activo fijo</DialogTitle></DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            <Campo label="Código interno"><input className={claseInput} placeholder="AF-001" value={form.codigo} onChange={(e) => setForm({ ...form, codigo: e.target.value })} /></Campo>
            <Campo label="Cuenta">
              <select className={claseInput} value={form.cuentaCodigo} onChange={(e) => setForm({ ...form, cuentaCodigo: e.target.value })}>
                {CUENTAS.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
              </select>
            </Campo>
            <div className="col-span-2"><Campo label="Descripción del bien"><input className={claseInput} value={form.descripcion} onChange={(e) => setForm({ ...form, descripcion: e.target.value })} /></Campo></div>
            <Campo label="Fecha de adquisición"><input type="date" className={claseInput} value={form.fechaAdquisicion} onChange={(e) => setForm({ ...form, fechaAdquisicion: e.target.value })} /></Campo>
            <Campo label="Valor de adquisición (neto)"><input inputMode="numeric" className={claseInput} value={form.valorAdquisicion} onChange={(e) => setForm({ ...form, valorAdquisicion: e.target.value.replace(/\D/g, '') })} /></Campo>
            <Campo label="Vida útil sugerida (SII)">
              <select className={claseInput} value="" onChange={(e) => { const v = VIDAS[Number(e.target.value)]; if (v) setForm({ ...form, vidaUtilAnios: String(v.anios), cuentaCodigo: v.cuenta }); }}>
                <option value="">Elegir tipo de bien…</option>
                {VIDAS.map((v, i) => <option key={v.label} value={i}>{v.label} · {v.anios} años</option>)}
              </select>
            </Campo>
            <Campo label="Vida útil normal (años)"><input inputMode="decimal" className={claseInput} value={form.vidaUtilAnios} onChange={(e) => setForm({ ...form, vidaUtilAnios: e.target.value })} /></Campo>
            <Campo label="Método" ayuda="Acelerada = un tercio de la vida normal.">
              <select className={claseInput} value={form.metodo} onChange={(e) => setForm({ ...form, metodo: e.target.value })}>
                <option value="normal">Lineal normal</option>
                <option value="acelerada">Lineal acelerada</option>
                <option value="sin">No se deprecia (terreno)</option>
              </select>
            </Campo>
            <Campo label="Valor residual"><input inputMode="numeric" className={claseInput} value={form.valorResidual} onChange={(e) => setForm({ ...form, valorResidual: e.target.value.replace(/\D/g, '') })} /></Campo>
            <Campo label="RUT proveedor (opcional)"><input className={claseInput} value={form.rutProveedor} onChange={(e) => setForm({ ...form, rutProveedor: e.target.value })} /></Campo>
            <Campo label="Folio factura (opcional)"><input inputMode="numeric" className={claseInput} value={form.folioFactura} onChange={(e) => setForm({ ...form, folioFactura: e.target.value.replace(/\D/g, '') })} /></Campo>
          </div>
          <DialogFooter>
            <BotonPrimario disabled={guardando || !form.codigo || !form.descripcion || !form.valorAdquisicion}
              onClick={() => ejecutar(() => crearActivoApi(user.sessionId, empresaId, form), 'Bien agregado', () => { setAbierto(false); setForm(VACIO); })}>
              {guardando ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />} Guardar
            </BotonPrimario>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!baja} onOpenChange={(o) => !o && setBaja(null)}>
        <DialogContent className="sm:max-w-[440px] bg-white border-[#efe8dd] text-slate-700">
          <DialogHeader><DialogTitle>Dar de baja {baja?.codigo}</DialogTitle></DialogHeader>
          {baja && (
            <div className="space-y-3">
              <Campo label="Fecha de baja"><input type="date" className={claseInput} value={baja.fechaBaja} onChange={(e) => setBaja({ ...baja, fechaBaja: e.target.value })} /></Campo>
              <Campo label="Motivo"><input className={claseInput} placeholder="Venta, siniestro, obsolescencia…" value={baja.motivoBaja} onChange={(e) => setBaja({ ...baja, motivoBaja: e.target.value })} /></Campo>
            </div>
          )}
          <DialogFooter>
            <BotonPrimario disabled={guardando || !baja?.motivoBaja}
              onClick={() => ejecutar(() => bajaActivoApi(user.sessionId, empresaId, baja.id, { fechaBaja: baja.fechaBaja, motivoBaja: baja.motivoBaja }), 'Bien dado de baja', () => setBaja(null))}>
              Confirmar baja
            </BotonPrimario>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default AuxiliarActivoFijo;
