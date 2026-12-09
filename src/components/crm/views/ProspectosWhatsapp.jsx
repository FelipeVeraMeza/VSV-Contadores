import React, { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Sparkles, Loader2, X, MessageCircle } from 'lucide-react';
import { toast } from '@/components/ui/use-toast';
import {
    prospectosPorConfirmarApi, decidirProspectoWaApi, revisarProspectosWaApi, archivarProspectosWaApi,
} from '@/services/whatsappService';
import { guardarNecesidadesApi } from '@/services/prospectosService';
import { NOMBRE_TIPO } from '@/lib/calificacionWhatsapp';

// PROSPECTOS DESDE WHATSAPP · 23-10-2026
// 1. «¿Es prospecto?»: lo que la IA sugiere de los números nuevos de MIS
//    WhatsApp. Sí → pasa a Prospectos con qué necesita y cuándo contactarlo.
//    No → no vuelve a aparecer.
// 2. «Revisar los de WhatsApp» (administrador): la IA lee la conversación de
//    cada prospecto que creó el WhatsApp y nadie trabajó, y PROPONE cuáles
//    archivar. Nada se archiva sin marcarlo y confirmar.
// Regla: src/lib/calificacionWhatsapp.js.

const PROPUESTA = {
    archivar: { texto: 'Archivar', estilo: 'text-red-700 bg-red-50 border-red-200' },
    revisar: { texto: 'Revisar a mano', estilo: 'text-slate-600 bg-slate-50 border-slate-200' },
    vincular: { texto: 'Es cliente: vincular', estilo: 'text-blue-700 bg-blue-50 border-blue-200' },
    mantener: { texto: 'Mantener', estilo: 'text-emerald-700 bg-emerald-50 border-emerald-200' },
};

export default function ProspectosWhatsapp({ sessionId, esAdmin, onCambio }) {
    const [pendientes, setPendientes] = useState([]);
    const [abierto, setAbierto] = useState(false);
    const [decidiendo, setDecidiendo] = useState(null);
    const [revision, setRevision] = useState(null);       // { total, resultados }
    const [revisando, setRevisando] = useState(false);
    const [marcados, setMarcados] = useState(new Set());
    const [archivando, setArchivando] = useState(false);

    const cargar = useCallback(async () => {
        try {
            const r = await prospectosPorConfirmarApi(sessionId);
            const d = await r.json();
            setPendientes(Array.isArray(d?.conversaciones) ? d.conversaciones : []);
        } catch { setPendientes([]); }
    }, [sessionId]);
    useEffect(() => { cargar(); }, [cargar]);

    const decidir = async (c, decision) => {
        setDecidiendo(c.id);
        try {
            const r = await decidirProspectoWaApi(sessionId, c.id, { decision });
            const d = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(d.message || 'No se pudo guardar.');
            toast(decision === 'si'
                ? { title: 'Pasó a Prospectos', description: c.califNecesidad || 'Quedó en tu cartera.' }
                : { title: 'Descartado', description: 'Ese número no vuelve a aparecer como posible prospecto.' });
            setPendientes((prev) => prev.filter((x) => x.id !== c.id));
            if (decision === 'si') onCambio?.();
        } catch (e) {
            toast({ variant: 'destructive', title: 'No se pudo guardar', description: e.message });
        }
        setDecidiendo(null);
    };

    const revisar = async () => {
        setRevisando(true);
        try {
            const r = await revisarProspectosWaApi(sessionId);
            const d = await r.json();
            if (!r.ok) throw new Error(d?.message || 'No se pudo revisar.');
            setRevision(d);
            setMarcados(new Set((d.resultados || []).filter((x) => x.propuesta === 'archivar').map((x) => x.personaId)));
        } catch (e) {
            toast({ variant: 'destructive', title: 'No se pudo revisar', description: e.message });
        }
        setRevisando(false);
    };

    const archivar = async () => {
        if (!marcados.size) return;
        if (!window.confirm(`Se archivarán ${marcados.size} prospecto(s): salen de la lista y su número no vuelve a aparecer como prospecto. No se borra nada. ¿Seguir?`)) return;
        setArchivando(true);
        try {
            const r = await archivarProspectosWaApi(sessionId, [...marcados], 'No es prospecto (revisión con IA de los creados por WhatsApp)');
            const d = await r.json();
            if (!r.ok) throw new Error(d?.message || 'No se pudieron archivar.');
            toast({ title: 'Prospectos archivados', description: `${d.archivados} archivado(s).` });
            setRevision(null);
            onCambio?.();
        } catch (e) {
            toast({ variant: 'destructive', title: 'No se archivaron', description: e.message });
        }
        setArchivando(false);
    };

    const alternar = (id) => setMarcados((prev) => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; });

    // QUÉ NECESITA, DESDE LA CONVERSACIÓN · 08-12-2026 (#2). La IA ya escribía
    // la necesidad de cada uno en esta revisión y se perdía al cerrar: 80 de 81
    // prospectos mostraban «Escribió por primera vez…». Se guarda solo donde no
    // hay una necesidad escrita por alguien.
    const conNecesidad = (revision?.resultados || []).filter((x) => x.necesidad && x.propuesta !== 'archivar');
    const [guardandoNec, setGuardandoNec] = useState(false);
    const guardarNecesidades = async () => {
        setGuardandoNec(true);
        try {
            const d = await guardarNecesidadesApi(sessionId, conNecesidad.map((x) => ({ personaId: x.personaId, necesidad: x.necesidad })));
            toast({ title: 'Qué necesita: guardado', description: `${d.guardadas} prospecto(s) ahora dicen qué pidieron.` });
            onCambio?.();
        } catch (e) {
            toast({ variant: 'destructive', title: 'No se guardó', description: e.message });
        }
        setGuardandoNec(false);
    };

    return (
        <>
            {/* COMPACTO · 08-12-2026 (#36). Era una franja de ancho completo con
                un texto fijo; ahora son dos botones que van en la barra de
                Prospectos. La franja de sugerencias aparece solo si hay. */}
            <span className="relative inline-flex items-center gap-1.5">
                {pendientes.length > 0 && (
                    <button onClick={() => setAbierto((v) => !v)}
                        title="Números nuevos de tus WhatsApp en los que la IA vio interés: confirma si son prospectos"
                        className="inline-flex items-center gap-1.5 h-8 rounded-lg border border-amber-300 bg-amber-50 px-2.5 text-[12px] font-medium text-amber-800 hover:bg-amber-100">
                        <Sparkles size={13} /> ¿Es prospecto?
                        <span className="rounded-full bg-amber-200 px-1.5 text-[11px] tabular-nums">{pendientes.length}</span>
                    </button>
                )}
                {esAdmin && (
                    <button onClick={revisar} disabled={revisando}
                        title="La IA lee las conversaciones de los prospectos de WhatsApp que nadie trabajó: propone qué necesita cada uno y cuáles archivar"
                        className="inline-flex items-center gap-1.5 h-8 rounded-lg border border-[#efe8dd] bg-white px-2.5 text-[12px] text-slate-700 hover:border-slate-300 disabled:opacity-50">
                        {revisando ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} className="text-amber-500" />}
                        {revisando ? 'Leyendo conversaciones…' : 'Revisar con IA'}
                    </button>
                )}
            {abierto && pendientes.length > 0 && (
                <div className="absolute left-0 top-10 z-30 w-[min(560px,90vw)] rounded-xl border border-amber-200 bg-white shadow-xl divide-y divide-amber-100 max-h-80 overflow-auto">
                    {pendientes.map((c) => (
                        <div key={c.id} className="flex items-start gap-3 px-3 py-2">
                            <div className="min-w-0 flex-1">
                                <p className="text-[12px] text-slate-900 truncate">
                                    <span className="font-medium">{c.nombreContacto || c.telefono || 'Sin nombre'}</span>
                                    <span className="text-slate-400"> · {c.telefono} · WhatsApp «{c.sesionNombre}»</span>
                                </p>
                                {c.califNecesidad && <p className="text-[12px] text-slate-700">{c.califNecesidad}</p>}
                                <p className="text-[11px] text-slate-500 truncate">
                                    {c.califRazon}{c.califConfianza ? ` · confianza ${c.califConfianza}` : ''}{c.califProximo ? ` · contactar el ${c.califProximo.split('-').reverse().join('-')}` : ''}
                                </p>
                            </div>
                            <button onClick={() => decidir(c, 'si')} disabled={decidiendo === c.id}
                                className="shrink-0 rounded-md bg-emerald-600 px-2.5 py-1 text-[12px] text-white hover:bg-emerald-700 disabled:opacity-50">Es prospecto</button>
                            <button onClick={() => decidir(c, 'no')} disabled={decidiendo === c.id}
                                className="shrink-0 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[12px] text-slate-700 hover:border-red-300 hover:text-red-700 disabled:opacity-50">No es prospecto</button>
                        </div>
                    ))}
                </div>
            )}
            </span>

            {revision && createPortal(
                <div className="fixed inset-0 z-[140] bg-black/40 flex items-center justify-center p-4" onClick={() => !archivando && setRevision(null)}>
                    <div className="w-full max-w-4xl bg-white rounded-xl border border-slate-200 shadow-2xl max-h-[90vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
                        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
                            <div>
                                <h3 className="text-[13px] font-semibold text-slate-900">Prospectos creados por WhatsApp que nadie trabajó</h3>
                                <p className="text-[11px] text-slate-500">
                                    {revision.total} revisados por la IA · {revision.resultados.filter((x) => x.propuesta === 'archivar').length} propuestos para archivar. Marca o desmarca antes de archivar.
                                </p>
                            </div>
                            <button onClick={() => setRevision(null)} className="text-slate-400 hover:text-slate-700"><X size={16} /></button>
                        </div>
                        <div className="flex-1 overflow-auto">
                            <table className="w-full text-[12px]">
                                <thead className="sticky top-0 bg-white">
                                    <tr className="text-left text-[11px] text-slate-500 border-b border-slate-200">
                                        <th className="py-1.5 pl-5 pr-2 w-8"></th>
                                        <th className="py-1.5 pr-3 font-medium">Contacto</th>
                                        <th className="py-1.5 pr-3 font-medium">La IA dice</th>
                                        <th className="py-1.5 pr-5 font-medium">Propuesta</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {revision.resultados.map((x) => (
                                        <tr key={x.personaId} className="border-b border-slate-100 align-top hover:bg-slate-50 cursor-pointer" onClick={() => alternar(x.personaId)}>
                                            <td className="py-1.5 pl-5 pr-2"><input type="checkbox" readOnly checked={marcados.has(x.personaId)} /></td>
                                            <td className="py-1.5 pr-3">
                                                <span className="text-slate-900">{x.nombre}</span>
                                                <span className="block text-[11px] text-slate-400">{x.telefono}</span>
                                            </td>
                                            <td className="py-1.5 pr-3 text-slate-700">
                                                {NOMBRE_TIPO[x.tipo] || x.tipo}{x.confianza ? <span className="text-slate-400"> · {x.confianza}</span> : null}
                                                {x.necesidad && <span className="block text-[11px] text-slate-600">{x.necesidad}</span>}
                                                {x.razon && <span className="block text-[11px] text-slate-400">{x.razon}</span>}
                                            </td>
                                            <td className="py-1.5 pr-5">
                                                <span className={`inline-block rounded border px-1.5 py-0.5 text-[11px] ${PROPUESTA[x.propuesta]?.estilo || ''}`}>{PROPUESTA[x.propuesta]?.texto || x.propuesta}</span>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                        <div className="px-5 py-3 border-t border-slate-200 flex items-center justify-between gap-3">
                            <p className="text-[11px] text-slate-400">Archivar no borra: el prospecto sale de la lista y su número no vuelve a crearse solo.</p>
                            <div className="flex items-center gap-2">
                                <button onClick={() => setRevision(null)} className="text-[12px] font-medium text-slate-600 hover:text-slate-900 px-3 py-1.5">Cerrar</button>
                                {conNecesidad.length > 0 && (
                                    <button onClick={guardarNecesidades} disabled={guardandoNec}
                                        title="Escribe en «Qué necesita» lo que la IA leyó en cada conversación (solo donde está vacío)"
                                        className="text-[12px] font-medium border border-emerald-600 text-emerald-700 px-3.5 py-1.5 rounded-md hover:bg-emerald-50 disabled:opacity-40">
                                        {guardandoNec ? 'Guardando…' : `Guardar qué necesita (${conNecesidad.length})`}
                                    </button>
                                )}
                                <button onClick={archivar} disabled={archivando || !marcados.size}
                                    className="text-[12px] font-medium bg-slate-900 text-white px-3.5 py-1.5 rounded-md hover:bg-slate-700 disabled:opacity-40">
                                    {archivando ? 'Archivando…' : `Archivar ${marcados.size}`}
                                </button>
                            </div>
                        </div>
                    </div>
                </div>,
                document.body)}
        </>
    );
}
