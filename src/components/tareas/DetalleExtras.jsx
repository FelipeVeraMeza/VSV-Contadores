// =====================================================================
// PIEZAS DEL DETALLE DE UNA TAREA · 23-12-2026
//   Historial   · quién cambió qué y cuándo (sale de la bitácora)
//   MoverTarea  · colgarla de otra madre, o sacarla de la que tiene
//   copiarEnlace· el enlace directo, para pegarlo en WhatsApp o en un correo
//   Parecidas   · al crear: las abiertas que ya se llaman casi igual
// =====================================================================
import React, { useEffect, useState } from 'react';
import { CornerDownRight, History, Loader2, X } from 'lucide-react';
import { toast } from '@/components/ui/use-toast';
import { actualizarTareaApi, listarTareasApi } from '@/services/crmService';
import { NOMBRE_ESTADO } from '@/lib/tareas';

const cuando = (v) => new Date(v).toLocaleString('es-CL', { timeZone: 'America/Santiago', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).replace(',', '');

export const Historial = ({ filas }) => {
    const [abierto, setAbierto] = useState(false);
    if (!filas?.length) return <p className="text-xs text-slate-400">Los cambios de esta tarea quedan anotados desde el 23-12-2026. Todavía no hay ninguno.</p>;
    const visibles = abierto ? filas : filas.slice(0, 3);
    return (
        <div data-testid="historial">
            <span className="text-xs font-medium text-slate-500 flex items-center gap-1.5 mb-1.5"><History size={13} /> Historial de cambios</span>
            <ul className="space-y-1">
                {visibles.map((h, i) => (
                    <li key={`${h.cuando}-${i}`} className="text-xs text-slate-600 break-words">
                        <span className="text-slate-400 tabular-nums">{cuando(h.cuando)}</span> · <b className="font-medium text-slate-700">{h.quien}</b>: {h.texto}{h.porque ? ` (${h.porque})` : ''}
                    </li>
                ))}
            </ul>
            {filas.length > 3 && <button type="button" onClick={() => setAbierto((v) => !v)} className="mt-1 text-xs font-medium text-emerald-700 hover:underline underline-offset-2">{abierto ? 'Ver menos' : `Ver los ${filas.length} cambios`}</button>}
        </div>
    );
};

export const MoverTarea = ({ sessionId, tarea, onMovida }) => {
    const [abierto, setAbierto] = useState(false);
    const [q, setQ] = useState('');
    const [res, setRes] = useState(null);
    const [ocupado, setOcupado] = useState(false);
    useEffect(() => {
        const texto = q.trim();
        if (!abierto || texto.length < 2) { setRes(null); return undefined; }
        let vivo = true;
        const t = setTimeout(async () => {
            try {
                const d = await (await listarTareasApi(sessionId, { ambito: 'todas', estado: 'activas', q: texto, limite: 30 })).json();
                // Solo donde cabe: ni ella misma, ni sus hijas, ni la madre que ya tiene.
                if (vivo) setRes((d.tareas || []).filter((x) => x.id !== tarea.id && x.parentId !== tarea.id && x.id !== tarea.parentId && x.titulo.toLowerCase().includes(texto.toLowerCase())).slice(0, 8));
            } catch { if (vivo) setRes([]); }
        }, 300);
        return () => { vivo = false; clearTimeout(t); };
    }, [q, abierto, sessionId, tarea.id, tarea.parentId]);
    const mover = async (parentId, nombre) => {
        setOcupado(true);
        try {
            const r = await actualizarTareaApi(sessionId, tarea.id, { parentId });
            const d = await r.json().catch(() => ({}));
            if (!r.ok || !d.success) throw new Error(d.message || 'No se pudo mover.');
            toast({ title: parentId ? 'Tarea movida' : 'Ahora es una tarea principal', description: nombre ? `Quedó dentro de «${nombre}».` : undefined });
            setAbierto(false); setQ(''); onMovida();
        } catch (e) { toast({ variant: 'destructive', title: 'No se pudo mover', description: e.message }); }
        finally { setOcupado(false); }
    };
    const enlace = 'text-xs font-medium text-slate-500 hover:text-emerald-700 disabled:opacity-50';
    return (
        <div>
            <div className="flex items-center gap-3 flex-wrap">
                <button type="button" disabled={ocupado} onClick={() => setAbierto((v) => !v)} className={`${enlace} flex items-center gap-1`}><CornerDownRight size={12} /> {tarea.parentId ? 'Mover a otra tarea madre' : 'Poner dentro de otra tarea'}</button>
                {tarea.parentId && <button type="button" disabled={ocupado} onClick={() => mover(null)} className={enlace}>Sacar de su madre</button>}
                {ocupado && <Loader2 size={12} className="animate-spin text-slate-400" />}
            </div>
            {abierto && (
                <div className="mt-1.5 border border-[#efe8dd] rounded-lg bg-white p-2">
                    <div className="flex items-center gap-2">
                        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Escribe el nombre de la tarea madre" aria-label="Buscar la tarea madre" className="flex-1 min-w-0 bg-slate-50 border border-[#efe8dd] rounded-md px-2 py-1 text-xs outline-none focus:border-emerald-500" />
                        <button type="button" onClick={() => setAbierto(false)} aria-label="Cerrar" className="text-slate-400 hover:text-slate-700"><X size={13} /></button>
                    </div>
                    {res?.map((x) => (
                        <button type="button" key={x.id} disabled={ocupado} onClick={() => mover(x.id, x.titulo)} className="block w-full text-left px-2 py-1.5 mt-1 rounded-md text-xs text-slate-700 hover:bg-emerald-50 truncate">
                            {x.titulo}{x.padreTitulo && <span className="text-slate-400"> · en {x.padreTitulo}</span>}
                        </button>
                    ))}
                    {res && !res.length && <p className="px-2 py-1.5 text-xs text-slate-400">Ninguna tarea abierta se llama así.</p>}
                </div>
            )}
        </div>
    );
};

export const copiarEnlace = async (id) => {
    const url = `${window.location.origin}${window.location.pathname}?sub=todas&tarea=${id}`;
    try { await navigator.clipboard.writeText(url); toast({ title: 'Enlace copiado', description: 'Abre esta tarea a cualquiera del equipo que pueda verla.' }); }
    catch { window.prompt('Copia el enlace de la tarea:', url); }
};

const llano = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9ñ ]+/g, ' ').replace(/\s+/g, ' ').trim();
/** Hay tareas repetidas porque nadie sabía que ya existía. Avisa; no impide crear. */
export const Parecidas = ({ sessionId, titulo }) => {
    const [res, setRes] = useState([]);
    useEffect(() => {
        const texto = titulo.trim();
        if (texto.length < 6) { setRes([]); return undefined; }
        let vivo = true;
        const t = setTimeout(async () => {
            try {
                const d = await (await listarTareasApi(sessionId, { ambito: 'todas', estado: 'activas', q: texto, limite: 10 })).json();
                if (vivo) setRes((d.tareas || []).filter((x) => llano(x.titulo).includes(llano(texto))).slice(0, 3));
            } catch { if (vivo) setRes([]); }
        }, 450);
        return () => { vivo = false; clearTimeout(t); };
    }, [titulo, sessionId]);
    if (!res.length) return null;
    return (
        <div data-testid="parecidas" className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
            Ya hay {res.length === 1 ? 'una tarea abierta parecida' : 'tareas abiertas parecidas'}:
            {res.map((x) => (
                <a key={x.id} href={`?sub=todas&tarea=${x.id}`} target="_blank" rel="noreferrer" className="block truncate underline underline-offset-2 hover:text-amber-950">
                    {x.titulo} · {NOMBRE_ESTADO[x.estado]}{x.responsableNombre ? ` · ${x.responsableNombre}` : ''}
                </a>
            ))}
        </div>
    );
};
