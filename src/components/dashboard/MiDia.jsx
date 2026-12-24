// MI DÍA · mis tareas atrasadas y de hoy, y mis reuniones. Se cierran, se
// deshacen, se cambian de fecha y se crean desde aquí; a la reunión se entra
// directo al video.
import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, Loader2, Plus, Video } from 'lucide-react';
import { toast } from '@/components/ui/use-toast';
import { ToastAction } from '@/components/ui/toast';
import { actualizarTareaApi, completarTareaApi, crearTareaApi, resumenInicioApi } from '@/services/crmService';
import { listarReunionesApi } from '@/services/reunionesService';
import { useLlamada } from '@/contexts/LlamadaContext.jsx';
import { ENLACE, Lineas, NoSeLeyo, REGLA, Tarjeta } from './piezas';

const leer = async (r) => { const d = await r.json().catch(() => ({})); if (!r.ok || d.success === false) throw new Error(d.message || 'No hubo respuesta del servidor.'); return d; };
const diaChile = (v) => new Date(v).toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
const hora = (v) => new Date(v).toLocaleTimeString('es-CL', { timeZone: 'America/Santiago', hour: '2-digit', minute: '2-digit', hour12: false });

const masDias = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
/** Mañana, el próximo lunes (nunca hoy) o en una semana. */
export const fechasRapidas = (hoy) => {
  const alLunes = ((8 - new Date(`${hoy}T12:00:00Z`).getUTCDay()) % 7) || 7;
  return [['Mañana', masDias(hoy, 1)], ['El lunes', masDias(hoy, alLunes)], ['En una semana', masDias(hoy, 7)]];
};
const enPalabras = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('es-CL', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' });

const MiDia = ({ user, hoy, onIr, className }) => {
  const qc = useQueryClient();
  const sid = user.sessionId;
  const [nueva, setNueva] = useState('');
  const [guardando, setGuardando] = useState(false);
  const [moviendo, setMoviendo] = useState(null); // la tarea a la que se le elige fecha
  const { entrar } = useLlamada();
  const [entrando, setEntrando] = useState(null);
  const entrarAl = async (r) => { setEntrando(r.id); onIr('/comunicaciones?sub=reuniones'); await entrar(r); setEntrando(null); };
  const [cerrando, setCerrando] = useState(() => new Set());
  const tareas = useQuery({ queryKey: ['inicio-tareas', user.id], queryFn: async () => leer(await resumenInicioApi(sid, 'mias', { subtareas: '1' })), refetchInterval: 5 * 60_000 });
  const reuniones = useQuery({ queryKey: ['inicio-reuniones', user.id], queryFn: async () => leer(await listarReunionesApi(sid)), refetchInterval: 5 * 60_000 });
  const refrescar = () => qc.invalidateQueries({ queryKey: ['inicio-tareas'] });
  const falla = (titulo) => (e) => toast({ variant: 'destructive', title: titulo, description: e.message });

  const cerrar = async (t) => {
    setCerrando((s) => new Set(s).add(t.id));
    try {
      await leer(await completarTareaApi(sid, t.id));
      await refrescar();
      toast({ title: 'Tarea cerrada', description: t.titulo, duration: 10_000, action: (
        <ToastAction altText="Deshacer" onClick={async () => { try { await leer(await actualizarTareaApi(sid, t.id, { estado: t.estado })); await refrescar(); } catch (e) { falla('No se pudo deshacer')(e); } }}>Deshacer</ToastAction>) });
    } catch (e) { falla('No se pudo cerrar la tarea')(e); } finally { setCerrando((s) => { const n = new Set(s); n.delete(t.id); return n; }); }
  };
  // La misma hora que tenía: solo cambia el día.
  const mover = async (t, dia) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dia) || dia < hoy) return;
    setMoviendo(null); setCerrando((s) => new Set(s).add(t.id));
    try {
      await leer(await actualizarTareaApi(sid, t.id, { venceAt: `${dia}T${hora(t.venceAt)}` })); await refrescar();
      toast({ title: `Quedó para el ${enPalabras(dia)}`, description: t.titulo, duration: 10_000, action: (
        <ToastAction altText="Deshacer" onClick={async () => { try { await leer(await actualizarTareaApi(sid, t.id, { venceAt: t.venceAt })); await refrescar(); } catch (e) { falla('No se pudo deshacer')(e); } }}>Deshacer</ToastAction>) });
    } catch (e) { falla('No se pudo cambiar la fecha')(e); } finally { setCerrando((s) => { const n = new Set(s); n.delete(t.id); return n; }); }
  };
  const crear = async (ev) => {
    ev.preventDefault();
    const titulo = nueva.trim();
    if (!titulo || guardando) return;
    setGuardando(true);
    try { await leer(await crearTareaApi(sid, { titulo, venceAt: `${hoy}T23:59`, responsableId: user.id, prioridad: 'media' })); setNueva(''); await refrescar(); } catch (e) { falla('No se pudo crear la tarea')(e); } finally { setGuardando(false); }
  };

  const vencidas = tareas.data?.vencidas || [];
  const deHoy = tareas.data?.hoy || [];
  const lista = [...vencidas.map((t) => ({ ...t, atrasada: true })), ...deHoy].slice(0, 6);
  const total = (tareas.data?.resumen?.vencidas || 0) + (tareas.data?.resumen?.vencenHoy ?? tareas.data?.resumen?.vencen_hoy ?? 0);
  const citas = (reuniones.data?.reuniones || []).filter((r) => r.estado === 'en_curso' || (r.iniciaAt && diaChile(r.iniciaAt) === hoy)).slice(0, 4);

  return (
    <Tarjeta titulo="Mi día" className={className} data-testid="inicio-mi-dia" accion={<button type="button" onClick={() => onIr('/tareas?sub=mias')} className={ENLACE}>{total > lista.length ? `Ver las ${total}` : 'Mis tareas'}</button>}>
      {citas.length > 0 && (
        <ul className={`border-b ${REGLA}`}>
          {citas.map((r) => (
            <li key={r.id} className="flex items-center pr-3">
              <button type="button" onClick={() => onIr('/comunicaciones?sub=reuniones')} className="flex min-h-[44px] min-w-0 flex-1 items-center gap-3 px-4 text-left hover:bg-[#faf8f4] sm:px-5">
                <Video className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden />
                <span className="min-w-0 flex-1 truncate text-[13.5px] text-slate-900">{r.titulo}</span>
                <span className="shrink-0 text-[12.5px] font-medium tabular-nums text-slate-700">{r.estado === 'en_curso' ? 'En curso' : hora(r.iniciaAt)}</span>
              </button>
              <button type="button" onClick={() => entrarAl(r)} disabled={entrando === r.id} aria-label={`Entrar al video: ${r.titulo}`} className="h-9 shrink-0 rounded-lg border border-slate-300 bg-white px-3 text-[13px] font-medium text-slate-800 hover:border-slate-500 disabled:opacity-50">{entrando === r.id ? 'Entrando…' : 'Entrar'}</button>
            </li>
          ))}
        </ul>
      )}
      {tareas.isLoading ? <Lineas /> : tareas.isError ? <NoSeLeyo que="tus tareas" onReintentar={() => tareas.refetch()} /> : lista.length ? (
        <ul>
          {lista.map((t) => (
            <li key={t.id} className={`flex flex-wrap items-center border-b ${REGLA}`}>
              <button type="button" onClick={() => cerrar(t)} disabled={cerrando.has(t.id)} aria-label={`Cerrar la tarea: ${t.titulo}`} title="Cerrar la tarea" className="group flex h-11 w-11 shrink-0 items-center justify-center sm:ml-1">
                {cerrando.has(t.id) ? <Loader2 className="h-4 w-4 animate-spin text-slate-400" /> : <span className="h-[18px] w-[18px] rounded-full border-2 border-slate-400 group-hover:border-[#199b4d] group-hover:bg-[#199b4d]/20" />}
              </button>
              <button type="button" onClick={() => onIr(`/tareas?sub=mias&tarea=${t.id}`)} className="min-w-0 flex-1 py-2.5 pr-4 text-left hover:underline underline-offset-2">
                <span className="line-clamp-2 text-[13.5px] leading-snug text-slate-900">{t.titulo}</span>
                {t.atrasada && <span className="text-[12px] text-red-700">Venció el {new Date(t.venceAt).toLocaleDateString('es-CL', { timeZone: 'America/Santiago', day: 'numeric', month: 'short' })}</span>}
              </button>
              <button type="button" onClick={() => setMoviendo((m) => (m === t.id ? null : t.id))} disabled={cerrando.has(t.id)} aria-expanded={moviendo === t.id} aria-label={`Cambiar la fecha: ${t.titulo}`} title="Cambiar la fecha" className="mr-2 flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"><CalendarClock className="h-4 w-4" /></button>
              {moviendo === t.id && (
                <div className="flex w-full flex-wrap items-center gap-1.5 pb-3 pl-11 pr-3 sm:pl-12">
                  {fechasRapidas(hoy).map(([n, d]) => <button key={n} type="button" onClick={() => mover(t, d)} className="h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-[13px] text-slate-800 hover:border-slate-500">{n}</button>)}
                  <input type="date" min={hoy} aria-label="Otra fecha" onChange={(e) => mover(t, e.target.value)} className="h-9 rounded-lg border border-slate-300 bg-white px-2 text-[13px] text-slate-800" />
                </div>
              )}
            </li>
          ))}
        </ul>
      ) : <p className="px-5 py-6 text-center text-[13px] text-slate-600">No tienes tareas para hoy.</p>}
      <form onSubmit={crear} className="flex items-center gap-2 px-3 py-2.5">
        <input value={nueva} onChange={(e) => setNueva(e.target.value)} maxLength={200} aria-label="Nueva tarea para hoy" placeholder="Anotar una tarea para hoy" className="h-10 min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 text-[13.5px] outline-none placeholder:text-slate-500 focus:border-[#199b4d]" />
        <button type="submit" disabled={!nueva.trim() || guardando} aria-label="Agregar la tarea" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#158240] text-white disabled:opacity-40">{guardando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}</button>
      </form>
    </Tarjeta>
  );
};

export default MiDia;
