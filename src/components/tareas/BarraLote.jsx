// =====================================================================
// CAMBIAR VARIAS TAREAS A LA VEZ · 23-12-2026
// ---------------------------------------------------------------------
// Aparece al apretar «Elegir varias» en la lista. No hace nada solo: cada cambio
// se elige acá, dice a cuántas toca y trae «Deshacer». Cerrar y archivar
// preguntan antes, porque sacan las tareas de la vista.
// Las reglas viven en el servidor (controllers/tareasLote.controllers.js).
// =====================================================================
import React, { useState } from 'react';
import { Archive, ArchiveRestore, Loader2, X } from 'lucide-react';
import { toast } from '@/components/ui/use-toast';
import { ToastAction } from '@/components/ui/toast';
import { tareasLoteApi } from '@/services/crmService';
import { NOMBRE_ESTADO, NOMBRE_PRIORIDAD } from '@/lib/tareas';

const n = (x) => `${x} tarea${x === 1 ? '' : 's'}`;
const SEL = 'bg-white border border-[#d8efe0] rounded-md px-2 py-1 text-[12px] text-slate-700 outline-none focus:border-emerald-500 cursor-pointer max-w-[11rem] disabled:opacity-50';

const BarraLote = ({ sessionId, ids, visibles, total, todasElegidas, onElegirTodas, onSalir, onListo, usuarios, proyectos, archivadas }) => {
    const [ocupado, setOcupado] = useState(false);
    const [motivo, setMotivo] = useState('');
    const [trayendo, setTrayendo] = useState(false);

    const enviar = async (cuerpo) => {
        const r = await tareasLoteApi(sessionId, cuerpo);
        const d = await r.json().catch(() => ({}));
        if (!r.ok || !d.success) throw new Error(d.message || 'No se pudo hacer el cambio.');
        return d;
    };
    const aplicar = async (accion, valor, como) => {
        if (!ids.length || ocupado) return;
        const saca = accion === 'archivar' || (accion === 'estado' && ['completada', 'cancelada'].includes(valor));
        if (saca && !window.confirm(`¿${como} ${n(ids.length)}?\n\nSe puede deshacer desde el aviso.`)) return;
        setOcupado(true);
        try {
            const d = await enviar({ ids, accion, valor, motivo: motivo.trim() || null });
            const fuera = d.omitidas || [];
            const deshacer = async () => {
                try { await enviar({ ids: Object.keys(d.anteriores), accion, porTarea: d.anteriores }); toast({ title: 'Volvieron a como estaban' }); onListo(false); }
                catch (e) { toast({ variant: 'destructive', title: 'No se pudo deshacer', description: e.message }); }
            };
            toast({
                title: d.hechas ? `Listo: ${n(d.hechas)}${d.arrastradas ? ` y ${d.arrastradas} subtarea${d.arrastradas === 1 ? '' : 's'}` : ''}` : 'No había nada que cambiar',
                description: fuera.length ? `Quedaron igual: ${fuera.slice(0, 3).map((o) => (o.titulo ? `«${o.titulo}» (${o.motivo})` : `${o.cuantas}: ${o.motivo.toLowerCase()}`)).join('; ')}${fuera.length > 3 ? ` y ${fuera.length - 3} más` : ''}.` : undefined,
                action: d.hechas ? <ToastAction altText="Deshacer" onClick={deshacer} className="border-emerald-300 text-emerald-700 hover:bg-emerald-50">Deshacer</ToastAction> : undefined,
            });
            setMotivo('');
            onListo(true);
        } catch (e) { toast({ variant: 'destructive', title: 'No se hizo el cambio', description: e.message }); }
        finally { setOcupado(false); }
    };
    const nada = !ids.length || ocupado;
    // Un desplegable que ejecuta: vuelve siempre a su nombre.
    const Menu = ({ nombre, opciones, alElegir }) => (
        <select value="" disabled={nada} aria-label={`Cambiar ${nombre.toLowerCase()} de las elegidas`} className={SEL}
            onChange={(e) => { const o = opciones[Number(e.target.value)]; if (o) alElegir(o[0], o[1]); }}>
            <option value="">{nombre}…</option>
            {opciones.map(([v, t], i) => <option key={v ?? 'nada'} value={i}>{t}</option>)}
        </select>
    );
    const VERBO = { completada: 'Finalizar', cancelada: 'Cancelar' };

    return (
        <div data-testid="barra-lote" className="flex items-center gap-2 flex-wrap flex-shrink-0 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2">
            <span className="text-[12px] font-semibold text-emerald-900 tabular-nums">{ids.length ? `${n(ids.length)} elegida${ids.length === 1 ? '' : 's'}` : 'Toca las tareas que quieras cambiar'}</span>
            <button type="button" disabled={trayendo || ocupado}
                onClick={async () => { setTrayendo(true); try { await onElegirTodas(); } finally { setTrayendo(false); } }}
                className="text-[12px] font-medium text-emerald-700 hover:underline underline-offset-2 disabled:opacity-50">
                {trayendo ? 'Trayendo…' : todasElegidas ? 'Quitar todas' : total > visibles ? `Elegir ${total > 200 ? 'las primeras 200' : `las ${total}`}` : `Elegir las ${visibles}`}
            </button>
            <span className="hidden sm:block w-px h-5 bg-emerald-200" />
            {Menu({ nombre: 'Estado', opciones: Object.entries(NOMBRE_ESTADO), alElegir: (v) => aplicar('estado', v, VERBO[v] || 'Cambiar') })}
            {Menu({ nombre: 'Responsable', opciones: [...usuarios.map((u) => [u.id, u.nombre]), [null, 'Sin responsable']], alElegir: (v) => aplicar('responsable', v) })}
            {Menu({ nombre: 'Prioridad', opciones: Object.entries(NOMBRE_PRIORIDAD), alElegir: (v) => aplicar('prioridad', v) })}
            {Menu({ nombre: 'Proyecto', opciones: [...proyectos.map((p) => [p.id, p.nombre]), [null, 'Sin proyecto']], alElegir: (v) => aplicar('proyecto', v) })}
            <label className="flex items-center gap-1.5 text-[12px] text-slate-600">Entrega
                <input type="date" disabled={nada} aria-label="Poner fecha de entrega a las elegidas" className={SEL}
                    onChange={(e) => { const v = e.target.value; if (/^20\d\d-\d\d-\d\d$/.test(v)) { e.target.value = ''; aplicar('vence', `${v}T18:00`); } }} />
            </label>
            <button type="button" disabled={nada} onClick={() => aplicar('vence', null)} className="text-[12px] text-slate-500 hover:text-slate-900 disabled:opacity-50">Quitar fecha</button>
            <button type="button" disabled={nada} onClick={() => aplicar('archivar', !archivadas, archivadas ? 'Recuperar' : 'Archivar')}
                className="flex items-center gap-1 text-[12px] font-medium text-slate-600 hover:text-slate-900 disabled:opacity-50">
                {archivadas ? <><ArchiveRestore size={13} /> Recuperar</> : <><Archive size={13} /> Archivar</>}
            </button>
            <input value={motivo} onChange={(e) => setMotivo(e.target.value)} maxLength={2000} disabled={ocupado} placeholder="Motivo (opcional, queda como comentario)"
                className="flex-1 min-w-[12rem] bg-white border border-[#d8efe0] rounded-md px-2 py-1 text-[12px] outline-none focus:border-emerald-500" />
            {ocupado && <Loader2 size={14} className="animate-spin text-emerald-700" />}
            <button type="button" onClick={onSalir} aria-label="Dejar de elegir" className="text-slate-500 hover:text-slate-900 p-1"><X size={15} /></button>
        </div>
    );
};

export default BarraLote;
