// =====================================================================
// INICIO · el resumen del día
// ---------------------------------------------------------------------
// Es la primera pantalla del módulo y la que más se va a abrir, así que la
// regla acá es que cargue rápido y se entienda de una mirada:
//
//   · UNA sola llamada al servidor trae los conteos y las tres listas. Antes
//     de tener esto, la tentación era pedir cada lista por separado y la
//     pantalla mostraba números de momentos distintos.
//   · Lo primero que se ve es lo que está atrasado, no el total. Un número
//     grande que dice "23 tareas activas" no ayuda a decidir qué hacer ahora.
//
// Las tarjetas de arriba son atajos: cada una lleva a la lista ya filtrada.
// =====================================================================
import React, { useState, useEffect, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
    Loader2, AlertTriangle, Clock, CheckCircle2, ListChecks, Flame,
    Plus, FolderPlus, CalendarDays, User, ArrowRight, Circle, PenLine,
} from 'lucide-react';
import { PRIO_BARRA, ESTADO_PUNTO } from '@/components/tareas/estilos';
import { resumenInicioApi } from '@/services/crmService';
import { useEmpresaDeArriba } from '@/hooks/useEmpresaDeArriba';
import { cuandoTexto, DIAS_QUIETA } from '@/lib/tareas';

const getUser = () => { try { return JSON.parse(localStorage.getItem('user') || '{}'); } catch { return {}; } };
const getSessionId = () => getUser().sessionId;


const Tarjeta = ({ icono: Icono, n, label, tono, onClick }) => (
    <button onClick={onClick}
        className={`flex-1 min-w-[8.5rem] text-left bg-white border rounded-2xl p-3.5 transition-colors hover:border-emerald-500/50 ${tono.borde}`}>
        <div className="flex items-center gap-2 mb-1.5">
            <Icono size={15} className={tono.icono} />
            <span className="text-xs font-medium text-slate-400">{label}</span>
        </div>
        <span className={`text-2xl font-semibold ${n > 0 ? tono.numero : 'text-slate-300'}`}>{n ?? '—'}</span>
    </button>
);

// La fila entera abre la tarea. El círculo de la izquierda finalizaba de un
// clic desde acá; se sacó el 27-08-2026 después de que se cerraran varias
// tareas por accidente —era un blanco chico, sin confirmación, al borde de una
// fila clicable—. Ahora marca el estado y nada más: se finaliza adentro de la
// tarea, que es un gesto deliberado. Ver `deshacer.jsx`.
const FilaTarea = ({ t, atrasada, onAbrir }) => {
    const hecha = t.estado === 'completada';
    return (
        <div
            onClick={() => onAbrir(t.id)}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onAbrir(t.id); } }}
            title="Abrir la tarea"
            className="flex items-center gap-2.5 px-3 py-2 border-b border-[#f5f0e8] last:border-0 cursor-pointer hover:bg-slate-50 transition-colors"
        >
            {/* La prioridad, misma barra que en la lista y el árbol. */}
            <span className={`w-[3px] h-4 rounded-full shrink-0 ${PRIO_BARRA[t.prioridad] || PRIO_BARRA.media}`}
                  title={`Prioridad ${t.prioridad || 'media'}`} />
            {hecha
                ? <CheckCircle2 size={15} className="text-emerald-500 shrink-0" />
                : <Circle size={15} className="text-slate-300 shrink-0" />}

            <div className="min-w-0 flex-1">
                <p className={`text-xs font-bold truncate ${hecha ? 'text-slate-400 line-through' : 'text-slate-900'}`}>
                    {t.titulo}
                </p>
                <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                    {t.padreTitulo && <span className="text-xs text-slate-500 truncate max-w-full" title={t.padreTitulo}>en {t.padreTitulo}</span>}
                    {t.proyectoNombre && (
                        <span className="text-xs font-medium text-slate-600"><span aria-hidden="true" style={{ color: t.proyectoColor || '#199b4d' }}>●</span> {t.proyectoNombre}</span>
                    )}
                    {t.responsableNombre && (
                        <span className="text-xs text-slate-500 flex items-center gap-0.5"><User size={9} /> {t.responsableNombre}</span>
                    )}
                </div>
            </div>
            <span className={`text-xs font-bold shrink-0 w-20 text-right ${atrasada ? 'text-red-600' : 'text-slate-500'}`}>
                {cuandoTexto(hecha ? t.completedAt : t.venceAt)}
            </span>
        </div>
    );
};

// FILA DE «MIS ÚLTIMOS TICKETS».
// Se parece a la otra pero responde otra pregunta: de lo que YO abrí, ¿en qué
// va y quién lo tiene? Por eso muestra el estado y el responsable, y la fecha
// es la de creación —«lo abrí hace dos días»— y no la de vencimiento.
const FilaMio = ({ t, onAbrir }) => {
    const hecha = t.estado === 'completada';
    return (
        <div
            onClick={() => onAbrir(t.id)}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onAbrir(t.id); } }}
            title="Abrir el ticket"
            className="flex items-center gap-2.5 px-3 py-2 border-b border-[#f5f0e8] last:border-0 cursor-pointer hover:bg-slate-50 transition-colors"
        >
            <span className={`w-[3px] h-4 rounded-full shrink-0 ${PRIO_BARRA[t.prioridad] || PRIO_BARRA.media}`}
                  title={`Prioridad ${t.prioridad || 'media'}`} />
            <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${ESTADO_PUNTO[t.estado] || 'bg-slate-300'}`}
                  title={String(t.estado || '').replace('_', ' ')} />
            <div className="min-w-0 flex-1">
                <p className={`text-xs font-bold truncate ${hecha ? 'text-slate-400 line-through' : 'text-slate-900'}`}>
                    {t.titulo}
                </p>
                <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                    {t.proyectoNombre && (
                        <span className="text-xs font-medium text-slate-600"><span aria-hidden="true" style={{ color: t.proyectoColor || '#199b4d' }}>●</span> {t.proyectoNombre}</span>
                    )}
                    {/* A quién se lo pasé: es la mitad de la pregunta «¿en qué va
                        lo que abrí?». */}
                    <span className="text-xs text-slate-500 flex items-center gap-0.5">
                        <User size={9} /> {t.responsableNombre || 'sin asignar'}
                    </span>
                    {t.subtareasTotal > 0 && (
                        <span className="text-xs text-slate-400">{t.subtareasHechas}/{t.subtareasTotal}</span>
                    )}
                </div>
            </div>
            <span className="text-xs font-medium shrink-0 w-20 text-right text-slate-500">
                {cuandoTexto(t.createdAt)}
            </span>
        </div>
    );
};

const Bloque = ({ titulo, icono: Icono, tono, tareas, total = 0, vacio, atrasadas, onVerTodas, onAbrir }) => (
    <div className="bg-white border border-[#efe8dd] rounded-2xl overflow-hidden flex flex-col">
        <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-[#efe8dd]">
            <span className="text-xs font-semibold text-slate-600 flex items-center gap-1.5">
                <Icono size={13} className={tono} /> {titulo}
                {tareas.length > 0 && <span className="text-slate-400">{total > tareas.length ? `${tareas.length} de ${total}` : tareas.length}</span>}
            </span>
            {tareas.length > 0 && onVerTodas && (
                <button onClick={onVerTodas} className="text-xs font-semibold text-emerald-600 hover:text-emerald-700 flex items-center gap-0.5">
                    Ver todas <ArrowRight size={10} />
                </button>
            )}
        </div>
        <div className="flex-1">
            {tareas.length === 0
                ? <p className="text-xs text-slate-400 italic px-3.5 py-5 text-center">{vacio}</p>
                : tareas.map(t => (
                    <FilaTarea key={t.id} t={t} atrasada={atrasadas} onAbrir={onAbrir} />
                ))}
        </div>
    </div>
);

// DE QUIÉN ES LO QUE SE MIRA · 23-12-2026
// Miraba todo aquello donde uno participa y solo tareas madre: el trabajo propio
// —casi todo subtareas— no se contaba. Parte por lo asignado a uno. `sub` es la
// sección donde está esa misma lista, para que «Ver todas» muestre lo contado.
const ALCANCES = [['asignadas', 'Lo mío', 'mias'], ['todas', 'Donde participo', 'todas'], ['equipo', 'Todo el equipo', 'equipo']];
const LLAVE_ALCANCE = 'tareas:inicio-alcance';

const InicioPanel = () => {
    const [, setSearchParams] = useSearchParams();
    const esAdmin = getUser().rol === 'Administrador';
    const [modo, setModo] = useState(() => { try { const v = localStorage.getItem(LLAVE_ALCANCE); return ALCANCES.some(([a]) => a === v) && (v !== 'equipo' || esAdmin) ? v : 'asignadas'; } catch { return 'asignadas'; } });
    const elegir = (v) => { setModo(v); try { localStorage.setItem(LLAVE_ALCANCE, v); } catch { /* modo privado */ } };
    // La empresa de arriba manda acá igual que en la lista.
    const { empresaFiltro, nombre: nombreEmpresa } = useEmpresaDeArriba();
    const [data, setData] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(null);

    const cargar = useCallback(async () => {
        setLoading(true); setError(null);
        try {
            const r = await resumenInicioApi(getSessionId(), modo, { subtareas: '1', empresaId: empresaFiltro });
            const d = await r.json();
            if (!d.success) throw new Error(d.message || 'No se pudo cargar el resumen.');
            setData(d);
        } catch (e) { setError(e.message); }
        finally { setLoading(false); }
    }, [modo, empresaFiltro]);
    useEffect(() => { cargar(); }, [cargar]);

    const irA = (params) => setSearchParams({ sub: 'todas', ...params });
    // A la lista que trae EXACTAMENTE lo que contó la tarjeta: misma gente y mismo corte.
    const mirar = (foco, extra = {}) => setSearchParams({ sub: ALCANCES.find(([a]) => a === modo)[2], ...(foco ? { foco } : {}), ...extra });

    // Abrir una tarea = ir a la lista con `?tarea=<id>`, que es el mismo camino
    // que usa la campana. Así hay UNA sola forma de abrir una tarea desde fuera
    // de la lista, y el panel de detalle no se duplica en cada pantalla.
    const abrirTarea = (id) => irA({ tarea: id });

    // Acá vivía «finalizar sin salir de Inicio». Se sacó: cerrar una tarea desde
    // un resumen de un solo clic es justo la forma en que se cierran las que no
    // eran. Se abre la tarea y se cierra adentro.

    if (loading) return (
        <div className="flex items-center justify-center py-20 text-slate-400"><Loader2 className="animate-spin" /></div>
    );
    if (error) return (
        <div className="flex flex-col items-center justify-center py-20 text-center gap-2">
            <AlertTriangle className="text-amber-500" size={28} />
            <p className="text-xs text-slate-500">{error}</p>
            <button onClick={cargar} className="text-xs font-semibold text-emerald-600">Reintentar</button>
        </div>
    );

    // OJO: el cliente de la API pasa los nombres a camelCase. Leyendo `vencen_hoy`
    // la tarjeta «Vencen hoy» salía sin número, siempre.
    const r = data.resumen;
    const nombre = (getUser().nombre || '').split(' ')[0];

    return (
        <div className="flex-1 min-h-0 overflow-y-auto flex flex-col gap-3">
            {/* Saludo + accesos rápidos */}
            <div className="flex items-center justify-between flex-wrap gap-2">
                <p className="text-xs text-slate-500">
                    {r.vencidas > 0
                        ? <>Hola{nombre ? ` ${nombre}` : ''}, tienes <b className="text-red-600">{r.vencidas} {r.vencidas === 1 ? 'tarea atrasada' : 'tareas atrasadas'}</b>.</>
                        : r.activas > 0
                            ? <>Hola{nombre ? ` ${nombre}` : ''}, no tienes nada atrasado. Buen día.</>
                            : <>Hola{nombre ? ` ${nombre}` : ''}, no tienes tareas pendientes.</>}
                </p>
                <div className="flex items-center gap-2">
                    <button onClick={() => irA({ nueva: '1' })}
                        className="flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg px-3 py-2 text-xs font-semibold">
                        <Plus size={13} /> Tarea
                    </button>
                    <button onClick={() => setSearchParams({ sub: 'proyectos' })}
                        className="flex items-center gap-1.5 bg-white border border-[#efe8dd] hover:border-emerald-500/50 text-slate-600 rounded-lg px-3 py-2 text-xs font-semibold">
                        <FolderPlus size={13} /> Proyectos
                    </button>
                </div>
            </div>

            <div className="flex items-center gap-1 flex-wrap flex-shrink-0">
                {ALCANCES.filter(([a]) => a !== 'equipo' || esAdmin).map(([a, texto]) => (
                    <button key={a} type="button" onClick={() => elegir(a)} aria-pressed={modo === a}
                        className={`px-2.5 py-1 rounded-md text-[12px] font-medium ${modo === a ? 'bg-slate-900 text-white' : 'bg-[#f6f3ee] text-slate-600 hover:text-slate-900'}`}>{texto}</button>
                ))}
                {empresaFiltro && <span className="text-xs text-sky-700 ml-2">Solo {nombreEmpresa}</span>}
            </div>

            {/* Conteos */}
            <div className="flex flex-wrap gap-2">
                <Tarjeta icono={AlertTriangle} n={r.vencidas} label="Atrasadas" onClick={() => mirar('atrasadas')}
                    tono={{ borde: r.vencidas > 0 ? 'border-red-300' : 'border-[#efe8dd]', icono: 'text-red-500', numero: 'text-red-600' }} />
                <Tarjeta icono={CalendarDays} n={r.vencenHoy} label="Vencen hoy" onClick={() => mirar('hoy')}
                    tono={{ borde: 'border-[#efe8dd]', icono: 'text-amber-500', numero: 'text-amber-600' }} />
                <Tarjeta icono={Clock} n={r.proximas} label={`Próximos ${r.diasProximas} días`} onClick={() => mirar('proximas')}
                    tono={{ borde: 'border-[#efe8dd]', icono: 'text-blue-500', numero: 'text-blue-600' }} />
                <Tarjeta icono={Flame} n={r.criticas} label="Críticas" onClick={() => mirar('criticas')}
                    tono={{ borde: r.criticas > 0 ? 'border-red-200' : 'border-[#efe8dd]', icono: 'text-red-600', numero: 'text-red-700' }} />
                <Tarjeta icono={ListChecks} n={r.activas} label="Abiertas" onClick={() => mirar('', { subtareas: '1' })}
                    tono={{ borde: 'border-[#efe8dd]', icono: 'text-slate-500', numero: 'text-slate-900' }} />
                <Tarjeta icono={CheckCircle2} n={r.recientes} label={`Cerradas en ${r.diasRecientes} días`} onClick={() => mirar('recientes')}
                    tono={{ borde: 'border-[#efe8dd]', icono: 'text-emerald-500', numero: 'text-emerald-600' }} />
            </div>

            {/* PARA ORDENAR · lo que nadie está mirando. Solo aparece si hay algo:
                es la lista de lo que se queda pegado para siempre. */}
            {(r.quietas > 0 || r.madreCerrada > 0 || r.sinResponsable > 0 || r.sinFecha > 0) && (
                <div data-testid="para-ordenar" className="flex items-center gap-x-4 gap-y-1 flex-wrap bg-[#faf7f2] border border-[#efe8dd] rounded-xl px-3.5 py-2 text-xs text-slate-600 flex-shrink-0">
                    <span className="font-semibold text-slate-700">Para ordenar</span>
                    {[['quietas', r.quietas, `sin movimiento hace ${DIAS_QUIETA} días`], ['madre_cerrada', r.madreCerrada, 'abiertas con la madre cerrada'], ['sin_responsable', r.sinResponsable, 'sin responsable'], ['sin_fecha', r.sinFecha, 'sin fecha de entrega']]
                        .filter(([, n]) => n > 0).map(([foco, n, texto]) => (
                            <button key={foco} type="button" onClick={() => mirar(foco)} className="hover:text-emerald-700 hover:underline underline-offset-2"><b className="font-semibold text-slate-800 tabular-nums">{n}</b> {texto}</button>
                        ))}
                </div>
            )}

            {/* Las cuatro listas.
                «Vencen hoy» se agregó el 04-09-2026. La tarjeta de arriba daba
                el número desde el principio, pero las tareas de hoy se
                dibujaban dentro de «Próximas a vencer», mezcladas con las de
                los otros seis días: uno veía el 3 y no tenía dónde ver cuáles
                eran esas tres. Va en segundo lugar, entre lo atrasado y lo que
                viene, que es el orden en que se decide qué hacer ahora. */}
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3 items-start">
                <Bloque titulo="Atrasadas" icono={AlertTriangle} tono="text-red-500" atrasadas
                    tareas={data.vencidas} total={r.vencidas} vacio="Nada atrasado." onVerTodas={() => mirar('atrasadas')} onAbrir={abrirTarea} />
                <Bloque titulo="Vencen hoy" icono={CalendarDays} tono="text-amber-500"
                    tareas={data.hoy || []} total={r.vencenHoy} vacio="Nada vence hoy." onVerTodas={() => mirar('hoy')} onAbrir={abrirTarea} />
                <Bloque titulo="Próximas a vencer" icono={Clock} tono="text-blue-500"
                    tareas={data.proximas} vacio={`Nada vence en los próximos ${r.diasProximas} días.`} total={r.proximas} onVerTodas={() => mirar('proximas')} onAbrir={abrirTarea} />
                <Bloque titulo="Cerradas hace poco" icono={CheckCircle2} tono="text-emerald-500"
                    tareas={data.recientes} total={r.recientes} onVerTodas={() => mirar('recientes')} vacio="Todavía no cierras nada esta semana." onAbrir={abrirTarea} />
            </div>

            {/* MIS ÚLTIMOS TICKETS CREADOS.
                Los cuatro bloques de arriba responden «¿qué me toca?». Este
                responde la otra pregunta, la de quien REPORTA: de lo que yo
                abrí, ¿en qué va y quién lo tiene? Sin esto, quien crea un
                ticket y se lo asigna a otro lo pierde de vista en el momento
                mismo de crearlo.
                Va abajo y a lo ancho: es seguimiento, no la lista del día. */}
            <div className="bg-white border border-[#efe8dd] rounded-2xl overflow-hidden flex-shrink-0">
                <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-[#efe8dd]">
                    <span className="text-xs font-semibold text-slate-600 flex items-center gap-1.5">
                        <PenLine size={13} className="text-sky-500" /> Mis últimos tickets creados
                        {(data.misUltimos || []).length > 0 && (
                            <span className="text-slate-400">({data.misUltimos.length})</span>
                        )}
                    </span>
                    {(data.misUltimos || []).length > 0 && (
                        <button onClick={() => irA({ foco: 'creadas', estado: 'todas' })}
                            className="text-xs font-semibold text-emerald-600 hover:text-emerald-700 flex items-center gap-0.5">
                            Ver todas <ArrowRight size={10} />
                        </button>
                    )}
                </div>
                {/* En dos columnas: son ocho filas cortas y a lo ancho de la
                    pantalla una sola columna deja medio bloque en blanco. */}
                <div className="grid grid-cols-1 lg:grid-cols-2">
                    {(data.misUltimos || []).length === 0
                        ? <p className="text-xs text-slate-400 italic px-3.5 py-5 text-center lg:col-span-2">
                              Todavía no has creado ningún ticket.
                          </p>
                        : data.misUltimos.map(t => (
                            <FilaMio key={t.id} t={t} onAbrir={abrirTarea} />
                        ))}
                </div>
            </div>
        </div>
    );
};

export default InicioPanel;
