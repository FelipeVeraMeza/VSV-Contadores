// =====================================================================
// RESUMEN DEL MES · la columna de cada módulo en Declaraciones › Dashboard
// ---------------------------------------------------------------------
// 04-12-2026 · «El panel se ve mal, como mucho ruido» y «el resumen déjalo en
// un dashboard ahí». Los contadores y los avisos vivían encima de la tabla y
// competían con ella: ahora están en el Dashboard, y F29 y Previred quedan
// solo con la lista. Un aviso nuevo va en `pendientes`, no sobre la tabla.
// =====================================================================
import React, { useState } from 'react';
import { ChevronRight, ChevronDown, CheckCircle2, Download } from 'lucide-react';
import { Boton } from './comunes';
import { leerOrden, escribirOrden } from './tablaCifras';

/**
 * Vista, filtro, responsable, ORDEN y BÚSQUEDA viven en la dirección: así el
 * Dashboard abre la lista ya filtrada u ordenada por una cifra, y «atrás» o
 * recargar la página no los pierde (14-12-2026). `sub`: iva | previred.
 */
export const vistaYFiltro = (params, setParams, filtros, sub) => {
    const filtro = filtros.some(f => f.id === params.get('filtro')) ? params.get('filtro') : 'todos';
    const responsable = params.get('responsable') || 'todos';
    const vista = params.get('vista') === 'clientes' ? 'clientes' : 'mes';
    const orden = leerOrden(params.get('orden'));
    const busqueda = params.get('q') || '';
    // `orden` y `q` solo se tocan si vienen: cambiar el filtro no desordena la
    // tabla ni borra la búsqueda. Todo en UN cambio de dirección: dos seguidos
    // se pisan (el segundo parte de la dirección vieja).
    const ir = ({ vista: v = 'mes', filtro: f = 'todos', responsable: r = 'todos', orden: o, q } = {}) => {
        const n = new URLSearchParams(params);
        const poner = (k, valor, omision) => (valor === omision ? n.delete(k) : n.set(k, valor));
        n.set('sub', sub);
        poner('vista', v, 'mes'); poner('filtro', f, 'todos'); poner('responsable', r, 'todos');
        if (o !== undefined) poner('orden', o || '', '');
        if (q !== undefined) poner('q', q || '', '');
        setParams(n, { replace: params.get('sub') === sub });
    };
    const cambiar = (k, valor) => {
        const n = new URLSearchParams(params);
        if (valor) n.set(k, valor); else n.delete(k);
        setParams(n, { replace: true });
    };
    return {
        vista, filtro, responsable, orden, busqueda, ir,
        setVista: (v) => ir({ vista: v, filtro, responsable }),
        setFiltro: (f) => ir({ vista, filtro: f, responsable }),
        setResponsable: (r) => ir({ vista, filtro, responsable: r }),
        setOrden: (o) => cambiar('orden', escribirOrden(o)),
        setBusqueda: (q) => cambiar('q', q),
    };
};

/** «17:42»: cuándo se trajeron las cifras que se ven. */
const horaCorta = (d) => (d ? d.toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit', hour12: false }) : '');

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

// 14-12-2026 · «Sé más ordenado y bonito». Las etapas eran cinco o seis barras
// casi vacías del ancho de la tarjeta: mucho gris para decir «1 por preparar».
// Ahora son una fila de pasos con su número (se lee de izquierda a derecha como
// el proceso), el avance y las cifras van en una franja alineada, y el IVA suma
// las mismas columnas de la planilla de trabajo (ventas, compras, honorarios…).

const Caja = ({ titulo, extra, children, className = '' }) => (
    <section className={`rounded-xl border border-[#efe8dd] bg-white shadow-sm overflow-hidden ${className}`}>
        {titulo && (
            <header className="flex items-center justify-between gap-3 px-5 h-11 border-b border-[#f5f0e8]">
                <h3 className="text-[13px] font-semibold text-slate-900">{titulo}</h3>
                {extra != null && <span className="text-[12px] text-slate-500">{extra}</span>}
            </header>
        )}
        {children}
    </section>
);

const Barra = ({ valor, total, color = 'bg-slate-400' }) => (
    <span className="block h-1.5 rounded-full bg-slate-100 overflow-hidden">
        <span className={`block h-full rounded-full ${color}`}
            style={{ width: total > 0 && valor > 0 ? `${Math.max(1.5, Math.min(100, (valor / total) * 100))}%` : 0 }} />
    </span>
);

// En la fila de etapas cada paso tiene ~100 px: «Esperando pago» no cabe y se
// cortaba. «Por pagar» sigue el patrón de «Por preparar» y «Por avisar».
const ETIQUETA_CORTA = { 'Esperando pago': 'Por pagar' };

const iniciales = (nombre = '') => nombre.trim().split(/\s+/).slice(0, 2).map(p => p[0] || '').join('').toUpperCase() || '?';

const Pendiente = ({ p }) => {
    const [abierto, setAbierto] = useState(false);
    return (
        <li className="border-t border-[#f5f0e8] first:border-0">
            <div className="flex items-center gap-3 px-5 py-2.5">
                <span className={`h-2 w-2 rounded-full shrink-0 ${p.urgente ? 'bg-red-500' : 'bg-amber-400'}`} aria-hidden="true" />
                <div className="flex-1 min-w-0">
                    <p className="text-[13px] text-slate-900">{p.texto}</p>
                    {p.detalle && <p className="text-[12px] text-slate-500 truncate">{p.detalle}</p>}
                </div>
                {p.lista ? (
                    <Boton onClick={() => setAbierto(a => !a)} className="shrink-0">
                        {abierto ? 'Ocultar' : 'Ver cuáles'} <ChevronDown size={13} className={abierto ? 'rotate-180' : ''} />
                    </Boton>
                ) : p.boton && <Boton onClick={p.onClick} cargando={p.cargando} primario={p.primario} className="shrink-0">{p.boton}</Boton>}
            </div>
            {abierto && p.lista}
        </li>
    );
};

/**
 * Una celda de la franja de arriba: etiqueta chica, valor y una nota al lado.
 * `alerta` pinta la nota roja (ya pasó) y `aviso` ámbar (queda poco).
 */
const Dato = ({ d }) => (
    <div className="px-5 py-3 min-w-0">
        <p className="text-[12px] text-slate-500 truncate">{d.label}</p>
        <p className="text-[15px] font-semibold text-slate-900 tabular-nums whitespace-nowrap">{d.valor}
            {d.nota && <span className={`ml-1.5 text-[12px] font-normal ${d.alerta ? 'text-red-600' : d.aviso ? 'text-amber-700' : 'text-slate-500'}`}>{d.nota}</span>}
        </p>
    </div>
);

/** Una cifra del mes: tocarla abre la lista ordenada por esa columna. */
const Cifra = ({ m }) => {
    const cuerpo = (<>
        <span className="block text-[12px] text-slate-500 truncate group-hover:text-slate-700">{m.label}</span>
        <span className={`block text-[14px] tabular-nums ${m.fuerte ? 'font-semibold text-slate-900' : 'text-slate-800'}`}>{m.valor}</span>
    </>);
    const cls = 'block w-full min-w-0 overflow-hidden text-left px-4 xl:px-5 py-2.5 border-b border-[#f5f0e8]';
    return m.onClick ? (
        <button type="button" onClick={m.onClick} title={[m.ayuda, 'Ver los clientes de mayor a menor'].filter(Boolean).join(' · ')}
            className={`${cls} hover:bg-slate-50 group`}>{cuerpo}</button>
    ) : <div title={m.ayuda} className={cls}>{cuerpo}</div>;
};

/**
 * @param titulo       nombre del módulo; `onAbrir` va a su lista
 * @param actualizado  Date de la última carga («actualizado 17:42»)
 * @param avance       { cerradas, total, palabra }  «0 de 115 declaradas»
 * @param datos        [{ label, valor, nota, alerta, aviso }]  cifras sueltas del mes
 * @param montos       { titulo, extra, onDescargar, items: [{ label, valor, ayuda, fuerte, onClick }] }  sumas del mes (opcional)
 * @param etapas       [{ id, label, ayuda, n, tono, onClick }]
 * @param pendientes   [{ id, texto, detalle, boton, onClick, lista, urgente }]
 * @param responsables lo que entrega porResponsable()
 * @param ficha        con UNA empresa arriba: su tarjeta en vez del avance y
 *                     las etapas de la cartera («0 de 1 declaradas» no dice nada)
 */
export const ResumenMes = ({ icono: Icono, titulo, onAbrir, cargando, actualizado, avance, datos = [], montos = null, etapas = [], pendientes = [], responsables = [], onResponsable, ficha = null }) => {
    const pct = avance.total > 0 ? Math.floor((avance.cerradas / avance.total) * 100) : 0;
    // 14-12-2026 · Mes sin comenzar: seis contadores en 0 y nueve cifras en $0
    // eran puro ruido. Queda una línea y lo que hay que resolver.
    const vacio = !ficha && avance.total === 0;
    const urgentes = pendientes.filter(p => p.urgente).length;
    return (
        <div className="space-y-3">
            <div className="flex items-center justify-between gap-3 px-1">
                <h2 className="flex items-center gap-2 text-[15px] font-semibold text-slate-900">
                    <span className="h-7 w-7 rounded-lg bg-white border border-[#efe8dd] flex items-center justify-center">
                        <Icono size={15} className="text-slate-600" />
                    </span>
                    {titulo}
                    {actualizado && !cargando && (
                        <span className="text-xs font-normal text-slate-400" title="Hora en que se trajeron estas cifras">actualizado {horaCorta(actualizado)}</span>
                    )}
                </h2>
                <button type="button" onClick={onAbrir}
                    className="inline-flex items-center gap-1 h-8 px-3 rounded-lg text-[13px] text-slate-600 hover:text-slate-900 hover:bg-white">
                    Abrir lista <ChevronRight size={14} />
                </button>
            </div>

            {/* El esqueleto tiene la forma de lo que viene: franja + etapas,
                cifras y pendientes. Así la página no salta al cargar. */}
            {cargando ? (
                <div className="space-y-3" aria-label="Cargando">
                    <div className="rounded-xl border border-[#efe8dd] bg-white overflow-hidden animate-pulse">
                        <div className="h-[62px] border-b border-[#f5f0e8] px-5 py-3"><div className="h-4 w-40 rounded bg-slate-100" /></div>
                        <div className="h-[78px] grid grid-cols-5 divide-x divide-[#f5f0e8]">{[0, 1, 2, 3, 4].map(i => <div key={i} className="p-3"><div className="h-5 w-8 rounded bg-slate-100" /></div>)}</div>
                    </div>
                    <div className="h-40 rounded-xl border border-[#efe8dd] bg-white animate-pulse" />
                    <div className="h-32 rounded-xl border border-[#efe8dd] bg-white animate-pulse" />
                </div>
            ) : (<>
                {ficha || (vacio ? (
                    <Caja>
                        <p className="px-5 py-3.5 text-[13px] text-slate-500">El mes todavía no comienza: no hay {avance.palabra === 'pagadas' ? 'planillas' : 'declaraciones'} de este período.</p>
                    </Caja>
                ) : (
                /* AVANCE + ETAPAS: una sola tarjeta, el mes de un vistazo. */
                <Caja>
                    <div className="grid grid-cols-2 md:[grid-template-columns:var(--cols)] md:divide-x divide-[#f5f0e8]"
                        style={{ '--cols': `minmax(0,1.6fr) repeat(${datos.length}, minmax(0,1fr))` }}>
                        <div className="col-span-2 md:col-span-1 px-4 md:px-5 py-3 min-w-0">
                            <div className="flex items-baseline justify-between gap-2">
                                {avance.total > 0 ? (
                                    <p className="text-[13px] text-slate-600 truncate">
                                        <span className="text-[22px] leading-none font-semibold text-slate-900 tabular-nums">{avance.cerradas}</span>
                                        <span className="ml-1">de {avance.total} {avance.palabra}</span>
                                    </p>
                                ) : (
                                    // Mes sin comenzar: «0 de 0» parece un error.
                                    <p className="text-[13px] text-slate-500 truncate py-0.5">El mes todavía no comienza</p>
                                )}
                                {avance.total > 0 && <span className="text-[12px] text-slate-500 tabular-nums">{pct}%</span>}
                            </div>
                            <div className="mt-2"><Barra valor={avance.cerradas} total={avance.total} color="bg-emerald-600" /></div>
                        </div>
                        {datos.map(d => <Dato key={d.label} d={d} />)}
                    </div>

                    <ol className="grid grid-cols-3 md:[grid-template-columns:var(--cols)] border-t border-[#f5f0e8] md:divide-x divide-[#f5f0e8]"
                        style={{ '--cols': `repeat(${etapas.length}, minmax(0,1fr))` }}>
                        {etapas.map(e => (
                            <li key={e.id} className="min-w-0">
                                <button type="button" onClick={e.onClick} disabled={!e.n}
                                    title={[e.ayuda, avance.total > 0 && e.n ? `${Math.round((e.n / avance.total) * 100)} % del mes` : null].filter(Boolean).join(' · ')}
                                    className="group w-full h-full text-left px-2.5 pt-2.5 pb-3 enabled:hover:bg-slate-50 transition-colors">
                                    <span className={`block h-[3px] w-6 rounded-full mb-2 ${e.n ? e.tono : 'bg-slate-100'}`} aria-hidden="true" />
                                    <span className={`block text-[20px] leading-tight font-semibold tabular-nums ${e.n ? 'text-slate-900' : 'text-slate-300'}`}>{e.n}</span>
                                    {/* Una sola línea: si una etapa se parte en dos, la tarjeta
                                        de un módulo queda más alta que la del otro y las dos
                                        columnas dejan de calzar. */}
                                    <span className={`block text-[12px] whitespace-nowrap overflow-hidden text-ellipsis ${e.n ? 'text-slate-600 group-hover:text-slate-900' : 'text-slate-400'}`}>{ETIQUETA_CORTA[e.label] || e.label}</span>
                                </button>
                            </li>
                        ))}
                    </ol>
                </Caja>
                ))}

                {montos && !vacio && (
                    <Caja titulo={montos.titulo}
                        extra={<span className="inline-flex items-center gap-2">
                            {montos.extra}
                            {montos.onDescargar && (
                                <button type="button" onClick={montos.onDescargar} title="Descargar estas cifras en CSV (abre en Excel)"
                                    className="h-6 w-6 rounded-md flex items-center justify-center text-slate-400 hover:text-slate-800 hover:bg-slate-100">
                                    <Download size={13} />
                                </button>
                            )}
                        </span>}>
                        <div className="grid grid-cols-2 sm:grid-cols-3 [&>*:nth-last-child(-n+2)]:border-b-0 sm:[&>*]:border-b sm:[&>*:nth-last-child(-n+3)]:border-b-0">
                            {montos.items.map(m => <Cifra key={m.label} m={m} />)}
                        </div>
                    </Caja>
                )}

                <Caja titulo="Por resolver"
                    extra={pendientes.length ? (
                        <span className="inline-flex items-center gap-1.5">
                            {urgentes > 0 && <span className="rounded-full bg-red-50 text-red-700 px-2 py-0.5 text-xs">{urgentes} urgente{urgentes === 1 ? '' : 's'}</span>}
                            <span className="rounded-full bg-slate-100 text-slate-600 px-2 py-0.5 text-xs tabular-nums">{pendientes.length}</span>
                        </span>
                    ) : null}>
                    {pendientes.length ? <ul>{pendientes.map(p => <Pendiente key={p.id} p={p} />)}</ul> : (
                        <p className="flex items-center gap-2 px-5 py-4 text-[13px] text-slate-600">
                            <CheckCircle2 size={16} className="text-emerald-600" /> Nada pendiente este mes.
                        </p>
                    )}
                </Caja>

                {responsables.length > 0 && !ficha && !vacio && (
                    <Caja titulo="Por responsable" extra="cerradas de su total">
                        <ul className="py-1">
                            {responsables.map(r => (
                                <li key={r.id}>
                                    <button type="button" onClick={() => onResponsable(r.id)}
                                        className="group w-full grid grid-cols-[1.5rem_minmax(0,1.2fr)_1fr_3.5rem_1rem] md:grid-cols-[1.5rem_9rem_1fr_3.5rem_1rem] items-center gap-3 px-4 md:px-5 py-1.5 text-left hover:bg-slate-50">
                                        <span className={`h-6 w-6 rounded-full flex items-center justify-center text-xs font-semibold ${
                                            r.id === 'sin' ? 'bg-slate-100 text-slate-400' : 'bg-emerald-50 text-emerald-700'}`}>
                                            {r.id === 'sin' ? '–' : iniciales(r.nombre)}
                                        </span>
                                        <span className={`text-[13px] truncate ${r.id === 'sin' ? 'text-slate-500' : 'text-slate-800'}`} title={r.nombre}>{r.nombre}</span>
                                        <Barra valor={r.cerradas} total={r.total} color="bg-emerald-600" />
                                        <span className="text-[12px] text-right tabular-nums text-slate-600">{r.cerradas} de {r.total}</span>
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
