// ============================================================================
// PLANES CONTRATADOS · 28-10-2026
// ----------------------------------------------------------------------------
// «Debería darse de baja el plan que tiene contratado, no el cliente completo»
// (Felipe). Cada plan genera su propio cobro según su periodicidad (GO todos
// los meses, la oficina virtual una vez al año), así que acá se agrega, se le
// cambia el precio o se da de baja plan por plan. Dar de baja el último deja
// al cliente «De baja». Las facturas puntuales no son de ningún plan.
// ============================================================================
import React, { useState } from 'react';
import { Layers, Plus, Loader2, Check, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui/use-toast';
import { etiquetaPeriodicidad, sumaAlMes } from '@/lib/periodicidades';
import { agregarPlanApi, precioPlanApi, bajaPlanApi } from '@/services/crmService';

const getSessionId = () => {
    try { return JSON.parse(localStorage.getItem('user') || '{}').sessionId; }
    catch { return null; }
};
const fmt = (n) => `$${Math.round(Number(n) || 0).toLocaleString('es-CL')}`;
const soloDigitos = (v) => String(v ?? '').replace(/\D/g, '');

const llamar = async (promesa) => {
    const r = await promesa;
    const payload = await r.json();
    if (!payload.success) throw new Error(payload.message || 'No se pudo guardar.');
    return payload;
};

export default function PlanesContratados({ empresaId, planes = [], catalogo = [], onRefresh }) {
    const [ocupado, setOcupado] = useState(null);       // id de la fila que se está guardando
    const [editando, setEditando] = useState(null);     // { id, precio }
    const [bajando, setBajando] = useState(null);       // { id, motivo }
    const [nuevo, setNuevo] = useState(null);           // { planId, precio }

    const ejecutar = async (id, accion, exito) => {
        setOcupado(id);
        try {
            const p = await accion();
            toast({ title: exito, description: p.message });
            setEditando(null); setBajando(null); setNuevo(null);
            if (onRefresh) onRefresh();
        } catch (e) {
            toast({ title: 'Error', description: e.message, variant: 'destructive' });
        } finally {
            setOcupado(null);
        }
    };

    const contratados = new Set(planes.map(p => p.planId));
    const disponibles = catalogo.filter(p => !contratados.has(p.id));
    const mensual = planes.filter(p => sumaAlMes(p.periodicidad)).reduce((s, p) => s + (Number(p.precio) || 0), 0);

    return (
        <div className="bg-white border border-[#efe8dd] rounded-2xl p-4">
            <h3 className="text-[10px] font-black text-slate-500 uppercase tracking-widest mb-1 flex items-center gap-2">
                <Layers size={14} /> Planes contratados ({planes.length})
            </h3>
            <p className="text-[10px] text-slate-400 mb-3">
                Cada plan se factura solo, según su periodicidad. Dar de baja un plan deja de cobrarlo desde este mes.
            </p>

            {planes.length === 0 && (
                <p className="text-xs text-slate-500 border border-dashed border-[#efe8dd] rounded-lg px-3 py-2 mb-2">
                    Sin planes vigentes: no se le genera ningún cobro mensual.
                </p>
            )}

            <div className="space-y-1.5">
                {planes.map(p => {
                    const anual = !sumaAlMes(p.periodicidad);
                    return (
                        <div key={p.id} className="border border-[#efe8dd] rounded-lg px-3 py-2">
                            <div className="flex items-center gap-2">
                                <span className="text-[9px] font-black text-amber-500 w-3" title={p.principal ? 'Plan principal' : ''}>{p.principal ? '★' : ''}</span>
                                <span className="text-xs font-bold text-slate-700 flex-1 truncate">
                                    {p.nombre}
                                    {anual && <span className="ml-1.5 text-[9px] font-black uppercase tracking-widest text-indigo-500">{etiquetaPeriodicidad(p.periodicidad)}</span>}
                                </span>
                                {editando?.id === p.id ? (
                                    <span className="flex items-center gap-1">
                                        <input
                                            autoFocus inputMode="numeric"
                                            value={editando.precio ? Number(editando.precio).toLocaleString('es-CL') : ''}
                                            onChange={(e) => setEditando({ id: p.id, precio: soloDigitos(e.target.value) })}
                                            onKeyDown={(e) => { if (e.key === 'Escape') setEditando(null); }}
                                            className="w-24 bg-slate-50 border border-[#efe8dd] rounded px-2 py-1 text-xs text-right tabular-nums outline-none focus:border-indigo-500"
                                            placeholder="Precio neto"
                                        />
                                        <button
                                            onClick={() => ejecutar(p.id, () => llamar(precioPlanApi(getSessionId(), p.id, editando.precio === '' ? null : Number(editando.precio))), 'Precio actualizado')}
                                            disabled={ocupado === p.id}
                                            className="p-1 text-emerald-600 hover:text-emerald-800" title="Guardar precio"
                                        >{ocupado === p.id ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}</button>
                                        <button onClick={() => setEditando(null)} className="p-1 text-slate-400 hover:text-slate-700" title="Cancelar"><X size={14} /></button>
                                    </span>
                                ) : (
                                    <button
                                        onClick={() => setEditando({ id: p.id, precio: String(Math.round(Number(p.precio) || 0)) })}
                                        className="text-xs font-black text-slate-900 tabular-nums hover:text-indigo-600"
                                        title="Cambiar el precio pactado"
                                    >
                                        {fmt(p.precio)}{anual ? <span className="text-[10px] font-bold text-slate-400"> /{etiquetaPeriodicidad(p.periodicidad).toLowerCase()}</span> : ''}
                                    </button>
                                )}
                                {bajando?.id !== p.id && editando?.id !== p.id && (
                                    <button
                                        onClick={() => setBajando({ id: p.id, motivo: '' })}
                                        className="text-[9px] font-black uppercase tracking-widest text-rose-500 hover:text-rose-700 ml-1"
                                    >Dar de baja</button>
                                )}
                            </div>
                            {bajando?.id === p.id && (
                                <div className="mt-2 bg-rose-500/5 border border-rose-500/20 rounded-lg p-2">
                                    <p className="text-[11px] text-rose-700 font-bold mb-1.5">
                                        ¿Dar de baja {p.nombre}? Deja de cobrarse desde este mes
                                        {planes.length === 1 ? ' y, como es su único plan, el cliente pasa a «De baja».' : '. Sus otros planes siguen igual.'}
                                    </p>
                                    <div className="flex items-center gap-2">
                                        <input
                                            value={bajando.motivo}
                                            onChange={(e) => setBajando({ id: p.id, motivo: e.target.value })}
                                            placeholder="Motivo (opcional)"
                                            className="flex-1 bg-white border border-[#efe8dd] rounded px-2 py-1 text-xs outline-none focus:border-rose-400"
                                        />
                                        <Button
                                            onClick={() => ejecutar(p.id, () => llamar(bajaPlanApi(getSessionId(), p.id, bajando.motivo)), 'Plan dado de baja')}
                                            disabled={ocupado === p.id}
                                            className="bg-rose-600 hover:bg-rose-500 text-white rounded-lg px-3 h-7 text-[10px] font-black uppercase tracking-widest"
                                        >{ocupado === p.id ? <Loader2 size={12} className="animate-spin" /> : 'Confirmar baja'}</Button>
                                        <button onClick={() => setBajando(null)} className="text-[10px] font-bold text-slate-500 hover:text-slate-800">Cancelar</button>
                                    </div>
                                </div>
                            )}
                        </div>
                    );
                })}

                {planes.length > 0 && (
                    <div className="flex items-center gap-2 px-3 pt-2 border-t border-[#efe8dd]">
                        <span className="text-[10px] font-black text-slate-500 uppercase tracking-widest flex-1">Cobro mensual</span>
                        <span className="text-xs font-black text-emerald-700 tabular-nums">{fmt(mensual)}</span>
                    </div>
                )}
            </div>

            {nuevo ? (
                <div className="mt-3 flex flex-wrap items-center gap-2">
                    <select
                        value={nuevo.planId}
                        onChange={(e) => {
                            const pl = catalogo.find(x => x.id === e.target.value);
                            setNuevo({ planId: e.target.value, precio: pl ? soloDigitos(pl.precio_base ?? pl.precioBase) : '' });
                        }}
                        className="flex-1 min-w-[140px] bg-slate-50 border border-[#efe8dd] rounded-lg p-2 text-xs outline-none focus:border-indigo-500"
                    >
                        <option value="">— Plan que se agrega —</option>
                        {disponibles.map(pl => <option key={pl.id} value={pl.id}>{pl.nombre}</option>)}
                    </select>
                    <input
                        inputMode="numeric"
                        value={nuevo.precio ? Number(nuevo.precio).toLocaleString('es-CL') : ''}
                        onChange={(e) => setNuevo({ ...nuevo, precio: soloDigitos(e.target.value) })}
                        placeholder="Precio neto"
                        className="w-28 bg-slate-50 border border-[#efe8dd] rounded-lg p-2 text-xs text-right tabular-nums outline-none focus:border-indigo-500"
                    />
                    <Button
                        onClick={() => ejecutar('nuevo', () => llamar(agregarPlanApi(getSessionId(), empresaId, nuevo.planId, nuevo.precio === '' ? null : Number(nuevo.precio))), 'Plan agregado')}
                        disabled={!nuevo.planId || ocupado === 'nuevo'}
                        className="bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg px-3 h-9 text-[10px] font-black uppercase tracking-widest"
                    >{ocupado === 'nuevo' ? <Loader2 size={12} className="animate-spin" /> : 'Agregar'}</Button>
                    <button onClick={() => setNuevo(null)} className="text-[10px] font-bold text-slate-500 hover:text-slate-800">Cancelar</button>
                </div>
            ) : (
                <button
                    onClick={() => setNuevo({ planId: '', precio: '' })}
                    className="mt-3 flex items-center gap-1 text-[10px] font-black uppercase tracking-widest text-indigo-600 hover:text-indigo-800"
                ><Plus size={12} /> Agregar plan</button>
            )}
        </div>
    );
}
