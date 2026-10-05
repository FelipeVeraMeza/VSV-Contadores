// =====================================================================
// AGENDA DE LA REUNIÓN · las tareas que se van a revisar
// ---------------------------------------------------------------------
// EL PEDIDO
// «¿Podemos agregar qué tareas vamos a ver? Se añaden tareas y se pueden
// colocar listo o comentarios al respecto, en vez de ir buscando por fuera de
// la página todo el camino.»
//
// POR QUÉ EXISTE
// Antes, lo acordado en una reunión iba a un `textarea` suelto: párrafos que
// nadie vuelve a leer, y la tarea de la que se habló nunca se entera. De las 8
// reuniones de la organización, UNA tenía notas escritas.
//
// Acá cada tarea del temario es una fila con lo suyo: se marca que se revisó,
// en qué quedó, y se escribe el acuerdo. Ese acuerdo NO se guarda en la
// reunión: se guarda como comentario de la TAREA, junto a todos los demás.
// Quien abra la tarea dentro de tres semanas lo va a ver sin saber que hubo
// una reunión.
//
// LO QUE ESTE PANEL NO HACE
// Cambiar el estado real de la tarea. «Completada» acá significa «así quedó
// según la reunión», y deja el acuerdo escrito; moverla de verdad sigue siendo
// decisión de quien responde por ella. La razón es concreta: la tabla `tarea`
// no guarda historial de estados, así que un cambio hecho por error no se
// puede deshacer «a como estaba».
// =====================================================================
import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
    ListChecks, Plus, X, Check, Loader2, Search, MessageSquare,
    CircleDot, Ban, CheckCircle2,
} from 'lucide-react';
import {
    agendaApi, agregarATemarioApi, anotarEnTemarioApi, quitarDelTemarioApi,
} from '@/services/reunionesService';
import { listarTareasApi } from '@/services/crmService';
import { conExito } from '@/services/apiClient';

const getSessionId = () => {
    try { return JSON.parse(localStorage.getItem('user') || '{}').sessionId; } catch { return null; }
};

// Los tres estados en que puede quedar una tarea al cerrarse el punto.
// «Bloqueada» no existe como estado de tarea a propósito: es información de la
// reunión —«no se puede avanzar hasta que X»— y merece registrarse igual.
const CIERRES = [
    { id: 'completada', etiqueta: 'Lista',     Icono: CheckCircle2, color: 'text-emerald-600', fondo: 'bg-emerald-50 border-emerald-200' },
    { id: 'pendiente',  etiqueta: 'Sigue',     Icono: CircleDot,   color: 'text-slate-500',   fondo: 'bg-slate-50 border-slate-200' },
    { id: 'bloqueada',  etiqueta: 'Bloqueada', Icono: Ban,         color: 'text-amber-600',   fondo: 'bg-amber-50 border-amber-200' },
];

const COLOR_PRIORIDAD = {
    critica: 'bg-rose-500', alta: 'bg-orange-400', media: 'bg-slate-300', baja: 'bg-slate-200',
};

// ── Una fila del temario ─────────────────────────────────────────────
const Fila = ({ item, onAnotar, onQuitar, editable }) => {
    const [texto, setTexto] = useState(item.comentario || '');
    const [guardando, setGuardando] = useState(false);
    const [abierto, setAbierto] = useState(false);

    // Si el comentario cambió en el servidor (otra persona lo escribió), se
    // refleja acá — salvo que este usuario esté escribiendo, para no pisarle
    // lo que lleva tecleado.
    useEffect(() => {
        if (!abierto) setTexto(item.comentario || '');
    }, [item.comentario, abierto]);

    const anotar = async (cambios) => {
        setGuardando(true);
        try { await onAnotar(item.tareaId, cambios); } finally { setGuardando(false); }
    };

    const guardarComentario = async () => {
        const limpio = texto.trim();
        if (!limpio || limpio === (item.comentario || '')) { setAbierto(false); return; }
        await anotar({ comentario: limpio, revisada: true });
        setAbierto(false);
    };

    const cierre = CIERRES.find(c => c.id === item.estadoAlCierre);

    return (
        <div className={`border rounded-xl px-3 py-2.5 transition-colors ${
            item.revisada ? 'bg-white border-[#efe8dd]' : 'bg-[#fdfcfa] border-[#efe8dd]'}`}>
            <div className="flex items-start gap-2.5">
                {/* Revisada: es un hecho —se habló de ella—, no una opinión. */}
                <button
                    onClick={() => editable && anotar({ revisada: !item.revisada })}
                    disabled={!editable || guardando}
                    title={item.revisada ? 'Se revisó en esta reunión' : 'Marcar como revisada'}
                    className={`mt-0.5 w-4 h-4 rounded border shrink-0 flex items-center justify-center transition-colors ${
                        item.revisada ? 'bg-emerald-600 border-emerald-600' : 'bg-white border-slate-300 hover:border-emerald-500'}`}>
                    {item.revisada && <Check size={11} className="text-white" strokeWidth={3} />}
                </button>

                <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                        <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${COLOR_PRIORIDAD[item.prioridad] || 'bg-slate-200'}`}
                              title={`Prioridad ${item.prioridad}`} />
                        <span className={`text-[12px] font-medium truncate ${
                            item.revisada ? 'text-slate-900' : 'text-slate-600'}`}>
                            {item.titulo}
                        </span>
                        {item.subtareas > 0 && (
                            <span className="text-[10px] text-slate-400 shrink-0 tabular-nums">
                                {item.subtareasHechas}/{item.subtareas}
                            </span>
                        )}
                    </div>
                    <div className="flex items-center gap-2 mt-0.5 text-[10.5px] text-slate-400">
                        {item.responsableNombre && <span className="truncate">{item.responsableNombre}</span>}
                        {item.proyectoNombre && <span className="truncate">· {item.proyectoNombre}</span>}
                    </div>
                </div>

                {editable && (
                    <button onClick={() => onQuitar(item.tareaId)}
                        title="Quitar del temario"
                        className="text-slate-300 hover:text-rose-500 shrink-0 mt-0.5">
                        <X size={13} />
                    </button>
                )}
            </div>

            {/* En qué quedó */}
            {editable && (
                <div className="flex items-center gap-1 mt-2 ml-6.5 pl-0.5">
                    {CIERRES.map(({ id, etiqueta, Icono, color, fondo }) => {
                        const activo = item.estadoAlCierre === id;
                        return (
                            <button key={id} disabled={guardando}
                                onClick={() => anotar({ estadoAlCierre: activo ? null : id, revisada: true })}
                                className={`flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10.5px] font-medium transition-colors ${
                                    activo ? `${fondo} ${color}` : 'bg-white border-[#efe8dd] text-slate-400 hover:text-slate-600'}`}>
                                <Icono size={10} /> {etiqueta}
                            </button>
                        );
                    })}
                    <button onClick={() => setAbierto(v => !v)}
                        className={`flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10.5px] font-medium transition-colors ${
                            item.comentario ? 'bg-sky-50 border-sky-200 text-sky-700'
                                            : 'bg-white border-[#efe8dd] text-slate-400 hover:text-slate-600'}`}>
                        <MessageSquare size={10} /> {item.comentario ? 'Acuerdo' : 'Anotar'}
                    </button>
                    {guardando && <Loader2 size={11} className="animate-spin text-slate-300" />}
                </div>
            )}

            {/* El acuerdo ya escrito, cuando el panel está cerrado */}
            {!abierto && item.comentario && (
                <p className="mt-2 ml-6.5 text-[11px] text-slate-600 bg-sky-50/60 border-l-2 border-sky-200 pl-2 py-1 rounded-r">
                    {item.comentario}
                </p>
            )}

            {/* Escribir el acuerdo */}
            {abierto && editable && (
                <div className="mt-2 ml-6.5">
                    <textarea rows={2} value={texto} onChange={(e) => setTexto(e.target.value)}
                        autoFocus
                        placeholder="Qué se acordó sobre esta tarea…"
                        className="w-full bg-white border border-[#efe8dd] rounded-lg px-2.5 py-1.5 text-[11.5px] text-slate-900 outline-none focus:border-emerald-500 resize-none" />
                    <div className="flex items-center gap-2 mt-1">
                        <button onClick={guardarComentario} disabled={guardando}
                            className="flex items-center gap-1 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg px-2.5 py-1 text-[10.5px] font-bold">
                            {guardando ? <Loader2 size={10} className="animate-spin" /> : <Check size={10} />} Guardar
                        </button>
                        <button onClick={() => { setTexto(item.comentario || ''); setAbierto(false); }}
                            className="text-[10.5px] text-slate-400 hover:text-slate-600">Cancelar</button>
                        <span className="text-[10px] text-slate-400 ml-auto">Queda en el historial de la tarea</span>
                    </div>
                </div>
            )}
        </div>
    );
};

// ── El panel ─────────────────────────────────────────────────────────
const AgendaReunion = ({ reunionId, editable = true }) => {
    const [agenda, setAgenda] = useState([]);
    const [resumen, setResumen] = useState(null);
    const [cargando, setCargando] = useState(true);
    const [error, setError] = useState(null);
    const [buscando, setBuscando] = useState(false);
    const [texto, setTexto] = useState('');
    const [resultados, setResultados] = useState([]);
    const temporizador = useRef(null);

    const cargar = useCallback(async () => {
        try {
            const r = await agendaApi(getSessionId(), reunionId);
            const d = await r.json();
            if (!d.success) throw new Error(d.message || 'No se pudo cargar el temario.');
            setAgenda(d.agenda || []);
            setResumen(d.resumen || null);
            setError(null);
        } catch (e) { setError(e.message); }
        finally { setCargando(false); }
    }, [reunionId]);

    useEffect(() => { cargar(); }, [cargar]);

    // La búsqueda espera a que se deje de escribir: sin esto, cada tecla es una
    // consulta al servidor y las respuestas llegan desordenadas.
    useEffect(() => {
        if (!buscando) return;
        clearTimeout(temporizador.current);
        if (texto.trim().length < 2) { setResultados([]); return; }
        // El respiro ordena las PETICIONES, no las respuestas: una lenta podía
        // volver después de la siguiente y dejar resultados de otro texto.
        let vivo = true;
        temporizador.current = setTimeout(async () => {
            try {
                // El parámetro se llama `ambito`, NO `alcance`: el servidor lee
                // `ambitoPedido(req)` y un nombre distinto no da error, solo se
                // ignora en silencio y devuelve otro conjunto de tareas.
                const r = await listarTareasApi(getSessionId(), { q: texto.trim(), limite: 8, ambito: 'todas' });
                const d = await r.json();
                if (!vivo) return;
                const yaEstan = new Set(agenda.map(a => a.tareaId));
                setResultados((d.tareas || []).filter(t => !yaEstan.has(t.id)));
            } catch { if (vivo) setResultados([]); }
        }, 250);
        return () => { vivo = false; clearTimeout(temporizador.current); };
    }, [texto, buscando, agenda]);

    const agregar = async (tareaId) => {
        try {
            await conExito(agregarATemarioApi(getSessionId(), reunionId, tareaId));
            setTexto(''); setResultados([]);
            await cargar();
        } catch (e) { setError(e.message); }
    };

    const anotar = async (tareaId, cambios) => {
        // Se pinta al tiro y se confirma después: marcar una casilla no debería
        // esperar al servidor para verse.
        setAgenda(prev => prev.map(i => i.tareaId === tareaId ? { ...i, ...cambios } : i));
        try {
            await conExito(anotarEnTemarioApi(getSessionId(), reunionId, tareaId, cambios));
            await cargar();
        } catch (e) { setError(e.message); await cargar(); }
    };

    const quitar = async (tareaId) => {
        setAgenda(prev => prev.filter(i => i.tareaId !== tareaId));
        // Si el servidor lo rechaza (no eres quien convocó, la reunión terminó),
        // el punto volvía a aparecer sin explicación: ahora se dice por qué.
        try { await conExito(quitarDelTemarioApi(getSessionId(), reunionId, tareaId)); await cargar(); }
        catch (e) { setError(e.message); await cargar(); }
    };

    return (
        <section>
            <div className="flex items-center justify-between mb-1.5">
                <p className="text-[9px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-1.5">
                    <ListChecks size={11} /> Qué se revisa
                    {agenda.length > 0 && (
                        <span className="text-slate-400 font-bold tabular-nums normal-case tracking-normal">
                            · {resumen?.revisadas || 0} de {agenda.length}
                        </span>
                    )}
                </p>
                {editable && (
                    <button onClick={() => { setBuscando(v => !v); setTexto(''); setResultados([]); }}
                        className="flex items-center gap-1 text-[10.5px] font-bold text-emerald-700 hover:text-emerald-600">
                        <Plus size={11} /> Agregar tarea
                    </button>
                )}
            </div>

            {error && (
                <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 mb-2">
                    {error}
                </p>
            )}

            {/* Buscador */}
            {buscando && editable && (
                <div className="mb-2">
                    <div className="relative">
                        <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-300" />
                        <input value={texto} onChange={(e) => setTexto(e.target.value)} autoFocus
                            placeholder="Buscar una tarea por su título…"
                            className="w-full bg-white border border-[#efe8dd] rounded-lg pl-7 pr-2.5 py-1.5 text-[11.5px] text-slate-900 outline-none focus:border-emerald-500" />
                    </div>
                    {resultados.length > 0 && (
                        <div className="mt-1 bg-white border border-[#efe8dd] rounded-lg overflow-hidden">
                            {resultados.map(t => (
                                <button key={t.id} onClick={() => agregar(t.id)}
                                    className="w-full text-left px-2.5 py-1.5 hover:bg-slate-50 flex items-center gap-2 border-b border-[#f5f0e8] last:border-0">
                                    <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${COLOR_PRIORIDAD[t.prioridad] || 'bg-slate-200'}`} />
                                    <span className="text-[11.5px] text-slate-700 truncate">{t.titulo}</span>
                                    {t.proyectoNombre && (
                                        <span className="text-[10px] text-slate-400 ml-auto shrink-0 truncate max-w-[40%]">
                                            {t.proyectoNombre}
                                        </span>
                                    )}
                                </button>
                            ))}
                        </div>
                    )}
                    {texto.trim().length >= 2 && resultados.length === 0 && (
                        <p className="text-[10.5px] text-slate-400 mt-1 px-1">
                            No hay tareas con ese título, o ya están en el temario.
                        </p>
                    )}
                </div>
            )}

            {/* El temario */}
            {cargando ? (
                <div className="flex justify-center py-4"><Loader2 size={14} className="animate-spin text-slate-300" /></div>
            ) : agenda.length === 0 ? (
                <p className="text-[11px] text-slate-400 py-2">
                    Sin tareas en el temario. Agrégalas antes de la reunión y quedan a mano
                    para revisarlas una por una.
                </p>
            ) : (
                <div className="flex flex-col gap-1.5">
                    {agenda.map(item => (
                        <Fila key={item.tareaId} item={item} onAnotar={anotar} onQuitar={quitar} editable={editable} />
                    ))}
                </div>
            )}

            {/* El resumen del acta. Solo aparece cuando hay algo que resumir:
                con cero revisadas es una fila de ceros que no dice nada. */}
            {resumen && resumen.revisadas > 0 && (
                <div className="mt-2 flex items-center gap-3 text-[10.5px] text-slate-500 bg-[#fdfcfa] border border-[#efe8dd] rounded-lg px-3 py-1.5">
                    <span className="tabular-nums"><b className="text-slate-700">{resumen.revisadas}</b> revisadas</span>
                    {resumen.completadas > 0 && <span className="tabular-nums text-emerald-700">{resumen.completadas} listas</span>}
                    {resumen.pendientes > 0 && <span className="tabular-nums">{resumen.pendientes} siguen</span>}
                    {resumen.bloqueadas > 0 && <span className="tabular-nums text-amber-700">{resumen.bloqueadas} bloqueadas</span>}
                    {resumen.conAcuerdo > 0 && <span className="tabular-nums ml-auto">{resumen.conAcuerdo} con acuerdo</span>}
                </div>
            )}
        </section>
    );
};

export default AgendaReunion;
