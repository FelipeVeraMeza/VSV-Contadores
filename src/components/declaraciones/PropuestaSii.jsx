// =====================================================================
// «PARA EL SII» CON LA PROPUESTA DEL SII AL LADO · 14-12-2026
// ---------------------------------------------------------------------
// Las líneas para copiar al formulario y, si ya se leyó la propuesta de
// «Declarar y Pagar F29», lo que dice el SII en cada código: lo que no
// cuadra se marca. «Iniciar» lanza el robot: acepta los asistentes, confirma,
// lee la propuesta y GUARDA el formulario en el SII. Nunca lo envía: enviar
// sigue siendo de una persona, en el SII (src/services/propuestaF29Sii.js).
// =====================================================================
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Copy, Check, Play, Loader2 } from 'lucide-react';
import { toast } from '@/components/ui/use-toast';
import { compararConPropuesta, compararComprasVentas, TOLERANCIA_RCV } from '@/lib/propuestaF29';
import { FALLA_EXTRACCION } from '@/lib/declaraciones';
import { leerPropuestaSiiApi, progresoPropuestaSiiApi, leerOFallar } from '@/services/declaracionesService';
import { clp, Seccion, Boton } from './comunes';

const fechaHora = (v) => (v ? new Date(v).toLocaleString('es-CL', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '');
const montoTxt = (l, v) => (l.esTasa ? `${String(v).replace('.', ',')} %` : clp(v));

const Franja = ({ tono, children }) => {
    const c = { rojo: 'text-red-800 bg-red-50 border-red-200', ambar: 'text-amber-900 bg-amber-50 border-amber-200',
        verde: 'text-emerald-800 bg-emerald-50 border-emerald-200', gris: 'text-slate-700 bg-slate-50 border-slate-200' }[tono];
    return <div className={`text-[12px] rounded-lg border px-3 py-2 ${c}`}>{children}</div>;
};

/**
 * @param d         la declaración (con propuestaSii y propuestaSiiFalla del servidor)
 * @param completa  entrada + calculados, en snake_case (lo que se ve en pantalla)
 * @param onLeida   recargar la declaración cuando termina una lectura
 * @param onClave   abrir la ventana de la clave nueva (clave rechazada)
 */
export const PropuestaSii = ({ sid, d, completa, esAdmin, onLeida, onClave, copiar, copiado }) => {
    const [leyendo, setLeyendo] = useState(null); // texto del avance mientras corre
    const sondeo = useRef(null);
    const propuesta = d.propuestaSii;
    // El intento fallido solo importa si es posterior a la última lectura buena.
    const falla = d.propuestaSiiFalla && (!propuesta || new Date(d.propuestaSiiFalla.fecha) > new Date(propuesta.fecha))
        ? d.propuestaSiiFalla : null;

    const seguir = useCallback(async () => {
        clearTimeout(sondeo.current);
        try {
            const p = await leerOFallar(progresoPropuestaSiiApi(sid, d.id));
            if (p.activo) {
                setLeyendo(p.detalle || 'Leyendo…');
                sondeo.current = setTimeout(seguir, 3000);
                return;
            }
            setLeyendo((antes) => {
                if (antes !== null && p.fin) {
                    if (p.error) {
                        toast({ variant: 'destructive', title: p.falla === 'clave' ? 'La clave del SII no es correcta' : 'No se pudo leer la propuesta', description: p.error });
                        if (p.falla === 'clave' && esAdmin) onClave?.(p.error);
                    } else if (p.yaDeclarado) {
                        toast({ title: 'El SII ya tiene una declaración de este mes' });
                    } else if (p.sinMovimiento?.declarado) {
                        toast({ title: 'Declarada sin movimiento en el SII', description: 'Todo estaba en $0: el robot la presentó y quedó «Declarado».' });
                    } else if (p.sinInformacion) {
                        toast({ title: 'Sin movimientos en el SII: hay que hacerla a mano', description: 'El SII no tiene información de este mes. Declárala con «Declarar sin movimiento» en el SII y después márcala declarada.' });
                    } else if (p.guardada) {
                        toast({ title: 'El SII tiene un F29 guardado de este mes', description: 'El robot se detuvo ahí: no elige por ti.' });
                    } else {
                        const total = p.total != null ? `Total a pagar según el SII: ${clp(p.total)}.` : '';
                        if (p.guardadoSii?.guardado) {
                            toast({ title: 'Formulario guardado en el SII (sin enviar)', description: total || undefined });
                        } else {
                            toast({ variant: 'destructive', title: p.guardadoSii?.bloqueado ? 'No se guardó en el SII: no coincide con nuestros datos' : 'Propuesta leída, pero el formulario no se guardó', description: `${p.guardadoSii?.mensaje || ''} ${total}`.trim() });
                        }
                    }
                    onLeida?.();
                }
                return null;
            });
        } catch { setLeyendo(null); }
    }, [sid, d.id, esAdmin, onLeida, onClave]);

    // Al abrir: si hay una lectura corriendo (la lanzó otro o se cerró el panel), engancharse.
    useEffect(() => {
        (async () => {
            try {
                const p = await leerOFallar(progresoPropuestaSiiApi(sid, d.id));
                if (p.activo) { setLeyendo(p.detalle || 'Leyendo…'); sondeo.current = setTimeout(seguir, 3000); }
            } catch { /* sin avance */ }
        })();
        return () => clearTimeout(sondeo.current);
    }, [sid, d.id, seguir]);

    const leer = async () => {
        try {
            await leerOFallar(leerPropuestaSiiApi(sid, d.id));
            setLeyendo('Entrando al SII…');
            sondeo.current = setTimeout(seguir, 3000);
        } catch (e) {
            toast({ variant: 'destructive', title: 'No se pudo iniciar en el SII', description: e.message });
            if (['clave', 'sin_clave'].includes(e.datos?.falla) && esAdmin) onClave?.(e.message, e.datos.falla);
        }
    };

    const conSii = propuesta && !propuesta.yaDeclarado && !propuesta.guardada && !propuesta.sinInformacion;
    const { lineas, distintas } = compararConPropuesta(completa, conSii ? propuesta : null);
    const nuestros = new Set(lineas.map(l => l.codigo));
    const otras = conSii ? Object.entries(propuesta.codigos || {}).filter(([c]) => !nuestros.has(c)) : [];
    // El SII marca «No realizado» ANTES de que el robot entre: el que el robot
    // aceptó (PPM que coincide) ya no está sin hacer.
    const sinHacer = (conSii && propuesta.asistentes || []).filter(a => !a.realizado && !a.aceptado && !a.revisionPpm?.ok);
    const rcv = conSii ? compararComprasVentas(completa, propuesta) : null;
    // LA VENTANA DEL PPM (15-12-2026): el robot la acepta solo si coincide.
    const ppmSii = conSii ? (propuesta.asistentes || []).find(a => a.revisionPpm)?.revisionPpm : null;
    // Manda la tasa del SII (Felipe, 15-12-2026): el robot la guarda en la ficha.
    const sinVentasPpm = ppmSii?.ok && ppmSii.sii?.base === 0 && !ppmSii.sii?.ppm;
    const tasaGuardada = ppmSii?.ok ? ppmSii.tasaParaFicha : null;

    return (
        <Seccion titulo="Para copiar al SII" extra={
            <span className="flex items-center gap-3">
                <span className="text-[11px] text-slate-400">Clic en una línea para copiar el monto</span>
                {esAdmin && (leyendo !== null
                    ? <span className="inline-flex items-center gap-1.5 text-[12px] text-slate-600"><Loader2 size={13} className="animate-spin" /> {leyendo}</span>
                    : <Boton primario onClick={leer} title="Entra al SII con el RUT y la clave de la empresa, revisa el PPM y lo acepta si coincide (la tasa la da el SII y queda en la ficha), confirma, lee la propuesta y guarda el formulario si todo coincide. Nunca lo envía.">
                        <Play size={13} /> Iniciar
                    </Boton>)}
            </span>
        }>
            <div className="space-y-2 mb-2">
                {falla && (
                    <Franja tono={falla.falla === 'clave' ? 'rojo' : 'ambar'}>
                        <span className="font-medium">{FALLA_EXTRACCION[falla.falla]?.t || 'No se pudo leer la propuesta'}.</span> {falla.motivo}
                        {esAdmin && ['clave', 'sin_clave'].includes(falla.falla) && (
                            <button type="button" onClick={() => onClave?.(falla.motivo, falla.falla)} className="ml-2 underline font-medium">
                                {FALLA_EXTRACCION[falla.falla].boton}
                            </button>
                        )}
                        <span className="block text-[11px] opacity-70">{falla.usuario || 'Sistema'} · {fechaHora(falla.fecha)}</span>
                    </Franja>
                )}
                {propuesta?.guardada && (
                    <Franja tono="ambar">{propuesta.mensaje} El robot se detuvo sin elegir. · {fechaHora(propuesta.fecha)}</Franja>
                )}
                {propuesta?.sinInformacion && propuesta.sinMovimiento?.declarado && (
                    <Franja tono="verde">
                        <span className="font-medium">Declarada sin movimiento en el SII por el robot.</span> {propuesta.sinMovimiento.mensaje} · {fechaHora(propuesta.fecha)}
                        <span className="block">El SII no tenía información del mes y nuestro F29 estaba todo en $0. El certificado se obtiene en «Consulta de Estado» del SII.</span>
                    </Franja>
                )}
                {propuesta?.sinInformacion && !propuesta.sinMovimiento?.declarado && (
                    <Franja tono="ambar">
                        <span className="font-medium">Sin movimientos en el SII: hay que hacerla a mano.</span> «{propuesta.mensaje}» · {fechaHora(propuesta.fecha)}
                        {propuesta.sinMovimiento?.mensaje && <span className="block font-medium">{propuesta.sinMovimiento.mensaje}</span>}
                        <span className="block">No hay propuesta que comparar. El SII ofrece {(propuesta.opciones?.length ? propuesta.opciones : ['Declarar sin movimiento', 'Formulario en Pantalla', 'Upload']).map(o => `«${o}»`).join(', ')}.
                            El robot la presenta sin movimiento solo cuando todo nuestro F29 está en $0; si no, la presenta una persona.</span>
                    </Franja>
                )}
                {propuesta?.yaDeclarado && (
                    <Franja tono="ambar">
                        <span className="font-medium">El SII ya tiene este mes declarado.</span> «{propuesta.mensaje}» · {fechaHora(propuesta.fecha)}
                        <span className="block">El robot no la rehace: rectificar es presentar otra declaración y lo hace una persona en el SII. Si lo declarado es lo del cálculo, márcalo declarado.</span>
                    </Franja>
                )}
                {conSii && (
                    <Franja tono={distintas || propuesta.guardadoSii?.guardado === false ? 'ambar' : 'verde'}>
                        <span className="font-medium">{distintas ? `${distintas} ${distintas === 1 ? 'línea no cuadra' : 'líneas no cuadran'} con la propuesta del SII` : 'Cuadra con la propuesta del SII'}.</span>
                        {propuesta.mensaje && <span className="block">{propuesta.mensaje}</span>}
                        {sinHacer.length > 0 && (
                            <span className="block">Asistentes sin hacer en el SII: {sinHacer.map(a => a.nombre).join(', ')}.</span>
                        )}
                        {propuesta.guardadoSii && (
                            <span className="block">
                                {propuesta.guardadoSii.guardado
                                    ? 'Formulario guardado en el SII. No se envió: enviar la declaración se hace en el SII.'
                                    : `El formulario NO se guardó en el SII: ${propuesta.guardadoSii.mensaje}`}
                            </span>
                        )}
                        <span className="block text-[11px] opacity-70">Iniciado por {propuesta.usuario || 'Sistema'} · {fechaHora(propuesta.fecha)} · El robot nunca envía una declaración con cifras.</span>
                    </Franja>
                )}
            </div>
            {ppmSii && (
                <div className="mb-3 rounded-lg border border-[#efe8dd]">
                    <div className="flex items-center gap-3 px-3 py-1.5 border-b border-[#f5f0e8] text-[12px]">
                        <span className="flex-1 font-medium text-slate-800">PPM contra el SII</span>
                        <span className={ppmSii.ok ? 'text-emerald-700' : 'text-red-700 font-medium'}>
                            {!ppmSii.ok ? 'No se aceptó (Cancelar)' : sinVentasPpm ? 'Sin ventas: el robot lo aceptó en $0' : 'Coincide: el robot lo aceptó'}
                        </span>
                    </div>
                    {[['Base imponible', '563', completa.base_ppm, ppmSii.sii?.base, clp],
                        ['Tasa', '115', completa.tasa_ppm, ppmSii.sii?.tasa, (v) => `${String(v).replace('.', ',')} %`],
                        ['PPM neto determinado', '62', completa.ppm, ppmSii.sii?.ppm, clp]].map(([t, cod, nuestro, sii, fmt]) => (
                        <div key={cod} className="flex items-center gap-3 px-3 py-1 text-[12px] border-b border-[#f5f0e8]">
                            <span className="flex-1 text-slate-700">{t} <span className="text-slate-400">[{cod}]</span></span>
                            <span className="w-28 text-right tabular-nums text-slate-900">{fmt(nuestro ?? 0)}</span>
                            <span className="w-28 text-right tabular-nums text-slate-500">{sii == null ? '—' : fmt(sii)}</span>
                        </div>
                    ))}
                    {tasaGuardada != null && (
                        <div className="px-3 py-1.5 text-[12px] text-slate-600">
                            La tasa del SII ({String(tasaGuardada).replace('.', ',')} %) quedó en la ficha del cliente para este mes y los siguientes.
                        </div>
                    )}
                    {!ppmSii.ok && (
                        <div className="flex items-start gap-3 px-3 py-1.5 text-[12px] text-slate-700">
                            <span className="flex-1">{(ppmSii.motivos || []).join('; ')}.</span>
                        </div>
                    )}
                </div>
            )}
            {rcv && (
                <div className="mb-3 rounded-lg border border-[#efe8dd]">
                    <div className="flex items-center gap-3 px-3 py-1.5 border-b border-[#f5f0e8] text-[12px]">
                        <span className="flex-1 font-medium text-slate-800">Ventas, compras, honorarios e impuesto único contra el SII</span>
                        <span className={rcv.sinDato ? 'text-slate-500' : rcv.cuadra ? 'text-emerald-700' : 'text-red-700 font-medium'}>
                            {rcv.cuadra ? 'Coinciden'
                                : rcv.noCuadran.length ? `No coinciden: revisar ${rcv.noCuadran.map(k => ({ ventas: 'las ventas', compras: 'las compras', honorarios: 'las boletas de honorarios', impuesto_unico: 'el impuesto único [48]' })[k]).join(', ')}`
                                    : 'La propuesta no trae todos los totales'}
                        </span>
                    </div>
                    {rcv.filas.map(f => (
                        <div key={f.clave} className="px-3 py-1.5 text-[12px] border-b last:border-b-0 border-[#f5f0e8]">
                            <div className="flex items-center gap-3">
                                <span className="flex-1 text-slate-700">{f.glosa}</span>
                                <span className="w-28 text-right tabular-nums text-slate-900">{clp(f.nuestro)}</span>
                                <span className="w-28 text-right tabular-nums text-slate-500">{f.sii === null ? '—' : clp(f.sii)}</span>
                                <span className={`w-24 text-right tabular-nums ${f.cuadra === false ? 'text-red-700 font-medium' : 'text-emerald-700'}`}
                                    title={f.cuadra && f.diferencia ? `Diferencia de redondeo (hasta $${TOLERANCIA_RCV})` : undefined}>
                                    {f.diferencia === null ? '' : f.cuadra ? (f.diferencia ? `≈ ${clp(f.diferencia)}` : '✓') : clp(f.diferencia)}
                                </span>
                            </div>
                            {f.detalle.length > 0 && (
                                <div className="mt-0.5 pl-3 text-[11px] text-slate-400">
                                    SII: {f.detalle.map(x => `[${x.codigo}] ${x.glosa || ''} ${clp(x.valor)}`.replace(/\s+/g, ' ')).join(' · ')}
                                </div>
                            )}
                        </div>
                    ))}
                </div>
            )}
            <div className="divide-y divide-[#f5f0e8]">
                {conSii && (
                    <div className="flex items-center gap-3 px-2 pb-1 text-[11px] text-slate-400">
                        <span className="w-12" /><span className="flex-1" />
                        <span className="w-28 text-right">Sistema</span><span className="w-28 text-right">SII</span><span className="w-[14px]" />
                    </div>
                )}
                {lineas.map(l => {
                    const difiere = l.cuadra === false;
                    const redondeo = l.cuadra && l.diferencia;
                    return (
                        <button key={l.codigo} onClick={() => copiar(l.codigo, l.esTasa ? String(l.valor).replace('.', ',') : l.valor)}
                            className={`w-full flex items-center gap-3 py-2 text-left hover:bg-slate-50 rounded-lg px-2 ${l.total ? 'font-semibold' : ''} ${difiere ? 'bg-amber-50/60' : ''}`}>
                            <span className="w-12 text-[11px] text-slate-400 tabular-nums">[{l.codigo}]</span>
                            <span className="flex-1 text-[13px] text-slate-700">{l.glosa}</span>
                            <span className="w-28 text-right text-[13px] tabular-nums text-slate-900">{montoTxt(l, l.valor)}</span>
                            {conSii && (
                                <span className={`w-28 text-right text-[13px] tabular-nums ${difiere ? 'text-amber-700 font-medium' : 'text-slate-500'}`}
                                    title={difiere ? `Diferencia: ${clp(l.diferencia)} (sistema − SII)` : redondeo ? `Redondeo: ${clp(l.diferencia)} (hasta ${clp(l.tol)})` : undefined}>
                                    {l.sii === null ? '—' : montoTxt(l, l.sii)}
                                </span>
                            )}
                            {copiado === l.codigo ? <Check size={14} className="text-emerald-600" /> : <Copy size={14} className="text-slate-300" />}
                        </button>
                    );
                })}
            </div>
            {otras.length > 0 && (
                <details className="mt-2 text-[12px]">
                    <summary className="cursor-pointer text-slate-500 hover:text-slate-800">Las demás líneas de la propuesta del SII ({otras.length})</summary>
                    <div className="mt-1 divide-y divide-[#f5f0e8]">
                        {otras.map(([c, x]) => (
                            <div key={c} className="flex items-center gap-3 py-1.5 px-2">
                                <span className="w-12 text-[11px] text-slate-400 tabular-nums">[{c}]</span>
                                <span className="flex-1 text-slate-600">{x.glosa || '—'}</span>
                                <span className="w-28 text-right tabular-nums text-slate-700">{x.valor === null ? '—' : clp(x.valor)}</span>
                            </div>
                        ))}
                    </div>
                </details>
            )}
        </Seccion>
    );
};
