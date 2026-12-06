// GASTOS: en qué se fue la plata · 05-12-2026. Backend: services/bancos/egresos.js
import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Check, Paperclip, Search } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import { toast } from '@/components/ui/use-toast';
import { CATEGORIAS, nombreCategoria } from '@/lib/egresos';
import { hoyChile, sumarDias } from '@/lib/hoyChile';
import { clasificarApi, egresosApi, respaldosApi } from '@/services/tesoreriaService';
import { BTN, BTN_VERDE, CAMPO, Cargando, Dato, Falla, FaltaMigracion, Panel, Vacio, clp, diaCorto } from './piezas';

const PERIODOS = [[30, '30 días'], [90, '3 meses'], [180, '6 meses'], [365, '1 año']];
const mesCorto = (m) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString('es-CL', { month: 'short', timeZone: 'UTC' });

// El detalle de un egreso: para qué fue, a quién y con qué documento calza.
function Detalle({ e, empresaId, sid, guardar, ocupado }) {
  const [f, setF] = useState({ categoria: e.categoria || e.propuesta?.categoria || '', destinatario: e.destinatario || '', nota: e.nota || '', documento: null });
  const { data: docs = [], isLoading } = useQuery({ queryKey: ['respaldos', e.id], queryFn: () => respaldosApi(sid, empresaId, e.id) });
  return (
    <div className="grid gap-3 border-t border-slate-100 bg-slate-50 px-4 py-3 sm:grid-cols-3">
      <label className="text-[11px] text-slate-500">Para qué fue
        <select className={CAMPO} value={f.categoria} onChange={(x) => setF({ ...f, categoria: x.target.value })}><option value="">Elige…</option>{CATEGORIAS.map((k) => <option key={k.id} value={k.id}>{k.nombre}</option>)}</select></label>
      <label className="text-[11px] text-slate-500">A quién<input className={CAMPO} value={f.destinatario} onChange={(x) => setF({ ...f, destinatario: x.target.value })} placeholder="Nombre" /></label>
      <label className="text-[11px] text-slate-500">Motivo<input className={CAMPO} value={f.nota} onChange={(x) => setF({ ...f, nota: x.target.value })} placeholder="Opcional" /></label>
      <div className="sm:col-span-2">
        <p className="text-[11px] text-slate-500">Documento por este monto</p>
        {e.respaldo && <p className="text-xs text-emerald-700"><Paperclip size={11} className="mr-1 inline" />{e.respaldo}</p>}
        {!isLoading && !docs.length && !e.respaldo && <p className="text-xs text-slate-400">No hay ninguno que calce.</p>}
        {docs.filter((d) => d.texto !== e.respaldo).map((d) => (
          <label key={d.id} className="flex items-center gap-2 py-0.5 text-xs text-slate-700"><input type="radio" name={`doc-${e.id}`} checked={f.documento?.id === d.id} onChange={() => setF({ ...f, documento: { tipo: d.tipo, id: d.id } })} /> {d.texto} · {diaCorto(d.fecha)}</label>
        ))}
      </div>
      <div className="flex items-end justify-end"><button className={BTN_VERDE} disabled={!f.categoria || ocupado} onClick={() => guardar({ ids: [e.id], ...f })}><Check size={13} /> Guardar</button></div>
    </div>
  );
}

export default function Egresos() {
  const { user, selectedCompany } = useAuth();
  const sid = user?.sessionId;
  const empresaId = selectedCompany?.id;
  const qc = useQueryClient();
  const [dias, setDias] = useState(90);
  const [filtro, setFiltro] = useState('pendientes');
  const [texto, setTexto] = useState('');
  const [elegidos, setElegidos] = useState([]);
  const [abierto, setAbierto] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  // Desde el primer día del mes: un mes a medias haría ver «fuera de lo normal» al siguiente.
  const desde = `${sumarDias(hoyChile(), -dias).slice(0, 7)}-01`;
  const { data, isLoading, error } = useQuery({ queryKey: ['tesoreria-egresos', empresaId || 'oficina', desde], queryFn: () => egresosApi(sid, empresaId, desde), enabled: !!sid });
  const lista = useMemo(() => (data?.egresos || []).filter((e) => {
    if (filtro === 'pendientes' && e.categoria) return false;
    if (filtro === 'sinDestino' && (e.destinatario || e.categoria)) return false;
    if (filtro.startsWith('cat:') && (e.categoria || e.propuesta?.categoria || 'sin') !== filtro.slice(4)) return false;
    const t = texto.trim().toLowerCase();
    return !t || `${e.destinatario || ''} ${e.descripcion} ${e.nota || ''} ${Math.round(e.cargo)}`.toLowerCase().includes(t.replace(/[$.]/g, ''));
  }), [data, filtro, texto]);
  if (isLoading) return <Cargando />;
  if (error) return <Falla>{error.message}</Falla>;

  const guardar = async (datos) => {
    setOcupado(true);
    try {
      const r = await clasificarApi(sid, empresaId, datos);
      toast({ title: r.clasificados === 1 ? 'Gasto clasificado' : `${r.clasificados} gastos clasificados` });
      setElegidos([]); setAbierto(null);
      qc.invalidateQueries({ queryKey: ['tesoreria-egresos'] });
    } catch (e) { toast({ variant: 'destructive', title: 'No se pudo guardar', description: e.message }); } finally { setOcupado(false); }
  };
  // «Aceptar sugerencias»: una llamada por categoría.
  const sugeridos = lista.filter((e) => !e.categoria && e.propuesta);
  const aceptar = async () => {
    for (const cat of new Set(sugeridos.map((e) => e.propuesta.categoria))) await guardar({ ids: sugeridos.filter((e) => e.propuesta.categoria === cat).map((e) => e.id), categoria: cat });
  };
  const { resumen: r, comparacion: k } = data;
  const maximo = Math.max(1, ...k.filas.map((f) => f.total));
  const alternar = (id) => setElegidos((l) => (l.includes(id) ? l.filter((x) => x !== id) : [...l, id]));
  return (
    <div className="space-y-3">
      {!data.listo && <FaltaMigracion />}
      <Panel>
        <div className="grid grid-cols-2 divide-[#efe8dd] lg:grid-cols-4 lg:divide-x">
          <Dato titulo="Salió del banco" valor={clp(r.total)} nota={`Desde el ${diaCorto(desde)}`} />
          <Dato titulo="No se sabe a quién" valor={clp(r.sinDestino)} alerta={r.sinDestino > 0} nota="El banco no lo dice: complétalo" />
          <Dato titulo="Retiros de socios" valor={clp(r.retiros)} nota="No son gasto de la empresa" />
          <Dato titulo="Por clasificar" valor={r.porClasificar} nota="movimientos" />
        </div>
      </Panel>
      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_340px]">
        <Panel titulo="Salidas de plata" accion={
          <div className="flex flex-wrap items-center gap-1.5">
            <select className={`${CAMPO} !w-auto`} value={dias} onChange={(e) => setDias(Number(e.target.value))} aria-label="Período">{PERIODOS.map(([d, t]) => <option key={d} value={d}>{t}</option>)}</select>
            <select className={`${CAMPO} !w-auto`} value={filtro} onChange={(e) => setFiltro(e.target.value)} aria-label="Mostrar">
              <option value="pendientes">Por clasificar</option><option value="sinDestino">Sin destinatario</option><option value="todos">Todos</option>
              {filtro.startsWith('cat:') && <option value={filtro}>{nombreCategoria(filtro.slice(4))}</option>}
            </select>
            <div className="relative"><Search size={13} className="absolute left-2 top-2.5 text-slate-400" /><input className={`${CAMPO} !w-40 !pl-7`} placeholder="Buscar" value={texto} onChange={(e) => setTexto(e.target.value)} /></div>
          </div>}>
          {(sugeridos.length > 0 || elegidos.length > 0) && data.listo && (
            <div className="flex flex-wrap items-center gap-2 border-b border-[#efe8dd] bg-emerald-50/60 px-4 py-2 text-xs text-slate-700">
              {elegidos.length > 0 ? (
                <><span>{elegidos.length} elegidos:</span>
                  <select className={`${CAMPO} !w-auto`} value="" disabled={ocupado} onChange={(e) => guardar({ ids: elegidos, categoria: e.target.value })} aria-label="Clasificar elegidos"><option value="">Clasificar como…</option>{CATEGORIAS.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}</select>
                  <button className={BTN} onClick={() => setElegidos([])}>Cancelar</button></>
              ) : (
                <><span>{sugeridos.length} ya tienen categoría sugerida.</span><button className={BTN_VERDE} disabled={ocupado} onClick={aceptar}>Aceptar sugerencias</button></>
              )}
            </div>
          )}
          {!lista.length && <Vacio>{filtro === 'pendientes' ? 'Todo clasificado.' : 'Nada con ese filtro.'}</Vacio>}
          <ul className="divide-y divide-slate-100">
            {lista.slice(0, 300).map((e) => (
              <li key={e.id}>
                <div className="flex items-center gap-3 px-4 py-2 text-xs">
                  <input type="checkbox" aria-label={`Elegir gasto de ${clp(e.cargo)}`} checked={elegidos.includes(e.id)} disabled={!data.listo} onChange={() => alternar(e.id)} />
                  <button className="flex min-w-0 flex-1 items-center gap-3 text-left disabled:cursor-default" disabled={!data.listo} onClick={() => setAbierto(abierto === e.id ? null : e.id)}>
                    <span className="w-14 shrink-0 text-slate-500">{diaCorto(e.fecha)}</span>
                    <span className="min-w-0 flex-1">
                      <span className={`block truncate ${e.destinatario ? 'font-medium text-slate-900' : 'text-slate-500'}`}>{e.destinatario || 'No se sabe a quién'}</span>
                      <span className="block truncate text-[11px] text-slate-500">{e.categoria ? nombreCategoria(e.categoria) : e.propuesta ? `Sugerido: ${nombreCategoria(e.propuesta.categoria)}` : 'Sin clasificar'}{e.nota ? ` · ${e.nota}` : ''}{e.respaldo ? ` · ${e.respaldo}` : ''}</span>
                    </span>
                    {e.repetido && <span className="shrink-0 rounded bg-amber-50 px-1.5 py-0.5 text-[10px] text-amber-800 ring-1 ring-amber-200"><AlertTriangle size={10} className="mr-0.5 inline" />¿Pago doble?</span>}
                    <span className="shrink-0 font-medium tabular-nums text-slate-900">{clp(e.cargo)}</span>
                  </button>
                </div>
                {abierto === e.id && <Detalle e={e} sid={sid} empresaId={empresaId} guardar={guardar} ocupado={ocupado} />}
              </li>
            ))}
          </ul>
          {lista.length > 300 && <Vacio>Se muestran 300 de {lista.length}. Usa el buscador.</Vacio>}
        </Panel>
        <Panel titulo="Por categoría" ayuda="Toca una para ver sus movimientos." className="self-start">
          <ul className="space-y-3 p-4">
            {k.filas.map((f) => (
              <li key={f.categoria}>
                <button className="w-full text-left" onClick={() => setFiltro(`cat:${f.categoria}`)} title={k.meses.map((m) => `${mesCorto(m)}: ${clp(f.porMes[m] || 0)}`).join(' · ')}>
                  <span className="flex justify-between gap-2 text-xs"><span className="text-slate-700">{f.nombre}</span><span className="tabular-nums text-slate-900">{clp(f.total)}</span></span>
                  <span className="mt-1 block h-1.5 rounded-r bg-emerald-600" style={{ width: `${Math.max(1, (f.total / maximo) * 100)}%` }} />
                  <span className="mt-1 block text-[11px] text-slate-500">{k.meses.slice(-3).map((m) => `${mesCorto(m)} ${clp(f.porMes[m] || 0)}`).join(' · ')}</span>
                  {f.fueraDeLoNormal && <span className="text-[11px] text-amber-700"><AlertTriangle size={10} className="mr-0.5 inline" />Muy por sobre lo habitual ({clp(f.promedio)})</span>}
                </button>
              </li>
            ))}
          </ul>
        </Panel>
      </div>
    </div>
  );
}
