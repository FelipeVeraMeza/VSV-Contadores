import CierreMes from '@/components/bancos/CierreMes';
import { useState, useMemo, useEffect } from 'react';
import { Building2, Download, AlertTriangle, CheckCircle2, ArrowDownUp, Copy } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { ordenarCartola, resumenPorMes, duplicadosProbables, etiquetaCuenta, nombreBanco } from '@/lib/cartola';

// MOVIMIENTOS DE LA CARTOLA · 06-10-2026 / 07-10-2026
// 06-10: estado de conciliación (pendiente / conciliado / ignorado) con su
// filtro y los totales del mes.
// 07-10: la vista del CONTADOR, por cuenta y por mes:
//   · saldo inicial, abonos, cargos y saldo final, y si CUADRA (inicial +
//     abonos − cargos = final). Si no cuadra, en qué fila se corta la cadena de
//     saldos: ahí falta un movimiento en la cartola.
//   · los movimientos en el orden REAL del banco (el del mismo día se ordena
//     encadenando saldos; ver lib/cartola.js) y con el saldo de cada fila.
//   · los repetidos (abril-2026 entró dos veces) se marcan y no se suman.
//   · exportar a Excel: hoja «Resumen» y hoja «Movimientos».
const ESTADOS = {
    PENDIENTE: { texto: 'Pendiente', clase: 'bg-slate-100 text-slate-600' },
    CONCILIADO: { texto: 'Conciliado', clase: 'bg-emerald-50 text-emerald-700' },
    IGNORADO: { texto: 'Ignorado', clase: 'bg-amber-50 text-amber-700' },
};
const FILTROS = [
    { id: 'todos', texto: 'Todos' },
    { id: 'PENDIENTE', texto: 'Pendientes' },
    { id: 'CONCILIADO', texto: 'Conciliados' },
    { id: 'IGNORADO', texto: 'Ignorados' },
    { id: 'abonos', texto: 'Solo abonos' },
    { id: 'cargos', texto: 'Solo cargos' },
    // FLOW O BANCO · 30-11-2026. Felipe: «necesito diferenciar entre Flow y
    // bancos, saber de dónde vienen». Flow junta los pagos con tarjeta y los
    // deposita en la cuenta como «TRANSFER DE FLOW SPA»: esa plata ya está
    // en «Pagos por aprobar» como pagos de Flow, no es una transferencia más.
    { id: 'flow', texto: 'Depósitos de Flow' },
    { id: 'directas', texto: 'Transferencias directas' },
];

// Un abono que deposita Flow (liquidación de pagos con tarjeta/Webpay/Khipu).
const esDepositoFlow = (m) => Number(m?.abono) > 0 && /\bFLOW\b/i.test(String(m?.descripcion || ''));

const clp = (n) => (n === null || n === undefined ? '—' : `$${Math.round(Number(n) || 0).toLocaleString('es-CL')}`);
const dia = (f) => (f ? String(f).slice(0, 10).split('-').reverse().join('-') : '—');
const nombreMes = (k) => {
    const [a, m] = k.split('-').map(Number);
    const n = new Date(a, m - 1, 1).toLocaleString('es-CL', { month: 'long' });
    return `${n.charAt(0).toUpperCase()}${n.slice(1)} ${a}`;
};
// ['2026-06', …, '2026-10'] → 'jun–oct 2026' (o 'jun 2026' si es uno).
const rangoMeses = (lista = []) => {
    if (!lista.length) return '';
    const corto = (k) => new Date(Number(k.slice(0, 4)), Number(k.slice(5, 7)) - 1, 1).toLocaleString('es-CL', { month: 'short' }).replace('.', '');
    const a = lista[0]; const b = lista[lista.length - 1];
    if (a === b) return `${corto(a)} ${a.slice(0, 4)}`;
    return a.slice(0, 4) === b.slice(0, 4) ? `${corto(a)}–${corto(b)} ${b.slice(0, 4)}` : `${corto(a)} ${a.slice(0, 4)}–${corto(b)} ${b.slice(0, 4)}`;
};
const leerPreferencia = (k, porDefecto) => { try { return localStorage.getItem(k) || porDefecto; } catch { return porDefecto; } };
const guardarPreferencia = (k, v) => { try { localStorage.setItem(k, v); } catch { /* sin almacenamiento */ } };

const Cifra = ({ titulo, valor, clase = 'text-slate-900', nota }) => (
    // Dos renglones en vez de tres (08-12-2026): la nota va al lado del valor.
    <div className="px-3 py-1.5 min-w-0">
        <div className="text-xs text-slate-500 truncate">{titulo}</div>
        <div className="flex items-baseline gap-1.5 min-w-0" title={nota || undefined}>
            <span className={`text-sm font-semibold tabular-nums whitespace-nowrap ${clase}`}>{valor}</span>
            {nota && <span className="text-xs text-slate-400 truncate">{nota}</span>}
        </div>
    </div>
);

const MovimientosBancarios = ({ movimientos = [], cuenta = null, nombreEmpresa = '' }) => {
    const [searchTerm, setSearchTerm] = useState('');
    const [mesActivo, setMesActivo] = useState('');
    const [filtro, setFiltro] = useState('todos');
    const [orden, setOrden] = useState(() => leerPreferencia('bancos.orden', 'nuevos'));
    const unaCuenta = Boolean(cuenta);

    const repetidos = useMemo(() => duplicadosProbables(movimientos), [movimientos]);
    const validos = useMemo(() => movimientos.filter((m) => !repetidos.has(m.id)), [movimientos, repetidos]);

    // Con una cuenta: resumen con saldos y cuadratura. Con «todas»: solo
    // abonos y cargos (los saldos de cuentas distintas no se encadenan).
    const meses = useMemo(() => {
        if (unaCuenta) return resumenPorMes(validos);
        const porMes = new Map();
        for (const m of validos) {
            const k = String(m.fecha || '').slice(0, 7);
            if (!/^\d{4}-\d{2}$/.test(k)) continue;
            const r = porMes.get(k) || { mes: k, movimientos: 0, abonos: 0, cargos: 0 };
            r.movimientos++; r.abonos += Number(m.abono) || 0; r.cargos += Number(m.cargo) || 0;
            porMes.set(k, r);
        }
        return [...porMes.values()].sort((a, b) => b.mes.localeCompare(a.mes));
    }, [validos, unaCuenta]);

    useEffect(() => {
        if (meses.length && !meses.some((m) => m.mes === mesActivo)) setMesActivo(meses[0].mes);
        if (!meses.length && mesActivo) setMesActivo('');
    }, [meses, mesActivo]);

    const resumen = meses.find((m) => m.mes === mesActivo) || null;
    const cortes = useMemo(() => new Map((resumen?.cortes || []).map((c) => [c.id, c])), [resumen]);

    // Las filas del mes (incluidos los repetidos, marcados) en el orden real.
    const delMes = useMemo(() => {
        const delPeriodo = movimientos.filter((m) => String(m.fecha || '').startsWith(mesActivo));
        const buenos = delPeriodo.filter((m) => !repetidos.has(m.id));
        const ordenados = unaCuenta ? ordenarCartola(buenos) : [...buenos].sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)));
        // Los repetidos, siempre al final: no son parte de la cartola.
        return [...(orden === 'nuevos' ? ordenados.reverse() : ordenados), ...delPeriodo.filter((m) => repetidos.has(m.id))];
    }, [movimientos, mesActivo, repetidos, orden, unaCuenta]);

    const dataFiltrada = useMemo(() => {
        const t = searchTerm.trim().toLowerCase();
        const soloDigitos = t.replace(/\D/g, '');
        return delMes.filter((mov) => {
            if (filtro === 'abonos' && !(Number(mov.abono) > 0)) return false;
            if (filtro === 'cargos' && !(Number(mov.cargo) > 0)) return false;
            if (filtro === 'flow' && !esDepositoFlow(mov)) return false;
            if (filtro === 'directas' && !(Number(mov.abono) > 0 && !esDepositoFlow(mov))) return false;
            if (ESTADOS[filtro] && (mov.estado || 'PENDIENTE') !== filtro) return false;
            if (!t) return true;
            // Buscar por monto: «59500» o «59.500» encuentran el abono de $59.500.
            if (soloDigitos && (String(Math.round(Number(mov.abono) || 0)) === soloDigitos || String(Math.round(Number(mov.cargo) || 0)) === soloDigitos)) return true;
            return mov.descripcion?.toLowerCase().includes(t) || mov.oficina?.toLowerCase().includes(t) || mov.documento?.toString().includes(t);
        });
    }, [delMes, searchTerm, filtro]);

    const porConciliar = useMemo(() => {
        const p = delMes.filter((m) => !repetidos.has(m.id) && (m.estado || 'PENDIENTE') === 'PENDIENTE' && Number(m.abono) > 0);
        return { n: p.length, monto: p.reduce((s, m) => s + (Number(m.abono) || 0), 0) };
    }, [delMes, repetidos]);
    const repetidosDelMes = delMes.filter((m) => repetidos.has(m.id)).length;

    const cambiarOrden = () => {
        const nuevo = orden === 'nuevos' ? 'libro' : 'nuevos';
        setOrden(nuevo); guardarPreferencia('bancos.orden', nuevo);
    };

    const exportar = async () => {
        const { utils, writeFile } = await import('xlsx');
        const nombreCuenta = cuenta ? etiquetaCuenta(cuenta) : 'Todas las cuentas';
        const hojaResumen = [
            ['Empresa', nombreEmpresa || cuenta?.razonSocial || ''],
            ['Cuenta', nombreCuenta],
            ['Período', nombreMes(mesActivo)],
            [],
            ['Saldo inicial', unaCuenta ? resumen?.saldoInicial ?? '' : ''],
            ['Abonos', resumen?.abonos ?? 0],
            ['Cargos', resumen?.cargos ?? 0],
            ['Saldo final', unaCuenta ? resumen?.saldoFinal ?? '' : ''],
            ['Cuadra', unaCuenta ? (resumen?.cuadra ? 'Sí' : `No (diferencia ${resumen?.diferencia ?? 0}; ${resumen?.cortes?.length ?? 0} corte(s))`) : 'No aplica (varias cuentas)'],
            ['Abonos por conciliar', `${porConciliar.n} · ${porConciliar.monto}`],
            ...(repetidosDelMes ? [['Movimientos repetidos excluidos', repetidosDelMes]] : []),
        ];
        const filas = delMes.map((m) => ({
            Fecha: dia(m.fecha),
            ...(unaCuenta ? {} : { Cuenta: `${nombreBanco(m.banco)}${m.numeroCuenta ? ` ${m.numeroCuenta}` : ''}` }),
            Glosa: m.descripcion || '',
            'N° documento': m.documento && m.documento !== '0' ? m.documento : '',
            Oficina: m.oficina || '',
            Cargo: Number(m.cargo) || 0,
            Abono: Number(m.abono) || 0,
            Saldo: Number(m.saldo) || 0,
            Estado: repetidos.has(m.id) ? 'Repetido (no se suma)' : (ESTADOS[m.estado] || ESTADOS.PENDIENTE).texto,
            Nota: [m.notaConciliacion, m.conciliadoNombre && `por ${m.conciliadoNombre}`].filter(Boolean).join(' · '),
        }));
        const libro = utils.book_new();
        utils.book_append_sheet(libro, utils.aoa_to_sheet(hojaResumen), 'Resumen');
        utils.book_append_sheet(libro, utils.json_to_sheet(filas), 'Movimientos');
        const limpio = (t) => String(t).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '');
        writeFile(libro, `Cartola_${limpio(nombreCuenta)}_${mesActivo}.xlsx`);
    };

    return (
        <div className="bg-white rounded-xl border border-[#efe8dd] flex flex-col flex-1 min-h-[420px] overflow-hidden">
            {/* Resumen del período */}
            {resumen && (
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 md:divide-x md:divide-y lg:divide-y-0 divide-[#efe8dd] border-b border-[#efe8dd]">
                    <Cifra titulo="Saldo inicial" valor={unaCuenta ? clp(resumen.saldoInicial) : '—'} nota={unaCuenta ? `al abrir ${nombreMes(mesActivo).toLowerCase()}` : 'elige una cuenta'} />
                    <Cifra titulo="Abonos" valor={clp(resumen.abonos)} clase="text-emerald-700" nota={`${delMes.filter((m) => !repetidos.has(m.id) && Number(m.abono) > 0).length} movimientos`} />
                    <Cifra titulo="Cargos" valor={clp(resumen.cargos)} clase="text-rose-600" nota={`${delMes.filter((m) => !repetidos.has(m.id) && Number(m.cargo) > 0).length} movimientos`} />
                    <Cifra titulo="Saldo final" valor={unaCuenta ? clp(resumen.saldoFinal) : '—'} nota={unaCuenta ? 'según el banco' : 'elige una cuenta'} />
                    <div className="px-3 py-1.5 min-w-0" title={unaCuenta ? 'Saldo inicial + abonos − cargos = saldo final' : 'La cuadratura es por cuenta'}>
                        <div className="text-xs text-slate-500">Cuadratura</div>
                        {!unaCuenta ? (
                            <div className="text-sm text-slate-400">—</div>
                        ) : resumen.cuadra ? (
                            <div className="text-sm font-semibold text-emerald-700 flex items-center gap-1"><CheckCircle2 size={14} /> Cuadra</div>
                        ) : resumen.cuadraMes && resumen.faltan?.length ? (
                            // El mes cuadra por dentro; lo que falta son meses enteros de antes (30-11-2026).
                            <div className="min-w-0" title={`El mes cuadra solo. Pero la cartola anterior cierra en ${clp(resumen.cortes[0]?.esperado)} y este mes abre en ${clp(resumen.cortes[0]?.encontrado)}: faltan las cartolas de ${rangoMeses(resumen.faltan)}.`}>
                                <div className="text-sm font-semibold text-emerald-700 flex items-center gap-1"><CheckCircle2 size={14} /> Cuadra el mes</div>
                                <div className="text-xs text-amber-700 truncate flex items-center gap-1"><AlertTriangle size={11} /> faltan {rangoMeses(resumen.faltan)}</div>
                            </div>
                        ) : (
                            <div className="text-sm font-semibold text-amber-700 flex items-center gap-1" title="Saldo inicial + abonos − cargos no da el saldo final, o la cadena de saldos se corta: falta al menos un movimiento en la cartola.">
                                <AlertTriangle size={14} /> {resumen.cortes.length ? `${resumen.cortes.length} corte(s)` : clp(resumen.diferencia)}
                            </div>
                        )}
                    </div>
                    <Cifra titulo="Abonos por conciliar" valor={porConciliar.n} clase={porConciliar.n ? 'text-amber-700' : 'text-slate-900'} nota={clp(porConciliar.monto)} />
                </div>
            )}

            <div className="px-3 py-2 border-b border-[#efe8dd] space-y-2">
                {repetidos.size > 0 && (
                    <p className="text-xs text-amber-800 bg-amber-50 border border-amber-100 rounded-md px-2.5 py-1.5 flex items-start gap-1.5">
                        <Copy size={13} className="mt-px shrink-0" />
                        <span>
                            {repetidos.size} movimiento(s) están cargados dos veces (la misma cartola por Excel y por el robot). Se muestran tachados y <b>no se suman</b> en los totales.
                            Quedan así hasta que se apruebe su limpieza en la base.
                        </span>
                    </p>
                )}
                {/* Meses a la izquierda y, en la misma fila, el estado contable del
                    mes con el informe PDF (08-12-2026: antes era otra franja entera). */}
                <div className="flex flex-col md:flex-row md:items-center gap-2">
                <div className="flex gap-1.5 overflow-x-auto max-w-full pb-1 min-w-0 flex-1">
                    {meses.length === 0 && (
                        <span className="text-xs text-amber-700 bg-amber-50 px-2.5 py-1 rounded">No hay movimientos cargados{cuenta ? ' en esta cuenta' : ''}</span>
                    )}
                    {meses.map((m) => (
                        <button key={m.mes} onClick={() => setMesActivo(m.mes)}
                            // Un mes que cuadra por dentro pero tiene meses vacíos antes
                            // no «no cuadra»: faltan esos meses (30-11-2026).
                            title={unaCuenta && !m.cuadra
                                ? (m.cuadraMes && m.faltan?.length
                                    ? `Este mes cuadra. Faltan las cartolas de ${rangoMeses(m.faltan)}.`
                                    : 'Este mes no cuadra: falta al menos un movimiento')
                                : undefined}
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs whitespace-nowrap border ${mesActivo === m.mes ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-600 border-[#efe8dd] hover:bg-slate-50'}`}>
                            {nombreMes(m.mes)}
                            {unaCuenta && !m.cuadra && !(m.cuadraMes && m.faltan?.length) && <AlertTriangle size={11} className={mesActivo === m.mes ? 'text-amber-700' : 'text-amber-600'} />}
                        </button>
                    ))}
                </div>
                {unaCuenta && mesActivo && <CierreMes cuentaId={cuenta.id} periodo={mesActivo} enLinea />}
                </div>
                <div className="flex flex-col md:flex-row md:flex-wrap md:items-center gap-1.5">
                    <div className="fila-desliza flex items-center gap-1.5">
                    {FILTROS.map((f) => (
                        <button key={f.id} onClick={() => setFiltro(f.id)}
                            className={`h-7 px-2.5 whitespace-nowrap rounded-md text-xs border ${filtro === f.id ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-600 border-[#efe8dd] hover:bg-slate-50'}`}>
                            {f.texto}
                        </button>
                    ))}
                    </div>
                    <span className="hidden md:block flex-1" />
                    <Input value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)}
                        placeholder="Buscar por glosa, documento o monto…"
                        className="w-full sm:w-64 h-7 bg-slate-50 border-[#efe8dd] text-slate-700 text-xs" />
                    <div className="flex gap-1.5">
                    <button onClick={cambiarOrden} title="Cambiar el orden"
                        className="h-7 px-2.5 rounded-md text-xs border border-[#efe8dd] bg-white text-slate-600 hover:bg-slate-50 inline-flex items-center gap-1">
                        <ArrowDownUp size={12} /> {orden === 'nuevos' ? 'Más nuevos primero' : 'Orden de libro'}
                    </button>
                    <button onClick={exportar} disabled={!mesActivo}
                        className="h-7 px-2.5 rounded-md text-xs border border-[#efe8dd] bg-white text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1 disabled:opacity-50">
                        <Download size={12} /> Excel
                    </button>
                    </div>
                </div>
            </div>

            <div className="flex-1 overflow-auto">
                {dataFiltrada.length === 0 ? (
                    <div className="py-12 flex flex-col items-center justify-center text-slate-400 gap-2">
                        <Building2 className="h-10 w-10 opacity-20" />
                        <p className="text-sm">No hay movimientos para mostrar{mesActivo ? ` en ${nombreMes(mesActivo).toLowerCase()}` : ''}</p>
                    </div>
                ) : (
                    <table className="tarjetas w-full min-w-[860px] text-left text-xs">
                        <thead className="sticky top-0 bg-slate-50 text-xs text-slate-500 z-10">
                            <tr>
                                <th className="px-3 py-2 font-medium">Fecha</th>
                                {!unaCuenta && <th className="px-3 py-2 font-medium">Cuenta</th>}
                                <th className="px-3 py-2 font-medium">Movimiento</th>
                                <th className="px-3 py-2 font-medium">N° doc.</th>
                                <th className="px-3 py-2 font-medium text-right">Cargo</th>
                                <th className="px-3 py-2 font-medium text-right">Abono</th>
                                <th className="px-3 py-2 font-medium text-right">Saldo</th>
                                <th className="px-3 py-2 font-medium">Estado</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                            {dataFiltrada.map((mov, i) => {
                                const repetido = repetidos.has(mov.id);
                                const est = ESTADOS[mov.estado] || ESTADOS.PENDIENTE;
                                const corte = unaCuenta && cortes.get(mov.id);
                                return (
                                    <tr key={mov.id || i} className={`hover:bg-slate-50 ${repetido ? 'opacity-50' : ''}`}>
                                        <td className="px-3 py-1.5 text-slate-500 tabular-nums whitespace-nowrap">
                                            {corte && (
                                                <span className="inline-block mr-1 align-[-2px] text-amber-600"
                                                    title={corte.hueco
                                                        ? `Faltan las cartolas de ${rangoMeses(corte.faltan)}: la anterior cierra en ${clp(corte.esperado)} y este mes abre en ${clp(corte.encontrado)}.`
                                                        : `Antes de este movimiento el saldo debía ser ${clp(corte.esperado)} y es ${clp(corte.encontrado)}: falta un movimiento de ${clp(Math.abs(corte.encontrado - corte.esperado))}.`}>
                                                    <AlertTriangle size={12} />
                                                </span>
                                            )}
                                            {dia(mov.fecha)}
                                        </td>
                                        {!unaCuenta && <td className="px-3 py-1.5 text-slate-500 whitespace-nowrap">{nombreBanco(mov.banco)}{mov.numeroCuenta ? ` ${mov.numeroCuenta}` : ''}</td>}
                                        <td data-titulo className="px-3 py-1.5">
                                            <div className={`flex items-center gap-1.5 text-slate-900 md:max-w-[420px] ${repetido ? 'line-through' : ''}`}
                                                title={[mov.descripcion, mov.oficina].filter(Boolean).join(' · ')}>
                                                {esDepositoFlow(mov) && (
                                                    <span className="shrink-0 rounded px-1.5 py-px text-xs font-semibold bg-sky-100 text-sky-800"
                                                        title="Depósito de Flow: junta varios pagos con tarjeta de clientes. Esos pagos se aprueban en «Pagos por aprobar» como pagos de Flow.">
                                                        Depósito de Flow
                                                    </span>
                                                )}
                                                <span className="md:truncate">{mov.descripcion || 'Sin detalle'}</span>
                                            </div>
                                        </td>
                                        <td className="px-3 py-1.5 text-slate-500 font-mono">{mov.documento && mov.documento !== '0' ? mov.documento : '—'}</td>
                                        <td className="px-3 py-1.5 text-right tabular-nums whitespace-nowrap text-rose-600">{Number(mov.cargo) > 0 ? clp(mov.cargo) : ''}</td>
                                        <td className="px-3 py-1.5 text-right tabular-nums whitespace-nowrap text-emerald-700 font-medium">{Number(mov.abono) > 0 ? clp(mov.abono) : ''}</td>
                                        <td className="px-3 py-1.5 text-right tabular-nums whitespace-nowrap text-slate-700">{clp(mov.saldo)}</td>
                                        <td className="px-3 py-1.5">
                                            {repetido ? (
                                                <span className="inline-block rounded px-1.5 py-px text-xs bg-slate-100 text-slate-500">Repetido</span>
                                            ) : (
                                                <span className={`inline-block rounded px-1.5 py-px text-xs ${est.clase}`}
                                                    title={[mov.notaConciliacion, mov.conciliadoNombre && `por ${mov.conciliadoNombre}`].filter(Boolean).join(' · ') || undefined}>
                                                    {est.texto}
                                                </span>
                                            )}
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                )}
            </div>
        </div>
    );
};

export default MovimientosBancarios;
