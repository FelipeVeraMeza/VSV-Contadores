// =====================================================================
// IVA · F29 DEL MES · 20-10-2026 (diseño revisado el mismo día)
// ---------------------------------------------------------------------
// «Más simple y entendible»: el DASHBOARD dice cómo va el mes y qué falta
// resolver (ResumenMes.jsx, 04-12-2026); la LISTA es solo la tabla, donde
// cada cliente muestra su estado y su PRÓXIMO PASO como botón. El detalle se abre al lado.
// Las acciones masivas aparecen solo cuando hay filas elegidas.
// =====================================================================
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
    Search, RefreshCw, Download, Send, DownloadCloud, CheckCheck, AlertCircle,
    FileText, CheckCircle2, MoreHorizontal, Play, ChevronRight, X,
} from 'lucide-react';
import { useAuth } from '@/hooks/useAuth.jsx';
import { useEmpresaDeArriba } from '@/hooks/useEmpresaDeArriba';
import AvisoEmpresaDeArriba from '@/components/ui/AvisoEmpresaDeArriba';
import { toast } from '@/components/ui/use-toast';
import { ThemedSelect } from '@/components/ui/ThemedSelect';
import {
    DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu';
import { ESTADO_F29, periodoQueToca, periodoValido, nombrePeriodo, diasHasta, sumarMesesPeriodo } from '@/lib/declaraciones';
import {
    useColumnas, MenuColumnas, CeldaMonto, TituloCifra, sumar, formato, Buscador, calzaBusqueda, franja,
    AvisoSeleccionarTodas, compararMeses, Variacion,
} from './tablaCifras';
import {
    listarF29Api, generarF29Api, estadoMasivoF29Api, avisarF29Api, progresoAvisosF29Api,
    extraerF29Api, progresoExtraccionF29Api, vistaAvisoF29Api, leerIndicadoresApi, guardarIndicadoresApi, leerOFallar,
    comenzarF29Api, mesesF29Api, problemasExtraccionF29Api, tasasPpmApi, procesarF29Api, progresoProcesoF29Api,
} from '@/services/declaracionesService';
import { ModalIniciarSii, PanelProcesoSii, INICIABLES } from './ProcesoSii';
import { ListaProblemasSii, ModalClaveSii, resumenProblemas } from './ClavesSii';
import { ResumenMes, vistaYFiltro, porResponsable } from './ResumenMes';
import { ModalTasasPpm } from './TasasPpm';
import { descargarCsv } from '@/services/rrhhReportes';
import {
    clp, fechaCorta, fechaHora, claveCamel, Boton, ModalEstado, ModalAviso, BarraProgreso, Modal, Campo, inputCls,
    Encabezado, EtiquetaEstado, Persona, MenuMes, Paginacion, Vacio,
    MesesPendientes, VistaMensual, SelectorVista, ColumnaOrden, ordenar, FilasCargando, useRecordado,
} from './comunes';
import { F29_CERRADO } from '@/lib/declaraciones';
import DetalleF29 from './DetalleF29';

// LA UTM DE LOS DOS MESES · sin ella el remanente no se reajusta. Es un dato
// nacional (lo publica el SII cada mes) y lo comparten todas las organizaciones,
// por eso solo un administrador lo carga.
const ModalUtm = ({ indicadores, onGuardar, onCerrar }) => {
    const meses = [
        { periodo: indicadores.anterior.periodo, utm: indicadores.anterior.utm },
        { periodo: indicadores.periodo, utm: indicadores.actual.utm },
    ];
    const [valores, setValores] = useState(() => Object.fromEntries(meses.map(m => [m.periodo, m.utm ? String(Math.round(m.utm)) : ''])));
    const [guardando, setGuardando] = useState(false);
    const guardar = async () => {
        setGuardando(true);
        try { await onGuardar(valores); } finally { setGuardando(false); }
    };
    return (
        <Modal titulo="UTM del mes" subtitulo="La publica el SII cada mes · en pesos" onCerrar={onCerrar}
            pie={<><Boton onClick={onCerrar}>Cancelar</Boton><Boton primario onClick={guardar} cargando={guardando}>Guardar</Boton></>}>
            {meses.map(m => (
                <Campo key={m.periodo} label={`UTM de ${nombrePeriodo(m.periodo)}`}>
                    <input value={valores[m.periodo]} inputMode="numeric" placeholder="69.542"
                        onChange={(e) => setValores(v => ({ ...v, [m.periodo]: e.target.value.replace(/[^\d]/g, '') }))}
                        className={`${inputCls} text-right tabular-nums`} />
                </Campo>
            ))}
        </Modal>
    );
};

// Los filtros por estado usan `estados`; los demás, `prueba` (14-12-2026: se
// sumaron remanente, impuesto, sin movimiento y sin tasa de PPM).
// 15-12-2026: los de estado van como PESTAÑAS sobre la tabla (`pestana`) y los
// demás en «Más filtros», que se combina con la pestaña (parámetro `cond`).
const FILTROS = [
    { id: 'todos', label: 'Todas', pestana: true },
    { id: 'comenzar', label: 'Por comenzar', estados: ['pendiente'], pestana: true },
    { id: 'revisar', label: 'Por revisar', estados: ['datos_listos'], pestana: true },
    { id: 'preparar', label: 'Por preparar', estados: ['pendiente', 'datos_listos'] },
    { id: 'guardado', label: 'Guardadas', estados: ['guardado'], pestana: true },
    { id: 'notificado', label: 'Esperando pago', estados: ['notificado'], pestana: true },
    { id: 'vencido', label: 'Vencidas', estados: ['vencido'], pestana: true },
    { id: 'declarado', label: 'Declaradas', estados: ['declarado'], pestana: true },
    { id: 'alertas', label: 'Con alertas', prueba: d => (d.alertas || []).length > 0 },
    { id: 'atrasados', label: 'Con meses sin cerrar', prueba: d => (d.periodosPendientes || []).length > 0 },
    { id: 'impuesto', label: 'Con impuesto a pagar', prueba: d => Number(d.totalPagar) > 0 },
    { id: 'remanente', label: 'Con remanente (más compras)', prueba: d => Number(d.remanenteSiguiente) > 0 },
    { id: 'sin_movimiento', label: 'Sin movimiento', prueba: d => Boolean(d.sinMovimiento) },
    { id: 'sin_tasa', label: 'Sin tasa de PPM', prueba: d => d.estado !== 'no_declarar' && !(Number(d.tasaPpm) > 0) },
    { id: 'no_declarar', label: 'No declarar', estados: ['no_declarar'] },
];
const aptaParaAviso = (d, tipo) => (tipo === 'disponible'
    ? ['guardado', 'notificado', 'vencido'].includes(d.estado) && Number(d.totalPagar) > 0
    : d.estado === 'declarado' || (d.estado === 'guardado' && Number(d.totalPagar) <= 0));

// El próximo paso de cada fila, en palabras de quien trabaja el F29.
const proximoPaso = (d) => {
    switch (d.estado) {
        case 'pendiente': return { t: 'Comenzar', accion: 'comenzar' };
        case 'datos_listos': return { t: 'Revisar', accion: 'detalle' };
        case 'guardado': return Number(d.totalPagar) > 0
            ? { t: 'Avisar', accion: 'disponible', primario: true }
            : { t: 'Avisar y cerrar', accion: 'declarado', primario: true };
        case 'notificado': return { t: 'Marcar declarado', accion: 'declarar' };
        case 'vencido': return { t: 'Marcar declarado', accion: 'declarar', primario: true };
        default: return { t: 'Ver', accion: 'detalle' };
    }
};

// Cuándo vence, dicho en días: solo si ya aprieta. Con el plazo lejos, todas las
// filas repetían «en 17 días» (la fecha del mes está en el Dashboard).
const textoPlazo = (d) => {
    if (['declarado', 'no_declarar'].includes(d.estado)) return null;
    const f = diasHasta(d.vencimiento);
    if (f === null) return null;
    if (f < 0) return { t: `venció hace ${-f} día${f === -1 ? '' : 's'}`, c: 'text-red-600' };
    if (f === 0) return { t: 'vence hoy', c: 'text-amber-700' };
    if (f <= 5) return { t: `en ${f} día${f === 1 ? '' : 's'}`, c: 'text-amber-700' };
    return null;
};

// LAS CIFRAS DEL F29 EN COLUMNAS (14-12-2026), en el orden de la planilla de
// trabajo del equipo: honorarios, impuesto único, compras, ventas… Antes iban
// como etiquetas sueltas en una columna «Conceptos» y no se podían comparar ni
// ordenar entre clientes. Las mismas columnas se suman en el Dashboard.
// `corto`: cómo se llama en el Dashboard, donde hay espacio para decirlo entero.
export const MONTOS_F29 = [
    { campo: 'retencionHonorarios', label: 'Honorarios', ayuda: 'Retención de boletas de honorarios (código 151)' },
    { campo: 'impuestoUnico', label: 'Imp. único', corto: 'Impuesto único', ayuda: 'Impuesto único de segunda categoría de los trabajadores (código 48)' },
    { campo: 'comprasExentas', label: 'Compras exentas' },
    { campo: 'comprasNetas', label: 'Compras netas' },
    { campo: 'ventasExentas', label: 'Ventas exentas' },
    { campo: 'ventasNetas', label: 'Ventas netas' },
    { campo: 'remanenteSiguiente', label: 'Remanente', tono: 'text-sky-700',
        ayuda: 'Hubo más IVA de compras que de ventas: el crédito a favor pasa al mes siguiente (código 77)' },
    { campo: 'ppm', label: 'PPM', corto: 'PPM del mes', ayuda: 'Pago provisional mensual (código 62)' },
    { campo: 'ppmAcumulado', label: 'PPM del año', corto: 'PPM acumulado del año',
        ayuda: 'PPM de enero a este mes, con los F29 que hay en el sistema',
        tituloCelda: (d) => (d.ppmMeses ? `Suma de ${d.ppmMeses} ${Number(d.ppmMeses) === 1 ? 'mes' : 'meses'}` : undefined) },
];
const IMPUESTO = { campo: 'totalPagar', label: 'Impuesto a pagar' };
// Ancho fijo de la columna de acciones: el impuesto se pega a su izquierda.
const ANCHO_ACCIONES = 168;
const CAMPOS_NUMERICOS = new Set([IMPUESTO.campo, ...MONTOS_F29.map(m => m.campo)]);
/**
 * CON UNA EMPRESA ARRIBA (14-12-2026): su F29 del mes en una tarjeta. Estado,
 * vencimiento, total y, debajo, qué dijo el SII la última vez que se apretó
 * «Iniciar»: si coincide y si el formulario quedó guardado (nunca enviado).
 */
export const FichaF29 = ({ d, onAbrir }) => {
    const est = ESTADO_F29[d.estado] || ESTADO_F29.pendiente;
    const dias = d.vencimiento && !F29_CERRADO.has(d.estado) ? diasHasta(d.vencimiento) : null;
    const leido = Boolean(d.siiLeidoAt);
    const dif = leido && d.siiTotal != null ? Math.round(Number(d.totalPagar) || 0) - Math.round(Number(d.siiTotal)) : null;
    const coincide = leido && dif !== null && Math.abs(dif) <= 10 && d.siiCuadra !== false;
    const celda = (label, valor, nota, tonoNota = 'text-slate-500') => (
        <div className="px-5 py-3 min-w-0">
            <p className="text-[12px] text-slate-500 truncate">{label}</p>
            <p className="text-[15px] font-semibold text-slate-900 tabular-nums whitespace-nowrap truncate">{valor}
                {nota && <span className={`ml-1.5 text-[12px] font-normal ${tonoNota}`}>{nota}</span>}</p>
        </div>
    );
    return (
        <section className="rounded-xl border border-[#efe8dd] bg-white shadow-sm overflow-hidden">
            <div className="grid grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1.2fr)_auto] divide-x divide-[#f5f0e8] items-center">
                <div className="px-5 py-3 min-w-0">
                    <p className="text-[12px] text-slate-500">Estado</p>
                    <span className={`mt-0.5 inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-[12px] ring-1 ring-inset ${est.badge}`}>
                        <span className={`h-1.5 w-1.5 rounded-full ${est.punto}`} aria-hidden="true" />{est.label}
                    </span>
                </div>
                {celda('Vence', d.vencimiento ? fechaCorta(d.vencimiento) : '—',
                    dias === null ? null : dias < 0 ? `hace ${-dias} d` : dias === 0 ? 'hoy' : `en ${dias} d`,
                    dias !== null && dias < 0 ? 'text-red-600' : dias !== null && dias <= 3 ? 'text-amber-700' : 'text-slate-500')}
                {celda('Total a pagar', clp(d.totalPagar))}
                <div className="px-4">
                    <Boton onClick={onAbrir} title="Abrir el F29 de esta empresa">Abrir F29 <ChevronRight size={13} /></Boton>
                </div>
            </div>
            <div className={`flex flex-wrap items-center gap-x-2 gap-y-0.5 px-5 py-2 border-t text-[12px] ${
                !leido ? 'border-[#f5f0e8] text-slate-500'
                    : coincide ? 'border-emerald-100 bg-emerald-50/60 text-emerald-800' : 'border-amber-100 bg-amber-50/70 text-amber-900'}`}>
                {!leido ? (
                    <span>Sin propuesta del SII todavía: ábrelo y aprieta «Iniciar».</span>
                ) : (<>
                    {coincide ? <CheckCircle2 size={14} className="shrink-0" /> : <AlertCircle size={14} className="shrink-0" />}
                    <span className="font-medium">{coincide ? 'Coincide con el SII' : 'No coincide con el SII'}</span>
                    {!coincide && dif !== null && (
                        <span className="tabular-nums">SII {clp(d.siiTotal)} · sistema {clp(d.totalPagar)} · diferencia {dif > 0 ? '+' : '−'}{clp(Math.abs(dif))}</span>
                    )}
                    <span className="opacity-40">·</span>
                    <span>{d.siiGuardado ? 'Guardado en el SII como borrador, sin enviar' : 'No se guardó en el SII'}</span>
                    <span className="ml-auto opacity-70">leído {fechaHora(d.siiLeidoAt)}</span>
                </>)}
            </div>
        </section>
    );
};

/** ¿Ya tiene cifras? Una pendiente sin extraer suma 0 y haría creer que el mes vino flojo. */
const tieneCifras = (d) => d.estado !== 'no_declarar' && (d.estado !== 'pendiente' || Boolean(d.extraidoAt));

/** De qué se compone el impuesto a pagar, para el globo de la celda. */
const desgloseImpuesto = (d) => [
    ['IVA', d.ivaPagar], ['PPM', d.ppm], ['Retención honorarios', d.retencionHonorarios], ['Impuesto único', d.impuestoUnico],
].filter(([, v]) => Number(v) > 0).map(([t, v]) => `${t}: ${clp(v)}`).join('\n') || undefined;

/** `resumen`: solo su columna del Dashboard (con las mismas ventanas para resolver). */
const IvaMensual = ({ resumen: soloResumen = false }) => {
    const { user } = useAuth();
    const sid = user?.sessionId;
    const esAdmin = user?.rol === 'Administrador';
    // LA EMPRESA DE ARRIBA MANDA (10-12-2026): con un cliente elegido arriba, el
    // mes muestra solo ese cliente —lista, cifras, avisos—. Regla en el hook.
    const alcance = useEmpresaDeArriba();
    const { empresaFiltro, nombre: nombreArriba } = alcance;
    const [params, setParams] = useSearchParams();
    const periodo = periodoValido(params.get('periodo')) || periodoQueToca();
    const setPeriodo = (p) => { const n = new URLSearchParams(params); n.set('periodo', p); setParams(n, { replace: true }); };

    const [datos, setDatos] = useState(null);
    const [cargando, setCargando] = useState(true);
    const { vista, filtro, responsable, orden, busqueda, ir, setVista, setFiltro, setResponsable, setOrden, setBusqueda } = vistaYFiltro(params, setParams, FILTROS, 'iva');
    const [columnas, ocultas, alternarColumna, todasLasColumnas] = useColumnas('f29_columnas_ocultas', MONTOS_F29);
    const [actualizado, setActualizado] = useState(null);
    const [seleccion, setSeleccion] = useState(() => new Set());
    const [abierto, setAbierto] = useState(null);
    const [generando, setGenerando] = useState(false);
    const [modal, setModal] = useState(null);
    const [extraccion, setExtraccion] = useState(null);
    // «Iniciar en el SII» de varias a la vez (15-12-2026).
    const [procesoSii, setProcesoSii] = useState(null);
    const [panelOculto, setPanelOculto] = useState(false);
    const [iniciandoSii, setIniciandoSii] = useState(false);
    const [avisos, setAvisos] = useState(null);
    const [pagina, setPagina] = useState(1);
    // 6 · cuántos meses muestra la vista por cliente (recordado).
    const [nMeses, setNMeses] = useRecordado('f29_vista_meses', 6);
    const [matriz, setMatriz] = useState(null);
    const [cargandoMatriz, setCargandoMatriz] = useState(false);
    const [comenzando, setComenzando] = useState(null);
    const [porPagina, setPorPagina] = useRecordado('f29_por_pagina', 50);
    // CLAVES DEL SII (16-11-2026): quiénes no se pueden extraer y por qué, y la
    // ventana para colocar la clave nueva sin ir a la ficha.
    const [problemas, setProblemas] = useState([]);
    const [claveDe, setClaveDe] = useState(null);
    // «Comenzar proceso» desde la fila abre el detalle con la pregunta del mes.
    const [pedirComenzar, setPedirComenzar] = useState(false);

    const cargar = useCallback(async () => {
        if (!sid) return;
        try {
            setDatos(await leerOFallar(listarF29Api(sid, periodo)));
            setActualizado(new Date());
        } catch (e) {
            toast({ variant: 'destructive', title: 'No se pudo cargar el mes', description: e.message });
        } finally { setCargando(false); }
    }, [sid, periodo]);
    useEffect(() => { setCargando(true); setSeleccion(new Set()); setPagina(1); cargar(); }, [cargar]);

    // EL MES ANTERIOR, solo en el Dashboard: para decir si cada cifra subió o
    // bajó. Si falla, el Dashboard sigue igual, sin la comparación.
    const periodoAnterior = sumarMesesPeriodo(periodo, -1);
    const [anterior, setAnterior] = useState(null);
    useEffect(() => {
        if (!soloResumen || !sid) return;
        let vivo = true;
        leerOFallar(listarF29Api(sid, periodoAnterior)).then(d => { if (vivo) setAnterior(d); }).catch(() => { if (vivo) setAnterior(null); });
        return () => { vivo = false; };
    }, [soloResumen, sid, periodoAnterior]);

    const cargarProblemas = useCallback(async () => {
        if (!sid) return;
        try { setProblemas((await leerOFallar(problemasExtraccionF29Api(sid, periodo))).problemas || []); }
        catch { setProblemas([]); }
    }, [sid, periodo]);
    useEffect(() => { cargarProblemas(); }, [cargarProblemas]);

    // LA TASA DE PPM (código 115) de cada cliente del mes · 17-11-2026.
    const [tasasPpm, setTasasPpm] = useState(null);
    const cargarTasas = useCallback(async () => {
        if (!sid) return;
        try { setTasasPpm(await leerOFallar(tasasPpmApi(sid, periodo))); } catch { setTasasPpm(null); }
    }, [sid, periodo]);
    useEffect(() => { cargarTasas(); }, [cargarTasas]);

    const [indicadores, setIndicadores] = useState(null);
    const cargarIndicadores = useCallback(async () => {
        if (!sid) return;
        try { setIndicadores(await leerOFallar(leerIndicadoresApi(sid, periodo))); } catch { setIndicadores(null); }
    }, [sid, periodo]);
    useEffect(() => { cargarIndicadores(); }, [cargarIndicadores]);
    // Solo con una respuesta completa: una a medias no puede tumbar la pantalla.
    const faltaUtm = Boolean(indicadores?.actual && indicadores?.anterior?.periodo
        && (!indicadores.actual.utm || !indicadores.anterior.utm));

    const guardarUtm = async (valores) => {
        try {
            for (const [p, utm] of Object.entries(valores)) {
                if (utm) await leerOFallar(guardarIndicadoresApi(sid, { periodo: p, utm: Number(utm) }));
            }
            toast({ title: 'UTM guardada', description: 'Recalcula las declaraciones con remanente para aplicar el reajuste.' });
            setModal(null);
            cargarIndicadores();
        } catch (e) {
            toast({ variant: 'destructive', title: 'No se pudo guardar', description: e.message });
        }
    };

    // Avance de los procesos en segundo plano: al entrar y cada 3 s mientras corren.
    const sondeo = useRef(null);
    const extraccionAntes = useRef(null);
    // CLAVE RECHAZADA AL TERMINAR (14-12-2026): «si sale clave errónea, una
    // alerta que diga que la clave no es correcta y que se cambie». Si es una
    // sola, se abre de inmediato la ventana para colocar la nueva; lo que se
    // guarda ahí es la «Clave SII · Empresa» de la ficha del CRM.
    const alertarClavesMalas = useCallback((ex) => {
        const malas = (ex?.errores || []).filter(e => e.tipo === 'clave');
        if (!malas.length) return;
        toast({
            variant: 'destructive',
            title: malas.length === 1 ? `La clave del SII de ${malas[0].razonSocial} no es correcta`
                : `${malas.length} clientes con la clave del SII incorrecta`,
            description: 'El SII la rechazó. Coloca la clave nueva: queda guardada en la ficha del cliente (CRM).',
        });
        if (malas.length === 1 && esAdmin) {
            const m = malas[0];
            setClaveDe({ id: m.id, empresaId: m.empresaId, razonSocial: m.razonSocial, tipo: 'clave', motivo: m.motivo, faltaRut: false });
        }
    }, [esAdmin]);
    const consultarProcesos = useCallback(async () => {
        if (!sid) return false;
        try {
            const [a, b, c] = await Promise.all([
                leerOFallar(progresoExtraccionF29Api(sid)).catch(() => null),
                leerOFallar(progresoAvisosF29Api(sid)).catch(() => null),
                leerOFallar(progresoProcesoF29Api(sid)).catch(() => null),
            ]);
            const ps = c?.progreso || null;
            setProcesoSii(prev => {
                // Cada empresa que termina cambia su fila en la lista: se recarga.
                // También los problemas de extracción (15-12-2026): S.V. seguía
                // mostrando el error de las 18:52 aunque a las 19:19 se extrajo bien.
                if (prev && ps && (ps.terminadas !== prev.terminadas || (prev.activo && !ps.activo))) { cargar(); cargarProblemas(); }
                return ps;
            });
            const ex = a?.progreso || null;
            const av = b?.progreso || null;
            const prev = extraccionAntes.current;
            extraccionAntes.current = ex;
            if (prev?.activo && ex && !ex.activo) { cargar(); cargarProblemas(); alertarClavesMalas(ex); }
            else if (ex && prev && (ex.fallidos || 0) !== (prev.fallidos || 0)) cargarProblemas();
            setExtraccion(ex);
            setAvisos(prev => { if (prev?.activo && av && !av.activo) cargar(); return av; });
            return (ex?.activo || av?.activo || ps?.activo);
        } catch { return false; }
    }, [sid, cargar, cargarProblemas, alertarClavesMalas]);
    useEffect(() => {
        let vivo = true;
        const tic = async () => {
            const activo = await consultarProcesos();
            if (vivo) sondeo.current = setTimeout(tic, activo ? 3000 : 20000);
        };
        tic();
        return () => { vivo = false; clearTimeout(sondeo.current); };
    }, [consultarProcesos]);

    const declaraciones = useMemo(() => (datos?.declaraciones || [])
        .filter(d => !empresaFiltro || d.empresaId === empresaFiltro), [datos, empresaFiltro]);
    // Las cifras del servidor son de la cartera entera: con una empresa se
    // recalculan sobre lo que se ve, con la misma regla que el servidor.
    const resumen = useMemo(() => {
        if (!empresaFiltro) return datos?.resumen || {};
        const porEstado = {};
        let totalPagar = 0, porNotificar = 0;
        for (const d of declaraciones) {
            const k = claveCamel(d.estado);
            porEstado[k] = (porEstado[k] || 0) + 1;
            if (!['declarado', 'no_declarar'].includes(d.estado)) totalPagar += Number(d.totalPagar) || 0;
            if (d.estado === 'guardado') porNotificar++;
        }
        return { total: declaraciones.length, porEstado, totalPagar, porNotificar, sinGenerar: 0 };
    }, [datos, declaraciones, empresaFiltro]);
    // LAS CIFRAS DEL MES EN EL DASHBOARD (14-12-2026): las columnas de la lista,
    // sumadas. Solo cuentan las que ya tienen cifras: una pendiente suma 0 y
    // haría creer que el mes vino flojo.
    // 14-12-2026: cada cifra dice cuánto cambió contra el mes anterior (con los
    // mismos clientes), se toca para ver la lista ordenada por ella y el
    // cuadro se descarga en CSV.
    const anteriores = useMemo(() => (anterior?.declaraciones || [])
        .filter(d => !empresaFiltro || d.empresaId === empresaFiltro), [anterior, empresaFiltro]);
    const montosDelMes = useMemo(() => {
        const vigentes = declaraciones.filter(d => d.estado !== 'no_declarar');
        const conCifras = vigentes.filter(tieneCifras);
        const conRemanente = conCifras.filter(d => Number(d.remanenteSiguiente) > 0).length;
        const meses = Math.max(0, ...conCifras.map(d => Number(d.ppmMeses) || 0));
        const nota = (t) => <span className="ml-1.5 text-[12px] font-normal text-slate-500">{t}</span>;
        const mesAnterior = nombrePeriodo(periodoAnterior);
        const filas = MONTOS_F29.map(m => ({ m, total: sumar(m, conCifras), cmp: compararMeses(m, conCifras, anteriores, tieneCifras) }));
        return {
            titulo: 'Cifras del mes',
            extra: `${conCifras.length} de ${vigentes.length} con cifras`,
            onDescargar: () => descargarCsv(`f29_cifras_${periodo}.csv`,
                ['Cifra', `Total ${nombrePeriodo(periodo)}`, 'Clientes comparados', `Los mismos en ${mesAnterior}`, `Los mismos en ${nombrePeriodo(periodo)}`],
                filas.map(({ m, total, cmp }) => [m.corto || m.label, total, cmp.clientes, cmp.antes, cmp.ahora])),
            items: filas.map(({ m, total, cmp }) => ({
                label: m.corto || m.label,
                ayuda: m.ayuda,
                onClick: () => ir({ orden: `${m.campo}.desc` }),
                valor: <>{formato(m, total)}
                    {m.campo === 'remanenteSiguiente' && conRemanente > 0 && nota(`${conRemanente} ${conRemanente === 1 ? 'cliente' : 'clientes'}`)}
                    {m.campo === 'ppmAcumulado' && meses > 0 && meses < 12 && nota(`${meses} ${meses === 1 ? 'mes' : 'meses'}`)}
                    {m.campo !== 'ppmAcumulado' && <Variacion {...cmp} mes={mesAnterior} />}</>,
            })),
        };
    }, [declaraciones, anteriores, periodo, periodoAnterior]); // eslint-disable-line react-hooks/exhaustive-deps
    const problemasVis = useMemo(() => problemas.filter(p => !empresaFiltro || p.empresaId === empresaFiltro), [problemas, empresaFiltro]);
    // 14-12-2026 · «1 cliente sin tasa de PPM · su PPM sale en $0» al lado de
    // un PPM de $26.213 se contradecía: si el F29 del mes ya tiene tasa (la
    // trajo la propuesta del SII), ese cliente no está sin tasa; solo falta
    // confirmarla en su ficha.
    const tasasVis = useMemo(() => {
        if (!tasasPpm) return tasasPpm;
        const conTasaEnElMes = new Set(declaraciones.filter(d => Number(d.tasaPpm) > 0).map(d => d.empresaId));
        const clientes = (tasasPpm.clientes || []).filter(c => !empresaFiltro || c.empresaId === empresaFiltro);
        const sinDato = clientes.filter(c => c.fuente === 'sin_dato');
        return {
            ...tasasPpm, clientes,
            faltan: sinDato.filter(c => !conTasaEnElMes.has(c.empresaId)).length,
            porConfirmar: sinDato.filter(c => conTasaEnElMes.has(c.empresaId)).length,
        };
    }, [tasasPpm, empresaFiltro, declaraciones]);
    const equipo = datos?.equipo || [];
    const porEstado = resumen.porEstado || {};
    const n = (estado) => porEstado[claveCamel(estado)] || 0;

    // Pestaña de estado + «Más filtros». Un enlace viejo con ?filtro=alertas (el
    // Dashboard) cuenta como «Más filtros» con la pestaña «Todas».
    const filtroSel = FILTROS.find(x => x.id === filtro);
    const condParam = params.get('cond');
    const esPestana = (f) => Boolean(f && (f.pestana || f.id === 'preparar'));
    const cond = FILTROS.some(x => x.id === condParam && !esPestana(x)) ? condParam
        : (filtroSel && !esPestana(filtroSel) ? filtroSel.id : '');
    const pestana = esPestana(filtroSel) ? filtro : 'todos';
    const setCond = (c) => {
        const nx = new URLSearchParams(params);
        if (c) nx.set('cond', c); else nx.delete('cond');
        if (filtroSel && !esPestana(filtroSel)) nx.delete('filtro');
        setParams(nx, { replace: true });
    };
    // Lo que deja el responsable, la búsqueda y «Más filtros»: sobre esto se
    // cuentan las pestañas, así el número dice cuántas hay de verdad a la vista.
    const base = useMemo(() => {
        const c = FILTROS.find(x => x.id === cond);
        return declaraciones.filter(d => {
            if (c?.prueba && !c.prueba(d)) return false;
            if (c?.estados && !c.estados.includes(d.estado)) return false;
            if (responsable !== 'todos' && (d.responsableId || '') !== (responsable === 'sin' ? '' : responsable)) return false;
            if (!calzaBusqueda(busqueda, { texto: `${d.razonSocial} ${d.rut || ''} ${d.responsableNombre || ''}`, rut: d.rut })) return false;
            return true;
        });
    }, [declaraciones, cond, busqueda, responsable]);
    const filtradas = useMemo(() => {
        const f = FILTROS.find(x => x.id === pestana);
        return f?.estados ? base.filter(d => f.estados.includes(d.estado)) : base;
    }, [base, pestana]);
    const enPestana = (f) => (f.estados ? base.filter(d => f.estados.includes(d.estado)).length : base.length);
    const ordenadas = useMemo(() => ordenar(filtradas, orden, (d, c) => (
        CAMPOS_NUMERICOS.has(c) ? Number(d[c]) || 0 : c === 'pendientes' ? (d.periodosPendientes || []).length : d[c])), [filtradas, orden]);
    useEffect(() => { setPagina(1); }, [filtro, cond, busqueda, responsable, porPagina]);
    const visibles = ordenadas.slice((pagina - 1) * porPagina, pagina * porPagina);

    const elegidas = filtradas.filter(d => seleccion.has(d.id));
    const todasMarcadas = visibles.length > 0 && visibles.every(d => seleccion.has(d.id));
    const alternar = (id) => setSeleccion(prev => { const s = new Set(prev); if (s.has(id)) s.delete(id); else s.add(id); return s; });
    const alternarTodas = () => setSeleccion(prev => {
        const s = new Set(prev);
        if (todasMarcadas) visibles.forEach(d => s.delete(d.id)); else visibles.forEach(d => s.add(d.id));
        return s;
    });

    const generar = async () => {
        setGenerando(true);
        try {
            const d = await leerOFallar(generarF29Api(sid, periodo));
            toast({ title: d.message });
            await cargar();
        } catch (e) {
            toast({ variant: 'destructive', title: 'No se pudo generar', description: e.message });
        } finally { setGenerando(false); }
    };

    const iniciarEnSii = async (lista, { soloF29 = false } = {}) => {
        setIniciandoSii(true);
        try {
            const d = await leerOFallar(procesarF29Api(sid, lista.map(x => x.id), { soloF29 }));
            setModal(null);
            setSeleccion(new Set());
            setProcesoSii(d.progreso);
            setPanelOculto(false);
            toast({ title: `Iniciando ${d.total} F29 en el SII`, description: `${d.progreso?.paralelo || 4} a la vez, cada una con su clave. Nunca se envía la declaración.` });
            consultarProcesos();
        } catch (e) {
            toast({ variant: 'destructive', title: 'No se pudo iniciar en el SII', description: e.message });
        } finally { setIniciandoSii(false); }
    };

    const extraer = async (lista) => {
        try {
            const ids = lista.filter(d => ['pendiente', 'datos_listos', 'guardado'].includes(d.estado)).map(d => d.id);
            setModal(null);
            if (!ids.length) { toast({ title: 'Nada que extraer', description: 'Solo se extrae lo que todavía no se avisó al cliente.' }); return; }
            const d = await leerOFallar(extraerF29Api(sid, ids));
            setExtraccion(d.progreso);
            setSeleccion(new Set());
            toast({ title: `Extrayendo ${d.total} cliente(s) del SII`, description: 'Cada uno con sus propias claves. Puedes seguir trabajando.' });
            consultarProcesos();
        } catch (e) {
            toast({ variant: 'destructive', title: 'No se pudo extraer', description: e.message });
        }
    };

    const abrirAviso = async (tipo, lista) => {
        const aptas = lista.filter(d => aptaParaAviso(d, tipo));
        if (!aptas.length) {
            toast({ title: 'No se puede avisar así',
                description: tipo === 'disponible' ? 'El aviso de pago es para declaraciones guardadas con impuesto.' : 'El aviso «declarado» es para las pagadas o sin impuesto.' });
            return;
        }
        let vista = null;
        try { vista = await leerOFallar(vistaAvisoF29Api(sid, aptas[0].id, tipo)); } catch { /* sin vista previa */ }
        setModal({ tipo: 'aviso', aviso: tipo, ids: aptas.map(d => d.id), sinCorreo: aptas.filter(d => !(d.correos || []).length).length, vista });
    };

    const enviarAvisos = async ({ prueba, correoPrueba }) => {
        try {
            const d = await leerOFallar(avisarF29Api(sid, { ids: modal.ids, tipo: modal.aviso, prueba, correoPrueba }));
            setAvisos(d.progreso);
            setModal(null);
            if (!prueba) setSeleccion(new Set());
            toast({ title: prueba ? 'Prueba en camino' : `Enviando ${d.total} aviso(s)`,
                description: d.rechazos?.length ? `${d.rechazos.length} no se podían avisar y se saltaron.` : undefined });
            consultarProcesos();
        } catch (e) {
            toast({ variant: 'destructive', title: 'No se pudo enviar', description: e.message });
        }
    };

    const marcarGuardadas = async ({ motivo }) => {
        try {
            const ids = elegidas.filter(d => d.estado === 'datos_listos').map(d => d.id);
            const d = await leerOFallar(estadoMasivoF29Api(sid, ids, 'guardado', motivo));
            toast({ title: `${d.cambiadas} marcada(s) como guardadas en el SII`,
                description: d.fallas?.length ? `${d.fallas.length} no: ${d.fallas[0].motivo}` : undefined });
            setModal(null);
            setSeleccion(new Set());
            cargar();
        } catch (e) {
            toast({ variant: 'destructive', title: 'No se pudo cambiar', description: e.message });
        }
    };

    const cargarMatriz = useCallback(async () => {
        if (!sid) return;
        setCargandoMatriz(true);
        try { setMatriz(await leerOFallar(mesesF29Api(sid, periodo, nMeses))); }
        catch (e) { toast({ variant: 'destructive', title: 'No se pudo cargar la vista por cliente', description: e.message }); }
        finally { setCargandoMatriz(false); }
    }, [sid, periodo, nMeses]);
    useEffect(() => { if (vista === 'clientes') cargarMatriz(); }, [vista, cargarMatriz]);

    // COMENZAR PROCESO de UNA (16-11-2026): ya no se lanza a ciegas desde la
    // fila. Abre el detalle con la pregunta «¿qué mes, y de dónde salen las
    // cifras?» (ModalComenzar en DetalleF29). El masivo sigue en comenzarVarias.

    // MARCAR DECLARADO: el paso de «notificado» a «declarado», una o varias.
    const declarar = async ({ fechaPago, folio }) => {
        try {
            const d = await leerOFallar(estadoMasivoF29Api(sid, modal.ids, 'declarado', null, { fechaPago, folio }));
            toast({ title: `${d.cambiadas} marcada(s) como declaradas`,
                description: d.fallas?.length ? `${d.fallas.length} no: ${d.fallas[0].motivo}` : undefined });
            setModal(null);
            setSeleccion(new Set());
            cargar();
        } catch (e) {
            toast({ variant: 'destructive', title: 'No se pudo marcar', description: e.message });
        }
    };
    const comenzarVarias = async (lista) => {
        const aptas = lista.filter(d => d.estado === 'pendiente');
        if (!aptas.length) { toast({ title: 'Nada que comenzar', description: 'Solo se comienzan las declaraciones pendientes.' }); return; }
        let ok = 0; const fallas = [];
        for (const d of aptas) {
            setComenzando(d.id);
            try { await leerOFallar(comenzarF29Api(sid, d.id)); ok++; } catch (e) { fallas.push(`${d.razonSocial}: ${e.message}`); }
        }
        setComenzando(null);
        setSeleccion(new Set());
        toast({ title: `${ok} proceso(s) comenzado(s)`, description: fallas.length ? fallas[0] : 'Quedaron a tu nombre si no tenían responsable.' });
        cargar();
    };

    const pedirDeclarar = (lista) => {
        const aptas = lista.filter(d => ['notificado', 'vencido', 'guardado'].includes(d.estado));
        if (!aptas.length) { toast({ title: 'Nada que marcar', description: 'Se marca declarado lo que ya está guardado o notificado.' }); return; }
        setModal({
            tipo: 'declarar', ids: aptas.map(d => d.id),
            nombre: aptas.length === 1 ? aptas[0].razonSocial : `${aptas.length} declaraciones`,
            pidePago: aptas.some(d => Number(d.totalPagar) > 0),
        });
    };

    const ejecutarPaso = (d) => {
        const p = proximoPaso(d);
        if (p.accion === 'detalle') setAbierto(d.id);
        else if (p.accion === 'comenzar') { setPedirComenzar(true); setAbierto(d.id); }
        else if (p.accion === 'declarar') pedirDeclarar([d]);
        else abrirAviso(p.accion, [d]);
    };

    const exportarMatriz = (filas) => descargarCsv(
        `f29_por_cliente_hasta_${periodo}.csv`,
        ['Empresa', 'RUT', 'Responsable', ...(matriz?.meses || []).map(m => `${nombrePeriodo(m)} estado`),
         ...(matriz?.meses || []).map(m => `${nombrePeriodo(m)} monto`), 'Meses sin cerrar', 'Por pagar'],
        filas.map(f => [f.razonSocial, f.rut, f.responsableNombre || '',
            ...(matriz?.meses || []).map(m => (f.celdas?.[m] ? ESTADO_F29[f.celdas[m].estado]?.label : '')),
            ...(matriz?.meses || []).map(m => (f.celdas?.[m] ? f.celdas[m].totalPagar : '')),
            f.pendientes, f.porPagar])
    );

    const exportar = () => descargarCsv(
        `f29_${periodo}.csv`,
        ['Empresa', 'RUT', 'Estado', 'Vence', 'Sin movimiento', 'Ventas netas', 'Ventas exentas', 'Compras netas', 'Compras exentas',
         'DTE emitidos', 'DTE recibidos', 'Débito fiscal', 'Crédito fiscal', 'IVA a pagar', 'Remanente siguiente', 'Tasa PPM', 'PPM',
         'PPM acumulado del año', 'Meses del acumulado', 'Retención honorarios',
         'Impuesto único', 'Total a pagar', 'Responsable', 'Correos', 'Meses anteriores sin cerrar'],
        ordenadas.map(d => [d.razonSocial, d.rut, ESTADO_F29[d.estado]?.label, d.vencimiento, d.sinMovimiento ? 'Sí' : 'No',
            d.ventasNetas, d.ventasExentas, d.comprasNetas, d.comprasExentas, d.dteEmitidos, d.dteRecibidos,
            d.debitoFiscal, d.creditoFiscal, d.ivaPagar, d.remanenteSiguiente,
            String(d.tasaPpm).replace('.', ','), d.ppm, d.ppmAcumulado, d.ppmMeses, d.retencionHonorarios, d.impuestoUnico, d.totalPagar,
            d.responsableNombre || '', (d.correos || []).join(' '), (d.periodosPendientes || []).join(' ')])
    );

    const listosParaGuardar = elegidas.filter(d => d.estado === 'datos_listos').length;
    const porComenzar = elegidas.filter(d => d.estado === 'pendiente').length;
    const porDeclarar = elegidas.filter(d => ['notificado', 'vencido', 'guardado'].includes(d.estado)).length;
    const procesoActivo = extraccion?.activo || avisos?.activo || procesoSii?.activo;
    const opcionesResponsable = [
        { value: 'todos', label: 'Todos los responsables' },
        { value: 'sin', label: 'Sin responsable' },
        ...equipo.map(u => ({ value: u.id, label: u.nombre })),
    ];
    const accionMenu = 'text-[13px] cursor-pointer gap-2';

    // EL RESUMEN · cómo va el mes y lo que hay que resolver antes de trabajarlo.
    const cuantos = (f) => (f.id === 'todos' ? declaraciones.length
        : f.prueba ? declaraciones.filter(f.prueba).length
            : (f.estados || []).reduce((s, e) => s + n(e), 0));
    const nDe = (id) => cuantos(FILTROS.find(f => f.id === id));
    const s = (x, uno, varios) => `${x} ${x === 1 ? uno : varios}`;
    const vence = declaraciones.filter(d => !F29_CERRADO.has(d.estado) && d.vencimiento).map(d => d.vencimiento).sort()[0];
    const diasVence = vence ? diasHasta(vence) : null;
    const pendientes = [
        resumen.sinGenerar > 0 && {
            id: 'generar', texto: `${s(resumen.sinGenerar, 'cliente', 'clientes')} sin declaración de ${nombrePeriodo(periodo)}`,
            detalle: 'Hay que crearla para poder trabajarla.', boton: 'Comenzar el mes', primario: true, cargando: generando, onClick: generar,
        },
        tasasVis?.faltan > 0 && {
            id: 'ppm', urgente: true, texto: `${s(tasasVis.faltan, 'cliente', 'clientes')} sin tasa de PPM`,
            detalle: 'Su PPM sale en $0 hasta cargarla (código 115).', boton: 'Cargar tasas', onClick: () => setModal({ tipo: 'tasasPpm' }),
        },
        tasasVis?.porConfirmar > 0 && {
            id: 'ppm-sii', texto: `${s(tasasVis.porConfirmar, 'cliente usa', 'clientes usan')} la tasa de PPM del SII`,
            detalle: 'El F29 la tomó de la propuesta del SII; confírmala en la ficha para los meses que vienen.',
            boton: 'Revisar tasas', onClick: () => setModal({ tipo: 'tasasPpm' }),
        },
        faltaUtm && {
            id: 'utm', texto: `Falta la UTM de ${[!indicadores.anterior?.utm && nombrePeriodo(indicadores.anterior.periodo), !indicadores.actual?.utm && nombrePeriodo(periodo)].filter(Boolean).join(' y ')}`,
            detalle: `Sin ella el remanente no se reajusta.${esAdmin ? '' : ' Pídesela a un administrador.'}`,
            boton: esAdmin ? 'Cargar UTM' : null, onClick: () => setModal({ tipo: 'utm' }),
        },
        problemasVis.length > 0 && {
            id: 'claves', urgente: problemasVis.some(p => p.tipo === 'clave'),
            texto: `${s(problemasVis.length, 'cliente no se puede', 'clientes no se pueden')} extraer del SII`, detalle: resumenProblemas(problemasVis),
            lista: <ListaProblemasSii problemas={problemasVis} esAdmin={esAdmin} onArreglar={setClaveDe} onAbrir={(p) => setAbierto(p.id)} />,
        },
        nDe('atrasados') > 0 && {
            id: 'atrasados', texto: `${s(nDe('atrasados'), 'cliente', 'clientes')} con meses anteriores sin cerrar`,
            boton: 'Ver lista', onClick: () => ir({ filtro: 'atrasados' }),
        },
        nDe('alertas') > 0 && {
            id: 'alertas', texto: `${s(nDe('alertas'), 'declaración', 'declaraciones')} con alertas en sus cifras`,
            boton: 'Ver lista', onClick: () => ir({ filtro: 'alertas' }),
        },
    ].filter(Boolean);
    const etapas = [
        ['preparar', 'bg-slate-400', 'Faltan cifras o revisarlas antes de guardar en el SII.'],
        ['guardado', 'bg-slate-400', 'Guardadas en el SII; falta avisar al cliente.'],
        ['notificado', 'bg-slate-400', 'Avisados; falta que paguen.'],
        ['vencido', 'bg-red-500', 'Pasó la fecha de pago sin que se registrara.'],
        ['declarado', 'bg-emerald-600', 'Cerradas este mes.'],
        ...(n('no_declarar') ? [['no_declarar', 'bg-slate-300', 'Este mes no les corresponde declarar.']] : []),
    ].map(([id, tono, ayuda]) => ({ id, tono, ayuda, label: FILTROS.find(f => f.id === id).label, n: nDe(id), onClick: () => ir({ filtro: id }) }));

    return (
        <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className={`flex flex-col gap-2.5 ${soloResumen ? '' : 'h-full min-h-0'}`}>
            {!soloResumen && <Encabezado icono={FileText} titulo="IVA · F29"
                derecha={<div className="flex items-center gap-2 flex-wrap">
                    <SelectorVista valor={vista} onChange={setVista} nMeses={nMeses} />
                    <MenuMes periodo={periodo} onChange={setPeriodo} prefijo={vista === 'clientes' ? 'Hasta ' : 'F29 de '} />
                </div>} />}

            {extraccion && (extraccion.activo || extraccion.errores?.length > 0) && (
                // Los errores van ordenados en el Dashboard, no como lista roja acá.
                <BarraProgreso progreso={{ ...extraccion, errores: [] }} texto={extraccion.activo ? 'Extrayendo del SII con las claves de cada cliente…'
                    : `Extracción terminada: ${extraccion.exitos} listas, ${extraccion.fallidos} con error${extraccion.fallidos ? ' (están en el Dashboard)' : ''}`
                        + (extraccion.reutilizadas ? ` · ${extraccion.reutilizadas} sin entrar al SII (ya estaban descargadas)` : '')} />
            )}
            {procesoSii && !panelOculto && (
                <PanelProcesoSii progreso={procesoSii} onAbrir={(id) => setAbierto(id)} onCerrar={() => setPanelOculto(true)} />
            )}
            {avisos && (avisos.activo || avisos.errores?.length > 0) && (
                <BarraProgreso progreso={avisos} texto={avisos.activo ? `Enviando avisos${avisos.prueba ? ' de prueba' : ''}…`
                    : `Avisos: ${avisos.enviados} enviados, ${avisos.fallidos} fallidos`} />
            )}

            {soloResumen ? (
                <ResumenMes icono={FileText} titulo="IVA · F29" onAbrir={() => ir()} cargando={cargando} pendientes={pendientes} etapas={etapas}
                    actualizado={actualizado}
                    avance={{ cerradas: n('declarado'), total: declaraciones.length - n('no_declarar'), palabra: 'declaradas' }}
                    datos={[
                        vence && { label: 'Vence', valor: fechaCorta(vence), alerta: diasVence < 0, aviso: diasVence >= 0 && diasVence <= 3,
                            nota: diasVence < 0 ? `hace ${-diasVence} d` : diasVence === 0 ? 'hoy' : `en ${diasVence} d` },
                        { label: 'Por pagar', valor: clp(resumen.totalPagar) },
                    ].filter(Boolean)}
                    montos={montosDelMes}
                    ficha={empresaFiltro && declaraciones.length === 1
                        ? <FichaF29 d={declaraciones[0]} onAbrir={() => setAbierto(declaraciones[0].id)} /> : null}
                    responsables={porResponsable(declaraciones.filter(d => d.estado !== 'no_declarar'), d => d.estado === 'declarado')}
                    onResponsable={(id) => ir({ responsable: id })} />
            ) : (<>
            {/* Una sola fila: buscar, dos filtros y las acciones. */}
            <div className="barra-filtros flex flex-col md:flex-row md:items-center gap-2 flex-shrink-0 flex-wrap">
                <Buscador valor={busqueda} onChange={setBusqueda} />
                {vista === 'mes' && (
                    <div className="w-full md:w-56">
                        <ThemedSelect value={cond || 'ninguno'} onChange={(v) => setCond(v === 'ninguno' ? '' : v)}
                            options={[{ value: 'ninguno', label: 'Más filtros…' },
                                ...FILTROS.filter(f => !f.pestana && f.id !== 'preparar').map(f => ({ value: f.id, label: `${f.label} (${cuantos(f)})` }))]}
                            className={`h-9 border-[#efe8dd] text-[13px] rounded-lg ${cond ? 'bg-slate-900 text-white' : 'bg-white text-slate-700'}`} />
                    </div>
                )}
                <div className="w-full md:w-56">
                    <ThemedSelect value={responsable} onChange={setResponsable} options={opcionesResponsable}
                        className="h-9 bg-white border-[#efe8dd] text-[13px] text-slate-700 rounded-lg" />
                </div>
                <div className="entera fila-desliza flex items-center gap-2">
                {esAdmin && vista === 'mes' && (
                    <Boton onClick={() => setModal({ tipo: 'extraerTodas' })} disabled={procesoActivo} className="h-9"
                        title="Extrae del SII todos los clientes del mes que todavía no se avisan">
                        <DownloadCloud size={14} /> Extraer todas
                    </Boton>
                )}
                {vista === 'mes' && <MenuColumnas columnas={MONTOS_F29} ocultas={ocultas} onAlternar={alternarColumna} onTodas={todasLasColumnas} />}
                <Boton onClick={exportar} title="Descargar la lista filtrada en CSV (abre en Excel)" className="h-9 w-9 !px-0"><Download size={14} /></Boton>
                <Boton onClick={() => { setCargando(true); cargar(); }} title="Recargar" className="h-9 w-9 !px-0"><RefreshCw size={14} /></Boton>
                </div>
            </div>

            {/* De qué empresa es lo que se ve. Sin esto, una lista de una fila
                parece un error. */}
            <AvisoEmpresaDeArriba alcance={alcance} className="-mt-1" />
            {empresaFiltro && !cargando && declaraciones.length === 0 && (
                <p className="text-[13px] text-slate-500 px-1">
                    {nombreArriba} no tiene declaración de {nombrePeriodo(periodo)}. Puede que no esté en la cartera de F29 (revisa su ficha tributaria).
                </p>
            )}

            {vista === 'mes' && declaraciones.length > 0 && (
                // PESTAÑAS DE ESTADO (15-12-2026): el camino del F29 de izquierda a
                // derecha, con cuántas hay en cada paso (con los filtros de arriba).
                <div className="flex items-center gap-1 flex-shrink-0 overflow-x-auto -mb-0.5" role="tablist" aria-label="Estado del F29">
                    {[...FILTROS.filter(f => f.pestana), ...(pestana === 'preparar' ? [FILTROS.find(f => f.id === 'preparar')] : [])]
                        .filter(f => f.id !== 'vencido' || enPestana(f) > 0 || pestana === 'vencido')
                        .map(f => {
                            const activa = pestana === f.id;
                            const cant = enPestana(f);
                            return (
                                <button key={f.id} type="button" role="tab" aria-selected={activa} onClick={() => setFiltro(f.id)}
                                    className={`h-8 px-3 rounded-lg text-[13px] whitespace-nowrap inline-flex items-center gap-1.5 transition-colors ${
                                        activa ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-white hover:text-slate-900'}`}>
                                    {f.id === 'vencido' && <span className="h-1.5 w-1.5 rounded-full bg-red-500" aria-hidden="true" />}
                                    {f.label}
                                    <span className={`text-[12px] tabular-nums ${activa ? 'text-white/70' : cant ? 'text-slate-400' : 'text-slate-300'}`}>{cant}</span>
                                </button>
                            );
                        })}
                    {cond && (
                        <button type="button" onClick={() => setCond('')} title="Quitar este filtro"
                            className="ml-1 h-7 px-2.5 rounded-full bg-slate-100 text-[12px] text-slate-700 hover:bg-slate-200 inline-flex items-center gap-1 whitespace-nowrap">
                            {FILTROS.find(f => f.id === cond)?.label} <X size={12} />
                        </button>
                    )}
                </div>
            )}

            {vista === 'clientes' ? (
                <VistaMensual meses={matriz?.meses || []} cargando={cargandoMatriz && !matriz}
                    filas={(matriz?.filas || []).filter(f => (!empresaFiltro || f.empresaId === empresaFiltro) && (responsable === 'todos'
                        || (f.responsableId || '') === (responsable === 'sin' ? '' : responsable)))}
                    estados={ESTADO_F29} cerrados={F29_CERRADO} busqueda={busqueda}
                    nMeses={nMeses} onMeses={setNMeses} onExportar={exportarMatriz}
                    onAbrir={(c) => setAbierto(c.id)} />
            ) : (<>

            {elegidas.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 bg-slate-900 text-white rounded-xl px-4 py-2.5 shadow-sm flex-shrink-0">
                    <span className="text-[13px] mr-1"><span className="font-semibold tabular-nums">{elegidas.length}</span> seleccionada{elegidas.length === 1 ? '' : 's'}</span>
                    <AvisoSeleccionarTodas marcadasPagina={todasMarcadas} totalFiltradas={filtradas.length} elegidas={elegidas.length}
                        onTodas={() => setSeleccion(new Set(filtradas.map(d => d.id)))} />
                    {esAdmin && elegidas.some(d => INICIABLES.includes(d.estado)) && (
                        <button onClick={() => setModal({ tipo: 'iniciar_sii' })} disabled={procesoActivo}
                            title="Todo en uno: extrae compras, ventas y honorarios del SII, genera el F29, lo deja guardado en el SII si todo coincide y lo marca «Guardado» en la app. Solo envía la declaración sin movimiento cuando el SII no tiene información y todo está en $0."
                            className="flex items-center gap-1.5 text-[12px] px-3 py-1.5 rounded-lg bg-emerald-500 text-white hover:bg-emerald-400 font-semibold disabled:opacity-40">
                            <Play size={14} /> Flujo completo: extraer del SII y generar F29 ({elegidas.filter(d => INICIABLES.includes(d.estado)).length})
                        </button>
                    )}
                    {esAdmin && elegidas.some(d => INICIABLES.includes(d.estado)) && (
                        <button onClick={() => setModal({ tipo: 'iniciar_sii', soloF29: true })} disabled={procesoActivo}
                            title="Entra directo a «Declarar y Pagar F29» con lo que ya está en la app (no vuelve a bajar compras, ventas ni honorarios). Guarda el borrador si todo coincide. Solo envía la declaración sin movimiento cuando el SII no tiene información y todo está en $0."
                            className="flex items-center gap-1.5 text-[12px] px-3 py-1.5 rounded-lg bg-white text-slate-900 hover:bg-slate-100 font-medium disabled:opacity-40">
                            <Play size={14} /> Solo F29 en el SII ({elegidas.filter(d => INICIABLES.includes(d.estado)).length})
                        </button>
                    )}
                    {esAdmin && (
                        <button onClick={() => extraer(elegidas)} title="Solo baja compras, ventas y honorarios del SII. No entra a la propuesta." disabled={procesoActivo}
                            className="flex items-center gap-1.5 text-[12px] px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 disabled:opacity-40">
                            <DownloadCloud size={14} /> Solo extraer
                        </button>
                    )}
                    {porComenzar > 0 && (
                        <button onClick={() => comenzarVarias(elegidas)} disabled={!!comenzando}
                            title="A mano, sin el SII: recalcula con lo que ya está en la app y te deja como responsable."
                            className="flex items-center gap-1.5 text-[12px] px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 disabled:opacity-60">
                            <Play size={14} /> {comenzando ? 'Comenzando…' : `Comenzar proceso (${porComenzar})`}
                        </button>
                    )}
                    {listosParaGuardar > 0 && (
                        <button onClick={() => setModal({ tipo: 'guardado' })}
                            title="A mano, sin el SII: úsalo solo si alguien ya guardó el borrador en el SII. El flujo completo lo marca solo."
                            className="flex items-center gap-1.5 text-[12px] px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20">
                            <CheckCheck size={14} /> Marcar guardadas en el SII ({listosParaGuardar})
                        </button>
                    )}
                    {porDeclarar > 0 && (
                        <button onClick={() => pedirDeclarar(elegidas)}
                            className="flex items-center gap-1.5 text-[12px] px-3 py-1.5 rounded-lg bg-white text-slate-900 hover:bg-slate-100 font-medium">
                            <CheckCircle2 size={14} /> Marcar declaradas ({porDeclarar})
                        </button>
                    )}
                    <button onClick={() => abrirAviso('disponible', elegidas)} disabled={procesoActivo}
                        title="Correo al cliente con el monto a pagar (solo guardadas con impuesto). Antes muestra la vista previa."
                        className="flex items-center gap-1.5 text-[12px] px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 disabled:opacity-40">
                        <Send size={14} /> Avisar «disponible para pago»
                    </button>
                    <button onClick={() => abrirAviso('declarado', elegidas)} disabled={procesoActivo}
                        title="Correo al cliente: su F29 quedó declarado. Antes muestra la vista previa."
                        className="flex items-center gap-1.5 text-[12px] px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 disabled:opacity-40">
                        <Send size={14} /> Avisar «declarado»
                    </button>
                    <button onClick={() => setSeleccion(new Set())} className="ml-auto text-[12px] text-white/70 hover:text-white">Quitar selección</button>
                </div>
            )}

            <div className="flex-1 min-h-0 flex flex-col rounded-xl border border-[#efe8dd] bg-white shadow-sm overflow-hidden">
                {cargando ? (
                    <FilasCargando columnas={10} />
                ) : (
                    <>
                        <div className="flex-1 min-h-0 overflow-auto">
                            <table className="tarjetas w-full text-left border-collapse" style={{ minWidth: 900 + columnas.length * 110 }}>
                                <thead className="bg-slate-50 sticky top-0 z-20">
                                    <tr className="border-b border-[#efe8dd] text-[12px] text-slate-500">
                                        {/* Casilla y cliente quedan fijos a la izquierda: con
                                            las cifras la tabla es ancha y sin el nombre a la
                                            vista no se sabe de quién es cada número. */}
                                        <th className="pl-4 pr-2 py-2.5 w-10 sticky left-0 z-10 bg-slate-50">
                                            <input type="checkbox" checked={todasMarcadas} onChange={alternarTodas} disabled={!visibles.length}
                                                className="h-4 w-4 accent-slate-900 align-middle" aria-label="Seleccionar todas" />
                                        </th>
                                        <ColumnaOrden campo="razonSocial" orden={orden} onOrden={setOrden}
                                            className="sticky left-10 z-10 bg-slate-50 min-w-[240px] border-r border-[#efe8dd]">Cliente / Empresa</ColumnaOrden>
                                        <th className="px-3 py-2.5 font-medium">Responsable</th>
                                        {/* Estado y vencimiento junto al nombre (15-12-2026): antes
                                            quedaban al final y había que correr la tabla para verlos. */}
                                        <th className="px-3 py-2.5 font-medium">Estado</th>
                                        <ColumnaOrden campo="vencimiento" orden={orden} onOrden={setOrden}>Vence</ColumnaOrden>
                                        {columnas.map(m => (
                                            <ColumnaOrden key={m.campo} campo={m.campo} orden={orden} onOrden={setOrden} derecha
                                                className="text-right whitespace-nowrap">
                                                <TituloCifra col={m} />
                                            </ColumnaOrden>
                                        ))}
                                        {/* El impuesto queda fijo a la derecha, junto a las acciones:
                                            es la cifra que se mira siempre. */}
                                        <ColumnaOrden campo="totalPagar" orden={orden} onOrden={setOrden} derecha
                                            className="text-right whitespace-nowrap sticky z-10 bg-slate-50 border-l border-[#efe8dd]" style={{ right: ANCHO_ACCIONES }}>{IMPUESTO.label}</ColumnaOrden>
                                        <th className="pl-3 pr-4 py-2.5 font-medium text-right sticky right-0 z-10 bg-slate-50" style={{ width: ANCHO_ACCIONES, minWidth: ANCHO_ACCIONES }}>Acciones</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {visibles.map(d => {
                                        const alertas = d.alertas || [];
                                        const errores = alertas.filter(a => a.nivel === 'error').length;
                                        const plazo = textoPlazo(d);
                                        const paso = proximoPaso(d);
                                        const puedeExtraer = esAdmin && ['pendiente', 'datos_listos', 'guardado'].includes(d.estado);
                                        const avisable = aptaParaAviso(d, 'disponible') ? 'disponible' : aptaParaAviso(d, 'declarado') ? 'declarado' : null;
                                        const sinCifras = !tieneCifras(d);
                                        return (
                                            <tr key={d.id} onClick={() => setAbierto(d.id)}
                                                className={`group border-b border-[#f5f0e8] last:border-0 cursor-pointer ${seleccion.has(d.id) ? 'bg-slate-50' : 'bg-white hover:bg-slate-50'}`}>
                                                <td className={`pl-4 pr-2 py-3 sticky left-0 z-[1] bg-inherit ${franja(F29_CERRADO.has(d.estado), diasHasta(d.vencimiento))}`} onClick={(e) => e.stopPropagation()}>
                                                    <input type="checkbox" checked={seleccion.has(d.id)} onChange={() => alternar(d.id)}
                                                        className="h-4 w-4 accent-slate-900 align-middle" aria-label={`Seleccionar ${d.razonSocial}`} />
                                                </td>
                                                <td className="px-3 py-3 max-w-[300px] sticky left-10 z-[1] bg-inherit border-r border-[#f5f0e8]">
                                                    <span className="flex items-center gap-1.5 min-w-0">
                                                        <span className="text-[13px] font-medium text-slate-900 truncate" title={d.razonSocial}>{d.razonSocial}</span>
                                                        {alertas.length > 0 && (
                                                            <span title={alertas.map(a => a.texto).join('\n')} className="shrink-0 inline-flex">
                                                                <AlertCircle size={14} className={`shrink-0 ${errores ? 'text-red-500' : 'text-amber-500'}`} />
                                                            </span>
                                                        )}
                                                    </span>
                                                    <span className="block text-[12px] text-slate-500 tabular-nums">
                                                        {d.rut || 'Sin RUT'}
                                                        {d.sinMovimiento && <span className="text-slate-400"> · sin movimiento</span>}
                                                        {d.moroso && <span className="text-amber-700"> · honorarios impagos</span>}
                                                        {(d.periodosPendientes || []).length > 0 && (
                                                            <> · <MesesPendientes periodos={d.periodosPendientes} onClick={() => setVista('clientes')} /></>
                                                        )}
                                                    </span>
                                                </td>
                                                <td className="px-3 py-3 max-w-[150px]"><Persona nombre={d.responsableNombre} corto /></td>
                                                <td className="px-3 py-3 whitespace-nowrap"><EtiquetaEstado info={ESTADO_F29[d.estado]} /></td>
                                                <td className="px-3 py-3 whitespace-nowrap">
                                                    <span className="block text-[13px] text-slate-700">{fechaCorta(d.vencimiento)}</span>
                                                    {plazo && <span className={`block text-xs ${plazo.c}`}>{plazo.t}</span>}
                                                </td>
                                                {columnas.map(m => (
                                                    <td key={m.campo} className="px-3 py-3 text-right text-[13px] tabular-nums text-slate-700 whitespace-nowrap">
                                                        <CeldaMonto col={m} fila={d} sinCifras={sinCifras} />
                                                    </td>
                                                ))}
                                                <td className="px-3 py-3 text-right text-[14px] font-semibold tabular-nums text-slate-900 whitespace-nowrap sticky z-[1] bg-inherit border-l border-[#f5f0e8]"
                                                    style={{ right: ANCHO_ACCIONES }} title={desgloseImpuesto(d)}>
                                                    {sinCifras && !Number(d.totalPagar) ? <span className="font-normal text-slate-300">—</span> : clp(d.totalPagar)}
                                                    {Number(d.ivaPagar) > 0 && <span className="block text-xs font-normal text-slate-500">IVA {clp(d.ivaPagar)}</span>}
                                                </td>
                                                <td className="pl-3 pr-4 py-3 sticky right-0 z-[1] bg-inherit" style={{ width: ANCHO_ACCIONES, minWidth: ANCHO_ACCIONES }} onClick={(e) => e.stopPropagation()}>
                                                    <div className="flex items-center justify-end gap-1.5">
                                                        <button onClick={() => ejecutarPaso(d)} disabled={comenzando === d.id}
                                                            className={`h-8 px-3 disabled:opacity-60 rounded-lg text-[12px] font-medium whitespace-nowrap transition-colors ${
                                                                paso.primario ? 'bg-emerald-600 text-white hover:bg-emerald-700' : 'border border-[#efe8dd] bg-white text-slate-700 hover:bg-slate-50'}`}>
                                                            {comenzando === d.id ? 'Comenzando…' : paso.t}
                                                        </button>
                                                        <DropdownMenu>
                                                            <DropdownMenuTrigger asChild>
                                                                <button aria-label="Más acciones"
                                                                    className="h-8 w-8 rounded-lg text-slate-400 hover:text-slate-800 hover:bg-slate-100 flex items-center justify-center">
                                                                    <MoreHorizontal size={16} />
                                                                </button>
                                                            </DropdownMenuTrigger>
                                                            <DropdownMenuContent align="end" className="bg-white border-slate-200 w-52">
                                                                <DropdownMenuItem className={accionMenu} onSelect={() => setAbierto(d.id)}>
                                                                    <FileText size={14} /> Abrir detalle
                                                                </DropdownMenuItem>
                                                                {['guardado', 'notificado', 'vencido'].includes(d.estado) && (
                                                                    <DropdownMenuItem className={accionMenu} onSelect={() => pedirDeclarar([d])}>
                                                                        <CheckCircle2 size={14} /> Marcar declarado
                                                                    </DropdownMenuItem>
                                                                )}
                                                                {avisable && (
                                                                    <DropdownMenuItem className={accionMenu} onSelect={() => abrirAviso(avisable, [d])}>
                                                                        <Send size={14} /> {avisable === 'disponible' ? 'Avisar «disponible»' : 'Avisar «declarado»'}
                                                                    </DropdownMenuItem>
                                                                )}
                                                                {puedeExtraer && (
                                                                    <>
                                                                        <DropdownMenuSeparator />
                                                                        <DropdownMenuItem className={accionMenu} disabled={procesoActivo} onSelect={() => extraer([d])}>
                                                                            <DownloadCloud size={14} /> Extraer del SII
                                                                        </DropdownMenuItem>
                                                                    </>
                                                                )}
                                                            </DropdownMenuContent>
                                                        </DropdownMenu>
                                                    </div>
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                                {/* TOTALES AL PIE (14-12-2026): como la última fila de la
                                    planilla. Suma TODO lo filtrado, no solo esta página. */}
                                {filtradas.length > 0 && (
                                    <tfoot className="sticky bottom-0 z-20">
                                        <tr className="bg-slate-50 border-t border-[#efe8dd] text-[13px] tabular-nums">
                                            <td className="sticky left-0 z-10 bg-slate-50" />
                                            <td className="px-3 py-2.5 sticky left-10 z-10 bg-slate-50 border-r border-[#efe8dd] text-[12px] text-slate-600 whitespace-nowrap">
                                                Total de {filtradas.length} {filtradas.length === 1 ? 'cliente' : 'clientes'}{filtradas.length > visibles.length ? ' (todas las páginas)' : ''}
                                            </td>
                                            <td />
                                            <td colSpan={2} />
                                            {columnas.map(m => (
                                                <td key={m.campo} className="px-3 py-2.5 text-right font-semibold text-slate-900 whitespace-nowrap">
                                                    {m.campo === 'ppmAcumulado' ? <span className="font-normal text-slate-400">—</span> : formato(m, sumar(m, filtradas))}
                                                </td>
                                            ))}
                                            <td className="px-3 py-2.5 text-right font-semibold text-slate-900 whitespace-nowrap sticky z-10 bg-slate-50 border-l border-[#efe8dd]"
                                                style={{ right: ANCHO_ACCIONES }}>{clp(sumar(IMPUESTO, filtradas))}</td>
                                            <td className="sticky right-0 z-10 bg-slate-50" />
                                        </tr>
                                    </tfoot>
                                )}
                            </table>
                            {!declaraciones.length && (
                                <Vacio icono={FileText} titulo={`No hay declaraciones de ${nombrePeriodo(periodo)}.`}
                                    texto="Crea la declaración de cada cliente de la cartera con F29 para este mes y empieza a trabajarlas.">
                                    <Boton primario onClick={generar} cargando={generando} className="h-9 px-4">
                                        {!generando && <Play size={15} />} Comenzar proceso del mes
                                    </Boton>
                                </Vacio>
                            )}
                            {declaraciones.length > 0 && !filtradas.length && (
                                <Vacio icono={Search} titulo="Nada con estos filtros." texto="Prueba con otro estado, responsable o búsqueda.">
                                    <Boton onClick={() => ir({ q: '' })} className="h-9 px-4">Limpiar filtros</Boton>
                                </Vacio>
                            )}
                        </div>
                        <Paginacion total={filtradas.length} pagina={pagina} porPagina={porPagina}
                            onPagina={setPagina} onPorPagina={setPorPagina} />
                    </>
                )}
            </div>
            </>)}
            </>)}

            {abierto && (
                <DetalleF29 key={abierto} id={abierto} equipo={equipo} esAdmin={esAdmin} onIr={(id) => { setPedirComenzar(false); setAbierto(id); }}
                    pedirComenzar={pedirComenzar} problema={problemas.find(p => p.id === abierto) || null}
                    onCerrar={() => { setPedirComenzar(false); setAbierto(null); }}
                    onCambio={() => { cargar(); cargarProblemas(); cargarTasas(); if (vista === 'clientes') cargarMatriz(); }} />
            )}
            {modal?.tipo === 'aviso' && (
                <ModalAviso titulo={modal.aviso === 'disponible' ? 'Avisar «F29 disponible para pago»' : 'Avisar «F29 declarado»'}
                    cantidad={modal.ids.length} sinCorreo={modal.sinCorreo} vista={modal.vista}
                    onEnviar={enviarAvisos} onCerrar={() => setModal(null)} />
            )}
            {modal?.tipo === 'iniciar_sii' && (
                <ModalIniciarSii elegidas={elegidas} periodo={periodo} cargando={iniciandoSii} soloF29={modal.soloF29 === true}
                    onConfirmar={(l) => iniciarEnSii(l, { soloF29: modal.soloF29 === true })} onCerrar={() => setModal(null)} />
            )}
            {modal?.tipo === 'guardado' && (
                <ModalEstado titulo="Marcar guardadas en el SII" subtitulo={`${listosParaGuardar} declaración(es) con datos listos`}
                    pideMotivo={false} textoBoton="Marcar guardadas" onConfirmar={marcarGuardadas} onCerrar={() => setModal(null)} />
            )}
            {modal?.tipo === 'declarar' && (
                <ModalEstado titulo="Marcar como declarado" subtitulo={modal.nombre}
                    pideMotivo={false} pidePago={modal.pidePago} minFecha={`${periodo}-01`}
                    nota={modal.pidePago ? null : 'No tienen impuesto a pagar: quedan declaradas sin fecha de pago.'}
                    textoBoton="Marcar declarado"
                    onConfirmar={declarar} onCerrar={() => setModal(null)} />
            )}
            {modal?.tipo === 'extraerTodas' && (() => {
                const aptas = declaraciones.filter(d => ['pendiente', 'datos_listos', 'guardado'].includes(d.estado));
                const sinDatos = new Set(problemas.filter(p => p.origen === 'ficha').map(p => p.id));
                const conDatos = aptas.filter(d => !sinDatos.has(d.id));
                const saltadas = aptas.length - conDatos.length;
                // Las que ya se bajaron del SII después de cerrar el mes (desde
                // Contabilidad o desde aquí) no vuelven a entrar al SII (17-11-2026).
                const [pa, pm] = periodo.split('-').map(Number);
                const cierre = new Date(pa, pm, 1);
                const yaBajadas = conDatos.filter(d => d.extraidoAt && new Date(d.extraidoAt) >= cierre).length;
                const alSii = conDatos.length - yaBajadas;
                return (
                    <Modal titulo={`Extraer del SII · F29 de ${nombrePeriodo(periodo)}`} subtitulo="Cada cliente con sus propias claves"
                        onCerrar={() => setModal(null)}
                        pie={<>
                            <Boton onClick={() => setModal(null)}>Cancelar</Boton>
                            <Boton primario disabled={!conDatos.length} onClick={() => extraer(conDatos)}>
                                <DownloadCloud size={14} /> Extraer {conDatos.length}
                            </Boton>
                        </>}>
                        <p className="text-[13px] text-slate-700">
                            Se van a extraer <strong>{conDatos.length}</strong> de {declaraciones.length} clientes.
                            Las ya avisadas o declaradas no se tocan.
                        </p>
                        {saltadas > 0 && (
                            <p className="text-[12px] text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-3 py-2">
                                Se saltan <strong>{saltadas}</strong> que no tienen la clave del SII de la empresa:
                                fallarían igual. Están en el Dashboard, en «Por resolver», con el botón para completarlas.
                            </p>
                        )}
                        {yaBajadas > 0 && (
                            <p className="text-[12px] text-sky-900 bg-sky-50 border border-sky-200 rounded-md px-3 py-2">
                                <strong>{yaBajadas}</strong> ya se descargaron del SII después de cerrar {nombrePeriodo(periodo)}
                                (desde Contabilidad o desde aquí): no se vuelve a entrar, solo se recalculan con esos documentos.
                                Para bajar una de nuevo, usa «Extraer del SII» en su detalle.
                            </p>
                        )}
                        <p className="text-[12px] text-slate-500">
                            El robot entra al SII de a un cliente: {alSii > 0
                                ? <>calcula cerca de un minuto por cliente ({alSii} {alSii === 1 ? 'entra' : 'entran'} al SII).</>
                                : <>esta vez ninguna necesita entrar.</>} Puedes seguir trabajando;
                            al terminar, el Dashboard dice cuáles tuvieron la clave rechazada.
                        </p>
                    </Modal>
                );
            })()}
            {claveDe && (
                <ModalClaveSii sid={sid} problema={claveDe} puedeReextraer={!procesoActivo}
                    onCerrar={() => setClaveDe(null)}
                    onGuardado={async ({ reextraer }) => {
                        setClaveDe(null);
                        await cargarProblemas();
                        if (reextraer) {
                            const d = declaraciones.find(x => x.id === claveDe.id);
                            if (d) await extraer([d]);
                        }
                    }} />
            )}
            {modal?.tipo === 'tasasPpm' && tasasPpm && (
                <ModalTasasPpm sid={sid} periodo={periodo} clientes={tasasVis.clientes || []}
                    onCerrar={() => setModal(null)}
                    onGuardado={async () => { setModal(null); await Promise.all([cargar(), cargarTasas()]); }} />
            )}
            {modal?.tipo === 'utm' && indicadores && (
                <ModalUtm indicadores={indicadores} onGuardar={guardarUtm} onCerrar={() => setModal(null)} />
            )}
        </motion.div>
    );
};

export default IvaMensual;
