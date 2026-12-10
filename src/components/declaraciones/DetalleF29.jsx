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
import { Loader2, RefreshCw, Copy, Check, AlertCircle, DownloadCloud, Send, CheckCheck, Play } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth.jsx';
import { toast } from '@/components/ui/use-toast';
import { calcularF29, lineasSii, ETIQUETA_CAMPO_F29 } from '@/lib/f29Calculo';
import { ESTADO_F29, nombrePeriodo, diasHasta, esRetrocesoF29, FALLA_EXTRACCION } from '@/lib/declaraciones';
import {
    detalleF29Api, recalcularF29Api, editarF29Api, estadoF29Api, guardarFichaApi, vistaAvisoF29Api,
    avisarF29Api, extraerF29Api, leerOFallar, comenzarF29Api,
} from '@/services/declaracionesService';
import {
    clp, fechaCorta, PanelLateral, Seccion, Boton, ModalEstado, ModalAviso, Historial,
    FichaTributaria, Campo, inputCls, EtiquetaEstado, NavegacionMeses, Modal, mesLargo,
} from './comunes';
import { ModalClaveSii } from './ClavesSii';
import { TasaPpmEnComenzar } from './TasasPpm';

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


// «COMENZAR PROCESO» PREGUNTA ANTES · 16-11-2026
// Antes el botón comenzaba a ciegas: si no había documentos del SII no pasaba
// nada visible (un aviso de un segundo) y no quedaba claro de QUÉ MES era la
// declaración — el detalle se abre también en meses anteriores sin cerrar.
// Ahora dice el mes, hasta cuándo se declara, si falta cerrar uno anterior y
// de dónde van a salir las cifras, y deja elegir: extraer del SII y comenzar,
// o comenzar e ingresarlas a mano.
const ModalComenzar = ({ sid, d, esAdmin, problema, onComenzar, onIr, onClave, onCerrar, onTasa }) => {
    const [trabajando, setTrabajando] = useState(null); // 'extraer' | 'mano'
    const sinDocs = (d.alertas || []).some(a => a.codigo === 'sin_documentos');
    const faltan = diasHasta(d.vencimiento);
    const anteriores = (d.otrosPendientes || []).filter(x => x.periodo < d.periodo);
    const bloqueaExtraer = problema && problema.origen === 'ficha';
    const puedeExtraer = esAdmin && !bloqueaExtraer;
    // La tasa de PPM escrita y sin guardar se guarda antes de comenzar.
    const tasaPendiente = useRef(null);
    const ir = async (modo) => {
        setTrabajando(modo);
        try {
            try { await tasaPendiente.current?.(); } catch (e) {
                toast({ variant: 'destructive', title: 'No se comenzó: falta corregir la tasa de PPM', description: e.message });
                return;
            }
            await onComenzar(modo === 'extraer');
        } finally { setTrabajando(null); }
    };
    return (
        <Modal titulo={`Comenzar el F29 de ${mesLargo(d.periodo)}`} subtitulo={d.empresa?.razonSocial} onCerrar={onCerrar}
            pie={<>
                <Boton onClick={onCerrar}>Cancelar</Boton>
                <Boton primario={!sinDocs || !puedeExtraer} onClick={() => ir('mano')} cargando={trabajando === 'mano'} disabled={!!trabajando}>
                    {sinDocs ? 'Comenzar e ingresar a mano' : 'Comenzar con estas cifras'}
                </Boton>
                {puedeExtraer && (
                    <Boton primario={sinDocs} onClick={() => ir('extraer')} cargando={trabajando === 'extraer'} disabled={!!trabajando}>
                        {trabajando !== 'extraer' && <DownloadCloud size={14} />} {sinDocs ? 'Extraer del SII y comenzar' : 'Extraer de nuevo y comenzar'}
                    </Boton>
                )}
            </>}>
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5">
                <p className="text-[11px] text-slate-500 uppercase tracking-wide">Mes que se declara</p>
                <p className="text-[16px] font-semibold text-slate-900">{mesLargo(d.periodo)}</p>
                <p className="text-[12px] text-slate-600">
                    Las ventas y compras de {nombrePeriodo(d.periodo)}. Se declara y paga hasta el <strong>{fechaCorta(d.vencimiento)}</strong>
                    {faltan !== null && (faltan < 0
                        ? <span className="text-red-600"> · venció hace {-faltan} día{faltan === -1 ? '' : 's'}</span>
                        : faltan === 0 ? <span className="text-amber-700"> · vence hoy</span> : <span> · faltan {faltan} día{faltan === 1 ? '' : 's'}</span>)}
                </p>
            </div>
            {anteriores.length > 0 && (
                <div className="text-[12px] text-amber-900 bg-amber-50 border border-amber-200 rounded-md px-3 py-2">
                    Ojo: este cliente tiene {anteriores.length === 1 ? 'un mes anterior' : `${anteriores.length} meses anteriores`} sin cerrar.
                    Lo normal es partir por el más antiguo:{' '}
                    {anteriores.map((x, i) => (
                        <button key={x.id} type="button" onClick={() => onIr(x.id)} className="font-medium underline underline-offset-2">
                            {mesLargo(x.periodo)}{i < anteriores.length - 1 ? ', ' : ''}
                        </button>
                    ))}
                </div>
            )}
            <div className="text-[12px] text-slate-700 space-y-1">
                <p className="font-medium text-slate-800">De dónde salen las cifras</p>
                {sinDocs ? (
                    <p>No hay documentos del SII de {nombrePeriodo(d.periodo)} en el sistema. {puedeExtraer
                        ? 'Lo más rápido es extraerlos: el robot entra con la clave del cliente y al terminar las cifras se cargan solas.'
                        : 'Ingrésalas a mano o pide a un administrador que las extraiga del SII.'}</p>
                ) : (
                    <p>Ya hay documentos del SII de {nombrePeriodo(d.periodo)}{d.extraidoAt ? ` (extraídos el ${fechaCorta(d.extraidoAt)})` : ''}: se cargan al comenzar y quedan para revisar.</p>
                )}
                <p className="text-slate-500">El impuesto único sale de Remuneraciones y el remanente, del mes anterior.</p>
            </div>
            {/* La tasa del PPM (17-11-2026): sin ella el PPM sale $0. */}
            <TasaPpmEnComenzar sid={sid} d={d} onGuardada={onTasa} pendienteRef={tasaPendiente} />
            {problema && (
                <div className="text-[12px] text-red-800 bg-red-50 border border-red-200 rounded-md px-3 py-2 flex items-start gap-2">
                    <AlertCircle size={14} className="shrink-0 mt-0.5" />
                    <span className="flex-1">{FALLA_EXTRACCION[problema.tipo]?.t}: {problema.motivo}</span>
                    {esAdmin && (FALLA_EXTRACCION[problema.tipo]?.boton || problema.faltaRut) && (
                        <button type="button" onClick={onClave}
                            className="shrink-0 text-[11px] font-medium text-red-900 bg-white border border-red-300 rounded-md px-2 py-0.5 hover:bg-red-100">
                            {FALLA_EXTRACCION[problema.tipo]?.boton || 'Completar RUT'}
                        </button>
                    )}
                </div>
            )}
        </Modal>
    );
};

const DetalleF29 = ({ id, equipo = [], esAdmin, onCerrar, onCambio, onIr, pedirComenzar = false, problema = null }) => {
    const { user } = useAuth();
    const sid = user?.sessionId;
    const [d, setD] = useState(null);
    const [borrador, setBorrador] = useState({});     // campo → texto que se está escribiendo
    const [motivo, setMotivo] = useState('');
    const [guardando, setGuardando] = useState(false);
    const [recalculando, setRecalculando] = useState(false);
    const [modal, setModal] = useState(null);
    const [copiado, setCopiado] = useState(null);
    const [pestana, setPestana] = useState('resumen');
    const [notas, setNotas] = useState('');
    // La pregunta de «Comenzar proceso» y la ventana de la clave del SII.
    const [preguntaComenzar, setPreguntaComenzar] = useState(pedirComenzar);
    const [claveAbierta, setClaveAbierta] = useState(false);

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

    const [comenzando, setComenzando] = useState(false);
    // `conExtraccion`: después de comenzar, lanza el robot del SII para este mes.
    const comenzar = async (conExtraccion = false) => {
        setComenzando(true);
        try {
            const r = await leerOFallar(comenzarF29Api(sid, id));
            actualizar(r.declaracion);
            setPreguntaComenzar(false);
            if (conExtraccion) { await extraer(); return; }
            toast({ title: `F29 de ${nombrePeriodo(r.declaracion.periodo)} comenzado`, description: r.conDocumentos
                ? 'Se cargaron las cifras que el sistema ya tenía. Revísalas.'
                : 'Sin documentos del SII: ingresa las cifras abajo, en «Cifras del mes».' });
        } catch (e) {
            toast({ variant: 'destructive', title: 'No se pudo comenzar', description: e.message });
        } finally { setComenzando(false); }
    };

    const extraer = async () => {
        try {
            // Desde el detalle es a propósito: se vuelve a entrar al SII aunque
            // el mes ya esté descargado (17-11-2026).
            await leerOFallar(extraerF29Api(sid, [id], true));
            toast({ title: `Extrayendo del SII · ${nombrePeriodo(d?.periodo)}`, description: 'Con las claves de este cliente. Verás el avance en la lista; al terminar se recalcula solo.' });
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
    const cerrada = ['declarado', 'no_declarar'].includes(d.estado);

    // LOS BOTONES según el estado: uno principal y los demás como enlaces.
    const pasos = {
        pendiente: [
            { t: 'Comenzar proceso', i: Play, on: () => setPreguntaComenzar(true), cargando: comenzando, primario: true },
            esAdmin && { t: 'Extraer del SII', i: DownloadCloud, on: extraer },
            { t: 'Recalcular', i: RefreshCw, on: recalcular, cargando: recalculando },
            { t: 'No declarar este mes', on: () => pedirEstado('no_declarar', 'Excluir') },
        ],
        datos_listos: [
            { t: 'Marcar guardado en el SII', i: CheckCheck, on: () => pedirEstado('guardado', 'Marcar guardado'), primario: true },
            { t: 'Recalcular', on: recalcular, cargando: recalculando },
            esAdmin && { t: 'Extraer del SII', on: extraer },
        ],
        guardado: total > 0 ? [
            { t: 'Avisar al cliente', i: Send, on: () => abrirAviso('disponible'), primario: true },
            { t: 'Ya pagó: marcar declarado', on: () => pedirEstado('declarado', 'Marcar declarado') },
            { t: 'Volver a datos listos', on: () => pedirEstado('datos_listos', 'Volver') },
        ] : [
            { t: 'Avisar «declarado» y cerrar', i: Send, on: () => abrirAviso('declarado'), primario: true },
            { t: 'Cerrar sin avisar', on: () => pedirEstado('declarado', 'Marcar declarado') },
            { t: 'Volver a datos listos', on: () => pedirEstado('datos_listos', 'Volver') },
        ],
        notificado: [
            { t: 'Marcar declarado', i: CheckCheck, on: () => pedirEstado('declarado', 'Marcar declarado'), primario: true },
            { t: 'Reenviar aviso', on: () => abrirAviso('disponible') },
            { t: 'Volver a guardado', on: () => pedirEstado('guardado', 'Volver') },
        ],
        vencido: [
            { t: 'Marcar declarado', i: CheckCheck, on: () => pedirEstado('declarado', 'Marcar declarado'), primario: true },
            { t: 'Reenviar aviso', on: () => abrirAviso('disponible') },
        ],
        declarado: [
            { t: 'Enviar aviso «declarado»', on: () => abrirAviso('declarado') },
            { t: 'Volver a notificado', on: () => pedirEstado('notificado', 'Volver') },
        ],
        no_declarar: [
            { t: 'Volver a pendiente', on: () => pedirEstado('pendiente', 'Reactivar'), primario: true },
        ],
    }[d.estado].filter(Boolean);
    const principal = pasos.find(p => p.primario);
    const otros = pasos.filter(p => p !== principal);

    // QUÉ TOCA AHORA, en una frase.
    const queToca = {
        pendiente: 'Junta las cifras del mes: extráelas del SII o ingrésalas a mano.',
        datos_listos: 'Revisa las cifras y guarda la declaración en el SII.',
        guardado: total > 0 ? `Avísale al cliente que debe pagar ${clp(total)} antes del ${fechaCorta(d.vencimiento)}.` : 'No tiene impuesto: avísale que quedó declarada y se cierra.',
        notificado: 'El cliente ya fue avisado. Cuando pague, márcala como declarada con la fecha de pago.',
        vencido: 'Venció sin pago registrado. Si ya pagó, márcala como declarada; si no, reenvía el aviso.',
        declarado: 'Listo: este mes quedó cerrado.',
        no_declarar: 'Este mes no se declara para este cliente.',
    }[d.estado];

    // SIN CIFRAS · un «$0» sin documentos parecía un mes sin movimiento (04-12-2026).
    const sinCifras = d.estado === 'pendiente' && !d.extraidoAt && !cambiados.length
        && !d.origen?.ventasNetas && !d.origen?.comprasNetas && !Number(calc.total_pagar);

    // LA LÍNEA DE AVANCE: cuatro etapas que se entienden sin conocer los estados.
    const ETAPAS = [
        { t: 'Cifras', estados: ['pendiente', 'datos_listos'] },
        { t: 'Guardado en el SII', estados: ['guardado'] },
        { t: 'Aviso al cliente', estados: ['notificado', 'vencido'] },
        { t: 'Pagado', estados: ['declarado'] },
    ];
    const actual = d.estado === 'declarado' ? ETAPAS.length : ETAPAS.findIndex(e => e.estados.includes(d.estado));

    const PESTANAS = [
        { id: 'resumen', t: 'Resumen' },
        { id: 'sii', t: 'Para el SII' },
        { id: 'ficha', t: 'Ficha del cliente' },
        { id: 'historial', t: 'Historial', n: (d.eventos || []).length },
    ];

    return (
        <PanelLateral abierto onCerrar={onCerrar}
            titulo={d.empresa?.razonSocial || 'F29'}
            subtitulo={<>
                <span className="tabular-nums">{d.empresa?.rut}</span>
                <span className="text-slate-300">·</span>
                <span>F29 de {nombrePeriodo(d.periodo)}</span>
                <span className="text-slate-300">·</span>
                <EtiquetaEstado info={ESTADO_F29[d.estado]} />
            </>}>
            <div className="p-5 space-y-4">
                {onIr && <NavegacionMeses vecinos={d.vecinos} pendientes={d.otrosPendientes} estados={ESTADO_F29} onIr={onIr} />}
                {/* Avance y próximo paso */}
                <section className="bg-white border border-[#efe8dd] rounded-xl p-4 shadow-sm">
                    {d.estado !== 'no_declarar' && (
                        <ol className="flex items-center mb-4">
                            {ETAPAS.map((e, i) => {
                                const hecha = i < actual;
                                const enCurso = i === actual;
                                return (
                                    <li key={e.t} className={`flex items-center ${i < ETAPAS.length - 1 ? 'flex-1' : ''}`}>
                                        <span className="flex items-center gap-2">
                                            <span className={`h-6 w-6 rounded-full flex items-center justify-center text-[11px] font-semibold shrink-0 ${
                                                hecha ? 'bg-emerald-500 text-white' : enCurso ? (d.estado === 'vencido' ? 'bg-red-500 text-white' : 'bg-slate-900 text-white') : 'bg-slate-100 text-slate-400'}`}>
                                                {hecha ? <Check size={13} /> : i + 1}
                                            </span>
                                            <span className={`text-[12px] whitespace-nowrap ${enCurso ? 'font-semibold text-slate-900' : hecha ? 'text-slate-600' : 'text-slate-400'}`}>{e.t}</span>
                                        </span>
                                        {i < ETAPAS.length - 1 && <span className={`flex-1 h-px mx-3 ${hecha ? 'bg-emerald-300' : 'bg-slate-200'}`} />}
                                    </li>
                                );
                            })}
                        </ol>
                    )}
                    <div className="flex items-start gap-4 flex-wrap">
                        <div className="flex-1 min-w-[220px]">
                            <p className="text-[11px] font-medium text-slate-400 uppercase tracking-wide">
                                Próximo paso · <span className="text-slate-700">F29 de {mesLargo(d.periodo)}</span>
                            </p>
                            <p className="text-[14px] text-slate-800 mt-0.5">{queToca}</p>
                            {!cerrada && (
                                <p className={`text-[12px] mt-1 ${faltan !== null && faltan < 0 ? 'text-red-600' : 'text-slate-500'}`}>
                                    Vence el {fechaCorta(d.vencimiento)}
                                    {faltan !== null && (faltan < 0 ? ` · venció hace ${-faltan} día${faltan === -1 ? '' : 's'}` : faltan === 0 ? ' · hoy' : ` · en ${faltan} día${faltan === 1 ? '' : 's'}`)}
                                </p>
                            )}
                        </div>
                        {principal && (
                            <Boton primario onClick={principal.on} cargando={principal.cargando} className="h-9 px-4 text-[13px]">
                                {principal.i && !principal.cargando && <principal.i size={15} />} {principal.t}
                            </Boton>
                        )}
                    </div>
                    <div className="flex items-center gap-x-4 gap-y-1 flex-wrap mt-3 pt-3 border-t border-[#f5f0e8]">
                        {otros.map(p => (
                            <button key={p.t} onClick={p.on} disabled={p.cargando}
                                className="text-[12px] text-slate-500 hover:text-slate-900 underline decoration-dotted underline-offset-2 disabled:opacity-50">
                                {p.cargando ? 'Trabajando…' : p.t}
                            </button>
                        ))}
                        <div className="ml-auto flex items-center gap-2">
                            <span className="text-[12px] text-slate-400">Responsable</span>
                            <select value={d.responsableId || ''} onChange={(e) => guardarNotasYResp({ responsableId: e.target.value || null })}
                                className="h-8 bg-white border border-[#efe8dd] rounded-lg text-[12px] text-slate-700 px-2 focus:outline-none">
                                <option value="">Sin asignar</option>
                                {equipo.map(u => <option key={u.id} value={u.id}>{u.nombre}</option>)}
                            </select>
                        </div>
                    </div>
                </section>

                {problema && (
                    <div className={`flex items-start gap-2 text-[13px] rounded-lg px-3 py-2 border ${
                        problema.tipo === 'clave' ? 'text-red-800 bg-red-50 border-red-200' : 'text-amber-900 bg-amber-50 border-amber-200'}`}>
                        <AlertCircle size={15} className="shrink-0 mt-0.5" />
                        <span className="flex-1">
                            <span className="font-medium">{FALLA_EXTRACCION[problema.tipo]?.t}.</span> {problema.motivo}
                        </span>
                        {esAdmin && (FALLA_EXTRACCION[problema.tipo]?.boton || problema.faltaRut) && (
                            <button type="button" onClick={() => setClaveAbierta(true)}
                                className="shrink-0 text-[12px] font-medium bg-white border border-current/30 rounded-md px-2.5 py-0.5 hover:bg-white/70">
                                {FALLA_EXTRACCION[problema.tipo]?.boton || 'Completar RUT'}
                            </button>
                        )}
                    </div>
                )}

                {alertas.length > 0 && (
                    <ul className="space-y-1.5">
                        {alertas.map((a, i) => (
                            <li key={i} className={`flex items-start gap-2 text-[13px] rounded-lg px-3 py-2 border ${
                                a.nivel === 'error' ? 'text-red-800 bg-red-50 border-red-200' : 'text-amber-900 bg-amber-50 border-amber-200'}`}>
                                <AlertCircle size={15} className="shrink-0 mt-0.5" /> {a.texto}
                            </li>
                        ))}
                    </ul>
                )}

                {/* LA CONTABILIDAD DEL MES (17-11-2026): el F29 y la contabilidad
                    leen los mismos documentos; esto dice cuántos ya tienen asiento. */}
                {d.contabilidad && (d.contabilidad.ventas.documentos + d.contabilidad.compras.documentos) > 0 && (() => {
                    const { ventas: v, compras: c } = d.contabilidad;
                    const alDia = v.contabilizados >= v.documentos && c.contabilizados >= c.documentos;
                    const parte = (x, t) => x.documentos
                        ? <span className="tabular-nums"><strong className={x.contabilizados >= x.documentos ? 'text-emerald-700' : 'text-slate-900'}>{x.contabilizados}</strong> de {x.documentos} {t}</span>
                        : null;
                    return (
                        <div className={`flex items-center gap-2 text-[12px] rounded-lg px-3 py-1.5 border ${alDia
                            ? 'text-emerald-800 bg-emerald-50 border-emerald-200' : 'text-slate-600 bg-slate-50 border-slate-200'}`}>
                            <span className={`h-2 w-2 rounded-full shrink-0 ${alDia ? 'bg-emerald-500' : 'bg-amber-500'}`} />
                            <span className="flex-1">
                                {alDia ? 'Contabilidad del mes al día: todos los documentos tienen su asiento.' : <>
                                    Contabilidad del mes: {parte(c, 'compras')}{c.documentos && v.documentos ? ' y ' : ''}{parte(v, 'ventas')} contabilizadas.
                                    {' '}Se contabilizan en Contabilidad → Movimientos, con la cuenta de cada proveedor.
                                </>}
                            </span>
                        </div>
                    );
                })()}

                {/* Pestañas */}
                <div className="flex gap-1 border-b border-[#efe8dd]">
                    {PESTANAS.map(p => (
                        <button key={p.id} onClick={() => setPestana(p.id)}
                            className={`px-3 py-2 text-[13px] -mb-px border-b-2 transition-colors ${
                                pestana === p.id ? 'border-slate-900 text-slate-900 font-medium' : 'border-transparent text-slate-500 hover:text-slate-800'}`}>
                            {p.t}{p.n ? <span className="ml-1.5 text-[11px] text-slate-400">{p.n}</span> : null}
                        </button>
                    ))}
                </div>

                {pestana === 'resumen' && (
                    <div className="space-y-4">
                        {/* Cuánto paga y por qué */}
                        {sinCifras ? (
                            <section className="bg-white border border-[#efe8dd] rounded-xl shadow-sm px-4 py-4">
                                <p className="text-[14px] font-semibold text-slate-900">Todavía no hay cifras de {nombrePeriodo(d.periodo)}</p>
                                <p className="text-[13px] text-slate-600 mt-0.5">
                                    {(d.contabilidad?.ventas?.documentos || 0) + (d.contabilidad?.compras?.documentos || 0) > 0
                                        ? 'Sus documentos ya están descargados: presiona «Comenzar proceso» para cargarlos aquí.'
                                        : 'No se han descargado sus documentos del SII. No significa que el cliente no tenga movimiento.'}
                                </p>
                            </section>
                        ) : (
                        <section className="bg-white border border-[#efe8dd] rounded-xl shadow-sm">
                            <div className="px-4 py-3 space-y-2">
                                {[
                                    ['IVA a pagar', calc.iva_pagar, calc.remanente_siguiente > 0 ? `Queda un remanente de ${clp(calc.remanente_siguiente)} para el próximo mes.` : null],
                                    [`PPM · ${String(entrada.tasa_ppm).replace('.', ',')} % de las ventas (cód. 115)`, calc.ppm,
                                        d.origen?.tasaPpm?.fuente === 'sin_dato' && borrador.tasa_ppm === undefined
                                            ? 'Falta la tasa de PPM de este cliente: escríbela en «Tasa PPM» o en «Ficha del cliente».' : null],
                                    ['Retención de honorarios', calc.retencion_honorarios, null],
                                    ['Impuesto único de los trabajadores', entrada.impuesto_unico, null],
                                ].map(([t, v, nota]) => (
                                    <div key={t}>
                                        <div className="flex items-center justify-between text-[13px]">
                                            <span className="text-slate-600">{t}</span>
                                            <span className={`tabular-nums ${Number(v) ? 'text-slate-900' : 'text-slate-300'}`}>{clp(v)}</span>
                                        </div>
                                        {nota && <p className="text-[11px] text-sky-700">{nota}</p>}
                                    </div>
                                ))}
                            </div>
                            <div className="flex items-center justify-between px-4 py-3 border-t border-[#efe8dd] bg-slate-50/60 rounded-b-xl">
                                <span className="text-[14px] font-semibold text-slate-900">Total a pagar</span>
                                <span className="text-xl font-semibold tabular-nums text-slate-900">{clp(calc.total_pagar)}</span>
                            </div>
                        </section>
                        )}

                        {/* Cifras */}
                        <Seccion titulo="Cifras del mes"
                            extra={!editable
                                ? <span className="text-[11px] text-slate-400">Ya se avisó al cliente: para corregir, vuelve a «Datos listos».</span>
                                : <span className="text-[11px] text-slate-400">La etiqueta dice de dónde salió cada cifra</span>}>
                            <div className="grid md:grid-cols-2 gap-x-8 gap-y-5">
                                {GRUPOS.map(g => (
                                    <div key={g.titulo}>
                                        <p className="text-[12px] font-semibold text-slate-700 mb-2">{g.titulo}</p>
                                        <div className="space-y-1.5">
                                            {g.campos.map(k => {
                                                const o = d.origen?.[camel(k)];
                                                const fuente = FUENTE[o?.fuente] || FUENTE.sin_dato;
                                                const valor = borrador[k] !== undefined ? borrador[k] : mostrar(k, d[camel(k)]);
                                                const cambiado = cambiados.includes(k);
                                                return (
                                                    <div key={k} className="flex items-center gap-2">
                                                        <label className="text-[13px] text-slate-600 flex-1 min-w-0 truncate" title={ETIQUETA_CAMPO_F29[k]}>{ETIQUETA_CAMPO_F29[k]}</label>
                                                        <span className={`text-[10px] px-1.5 py-0.5 rounded-md border shrink-0 ${fuente.c}`}
                                                            title={o ? `${fuente.t}${o.usuario ? ` · ${o.usuario}` : ''}${o.fecha ? ` · ${new Date(o.fecha).toLocaleString('es-CL')}` : ''}${o.motivo ? `\n«${o.motivo}»` : ''}` : 'Sin dato'}>
                                                            {fuente.t}
                                                        </span>
                                                        <input value={valor} disabled={!editable} inputMode="decimal"
                                                            onChange={(e) => setBorrador(b => ({ ...b, [k]: e.target.value }))}
                                                            className={`w-28 h-8 text-right tabular-nums border rounded-lg px-2 text-[13px] focus:outline-none focus:border-slate-400 ${
                                                                cambiado ? 'border-amber-400 bg-amber-50/50' : 'border-slate-200 bg-white'} disabled:bg-slate-50 disabled:text-slate-500`} />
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

                        <Seccion titulo="Notas internas">
                            <textarea value={notas} onChange={(e) => setNotas(e.target.value)} rows={2}
                                placeholder="Lo que el próximo que abra esta declaración debería saber"
                                className={`${inputCls} resize-none`} />
                            {notas !== (d.notas || '') && (
                                <div className="flex justify-end mt-2"><Boton primario onClick={() => guardarNotasYResp({ notas })}>Guardar nota</Boton></div>
                            )}
                        </Seccion>

                        {(d.historial || []).length > 0 && (
                            <Seccion titulo="Meses anteriores">
                                <table className="w-full text-[12px]">
                                    <thead>
                                        <tr className="text-[11px] text-slate-400 text-right">
                                            <th className="text-left font-normal pb-1.5">Mes</th>
                                            <th className="text-left font-normal pb-1.5">Estado</th>
                                            <th className="font-normal pb-1.5">Ventas netas</th>
                                            <th className="font-normal pb-1.5">Compras netas</th>
                                            <th className="font-normal pb-1.5">Total</th>
                                            <th className="font-normal pb-1.5">Remanente</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {d.historial.slice(0, 6).map(h => (
                                            <tr key={h.periodo} className="text-right tabular-nums text-slate-600 border-t border-[#f5f0e8]">
                                                <td className="text-left py-1.5">{nombrePeriodo(h.periodo)}</td>
                                                <td className="text-left"><EtiquetaEstado info={ESTADO_F29[h.estado]} /></td>
                                                {h.estado === 'pendiente' && !Number(h.ventasNetas) && !Number(h.comprasNetas)
                                                    ? <td colSpan={4} className="text-slate-400">Sin cifras</td>
                                                    : <><td>{clp(h.ventasNetas)}</td><td>{clp(h.comprasNetas)}</td>
                                                        <td className="text-slate-900">{clp(h.totalPagar)}</td><td>{clp(h.remanenteSiguiente)}</td></>}
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </Seccion>
                        )}
                    </div>
                )}

                {pestana === 'sii' && (
                    <Seccion titulo="Para copiar al SII" extra={<span className="text-[11px] text-slate-400">Clic en una línea para copiar el monto</span>}>
                        <div className="divide-y divide-[#f5f0e8]">
                            {lineasSii(completa).map(l => (
                                <button key={l.codigo} onClick={() => copiar(l.codigo, l.esTasa ? String(l.valor).replace('.', ',') : l.valor)}
                                    className={`w-full flex items-center gap-3 py-2 text-left hover:bg-slate-50 rounded-lg px-2 ${l.total ? 'font-semibold' : ''}`}>
                                    <span className="w-12 text-[11px] text-slate-400 tabular-nums">[{l.codigo}]</span>
                                    <span className="flex-1 text-[13px] text-slate-700">{l.glosa}</span>
                                    <span className="text-[13px] tabular-nums text-slate-900">{l.esTasa ? `${String(l.valor).replace('.', ',')} %` : clp(l.valor)}</span>
                                    {copiado === l.codigo ? <Check size={14} className="text-emerald-600" /> : <Copy size={14} className="text-slate-300" />}
                                </button>
                            ))}
                        </div>
                    </Seccion>
                )}

                {pestana === 'ficha' && (
                    <Seccion titulo="Ficha tributaria del cliente"
                        extra={<span className="text-[11px] text-slate-400">Avisos a {(d.correos || []).length ? d.correos.join(', ') : 'nadie (sin correo)'}</span>}>
                        <FichaTributaria ficha={d.ficha} onGuardar={guardarFicha} modulo="iva" />
                    </Seccion>
                )}

                {pestana === 'historial' && (
                    <Seccion titulo="Historial">
                        <Historial eventos={d.eventos} etiquetaEstado={(e) => ESTADO_F29[e]?.label || e} />
                    </Seccion>
                )}
            </div>

            {modal?.tipo === 'estado' && (
                <ModalEstado titulo={`${modal.textoBoton} · ${ESTADO_F29[modal.estado].label}`} subtitulo={d.empresa?.razonSocial}
                    pideMotivo={modal.pideMotivo} pidePago={modal.pidePago} textoBoton={modal.textoBoton} minFecha={`${d.periodo}-01`}
                    onConfirmar={(x) => cambiarEstado(modal.estado, x)} onCerrar={() => setModal(null)} />
            )}
            {modal?.tipo === 'aviso' && (
                <ModalAviso titulo={modal.aviso === 'disponible' ? 'Avisar «F29 disponible para pago»' : 'Avisar «F29 declarado»'}
                    cantidad={1} sinCorreo={(modal.vista?.correos || []).length ? 0 : 1} vista={modal.vista}
                    onEnviar={enviarAviso} onCerrar={() => setModal(null)} />
            )}
            {preguntaComenzar && d.estado === 'pendiente' && !claveAbierta && (
                <ModalComenzar sid={sid} d={d} esAdmin={esAdmin} problema={problema}
                    onComenzar={comenzar} onClave={() => setClaveAbierta(true)}
                    onTasa={async () => { await cargar(); onCambio?.(); }}
                    onIr={(otro) => { setPreguntaComenzar(false); onIr?.(otro); }}
                    onCerrar={() => setPreguntaComenzar(false)} />
            )}
            {claveAbierta && problema && (
                <ModalClaveSii sid={sid} problema={problema} onCerrar={() => setClaveAbierta(false)}
                    onGuardado={async ({ reextraer }) => {
                        setClaveAbierta(false);
                        setPreguntaComenzar(false);
                        if (reextraer) await extraer(); else onCambio?.();
                    }} />
            )}
        </PanelLateral>
    );
};

export default DetalleF29;
