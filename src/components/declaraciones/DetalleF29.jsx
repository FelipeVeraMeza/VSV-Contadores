// =====================================================================
// DETALLE DE UN F29 · panel lateral · 20-10-2026
// ---------------------------------------------------------------------
// Arriba, el próximo paso: un solo botón principal según el estado, para
// no tener que pensar qué toca. Después las cifras, cada una con de dónde
// salió (SII, Remuneraciones, ficha, a mano); el total se recalcula
// mientras se escribe con la misma función que usa el servidor
// (src/lib/f29Calculo.js), así lo que se ve es lo que se guarda.
// =====================================================================
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Loader2, RefreshCw, Copy, Check, AlertCircle, ChevronDown, ChevronRight, DownloadCloud, Send } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth.jsx';
import { toast } from '@/components/ui/use-toast';
import { calcularF29, lineasSii, ETIQUETA_CAMPO_F29 } from '@/lib/f29Calculo';
import { ESTADO_F29, nombrePeriodo, diasHasta, esRetrocesoF29 } from '@/lib/declaraciones';
import {
    detalleF29Api, recalcularF29Api, editarF29Api, estadoF29Api, guardarFichaApi, vistaAvisoF29Api,
    avisarF29Api, extraerF29Api, leerOFallar,
} from '@/services/declaracionesService';
import {
    clp, fechaCorta, PuntoEstado, PanelLateral, Seccion, Boton, ModalEstado, ModalAviso, Historial,
    FichaTributaria, Campo, inputCls,
} from './comunes';

const FUENTE = {
    sii: { t: 'SII', c: 'text-sky-700 bg-sky-50 border-sky-200' },
    remuneraciones: { t: 'Remuneraciones', c: 'text-violet-700 bg-violet-50 border-violet-200' },
    manual: { t: 'A mano', c: 'text-amber-700 bg-amber-50 border-amber-200' },
    ficha: { t: 'Ficha', c: 'text-slate-600 bg-slate-50 border-slate-200' },
    sistema: { t: 'Mes anterior', c: 'text-slate-600 bg-slate-50 border-slate-200' },
    parametro: { t: 'Parámetro', c: 'text-slate-600 bg-slate-50 border-slate-200' },
    sin_dato: { t: 'Sin dato', c: 'text-slate-400 bg-white border-slate-200' },
};

// Los campos en el orden en que se leen, agrupados como el formulario.
const GRUPOS = [
    { titulo: 'Ventas', campos: ['ventas_netas', 'ventas_exentas', 'debito_fiscal', 'dte_emitidos'] },
    { titulo: 'Compras', campos: ['compras_netas', 'compras_exentas', 'credito_compras', 'dte_recibidos'] },
    { titulo: 'Remanente', campos: ['remanente_anterior', 'utm_anterior', 'utm_actual'] },
    { titulo: 'PPM y retenciones', campos: ['tasa_ppm', 'honorarios_brutos', 'tasa_retencion', 'impuesto_unico'] },
];
const ES_TASA = new Set(['tasa_ppm', 'tasa_retencion']);
const ES_CONTEO = new Set(['dte_emitidos', 'dte_recibidos']);
const camel = (k) => k.replace(/(_\w)/g, (m) => m[1].toUpperCase());

const mostrar = (k, v) => {
    if (v === null || v === undefined || v === '') return '';
    if (ES_TASA.has(k)) return String(v).replace('.', ',');
    if (ES_CONTEO.has(k)) return String(Math.round(Number(v) || 0));
    return Math.round(Number(v) || 0).toLocaleString('es-CL');
};
const leerInput = (k, txt) => {
    const s = String(txt ?? '').trim();
    if (!s) return 0;
    if (ES_TASA.has(k)) return Number(s.replace(',', '.')) || 0;
    return Number(s.replace(/\./g, '').replace(',', '.')) || 0;
};

const DetalleF29 = ({ id, equipo = [], esAdmin, onCerrar, onCambio }) => {
    const { user } = useAuth();
    const sid = user?.sessionId;
    const [d, setD] = useState(null);
    const [borrador, setBorrador] = useState({});     // campo → texto que se está escribiendo
    const [motivo, setMotivo] = useState('');
    const [guardando, setGuardando] = useState(false);
    const [recalculando, setRecalculando] = useState(false);
    const [modal, setModal] = useState(null);
    const [copiado, setCopiado] = useState(null);
    const [verFicha, setVerFicha] = useState(false);
    const [notas, setNotas] = useState('');

    const cargar = useCallback(async () => {
        try {
            const r = await leerOFallar(detalleF29Api(sid, id));
            setD(r.declaracion);
            setNotas(r.declaracion.notas || '');
            setBorrador({});
            setMotivo('');
        } catch (e) {
            toast({ variant: 'destructive', title: 'No se pudo abrir', description: e.message });
            onCerrar();
        }
    }, [sid, id, onCerrar]);
    useEffect(() => { cargar(); }, [cargar]);

    const actualizar = (decl) => { setD(decl); setNotas(decl.notas || ''); setBorrador({}); setMotivo(''); onCambio?.(); };

    const editable = d && ['pendiente', 'datos_listos', 'guardado'].includes(d.estado);
    // Lo que se ve: lo guardado con lo que se está escribiendo encima.
    const entrada = useMemo(() => {
        if (!d) return {};
        const base = {};
        for (const g of GRUPOS) for (const k of g.campos) base[k] = Number(d[camel(k)] ?? 0);
        for (const [k, txt] of Object.entries(borrador)) base[k] = leerInput(k, txt);
        return base;
    }, [d, borrador]);
    const calc = useMemo(() => calcularF29(entrada), [entrada]);
    const completa = { ...entrada, ...calc };
    const cambiados = Object.keys(borrador).filter(k => Number(leerInput(k, borrador[k])) !== Number(d?.[camel(k)] ?? 0));
    const pisaFuente = cambiados.some(k => {
        const f = d?.origen?.[camel(k)]?.fuente;
        return f && !['manual', 'sin_dato'].includes(f);
    });

    const guardar = async () => {
        if (pisaFuente && motivo.trim().length < 5) {
            toast({ variant: 'destructive', title: 'Falta el motivo', description: 'Reemplazas un dato que vino del sistema: explica por qué.' });
            return;
        }
        setGuardando(true);
        try {
            const campos = Object.fromEntries(cambiados.map(k => [k, leerInput(k, borrador[k])]));
            const r = await leerOFallar(editarF29Api(sid, id, { campos, motivo: motivo.trim() || undefined }));
            actualizar(r.declaracion);
            toast({ title: 'Cifras guardadas' });
        } catch (e) {
            toast({ variant: 'destructive', title: 'No se pudo guardar', description: e.message });
        } finally { setGuardando(false); }
    };

    const recalcular = async () => {
        setRecalculando(true);
        try {
            const r = await leerOFallar(recalcularF29Api(sid, id));
            actualizar(r.declaracion);
            toast({ title: 'Recalculado desde el SII, Remuneraciones y el mes anterior', description: 'Lo ajustado a mano se respetó.' });
        } catch (e) {
            toast({ variant: 'destructive', title: 'No se pudo recalcular', description: e.message });
        } finally { setRecalculando(false); }
    };

    const extraer = async () => {
        try {
            await leerOFallar(extraerF29Api(sid, [id]));
            toast({ title: 'Extrayendo del SII', description: 'Con las claves de este cliente. Verás el avance en la lista; al terminar se recalcula solo.' });
            onCerrar();
            onCambio?.();
        } catch (e) {
            toast({ variant: 'destructive', title: 'No se pudo extraer', description: e.message });
        }
    };

    const cambiarEstado = async (estado, extra = {}) => {
        try {
            const r = await leerOFallar(estadoF29Api(sid, id, { estado, ...extra }));
            actualizar(r.declaracion);
            setModal(null);
            toast({ title: `Ahora: ${ESTADO_F29[estado].label}` });
        } catch (e) {
            toast({ variant: 'destructive', title: 'No se pudo cambiar', description: e.message });
        }
    };

    const pedirEstado = (estado, textoBoton) => {
        const retro = esRetrocesoF29(d.estado, estado);
        const pago = estado === 'declarado' && Number(d.totalPagar) > 0;
        const erroresAbiertos = estado === 'guardado' && (d.alertas || []).some(a => a.nivel === 'error');
        if (!retro && !pago && estado !== 'no_declarar' && !erroresAbiertos) { cambiarEstado(estado); return; }
        setModal({ tipo: 'estado', estado, textoBoton, pideMotivo: retro || estado === 'no_declarar' || erroresAbiertos, pidePago: pago });
    };

    const abrirAviso = async (tipo) => {
        try {
            const v = await leerOFallar(vistaAvisoF29Api(sid, id, tipo));
            if (v.bloqueo) { toast({ title: 'No se puede avisar así', description: v.bloqueo }); return; }
            setModal({ tipo: 'aviso', aviso: tipo, vista: v });
        } catch (e) {
            toast({ variant: 'destructive', title: 'No se pudo armar el aviso', description: e.message });
        }
    };
    const enviarAviso = async ({ prueba, correoPrueba }) => {
        try {
            await leerOFallar(avisarF29Api(sid, { ids: [id], tipo: modal.aviso, prueba, correoPrueba }));
            setModal(null);
            toast({ title: prueba ? 'Prueba enviada' : 'Aviso en camino', description: prueba ? `Revisa ${correoPrueba}.` : 'El estado cambia apenas salga el correo.' });
            if (!prueba) setTimeout(() => { cargar(); onCambio?.(); }, 4000);
        } catch (e) {
            toast({ variant: 'destructive', title: 'No se pudo enviar', description: e.message });
        }
    };

    const guardarNotasYResp = async (data) => {
        try {
            const r = await leerOFallar(editarF29Api(sid, id, data));
            actualizar(r.declaracion);
            toast({ title: 'Guardado' });
        } catch (e) {
            toast({ variant: 'destructive', title: 'No se pudo guardar', description: e.message });
        }
    };

    const guardarFicha = async (f) => {
        try {
            await leerOFallar(guardarFichaApi(sid, d.empresaId, f));
            toast({ title: 'Ficha guardada', description: 'Se aplica al recalcular esta declaración y en los meses siguientes.' });
            cargar();
        } catch (e) {
            toast({ variant: 'destructive', title: 'No se pudo guardar la ficha', description: e.message });
        }
    };

    const copiar = async (codigo, valor) => {
        try { await navigator.clipboard.writeText(String(valor)); setCopiado(codigo); setTimeout(() => setCopiado(null), 1200); } catch { /* sin permiso */ }
    };

    if (!d) {
        return (
            <PanelLateral abierto onCerrar={onCerrar} titulo="Cargando…">
                <div className="flex justify-center py-16"><Loader2 className="h-5 w-5 animate-spin text-slate-400" /></div>
            </PanelLateral>
        );
    }

    const total = Number(calc.total_pagar) || 0;
    const faltan = diasHasta(d.vencimiento);
    const alertas = d.alertas || [];

    // EL PRÓXIMO PASO según el estado: un botón principal y los secundarios.
    const pasos = {
        pendiente: [
            esAdmin && { t: 'Extraer del SII', i: DownloadCloud, on: extraer, primario: true },
            { t: 'Recalcular', i: RefreshCw, on: recalcular, cargando: recalculando, primario: !esAdmin },
            { t: 'No declarar este mes', on: () => pedirEstado('no_declarar', 'Excluir') },
        ],
        datos_listos: [
            { t: 'Marcar guardado en el SII', on: () => pedirEstado('guardado', 'Marcar guardado'), primario: true },
            { t: 'Recalcular', i: RefreshCw, on: recalcular, cargando: recalculando },
            esAdmin && { t: 'Extraer del SII', i: DownloadCloud, on: extraer },
        ],
        guardado: total > 0 ? [
            { t: 'Avisar «disponible para pago»', i: Send, on: () => abrirAviso('disponible'), primario: true },
            { t: 'Ya pagó: marcar declarado', on: () => pedirEstado('declarado', 'Marcar declarado') },
            { t: 'Volver a datos listos', on: () => pedirEstado('datos_listos', 'Volver') },
        ] : [
            { t: 'Avisar «declarado» y cerrar', i: Send, on: () => abrirAviso('declarado'), primario: true },
            { t: 'Marcar declarado sin avisar', on: () => pedirEstado('declarado', 'Marcar declarado') },
            { t: 'Volver a datos listos', on: () => pedirEstado('datos_listos', 'Volver') },
        ],
        notificado: [
            { t: 'Pagó: marcar declarado', on: () => pedirEstado('declarado', 'Marcar declarado'), primario: true },
            { t: 'Reenviar aviso', i: Send, on: () => abrirAviso('disponible') },
            { t: 'Volver a guardado', on: () => pedirEstado('guardado', 'Volver') },
        ],
        vencido: [
            { t: 'Pagó: marcar declarado', on: () => pedirEstado('declarado', 'Marcar declarado'), primario: true },
            { t: 'Reenviar aviso', i: Send, on: () => abrirAviso('disponible') },
        ],
        declarado: [
            { t: 'Enviar aviso «declarado»', i: Send, on: () => abrirAviso('declarado') },
            { t: 'Volver a notificado', on: () => pedirEstado('notificado', 'Volver') },
        ],
        no_declarar: [
            { t: 'Volver a pendiente', on: () => pedirEstado('pendiente', 'Reactivar'), primario: true },
        ],
    }[d.estado].filter(Boolean);

    return (
        <PanelLateral abierto onCerrar={onCerrar}
            titulo={d.empresa?.razonSocial || 'F29'}
            subtitulo={<>
                <span className="tabular-nums">{d.empresa?.rut}</span>
                <span className="text-slate-300">·</span>
                <span>F29 de {nombrePeriodo(d.periodo)}</span>
                <span className="text-slate-300">·</span>
                <PuntoEstado info={ESTADO_F29[d.estado]} />
                <span className="text-slate-300">·</span>
                <span className={faltan !== null && faltan < 0 && !['declarado', 'no_declarar'].includes(d.estado) ? 'text-red-600' : ''}>
                    vence {fechaCorta(d.vencimiento)}{faltan !== null && faltan >= 0 && !['declarado', 'no_declarar'].includes(d.estado) ? ` (${faltan === 0 ? 'hoy' : `en ${faltan} d`})` : ''}
                </span>
            </>}>
            <div className="p-4 space-y-3">
                {/* Próximo paso */}
                <div className="flex flex-wrap items-center gap-2">
                    {pasos.map(p => (
                        <Boton key={p.t} primario={p.primario} onClick={p.on} cargando={p.cargando}>
                            {p.i && !p.cargando && <p.i size={13} />} {p.t}
                        </Boton>
                    ))}
                    <div className="ml-auto flex items-center gap-1.5">
                        <span className="text-[11px] text-slate-400">Responsable</span>
                        <select value={d.responsableId || ''} onChange={(e) => guardarNotasYResp({ responsableId: e.target.value || null })}
                            className="bg-white border border-[#efe8dd] rounded-md text-xs text-slate-700 px-2 py-1 focus:outline-none">
                            <option value="">Sin asignar</option>
                            {equipo.map(u => <option key={u.id} value={u.id}>{u.nombre}</option>)}
                        </select>
                    </div>
                </div>

                {alertas.length > 0 && (
                    <ul className="space-y-1">
                        {alertas.map((a, i) => (
                            <li key={i} className={`flex items-start gap-2 text-[12px] rounded-md px-3 py-1.5 border ${
                                a.nivel === 'error' ? 'text-red-700 bg-red-50 border-red-200' : 'text-amber-800 bg-amber-50 border-amber-200'}`}>
                                <AlertCircle size={13} className="shrink-0 mt-0.5" /> {a.texto}
                            </li>
                        ))}
                    </ul>
                )}

                {/* Total */}
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                    {[
                        ['IVA a pagar', calc.iva_pagar, calc.remanente_siguiente > 0 ? `remanente ${clp(calc.remanente_siguiente)}` : null],
                        ['PPM', calc.ppm, `${String(entrada.tasa_ppm).replace('.', ',')} %`],
                        ['Retención honorarios', calc.retencion_honorarios, null],
                        ['Impuesto único', entrada.impuesto_unico, null],
                    ].map(([t, v, s]) => (
                        <div key={t} className="bg-white border border-[#efe8dd] rounded-lg px-3 py-2">
                            <p className="text-[11px] text-slate-500 truncate">{t}</p>
                            <p className="text-[15px] font-semibold tabular-nums text-slate-900">{clp(v)}</p>
                            {s && <p className="text-[10px] text-slate-400 tabular-nums">{s}</p>}
                        </div>
                    ))}
                    <div className="bg-slate-900 rounded-lg px-3 py-2 text-white">
                        <p className="text-[11px] text-white/60">Total a pagar</p>
                        <p className="text-[15px] font-semibold tabular-nums">{clp(calc.total_pagar)}</p>
                        {calc.sin_movimiento && <p className="text-[10px] text-white/60">sin movimiento</p>}
                    </div>
                </div>

                {/* Cifras */}
                <Seccion titulo="Cifras del mes"
                    extra={!editable ? <span className="text-[11px] text-slate-400">Ya se avisó al cliente: para corregir, vuelve a «Datos listos».</span> : null}>
                    <div className="grid md:grid-cols-2 gap-x-6 gap-y-4">
                        {GRUPOS.map(g => (
                            <div key={g.titulo}>
                                <p className="text-[11px] font-medium text-slate-500 mb-1.5">{g.titulo}</p>
                                <div className="space-y-1">
                                    {g.campos.map(k => {
                                        const o = d.origen?.[camel(k)];
                                        const fuente = FUENTE[o?.fuente] || FUENTE.sin_dato;
                                        const valor = borrador[k] !== undefined ? borrador[k] : mostrar(k, d[camel(k)]);
                                        const cambiado = cambiados.includes(k);
                                        return (
                                            <div key={k} className="flex items-center gap-2">
                                                <label className="text-[12px] text-slate-600 flex-1 min-w-0 truncate" title={ETIQUETA_CAMPO_F29[k]}>{ETIQUETA_CAMPO_F29[k]}</label>
                                                <span className={`text-[9px] px-1.5 py-0.5 rounded border shrink-0 ${fuente.c}`}
                                                    title={o ? `${fuente.t}${o.usuario ? ` · ${o.usuario}` : ''}${o.fecha ? ` · ${new Date(o.fecha).toLocaleString('es-CL')}` : ''}${o.motivo ? `\n«${o.motivo}»` : ''}` : 'Sin dato'}>
                                                    {fuente.t}
                                                </span>
                                                <input value={valor} disabled={!editable} inputMode="decimal"
                                                    onChange={(e) => setBorrador(b => ({ ...b, [k]: e.target.value }))}
                                                    className={`w-32 text-right tabular-nums border rounded-md px-2 py-1 text-[13px] focus:outline-none ${
                                                        cambiado ? 'border-amber-400 bg-amber-50/40' : 'border-slate-200 bg-white'} disabled:bg-slate-50 disabled:text-slate-500`} />
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>
                        ))}
                    </div>
                    {cambiados.length > 0 && (
                        <div className="mt-4 flex flex-col sm:flex-row gap-2 sm:items-end border-t border-[#f5f0e8] pt-3">
                            <div className="flex-1">
                                <Campo label={`Motivo del ajuste${pisaFuente ? '' : ' (opcional)'}`} ayuda={pisaFuente ? 'reemplaza un dato del sistema' : undefined}>
                                    <input value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Ej.: factura de compra registrada fuera de plazo"
                                        className={inputCls} />
                                </Campo>
                            </div>
                            <Boton onClick={() => setBorrador({})}>Descartar</Boton>
                            <Boton primario onClick={guardar} cargando={guardando}>Guardar {cambiados.length} cambio{cambiados.length === 1 ? '' : 's'}</Boton>
                        </div>
                    )}
                </Seccion>

                {/* Para copiar al SII */}
                <Seccion titulo="Para copiar al SII" extra={<span className="text-[11px] text-slate-400">Códigos del F29 · clic para copiar</span>}>
                    <div className="divide-y divide-[#f5f0e8]">
                        {lineasSii(completa).map(l => (
                            <button key={l.codigo} onClick={() => copiar(l.codigo, l.esTasa ? String(l.valor).replace('.', ',') : l.valor)}
                                className={`w-full flex items-center gap-3 py-1.5 text-left hover:bg-slate-50 rounded px-1 ${l.total ? 'font-semibold' : ''}`}>
                                <span className="w-10 text-[11px] text-slate-400 tabular-nums">[{l.codigo}]</span>
                                <span className="flex-1 text-[12px] text-slate-700">{l.glosa}</span>
                                <span className="text-[13px] tabular-nums text-slate-900">{l.esTasa ? `${String(l.valor).replace('.', ',')} %` : clp(l.valor)}</span>
                                {copiado === l.codigo ? <Check size={13} className="text-emerald-600" /> : <Copy size={13} className="text-slate-300" />}
                            </button>
                        ))}
                    </div>
                </Seccion>

                {/* Meses anteriores */}
                {(d.historial || []).length > 0 && (
                    <Seccion titulo="Meses anteriores">
                        <table className="w-full text-[12px]">
                            <thead>
                                <tr className="text-[11px] text-slate-400 text-right">
                                    <th className="text-left font-normal pb-1">Mes</th>
                                    <th className="font-normal pb-1">Ventas netas</th>
                                    <th className="font-normal pb-1">Compras netas</th>
                                    <th className="font-normal pb-1">IVA</th>
                                    <th className="font-normal pb-1">PPM</th>
                                    <th className="font-normal pb-1">Total</th>
                                    <th className="font-normal pb-1">Remanente</th>
                                </tr>
                            </thead>
                            <tbody>
                                {d.historial.slice(0, 6).map(h => (
                                    <tr key={h.periodo} className="text-right tabular-nums text-slate-600 border-t border-[#f5f0e8]">
                                        <td className="text-left py-1">{nombrePeriodo(h.periodo)}</td>
                                        <td>{clp(h.ventasNetas)}</td><td>{clp(h.comprasNetas)}</td>
                                        <td>{clp(h.ivaPagar)}</td><td>{clp(h.ppm)}</td>
                                        <td className="text-slate-900">{clp(h.totalPagar)}</td><td>{clp(h.remanenteSiguiente)}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </Seccion>
                )}

                {/* Ficha */}
                <Seccion titulo={
                    <button onClick={() => setVerFicha(v => !v)} className="flex items-center gap-1">
                        {verFicha ? <ChevronDown size={13} /> : <ChevronRight size={13} />} Ficha tributaria del cliente
                    </button>}
                    extra={!verFicha ? <span className="text-[11px] text-slate-400">
                        PPM {d.ficha?.tasaPpm != null ? `${String(d.ficha.tasaPpm).replace('.', ',')} %` : 'sin definir'}
                        {' · '}vence el {d.ficha?.diaVencimientoF29 || 20}{d.ficha?.postergaIva ? ' · posterga IVA' : ''}
                        {' · '}avisos a {(d.correos || []).length ? d.correos.join(', ') : 'nadie (sin correo)'}
                    </span> : null}>
                    {verFicha ? <FichaTributaria ficha={d.ficha} onGuardar={guardarFicha} modulo="iva" />
                        : <p className="text-[11px] text-slate-400">Tasa de PPM, día de vencimiento, postergación de IVA y a quién se avisa.</p>}
                </Seccion>

                {/* Notas */}
                <Seccion titulo="Notas internas">
                    <textarea value={notas} onChange={(e) => setNotas(e.target.value)} rows={2}
                        placeholder="Lo que el próximo que abra esta declaración debería saber"
                        className={`${inputCls} resize-none`} />
                    {notas !== (d.notas || '') && (
                        <div className="flex justify-end mt-2"><Boton primario onClick={() => guardarNotasYResp({ notas })}>Guardar nota</Boton></div>
                    )}
                </Seccion>

                <Seccion titulo="Historial">
                    <Historial eventos={d.eventos} etiquetaEstado={(e) => ESTADO_F29[e]?.label || e} />
                </Seccion>
            </div>

            {modal?.tipo === 'estado' && (
                <ModalEstado titulo={`${modal.textoBoton} · ${ESTADO_F29[modal.estado].label}`} subtitulo={d.empresa?.razonSocial}
                    pideMotivo={modal.pideMotivo} pidePago={modal.pidePago} textoBoton={modal.textoBoton}
                    onConfirmar={(x) => cambiarEstado(modal.estado, x)} onCerrar={() => setModal(null)} />
            )}
            {modal?.tipo === 'aviso' && (
                <ModalAviso titulo={modal.aviso === 'disponible' ? 'Avisar «F29 disponible para pago»' : 'Avisar «F29 declarado»'}
                    cantidad={1} sinCorreo={(modal.vista?.correos || []).length ? 0 : 1} vista={modal.vista}
                    onEnviar={enviarAviso} onCerrar={() => setModal(null)} />
            )}
        </PanelLateral>
    );
};

export default DetalleF29;
