// =====================================================================
// PREVIRED DEL MES · 20-10-2026 (rediseño 22-10-2026)
// ---------------------------------------------------------------------
// Mismo diseño que el IVA. La retroalimentación del 22-10 pidió ver, por
// cliente, la LISTA DE CONTROL del mes:
//
//   liquidaciones del mes · carga a Previred · cliente notificado ·
//   estado de la declaración · postergación de pago (DNP) · meses pendientes
//
// Cada una es una columna que se lee como ✓ o como lo que falta, y cada
// fila trae su próximo paso como botón («Comenzar proceso» incluido).
// La vista «Por cliente» muestra los últimos 6 meses de cada uno.
// =====================================================================
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
    Search, RefreshCw, Download, Send, KeyRound, Plus, Users, Upload, CheckCircle2,
    MoreHorizontal, Play, Circle, PauseCircle, FileText,
} from 'lucide-react';
import { useAuth } from '@/hooks/useAuth.jsx';
import { useEmpresaDeArriba } from '@/hooks/useEmpresaDeArriba';
import AvisoEmpresaDeArriba from '@/components/ui/AvisoEmpresaDeArriba';
import { toast } from '@/components/ui/use-toast';
import { useEmpresasLista } from '@/hooks/useEmpresasLista';
import {
    DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu';
import { ESTADO_PREVIRED, PREVIRED_CERRADO, periodoQueToca, periodoValido, nombrePeriodo, diasHasta, sumarMesesPeriodo } from '@/lib/declaraciones';
import {
    useColumnas, MenuColumnas, CeldaMonto, TituloCifra, sumar, formato, Buscador, calzaBusqueda, franja,
    AvisoSeleccionarTodas, compararMeses, Variacion,
} from './tablaCifras';
import {
    listarPreviredApi, generarPreviredApi, crearPlanillaApi, avisarPreviredApi, progresoAvisosPreviredApi, leerOFallar,
    comenzarPreviredApi, mesesPreviredApi, estadoMasivoPreviredApi,
} from '@/services/declaracionesService';
import { descargarCsv } from '@/services/rrhhReportes';
import {
    clp, fechaCorta, claveCamel, Boton, ModalAviso, ModalEstado, BarraProgreso, Modal, Campo, inputCls,
    Encabezado, EtiquetaEstado, MenuMes, Paginacion, Vacio,
    MesesPendientes, VistaMensual, SelectorVista, ColumnaOrden, ordenar, FilasCargando, useRecordado,
} from './comunes';
import { useNavigate } from 'react-router-dom';
import { ThemedSelect } from '@/components/ui/ThemedSelect';
import { ResumenMes, vistaYFiltro, porResponsable } from './ResumenMes';
import DetallePrevired from './DetallePrevired';

// LAS CIFRAS DE LA PLANILLA EN COLUMNAS (14-12-2026), igual que el F29: lo que
// se paga a cada institución, más la renta imponible y la asignación familiar.
// AFP incluye el SIS (lo paga el empleador, pero va en la misma cotización).
const tot = (k) => (p) => p.totales?.[k];
export const MONTOS_PREVIRED = [
    { campo: 'trabajadores', label: 'Trab.', corto: 'Trabajadores', conteo: true, ayuda: 'Trabajadores en la planilla' },
    { campo: 'rentaImponible', label: 'Renta imponible', ayuda: 'Suma de la renta imponible de los trabajadores' },
    { campo: 'afp', label: 'AFP', valor: tot('afp'), ayuda: 'Cotización obligatoria de AFP más el SIS' },
    { campo: 'salud', label: 'Salud', valor: tot('salud'), ayuda: 'Fonasa o isapre' },
    { campo: 'afc', label: 'Cesantía', corto: 'Seguro de cesantía', valor: tot('afc'), ayuda: 'Seguro de cesantía: aporte del trabajador y del empleador' },
    { campo: 'mutual', label: 'Mutual / ISL', valor: tot('mutual'), ayuda: 'Seguro de accidentes del trabajo' },
    { campo: 'ccaf', label: 'CCAF', valor: tot('ccaf'), ayuda: 'Caja de compensación' },
    { campo: 'ips', label: 'IPS', valor: tot('ips'), ayuda: 'Instituto de Previsión Social (ex INP)' },
    { campo: 'asignacionFamiliar', label: 'Asig. familiar', corto: 'Asignación familiar', ayuda: 'Asignación familiar pagada a los trabajadores' },
];
const TOTAL = { campo: 'totalPagar', label: 'Total a pagar' };
const COL_POR_CAMPO = Object.fromEntries([TOTAL, ...MONTOS_PREVIRED].map(c => [c.campo, c]));
const tieneCifras = (p) => p.estado !== 'sin_trabajadores' && Number(p.trabajadores) > 0 && p.estado !== 'pendiente';
const liqSinAprobar = (p) => Number(p.liqVigentes) > 0 && (Number(p.liqAprobadas) || 0) < Number(p.liqVigentes);

// Los filtros por estado usan `estados`; los demás, `prueba` (14-12-2026: se
// sumaron errores, clave, liquidaciones y movimientos de personal).
const FILTROS = [
    { id: 'todos', label: 'Todas' },
    { id: 'preparar', label: 'Por preparar', estados: ['pendiente', 'datos_listos'] },
    { id: 'validada', label: 'Por cargar', estados: ['validada'] },
    { id: 'cargada', label: 'Por avisar', estados: ['cargada'] },
    { id: 'notificada', label: 'Esperando pago', estados: ['notificada'] },
    { id: 'dnp', label: 'Con DNP', estados: ['dnp'] },
    { id: 'vencida', label: 'Vencidas', estados: ['vencida'] },
    { id: 'pagada', label: 'Pagadas', estados: ['pagada'] },
    { id: 'sin_trabajadores', label: 'Sin trabajadores', estados: ['sin_trabajadores'] },
    { id: 'atrasados', label: 'Con meses sin cerrar', prueba: p => (p.periodosPendientes || []).length > 0 },
    // Solo antes de cargarla: después, un error viejo ya no frena nada.
    { id: 'errores', label: 'Con errores', prueba: p => Number(p.errores) > 0 && !yaPaso(p, 'cargada') },
    { id: 'liquidaciones', label: 'Liquidaciones sin aprobar', prueba: liqSinAprobar },
    { id: 'sin_clave', label: 'Sin clave de Previred', prueba: p => !p.tieneClave && !PREVIRED_CERRADO.has(p.estado) },
    { id: 'movimientos', label: 'Con movimientos de personal', prueba: p => Number(p.movimientos) > 0 },
];

const ORDEN = { pendiente: 0, sin_trabajadores: 0, datos_listos: 1, validada: 2, cargada: 3, notificada: 4, dnp: 4, vencida: 4, pagada: 5 };
const yaPaso = (p, estado) => (ORDEN[p.estado] ?? 0) >= ORDEN[estado];

// Una casilla de la lista de control: ✓ con su texto, o lo que falta.
const Paso = ({ ok, texto, falta, alerta }) => (
    ok ? (
        <span className="inline-flex items-center gap-1.5 text-[12px] text-emerald-700 whitespace-nowrap">
            <CheckCircle2 size={15} className="shrink-0" /> {texto}
        </span>
    ) : (
        <span className={`inline-flex items-center gap-1.5 text-[12px] whitespace-nowrap ${alerta ? 'text-red-600' : 'text-slate-400'}`}>
            <Circle size={14} className="shrink-0" /> {falta}
        </span>
    )
);

const liquidaciones = (p) => {
    const vig = Number(p.liqVigentes) || 0;
    const apr = Number(p.liqAprobadas) || 0;
    if (!vig && Number(p.trabajadores) > 0) return { ok: true, texto: 'Carga manual' };
    if (!vig) return { ok: false, falta: 'Sin trabajadores' };
    if (apr >= vig) return { ok: true, texto: `${apr} de ${vig} ok` };
    return { ok: false, falta: `${apr} de ${vig} aprobadas`, alerta: apr < vig };
};

const proximoPaso = (p) => {
    switch (p.estado) {
        case 'pendiente': return { t: 'Comenzar', accion: 'comenzar' };
        case 'datos_listos': return { t: Number(p.errores) > 0 ? 'Corregir errores' : 'Validar', accion: 'detalle' };
        case 'validada': return { t: 'Cargar en Previred', accion: 'detalle', primario: true };
        case 'cargada': return { t: 'Avisar al cliente', accion: 'avisar', primario: true };
        case 'notificada': return { t: 'Marcar pagada', accion: 'pagar' };
        case 'dnp': return { t: 'Marcar pagada', accion: 'pagar' };
        case 'vencida': return { t: 'Marcar pagada', accion: 'pagar', primario: true };
        default: return { t: 'Ver', accion: 'detalle' };
    }
};

/** `resumen`: solo su columna del Dashboard (con las mismas ventanas para resolver). */
const PreviredMensual = ({ resumen: soloResumen = false }) => {
    const { user, setSelectedCompany } = useAuth();
    // LA EMPRESA DE ARRIBA MANDA (10-12-2026): igual que en IVA · F29.
    const alcance = useEmpresaDeArriba();
    const { empresaFiltro } = alcance;
    const navigate = useNavigate();
    const sid = user?.sessionId;
    const [params, setParams] = useSearchParams();
    const periodo = periodoValido(params.get('periodo')) || periodoQueToca();
    const setPeriodo = (p) => { const n = new URLSearchParams(params); n.set('periodo', p); setParams(n, { replace: true }); };
    const { empresas } = useEmpresasLista();

    const [datos, setDatos] = useState(null);
    const [cargando, setCargando] = useState(true);
    const { vista, filtro, responsable, orden, busqueda, ir, setVista, setFiltro, setResponsable, setOrden, setBusqueda } = vistaYFiltro(params, setParams, FILTROS, 'previred');
    const [columnas, ocultas, alternarColumna, todasLasColumnas] = useColumnas('previred_columnas_ocultas', MONTOS_PREVIRED);
    const [actualizado, setActualizado] = useState(null);
    const [seleccion, setSeleccion] = useState(() => new Set());
    const [abierto, setAbierto] = useState(null);
    const [generando, setGenerando] = useState(false);
    const [modal, setModal] = useState(null);
    const [avisos, setAvisos] = useState(null);
    const [pagina, setPagina] = useState(1);
    const [porPagina, setPorPagina] = useRecordado('previred_por_pagina', 50);
    const [nMeses, setNMeses] = useRecordado('previred_vista_meses', 6);
    const [matriz, setMatriz] = useState(null);
    const [cargandoMatriz, setCargandoMatriz] = useState(false);
    const [comenzando, setComenzando] = useState(null);

    const cargar = useCallback(async () => {
        if (!sid) return;
        try { setDatos(await leerOFallar(listarPreviredApi(sid, periodo))); setActualizado(new Date()); }
        catch (e) { toast({ variant: 'destructive', title: 'No se pudo cargar el mes', description: e.message }); }
        finally { setCargando(false); }
    }, [sid, periodo]);
    useEffect(() => { setCargando(true); setSeleccion(new Set()); setPagina(1); cargar(); }, [cargar]);

    // El mes anterior, solo en el Dashboard: para la variación de cada cifra.
    const periodoAnterior = sumarMesesPeriodo(periodo, -1);
    const [anterior, setAnterior] = useState(null);
    useEffect(() => {
        if (!soloResumen || !sid) return;
        let vivo = true;
        leerOFallar(listarPreviredApi(sid, periodoAnterior)).then(d => { if (vivo) setAnterior(d); }).catch(() => { if (vivo) setAnterior(null); });
        return () => { vivo = false; };
    }, [soloResumen, sid, periodoAnterior]);

    const cargarMatriz = useCallback(async () => {
        if (!sid) return;
        setCargandoMatriz(true);
        try { setMatriz(await leerOFallar(mesesPreviredApi(sid, periodo, nMeses))); }
        catch (e) { toast({ variant: 'destructive', title: 'No se pudo cargar la vista por cliente', description: e.message }); }
        finally { setCargandoMatriz(false); }
    }, [sid, periodo, nMeses]);
    useEffect(() => { if (vista === 'clientes') cargarMatriz(); }, [vista, cargarMatriz]);

    const sondeo = useRef(null);
    useEffect(() => {
        let vivo = true;
        const tic = async () => {
            let activo = false;
            try {
                const r = await leerOFallar(progresoAvisosPreviredApi(sid));
                setAvisos(prev => { if (prev?.activo && r.progreso && !r.progreso.activo) cargar(); return r.progreso; });
                activo = !!r.progreso?.activo;
            } catch { /* */ }
            if (vivo) sondeo.current = setTimeout(tic, activo ? 3000 : 20000);
        };
        if (sid) tic();
        return () => { vivo = false; clearTimeout(sondeo.current); };
    }, [sid, cargar]);

    const planillas = useMemo(() => (datos?.planillas || [])
        .filter(p => !empresaFiltro || p.empresaId === empresaFiltro), [datos, empresaFiltro]);
    // Con una empresa, las cifras se recalculan sobre lo que se ve (misma regla
    // que el servidor).
    const resumen = useMemo(() => {
        if (!empresaFiltro) return datos?.resumen || {};
        const porEstado = {};
        let totalPagar = 0, trabajadores = 0;
        for (const p of planillas) {
            const k = claveCamel(p.estado);
            porEstado[k] = (porEstado[k] || 0) + 1;
            trabajadores += Number(p.trabajadores) || 0;
            if (!['pagada', 'sin_trabajadores'].includes(p.estado)) totalPagar += Number(p.totalPagar) || 0;
        }
        return { total: planillas.length, porEstado, totalPagar, trabajadores, sinGenerar: 0 };
    }, [datos, planillas, empresaFiltro]);
    const porEstado = resumen.porEstado || {};
    const n = (e) => porEstado[claveCamel(e)] || 0;

    const filtradas = useMemo(() => {
        const f = FILTROS.find(x => x.id === filtro);
        return planillas.filter(p => {
            if (f?.estados && !f.estados.includes(p.estado)) return false;
            if (f?.prueba && !f.prueba(p)) return false;
            if (responsable !== 'todos' && (p.responsableId || 'sin') !== responsable) return false;
            if (!calzaBusqueda(busqueda, { texto: `${p.razonSocial} ${p.rut || ''} ${p.responsableNombre || ''}`, rut: p.rut })) return false;
            return true;
        });
    }, [planillas, filtro, busqueda, responsable]);
    const ordenadas = useMemo(() => ordenar(filtradas, orden, (p, c) => (
        COL_POR_CAMPO[c] ? (Number(COL_POR_CAMPO[c].valor ? COL_POR_CAMPO[c].valor(p) : p[c]) || 0)
            : c === 'liq' ? (Number(p.liqAprobadas) || 0) - (Number(p.liqVigentes) || 0) : p[c])), [filtradas, orden]);
    useEffect(() => { setPagina(1); }, [filtro, busqueda, responsable, porPagina]);
    const visibles = ordenadas.slice((pagina - 1) * porPagina, pagina * porPagina);

    const elegidas = filtradas.filter(p => seleccion.has(p.id));
    const todasMarcadas = visibles.length > 0 && visibles.every(p => seleccion.has(p.id));
    const alternar = (id) => setSeleccion(prev => { const s = new Set(prev); if (s.has(id)) s.delete(id); else s.add(id); return s; });
    const alternarTodas = () => setSeleccion(prev => {
        const s = new Set(prev);
        if (todasMarcadas) visibles.forEach(p => s.delete(p.id)); else visibles.forEach(p => s.add(p.id));
        return s;
    });

    const generar = async () => {
        setGenerando(true);
        try { const d = await leerOFallar(generarPreviredApi(sid, periodo)); toast({ title: d.message }); await cargar(); }
        catch (e) { toast({ variant: 'destructive', title: 'No se pudo generar', description: e.message }); }
        finally { setGenerando(false); }
    };

    const crear = async (empresaId) => {
        try {
            const d = await leerOFallar(crearPlanillaApi(sid, empresaId, periodo));
            setModal(null);
            await cargar();
            setAbierto(d.id);
        } catch (e) { toast({ variant: 'destructive', title: 'No se pudo crear', description: e.message }); }
    };

    const comenzar = async (p) => {
        setComenzando(p.id);
        try {
            const r = await leerOFallar(comenzarPreviredApi(sid, p.id));
            toast({
                title: 'Proceso comenzado',
                description: r.cargadas ? `${r.cargadas} trabajador(es) cargados desde las liquidaciones aprobadas.`
                    : 'No hay liquidaciones aprobadas de este mes: apruébalas en Remuneraciones o agrega los trabajadores a mano.',
            });
            await cargar();
            setAbierto(p.id);
        } catch (e) {
            toast({ variant: 'destructive', title: 'No se pudo comenzar', description: e.message });
        } finally { setComenzando(null); }
    };

    const abrirAviso = (lista) => {
        const aptas = lista.filter(p => ['cargada', 'notificada', 'vencida', 'dnp'].includes(p.estado));
        if (!aptas.length) { toast({ title: 'Nada que avisar', description: 'Se avisa una planilla ya cargada en Previred.' }); return; }
        setModal({ tipo: 'aviso', ids: aptas.map(p => p.id), sinCorreo: aptas.filter(p => !(p.correos || []).length).length });
    };
    const enviar = async ({ prueba, correoPrueba }) => {
        try {
            const d = await leerOFallar(avisarPreviredApi(sid, { ids: modal.ids, prueba, correoPrueba }));
            setAvisos(d.progreso); setModal(null);
            if (!prueba) setSeleccion(new Set());
            toast({ title: prueba ? 'Prueba en camino' : `Enviando ${d.total} aviso(s)` });
        } catch (e) { toast({ variant: 'destructive', title: 'No se pudo enviar', description: e.message }); }
    };

    // Cambios de estado en lote: cargadas, pagadas o declaradas sin pago.
    const ESTADO_LOTE = {
        cargada: { titulo: 'Marcar cargadas en Previred', boton: 'Marcar cargadas', desde: ['validada'], pidePago: false, motivo: false },
        pagada: { titulo: 'Marcar pagadas', boton: 'Marcar pagadas', desde: ['cargada', 'notificada', 'dnp', 'vencida'], pidePago: true, motivo: false },
        dnp: { titulo: 'Declarar sin pago (DNP)', boton: 'Declarar sin pago', desde: ['cargada', 'notificada', 'vencida'], pidePago: false, motivo: false },
    };
    const pedirLote = (estado, lista) => {
        const cfg = ESTADO_LOTE[estado];
        const aptas = lista.filter(p => cfg.desde.includes(p.estado));
        if (!aptas.length) { toast({ title: 'Nada que cambiar', description: `${cfg.titulo}: ninguna elegida está en el paso que corresponde.` }); return; }
        setModal({ tipo: 'lote', estado, ids: aptas.map(p => p.id), nombre: aptas.length === 1 ? aptas[0].razonSocial : `${aptas.length} planillas` });
    };
    const aplicarLote = async ({ motivo, fechaPago, folio }) => {
        try {
            const d = await leerOFallar(estadoMasivoPreviredApi(sid, modal.ids, modal.estado, { motivo, fechaPago, folio }));
            toast({ title: `${d.cambiadas} planilla(s) actualizadas`,
                description: d.fallas?.length ? `${d.fallas.length} no: ${d.fallas[0].motivo}` : undefined });
            setModal(null);
            setSeleccion(new Set());
            cargar();
        } catch (e) { toast({ variant: 'destructive', title: 'No se pudo cambiar', description: e.message }); }
    };

    const ejecutarPaso = (p) => {
        const paso = proximoPaso(p);
        if (paso.accion === 'comenzar') comenzar(p);
        else if (paso.accion === 'avisar') abrirAviso([p]);
        else if (paso.accion === 'pagar') pedirLote('pagada', [p]);
        else setAbierto(p.id);
    };

    const exportarMatriz = (filas) => descargarCsv(
        `previred_por_cliente_hasta_${periodo}.csv`,
        ['Empresa', 'RUT', 'Responsable', ...(matriz?.meses || []).map(m => `${nombrePeriodo(m)} estado`),
         ...(matriz?.meses || []).map(m => `${nombrePeriodo(m)} monto`), 'Meses sin cerrar', 'Por pagar'],
        filas.map(f => [f.razonSocial, f.rut, f.responsableNombre || '',
            ...(matriz?.meses || []).map(m => (f.celdas?.[m] ? ESTADO_PREVIRED[f.celdas[m].estado]?.label : '')),
            ...(matriz?.meses || []).map(m => (f.celdas?.[m] ? f.celdas[m].totalPagar : '')),
            f.pendientes, f.porPagar])
    );

    // Ir a las liquidaciones de un cliente en Remuneraciones (cuando faltan aprobar).
    const irALiquidaciones = (p) => {
        const empresa = { id: p.empresaId, razon_social: p.razonSocial, razonSocial: p.razonSocial };
        setSelectedCompany?.(empresa);
        // Igual que el selector global: elegir una empresa deja de ser «Todas las empresas».
        try { localStorage.setItem('selectedCompany', JSON.stringify(empresa)); localStorage.removeItem('companyScope'); } catch { /* */ }
        navigate('/rrhh?sub=liquidaciones');
    };

    // Comenzar varias pendientes de una vez.
    const comenzarVarias = async (lista) => {
        const aptas = lista.filter(p => p.estado === 'pendiente');
        if (!aptas.length) { toast({ title: 'Nada que comenzar', description: 'Solo se comienzan las planillas pendientes.' }); return; }
        let ok = 0; const fallas = [];
        for (const p of aptas) {
            setComenzando(p.id);
            try { await leerOFallar(comenzarPreviredApi(sid, p.id)); ok++; } catch (e) { fallas.push(`${p.razonSocial}: ${e.message}`); }
        }
        setComenzando(null);
        setSeleccion(new Set());
        toast({ title: `${ok} proceso(s) comenzado(s)`, description: fallas.length ? fallas[0] : 'Se cargaron los trabajadores desde las liquidaciones aprobadas.' });
        cargar();
    };

    const exportar = () => descargarCsv(
        `previred_resumen_${periodo}.csv`,
        ['Empresa', 'RUT', 'Estado', 'Vence', 'Trabajadores', 'Liquidaciones aprobadas', 'Cargada en Previred', 'Cliente notificado',
         'DNP', 'Meses sin cerrar', 'Renta imponible', 'AFP (con SIS)', 'SIS', 'Salud', 'Cesantía', 'Mutual / ISL', 'CCAF', 'IPS',
         'Asignación familiar', 'Cargas', 'Movimientos de personal', 'Total', 'Errores', 'Advertencias', 'Clave Previred', 'Responsable'],
        ordenadas.map(p => [p.razonSocial, p.rut, ESTADO_PREVIRED[p.estado]?.label, p.vencimiento, p.trabajadores,
            `${p.liqAprobadas || 0}/${p.liqVigentes || 0}`, yaPaso(p, 'cargada') ? 'Sí' : 'No', p.notificadaAt ? 'Sí' : 'No',
            (p.estado === 'dnp' || p.tuvoDnp) ? 'Sí' : 'No', (p.periodosPendientes || []).join(' '),
            p.rentaImponible || 0, p.totales?.afp || 0, p.sis || 0, p.totales?.salud || 0, p.totales?.afc || 0, p.totales?.mutual || 0,
            p.totales?.ccaf || 0, p.totales?.ips || 0, p.asignacionFamiliar || 0, p.cargas || 0, p.movimientos || 0,
            p.totalPagar, p.errores, p.advertencias, p.tieneClave ? 'Sí' : 'No', p.responsableNombre || ''])
    );

    const conPlanilla = new Set(planillas.map(p => p.empresaId));
    const lote = (estado) => elegidas.filter(p => ESTADO_LOTE[estado].desde.includes(p.estado)).length;
    const btnLote = 'flex items-center gap-1.5 text-[12px] px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 disabled:opacity-40';
    const accionMenu = 'text-[13px] cursor-pointer gap-2';

    // EL RESUMEN · cómo va el mes y lo que hay que resolver (04-12-2026).
    const cuantos = (f) => (f.id === 'todos' ? planillas.length
        : f.prueba ? planillas.filter(f.prueba).length
            : (f.estados || []).reduce((s, e) => s + n(e), 0));
    const nDe = (id) => cuantos(FILTROS.find(f => f.id === id));
    const s = (x, uno, varios) => `${x} ${x === 1 ? uno : varios}`;
    const vence = planillas.filter(p => !PREVIRED_CERRADO.has(p.estado) && p.vencimiento).map(p => p.vencimiento).sort()[0];
    const diasVence = vence ? diasHasta(vence) : null;
    const pendientes = [
        resumen.sinGenerar > 0 && {
            id: 'generar', texto: `${s(resumen.sinGenerar, 'cliente', 'clientes')} con trabajadores sin planilla de ${nombrePeriodo(periodo)}`,
            detalle: 'Hay que crearla para poder trabajarla.', boton: 'Comenzar el mes', primario: true, cargando: generando, onClick: generar,
        },
        // 14-12-2026: lo que traba una planilla antes de cargarla, cada uno con
        // su lista ya filtrada.
        nDe('errores') > 0 && {
            id: 'errores', urgente: true, texto: `${s(nDe('errores'), 'planilla', 'planillas')} con errores`,
            detalle: 'Previred las rechaza hasta corregirlos.', boton: 'Ver lista', onClick: () => ir({ filtro: 'errores' }),
        },
        nDe('liquidaciones') > 0 && {
            id: 'liquidaciones', texto: `${s(nDe('liquidaciones'), 'cliente', 'clientes')} con liquidaciones sin aprobar`,
            detalle: 'La planilla sale de las liquidaciones aprobadas en Remuneraciones.', boton: 'Ver lista', onClick: () => ir({ filtro: 'liquidaciones' }),
        },
        nDe('sin_clave') > 0 && {
            id: 'sin_clave', texto: `${s(nDe('sin_clave'), 'cliente', 'clientes')} sin clave de Previred`,
            detalle: 'Sin ella hay que pedirle al cliente que cargue la planilla.', boton: 'Ver lista', onClick: () => ir({ filtro: 'sin_clave' }),
        },
        nDe('atrasados') > 0 && {
            id: 'atrasados', texto: `${s(nDe('atrasados'), 'cliente', 'clientes')} con meses anteriores sin cerrar`,
            boton: 'Ver lista', onClick: () => ir({ filtro: 'atrasados' }),
        },
        datos?.layout && !datos.layout.validado && {
            id: 'layout', texto: 'El archivo de carga masiva todavía no se probó contra Previred',
            detalle: 'Hasta la primera carga de prueba, usa la vista «para carga manual» de cada planilla.',
        },
    ].filter(Boolean);
    const etapas = [
        ['preparar', 'bg-slate-400', 'Falta cargar trabajadores o validar la planilla.'],
        ['validada', 'bg-slate-400', 'Validadas; falta subirlas a Previred.'],
        ['cargada', 'bg-slate-400', 'Cargadas en Previred; falta avisar al cliente.'],
        ['notificada', 'bg-slate-400', 'Avisados; falta que paguen.'],
        ...(n('dnp') ? [['dnp', 'bg-amber-500', 'Declaradas con el pago postergado.']] : []),
        ['vencida', 'bg-red-500', 'Pasó la fecha de pago sin que se registrara.'],
        ['pagada', 'bg-emerald-600', 'Cerradas este mes.'],
        ...(n('sin_trabajadores') ? [['sin_trabajadores', 'bg-slate-300', 'Este mes no tienen a quién cotizar.']] : []),
    ].map(([id, tono, ayuda]) => ({ id, tono, ayuda, label: FILTROS.find(f => f.id === id).label, n: nDe(id), onClick: () => ir({ filtro: id }) }));
    const conTrabajadores = planillas.filter(p => p.estado !== 'sin_trabajadores');

    // LAS CIFRAS DEL MES EN EL DASHBOARD (14-12-2026): lo mismo que el F29 —
    // sumas de las planillas con cifras, variación contra el mes anterior con
    // los mismos clientes, clic para ver la lista ordenada y descarga en CSV.
    const anteriores = (anterior?.planillas || []).filter(p => !empresaFiltro || p.empresaId === empresaFiltro);
    const conCifras = conTrabajadores.filter(tieneCifras);
    const mesAnterior = nombrePeriodo(periodoAnterior);
    const filasCifras = [...MONTOS_PREVIRED.filter(m => m.campo !== 'trabajadores'), TOTAL]
        .map(m => ({ m, total: sumar(m, conCifras), cmp: compararMeses(m, conCifras, anteriores, tieneCifras) }));
    const movimientos = conCifras.reduce((t, p) => t + (Number(p.movimientos) || 0), 0);
    const montosDelMes = {
        titulo: 'Cifras del mes',
        extra: `${conCifras.length} de ${conTrabajadores.length} con cifras`,
        onDescargar: () => descargarCsv(`previred_cifras_${periodo}.csv`,
            ['Cifra', `Total ${nombrePeriodo(periodo)}`, 'Clientes comparados', `Los mismos en ${mesAnterior}`, `Los mismos en ${nombrePeriodo(periodo)}`],
            filasCifras.map(({ m, total, cmp }) => [m.corto || m.label, total, cmp.clientes, cmp.antes, cmp.ahora])),
        items: filasCifras.map(({ m, total, cmp }) => ({
            label: m.corto || m.label, ayuda: m.ayuda, fuerte: m === TOTAL,
            onClick: () => ir({ orden: `${m.campo}.desc` }),
            valor: <>{formato(m, total)}<Variacion {...cmp} mes={mesAnterior} /></>,
        })),
    };

    return (
        <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className={`flex flex-col gap-2.5 ${soloResumen ? '' : 'h-full min-h-0'}`}>
            {!soloResumen && <Encabezado icono={Users} titulo="Previred"
                derecha={<div className="flex items-center gap-2 flex-wrap">
                    <SelectorVista valor={vista} onChange={setVista} nMeses={nMeses} />
                    <MenuMes periodo={periodo} onChange={setPeriodo} prefijo={vista === 'clientes' ? 'Hasta ' : 'Sueldos de '} />
                </div>} />}

            {avisos && (avisos.activo || avisos.errores?.length > 0) && (
                <BarraProgreso progreso={avisos} texto={avisos.activo ? 'Enviando avisos…' : `Avisos: ${avisos.enviados} enviados, ${avisos.fallidos} fallidos`} />
            )}

            {soloResumen ? (
                <ResumenMes icono={Users} titulo="Previred" onAbrir={() => ir()} cargando={cargando} pendientes={pendientes} etapas={etapas}
                    actualizado={actualizado} montos={montosDelMes}
                    avance={{ cerradas: n('pagada'), total: conTrabajadores.length, palabra: 'pagadas' }}
                    datos={[
                        vence && { label: 'Vence', valor: fechaCorta(vence), alerta: diasVence < 0, aviso: diasVence >= 0 && diasVence <= 3,
                            nota: diasVence < 0 ? `hace ${-diasVence} d` : diasVence === 0 ? 'hoy' : `en ${diasVence} d` },
                        { label: 'Trabajadores', valor: resumen.trabajadores || 0,
                            nota: movimientos > 0 ? `${movimientos} con mov.` : null },
                        { label: 'Por pagar', valor: clp(resumen.totalPagar) },
                    ].filter(Boolean)}
                    responsables={porResponsable(conTrabajadores, p => p.estado === 'pagada')}
                    onResponsable={(id) => ir({ responsable: id })} />
            ) : (<>
            <div className="barra-filtros flex flex-col md:flex-row md:items-center gap-2 flex-shrink-0 flex-wrap">
                <Buscador valor={busqueda} onChange={setBusqueda} />
                {vista === 'mes' && (
                    <div className="w-full md:w-56">
                        <ThemedSelect value={filtro} onChange={setFiltro}
                            options={FILTROS.map(f => ({ value: f.id, label: `${f.label} (${cuantos(f)})` }))}
                            className="h-9 bg-white border-[#efe8dd] text-[13px] text-slate-700 rounded-lg" />
                    </div>
                )}
                <div className="w-full md:w-56">
                    <ThemedSelect value={responsable} onChange={setResponsable}
                        options={[{ value: 'todos', label: 'Todos los responsables' }, { value: 'sin', label: 'Sin responsable' },
                            ...(datos?.equipo || []).map(u => ({ value: u.id, label: u.nombre }))]}
                        className="h-9 bg-white border-[#efe8dd] text-[13px] text-slate-700 rounded-lg" />
                </div>
                <div className="entera fila-desliza flex items-center gap-2">
                <Boton onClick={() => setModal({ tipo: 'nueva' })} title="Para un cliente que lleva los sueldos fuera del sistema" className="h-9"><Plus size={14} /> Agregar cliente</Boton>
                {vista === 'mes' && <MenuColumnas columnas={MONTOS_PREVIRED} ocultas={ocultas} onAlternar={alternarColumna} onTodas={todasLasColumnas} />}
                <Boton onClick={exportar} title="Descargar la lista filtrada en CSV (abre en Excel)" className="h-9 w-9 !px-0"><Download size={14} /></Boton>
                <Boton onClick={() => { setCargando(true); cargar(); if (vista === 'clientes') cargarMatriz(); }} title="Recargar" className="h-9 w-9 !px-0"><RefreshCw size={14} /></Boton>
                </div>
            </div>

            <AvisoEmpresaDeArriba alcance={alcance} className="-mt-1" />

            {vista === 'clientes' ? (
                <VistaMensual meses={matriz?.meses || []} filas={(matriz?.filas || []).filter(f => (!empresaFiltro || f.empresaId === empresaFiltro) && (responsable === 'todos' || (f.responsableId || 'sin') === responsable))} cargando={cargandoMatriz && !matriz}
                    estados={ESTADO_PREVIRED} cerrados={PREVIRED_CERRADO} busqueda={busqueda}
                    nMeses={nMeses} onMeses={setNMeses} onExportar={exportarMatriz}
                    onAbrir={(c) => setAbierto(c.id)} />
            ) : (<>
                {elegidas.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2 bg-slate-900 text-white rounded-xl px-4 py-2.5 shadow-sm flex-shrink-0">
                        <span className="text-[13px] mr-1"><span className="font-semibold tabular-nums">{elegidas.length}</span> seleccionada{elegidas.length === 1 ? '' : 's'}</span>
                        <AvisoSeleccionarTodas marcadasPagina={todasMarcadas} totalFiltradas={filtradas.length} elegidas={elegidas.length}
                            onTodas={() => setSeleccion(new Set(filtradas.map(p => p.id)))} />
                        {elegidas.some(p => p.estado === 'pendiente') && (
                            <button onClick={() => comenzarVarias(elegidas)} disabled={!!comenzando}
                                className="flex items-center gap-1.5 text-[12px] px-3 py-1.5 rounded-lg bg-white text-slate-900 hover:bg-slate-100 font-medium disabled:opacity-60">
                                <Play size={14} /> {comenzando ? 'Comenzando…' : `Comenzar proceso (${elegidas.filter(p => p.estado === 'pendiente').length})`}
                            </button>
                        )}
                        {lote('cargada') > 0 && <button onClick={() => pedirLote('cargada', elegidas)} className={btnLote}><Upload size={14} /> Marcar cargadas ({lote('cargada')})</button>}
                        <button onClick={() => abrirAviso(elegidas)} disabled={avisos?.activo} className={btnLote}><Send size={14} /> Avisar al cliente</button>
                        {lote('pagada') > 0 && (
                            <button onClick={() => pedirLote('pagada', elegidas)}
                                className="flex items-center gap-1.5 text-[12px] px-3 py-1.5 rounded-lg bg-white text-slate-900 hover:bg-slate-100 font-medium">
                                <CheckCircle2 size={14} /> Marcar pagadas ({lote('pagada')})
                            </button>
                        )}
                        {lote('dnp') > 0 && <button onClick={() => pedirLote('dnp', elegidas)} className={btnLote}><PauseCircle size={14} /> Declarar sin pago ({lote('dnp')})</button>}
                        <button onClick={() => setSeleccion(new Set())} className="ml-auto text-[12px] text-white/70 hover:text-white">Quitar selección</button>
                    </div>
                )}

                <div className="flex-1 min-h-0 flex flex-col rounded-xl border border-[#efe8dd] bg-white shadow-sm overflow-hidden">
                    {cargando ? (
                        <FilasCargando columnas={10} />
                    ) : (
                        <>
                            <div className="flex-1 min-h-0 overflow-auto">
                                <table className="tarjetas w-full text-left border-collapse" style={{ minWidth: 1020 + columnas.length * 105 }}>
                                    <thead className="bg-slate-50 sticky top-0 z-20">
                                        <tr className="border-b border-[#efe8dd] text-[12px] text-slate-500">
                                            {/* Casilla y cliente fijos a la izquierda, como en el F29. */}
                                            <th className="pl-4 pr-2 py-2.5 w-10 sticky left-0 z-10 bg-slate-50">
                                                <input type="checkbox" checked={todasMarcadas} onChange={alternarTodas} disabled={!visibles.length}
                                                    className="h-4 w-4 accent-slate-900 align-middle" aria-label="Seleccionar todas" />
                                            </th>
                                            <ColumnaOrden campo="razonSocial" orden={orden} onOrden={setOrden}
                                                className="sticky left-10 z-10 bg-slate-50 min-w-[240px] border-r border-[#efe8dd]">Cliente / Empresa</ColumnaOrden>
                                            <ColumnaOrden campo="liq" orden={orden} onOrden={setOrden} className="whitespace-nowrap">Liquidaciones</ColumnaOrden>
                                            <th className="px-3 py-2.5 font-medium whitespace-nowrap">Carga Previred</th>
                                            <th className="px-3 py-2.5 font-medium whitespace-nowrap">Aviso al cliente</th>
                                            <th className="px-3 py-2.5 font-medium whitespace-nowrap">Estado y pago</th>
                                            {columnas.map(m => (
                                                <ColumnaOrden key={m.campo} campo={m.campo} orden={orden} onOrden={setOrden} derecha className="text-right whitespace-nowrap">
                                                    <TituloCifra col={m} />
                                                </ColumnaOrden>
                                            ))}
                                            <ColumnaOrden campo="totalPagar" orden={orden} onOrden={setOrden} derecha className="text-right whitespace-nowrap">{TOTAL.label}</ColumnaOrden>
                                            <th className="pl-3 pr-4 py-2.5 font-medium text-right sticky right-0 z-10 bg-slate-50 border-l border-[#efe8dd]">Acciones</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {visibles.map(p => {
                                            const liq = liquidaciones(p);
                                            const paso = proximoPaso(p);
                                            const cerrada = PREVIRED_CERRADO.has(p.estado);
                                            const faltan = diasHasta(p.vencimiento);
                                            const dnp = p.estado === 'dnp' || p.tuvoDnp;
                                            const sinCifras = !tieneCifras(p);
                                            return (
                                                <tr key={p.id} onClick={() => setAbierto(p.id)}
                                                    className={`group border-b border-[#f5f0e8] last:border-0 cursor-pointer ${seleccion.has(p.id) ? 'bg-slate-50' : 'bg-white hover:bg-slate-50'}`}>
                                                    <td className={`pl-4 pr-2 py-3 sticky left-0 z-[1] bg-inherit ${franja(cerrada || dnp, faltan)}`} onClick={(e) => e.stopPropagation()}>
                                                        <input type="checkbox" checked={seleccion.has(p.id)} onChange={() => alternar(p.id)}
                                                            className="h-4 w-4 accent-slate-900 align-middle" aria-label={`Seleccionar ${p.razonSocial}`} />
                                                    </td>
                                                    <td className="px-3 py-3 max-w-[300px] sticky left-10 z-[1] bg-inherit border-r border-[#f5f0e8]">
                                                        <span className="flex items-center gap-1.5 min-w-0">
                                                            <span className="text-[13px] font-medium text-slate-900 truncate" title={p.razonSocial}>{p.razonSocial}</span>
                                                            {!p.tieneClave && <span title="Sin clave de Previred registrada" className="shrink-0 inline-flex"><KeyRound size={13} className="text-amber-500" /></span>}
                                                        </span>
                                                        <span className="block text-[12px] text-slate-500 tabular-nums truncate">
                                                            {p.rut || 'Sin RUT'}{p.responsableNombre ? ` · ${String(p.responsableNombre).split(' ')[0]}` : ''}
                                                            {Number(p.movimientos) > 0 && <span className="text-slate-400"> · {p.movimientos} con movimiento</span>}
                                                            {(p.periodosPendientes || []).length > 0 && (
                                                                <> · <MesesPendientes periodos={p.periodosPendientes} onClick={() => setVista('clientes')} /></>
                                                            )}
                                                        </span>
                                                    </td>
                                                    <td className="px-3 py-3" onClick={(e) => { if (!liq.ok && Number(p.liqVigentes) > 0) { e.stopPropagation(); irALiquidaciones(p); } }}>
                                                        <Paso {...liq} />
                                                        {!liq.ok && Number(p.liqVigentes) > 0 && (
                                                            <span className="block text-xs text-slate-500 underline decoration-dotted underline-offset-2 hover:text-slate-900">Ir a aprobarlas</span>
                                                        )}
                                                    </td>
                                                    <td className="px-3 py-3">
                                                        {yaPaso(p, 'cargada')
                                                            ? <Paso ok texto={p.cargadaAt ? `Cargada ${fechaCorta(String(p.cargadaAt).slice(0, 10))}` : 'Cargada'} />
                                                            : Number(p.errores) > 0
                                                                ? <Paso falta={`${p.errores} error${Number(p.errores) === 1 ? '' : 'es'}`} alerta />
                                                                : <Paso falta={p.estado === 'validada' ? 'Lista para cargar' : 'Pendiente'} />}
                                                        {/* Las advertencias no frenan la carga, pero conviene mirarlas. */}
                                                        {!yaPaso(p, 'cargada') && !Number(p.errores) && Number(p.advertencias) > 0 && (
                                                            <span className="block text-xs text-amber-700">{p.advertencias} advertencia{Number(p.advertencias) === 1 ? '' : 's'}</span>
                                                        )}
                                                    </td>
                                                    <td className="px-3 py-3">
                                                        {p.notificadaAt ? <Paso ok texto={`Avisado ${fechaCorta(String(p.notificadaAt).slice(0, 10))}`} /> : <Paso falta="No avisado" />}
                                                    </td>
                                                    <td className="px-3 py-3 whitespace-nowrap">
                                                        <EtiquetaEstado info={ESTADO_PREVIRED[p.estado]} />
                                                        <span className={`block text-xs mt-1 ${p.estado === 'pagada' ? 'text-emerald-700' : dnp ? 'text-orange-700' : !cerrada && faltan !== null && faltan < 0 ? 'text-red-600' : 'text-slate-500'}`}>
                                                            {p.estado === 'pagada'
                                                                ? `Pagada${p.fechaPago ? ` el ${fechaCorta(p.fechaPago)}` : ''}`
                                                                : dnp
                                                                    ? 'Pago postergado (DNP)'
                                                                    : `Vence ${fechaCorta(p.vencimiento)}${!cerrada && faltan !== null ? (faltan < 0 ? ` · hace ${-faltan} d` : faltan === 0 ? ' · hoy' : ` · en ${faltan} d`) : ''}`}
                                                        </span>
                                                    </td>
                                                    {columnas.map(m => (
                                                        <td key={m.campo} className="px-3 py-3 text-right text-[13px] tabular-nums text-slate-700 whitespace-nowrap">
                                                            <CeldaMonto col={m} fila={p} sinCifras={sinCifras} />
                                                        </td>
                                                    ))}
                                                    <td className="px-3 py-3 text-right text-[14px] font-semibold tabular-nums text-slate-900 whitespace-nowrap">{sinCifras && !Number(p.totalPagar) ? <span className="font-normal text-slate-300">—</span> : clp(p.totalPagar)}</td>
                                                    <td className="pl-3 pr-4 py-3 sticky right-0 z-[1] bg-inherit border-l border-[#f5f0e8]" onClick={(e) => e.stopPropagation()}>
                                                        <div className="flex items-center justify-end gap-1.5">
                                                            <button onClick={() => ejecutarPaso(p)} disabled={comenzando === p.id}
                                                                className={`h-8 px-3 rounded-lg text-[12px] font-medium whitespace-nowrap transition-colors disabled:opacity-60 ${
                                                                    paso.primario ? 'bg-emerald-600 text-white hover:bg-emerald-700' : 'border border-[#efe8dd] bg-white text-slate-700 hover:bg-slate-50'}`}>
                                                                {comenzando === p.id ? 'Comenzando…' : paso.t}
                                                            </button>
                                                            <DropdownMenu>
                                                                <DropdownMenuTrigger asChild>
                                                                    <button aria-label="Más acciones"
                                                                        className="h-8 w-8 rounded-lg text-slate-400 hover:text-slate-800 hover:bg-slate-100 flex items-center justify-center">
                                                                        <MoreHorizontal size={16} />
                                                                    </button>
                                                                </DropdownMenuTrigger>
                                                                <DropdownMenuContent align="end" className="bg-white border-slate-200 w-56">
                                                                    <DropdownMenuItem className={accionMenu} onSelect={() => setAbierto(p.id)}><FileText size={14} /> Abrir detalle</DropdownMenuItem>
                                                                    {p.estado === 'validada' && (
                                                                        <DropdownMenuItem className={accionMenu} onSelect={() => pedirLote('cargada', [p])}><Upload size={14} /> Marcar cargada en Previred</DropdownMenuItem>
                                                                    )}
                                                                    {['cargada', 'notificada', 'vencida', 'dnp'].includes(p.estado) && (
                                                                        <DropdownMenuItem className={accionMenu} onSelect={() => abrirAviso([p])}><Send size={14} /> Avisar al cliente</DropdownMenuItem>
                                                                    )}
                                                                    {ESTADO_LOTE.pagada.desde.includes(p.estado) && (
                                                                        <>
                                                                            <DropdownMenuSeparator />
                                                                            <DropdownMenuItem className={accionMenu} onSelect={() => pedirLote('pagada', [p])}><CheckCircle2 size={14} /> Marcar pagada</DropdownMenuItem>
                                                                        </>
                                                                    )}
                                                                    {ESTADO_LOTE.dnp.desde.includes(p.estado) && (
                                                                        <DropdownMenuItem className={accionMenu} onSelect={() => pedirLote('dnp', [p])}><PauseCircle size={14} /> Declarar sin pago (DNP)</DropdownMenuItem>
                                                                    )}
                                                                </DropdownMenuContent>
                                                            </DropdownMenu>
                                                        </div>
                                                    </td>
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                    {/* Totales al pie: suma de TODO lo filtrado, no solo esta página. */}
                                    {filtradas.length > 0 && (
                                        <tfoot className="sticky bottom-0 z-20">
                                            <tr className="bg-slate-50 border-t border-[#efe8dd] text-[13px] tabular-nums">
                                                <td className="sticky left-0 z-10 bg-slate-50" />
                                                <td className="px-3 py-2.5 sticky left-10 z-10 bg-slate-50 border-r border-[#efe8dd] text-[12px] text-slate-600 whitespace-nowrap">
                                                    Total de {filtradas.length} {filtradas.length === 1 ? 'cliente' : 'clientes'}{filtradas.length > visibles.length ? ' (todas las páginas)' : ''}
                                                </td>
                                                <td colSpan={4} />
                                                {columnas.map(m => (
                                                    <td key={m.campo} className="px-3 py-2.5 text-right font-semibold text-slate-900 whitespace-nowrap">{formato(m, sumar(m, filtradas))}</td>
                                                ))}
                                                <td className="px-3 py-2.5 text-right font-semibold text-slate-900 whitespace-nowrap">{clp(sumar(TOTAL, filtradas))}</td>
                                                <td className="sticky right-0 z-10 bg-slate-50 border-l border-[#efe8dd]" />
                                            </tr>
                                        </tfoot>
                                    )}
                                </table>
                                {!planillas.length && (
                                    <Vacio icono={Users} titulo={`No hay planillas de ${nombrePeriodo(periodo)}.`}
                                        texto="Crea la planilla de cada cliente con trabajadores en Remuneraciones (o marcado con Previred en su ficha) y empieza a trabajarlas.">
                                        <Boton primario onClick={generar} cargando={generando} className="h-9 px-4">{!generando && <Play size={15} />} Comenzar proceso del mes</Boton>
                                        <Boton onClick={() => setModal({ tipo: 'nueva' })} className="h-9 px-4"><Plus size={15} /> Agregar cliente</Boton>
                                    </Vacio>
                                )}
                                {planillas.length > 0 && !filtradas.length && (
                                    <Vacio icono={Search} titulo="Nada con estos filtros." texto="Prueba con otro estado o búsqueda.">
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

            {abierto && <DetallePrevired key={abierto} id={abierto} onIr={setAbierto} equipo={datos?.equipo || []} onCerrar={() => setAbierto(null)}
                onCambio={() => { cargar(); if (vista === 'clientes') cargarMatriz(); }} />}

            {modal?.tipo === 'aviso' && (
                <ModalAviso titulo="Avisar cotizaciones Previred" cantidad={modal.ids.length} sinCorreo={modal.sinCorreo}
                    onEnviar={enviar} onCerrar={() => setModal(null)} />
            )}
            {modal?.tipo === 'lote' && (
                <ModalEstado titulo={ESTADO_LOTE[modal.estado].titulo} subtitulo={modal.nombre}
                    pideMotivo={ESTADO_LOTE[modal.estado].motivo} pidePago={ESTADO_LOTE[modal.estado].pidePago}
                    textoBoton={ESTADO_LOTE[modal.estado].boton} minFecha={`${periodo}-01`}
                    onConfirmar={aplicarLote} onCerrar={() => setModal(null)} />
            )}
            {modal?.tipo === 'nueva' && (
                <NuevaPlanilla empresas={(empresas || []).filter(e => !conPlanilla.has(e.id))} periodo={periodo}
                    onCrear={crear} onCerrar={() => setModal(null)} />
            )}
        </motion.div>
    );
};

const NuevaPlanilla = ({ empresas, periodo, onCrear, onCerrar }) => {
    const [q, setQ] = useState('');
    const [id, setId] = useState('');
    const lista = empresas.filter(e => `${e.razonSocial || e.nombre || ''} ${e.rut || ''}`.toLowerCase().includes(q.toLowerCase())).slice(0, 50);
    return (
        <Modal titulo="Agregar planilla" subtitulo={`Remuneraciones de ${nombrePeriodo(periodo)}`} onCerrar={onCerrar}
            pie={<><Boton onClick={onCerrar}>Cancelar</Boton><Boton primario disabled={!id} onClick={() => onCrear(id)}>Crear planilla</Boton></>}>
            <Campo label="Cliente" ayuda="para quien lleva los sueldos fuera del sistema">
                <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar…" className={inputCls} autoFocus />
            </Campo>
            <div className="max-h-64 overflow-y-auto border border-[#efe8dd] rounded-md divide-y divide-[#f5f0e8]">
                {lista.map(e => (
                    <button key={e.id} onClick={() => setId(e.id)}
                        className={`w-full text-left px-3 py-1.5 text-[12px] ${id === e.id ? 'bg-slate-900 text-white' : 'hover:bg-slate-50 text-slate-700'}`}>
                        {e.razonSocial || e.nombre}
                    </button>
                ))}
                {!lista.length && <p className="px-3 py-3 text-[12px] text-slate-400">Sin resultados.</p>}
            </div>
        </Modal>
    );
};

export default PreviredMensual;
