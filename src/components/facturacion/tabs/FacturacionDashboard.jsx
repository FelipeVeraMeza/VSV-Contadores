import React, { useEffect, useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { Loader2, ArrowRight, AlertTriangle, RefreshCw, Mail, CheckCircle2 } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth.jsx';
import { getResumenCobrosApi, getCobrosApi, getHistoricoCobrosApi, getControlCobrosApi } from '@/services/cobrosService';
import IndicadoresCobranza from '@/components/facturacion/cobranza/IndicadoresCobranza';

// ===============================================================
// DASHBOARD DE FACTURACIÓN · 29-09-2026
// ---------------------------------------------------------------
// El Cobro del Mes cargaba arriba de la tabla todo el contexto del mes —las
// cuatro cifras, el mostrador de la cobranza y el reparto de lo que está por
// emitir— y en un notebook la tabla quedaba con fila y media visible.
//
// Acá se ve el mes de un vistazo; la lista queda para trabajar. Cada bloque
// lleva al Cobro del Mes ya filtrado en lo que muestra. Todas las cifras salen
// de los mismos endpoints que usa el Cobro del Mes: no pueden discrepar.
// ===============================================================

const clp = (n) => `$${Math.round(Number(n) || 0).toLocaleString('es-CL')}`;
const mesCorto = (p) => new Date(`${String(p).slice(0, 7)}-02`).toLocaleDateString('es-CL', { month: 'short' }).replace('.', '');
const diasDesde = (f) => Math.max(0, Math.floor((Date.now() - new Date(f).getTime()) / 86400000));

const Tarjeta = ({ titulo, accion, onAccion, children, className = '' }) => (
    <section className={`bg-white border border-[#efe8dd] rounded-xl p-4 flex flex-col min-w-0 ${className}`}>
        <header className="flex items-center justify-between gap-2 mb-3">
            <h3 className="text-xs font-medium text-slate-500">{titulo}</h3>
            {accion && (
                <button onClick={onAccion} className="text-xs text-slate-500 hover:text-slate-900 flex items-center gap-1">
                    {accion} <ArrowRight size={12} />
                </button>
            )}
        </header>
        {children}
    </section>
);

const Cifra = ({ label, valor, detalle, tono = 'text-slate-900', onClick }) => (
    <button onClick={onClick} className="text-left bg-white border border-[#efe8dd] rounded-xl px-4 py-3 hover:border-slate-300 transition-colors min-w-0">
        <p className="text-xs text-slate-500 truncate">{label}</p>
        <p className={`text-xl font-semibold tabular-nums leading-tight mt-0.5 ${tono}`}>{valor}</p>
        {detalle && <p className="text-xs text-slate-400 tabular-nums truncate">{detalle}</p>}
    </button>
);

const FacturacionDashboard = () => {
    const { user } = useAuth();
    const navigate = useNavigate();
    const [resumen, setResumen] = useState(null);
    const [vencidos, setVencidos] = useState([]);
    const [historico, setHistorico] = useState([]);
    const [control, setControl] = useState(null);
    const [cargando, setCargando] = useState(true);
    const [error, setError] = useState(null);

    const ir = (filtro) => navigate(`/facturacion?sub=cobranza${filtro ? `&filtro=${filtro}` : ''}`);
    const irMes = (periodo) => navigate(`/facturacion?sub=cobranza&periodo=${periodo}&filtro=POR_EMITIR`);

    const cargar = useCallback(async () => {
        if (!user?.sessionId) return;
        setCargando(true); setError(null);
        try {
            const [r1, r2, r3, r4] = await Promise.all([
                getResumenCobrosApi(user.sessionId),
                getCobrosApi(user.sessionId, { vencidos: true }),
                getHistoricoCobrosApi(user.sessionId, 6),
                getControlCobrosApi(user.sessionId),
            ]);
            const [d1, d2, d3, d4] = await Promise.all([
                r1.json(), r2.json(), r3.json().catch(() => ({})), r4.json().catch(() => ({})),
            ]);
            setControl(d4?.success ? d4 : null);
            if (!d1?.success) throw new Error(d1?.message || 'No se pudo cargar el resumen.');
            setResumen(d1);
            setVencidos((d2?.cobros || []).filter(c => c.vencido));
            setHistorico(d3?.meses || []);
        } catch (e) { setError(e.message); }
        finally { setCargando(false); }
    }, [user?.sessionId]);

    useEffect(() => { cargar(); }, [cargar]);

    if (cargando && !resumen) {
        return <div className="h-full flex items-center justify-center"><Loader2 className="animate-spin text-emerald-500" /></div>;
    }
    if (error) {
        return (
            <div className="h-full flex flex-col items-center justify-center gap-2 text-sm text-slate-500">
                <p>{error}</p>
                <button onClick={cargar} className="text-xs underline">Reintentar</button>
            </div>
        );
    }

    const co = resumen?.cobranza || {};
    const avance = co.emitidoBruto > 0 ? Math.min(100, (co.pagado / co.emitidoBruto) * 100) : 0;
    const bloq = resumen?.bloqueadosMora || 0;
    const listas = resumen?.facturables || 0;
    const enCero = Math.max((resumen?.porEmitir || 0) - listas - bloq, 0);
    const tramos = [
        { n: listas, color: 'bg-emerald-600', texto: `${listas} listos para facturar`, monto: Math.max((resumen?.montoPorEmitir || 0) - (resumen?.montoBloqueadoMora || 0), 0) },
        { n: bloq, color: 'bg-amber-500', texto: `${bloq} bloqueados por deuda`, monto: resumen?.montoBloqueadoMora || 0, filtro: 'VENCIDOS' },
        { n: enCero, color: 'bg-slate-300', texto: `${enCero} sin precio`, monto: 0, filtro: 'POR_EMITIR' },
    ].filter(t => t.n > 0);

    // Deudores: una fila por cliente, sumando si debe más de un mes.
    const porCliente = new Map();
    for (const c of vencidos) {
        const k = c.empresaId || c.razonSocial;
        const prev = porCliente.get(k) || { razonSocial: c.razonSocial, falta: 0, facturas: 0, desde: c.fechaVencimiento };
        prev.falta += Number(c.falta) || 0;
        prev.facturas += 1;
        if (new Date(c.fechaVencimiento) < new Date(prev.desde)) prev.desde = c.fechaVencimiento;
        porCliente.set(k, prev);
    }
    const deudores = [...porCliente.values()].sort((a, b) => b.falta - a.falta);
    const maxHist = Math.max(1, ...historico.map(m => m.facturado));

    return (
        <div className="h-full min-h-0 overflow-y-auto custom-scrollbar flex flex-col gap-3 pb-2">
            {/* Las cuatro cifras del mes. Cada una lleva a la lista filtrada. */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <Cifra label="Por emitir" valor={resumen?.porEmitir ?? 0} detalle={resumen?.sinCrear > 0 ? `faltan ${resumen.sinCrear} por preparar` : clp(resumen?.montoPorEmitir)} onClick={() => ir('POR_EMITIR')} />
                <Cifra label="Pendiente de pago" valor={resumen?.pendientePago ?? 0} detalle={clp(resumen?.montoPendiente)} onClick={() => ir('PENDIENTE_PAGO')} />
                <Cifra label="Vencidos" valor={resumen?.vencidos ?? 0} detalle={clp(resumen?.montoVencido)}
                    tono={resumen?.vencidos > 0 ? 'text-red-600' : 'text-slate-900'} onClick={() => ir('VENCIDOS')} />
                <Cifra label="Total del mes (neto)" valor={clp(resumen?.montoEsperado)} detalle={`${resumen?.total ?? 0} empresas`} onClick={() => ir()} />
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                {/* Cobranza de lo ya emitido: en pesos con IVA, como paga el cliente. */}
                <Tarjeta titulo="Cobranza del mes" accion="Ver pendientes" onAccion={() => ir('PENDIENTE_PAGO')}>
                    {co.emitidoBruto > 0 ? (
                        <>
                            <div className="flex items-baseline justify-between gap-2">
                                <span className="text-2xl font-semibold text-emerald-700 tabular-nums">{Math.round(avance)}%</span>
                                <span className="text-xs text-slate-500">cobrado de {clp(co.emitidoBruto)} emitido</span>
                            </div>
                            <div className="h-2 rounded-full bg-slate-100 overflow-hidden mt-2">
                                <div className="h-full bg-emerald-600" style={{ width: `${avance}%` }} />
                            </div>
                            <div className="grid grid-cols-2 gap-2 mt-3 text-xs">
                                <p className="text-slate-500">Pagado <span className="block text-sm font-semibold text-slate-900 tabular-nums">{clp(co.pagado)}</span></p>
                                <p className="text-slate-500">Por cobrar <span className="block text-sm font-semibold text-amber-700 tabular-nums">{clp(co.falta)}</span></p>
                            </div>
                            <p className="text-xs text-slate-400 tabular-nums mt-2">neto {clp(co.neto)} · IVA {clp(co.iva)} · total {clp(co.bruto)}</p>
                        </>
                    ) : (
                        <p className="text-xs text-slate-400">Todavía no se emite nada este mes.</p>
                    )}
                </Tarjeta>

                {/* Lo que está por emitir y qué pasa con cada parte. */}
                <Tarjeta titulo="Facturación mensual" accion="Ir a facturar" onAccion={() => ir('POR_EMITIR')}>
                    {resumen?.sinCrear > 0 && (
                        <p className="mb-3 text-[13px] text-slate-700">
                            <b className="font-semibold text-slate-900">Falta preparar {resumen.sinCrear} cobro{resumen.sinCrear === 1 ? '' : 's'}</b> · {clp(resumen.montoSinCrear)} neto.
                            Se preparan en Cobranza y después se facturan.
                        </p>
                    )}
                    {resumen?.porEmitir > 0 ? (
                        <>
                            <div className="flex h-2 rounded-full overflow-hidden bg-slate-100 gap-px">
                                {tramos.map((t, i) => <div key={i} className={t.color} style={{ flexGrow: t.n, minWidth: 3 }} />)}
                            </div>
                            <ul className="mt-3 space-y-1.5">
                                {tramos.map((t, i) => (
                                    <li key={i} className="flex items-center justify-between gap-2 text-xs">
                                        <span className="flex items-center gap-2 text-slate-700">
                                            <span className={`w-2 h-2 rounded-full ${t.color}`} /> {t.texto}
                                        </span>
                                        <span className="flex items-center gap-2">
                                            {t.monto > 0 && <span className="tabular-nums text-slate-600">{clp(t.monto)}</span>}
                                            {t.filtro && <button onClick={() => ir(t.filtro)} className="text-xs text-slate-400 hover:text-slate-900 underline decoration-dotted">ver</button>}
                                        </span>
                                    </li>
                                ))}
                            </ul>
                            {bloq > 0 && (
                                <p className="text-xs text-amber-700 mt-3 flex items-start gap-1.5">
                                    <AlertTriangle size={12} className="mt-0.5 shrink-0" />
                                    Si algún pago quedó sin registrar, ese cliente se está quedando sin facturar.
                                </p>
                            )}
                        </>
                    ) : resumen?.sinCrear > 0 ? null : (
                        <p className="text-xs text-slate-500">No queda nada por emitir este mes.</p>
                    )}
                </Tarjeta>
            </div>

            {/* LO QUE HAY QUE REVISAR · 29-09-2026: los correos de las facturas del
                mes y lo que quedó sin emitir de meses anteriores. Ninguna de las
                dos cosas se veía sin ir a buscarla. */}
            {control && (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                    <Tarjeta titulo="Correos de las facturas del mes" accion="Ver en Cobranza"
                        onAccion={() => ir('CORREO')}>
                        {control.correos.total === 0 ? (
                            <p className="text-xs text-slate-400">Todavía no hay facturas emitidas este mes.</p>
                        ) : (
                            <div className="grid grid-cols-3 gap-2">
                                <div>
                                    <p className="text-xs text-slate-500 flex items-center gap-1"><CheckCircle2 size={11} className="text-emerald-600" /> Enviados</p>
                                    <p className="text-xl font-semibold tabular-nums text-slate-900">{control.correos.enviados}</p>
                                </div>
                                <div>
                                    <p className="text-xs text-slate-500">Fallidos</p>
                                    <p className={`text-xl font-semibold tabular-nums ${control.correos.fallidos > 0 ? 'text-red-600' : 'text-slate-300'}`}>{control.correos.fallidos}</p>
                                </div>
                                <div>
                                    <p className="text-xs text-slate-500 flex items-center gap-1"><Mail size={11} /> Sin enviar</p>
                                    <p className={`text-xl font-semibold tabular-nums ${control.correos.sinEnviar > 0 ? 'text-amber-700' : 'text-slate-300'}`}>{control.correos.sinEnviar}</p>
                                </div>
                            </div>
                        )}
                        {(control.correos.fallidos > 0 || control.correos.sinEnviar > 0) && (
                            <p className="text-xs text-amber-700 mt-2">
                                Hay clientes que no recibieron su factura por correo. Envíalas desde Cobranza → «Correo con problema».
                            </p>
                        )}
                    </Tarjeta>

                    <Tarjeta titulo="Quedó por emitir en meses anteriores">
                        {control.porEmitirAnteriores.length === 0 ? (
                            <p className="text-xs text-slate-400 flex items-center gap-1.5"><CheckCircle2 size={12} className="text-emerald-600" /> No quedó nada pendiente de meses anteriores.</p>
                        ) : (
                            <>
                                <ul className="divide-y divide-[#f5f0e8]">
                                    {control.porEmitirAnteriores.map(m => (
                                        <li key={m.periodo} className="flex items-center justify-between gap-2 py-1.5 text-xs">
                                            {/* Mayúscula solo en la primera letra: con `capitalize`
                                                salía «Enero De 2026 · 4 Cobros». */}
                                            <span className="text-slate-800">
                                                {(t => t.charAt(0).toUpperCase() + t.slice(1))(
                                                    new Date(`${m.periodo}-02`).toLocaleDateString('es-CL', { month: 'long', year: 'numeric' }))}
                                                <span className="text-slate-400"> · {m.n} cobro{m.n === 1 ? '' : 's'}</span>
                                            </span>
                                            <span className="flex items-center gap-3">
                                                <span className="tabular-nums text-amber-700 font-semibold">{clp(m.monto)}</span>
                                                <button onClick={() => irMes(m.periodo)} className="text-xs text-slate-500 hover:text-slate-900 underline decoration-dotted">revisar</button>
                                            </span>
                                        </li>
                                    ))}
                                </ul>
                                <p className="text-xs text-slate-500 mt-2">
                                    Nadie los facturó y no aparecen en el mes actual. Revisa si se deben cobrar o si hay que darlos de baja.
                                </p>
                            </>
                        )}
                    </Tarjeta>
                </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-5 gap-3">
                {/* Quién debe, de mayor a menor. */}
                <Tarjeta titulo={`Deudores · ${deudores.length}`} accion="Ver todos" onAccion={() => ir('VENCIDOS')} className="lg:col-span-3">
                    {deudores.length === 0 ? (
                        <p className="text-xs text-slate-400">Nadie debe facturas vencidas.</p>
                    ) : (
                        <ul className="divide-y divide-[#f5f0e8]">
                            {deudores.slice(0, 8).map((d, i) => (
                                <li key={i} className="flex items-center justify-between gap-3 py-1.5 text-xs">
                                    <span className="truncate text-slate-800">{d.razonSocial}</span>
                                    <span className="flex items-center gap-3 shrink-0">
                                        <span className="text-xs text-slate-400">
                                            {d.facturas > 1 ? `${d.facturas} facturas · ` : ''}hace {diasDesde(d.desde)} días
                                        </span>
                                        <span className="font-semibold text-red-600 tabular-nums w-20 text-right">{clp(d.falta)}</span>
                                    </span>
                                </li>
                            ))}
                        </ul>
                    )}
                    {deudores.length > 8 && <p className="text-xs text-slate-400 mt-2">y {deudores.length - 8} más.</p>}
                </Tarjeta>

                {/* Los últimos seis meses: facturado (neto) y cuánto de eso ya se pagó. */}
                <Tarjeta titulo="Últimos 6 meses (neto)" className="lg:col-span-2">
                    {historico.length === 0 ? (
                        <p className="text-xs text-slate-400">Sin datos todavía.</p>
                    ) : (
                        <>
                            <div className="flex items-end gap-2 h-32">
                                {historico.map((m) => {
                                    const alto = (m.facturado / maxHist) * 100;
                                    const pagado = m.facturado > 0 ? Math.min(100, (m.pagado / m.facturado) * 100) : 0;
                                    return (
                                        <div key={m.periodo} className="flex-1 flex flex-col items-center gap-1 min-w-0 h-full justify-end"
                                            title={`${m.periodo}: facturado ${clp(m.facturado)} · pagado ${clp(m.pagado)} · pendiente ${clp(m.pendiente)}`}>
                                            <div className="w-full max-w-[36px] rounded-t-md bg-slate-200 relative overflow-hidden" style={{ height: `${Math.max(alto, 2)}%` }}>
                                                <div className="absolute bottom-0 left-0 right-0 bg-emerald-600" style={{ height: `${pagado}%` }} />
                                            </div>
                                            <span className="text-xs text-slate-500">{mesCorto(m.periodo)}</span>
                                        </div>
                                    );
                                })}
                            </div>
                            <p className="text-xs text-slate-400 mt-2 flex items-center gap-3">
                                <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-sm bg-emerald-600" /> pagado</span>
                                <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-sm bg-slate-200" /> facturado</span>
                            </p>
                        </>
                    )}
                </Tarjeta>
            </div>

            {/* Tasa de cobro, proyección y quién se atrasa (27-10-2026). */}
            <IndicadoresCobranza sessionId={user?.sessionId} />

            <button onClick={cargar} className="self-end text-xs text-slate-400 hover:text-slate-700 flex items-center gap-1">
                <RefreshCw size={11} className={cargando ? 'animate-spin' : ''} /> Actualizar
            </button>
        </div>
    );
};

export default FacturacionDashboard;
