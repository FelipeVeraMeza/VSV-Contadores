// =====================================================================
// DETALLE DE UN F29 · panel lateral · 20-10-2026
// ---------------------------------------------------------------------
// Arriba, el próximo paso: un solo botón principal según el estado, para
// no tener que pensar qué toca. Después las cifras, cada una con de dónde
// salió (SII, Remuneraciones, ficha, a mano); el total se recalcula
// mientras se escribe con la misma función que usa el servidor
// (src/lib/f29Calculo.js), así lo que se ve es lo que se guarda.
// =====================================================================
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, RefreshCw, Check, AlertCircle, DownloadCloud, Send, CheckCheck, Play, ChevronRight } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth.jsx';
import { toast } from '@/components/ui/use-toast';
import { calcularF29, ETIQUETA_CAMPO_F29, extrasDeOrigen } from '@/lib/f29Calculo';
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
import { PropuestaSii } from './PropuestaSii';
import { TOLERANCIA_RCV, toleranciaBasePpm } from '@/lib/propuestaF29';

// De dónde salió cada cifra: texto chico y gris; solo «a mano» y «sin dato»
// llaman la atención (15-12-2026: antes era una etiqueta de color en cada fila).
const FUENTE = {
    sii: { t: 'SII', c: 'text-slate-500' },
    remuneraciones: { t: 'Remuneraciones', c: 'text-slate-500' },
    manual: { t: 'A mano', c: 'text-amber-700' },
    ficha: { t: 'Ficha', c: 'text-slate-500' },
    sistema: { t: 'Mes anterior', c: 'text-slate-500' },
    parametro: { t: 'Parámetro', c: 'text-slate-500' },
    sin_dato: { t: 'Sin dato', c: 'text-slate-400' },
};

// Cada aviso lleva a la cifra que lo resuelve.
const ACCION_AVISO = {
    ppm_falta: { t: 'Escribir la tasa', campo: 'tasa_ppm' },
    ppm: { t: 'Ver la tasa', campo: 'tasa_ppm' },
    utm: { t: 'Escribir la UTM', campo: 'utm_anterior',
        ayuda: 'Se cargan en Remuneraciones → Configuración → Parámetros previsionales. «Iniciar» (en «Para el SII») trae el remanente ya reajustado.' },
    remanente: { t: 'Ver el remanente', campo: 'remanente_anterior' },
    retencion: { t: 'Ver la tasa', campo: 'tasa_retencion' },
};
// Las cifras que viven en «De dónde salen las cifras» y no en el cálculo.
const CAMPOS_ORIGEN = new Set(['ventas_netas', 'ventas_exentas', 'dte_emitidos', 'compras_netas', 'compras_exentas',
    'dte_recibidos', 'remanente_anterior', 'utm_anterior', 'utm_actual', 'honorarios_brutos', 'tasa_retencion']);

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
                <p className="text-xs text-slate-500">Mes que se declara</p>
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
                            className="shrink-0 text-xs font-medium text-red-900 bg-white border border-red-300 rounded-md px-2 py-0.5 hover:bg-red-100">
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
    // La clave rechazada al leer la propuesta del SII (14-12-2026).
    const [clavePropuesta, setClavePropuesta] = useState(null);
    // «De dónde salen las cifras» (ventas, compras, UTM, honorarios): cerrado
    // hasta que se pida o un aviso lleve a una de esas cifras.
    const [verOrigen, setVerOrigen] = useState(false);
    const cuerpoRef = useRef(null);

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
        // Lo que viene del SII se calcula como el servidor (retención boleta a
        // boleta, remanente 504 ya reajustado), salvo que se esté corrigiendo a mano.
        const extras = extrasDeOrigen(d.origen);
        if (borrador.honorarios_brutos !== undefined || borrador.tasa_retencion !== undefined) delete extras.retencion_boletas;
        if (borrador.remanente_anterior !== undefined) delete extras.remanente_ya_reajustado;
        return { ...base, ...extras };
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
    const alertas = [
        ...(['declarado', 'no_declarar'].includes(d.estado) || !d.propuestaSii?.sinInformacion ? [] : [{ codigo: 'sin_info_sii', nivel: 'aviso',
            texto: Number(calc.total_pagar) > 0 || Number(d.ventasNetas) > 0 || Number(d.comprasNetas) > 0
                ? 'Hacer a mano: el SII no tiene información de este mes, pero el cálculo sí tiene cifras. No la declares sin movimiento: revisa y usa «Formulario en Pantalla» en el SII.'
                : 'Hacer a mano: sin movimientos en el SII. Entra al SII, aprieta «Declarar sin movimiento» y después márcala declarada aquí (el robot la presenta solo con todo el F29 en $0).' }]),
        ...(['declarado', 'no_declarar'].includes(d.estado) || !d.propuestaSii?.yaDeclarado ? [] : [{ codigo: 'ya_declarado_sii', nivel: 'aviso',
            texto: /ya no ofrece/i.test(d.propuestaSii?.mensaje || '')
                ? `${d.propuestaSii.mensaje} El robot no lo rehace.`
                : 'El SII ya tiene una declaración vigente de este mes («Declarar y Pagar F29» no deja hacer la propuesta). El robot no la rehace: rectificar es presentar otra declaración y lo hace una persona.' }]),
        ...(d.alertas || []),
    ];
    const cerrada = ['declarado', 'no_declarar'].includes(d.estado);
    // «Declarar y Pagar F29» dijo «Existe una declaración vigente» (CIVIL PRO,
    // 15-12-2026): el SII ya no arma la propuesta. Rectificar es presentar otra
    // declaración y eso lo hace una persona; aquí solo se marca declarado.
    const yaDeclaradoSii = !cerrada && Boolean(d.propuestaSii?.yaDeclarado);
    // «No presentas información para este periodo» (AGUA YA, 15-12-2026): sin
    // propuesta. Una persona la declara sin movimiento en el SII y aquí se cierra.
    const sinInfoSii = !cerrada && Boolean(d.propuestaSii?.sinInformacion);
    const marcarDeclarado = { t: 'Marcar declarado', i: CheckCheck, on: () => pedirEstado('declarado', 'Marcar declarado'), primario: true };

    // LOS BOTONES según el estado: uno principal y los demás chicos al lado.
    const pasosDelEstado = {
        pendiente: [
            { t: 'Comenzar proceso', i: Play, on: () => setPreguntaComenzar(true), cargando: comenzando, primario: true },
            esAdmin && { t: 'Extraer del SII', i: DownloadCloud, on: extraer },
            { t: 'Recalcular', i: RefreshCw, on: recalcular, cargando: recalculando },
            { t: 'No declarar este mes', on: () => pedirEstado('no_declarar', 'Excluir') },
        ],
        datos_listos: [
            { t: 'Marcar guardado en el SII', i: CheckCheck, on: () => pedirEstado('guardado', 'Marcar guardado'), primario: true },
            { t: 'Recalcular', i: RefreshCw, on: recalcular, cargando: recalculando },
            esAdmin && { t: 'Extraer del SII', i: DownloadCloud, on: extraer },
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
    const pasos = yaDeclaradoSii || sinInfoSii
        ? [marcarDeclarado, ...pasosDelEstado.filter(p => !/marcar declarado|ya pagó|cerrar sin avisar/i.test(p.t)).map(p => ({ ...p, primario: false }))]
        : pasosDelEstado;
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
    // El robot ya dejó el borrador guardado en el SII (B&F, 15-12-2026): falta marcarlo aquí.
    const robotGuardo = ['pendiente', 'datos_listos'].includes(d.estado) && d.propuestaSii?.guardadoSii?.guardado === true;
    const queTocaAhora = yaDeclaradoSii ? 'El SII ya tiene este mes declarado: revisa que sea lo del cálculo y márcalo declarado.'
        : sinInfoSii ? 'Sin movimientos en el SII: declárala a mano con «Declarar sin movimiento» y después márcala declarada.'
        : robotGuardo ? 'El robot ya guardó el borrador en el SII (sin enviar): márcalo guardado.' : queToca;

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

    // Llevar a una cifra desde un aviso: abre lo que haga falta y la enfoca.
    const irACampo = (k) => {
        setPestana('resumen');
        if (CAMPOS_ORIGEN.has(k)) setVerOrigen(true);
        setTimeout(() => {
            const el = cuerpoRef.current?.querySelector(`[data-campo="${k}"]`);
            if (!el) return;
            el.scrollIntoView({ block: 'center', behavior: 'smooth' });
            el.focus({ preventScroll: true });
            el.select?.();
        }, 80);
    };
    const avisoCampos = new Set(alertas.map(a => ACCION_AVISO[a.codigo]?.campo).filter(Boolean));
    // Sin UTM puede faltar cualquiera de las dos: se marcan las que están vacías.
    if (alertas.some(a => a.codigo === 'utm')) {
        avisoCampos.delete('utm_anterior');
        for (const k of ['utm_anterior', 'utm_actual']) if (!Number(d[camel(k)])) avisoCampos.add(k);
    }
    const ordenAvisos = [...alertas].sort((a, b) => (a.nivel === 'error' ? 0 : 1) - (b.nivel === 'error' ? 0 : 1));
    const errores = alertas.filter(a => a.nivel === 'error').length;
    const accionDe = (a) => {
        if (a.codigo === 'ya_declarado_sii' || a.codigo === 'sin_info_sii') return { t: 'Marcar declarado', on: marcarDeclarado.on };
        const acc = ACCION_AVISO[a.codigo];
        if (acc && editable) {
            const campo = a.codigo === 'utm' && Number(d.utmAnterior) && !Number(d.utmActual) ? 'utm_actual' : acc.campo;
            return { ...acc, on: () => irACampo(campo) };
        }
        if (['mes_incompleto', 'periodo'].includes(a.codigo) && esAdmin) return { t: 'Extraer del SII', on: extraer };
        return acc?.ayuda ? { ayuda: acc.ayuda } : null;
    };

    // Comparación con la propuesta del SII, si se leyó.
    const propuestaVale = d.propuestaSii && !d.propuestaSii.yaDeclarado && !d.propuestaSii.guardada && !d.propuestaSii.sinInformacion;
    const siiCodigos = propuestaVale ? (d.propuestaSii.codigos || {}) : null;
    const sinTasa = d.origen?.tasaPpm?.fuente === 'sin_dato' && borrador.tasa_ppm === undefined;

    // Una cifra que se puede corregir: se ve como texto y es un campo al pasar
    // o hacer clic (como en Jira). Ámbar si cambió; rojo si un aviso la pide.
    const valorDe = (k) => (borrador[k] !== undefined ? borrador[k]
        : k === 'tasa_ppm' && sinTasa ? '' : mostrar(k, d[camel(k)]));
    // En las filas, cifras sin «$» (como en el formulario); el «$» va solo en el total.
    const num = (v) => Math.round(Number(v) || 0).toLocaleString('es-CL');
    const cifra = ({ k, t, ancho = 'w-28', placeholder }) => {
        const o = d.origen?.[camel(k)];
        const pedida = avisoCampos.has(k) && !cambiados.includes(k);
        return (
            <input value={valorDe(k)} disabled={!editable} inputMode="decimal" aria-label={t} data-campo={k} placeholder={placeholder}
                title={editable ? `Clic para corregir${o ? ` · ${FUENTE[o.fuente]?.t || o.fuente}${o.usuario ? ` · ${o.usuario}` : ''}${o.motivo ? ` · «${o.motivo}»` : ''}` : ''}` : undefined}
                onChange={(e) => setBorrador(b => ({ ...b, [k]: e.target.value }))}
                className={`${ancho} h-7 text-right tabular-nums rounded-md px-2 text-[13px] border focus:outline-none focus:bg-white focus:border-slate-400 disabled:text-slate-600 ${
                    cambiados.includes(k) ? 'border-amber-400 bg-amber-50'
                        : pedida ? 'border-red-300 bg-red-50/60 placeholder:text-red-400'
                            : 'border-dashed border-transparent border-b-slate-300 bg-transparent hover:border-solid hover:border-slate-300 hover:bg-white'}`} />
        );
    };

    // EL CÁLCULO: solo lo que va al formulario, con su código y en su orden.
    // `k`: cifra que se corrige; sin `k`: calculada.
    const remOrigen = d.origen?.remanenteAnterior;
    const notaRemanente = !Number(entrada.remanente_anterior) ? null
        : remOrigen?.reajustado ? 'Del SII, ya reajustado.'
            : calc.remanente_reajustado !== Math.round(Number(entrada.remanente_anterior) || 0)
                ? `${clp(entrada.remanente_anterior)} reajustado por la UTM.`
                : 'Sin reajustar: falta la UTM.';
    const boletas = d.origen?.honorariosBrutos?.boletas;
    const filasCalculo = [
        { seccion: 'IVA' },
        { k: 'debito_fiscal', t: 'Débito fiscal (IVA de ventas)', cod: '538' },
        { k: 'credito_compras', t: 'Crédito fiscal (IVA de compras)', cod: '511', signo: '−' },
        { t: 'Remanente del mes anterior', valor: calc.remanente_reajustado, cod: '504', signo: '−', nota: notaRemanente },
        calc.remanente_siguiente > 0
            ? { t: 'Remanente para el mes siguiente', valor: calc.remanente_siguiente, cod: '77', signo: '=', res: true }
            : { t: 'IVA a pagar', valor: calc.iva_pagar, cod: '89', signo: '=', res: true },
        { seccion: 'PPM' },
        // El SII saca el neto de cada documento por separado: medio peso por
        // documento (mínimo $100) es redondeo.
        { t: 'Base imponible (ventas netas + exentas)', valor: calc.base_ppm, cod: '563', tol: toleranciaBasePpm(entrada.dte_emitidos) },
        { k: 'tasa_ppm', t: 'Tasa PPM (%)', cod: '115', tasa: true, signo: '×', placeholder: sinTasa ? 'Falta' : undefined },
        { t: 'PPM a pagar', valor: calc.ppm, cod: '62', signo: '=', res: true },
        { seccion: 'Retenciones' },
        { t: 'Retención de honorarios', valor: calc.retencion_honorarios, cod: '151',
            nota: boletas ? `${boletas} boleta${boletas === 1 ? '' : 's'} del SII · brutos ${clp(entrada.honorarios_brutos)}` : null },
        { k: 'impuesto_unico', t: 'Impuesto único de los trabajadores', cod: '48' },
        // Cambio de sujeto (15-12-2026): solo si hay anticipo.
        ...(calc.anticipo_imputar > 0 ? [
            { seccion: 'Cambio de sujeto' },
            { t: 'Anticipo a imputar (IVA anticipado en compras)', valor: calc.anticipo_imputar, cod: '598', signo: '−',
                nota: d.origen?.anticipoImputar?.fuente === 'sii' ? 'Del SII (556): las facturas de compra con IVA anticipado.' : null },
        ] : []),
    ];

    // DE DÓNDE SALEN: lo que alimenta el cálculo, con su fuente.
    const gruposOrigen = [
        { t: 'Ventas', campos: [['ventas_netas', 'Netas (afectas)'], ['ventas_exentas', 'Exentas'], ['dte_emitidos', 'Documentos emitidos']] },
        { t: 'Compras', campos: [['compras_netas', 'Netas (facturas − notas de crédito)'], ['compras_exentas', 'Exentas'], ['dte_recibidos', 'Documentos recibidos']] },
        { t: 'Remanente', campos: [['remanente_anterior', 'Del mes anterior, sin reajustar'], ['utm_anterior', 'UTM del mes anterior'], ['utm_actual', 'UTM del mes']] },
        { t: 'Honorarios', campos: [['honorarios_brutos', 'Brutos recibidos'], ['tasa_retencion', 'Tasa de retención (%)']] },
    ];
    const origenCambiado = cambiados.some(k => CAMPOS_ORIGEN.has(k));
    const origenAbierto = verOrigen || origenCambiado;

    const cont = d.contabilidad;
    const docsCont = cont ? cont.ventas.documentos + cont.compras.documentos : 0;
    const contAlDia = cont && cont.ventas.contabilizados >= cont.ventas.documentos && cont.compras.contabilizados >= cont.compras.documentos;

    const PESTANAS = [
        { id: 'resumen', t: 'Cálculo' },
        { id: 'sii', t: 'Para el SII' },
        { id: 'ficha', t: 'Ficha del cliente' },
        { id: 'historial', t: 'Historial', n: (d.eventos || []).length },
    ];
    const colsSii = siiCodigos ? 2 : 0;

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
            <div ref={cuerpoRef} className="p-5 space-y-4">
                {onIr && <NavegacionMeses vecinos={d.vecinos} pendientes={d.otrosPendientes} estados={ESTADO_F29} onIr={onIr} />}

                {/* 1 · DÓNDE ESTAMOS: avance, total, vencimiento y el botón que toca. */}
                <section className="bg-white border border-[#efe8dd] rounded-xl shadow-sm">
                    {d.estado !== 'no_declarar' && (
                        <ol className="flex items-center px-4 pt-3">
                            {ETAPAS.map((e, i) => {
                                const hecha = i < actual;
                                const enCurso = i === actual;
                                return (
                                    <li key={e.t} className={`flex items-center ${i < ETAPAS.length - 1 ? 'flex-1' : ''}`}>
                                        <span className="flex items-center gap-1.5">
                                            <span className={`h-5 w-5 rounded-full flex items-center justify-center text-xs font-semibold shrink-0 ${
                                                hecha ? 'bg-emerald-500 text-white' : enCurso ? (d.estado === 'vencido' ? 'bg-red-500 text-white' : 'bg-slate-900 text-white') : 'bg-slate-100 text-slate-400'}`}>
                                                {hecha ? <Check size={11} /> : i + 1}
                                            </span>
                                            <span className={`text-[12px] whitespace-nowrap ${enCurso ? 'font-medium text-slate-900' : hecha ? 'text-slate-600' : 'text-slate-400'}`}>{e.t}</span>
                                        </span>
                                        {i < ETAPAS.length - 1 && <span className={`flex-1 h-px mx-3 ${hecha ? 'bg-emerald-300' : 'bg-slate-200'}`} />}
                                    </li>
                                );
                            })}
                        </ol>
                    )}
                    <div className="grid grid-cols-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-x-4 gap-y-3 px-4 py-3 [&>button]:col-span-2 sm:[&>button]:col-span-1">
                        <div className="min-w-0">
                            <p className="text-[12px] text-slate-500">Total a pagar</p>
                            <p className="text-[20px] leading-7 font-semibold text-slate-900 tabular-nums">{clp(total)}</p>
                            {calc.remanente_siguiente > 0 && (
                                <p className="text-[12px] text-slate-500 tabular-nums">Remanente a favor {clp(calc.remanente_siguiente)}</p>
                            )}
                        </div>
                        <div className="min-w-0">
                            <p className="text-[12px] text-slate-500">{cerrada ? 'Vencía' : 'Vence'}</p>
                            <p className="text-[14px] text-slate-900">{fechaCorta(d.vencimiento)}</p>
                            {!cerrada && faltan !== null && (
                                <p className={`text-[12px] ${faltan < 0 ? 'text-red-600' : faltan <= 3 ? 'text-amber-700' : 'text-slate-500'}`}>
                                    {faltan < 0 ? `venció hace ${-faltan} día${faltan === -1 ? '' : 's'}` : faltan === 0 ? 'hoy' : `en ${faltan} día${faltan === 1 ? '' : 's'}`}
                                </p>
                            )}
                        </div>
                        {principal && (
                            <Boton primario onClick={principal.on} cargando={principal.cargando} className="h-9 px-4 text-[13px]">
                                {principal.i && !principal.cargando && <principal.i size={15} />} {principal.t}
                            </Boton>
                        )}
                    </div>
                    <div className="flex items-center gap-2 flex-wrap px-4 py-2 border-t border-[#f5f0e8] bg-[#fdfcfa] rounded-b-xl">
                        <p className="text-[12px] text-slate-600 flex-1 min-w-[200px]">{queTocaAhora}</p>
                        {otros.map(p => (
                            <Boton key={p.t} onClick={p.on} cargando={p.cargando} className="h-7">
                                {p.i && !p.cargando && <p.i size={13} />} {p.t}
                            </Boton>
                        ))}
                        <select value={d.responsableId || ''} onChange={(e) => guardarNotasYResp({ responsableId: e.target.value || null })}
                            title="Responsable" aria-label="Responsable"
                            className="h-7 max-w-full bg-white border border-[#efe8dd] rounded-lg text-[12px] text-slate-700 px-2 focus:outline-none">
                            <option value="">Sin responsable</option>
                            {equipo.map(u => <option key={u.id} value={u.id}>{u.nombre}</option>)}
                        </select>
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

                {/* 2 · POR RESOLVER: primero lo que es error; cada uno con su botón. */}
                {alertas.length > 0 && (
                    <section className="bg-white border border-[#efe8dd] rounded-xl shadow-sm">
                        <div className="flex items-center gap-3 px-4 py-2 border-b border-[#f5f0e8]">
                            <span className="text-[13px] font-medium text-slate-800 flex-1">Por resolver antes de guardar en el SII</span>
                            {errores > 0 && <span className="text-[12px] text-red-700 tabular-nums">{errores} por corregir</span>}
                            {alertas.length - errores > 0 && <span className="text-[12px] text-amber-700 tabular-nums">{alertas.length - errores} aviso{alertas.length - errores === 1 ? '' : 's'}</span>}
                        </div>
                        <ul className="divide-y divide-[#f5f0e8]">
                            {ordenAvisos.map((a, i) => {
                                const acc = accionDe(a);
                                return (
                                    <li key={i} className="flex items-start gap-2.5 px-4 py-2 text-[12px] text-slate-700">
                                        <span className={`mt-1.5 h-1.5 w-1.5 rounded-full shrink-0 ${a.nivel === 'error' ? 'bg-red-500' : 'bg-amber-400'}`} />
                                        <span className="flex-1">
                                            {a.texto}
                                            {acc?.ayuda && <span className="block text-xs text-slate-500 mt-0.5">{acc.ayuda}</span>}
                                        </span>
                                        {acc?.on && (
                                            <button type="button" onClick={acc.on}
                                                className="shrink-0 inline-flex items-center gap-0.5 text-[12px] text-slate-700 hover:text-slate-900 border border-[#efe8dd] bg-white hover:bg-slate-50 rounded-md px-2 py-0.5">
                                                {acc.t} <ChevronRight size={12} />
                                            </button>
                                        )}
                                    </li>
                                );
                            })}
                        </ul>
                    </section>
                )}

                {/* Pestañas */}
                <div className="flex gap-1 border-b border-[#efe8dd]">
                    {PESTANAS.map(p => (
                        <button key={p.id} onClick={() => setPestana(p.id)}
                            className={`px-3 py-2 text-[13px] -mb-px border-b-2 transition-colors ${
                                pestana === p.id ? 'border-slate-900 text-slate-900 font-medium' : 'border-transparent text-slate-500 hover:text-slate-800'}`}>
                            {p.t}{p.n ? <span className="ml-1.5 text-xs text-slate-400">{p.n}</span> : null}
                        </button>
                    ))}
                </div>

                {pestana === 'resumen' && (
                    <div className="space-y-4">
                        {sinCifras ? (
                            <section className="bg-white border border-[#efe8dd] rounded-xl shadow-sm px-4 py-4">
                                <p className="text-[14px] font-semibold text-slate-900">Todavía no hay cifras de {nombrePeriodo(d.periodo)}</p>
                                <p className="text-[13px] text-slate-600 mt-0.5">
                                    {(d.contabilidad?.ventas?.documentos || 0) + (d.contabilidad?.compras?.documentos || 0) > 0
                                        ? 'Sus documentos ya están descargados: presiona «Comenzar proceso» para cargarlos aquí.'
                                        : 'No se han descargado sus documentos del SII. No significa que el cliente no tenga movimiento.'}
                                </p>
                            </section>
                        ) : null}

                        {/* 3 · EL CÁLCULO (15-12-2026, «más ordenado y simple»): solo las
                            líneas del formulario, de arriba abajo, con su código. Lo que
                            las alimenta (ventas, compras, UTM, honorarios) va aparte,
                            en «De dónde salen las cifras». */}
                        <section className="bg-white border border-[#efe8dd] rounded-xl shadow-sm">
                            <table className="w-full text-[13px]">
                                <thead>
                                    <tr className="text-xs text-slate-400 border-b border-[#f5f0e8]">
                                        <th className="text-left font-normal py-2 pl-4">Cálculo del F29</th>
                                        <th className="text-right font-normal py-2 w-12">Cód.</th>
                                        <th className="text-right font-normal py-2 w-36 pr-4">{siiCodigos ? 'Sistema' : 'Monto'}</th>
                                        {siiCodigos && <th className="text-right font-normal py-2 w-28">SII</th>}
                                        {siiCodigos && <th className="text-right font-normal py-2 w-24 pr-4">Diferencia</th>}
                                    </tr>
                                </thead>
                                <tbody>
                                    {filasCalculo.map((f) => {
                                        if (f.seccion) {
                                            return (
                                                <tr key={`s-${f.seccion}`}>
                                                    <td colSpan={3 + colsSii} className="pt-3 pb-1 pl-4 text-[12px] font-medium text-slate-500">{f.seccion}</td>
                                                </tr>
                                            );
                                        }
                                        const sii = f.cod && siiCodigos ? (siiCodigos[f.cod]?.valor ?? null) : null;
                                        const nuestro = f.k ? leerInput(f.k, valorDe(f.k)) : f.valor;
                                        const dif = sii === null || f.tasa ? null : Math.round(Number(nuestro) || 0) - sii;
                                        const malo = dif !== null && Math.abs(dif) > (f.tol ?? TOLERANCIA_RCV);
                                        const o = f.k ? d.origen?.[camel(f.k)] : null;
                                        return (
                                            <tr key={f.k || f.t} className={malo ? 'bg-amber-50/60' : ''}>
                                                <td className={`py-1 pl-4 pr-2 ${f.res ? 'text-slate-900 font-medium' : 'text-slate-700'}`}>
                                                    <span className="inline-block w-4 text-slate-400">{f.signo || ''}</span>{f.t}
                                                    {o?.fuente === 'manual' && <span className="ml-1.5 text-xs text-amber-700">a mano</span>}
                                                    {f.nota && <span className="block pl-4 text-xs text-slate-500 font-normal">{f.nota}</span>}
                                                </td>
                                                <td className="text-right text-xs text-slate-400 tabular-nums align-top pt-2">{f.cod}</td>
                                                <td className="text-right py-1 pr-4 align-top">
                                                    {f.k ? cifra({ k: f.k, t: f.t, placeholder: f.placeholder }) : (
                                                        <span className={`inline-block h-7 leading-7 px-2 tabular-nums ${f.res ? 'font-medium text-slate-900' : 'text-slate-700'}`}>
                                                            {num(f.valor)}
                                                        </span>
                                                    )}
                                                </td>
                                                {siiCodigos && (
                                                    <td className="text-right tabular-nums text-slate-500 align-top pt-1.5">
                                                        {sii === null ? '—' : f.tasa ? String(sii).replace('.', ',') : num(sii)}
                                                    </td>
                                                )}
                                                {siiCodigos && (
                                                    <td className={`text-right tabular-nums pr-4 align-top pt-1.5 ${malo ? 'text-amber-700 font-medium' : 'text-emerald-700'}`}>
                                                        {dif === null ? '' : malo ? `${dif < 0 ? '−' : '+'}${num(Math.abs(dif))}` : '✓'}
                                                    </td>
                                                )}
                                            </tr>
                                        );
                                    })}
                                    <tr className="border-t border-[#efe8dd] bg-slate-50/70">
                                        <td className="py-2.5 pl-4 text-[14px] font-semibold text-slate-900">Total a pagar</td>
                                        <td className="text-right text-xs text-slate-400 tabular-nums">91</td>
                                        <td className="text-right pr-4"><span className="px-2 text-[15px] font-semibold text-slate-900 tabular-nums">{clp(calc.total_pagar)}</span></td>
                                        {siiCodigos && (() => {
                                            const sii = d.propuestaSii?.total ?? siiCodigos['91']?.valor ?? null;
                                            const dif = sii === null ? null : Math.round(total) - sii;
                                            const malo = dif !== null && Math.abs(dif) > TOLERANCIA_RCV;
                                            return (<>
                                                <td className="text-right tabular-nums text-slate-500">{sii === null ? '—' : clp(sii)}</td>
                                                <td className={`text-right tabular-nums pr-4 ${malo ? 'text-amber-700 font-medium' : 'text-emerald-700'}`}>
                                                    {dif === null ? '' : malo ? `${dif < 0 ? '−' : '+'}${clp(Math.abs(dif))}` : '✓'}
                                                </td>
                                            </>);
                                        })()}
                                    </tr>
                                </tbody>
                            </table>

                            {/* De dónde salen las cifras */}
                            <div className="border-t border-[#f5f0e8]">
                                <button type="button" onClick={() => setVerOrigen(v => !v)} aria-expanded={origenAbierto}
                                    className="w-full flex items-center gap-1.5 px-4 py-2 text-[12px] text-slate-600 hover:text-slate-900 hover:bg-slate-50/60">
                                    <ChevronRight size={14} className={`transition-transform ${origenAbierto ? 'rotate-90' : ''}`} />
                                    De dónde salen las cifras
                                    <span className="text-slate-400">· ventas, compras, remanente y honorarios</span>
                                </button>
                                {origenAbierto && (
                                    <div className="grid grid-cols-2 gap-x-6 gap-y-3 px-4 pb-3">
                                        {gruposOrigen.map(g => (
                                            <div key={g.t}>
                                                <p className="text-[12px] font-medium text-slate-500 mb-0.5">{g.t}</p>
                                                {g.campos.map(([k, t]) => {
                                                    const fu = FUENTE[d.origen?.[camel(k)]?.fuente] || FUENTE.sin_dato;
                                                    return (
                                                        <div key={k} className="flex items-center gap-2 text-[12px]">
                                                            <span className="flex-1 min-w-0 truncate text-slate-700" title={t}>{t}</span>
                                                            <span className={`w-[84px] text-right text-xs ${fu.c}`}>{fu.t}</span>
                                                            {cifra({ k, t, ancho: 'w-24' })}
                                                        </div>
                                                    );
                                                })}
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>

                            {cambiados.length > 0 ? (
                                <div className="flex flex-col sm:flex-row gap-2 sm:items-end border-t border-[#f5f0e8] px-4 py-3 bg-amber-50/40">
                                    <div className="flex-1">
                                        <Campo label={`Motivo del ajuste${pisaFuente ? '' : ' (opcional)'}`} ayuda={pisaFuente ? 'reemplaza un dato del sistema' : undefined}>
                                            <input value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Ej.: factura de compra registrada fuera de plazo"
                                                className={inputCls} />
                                        </Campo>
                                    </div>
                                    <Boton onClick={() => setBorrador({})}>Descartar</Boton>
                                    <Boton primario onClick={guardar} cargando={guardando}>Guardar {cambiados.length} cambio{cambiados.length === 1 ? '' : 's'}</Boton>
                                </div>
                            ) : (
                                <p className="border-t border-[#f5f0e8] px-4 py-2 text-xs text-slate-400">
                                    {editable ? 'Las cifras subrayadas se corrigen con un clic; las demás se calculan.' : 'Ya se avisó al cliente: para corregir, vuelve a «Datos listos».'}
                                    {siiCodigos && <> · SII: propuesta leída el {new Date(d.propuestaSii.fecha).toLocaleString('es-CL', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}; hasta {clp(TOLERANCIA_RCV)} de diferencia es redondeo.</>}
                                    {docsCont > 0 && !contAlDia && <> · Contabilidad: {cont.compras.contabilizados + cont.ventas.contabilizados} de {docsCont} documentos con asiento (no hace falta para el IVA).</>}
                                </p>
                            )}
                        </section>

                        <Seccion titulo="Notas internas">
                            <textarea value={notas} onChange={(e) => setNotas(e.target.value)} rows={2}
                                placeholder="Lo que el próximo que abra esta declaración debería saber"
                                className={`${inputCls} resize-none`} />
                            {notas !== (d.notas || '') && (
                                <div className="flex justify-end mt-2"><Boton primario onClick={() => guardarNotasYResp({ notas })}>Guardar nota</Boton></div>
                            )}
                        </Seccion>
                    </div>
                )}

                {pestana === 'sii' && (
                    // Con la propuesta del SII al lado (14-12-2026): ver PropuestaSii.jsx.
                    <PropuestaSii sid={sid} d={d} completa={completa} esAdmin={esAdmin}
                        copiar={copiar} copiado={copiado} onLeida={cargar}
                        onClave={(motivo, tipo = 'clave') => setClavePropuesta({
                            id: d.id, empresaId: d.empresaId, razonSocial: d.empresa?.razonSocial, tipo, motivo, faltaRut: false,
                        })} />
                )}

                {pestana === 'ficha' && (
                    <Seccion titulo="Ficha tributaria del cliente"
                        extra={<span className="text-xs text-slate-400">Avisos a {(d.correos || []).length ? d.correos.join(', ') : 'nadie (sin correo)'}</span>}>
                        <FichaTributaria ficha={d.ficha} onGuardar={guardarFicha} modulo="iva" />
                    </Seccion>
                )}

                {pestana === 'historial' && (
                    <div className="space-y-4">
                        {(d.historial || []).length > 0 && (
                            <Seccion titulo="Meses anteriores">
                                <table className="w-full text-[12px]">
                                    <thead>
                                        <tr className="text-xs text-slate-400 text-right">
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
                        <Seccion titulo="Cambios de esta declaración">
                            <Historial eventos={d.eventos} etiquetaEstado={(e) => ESTADO_F29[e]?.label || e} />
                        </Seccion>
                    </div>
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
            {clavePropuesta && (
                <ModalClaveSii sid={sid} problema={clavePropuesta} puedeReextraer={false}
                    onCerrar={() => setClavePropuesta(null)}
                    onGuardado={() => { setClavePropuesta(null); cargar(); }} />
            )}
        </PanelLateral>
    );
};

export default DetalleF29;
