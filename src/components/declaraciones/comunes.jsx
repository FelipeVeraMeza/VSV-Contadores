// =====================================================================
// PIEZAS COMPARTIDAS DE LOS MÓDULOS IVA (F29) Y PREVIRED · 20-10-2026
// ---------------------------------------------------------------------
// Mismo lenguaje que el Cobro del Mes: tarjetas chicas con la cifra y su
// detalle en una línea, estado como punto de color + palabra, responsable
// con iniciales, tabla densa con encabezado fijo y detalle en un panel
// lateral. Mayúsculas y negrita solo en el título de la pantalla.
// =====================================================================
import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, ChevronDown, ChevronUp, ChevronsUpDown, X, Loader2, Calendar, Check, Download } from 'lucide-react';
import {
    DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem,
} from '@/components/ui/dropdown-menu';
import { iniciales } from '@/components/tareas/estilos';
import { nombrePeriodo, sumarMesesPeriodo, periodoQueToca } from '@/lib/declaraciones';

export const clp = (n) => `$${Math.round(Number(n) || 0).toLocaleString('es-CL')}`;

/** '2026-10-20' → '20 oct'. */
export const fechaCorta = (iso) => (iso
    ? new Date(`${String(iso).slice(0, 10)}T12:00:00Z`).toLocaleDateString('es-CL', { day: 'numeric', month: 'short', timeZone: 'UTC' })
    : '—');

export const fechaHora = (v) => (v
    ? new Date(v).toLocaleString('es-CL', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
    : '—');

/** 'datos_listos' → 'datosListos' (las claves de la API llegan en camelCase). */
export const claveCamel = (s) => String(s || '').replace(/(_\w)/g, (m) => m[1].toUpperCase());

export const Kpi = ({ label, value, sub, acento = 'text-slate-900', onClick, activo, title }) => {
    const Tag = onClick ? 'button' : 'div';
    return (
        <Tag onClick={onClick} title={title}
            className={`text-left bg-white border rounded-lg px-3 py-2 transition-colors ${
                activo ? 'border-slate-300 ring-1 ring-slate-200' : 'border-[#efe8dd]'
            } ${onClick ? 'hover:border-slate-300 cursor-pointer' : ''}`}>
            <p className="text-[11px] text-slate-500 truncate">{label}</p>
            <div className="flex items-baseline gap-1.5 flex-wrap">
                <span className={`text-lg font-semibold leading-tight tabular-nums ${
                    Number(String(value).replace(/\D/g, '')) === 0 ? 'text-slate-300' : acento}`}>{value}</span>
                {sub && <span className="text-[11px] text-slate-400 tabular-nums truncate">{sub}</span>}
            </div>
        </Tag>
    );
};

export const PuntoEstado = ({ info, title }) => (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap" title={title}>
        <span className={`h-2 w-2 rounded-full shrink-0 ${info?.punto || 'bg-slate-300'}`} />
        <span className={`text-[12px] ${info?.texto || 'text-slate-600'}`}>{info?.label || '—'}</span>
    </span>
);

export const Iniciales = ({ nombre }) => (nombre ? (
    <span title={nombre}
        className="inline-flex items-center justify-center h-6 w-6 rounded-full bg-slate-100 border border-slate-200 text-[10px] font-medium text-slate-600 shrink-0">
        {iniciales(nombre)}
    </span>
) : <span className="text-[11px] text-slate-300">—</span>);

/** Flechas para moverse de mes. El mes es el DECLARADO, no el de pago. */
export const SelectorMes = ({ periodo, onChange, etiqueta = 'Período' }) => {
    const toca = periodoQueToca();
    return (
        <div className="flex items-center gap-2 flex-shrink-0">
            <div className="flex items-center bg-white border border-[#efe8dd] rounded-lg overflow-hidden">
                <button onClick={() => onChange(sumarMesesPeriodo(periodo, -1))} aria-label="Mes anterior"
                    className="px-2 py-1.5 text-slate-400 hover:text-slate-800 hover:bg-slate-50 transition-colors">
                    <ChevronLeft size={14} />
                </button>
                <span className="px-2 text-xs text-slate-700 whitespace-nowrap min-w-[124px] text-center">
                    <span className="text-slate-400">{etiqueta} </span>{nombrePeriodo(periodo)}
                </span>
                <button onClick={() => onChange(sumarMesesPeriodo(periodo, 1))} aria-label="Mes siguiente"
                    disabled={periodo >= toca}
                    className="px-2 py-1.5 text-slate-400 hover:text-slate-800 hover:bg-slate-50 transition-colors disabled:opacity-30 disabled:hover:bg-transparent">
                    <ChevronRight size={14} />
                </button>
            </div>
            {periodo !== toca && (
                <button onClick={() => onChange(toca)}
                    className="text-xs text-slate-500 hover:text-slate-900 underline decoration-dotted underline-offset-2">
                    El que toca
                </button>
            )}
        </div>
    );
};

export const Pildoras = ({ opciones, valor, onChange }) => (
    <div className="flex flex-wrap gap-0.5 bg-slate-100/70 p-0.5 rounded-lg w-fit">
        {opciones.map(o => (
            <button key={o.id} onClick={() => onChange(o.id)}
                className={`px-2.5 py-1 rounded-md text-xs transition-colors ${
                    valor === o.id ? 'bg-white text-slate-900 shadow-sm font-medium' : 'text-slate-500 hover:text-slate-800'}`}>
                {o.label}{o.n !== undefined && <span className="ml-1 text-slate-400 tabular-nums">{o.n}</span>}
            </button>
        ))}
    </div>
);

export const Boton = ({ children, onClick, disabled, primario = false, title, peligro = false, cargando = false, className = '' }) => (
    <button onClick={onClick} disabled={disabled || cargando} title={title}
        className={`flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex-shrink-0 ${
            primario ? 'bg-slate-900 hover:bg-slate-700 text-white font-medium'
                : peligro ? 'bg-white hover:bg-red-50 border border-red-200 text-red-600'
                    : 'bg-white hover:bg-slate-50 border border-[#efe8dd] text-slate-600'} ${className}`}>
        {cargando && <Loader2 size={13} className="animate-spin" />}
        {children}
    </button>
);

/** Panel lateral derecho para el detalle de una fila. */
export const PanelLateral = ({ abierto, onCerrar, titulo, subtitulo, acciones, children }) => {
    useEffect(() => {
        if (!abierto) return undefined;
        const esc = (e) => { if (e.key === 'Escape') onCerrar(); };
        window.addEventListener('keydown', esc);
        return () => window.removeEventListener('keydown', esc);
    }, [abierto, onCerrar]);
    if (!abierto) return null;
    return createPortal(
        <div className="fixed inset-0 z-[120] flex justify-end bg-black/25" onClick={onCerrar}>
            <aside onClick={(e) => e.stopPropagation()}
                className="h-full w-full max-w-[840px] bg-[#fbfaf7] border-l border-[#efe8dd] shadow-2xl flex flex-col">
                <header className="px-5 py-3 border-b border-[#efe8dd] bg-white flex items-start gap-3 flex-shrink-0">
                    <div className="min-w-0 flex-1">
                        <h2 className="text-[15px] font-semibold text-slate-900 truncate">{titulo}</h2>
                        {subtitulo && <div className="text-[11px] text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">{subtitulo}</div>}
                    </div>
                    {acciones}
                    <button onClick={onCerrar} aria-label="Cerrar" className="text-slate-400 hover:text-slate-700 mt-0.5"><X size={18} /></button>
                </header>
                <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar">{children}</div>
            </aside>
        </div>,
        document.body
    );
};

export const Seccion = ({ titulo, extra, children, className = '' }) => (
    <section className={`bg-white border border-[#efe8dd] rounded-xl ${className}`}>
        {(titulo || extra) && (
            <div className="flex items-center justify-between gap-2 px-4 py-2 border-b border-[#f5f0e8]">
                <h3 className="text-[12px] font-semibold text-slate-700">{titulo}</h3>
                {extra}
            </div>
        )}
        <div className="px-4 py-3">{children}</div>
    </section>
);

/** Modal chico genérico. */
export const Modal = ({ titulo, subtitulo, onCerrar, children, pie, ancho = 'max-w-md' }) => createPortal(
    <div className="fixed inset-0 z-[140] bg-black/40 flex items-center justify-center p-4" onClick={onCerrar}>
        <div className={`w-full ${ancho} bg-white rounded-xl border border-slate-200 shadow-2xl max-h-[90vh] flex flex-col`}
            onClick={(e) => e.stopPropagation()}>
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between flex-shrink-0">
                <div className="min-w-0">
                    <h3 className="text-[13px] font-semibold text-slate-900 truncate">{titulo}</h3>
                    {subtitulo && <p className="text-[11px] text-slate-500 truncate">{subtitulo}</p>}
                </div>
                <button onClick={onCerrar} className="text-slate-400 hover:text-slate-700 shrink-0"><X size={16} /></button>
            </div>
            <div className="px-5 py-4 space-y-3 overflow-y-auto">{children}</div>
            {pie && <div className="px-5 py-3 border-t border-slate-200 flex justify-end gap-2 flex-shrink-0">{pie}</div>}
        </div>
    </div>,
    document.body
);

export const Campo = ({ label, ayuda, children }) => (
    <div>
        <label className="block text-[11px] font-medium text-slate-600 mb-1">
            {label}{ayuda && <span className="text-slate-400 font-normal"> · {ayuda}</span>}
        </label>
        {children}
    </div>
);

export const inputCls = 'w-full border border-slate-300 rounded-md px-2.5 py-1.5 text-[13px] text-slate-900 focus:outline-none focus:border-slate-500 bg-white';

/**
 * Pide lo que un cambio de estado necesita: motivo (si retrocede o excluye),
 * fecha de pago y folio (si se marca pagado).
 */
export const ModalEstado = ({ titulo, subtitulo, pideMotivo, pidePago, onConfirmar, onCerrar, textoBoton = 'Confirmar', minFecha, nota }) => {
    const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
    const [motivo, setMotivo] = useState('');
    const [fecha, setFecha] = useState(hoy);
    const [folio, setFolio] = useState('');
    const [enviando, setEnviando] = useState(false);
    const fechaFuera = pidePago && fecha && ((minFecha && fecha < minFecha) || fecha > hoy);
    const listo = (!pideMotivo || motivo.trim().length >= 5) && (!pidePago || (fecha && !fechaFuera));
    const confirmar = async () => {
        setEnviando(true);
        try { await onConfirmar({ motivo: motivo.trim(), fechaPago: pidePago ? fecha : null, folio: folio.trim() || null }); }
        finally { setEnviando(false); }
    };
    return (
        <Modal titulo={titulo} subtitulo={subtitulo} onCerrar={onCerrar}
            pie={<>
                <Boton onClick={onCerrar}>Cancelar</Boton>
                <Boton primario onClick={confirmar} disabled={!listo} cargando={enviando}>{textoBoton}</Boton>
            </>}>
            {pidePago && (
                <div className="grid grid-cols-2 gap-3">
                    <Campo label="Fecha de pago">
                        <input type="date" value={fecha} min={minFecha} max={hoy} onChange={(e) => setFecha(e.target.value)} className={inputCls} />
                        {fechaFuera && <span className="block text-[11px] text-red-600 mt-1">Entre el {minFecha ? fechaCorta(minFecha) : 'inicio del mes'} y hoy.</span>}
                    </Campo>
                    <Campo label="Folio" ayuda="opcional">
                        <input value={folio} onChange={(e) => setFolio(e.target.value)} maxLength={30} className={inputCls} />
                    </Campo>
                </div>
            )}
            {pideMotivo && (
                <Campo label="Motivo" ayuda="queda en el historial">
                    <textarea value={motivo} onChange={(e) => setMotivo(e.target.value)} rows={3} autoFocus
                        placeholder="Por qué se hace este cambio" className={`${inputCls} resize-none`} />
                </Campo>
            )}
            {nota && <p className="text-[12px] text-slate-600">{nota}</p>}
            {!pideMotivo && !pidePago && !nota && <p className="text-[12px] text-slate-600">¿Confirmas el cambio?</p>}
        </Modal>
    );
};

/** Elegir prueba o envío real antes de mandar avisos a clientes. */
export const ModalAviso = ({ titulo, cantidad, sinCorreo = 0, vista, onEnviar, onCerrar }) => {
    const [prueba, setPrueba] = useState(true);
    const [correoPrueba, setCorreoPrueba] = useState(() => {
        try { return localStorage.getItem('avisoCorreoPrueba') || ''; } catch { return ''; }
    });
    const [enviando, setEnviando] = useState(false);
    const valido = !prueba || /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(correoPrueba);
    const enviar = async () => {
        setEnviando(true);
        try {
            if (prueba) { try { localStorage.setItem('avisoCorreoPrueba', correoPrueba); } catch { /* */ } }
            await onEnviar({ prueba, correoPrueba: prueba ? correoPrueba : null });
        } finally { setEnviando(false); }
    };
    return (
        <Modal titulo={titulo} subtitulo={`${cantidad} cliente${cantidad === 1 ? '' : 's'}`} onCerrar={onCerrar} ancho="max-w-xl"
            pie={<>
                <Boton onClick={onCerrar}>Cancelar</Boton>
                <Boton primario onClick={enviar} disabled={!valido} cargando={enviando}>
                    {prueba ? 'Enviar prueba' : `Enviar a ${cantidad} cliente${cantidad === 1 ? '' : 's'}`}
                </Boton>
            </>}>
            <div className="flex gap-2">
                {[[true, 'Prueba'], [false, 'Envío real']].map(([v, t]) => (
                    <button key={t} type="button" onClick={() => setPrueba(v)}
                        className={`flex-1 text-[12px] px-3 py-1.5 rounded-md border transition-colors ${
                            prueba === v ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-600 border-slate-300 hover:border-slate-400'}`}>
                        {t}
                    </button>
                ))}
            </div>
            {prueba ? (
                <Campo label="Mandar la prueba a" ayuda="todos los correos llegan acá y no cambia ningún estado">
                    <input value={correoPrueba} onChange={(e) => setCorreoPrueba(e.target.value)} placeholder="tu@correo.cl" className={inputCls} />
                </Campo>
            ) : (
                <p className="text-[12px] text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-3 py-2">
                    Los correos salen a los clientes con tu remitente y tu firma, y quedan en Enviados.
                    {sinCorreo > 0 && <> {sinCorreo} no tiene{sinCorreo === 1 ? '' : 'n'} correo y quedará{sinCorreo === 1 ? '' : 'n'} como fallido{sinCorreo === 1 ? '' : 's'}.</>}
                </p>
            )}
            {vista && (
                <div className="border border-[#efe8dd] rounded-lg overflow-hidden">
                    <div className="px-3 py-2 bg-slate-50 border-b border-[#efe8dd] text-[11px] text-slate-500">
                        Vista previa · <span className="text-slate-800">{vista.asunto}</span>
                    </div>
                    {/* El HTML lo arma el servidor con datos escapados (avisosDeclaracion.js). */}
                    <div className="px-4 py-3 text-[13px] text-slate-700 max-h-72 overflow-y-auto [&_table]:w-full [&_td]:py-1 [&_td]:border-b [&_td]:border-slate-100 [&_td:last-child]:text-right [&_ol]:list-decimal [&_ol]:pl-5 [&_p]:mb-2"
                        dangerouslySetInnerHTML={{ __html: vista.cuerpo }} />
                </div>
            )}
        </Modal>
    );
};

/** Avance de un proceso en segundo plano (extracción, avisos). */
export const BarraProgreso = ({ progreso, texto }) => {
    if (!progreso) return null;
    const pct = progreso.total ? Math.round((progreso.actual / progreso.total) * 100) : 8;
    return (
        <div className="flex flex-col gap-1.5 bg-white border border-[#efe8dd] rounded-xl px-4 py-2.5 flex-shrink-0">
            <div className="flex items-center justify-between text-xs">
                <span className="text-slate-700 flex items-center gap-2">
                    {progreso.activo && <Loader2 size={13} className="animate-spin text-slate-400" />}
                    {texto}
                </span>
                <span className="text-slate-500 tabular-nums">
                    {progreso.actual || 0} / {progreso.total}{progreso.ultimo ? ` · ${progreso.ultimo}` : ''}
                </span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                <div className="h-full bg-slate-800 transition-all duration-500" style={{ width: `${pct}%` }} />
            </div>
            {(progreso.errores || []).length > 0 && (
                <ul className="text-[11px] text-red-600 space-y-0.5 max-h-24 overflow-y-auto">
                    {progreso.errores.map((e, i) => <li key={i}><span className="font-medium">{e.razonSocial || 'Cliente'}:</span> {e.motivo}</li>)}
                </ul>
            )}
        </div>
    );
};

/** Historial de una declaración o planilla. */
export const Historial = ({ eventos = [], etiquetaEstado }) => {
    if (!eventos.length) return <p className="text-[12px] text-slate-400">Sin movimientos todavía.</p>;
    const TIPO = {
        creacion: 'Creada', estado: 'Cambio de estado', ajuste: 'Ajuste', recalculo: 'Recálculo', extraccion: 'Extracción del SII',
        aviso: 'Aviso al cliente', crm: 'Cambio desde el CRM', sistema: 'Revisión automática', liquidaciones: 'Carga de liquidaciones',
        lineas: 'Trabajadores agregados', validacion: 'Validación', archivo: 'Archivo generado',
    };
    return (
        <ol className="space-y-2.5">
            {eventos.map(ev => {
                const cambios = ev.detalle?.cambios ? Object.values(ev.detalle.cambios) : [];
                return (
                    <li key={ev.id} className="flex gap-2.5">
                        <span className="mt-1.5 h-1.5 w-1.5 rounded-full bg-slate-300 shrink-0" />
                        <div className="min-w-0 flex-1">
                            <p className="text-[12px] text-slate-700">
                                <span className="font-medium">{TIPO[ev.tipo] || ev.tipo}</span>
                                {ev.estadoDesde && ev.estadoHasta && ev.estadoDesde !== ev.estadoHasta && (
                                    <span className="text-slate-500"> · {etiquetaEstado(ev.estadoDesde)} → {etiquetaEstado(ev.estadoHasta)}</span>
                                )}
                                {ev.detalle?.error && <span className="text-red-600"> · con error</span>}
                            </p>
                            {cambios.length > 0 && (
                                <p className="text-[11px] text-slate-500">
                                    {cambios.map((c, i) => <span key={i}>{i > 0 && ' · '}{c.etiqueta}: {clp(c.de)} → {clp(c.a)}</span>)}
                                </p>
                            )}
                            {ev.motivo && <p className="text-[11px] text-slate-500 italic">«{ev.motivo}»</p>}
                            <p className="text-[10px] text-slate-400">{ev.usuarioNombre || 'Sistema'} · {fechaHora(ev.createdAt)}</p>
                        </div>
                    </li>
                );
            })}
        </ol>
    );
};

/** La ficha tributaria del cliente: tasa de PPM, vencimientos, avisos. */
export const FichaTributaria = ({ ficha, onGuardar, modulo = 'iva' }) => {
    const [f, setF] = useState(() => ({
        declaraF29: ficha?.declaraF29 ?? true,
        tasaPpm: ficha?.tasaPpm ?? '',
        tasaPpmOrigen: ficha?.tasaPpmOrigen || 'sii',
        tasaPpmDesde: ficha?.tasaPpmDesde ? String(ficha.tasaPpmDesde).slice(0, 7) : '',
        diaVencimientoF29: ficha?.diaVencimientoF29 || 20,
        postergaIva: !!ficha?.postergaIva,
        recibeHonorarios: !!ficha?.recibeHonorarios,
        declaraPrevired: !!ficha?.declaraPrevired,
        diaVencimientoPrevired: ficha?.diaVencimientoPrevired || 13,
        ccaf: ficha?.ccaf || '',
        canalAviso: ficha?.canalAviso || 'correo',
        correosAviso: ficha?.correosAviso || '',
    }));
    const [guardando, setGuardando] = useState(false);
    const set = (k) => (e) => setF(p => ({ ...p, [k]: e?.target ? (e.target.type === 'checkbox' ? e.target.checked : e.target.value) : e }));
    const guardar = async () => {
        setGuardando(true);
        try { await onGuardar(f); } finally { setGuardando(false); }
    };
    const Check = ({ k, children }) => (
        <label className="flex items-center gap-2 text-[12px] text-slate-700 cursor-pointer">
            <input type="checkbox" checked={!!f[k]} onChange={set(k)} className="accent-slate-900" /> {children}
        </label>
    );
    return (
        <div className="space-y-3">
            {modulo === 'iva' ? (
                <>
                    <div className="grid grid-cols-3 gap-3">
                        <Campo label="Tasa PPM (%)">
                            <input value={f.tasaPpm} onChange={set('tasaPpm')} inputMode="decimal" placeholder="0,25" className={inputCls} />
                        </Campo>
                        <Campo label="Origen de la tasa">
                            <select value={f.tasaPpmOrigen} onChange={set('tasaPpmOrigen')} className={inputCls}>
                                <option value="sii">Sugerida por el SII</option>
                                <option value="cliente">Indicada por el cliente</option>
                            </select>
                        </Campo>
                        <Campo label="Rige desde">
                            <input type="month" value={f.tasaPpmDesde} onChange={set('tasaPpmDesde')} className={inputCls} />
                        </Campo>
                    </div>
                    <div className="grid grid-cols-3 gap-3">
                        <Campo label="Vence el día">
                            <select value={f.diaVencimientoF29} onChange={set('diaVencimientoF29')} className={inputCls}>
                                <option value={20}>20 · factura electrónica</option>
                                <option value={12}>12 · sin factura electrónica</option>
                            </select>
                        </Campo>
                        <div className="col-span-2 flex flex-col justify-end gap-1.5 pb-1">
                            <Check k="declaraF29">Declara F29 todos los meses</Check>
                            <Check k="postergaIva">Posterga el pago del IVA</Check>
                            <Check k="recibeHonorarios">Recibe boletas de honorarios</Check>
                        </div>
                    </div>
                </>
            ) : (
                <div className="grid grid-cols-3 gap-3">
                    <Campo label="Paga Previred el día">
                        <select value={f.diaVencimientoPrevired} onChange={set('diaVencimientoPrevired')} className={inputCls}>
                            <option value={13}>13 · en línea</option>
                            <option value={10}>10 · otro medio</option>
                        </select>
                    </Campo>
                    <Campo label="Caja de compensación" ayuda="si tiene">
                        <input value={f.ccaf} onChange={set('ccaf')} placeholder="Los Andes, La Araucana…" className={inputCls} />
                    </Campo>
                    <div className="flex items-end pb-1.5"><Check k="declaraPrevired">Tiene Previred todos los meses</Check></div>
                </div>
            )}
            <div className="grid grid-cols-3 gap-3">
                <Campo label="Avisar por">
                    <select value={f.canalAviso} onChange={set('canalAviso')} className={inputCls}>
                        <option value="correo">Correo</option>
                        <option value="whatsapp">WhatsApp</option>
                        <option value="ambos">Correo y WhatsApp</option>
                    </select>
                </Campo>
                <div className="col-span-2">
                    <Campo label="Correos para los avisos" ayuda="vacío = correo de la empresa">
                        <input value={f.correosAviso} onChange={set('correosAviso')} placeholder="contador@cliente.cl, dueño@cliente.cl" className={inputCls} />
                    </Campo>
                </div>
            </div>
            <div className="flex justify-end">
                <Boton primario onClick={guardar} cargando={guardando}>Guardar ficha</Boton>
            </div>
        </div>
    );
};

// =====================================================================
// PIEZAS DEL DISEÑO NUEVO · 20-10-2026
// ---------------------------------------------------------------------
// «Más simple y entendible»: cada número dice qué es, cada estado se lee
// como etiqueta y cada fila ofrece su próximo paso. Mismos colores del
// sistema; cambian la forma y la jerarquía.
// =====================================================================

const TONO = {
    slate:   'bg-slate-100 text-slate-600',
    sky:     'bg-sky-50 text-sky-600',
    violet:  'bg-violet-50 text-violet-600',
    amber:   'bg-amber-50 text-amber-600',
    red:     'bg-red-50 text-red-600',
    emerald: 'bg-emerald-50 text-emerald-600',
};

/** Título de la pantalla con su ícono y lo que va a la derecha (el mes). */
// ESPACIO PARA LA TABLA · 16-11-2026. En una pantalla de notebook la tabla del
// F29 mostraba DOS filas: encabezado, tarjetas altas con su explicación, aviso,
// búsqueda y filtros se comían el alto. Todo lo de arriba quedó más bajo; las
// explicaciones de las tarjetas pasan a la ayuda al pasar el mouse (y se ven
// escritas solo en pantallas grandes).
export const Encabezado = ({ icono: Icono, titulo, subtitulo, derecha }) => (
    <div className="flex items-center justify-between gap-3 flex-shrink-0 flex-wrap">
        <div className="flex items-center gap-2.5 min-w-0">
            <span className="h-9 w-9 rounded-lg bg-white border border-[#efe8dd] shadow-sm flex items-center justify-center shrink-0">
                <Icono size={17} className="text-slate-700" />
            </span>
            <div className="min-w-0">
                <h1 className="text-lg font-semibold text-slate-900 leading-tight">{titulo}</h1>
                {subtitulo && <p className="text-[12px] text-slate-500 leading-snug">{subtitulo}</p>}
            </div>
        </div>
        {derecha}
    </div>
);

/** Tarjeta de resumen en una línea: ícono, qué es y cuánto. La explicación va
 *  en la ayuda del mouse, y escrita debajo solo en pantallas grandes. */
export const TarjetaResumen = ({ icono: Icono, tono = 'slate', titulo, valor, descripcion, onClick, activo }) => (
    <button type="button" onClick={onClick} title={descripcion || undefined}
        className={`text-left bg-white rounded-lg border px-3 py-2 transition-all flex gap-2.5 items-center min-w-0 ${
            activo ? 'border-slate-400 ring-2 ring-slate-200 shadow-sm' : 'border-[#efe8dd] hover:border-slate-300 hover:shadow-sm'}`}>
        <span className={`h-7 w-7 rounded-md flex items-center justify-center shrink-0 ${TONO[tono]}`}>
            <Icono size={15} />
        </span>
        <span className="min-w-0 flex-1">
            <span className="flex items-baseline justify-between gap-2">
                <span className="text-[12px] font-medium text-slate-700 truncate">{titulo}</span>
                <span className={`text-lg font-semibold tabular-nums leading-none ${Number(valor) === 0 ? 'text-slate-300' : 'text-slate-900'}`}>{valor}</span>
            </span>
            {descripcion && <span className="hidden 2xl:block text-[11px] text-slate-500 leading-snug mt-0.5 truncate">{descripcion}</span>}
        </span>
    </button>
);

/** El estado como etiqueta: se lee de un vistazo en una columna larga. */
export const EtiquetaEstado = ({ info }) => (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[12px] font-medium ring-1 ring-inset whitespace-nowrap ${info?.badge || 'bg-slate-100 text-slate-600 ring-slate-200'}`}>
        <span className={`h-1.5 w-1.5 rounded-full ${info?.punto || 'bg-slate-400'}`} />
        {info?.label || '—'}
    </span>
);

/** Persona con sus iniciales y el nombre corto al lado. */
export const Persona = ({ nombre, corto = false }) => (nombre ? (
    <span className="inline-flex items-center gap-2 min-w-0" title={nombre}>
        <span className="h-7 w-7 rounded-full bg-slate-100 border border-slate-200 flex items-center justify-center text-[10px] font-semibold text-slate-600 shrink-0">
            {iniciales(nombre)}
        </span>
        <span className="text-[13px] text-slate-700 truncate">{String(nombre).split(' ').slice(0, corto ? 1 : 2).join(' ')}</span>
    </span>
) : <span className="text-[13px] text-slate-400">Sin asignar</span>);

export const mesLargo = (p) => { const t = nombrePeriodo(p); return t.charAt(0).toUpperCase() + t.slice(1); };

/** El mes como menú: los últimos 18, con flechas para el anterior y el siguiente. */
export const MenuMes = ({ periodo, onChange, prefijo = '' }) => {
    const toca = periodoQueToca();
    const meses = Array.from({ length: 18 }, (_, i) => sumarMesesPeriodo(toca, -i));
    const flecha = 'h-9 w-9 rounded-lg border border-[#efe8dd] bg-white text-slate-500 hover:text-slate-900 hover:bg-slate-50 flex items-center justify-center disabled:opacity-30';
    return (
        <div className="flex items-center gap-1">
            <button onClick={() => onChange(sumarMesesPeriodo(periodo, -1))} aria-label="Mes anterior" className={flecha}>
                <ChevronLeft size={16} />
            </button>
            <DropdownMenu>
                <DropdownMenuTrigger asChild>
                    <button className="h-9 px-3 rounded-lg border border-[#efe8dd] bg-white text-[13px] text-slate-800 hover:bg-slate-50 flex items-center gap-2 min-w-[200px] justify-between">
                        <span className="flex items-center gap-2"><Calendar size={15} className="text-slate-500" />{prefijo}{mesLargo(periodo)}</span>
                        <ChevronDown size={15} className="text-slate-400" />
                    </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="bg-white border-slate-200 max-h-80 overflow-y-auto w-60">
                    {meses.map(m => (
                        <DropdownMenuItem key={m} onSelect={() => onChange(m)} className="text-[13px] cursor-pointer flex justify-between">
                            <span>{mesLargo(m)}{m === toca && <span className="ml-2 text-[11px] text-slate-400">el que toca</span>}</span>
                            {m === periodo && <Check size={14} className="text-slate-700" />}
                        </DropdownMenuItem>
                    ))}
                </DropdownMenuContent>
            </DropdownMenu>
            <button onClick={() => onChange(sumarMesesPeriodo(periodo, 1))} disabled={periodo >= toca} aria-label="Mes siguiente" className={flecha}>
                <ChevronRight size={16} />
            </button>
        </div>
    );
};

/** Aviso de una línea con su acción a la derecha. */
export const Aviso = ({ icono: Icono, tono = 'sky', children, accion }) => {
    const c = {
        sky: 'bg-sky-50/70 border-sky-200 text-sky-900',
        amber: 'bg-amber-50/70 border-amber-200 text-amber-900',
        red: 'bg-red-50/70 border-red-200 text-red-900',
    }[tono];
    return (
        <div className={`flex items-center gap-2.5 rounded-lg border px-3 py-1.5 text-[12px] flex-shrink-0 ${c}`}>
            {Icono && <Icono size={15} className="shrink-0 opacity-80" />}
            <span className="flex-1">{children}</span>
            {accion}
        </div>
    );
};

/** Pestañas de filtro con su contador. */
export const Filtros = ({ opciones, valor, onChange }) => (
    <div className="flex flex-wrap gap-1.5 flex-shrink-0">
        {opciones.map(o => {
            const activo = valor === o.id;
            return (
                <button key={o.id} onClick={() => onChange(o.id)}
                    className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md text-[12px] border transition-colors ${
                        activo ? 'bg-slate-900 border-slate-900 text-white' : 'bg-white border-[#efe8dd] text-slate-600 hover:border-slate-300 hover:text-slate-900'}`}>
                    {o.label}
                    <span className={`min-w-[20px] px-1.5 rounded-md text-[11px] tabular-nums ${activo ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-500'}`}>{o.n ?? 0}</span>
                </button>
            );
        })}
    </div>
);

/** Pie de la tabla: cuántos se ven y las páginas. */
export const Paginacion = ({ total, pagina, porPagina, onPagina, onPorPagina, nombre = 'clientes' }) => {
    const paginas = Math.max(1, Math.ceil(total / porPagina));
    const desde = total ? (pagina - 1) * porPagina + 1 : 0;
    const hasta = Math.min(total, pagina * porPagina);
    const nums = Array.from({ length: paginas }, (_, i) => i + 1).filter(n => n === 1 || n === paginas || Math.abs(n - pagina) <= 1);
    const caja = 'h-8 rounded-lg border border-[#efe8dd] bg-white text-slate-500 hover:bg-slate-50 disabled:opacity-30 flex items-center justify-center';
    return (
        <div className="flex items-center justify-between gap-3 px-4 py-2.5 border-t border-[#f5f0e8] flex-wrap">
            <span className="text-[12px] text-slate-500">Mostrando {desde}–{hasta} de {total} {nombre}</span>
            <div className="flex items-center gap-1.5">
                <button disabled={pagina <= 1} onClick={() => onPagina(pagina - 1)} aria-label="Página anterior" className={`${caja} w-8`}><ChevronLeft size={15} /></button>
                {nums.map((n, i) => (
                    <React.Fragment key={n}>
                        {i > 0 && n - nums[i - 1] > 1 && <span className="text-slate-300 px-0.5">…</span>}
                        <button onClick={() => onPagina(n)}
                            className={`h-8 min-w-[32px] px-2 rounded-lg text-[13px] tabular-nums ${n === pagina ? 'bg-slate-900 text-white' : 'border border-[#efe8dd] bg-white text-slate-600 hover:bg-slate-50'}`}>{n}</button>
                    </React.Fragment>
                ))}
                <button disabled={pagina >= paginas} onClick={() => onPagina(pagina + 1)} aria-label="Página siguiente" className={`${caja} w-8`}><ChevronRight size={15} /></button>
                <select value={porPagina} onChange={(e) => onPorPagina(Number(e.target.value))}
                    className="h-8 ml-1 rounded-lg border border-[#efe8dd] bg-white text-[12px] text-slate-600 px-2 focus:outline-none">
                    {[25, 50, 100].map(n => <option key={n} value={n}>{n} por página</option>)}
                </select>
            </div>
        </div>
    );
};

/** Lo que se ve cuando no hay nada: el ícono del módulo y qué hacer. */
export const Vacio = ({ icono: Icono, titulo, texto, children }) => (
    <div className="flex flex-col items-center justify-center text-center py-16 px-6">
        <span className="h-14 w-14 rounded-2xl bg-slate-50 border border-[#efe8dd] flex items-center justify-center mb-4">
            <Icono size={24} className="text-slate-500" />
        </span>
        <p className="text-[15px] font-semibold text-slate-900">{titulo}</p>
        {texto && <p className="text-[13px] text-slate-500 max-w-md mt-1">{texto}</p>}
        {children && <div className="flex gap-2 mt-5">{children}</div>}
    </div>
);

// =====================================================================
// VISTA MENSUAL Y MESES PENDIENTES · 22-10-2026
// ---------------------------------------------------------------------
// Retroalimentación: «visualizar la información de manera mensual con los
// datos de cada mes y ver si tiene algo pendiente». Un cliente por fila y
// un mes por columna; cada celda dice el estado y el monto de ese mes, y
// un clic la abre.
// =====================================================================

const mesCorto = (p) => {
    const t = nombrePeriodo(p);
    return `${t.slice(0, 3)} ${t.slice(-2)}`;
};

/** «2 meses sin cerrar»: los meses anteriores que siguen abiertos. */
export const MesesPendientes = ({ periodos = [], onClick }) => {
    if (!periodos?.length) return null;
    const texto = periodos.map(p => nombrePeriodo(p)).join(', ');
    return (
        <button type="button" onClick={(e) => { e.stopPropagation(); onClick?.(); }} title={`Sin cerrar: ${texto}`}
            className="inline-flex items-center gap-1 rounded-md bg-red-50 border border-red-200 px-1.5 py-0.5 text-[11px] text-red-700 whitespace-nowrap hover:bg-red-100">
            {periodos.length} {periodos.length === 1 ? 'mes anterior' : 'meses anteriores'} sin cerrar
        </button>
    );
};

/**
 * La matriz cliente × mes.
 * @param estados     mapa estado → { label, punto, badge }
 * @param cerrados    estados que no cuentan como pendientes
 * @param onAbrir     (celda, periodo) → abre el detalle de ese mes
 */
export const VistaMensual = ({ meses = [], filas = [], estados, cerrados, onAbrir, cargando, busqueda = '', nMeses = 6, onMeses, onExportar }) => {
    const [soloPendientes, setSoloPendientes] = React.useState(false);
    const q = busqueda.trim().toLowerCase();
    const visibles = filas.filter(f => (!soloPendientes || f.pendientes > 0)
        && (!q || `${f.razonSocial} ${f.rut || ''}`.toLowerCase().includes(q)));
    const conPendientes = filas.filter(f => f.pendientes > 0).length;
    // Los meses recientes son los que importan: la tabla se abre mostrando el
    // final (con 12 meses, si no, quedaban fuera de la vista a la derecha).
    const caja = React.useRef(null);
    React.useEffect(() => {
        const el = caja.current;
        if (el) el.scrollLeft = el.scrollWidth;
    }, [meses.length, filas.length, cargando]);
    return (
        <div className="flex-1 min-h-0 flex flex-col rounded-xl border border-[#efe8dd] bg-white shadow-sm overflow-hidden">
            <div className="flex items-center gap-3 px-4 py-2.5 border-b border-[#f5f0e8] flex-wrap">
                <p className="text-[13px] text-slate-600">
                    <span className="font-medium text-slate-900">{conPendientes}</span> de {filas.length} clientes con algún mes sin cerrar
                </p>
                <label className="ml-auto flex items-center gap-2 text-[13px] text-slate-600 cursor-pointer">
                    <input type="checkbox" checked={soloPendientes} onChange={(e) => setSoloPendientes(e.target.checked)} className="h-4 w-4 accent-slate-900" />
                    Solo con pendientes
                </label>
                {onMeses && (
                    <select value={nMeses} onChange={(e) => onMeses(Number(e.target.value))}
                        className="h-8 rounded-lg border border-[#efe8dd] bg-white text-[12px] text-slate-600 px-2 focus:outline-none">
                        <option value={6}>Últimos 6 meses</option>
                        <option value={12}>Últimos 12 meses</option>
                    </select>
                )}
                {onExportar && (
                    <button onClick={() => onExportar(visibles)} disabled={!visibles.length}
                        className="h-8 px-3 rounded-lg border border-[#efe8dd] bg-white text-[12px] text-slate-600 hover:bg-slate-50 flex items-center gap-1.5 disabled:opacity-40">
                        <Download size={13} /> Exportar
                    </button>
                )}
            </div>
            {cargando ? (
                <div className="flex items-center justify-center py-20"><Loader2 className="h-5 w-5 text-slate-400 animate-spin" /></div>
            ) : (
                <div ref={caja} className="flex-1 min-h-0 overflow-auto">
                    <table className="w-full text-left border-collapse" style={{ minWidth: 300 + meses.length * 130 }}>
                        <thead className="bg-slate-50 sticky top-0 z-10">
                            <tr className="border-b border-[#efe8dd] text-[12px] text-slate-500">
                                <th className="pl-4 pr-3 py-2.5 font-medium sticky left-0 bg-slate-50 min-w-[240px]">Cliente</th>
                                {meses.map(m => <th key={m} className="px-2 py-2.5 font-medium text-center capitalize">{mesCorto(m)}</th>)}
                                <th className="px-3 py-2.5 font-medium text-right whitespace-nowrap">Por pagar</th>
                            </tr>
                        </thead>
                        <tbody>
                            {visibles.map(f => (
                                <tr key={f.empresaId} className="border-b border-[#f5f0e8] last:border-0">
                                    <td className="pl-4 pr-3 py-2.5 sticky left-0 bg-white max-w-[260px]">
                                        <span className="block text-[13px] font-medium text-slate-900 truncate" title={f.razonSocial}>{f.razonSocial}</span>
                                        <span className="block text-[11px] text-slate-500">
                                            {f.rut || 'Sin RUT'}
                                            {f.pendientes > 0 && <span className="text-red-600"> · {f.pendientes} sin cerrar</span>}
                                        </span>
                                    </td>
                                    {meses.map(m => {
                                        const c = f.celdas?.[m];
                                        if (!c) {
                                            return <td key={m} className="px-2 py-2.5 text-center text-[12px] text-slate-300">—</td>;
                                        }
                                        const info = estados[c.estado] || {};
                                        const abierta = !cerrados.has(c.estado);
                                        return (
                                            <td key={m} className="px-1.5 py-1.5 text-center">
                                                <button onClick={() => onAbrir(c, m)} title={`${nombrePeriodo(m)} · ${info.label || c.estado}`}
                                                    className={`w-full rounded-lg px-2 py-1.5 transition-colors ring-1 ring-inset ${
                                                        abierta ? `${info.badge || 'bg-slate-50 ring-slate-200'} hover:brightness-95` : 'bg-white ring-slate-100 hover:bg-slate-50'}`}>
                                                    <span className="flex items-center justify-center gap-1 text-[11px] font-medium whitespace-nowrap">
                                                        <span className={`h-1.5 w-1.5 rounded-full ${info.punto || 'bg-slate-400'}`} />
                                                        <span className={abierta ? '' : 'text-slate-500'}>{info.label || c.estado}</span>
                                                    </span>
                                                    <span className={`block text-[11px] tabular-nums ${abierta ? 'text-slate-800' : 'text-slate-400'}`}>{clp(c.totalPagar)}</span>
                                                </button>
                                            </td>
                                        );
                                    })}
                                    <td className={`px-3 py-2.5 text-right text-[13px] font-semibold tabular-nums whitespace-nowrap ${f.porPagar > 0 ? 'text-slate-900' : 'text-slate-300'}`}>{clp(f.porPagar)}</td>
                                </tr>
                            ))}
                        </tbody>
                        {visibles.length > 0 && (
                            <tfoot className="bg-slate-50 sticky bottom-0">
                                <tr className="border-t border-[#efe8dd] text-[12px] text-slate-600">
                                    <td className="pl-4 pr-3 py-2.5 sticky left-0 bg-slate-50 font-medium">{visibles.length} cliente{visibles.length === 1 ? '' : 's'}</td>
                                    {meses.map(m => {
                                        const abiertas = visibles.filter(f => f.celdas?.[m] && !cerrados.has(f.celdas[m].estado)).length;
                                        return <td key={m} className={`px-2 py-2.5 text-center tabular-nums ${abiertas ? 'text-red-600' : 'text-slate-400'}`}>{abiertas ? `${abiertas} sin cerrar` : 'al día'}</td>;
                                    })}
                                    <td className="px-3 py-2.5 text-right text-[13px] font-semibold tabular-nums text-slate-900 whitespace-nowrap">{clp(visibles.reduce((t, f) => t + (Number(f.porPagar) || 0), 0))}</td>
                                </tr>
                            </tfoot>
                        )}
                    </table>
                    {!visibles.length && (
                        <Vacio icono={Calendar} titulo={filas.length ? 'Ningún cliente con meses pendientes.' : 'Todavía no hay meses cargados.'}
                            texto={filas.length ? 'Todos los meses de este rango están cerrados.' : 'Los meses aparecen acá a medida que se generan.'} />
                    )}
                </div>
            )}
        </div>
    );
};

/** Elegir entre la lista del mes y la vista por cliente. */
export const SelectorVista = ({ valor, onChange, nMeses = 6 }) => (
    <div className="inline-flex rounded-lg border border-[#efe8dd] bg-white p-0.5 flex-shrink-0">
        {[['mes', 'Mes seleccionado'], ['clientes', `Por cliente · ${nMeses} meses`]].map(([id, t]) => (
            <button key={id} onClick={() => onChange(id)}
                className={`h-8 px-3 rounded-md text-[13px] transition-colors ${valor === id ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'}`}>
                {t}
            </button>
        ))}
    </div>
);

// =====================================================================
// MEJORAS DE USO · 22-10-2026
// =====================================================================

/** Encabezado de columna que ordena al hacer clic (asc → desc → sin orden). */
export const ColumnaOrden = ({ campo, orden, onOrden, children, className = '', derecha = false }) => {
    const activo = orden?.campo === campo;
    const Icono = !activo ? ChevronsUpDown : orden.dir === 'asc' ? ChevronUp : ChevronDown;
    return (
        <th className={`px-3 py-2.5 font-medium ${className}`}>
            <button onClick={() => onOrden(activo && orden.dir === 'desc' ? null : { campo, dir: activo ? 'desc' : 'asc' })}
                className={`inline-flex items-center gap-1 hover:text-slate-900 ${activo ? 'text-slate-900' : ''} ${derecha ? 'flex-row-reverse' : ''}`}>
                {children}<Icono size={13} className={activo ? '' : 'text-slate-300'} />
            </button>
        </th>
    );
};

/** Ordena una lista por el campo elegido (números, fechas ISO o texto). */
export const ordenar = (lista, orden, valor = (x, c) => x[c]) => {
    if (!orden) return lista;
    const k = orden.dir === 'asc' ? 1 : -1;
    return [...lista].sort((a, b) => {
        const va = valor(a, orden.campo), vb = valor(b, orden.campo);
        if (typeof va === 'number' || typeof vb === 'number') return ((Number(va) || 0) - (Number(vb) || 0)) * k;
        return String(va ?? '').localeCompare(String(vb ?? ''), 'es') * k;
    });
};

/** Filas grises mientras carga: la tabla no salta cuando llegan los datos. */
export const FilasCargando = ({ filas = 6, columnas = 7 }) => (
    <div className="divide-y divide-[#f5f0e8] animate-pulse" aria-label="Cargando">
        {Array.from({ length: filas }, (_, i) => (
            <div key={i} className="flex items-center gap-4 px-4 py-4">
                <span className="h-4 w-4 rounded bg-slate-100" />
                <span className="flex-1 space-y-1.5"><span className="block h-3 w-2/5 rounded bg-slate-100" /><span className="block h-2.5 w-1/5 rounded bg-slate-100" /></span>
                {Array.from({ length: columnas - 2 }, (_, j) => <span key={j} className="h-3 w-20 rounded bg-slate-100 hidden md:block" />)}
            </div>
        ))}
    </div>
);

/** Un valor que se recuerda entre visitas (ej. cuántas filas por página). */
export const useRecordado = (clave, inicial) => {
    const [v, setV] = useState(() => {
        try { const g = localStorage.getItem(clave); return g !== null ? JSON.parse(g) : inicial; } catch { return inicial; }
    });
    const set = (n) => { setV(n); try { localStorage.setItem(clave, JSON.stringify(n)); } catch { /* sin almacenamiento */ } };
    return [v, set];
};

/** Recorrer los meses del mismo cliente desde el detalle, y sus meses sin cerrar. */
export const NavegacionMeses = ({ vecinos = {}, pendientes = [], estados, onIr }) => {
    const ant = vecinos.anterior, sig = vecinos.siguiente;
    if (!ant && !sig && !pendientes.length) return null;
    const btn = 'h-8 px-2.5 rounded-lg border border-[#efe8dd] bg-white text-[12px] text-slate-600 hover:bg-slate-50 flex items-center gap-1 disabled:opacity-30';
    return (
        <div className="flex items-center gap-2 flex-wrap">
            <button disabled={!ant} onClick={() => onIr(ant.id)} className={btn} title={ant ? `Ir a ${nombrePeriodo(ant.periodo)}` : 'No hay mes anterior'}>
                <ChevronLeft size={14} /> {ant ? mesLargo(ant.periodo) : 'Mes anterior'}
            </button>
            <button disabled={!sig} onClick={() => onIr(sig.id)} className={btn} title={sig ? `Ir a ${nombrePeriodo(sig.periodo)}` : 'No hay mes siguiente'}>
                {sig ? mesLargo(sig.periodo) : 'Mes siguiente'} <ChevronRight size={14} />
            </button>
            {pendientes.length > 0 && (
                <span className="flex items-center gap-1.5 flex-wrap text-[12px] text-red-700">
                    <span className="ml-1">Otros meses sin cerrar:</span>
                    {pendientes.map(x => (
                        <button key={x.id} onClick={() => onIr(x.id)} title={estados[x.estado]?.label}
                            className="rounded-md bg-red-50 border border-red-200 px-1.5 py-0.5 hover:bg-red-100">
                            {mesLargo(x.periodo)}
                        </button>
                    ))}
                </span>
            )}
        </div>
    );
};
