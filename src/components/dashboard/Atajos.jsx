// TUS ATAJOS · 21-12-2026: un clic a lo que cada uno más usa. Se eligen con
// «Personalizar» y siguen a la persona a otro computador. Si abre mucho una
// sección que no tiene acá, se le propone (22-12-2026).
import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, Plus, X } from 'lucide-react';
import { MAX_ATAJOS, accionesDe, atajosDe } from '@/lib/atajos';
import { atajoSugerido } from '@/lib/inicioPersona';
import { getUsoEquipoApi } from '@/services/dashboardService';
import { BORDE, ENLACE } from './piezas';
import { ICONOS } from './iconos';

/** Qué abre el equipo en 30 días: para decidir qué dejar en esta pantalla. Totales, nunca quién. */
const UsoDelEquipo = ({ sessionId }) => {
  const [ver, setVer] = useState(false);
  const { data = [], isLoading, isError } = useQuery({ queryKey: ['uso-del-equipo'], enabled: ver, staleTime: 60_000, queryFn: async () => { const r = await getUsoEquipoApi(sessionId); if (!r.ok) throw new Error('sin respuesta'); return (await r.json()).uso || []; } });
  const grupo = (tipo) => data.filter((u) => u.clave.startsWith(tipo)).slice(0, 8);
  return (
    <div className="mt-3 border-t border-[#f0eae0] pt-2.5">
      <button type="button" onClick={() => setVer((v) => !v)} aria-expanded={ver} className={ENLACE}>Qué usa el equipo</button>
      {ver && (isLoading ? <p className="mt-2 text-[12.5px] text-slate-600">Leyendo…</p> : isError ? <p className="mt-2 text-[12.5px] text-red-700">No se pudo leer.</p>
        : !data.length ? <p className="mt-2 text-[12.5px] text-slate-600">Todavía no hay datos: se empieza a contar desde hoy.</p> : (
          <div className="mt-2 grid gap-x-8 gap-y-3 sm:grid-cols-2" data-testid="inicio-uso">
            {[['abrir:', 'Secciones que más se abren'], ['inicio:', 'Partes del inicio que más se tocan']].map(([tipo, titulo]) => (
              <div key={tipo}>
                <p className="mb-1 text-[12.5px] font-medium text-slate-800">{titulo}</p>
                <ul>{grupo(tipo).map((u) => <li key={u.clave} className="flex justify-between gap-3 py-0.5 text-[12.5px] text-slate-700"><span className="truncate">{u.nombre}</span><span className="shrink-0 tabular-nums">{u.veces} {u.veces === 1 ? 'vez' : 'veces'} · {u.personas} persona{u.personas === 1 ? '' : 's'}</span></li>)}</ul>
                {!grupo(tipo).length && <p className="text-[12.5px] text-slate-600">Nada todavía.</p>}
              </div>
            ))}
            <p className="text-[12px] text-slate-600 sm:col-span-2">Últimos 30 días.</p>
          </div>
        ))}
    </div>
  );
};

const Atajos = ({ user, guardados, onGuardar, onIr, uso, descartados, onDescartar }) => {
  const [editando, setEditando] = useState(false);
  const atajos = atajosDe(user, guardados);
  const ids = atajos.map((a) => a.id);
  const libres = accionesDe(user).filter((a) => !ids.includes(a.id));
  const mover = (i, d) => { const n = [...ids]; [n[i], n[i + d]] = [n[i + d], n[i]]; onGuardar(n); };
  const sugerido = editando ? null : atajoSugerido(accionesDe(user), atajos, uso, descartados);
  const aceptar = () => onGuardar(sugerido.enVezDe ? ids.map((id) => (id === sugerido.enVezDe.id ? sugerido.accion.id : id)) : [...ids, sugerido.accion.id]);
  const chico = 'flex h-8 w-8 items-center justify-center rounded-md text-slate-600 hover:bg-slate-100 disabled:opacity-30';

  return (
    <section aria-label="Tus atajos" data-testid="inicio-atajos">
      <div className="mb-2 flex items-center justify-between">
        <h2 className="text-[14px] font-semibold text-slate-900">Tus atajos</h2>
        <button type="button" onClick={() => setEditando((v) => !v)} aria-expanded={editando} className={`${ENLACE} py-1`}>{editando ? 'Listo' : 'Personalizar'}</button>
      </div>
      <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {atajos.map((a, i) => {
          const Icono = ICONOS[a.icono];
          return (
            <li key={a.id} className={`rounded-xl border bg-white ${BORDE}`}>
              {editando ? (
                <div className="flex min-h-[52px] flex-wrap items-center justify-between gap-1 px-2 py-1">
                  <span className="min-w-0 flex-1 truncate pl-1.5 text-[13px] text-slate-900">{a.nombre}</span>
                  <span className="flex">
                    <button type="button" className={chico} disabled={i === 0} onClick={() => mover(i, -1)} aria-label={`Mover ${a.nombre} antes`}><ArrowLeft className="h-3.5 w-3.5" /></button>
                    <button type="button" className={chico} disabled={i === atajos.length - 1} onClick={() => mover(i, 1)} aria-label={`Mover ${a.nombre} después`}><ArrowRight className="h-3.5 w-3.5" /></button>
                    <button type="button" className={chico} onClick={() => onGuardar(ids.filter((x) => x !== a.id))} aria-label={`Quitar ${a.nombre}`}><X className="h-3.5 w-3.5" /></button>
                  </span>
                </div>
              ) : (
                <button type="button" onClick={() => onIr(a.ruta)} className="flex min-h-[52px] w-full items-center gap-2.5 rounded-xl px-3.5 text-left hover:bg-[#faf8f4] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#199b4d]/40">
                  <Icono className="h-[18px] w-[18px] shrink-0 text-emerald-600" aria-hidden />
                  <span className="min-w-0 text-[13.5px] font-medium leading-tight text-slate-800">{a.nombre}</span>
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {sugerido && (
        <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-slate-700" data-testid="inicio-sugerido">
          <span>Abres seguido «{sugerido.accion.nombre}». ¿Lo dejo como atajo{sugerido.enVezDe ? ` en vez de «${sugerido.enVezDe.nombre}»` : ''}?</span>
          <span className="flex gap-3"><button type="button" onClick={aceptar} className={`${ENLACE} py-1`}>Sí, agregar</button><button type="button" onClick={() => onDescartar(sugerido.accion.id)} className="py-1 text-[12.5px] text-slate-600 underline-offset-2 hover:underline">No, gracias</button></span>
        </p>
      )}
      {!atajos.length && !editando && <p className="text-[13px] text-slate-500">No tienes atajos. Agrégalos con «Personalizar».</p>}
      {editando && (
        <div className={`mt-2 rounded-xl border bg-white px-4 py-3 ${BORDE}`}>
          <div className="mb-2 flex items-center justify-between gap-3 text-[12.5px] text-slate-600">
            <span>{ids.length >= MAX_ATAJOS ? `Ya tienes ${MAX_ATAJOS}: quita uno para agregar otro.` : 'Agregar:'}</span>
            <button type="button" onClick={() => onGuardar(null)} className="underline underline-offset-2">Volver a los de siempre</button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {libres.map((a) => (
              <button key={a.id} type="button" disabled={ids.length >= MAX_ATAJOS} onClick={() => onGuardar([...ids, a.id])}
                className="inline-flex min-h-[34px] items-center gap-1 rounded-full border border-slate-300 bg-white px-3 text-[13px] text-slate-800 hover:border-slate-500 disabled:opacity-40"><Plus className="h-3.5 w-3.5" aria-hidden />{a.nombre}</button>
            ))}
          </div>
          <UsoDelEquipo sessionId={user.sessionId} />
        </div>
      )}
    </section>
  );
};

export default Atajos;
