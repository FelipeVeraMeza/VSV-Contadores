// =====================================================================
// RESUMEN DEL MES · la columna de cada módulo en Declaraciones › Dashboard
// ---------------------------------------------------------------------
// 04-12-2026 · «El panel se ve mal, como mucho ruido» y «el resumen déjalo en
// un dashboard ahí». Los contadores y los avisos vivían encima de la tabla y
// competían con ella: ahora están en el Dashboard, y F29 y Previred quedan
// solo con la lista. Un aviso nuevo va en `pendientes`, no sobre la tabla.
// =====================================================================
import React, { useState } from 'react';
import { ChevronRight, ChevronDown, CheckCircle2 } from 'lucide-react';
import { Boton } from './comunes';

/**
 * Vista, filtro y responsable viven en la dirección: así el Dashboard abre la
 * lista ya filtrada y «atrás» vuelve a él. `sub`: iva | previred.
 */
export const vistaYFiltro = (params, setParams, filtros, sub) => {
    const filtro = filtros.some(f => f.id === params.get('filtro')) ? params.get('filtro') : 'todos';
    const responsable = params.get('responsable') || 'todos';
    const vista = params.get('vista') === 'clientes' ? 'clientes' : 'mes';
    const ir = ({ vista: v = 'mes', filtro: f = 'todos', responsable: r = 'todos' } = {}) => {
        const n = new URLSearchParams(params);
        const poner = (k, valor, omision) => (valor === omision ? n.delete(k) : n.set(k, valor));
        n.set('sub', sub);
        poner('vista', v, 'mes'); poner('filtro', f, 'todos'); poner('responsable', r, 'todos');
        setParams(n, { replace: params.get('sub') === sub });
    };
    return {
        vista, filtro, responsable, ir,
        setVista: (v) => ir({ vista: v, filtro, responsable }),
        setFiltro: (f) => ir({ vista, filtro: f, responsable }),
        setResponsable: (r) => ir({ vista, filtro, responsable: r }),
    };
};

/** Cuántas lleva cada responsable: [{ id, nombre, total, cerradas }], el que más tiene abierto primero. */
export const porResponsable = (filas, estaCerrada) => {
    const m = new Map();
    for (const f of filas) {
        const id = f.responsableId || 'sin';
        const r = m.get(id) || { id, nombre: f.responsableNombre || 'Sin asignar', total: 0, cerradas: 0 };
        r.total++;
        if (estaCerrada(f)) r.cerradas++;
        m.set(id, r);
    }
    return [...m.values()].sort((a, b) => (b.total - b.cerradas) - (a.total - a.cerradas));
};

const Caja = ({ titulo, extra, children, className = '' }) => (
    <section className={`rounded-xl border border-[#efe8dd] bg-white shadow-sm ${className}`}>
        <header className="flex items-baseline justify-between gap-3 px-5 pt-4 pb-2">
            <h2 className="text-[14px] font-semibold text-slate-900">{titulo}</h2>
            {extra && <span className="text-[12px] text-slate-500">{extra}</span>}
        </header>
        {children}
    </section>
);

const Barra = ({ valor, total, color = 'bg-slate-400' }) => (
    <span className="block h-1.5 rounded-full bg-slate-100 overflow-hidden">
        <span className={`block h-full rounded-full ${color}`}
            style={{ width: total > 0 && valor > 0 ? `${Math.max(1.5, Math.min(100, (valor / total) * 100))}%` : 0 }} />
    </span>
);

const Pendiente = ({ p }) => {
    const [abierto, setAbierto] = useState(false);
    return (
        <li className="border-t border-[#f5f0e8]">
            <div className="flex items-center gap-3 px-5 py-3">
                <span className={`h-2 w-2 rounded-full shrink-0 ${p.urgente ? 'bg-red-500' : 'bg-amber-400'}`} aria-hidden="true" />
                <div className="flex-1 min-w-0">
                    <p className="text-[13px] font-medium text-slate-900">{p.texto}</p>
                    {p.detalle && <p className="text-[12px] text-slate-500">{p.detalle}</p>}
                </div>
                {p.lista ? (
                    <Boton onClick={() => setAbierto(a => !a)}>
                        {abierto ? 'Ocultar' : 'Ver cuáles'} <ChevronDown size={13} className={abierto ? 'rotate-180' : ''} />
                    </Boton>
                ) : p.boton && <Boton onClick={p.onClick} cargando={p.cargando} primario={p.primario}>{p.boton}</Boton>}
            </div>
            {abierto && p.lista}
        </li>
    );
};

/**
 * @param titulo       nombre del módulo; `onAbrir` va a su lista
 * @param avance       { cerradas, total, palabra }  «0 de 115 declaradas»
 * @param datos        [{ label, valor, nota }]      cifras sueltas del mes
 * @param etapas       [{ id, label, ayuda, n, tono, onClick }]
 * @param pendientes   [{ id, texto, detalle, boton, onClick, lista, urgente }]
 * @param responsables lo que entrega porResponsable()
 */
export const ResumenMes = ({ icono: Icono, titulo, onAbrir, cargando, avance, datos = [], etapas = [], pendientes = [], responsables = [], onResponsable }) => {
    const pct = avance.total > 0 ? Math.floor((avance.cerradas / avance.total) * 100) : 0;
    const fila = 'group w-full grid items-center gap-3 px-5 py-2 text-left enabled:hover:bg-slate-50';
    return (
        <div className="space-y-4">
            <div className="flex items-center justify-between gap-3">
                <h2 className="flex items-center gap-2 text-[15px] font-semibold text-slate-900">
                    <Icono size={16} className="text-slate-500" /> {titulo}
                </h2>
                <button type="button" onClick={onAbrir} className="inline-flex items-center gap-1 text-[13px] text-slate-600 hover:text-slate-900">
                    Abrir lista <ChevronRight size={14} />
                </button>
            </div>

            {cargando ? ['h-32', 'h-52', 'h-60'].map(h => (
                <div key={h} className={`${h} rounded-xl border border-[#efe8dd] bg-white animate-pulse`} />
            )) : (<>
                <section className="rounded-xl border border-[#efe8dd] bg-white shadow-sm px-5 py-4">
                    <div className="flex items-baseline justify-between gap-3 mb-2">
                        <p className="text-[13px] text-slate-600">
                            <span className="text-2xl font-semibold text-slate-900">{avance.cerradas}</span> de {avance.total} {avance.palabra}
                        </p>
                        <span className="text-[13px] text-slate-500 tabular-nums">{pct}%</span>
                    </div>
                    <Barra valor={avance.cerradas} total={avance.total} color="bg-[#199b4d]" />
                    <div className="flex flex-wrap gap-x-10 gap-y-3 mt-4">
                        {datos.map(d => (
                            <div key={d.label}>
                                <p className="text-[12px] text-slate-500">{d.label}</p>
                                <p className="text-[15px] font-semibold text-slate-900">{d.valor}
                                    {d.nota && <span className={`ml-1.5 text-[12px] font-normal ${d.alerta ? 'text-red-600' : 'text-slate-500'}`}>{d.nota}</span>}
                                </p>
                            </div>
                        ))}
                    </div>
                </section>

                <Caja titulo="En qué etapa van">
                    <ul className="pb-2">
                        {etapas.map(e => (
                            <li key={e.id}>
                                <button type="button" onClick={e.onClick} disabled={!e.n} title={e.ayuda}
                                    className={`${fila} grid-cols-[8.5rem_1fr_2.5rem_1rem]`}>
                                    <span className={`text-[13px] ${e.n ? 'text-slate-800' : 'text-slate-400'}`}>{e.label}</span>
                                    <Barra valor={e.n} total={avance.total} color={e.tono} />
                                    <span className={`text-[13px] text-right tabular-nums ${e.n ? 'font-semibold text-slate-900' : 'text-slate-400'}`}>{e.n}</span>
                                    <ChevronRight size={14} className={e.n ? 'text-slate-300 group-hover:text-slate-600' : 'invisible'} />
                                </button>
                            </li>
                        ))}
                    </ul>
                </Caja>

                <Caja titulo="Por resolver">
                    {pendientes.length ? <ul>{pendientes.map(p => <Pendiente key={p.id} p={p} />)}</ul> : (
                        <p className="flex items-center gap-2 px-5 pb-5 pt-1 text-[13px] text-slate-600">
                            <CheckCircle2 size={16} className="text-emerald-600" /> Nada pendiente este mes.
                        </p>
                    )}
                </Caja>

                {responsables.length > 0 && (
                    <Caja titulo="Por responsable" extra="cerradas de su total">
                        <ul className="pb-2">
                            {responsables.map(r => (
                                <li key={r.id}>
                                    <button type="button" onClick={() => onResponsable(r.id)} className={`${fila} grid-cols-[8.5rem_1fr_4rem_1rem]`}>
                                        <span className={`text-[13px] truncate ${r.id === 'sin' ? 'text-slate-500' : 'text-slate-800'}`} title={r.nombre}>{r.nombre}</span>
                                        <Barra valor={r.cerradas} total={r.total} color="bg-[#199b4d]" />
                                        <span className="text-[13px] text-right tabular-nums text-slate-700">{r.cerradas} de {r.total}</span>
                                        <ChevronRight size={14} className="text-slate-300 group-hover:text-slate-600" />
                                    </button>
                                </li>
                            ))}
                        </ul>
                    </Caja>
                )}
            </>)}
        </div>
    );
};
