// =====================================================================
// IVA · F29 DEL MES · 20-10-2026
// ---------------------------------------------------------------------
// Una fila por cliente. Se trabaja de izquierda a derecha como el equipo
// ya lo hacía: juntar cifras, guardar en el SII, avisar, confirmar pago.
// Las acciones masivas aparecen solo cuando hay filas elegidas: con nada
// marcado son ruido.
// =====================================================================
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import { Loader2, Search, AlertTriangle, RefreshCw, Download, Send, DownloadCloud, CheckCheck, AlertCircle } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth.jsx';
import { toast } from '@/components/ui/use-toast';
import { ESTADO_F29, periodoQueToca, periodoValido, nombrePeriodo, diasHasta } from '@/lib/declaraciones';
import {
    listarF29Api, generarF29Api, estadoMasivoF29Api, avisarF29Api, progresoAvisosF29Api,
    extraerF29Api, progresoExtraccionF29Api, vistaAvisoF29Api, leerIndicadoresApi, guardarIndicadoresApi, leerOFallar,
} from '@/services/declaracionesService';
import { descargarCsv } from '@/services/rrhhReportes';
import {
    clp, fechaCorta, claveCamel, Kpi, PuntoEstado, Iniciales, SelectorMes, Pildoras, Boton,
    ModalEstado, ModalAviso, BarraProgreso, Modal, Campo, inputCls,
} from './comunes';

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
import DetalleF29 from './DetalleF29';

const FILTROS = [
    { id: 'todos', label: 'Todas' },
    { id: 'preparar', label: 'Por preparar', estados: ['pendiente', 'datos_listos'] },
    { id: 'guardado', label: 'Por avisar', estados: ['guardado'] },
    { id: 'notificado', label: 'Esperando pago', estados: ['notificado'] },
    { id: 'vencido', label: 'Vencidas', estados: ['vencido'] },
    { id: 'declarado', label: 'Declaradas', estados: ['declarado'] },
    { id: 'alertas', label: 'Con alertas' },
    { id: 'no_declarar', label: 'No declarar', estados: ['no_declarar'] },
];

const IvaMensual = () => {
    const { user } = useAuth();
    const sid = user?.sessionId;
    const esAdmin = user?.rol === 'Administrador';
    const [params, setParams] = useSearchParams();
    const periodo = periodoValido(params.get('periodo')) || periodoQueToca();
    const setPeriodo = (p) => { const n = new URLSearchParams(params); n.set('periodo', p); setParams(n, { replace: true }); };

    const [datos, setDatos] = useState(null);
    const [cargando, setCargando] = useState(true);
    const [filtro, setFiltro] = useState('todos');
    const [busqueda, setBusqueda] = useState('');
    const [responsable, setResponsable] = useState('');
    const [seleccion, setSeleccion] = useState(() => new Set());
    const [abierto, setAbierto] = useState(null);
    const [generando, setGenerando] = useState(false);
    const [modal, setModal] = useState(null);       // { tipo: 'aviso'|'guardado', … }
    const [extraccion, setExtraccion] = useState(null);
    const [avisos, setAvisos] = useState(null);

    const cargar = useCallback(async () => {
        if (!sid) return;
        try {
            const d = await leerOFallar(listarF29Api(sid, periodo));
            setDatos(d);
        } catch (e) {
            toast({ variant: 'destructive', title: 'No se pudo cargar el mes', description: e.message });
        } finally { setCargando(false); }
    }, [sid, periodo]);

    useEffect(() => { setCargando(true); setSeleccion(new Set()); cargar(); }, [cargar]);

    const [indicadores, setIndicadores] = useState(null);
    const cargarIndicadores = useCallback(async () => {
        if (!sid) return;
        try { setIndicadores(await leerOFallar(leerIndicadoresApi(sid, periodo))); } catch { setIndicadores(null); }
    }, [sid, periodo]);
    useEffect(() => { cargarIndicadores(); }, [cargarIndicadores]);
    const faltaUtm = indicadores && (!indicadores.actual?.utm || !indicadores.anterior?.utm);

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

    // Avance de los procesos en segundo plano. Se consulta al entrar (por si se
    // lanzó desde otra pestaña) y cada 3 s mientras corre.
    const sondeo = useRef(null);
    const consultarProcesos = useCallback(async () => {
        if (!sid) return;
        try {
            const [a, b] = await Promise.all([
                leerOFallar(progresoExtraccionF29Api(sid)).catch(() => null),
                leerOFallar(progresoAvisosF29Api(sid)).catch(() => null),
            ]);
            const ex = a?.progreso || null;
            const av = b?.progreso || null;
            setExtraccion(prev => { if (prev?.activo && ex && !ex.activo) cargar(); return ex; });
            setAvisos(prev => { if (prev?.activo && av && !av.activo) cargar(); return av; });
            return (ex?.activo || av?.activo);
        } catch { return false; }
    }, [sid, cargar]);
    useEffect(() => {
        let vivo = true;
        const tic = async () => {
            const activo = await consultarProcesos();
            if (vivo) sondeo.current = setTimeout(tic, activo ? 3000 : 20000);
        };
        tic();
        return () => { vivo = false; clearTimeout(sondeo.current); };
    }, [consultarProcesos]);

    const declaraciones = datos?.declaraciones || [];
    const resumen = datos?.resumen || {};
    const equipo = datos?.equipo || [];
    const porEstado = resumen.porEstado || {};
    const n = (estado) => porEstado[claveCamel(estado)] || 0;

    const filtradas = useMemo(() => {
        const f = FILTROS.find(x => x.id === filtro);
        const q = busqueda.trim().toLowerCase();
        return declaraciones.filter(d => {
            if (f?.estados && !f.estados.includes(d.estado)) return false;
            if (filtro === 'alertas' && !(d.alertas || []).length) return false;
            if (responsable && (d.responsableId || '') !== (responsable === 'sin' ? '' : responsable)) return false;
            if (q && !`${d.razonSocial} ${d.rut || ''} ${d.responsableNombre || ''}`.toLowerCase().includes(q)) return false;
            return true;
        });
    }, [declaraciones, filtro, busqueda, responsable]);

    const elegidas = filtradas.filter(d => seleccion.has(d.id));
    const todasMarcadas = filtradas.length > 0 && elegidas.length === filtradas.length;
    const alternar = (id) => setSeleccion(prev => { const s = new Set(prev); if (s.has(id)) s.delete(id); else s.add(id); return s; });
    const alternarTodas = () => setSeleccion(todasMarcadas ? new Set() : new Set(filtradas.map(d => d.id)));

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

    const extraer = async () => {
        try {
            const ids = elegidas.filter(d => ['pendiente', 'datos_listos', 'guardado'].includes(d.estado)).map(d => d.id);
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

    const abrirAviso = async (tipo) => {
        const aptas = elegidas.filter(d => (tipo === 'disponible'
            ? ['guardado', 'notificado', 'vencido'].includes(d.estado) && Number(d.totalPagar) > 0
            : d.estado === 'declarado' || (d.estado === 'guardado' && Number(d.totalPagar) <= 0)));
        if (!aptas.length) {
            toast({ title: 'Ninguna elegida se puede avisar así',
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

    const exportar = () => descargarCsv(
        `f29_${periodo}.csv`,
        ['Empresa', 'RUT', 'Estado', 'Vence', 'Ventas netas', 'Ventas exentas', 'Compras netas', 'Compras exentas',
         'DTE emitidos', 'DTE recibidos', 'IVA a pagar', 'Remanente siguiente', 'Tasa PPM', 'PPM', 'Retención honorarios',
         'Impuesto único', 'Total a pagar', 'Responsable', 'Correos'],
        filtradas.map(d => [d.razonSocial, d.rut, ESTADO_F29[d.estado]?.label, d.vencimiento, d.ventasNetas, d.ventasExentas,
            d.comprasNetas, d.comprasExentas, d.dteEmitidos, d.dteRecibidos, d.ivaPagar, d.remanenteSiguiente,
            String(d.tasaPpm).replace('.', ','), d.ppm, d.retencionHonorarios, d.impuestoUnico, d.totalPagar,
            d.responsableNombre || '', (d.correos || []).join(' ')])
    );

    const listosParaGuardar = elegidas.filter(d => d.estado === 'datos_listos').length;
    const procesoActivo = extraccion?.activo || avisos?.activo;

    return (
        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="flex flex-col gap-3 h-full min-h-0">
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 flex-shrink-0">
                <Kpi label="Por preparar" value={n('pendiente') + n('datos_listos')}
                    sub={n('datos_listos') ? `${n('datos_listos')} con datos` : undefined}
                    onClick={() => setFiltro('preparar')} activo={filtro === 'preparar'} />
                <Kpi label="Guardadas por avisar" value={n('guardado')}
                    onClick={() => setFiltro('guardado')} activo={filtro === 'guardado'} />
                <Kpi label="Esperando pago" value={n('notificado')} sub={resumen.totalPagar > 0 ? `${clp(resumen.totalPagar)} por pagar` : undefined}
                    onClick={() => setFiltro('notificado')} activo={filtro === 'notificado'} />
                <Kpi label="Vencidas" value={n('vencido')} acento={n('vencido') > 0 ? 'text-red-600' : 'text-slate-900'}
                    onClick={() => setFiltro('vencido')} activo={filtro === 'vencido'} />
                <Kpi label="Declaradas" value={n('declarado')} sub={`de ${resumen.total || 0}`}
                    onClick={() => setFiltro('declarado')} activo={filtro === 'declarado'} />
            </div>

            {faltaUtm && (
                <div className="flex items-center gap-2 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 flex-shrink-0">
                    <AlertTriangle size={14} className="shrink-0" />
                    <span className="flex-1">
                        Falta la UTM de {[!indicadores.anterior?.utm && nombrePeriodo(indicadores.anterior.periodo), !indicadores.actual?.utm && nombrePeriodo(periodo)].filter(Boolean).join(' y ')}:
                        sin ella el remanente del mes anterior no se reajusta.
                    </span>
                    {esAdmin
                        ? <Boton onClick={() => setModal({ tipo: 'utm' })}>Cargar UTM</Boton>
                        : <span className="text-amber-700">Pídesela a un administrador.</span>}
                </div>
            )}

            {resumen.sinGenerar > 0 && (
                <div className="flex items-center gap-2 text-xs text-sky-800 bg-sky-50 border border-sky-200 rounded-lg px-3 py-2 flex-shrink-0">
                    <AlertTriangle size={14} className="shrink-0" />
                    <span className="flex-1">
                        <span className="font-semibold">{resumen.sinGenerar} cliente{resumen.sinGenerar === 1 ? '' : 's'} de la cartera</span> sin declaración de {nombrePeriodo(periodo)}.
                    </span>
                    <Boton onClick={generar} cargando={generando}>Generar {resumen.sinGenerar}</Boton>
                </div>
            )}

            {extraccion && (extraccion.activo || extraccion.errores?.length > 0) && (
                <BarraProgreso progreso={extraccion} texto={extraccion.activo ? 'Extrayendo del SII con las claves de cada cliente…'
                    : `Extracción terminada: ${extraccion.exitos} listas, ${extraccion.fallidos} con error`} />
            )}
            {avisos && (avisos.activo || avisos.errores?.length > 0) && (
                <BarraProgreso progreso={avisos} texto={avisos.activo ? `Enviando avisos${avisos.prueba ? ' de prueba' : ''}…`
                    : `Avisos: ${avisos.enviados} enviados, ${avisos.fallidos} fallidos`} />
            )}

            <div className="flex flex-col lg:flex-row lg:items-center gap-2.5 flex-shrink-0">
                <SelectorMes periodo={periodo} onChange={setPeriodo} etiqueta="F29 de" />
                <div className="relative flex-1 min-w-[180px]">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={14} />
                    <input placeholder="Buscar empresa, RUT o responsable…" value={busqueda} onChange={(e) => setBusqueda(e.target.value)}
                        className="w-full pl-9 pr-3 py-1.5 bg-white border border-[#efe8dd] rounded-lg text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:border-slate-400" />
                </div>
                <select value={responsable} onChange={(e) => setResponsable(e.target.value)}
                    className="bg-white border border-[#efe8dd] rounded-lg text-xs text-slate-600 px-2 py-1.5 focus:outline-none focus:border-slate-400">
                    <option value="">Todos los responsables</option>
                    <option value="sin">Sin responsable</option>
                    {equipo.map(u => <option key={u.id} value={u.id}>{u.nombre}</option>)}
                </select>
                <Boton onClick={exportar} title="Descargar la lista filtrada en CSV (abre en Excel)"><Download size={13} /> Exportar</Boton>
                <Boton onClick={() => { setCargando(true); cargar(); }} title="Recargar"><RefreshCw size={13} /></Boton>
            </div>

            {/* Los filtros en su propia línea: junto a los controles se partían en dos y apretaban el buscador. */}
            <div className="flex-shrink-0">
                <Pildoras valor={filtro} onChange={setFiltro}
                    opciones={FILTROS.map(f => ({ ...f, n: f.id === 'todos' ? declaraciones.length
                        : f.id === 'alertas' ? declaraciones.filter(d => (d.alertas || []).length).length
                            : (f.estados || []).reduce((s, e) => s + n(e), 0) }))} />
            </div>

            {elegidas.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 bg-slate-900 text-white rounded-lg px-3 py-2 flex-shrink-0">
                    <span className="text-xs mr-1"><span className="font-semibold tabular-nums">{elegidas.length}</span> elegida{elegidas.length === 1 ? '' : 's'}</span>
                    {esAdmin && (
                        <button onClick={extraer} disabled={procesoActivo}
                            className="flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-md bg-white/10 hover:bg-white/20 disabled:opacity-40">
                            <DownloadCloud size={13} /> Extraer del SII
                        </button>
                    )}
                    {listosParaGuardar > 0 && (
                        <button onClick={() => setModal({ tipo: 'guardado' })}
                            className="flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-md bg-white/10 hover:bg-white/20">
                            <CheckCheck size={13} /> Marcar guardadas en el SII ({listosParaGuardar})
                        </button>
                    )}
                    <button onClick={() => abrirAviso('disponible')} disabled={procesoActivo}
                        className="flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-md bg-white/10 hover:bg-white/20 disabled:opacity-40">
                        <Send size={13} /> Avisar «disponible para pago»
                    </button>
                    <button onClick={() => abrirAviso('declarado')} disabled={procesoActivo}
                        className="flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-md bg-white/10 hover:bg-white/20 disabled:opacity-40">
                        <Send size={13} /> Avisar «declarado»
                    </button>
                    <button onClick={() => setSeleccion(new Set())} className="ml-auto text-xs text-white/70 hover:text-white">Quitar selección</button>
                </div>
            )}

            <div className="flex-1 min-h-0 flex flex-col">
                {cargando ? (
                    <div className="flex items-center justify-center py-16 rounded-xl border border-[#efe8dd] bg-white">
                        <Loader2 className="h-5 w-5 text-slate-400 animate-spin" />
                    </div>
                ) : !declaraciones.length ? (
                    <div className="flex flex-col items-center justify-center gap-2 py-16 rounded-xl border border-[#efe8dd] bg-white text-center">
                        <p className="text-[13px] text-slate-700">No hay declaraciones de {nombrePeriodo(periodo)}.</p>
                        <p className="text-[11px] text-slate-400 max-w-sm">Se crean solas cada mañana para la cartera con F29. También puedes generarlas ahora.</p>
                        <Boton primario onClick={generar} cargando={generando} className="mt-2">Generar el mes</Boton>
                    </div>
                ) : (
                    <div className="min-h-0 overflow-auto rounded-xl border border-[#efe8dd] bg-white">
                        <table className="w-full min-w-[960px] text-left border-collapse">
                            <thead className="bg-slate-50/80 sticky top-0 z-10 backdrop-blur">
                                <tr className="border-b border-[#efe8dd] text-[11px] text-slate-500">
                                    <th className="pl-4 pr-1 py-2 w-[1%]">
                                        <input type="checkbox" checked={todasMarcadas} onChange={alternarTodas} className="accent-slate-900" aria-label="Elegir todas" />
                                    </th>
                                    <th className="px-3 py-2 font-medium">Empresa</th>
                                    <th className="px-3 py-2 font-medium text-right">Ventas netas</th>
                                    <th className="px-3 py-2 font-medium text-right">Compras netas</th>
                                    <th className="px-3 py-2 font-medium text-right">IVA</th>
                                    <th className="px-3 py-2 font-medium text-right">PPM</th>
                                    <th className="px-3 py-2 font-medium text-right" title="Retención de honorarios + impuesto único">Ret. + IU</th>
                                    <th className="px-3 py-2 font-medium text-right">Total a pagar</th>
                                    <th className="px-3 py-2 font-medium">Vence</th>
                                    <th className="px-3 py-2 font-medium">Estado</th>
                                    <th className="pl-3 pr-4 py-2 font-medium w-[64px]"></th>
                                </tr>
                            </thead>
                            <tbody>
                                {filtradas.map(d => {
                                    const alertas = d.alertas || [];
                                    const errores = alertas.filter(a => a.nivel === 'error').length;
                                    const faltan = diasHasta(d.vencimiento);
                                    const cerrada = ['declarado', 'no_declarar'].includes(d.estado);
                                    const ret = Number(d.retencionHonorarios || 0) + Number(d.impuestoUnico || 0);
                                    return (
                                        <tr key={d.id} onClick={() => setAbierto(d.id)}
                                            className={`border-b border-[#f5f0e8] last:border-0 hover:bg-slate-50/60 transition-colors cursor-pointer ${seleccion.has(d.id) ? 'bg-slate-50' : ''}`}>
                                            <td className="pl-4 pr-1 py-2" onClick={(e) => e.stopPropagation()}>
                                                <input type="checkbox" checked={seleccion.has(d.id)} onChange={() => alternar(d.id)} className="accent-slate-900" aria-label={`Elegir ${d.razonSocial}`} />
                                            </td>
                                            <td className="px-3 py-2">
                                                <span className="flex items-center gap-2 min-w-0">
                                                    <span className="text-[13px] text-slate-800 truncate max-w-[280px]" title={d.razonSocial}>{d.razonSocial}</span>
                                                    {d.moroso && <span className="text-[10px] text-amber-700 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded shrink-0" title="Tiene honorarios impagos o el servicio suspendido">debe</span>}
                                                    {d.sinMovimiento && d.estado !== 'pendiente' && <span className="text-[10px] text-slate-500 bg-slate-100 border border-[#efe8dd] px-1.5 py-0.5 rounded shrink-0">sin movimiento</span>}
                                                </span>
                                                <span className="text-[11px] text-slate-400 tabular-nums">{d.rut || '—'}</span>
                                            </td>
                                            <td className="px-3 py-2 text-right text-[13px] tabular-nums text-slate-700">{clp(d.ventasNetas)}</td>
                                            <td className="px-3 py-2 text-right text-[13px] tabular-nums text-slate-700">{clp(d.comprasNetas)}</td>
                                            <td className="px-3 py-2 text-right text-[13px] tabular-nums text-slate-700">
                                                {Number(d.ivaPagar) > 0 ? clp(d.ivaPagar) : <span className="text-slate-400" title="Remanente para el mes siguiente">rem. {clp(d.remanenteSiguiente)}</span>}
                                            </td>
                                            <td className="px-3 py-2 text-right text-[13px] tabular-nums text-slate-700">{clp(d.ppm)}</td>
                                            <td className="px-3 py-2 text-right text-[13px] tabular-nums text-slate-500">{ret ? clp(ret) : '—'}</td>
                                            <td className="px-3 py-2 text-right text-[13px] tabular-nums font-medium text-slate-900">{clp(d.totalPagar)}</td>
                                            <td className="px-3 py-2">
                                                <span className={`text-[12px] whitespace-nowrap tabular-nums ${!cerrada && faltan !== null && faltan < 0 ? 'text-red-600' : !cerrada && faltan !== null && faltan <= 3 ? 'text-amber-700' : 'text-slate-600'}`}>
                                                    {fechaCorta(d.vencimiento)}
                                                    {!cerrada && faltan !== null && faltan >= 0 && faltan <= 7 && <span className="text-slate-400"> · {faltan === 0 ? 'hoy' : `${faltan} d`}</span>}
                                                </span>
                                            </td>
                                            <td className="px-3 py-2">
                                                <PuntoEstado info={ESTADO_F29[d.estado]} />
                                                {d.fueraDePlazo && <p className="text-[10px] text-red-500">pagado fuera de plazo</p>}
                                            </td>
                                            <td className="pl-3 pr-4 py-2">
                                                <span className="flex items-center gap-1.5 justify-end">
                                                    {alertas.length > 0 && (
                                                        <span title={alertas.map(a => a.texto).join('\n')} className="shrink-0 inline-flex">
                                                            <AlertCircle size={14} className={`shrink-0 ${errores ? 'text-red-500' : 'text-amber-500'}`} />
                                                        </span>
                                                    )}
                                                    <Iniciales nombre={d.responsableNombre} />
                                                </span>
                                            </td>
                                        </tr>
                                    );
                                })}
                                {!filtradas.length && (
                                    <tr><td colSpan={11} className="px-4 py-10 text-center text-[12px] text-slate-400">Nada con estos filtros.</td></tr>
                                )}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>

            {abierto && (
                <DetalleF29 id={abierto} equipo={equipo} esAdmin={esAdmin}
                    onCerrar={() => setAbierto(null)} onCambio={cargar} />
            )}

            {modal?.tipo === 'aviso' && (
                <ModalAviso titulo={modal.aviso === 'disponible' ? 'Avisar «F29 disponible para pago»' : 'Avisar «F29 declarado»'}
                    cantidad={modal.ids.length} sinCorreo={modal.sinCorreo} vista={modal.vista}
                    onEnviar={enviarAvisos} onCerrar={() => setModal(null)} />
            )}
            {modal?.tipo === 'guardado' && (
                <ModalEstado titulo="Marcar guardadas en el SII" subtitulo={`${listosParaGuardar} declaración(es) con datos listos`}
                    pideMotivo={false} textoBoton="Marcar guardadas" onConfirmar={marcarGuardadas} onCerrar={() => setModal(null)} />
            )}
            {modal?.tipo === 'utm' && indicadores && (
                <ModalUtm indicadores={indicadores} onGuardar={guardarUtm} onCerrar={() => setModal(null)} />
            )}
        </motion.div>
    );
};

export default IvaMensual;
