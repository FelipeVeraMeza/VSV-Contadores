// =====================================================================
// PREVIRED DEL MES · 20-10-2026
// ---------------------------------------------------------------------
// Una fila por cliente con trabajadores. El mes es el de las
// remuneraciones (las de septiembre se pagan en octubre). Mismo
// esqueleto que el F29: tarjetas que filtran, tabla densa, detalle al
// lado y acciones masivas solo con filas elegidas.
// =====================================================================
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import { Loader2, Search, AlertTriangle, RefreshCw, Download, Send, KeyRound, Plus } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth.jsx';
import { toast } from '@/components/ui/use-toast';
import { useEmpresasLista } from '@/hooks/useEmpresasLista';
import { ESTADO_PREVIRED, periodoQueToca, periodoValido, nombrePeriodo, diasHasta } from '@/lib/declaraciones';
import {
    listarPreviredApi, generarPreviredApi, crearPlanillaApi, avisarPreviredApi, progresoAvisosPreviredApi, leerOFallar,
} from '@/services/declaracionesService';
import { descargarCsv } from '@/services/rrhhReportes';
import {
    clp, fechaCorta, claveCamel, Kpi, PuntoEstado, Iniciales, SelectorMes, Pildoras, Boton, ModalAviso, BarraProgreso,
    Modal, Campo, inputCls,
} from './comunes';
import DetallePrevired from './DetallePrevired';

const FILTROS = [
    { id: 'todos', label: 'Todas' },
    { id: 'preparar', label: 'Por preparar', estados: ['pendiente', 'datos_listos'] },
    { id: 'validada', label: 'Por cargar', estados: ['validada'] },
    { id: 'cargada', label: 'Por avisar', estados: ['cargada'] },
    { id: 'notificada', label: 'Esperando pago', estados: ['notificada', 'dnp'] },
    { id: 'vencida', label: 'Vencidas', estados: ['vencida'] },
    { id: 'pagada', label: 'Pagadas', estados: ['pagada'] },
    { id: 'errores', label: 'Con errores' },
];

const PreviredMensual = () => {
    const { user } = useAuth();
    const sid = user?.sessionId;
    const [params, setParams] = useSearchParams();
    const periodo = periodoValido(params.get('periodo')) || periodoQueToca();
    const setPeriodo = (p) => { const n = new URLSearchParams(params); n.set('periodo', p); setParams(n, { replace: true }); };
    const { empresas } = useEmpresasLista();

    const [datos, setDatos] = useState(null);
    const [cargando, setCargando] = useState(true);
    const [filtro, setFiltro] = useState('todos');
    const [busqueda, setBusqueda] = useState('');
    const [seleccion, setSeleccion] = useState(() => new Set());
    const [abierto, setAbierto] = useState(null);
    const [generando, setGenerando] = useState(false);
    const [modal, setModal] = useState(null);
    const [avisos, setAvisos] = useState(null);

    const cargar = useCallback(async () => {
        if (!sid) return;
        try { setDatos(await leerOFallar(listarPreviredApi(sid, periodo))); }
        catch (e) { toast({ variant: 'destructive', title: 'No se pudo cargar el mes', description: e.message }); }
        finally { setCargando(false); }
    }, [sid, periodo]);
    useEffect(() => { setCargando(true); setSeleccion(new Set()); cargar(); }, [cargar]);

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

    const planillas = datos?.planillas || [];
    const resumen = datos?.resumen || {};
    const porEstado = resumen.porEstado || {};
    const n = (e) => porEstado[claveCamel(e)] || 0;

    const filtradas = useMemo(() => {
        const f = FILTROS.find(x => x.id === filtro);
        const q = busqueda.trim().toLowerCase();
        return planillas.filter(p => {
            if (f?.estados && !f.estados.includes(p.estado)) return false;
            if (filtro === 'errores' && !(p.errores > 0)) return false;
            if (q && !`${p.razonSocial} ${p.rut || ''}`.toLowerCase().includes(q)) return false;
            return true;
        });
    }, [planillas, filtro, busqueda]);

    const elegidas = filtradas.filter(p => seleccion.has(p.id));
    const todas = filtradas.length > 0 && elegidas.length === filtradas.length;
    const alternar = (id) => setSeleccion(prev => { const s = new Set(prev); if (s.has(id)) s.delete(id); else s.add(id); return s; });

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

    const abrirAviso = () => {
        const aptas = elegidas.filter(p => ['cargada', 'notificada', 'vencida', 'dnp'].includes(p.estado));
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

    const exportar = () => descargarCsv(
        `previred_resumen_${periodo}.csv`,
        ['Empresa', 'RUT', 'Estado', 'Vence', 'Trabajadores', 'AFP', 'Salud', 'Cesantía', 'Mutual', 'Total', 'Errores', 'Responsable'],
        filtradas.map(p => [p.razonSocial, p.rut, ESTADO_PREVIRED[p.estado]?.label, p.vencimiento, p.trabajadores,
            p.totales?.afp || 0, p.totales?.salud || 0, p.totales?.afc || 0, p.totales?.mutual || 0, p.totalPagar, p.errores, p.responsableNombre || ''])
    );

    const conPlanilla = new Set(planillas.map(p => p.empresaId));

    return (
        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="flex flex-col gap-3 h-full min-h-0">
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 flex-shrink-0">
                <Kpi label="Por preparar" value={n('pendiente') + n('datos_listos')} onClick={() => setFiltro('preparar')} activo={filtro === 'preparar'} />
                <Kpi label="Validadas por cargar" value={n('validada')} onClick={() => setFiltro('validada')} activo={filtro === 'validada'} />
                <Kpi label="Esperando pago" value={n('cargada') + n('notificada') + n('dnp')}
                    sub={resumen.totalPagar > 0 ? `${clp(resumen.totalPagar)} por pagar` : undefined}
                    onClick={() => setFiltro('notificada')} activo={filtro === 'notificada'} />
                <Kpi label="Vencidas" value={n('vencida')} acento={n('vencida') ? 'text-red-600' : 'text-slate-900'}
                    onClick={() => setFiltro('vencida')} activo={filtro === 'vencida'} />
                <Kpi label="Pagadas" value={n('pagada')} sub={`${resumen.trabajadores || 0} trabajadores`}
                    onClick={() => setFiltro('pagada')} activo={filtro === 'pagada'} />
            </div>

            {datos?.layout && !datos.layout.validado && (
                <div className="flex items-start gap-2 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 flex-shrink-0">
                    <AlertTriangle size={14} className="shrink-0 mt-0.5" />
                    <span>
                        <span className="font-semibold">El archivo de carga masiva todavía no se probó contra Previred.</span>{' '}
                        Antes del primer uso real hay que contrastar el formato con el instructivo vigente y hacer una carga de prueba con un cliente.
                        Mientras tanto, la vista «para carga manual» de cada planilla sirve igual.
                    </span>
                </div>
            )}

            {resumen.sinGenerar > 0 && (
                <div className="flex items-center gap-2 text-xs text-sky-800 bg-sky-50 border border-sky-200 rounded-lg px-3 py-2 flex-shrink-0">
                    <AlertTriangle size={14} className="shrink-0" />
                    <span className="flex-1"><span className="font-semibold">{resumen.sinGenerar} cliente{resumen.sinGenerar === 1 ? '' : 's'} con trabajadores</span> sin planilla de {nombrePeriodo(periodo)}.</span>
                    <Boton onClick={generar} cargando={generando}>Generar {resumen.sinGenerar}</Boton>
                </div>
            )}

            {avisos && (avisos.activo || avisos.errores?.length > 0) && (
                <BarraProgreso progreso={avisos} texto={avisos.activo ? 'Enviando avisos…' : `Avisos: ${avisos.enviados} enviados, ${avisos.fallidos} fallidos`} />
            )}

            <div className="flex flex-col lg:flex-row lg:items-center gap-2.5 flex-shrink-0">
                <SelectorMes periodo={periodo} onChange={setPeriodo} etiqueta="Remuneraciones de" />
                <div className="relative flex-1 min-w-[180px]">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={14} />
                    <input placeholder="Buscar empresa o RUT…" value={busqueda} onChange={(e) => setBusqueda(e.target.value)}
                        className="w-full pl-9 pr-3 py-1.5 bg-white border border-[#efe8dd] rounded-lg text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:border-slate-400" />
                </div>
                <Boton onClick={() => setModal({ tipo: 'nueva' })} title="Para un cliente que lleva los sueldos fuera del sistema"><Plus size={13} /> Agregar cliente</Boton>
                <Boton onClick={exportar}><Download size={13} /> Exportar</Boton>
                <Boton onClick={() => { setCargando(true); cargar(); }} title="Recargar"><RefreshCw size={13} /></Boton>
            </div>

            {/* Los filtros en su propia línea: junto a los controles se partían en dos y apretaban el buscador. */}
            <div className="flex-shrink-0">
                <Pildoras valor={filtro} onChange={setFiltro}
                    opciones={FILTROS.map(f => ({ ...f, n: f.id === 'todos' ? planillas.length
                        : f.id === 'errores' ? planillas.filter(p => p.errores > 0).length
                            : (f.estados || []).reduce((s, e) => s + n(e), 0) }))} />
            </div>

            {elegidas.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 bg-slate-900 text-white rounded-lg px-3 py-2 flex-shrink-0">
                    <span className="text-xs mr-1"><span className="font-semibold tabular-nums">{elegidas.length}</span> elegida{elegidas.length === 1 ? '' : 's'}</span>
                    <button onClick={abrirAviso} disabled={avisos?.activo}
                        className="flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-md bg-white/10 hover:bg-white/20 disabled:opacity-40">
                        <Send size={13} /> Avisar al cliente
                    </button>
                    <button onClick={() => setSeleccion(new Set())} className="ml-auto text-xs text-white/70 hover:text-white">Quitar selección</button>
                </div>
            )}

            <div className="flex-1 min-h-0 flex flex-col">
                {cargando ? (
                    <div className="flex items-center justify-center py-16 rounded-xl border border-[#efe8dd] bg-white"><Loader2 className="h-5 w-5 text-slate-400 animate-spin" /></div>
                ) : !planillas.length ? (
                    <div className="flex flex-col items-center justify-center gap-2 py-16 rounded-xl border border-[#efe8dd] bg-white text-center">
                        <p className="text-[13px] text-slate-700">No hay planillas de {nombrePeriodo(periodo)}.</p>
                        <p className="text-[11px] text-slate-400 max-w-sm">Se crean solas para los clientes con trabajadores en Remuneraciones o marcados con Previred en su ficha.</p>
                        <div className="flex gap-2 mt-2">
                            <Boton primario onClick={generar} cargando={generando}>Generar el mes</Boton>
                            <Boton onClick={() => setModal({ tipo: 'nueva' })}><Plus size={13} /> Agregar cliente</Boton>
                        </div>
                    </div>
                ) : (
                    <div className="min-h-0 overflow-auto rounded-xl border border-[#efe8dd] bg-white">
                        <table className="w-full min-w-[900px] text-left border-collapse">
                            <thead className="bg-slate-50/80 sticky top-0 z-10 backdrop-blur">
                                <tr className="border-b border-[#efe8dd] text-[11px] text-slate-500">
                                    <th className="pl-4 pr-1 py-2 w-[1%]">
                                        <input type="checkbox" checked={todas} onChange={() => setSeleccion(todas ? new Set() : new Set(filtradas.map(p => p.id)))} className="accent-slate-900" aria-label="Elegir todas" />
                                    </th>
                                    <th className="px-3 py-2 font-medium">Empresa</th>
                                    <th className="px-3 py-2 font-medium text-right">Trab.</th>
                                    <th className="px-3 py-2 font-medium text-right">AFP</th>
                                    <th className="px-3 py-2 font-medium text-right">Salud</th>
                                    <th className="px-3 py-2 font-medium text-right">Cesantía</th>
                                    <th className="px-3 py-2 font-medium text-right">Mutual</th>
                                    <th className="px-3 py-2 font-medium text-right">Total</th>
                                    <th className="px-3 py-2 font-medium">Vence</th>
                                    <th className="px-3 py-2 font-medium">Estado</th>
                                    <th className="pl-3 pr-4 py-2 w-[1%]"></th>
                                </tr>
                            </thead>
                            <tbody>
                                {filtradas.map(p => {
                                    const faltan = diasHasta(p.vencimiento);
                                    const cerrada = ['pagada', 'sin_trabajadores'].includes(p.estado);
                                    return (
                                        <tr key={p.id} onClick={() => setAbierto(p.id)}
                                            className={`border-b border-[#f5f0e8] last:border-0 hover:bg-slate-50/60 cursor-pointer ${seleccion.has(p.id) ? 'bg-slate-50' : ''}`}>
                                            <td className="pl-4 pr-1 py-2" onClick={(e) => e.stopPropagation()}>
                                                <input type="checkbox" checked={seleccion.has(p.id)} onChange={() => alternar(p.id)} className="accent-slate-900" aria-label={`Elegir ${p.razonSocial}`} />
                                            </td>
                                            <td className="px-3 py-2">
                                                <span className="flex items-center gap-2 min-w-0">
                                                    <span className="text-[13px] text-slate-800 truncate max-w-[280px]" title={p.razonSocial}>{p.razonSocial}</span>
                                                    {!p.tieneClave && <span title="Sin clave de Previred registrada"><KeyRound size={12} className="text-amber-500 shrink-0" /></span>}
                                                </span>
                                                <span className="text-[11px] text-slate-400 tabular-nums">{p.rut || '—'}</span>
                                            </td>
                                            <td className="px-3 py-2 text-right text-[13px] tabular-nums text-slate-700">{p.trabajadores}</td>
                                            <td className="px-3 py-2 text-right text-[13px] tabular-nums text-slate-700">{clp(p.totales?.afp)}</td>
                                            <td className="px-3 py-2 text-right text-[13px] tabular-nums text-slate-700">{clp(p.totales?.salud)}</td>
                                            <td className="px-3 py-2 text-right text-[13px] tabular-nums text-slate-700">{clp(p.totales?.afc)}</td>
                                            <td className="px-3 py-2 text-right text-[13px] tabular-nums text-slate-700">{clp(p.totales?.mutual)}</td>
                                            <td className="px-3 py-2 text-right text-[13px] tabular-nums font-medium text-slate-900">{clp(p.totalPagar)}</td>
                                            <td className="px-3 py-2">
                                                <span className={`text-[12px] tabular-nums whitespace-nowrap ${!cerrada && faltan !== null && faltan < 0 ? 'text-red-600' : !cerrada && faltan !== null && faltan <= 3 ? 'text-amber-700' : 'text-slate-600'}`}>
                                                    {fechaCorta(p.vencimiento)}
                                                </span>
                                            </td>
                                            <td className="px-3 py-2">
                                                <PuntoEstado info={ESTADO_PREVIRED[p.estado]} />
                                                {p.errores > 0 && <p className="text-[10px] text-red-500">{p.errores} error{p.errores === 1 ? '' : 'es'}</p>}
                                            </td>
                                            <td className="pl-3 pr-4 py-2"><Iniciales nombre={p.responsableNombre} /></td>
                                        </tr>
                                    );
                                })}
                                {!filtradas.length && <tr><td colSpan={11} className="px-4 py-10 text-center text-[12px] text-slate-400">Nada con estos filtros.</td></tr>}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>

            {abierto && <DetallePrevired id={abierto} equipo={datos?.equipo || []} onCerrar={() => setAbierto(null)} onCambio={cargar} />}

            {modal?.tipo === 'aviso' && (
                <ModalAviso titulo="Avisar cotizaciones Previred" cantidad={modal.ids.length} sinCorreo={modal.sinCorreo}
                    onEnviar={enviar} onCerrar={() => setModal(null)} />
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
