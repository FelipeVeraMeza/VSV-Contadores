// =====================================================================
// LAS TAREAS ABIERTAS CON UN CLIENTE
// ---------------------------------------------------------------------
// POR QUÉ EXISTE
// Pedido del dueño: «necesito que todo esté unido, es decir, si hay cambios en
// uno haga cambios en el otro».
//
// La ficha tenía un botón «Tareas» que decía «ver las tareas pendientes con este
// cliente» y llevaba a la lista COMPLETA sin filtrar. Prometía una cosa y hacía
// otra.
//
// Y el vínculo ya existía en los dos lados: `tarea.empresa_id` en la base, y el
// panel de tareas ya deja elegir la empresa al crear una. Lo que faltaba era el
// camino de vuelta. Medido el 17-09-2026: de 661 tareas, NINGUNA tenía empresa
// asignada. Se podía vincular, pero el vínculo no se veía en ninguna parte, así
// que nadie lo usaba.
//
// QUÉ MUESTRA
// Las tareas madre, lo vencido arriba, con su responsable y cuántas subtareas
// abiertas le quedan. Las subtareas no se listan sueltas: una madre con 20
// llenaría la ficha con 21 filas de lo mismo.
// =====================================================================
import React, { useState, useEffect, useCallback } from 'react';
import { Loader2, Layers, AlertTriangle, User, CheckCircle2 } from 'lucide-react';
import { tareasDeEmpresaApi } from '@/services/crmService';

const getSessionId = () => {
    try { return JSON.parse(localStorage.getItem('user') || '{}').sessionId; } catch { return null; }
};

const fecha = (f) => f ? new Date(f).toLocaleDateString('es-CL') : null;

const ESTADO = {
    pendiente:   { txt: 'Pendiente',   c: 'text-slate-600 bg-slate-100 border-slate-200' },
    en_proceso:  { txt: 'En proceso',  c: 'text-sky-700 bg-sky-50 border-sky-200' },
    en_revision: { txt: 'En revisión', c: 'text-violet-700 bg-violet-50 border-violet-200' },
    completada:  { txt: 'Hecha',       c: 'text-emerald-700 bg-emerald-50 border-emerald-200' },
    cancelada:   { txt: 'Cancelada',   c: 'text-slate-400 bg-slate-50 border-slate-200' },
};

// Solo se pintan las que exigen atención. Pintar «media» y «baja» de colores
// deja la lista entera de colores y entonces ninguno significa nada.
const PRIORIDAD = {
    critica: 'text-red-700 bg-red-50 border-red-200',
    alta:    'text-amber-700 bg-amber-50 border-amber-200',
};

const TareasDelCliente = ({ empresaId, limite = 8 }) => {
    const [datos, setDatos] = useState(null);
    const [cargando, setCargando] = useState(true);
    const [error, setError] = useState(null);

    const cargar = useCallback(async () => {
        if (!empresaId) return;
        setCargando(true); setError(null);
        try {
            const r = await tareasDeEmpresaApi(getSessionId(), empresaId, limite);
            const d = await r.json();
            if (!d.success) throw new Error(d.message || 'No se pudieron cargar.');
            setDatos(d);
        } catch (e) { setError(e.message); }
        finally { setCargando(false); }
    }, [empresaId, limite]);

    useEffect(() => { cargar(); }, [cargar]);

    if (cargando) return (
        <div className="flex items-center gap-2 text-[11px] text-slate-400 py-2">
            <Loader2 size={12} className="animate-spin" /> Cargando tareas…
        </div>
    );
    if (error) return (
        <p className="text-[11px] text-amber-700 flex items-center gap-1.5 py-2">
            <AlertTriangle size={12} /> {error}
        </p>
    );

    const tareas = datos?.tareas || [];

    // Sin tareas no se calla: se dice que se pueden vincular. Si no, parece que
    // la sección estuviera rota, que es justo lo que pasaba antes.
    if (!tareas.length) return (
        <p className="text-[11px] text-slate-400 italic py-2">
            No hay tareas asociadas a este cliente. Se vinculan al crear la tarea,
            eligiendo la empresa.
        </p>
    );

    return (
        <div className="flex flex-col gap-1">
            {datos.vencidas > 0 && (
                <p className="text-[10px] text-red-700 bg-red-500/10 border border-red-500/25 rounded-lg px-2.5 py-1.5 mb-1">
                    {datos.vencidas === 1
                        ? 'Hay 1 tarea vencida con este cliente.'
                        : `Hay ${datos.vencidas} tareas vencidas con este cliente.`}
                </p>
            )}

            {tareas.map(t => {
                const e = ESTADO[t.estado] || ESTADO.pendiente;
                const cerrada = t.estado === 'completada' || t.estado === 'cancelada';
                const venceTxt = fecha(t.venceAt);
                return (
                    <div key={t.id}
                         className={`flex items-center gap-2.5 bg-white border rounded-lg px-2.5 py-1.5 ${
                            t.vencida ? 'border-red-200' : 'border-[#efe8dd]'}`}>
                        {cerrada
                            ? <CheckCircle2 size={12} className="text-emerald-400 shrink-0" />
                            : <Layers size={12} className={t.vencida ? 'text-red-400 shrink-0' : 'text-slate-300 shrink-0'} />}

                        <span className="min-w-0 flex-1">
                            <span className="flex items-center gap-1.5 flex-wrap">
                                <span className={`text-[11px] font-bold truncate ${
                                    cerrada ? 'text-slate-400 line-through' : 'text-slate-800'}`}>
                                    {t.titulo}
                                </span>
                                <span className={`text-[8px] font-black uppercase tracking-widest px-1.5 py-0.5 rounded border ${e.c}`}>
                                    {e.txt}
                                </span>
                                {!cerrada && PRIORIDAD[t.prioridad] && (
                                    <span className={`text-[8px] font-black uppercase tracking-widest px-1.5 py-0.5 rounded border ${PRIORIDAD[t.prioridad]}`}>
                                        {t.prioridad}
                                    </span>
                                )}
                            </span>
                            <span className="flex items-center gap-2 mt-0.5 flex-wrap">
                                {venceTxt && (
                                    <span className={`text-[9px] ${t.vencida ? 'text-red-600 font-bold' : 'text-slate-400'}`}>
                                        {t.vencida ? 'Venció' : 'Vence'} {venceTxt}
                                    </span>
                                )}
                                {t.responsable && (
                                    <span className="text-[9px] text-slate-400 flex items-center gap-0.5">
                                        <User size={8} /> {t.responsable}
                                    </span>
                                )}
                                {t.subtareasAbiertas > 0 && (
                                    <span className="text-[9px] text-sky-700">
                                        {t.subtareasAbiertas === 1
                                            ? '1 subtarea abierta'
                                            : `${t.subtareasAbiertas} subtareas abiertas`}
                                    </span>
                                )}
                            </span>
                        </span>
                    </div>
                );
            })}

            {/* «3 de 12»: el listado viene limitado y sin esto uno creería que
                el cliente tiene solo las que se ven. */}
            {datos.total > tareas.length && (
                <p className="text-[9px] text-slate-400 px-1 pt-1">
                    Se muestran {tareas.length} de {datos.total} · {datos.abiertas} abiertas
                </p>
            )}
        </div>
    );
};

export default TareasDelCliente;
