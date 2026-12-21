// ============================================================================
// OPERACIÓN RENTA · EL SERVICIO, EL LINK DE PAGO, LOS RECORDATORIOS Y LAS
// EXTERNAS (lo que ve el equipo) · 04-12-2026
// ----------------------------------------------------------------------------
// Reglas: src/lib/rentaServicio.js · servidor: services/renta/servicio.js.
// Decisiones de Felipe (04-12): precio NETO por cliente (sugerido: el del año
// anterior), la factura sale sola al pagar, a una externa primero se le da de
// alta y después se le manda el link, recordatorios con prueba primero.
// ============================================================================
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, Copy, CreditCard, Download, Eye, Mail, MessageCircle, Plus, Search, UserPlus } from 'lucide-react';
import { toast } from '@/components/ui/use-toast';
import {
    BarraProgreso, Boton, Campo, EtiquetaEstado, Modal, ModalEstado, PanelLateral, Pildoras, Seccion, clp, fechaCorta, fechaHora, inputCls,
} from '@/components/declaraciones/comunes';
import {
    ALTA_EXTERNA, ESTADO_SERVICIO, ETAPAS_RENTA, MAX_RECORDATORIOS, TIPO_RECORDATORIO, VIA_CONTRATO, claveLegible, etapaRenta, filaExcelExterna,
    alzasRenta, correosDe, leerPrecioNeto, mensajeLinkPago, precioRentaDelMes, proximaAlzaRenta, servicioContratado, tablaPreciosRenta, textoAlzaRenta, totalConIva,
} from '@/lib/rentaServicio';
import { anioDeLaRenta } from '@/lib/rentaFormulario';
import { formatRut } from '@/lib/rut';
import { numeroParaWhatsapp } from '@/lib/whatsapp';
import {
    abonosRentaApi, altaExternaApi, candidatasRentaApi, clavesRentaApi, correosRentaApi, descartarExternaApi, enviarRecordatorioApi, externaRentaApi,
    enviarLinksBloqueApi, progresoLinksBloqueApi, progresoRecordatorioApi, respuestasExternasApi, servicioRentaApi, vistaLinksBloqueApi,
    vistaRecordatorioApi,
} from '@/services/rentaService';

const copiar = async (texto, titulo) => {
    try { await navigator.clipboard.writeText(texto); toast({ title: titulo, duration: 1800 }); } catch { toast({ variant: 'destructive', title: 'No se pudo copiar', description: texto }); }
};
const whatsapp = (mensaje, telefono) => `https://wa.me/${numeroParaWhatsapp(telefono || '') || ''}?text=${encodeURIComponent(mensaje)}`;

const useRefrescar = () => {
    const qc = useQueryClient();
    return () => Promise.all([
        qc.invalidateQueries({ queryKey: ['renta-panel'] }),
        qc.invalidateQueries({ queryKey: ['renta-cliente'] }),
        qc.invalidateQueries({ queryKey: ['renta-externa'] }),
    ]);
};

/** El estado del servicio en una etiqueta. Sin estado: «Sin contrato». */
export const EtiquetaServicio = ({ estado }) => (estado
    ? <EtiquetaEstado info={ESTADO_SERVICIO[estado]} />
    : <span className="text-[12px] text-slate-400">Sin contrato</span>);

// ---------------------------------------------------------------------------
// LA LISTA DE PRECIOS (10-12-2026): base de diciembre, ×1,5 por mes hasta mayo
// ---------------------------------------------------------------------------
const TablaPreciosRenta = ({ base, anio }) => {
    const filas = tablaPreciosRenta(base, anio);
    if (!filas.length) return null;
    const hoy = alzasRenta(new Date(), anio);
    return (
        <div>
            <p className="mb-1 text-[12px] text-slate-500">Lista de precios (neto, según el mes en que paga)</p>
            <div className="grid grid-cols-3 gap-px overflow-hidden rounded-lg border border-slate-200 bg-slate-200 sm:grid-cols-6">
                {filas.map((f) => (
                    <div key={f.k} className={`px-2 py-1.5 ${f.k === hoy ? 'bg-amber-50' : 'bg-white'}`}>
                        <span className={`block text-[11px] ${f.k === hoy ? 'font-medium text-amber-800' : 'text-slate-500'}`}>
                            {f.mes.replace(' en adelante', '+')}{f.k === hoy ? ' · hoy' : ''}
                        </span>
                        <span className={`block text-[13px] tabular-nums ${f.k < hoy ? 'text-slate-400 line-through' : 'text-slate-800'}`}>{clp(f.neto)}</span>
                    </div>
                ))}
            </div>
        </div>
    );
};

// ---------------------------------------------------------------------------
// EL LINK DE PAGO
// ---------------------------------------------------------------------------
const ModalLinkPago = ({ sid, cliente, anio, sugerido, onCerrar }) => {
    const refrescar = useRefrescar();
    const [precio, setPrecio] = useState(sugerido ? Number(sugerido).toLocaleString('es-CL') : '');
    // Todos los correos de la ficha del CRM (hasta 3), separados por «;».
    const [correo, setCorreo] = useState(correosDe(cliente.correo).join('; '));
    const [enviando, setEnviando] = useState(false);
    const [listo, setListo] = useState(null);
    const neto = leerPrecioNeto(precio);
    // Con lista de precios: hasta cuándo vale y cuánto sube después.
    const delMes = precioRentaDelMes(cliente.precioBase, new Date(), anio);
    const alza = delMes ? proximaAlzaRenta(cliente.precioBase, new Date(), anio) : null;
    const crear = async () => {
        setEnviando(true);
        try {
            const r = await servicioRentaApi(sid, cliente.id, 'link', { anio, precioNeto: neto, correo });
            setListo(r);
            await refrescar();
        } catch (e) {
            toast({ variant: 'destructive', title: 'No se creó el link', description: e.message });
        } finally { setEnviando(false); }
    };
    if (listo) {
        return (
            <Modal titulo="Link de pago listo" subtitulo={cliente.razonSocial} onCerrar={onCerrar} ancho="max-w-lg"
                pie={<Boton onClick={onCerrar}>Cerrar</Boton>}>
                {listo.reutilizado && <p className="text-[12px] text-slate-600">Es el mismo link que ya estaba vigente: no se creó otro.</p>}
                <p className="whitespace-pre-line rounded-lg bg-slate-50 px-3 py-2.5 text-[13px] text-slate-700">{listo.mensaje}</p>
                <div className="flex flex-wrap gap-2">
                    <Boton primario onClick={() => copiar(listo.mensaje, 'Mensaje copiado')}><Copy size={13} /> Copiar mensaje</Boton>
                    <Boton onClick={() => copiar(listo.enlace, 'Link copiado')}><Copy size={13} /> Copiar solo el link</Boton>
                    <a href={whatsapp(listo.mensaje, cliente.telefono)} target="_blank" rel="noreferrer"
                        className="flex items-center gap-1.5 rounded-lg border border-[#efe8dd] bg-white px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-50">
                        <MessageCircle size={13} /> WhatsApp
                    </a>
                    <a href={`mailto:${listo.correo}?subject=${encodeURIComponent(`Operación Renta ${anioDeLaRenta(anio)} · link de pago`)}&body=${encodeURIComponent(listo.mensaje)}`}
                        className="flex items-center gap-1.5 rounded-lg border border-[#efe8dd] bg-white px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-50">
                        <Mail size={13} /> Correo
                    </a>
                </div>
                <p className={`text-[12px] ${listo.correoEnviado ? 'text-emerald-700' : 'text-amber-700'}`}>
                    {listo.correoEnviado ? `Le mandamos el link por correo a ${listo.correo}.` : `No salió el correo a ${listo.correo}: mándale el mensaje por WhatsApp o cópialo.`}
                </p>
                <p className="text-[12px] text-slate-500">Cuando pague, la renta queda contratada, la factura sale sola a {listo.correo} y le llega otro correo con el formulario{' '}y la reunión.</p>
            </Modal>
        );
    }
    return (
        <Modal titulo="Enviar link de pago" subtitulo={`${cliente.razonSocial} · Renta ${anioDeLaRenta(anio)}`} onCerrar={onCerrar}
            pie={<>
                <Boton onClick={onCerrar}>Cancelar</Boton>
                <Boton primario onClick={crear} disabled={!neto || !correosDe(correo).length} cargando={enviando}>Crear link</Boton>
            </>}>
            <Campo label="Precio neto" ayuda={delMes ? (cliente.precioDeLista ? 'el de la lista para este mes' : 'externo: $100.000 base, al mes de hoy') : sugerido ? 'sugerido: el del año anterior' : 'sin precio anterior'}>
                <input value={precio} autoFocus inputMode="numeric" placeholder="$0" className={inputCls}
                    onChange={(e) => { const n = e.target.value.replace(/\D/g, ''); setPrecio(n ? Number(n).toLocaleString('es-CL') : ''); }} />
            </Campo>
            <p className="text-[13px] text-slate-700">
                {neto ? <>El cliente paga <strong>{clp(totalConIva(neto))}</strong> ({clp(neto)} + IVA). La factura sale por {clp(neto)} neto.</>
                    : <span className="text-slate-500">Desde $1.000 neto.</span>}
            </p>
            {delMes && neto && neto !== delMes && (
                <p className="rounded-lg bg-amber-50 px-3 py-2 text-[12px] text-amber-900">Ojo: el de la lista para este mes es {clp(delMes)} neto.</p>
            )}
            {alza && neto === delMes && (
                <p className="text-[12px] text-slate-500">El link vence el {alza.hastaTexto} y el correo le avisa: {textoAlzaRenta(alza)}</p>
            )}
            <Campo label="Correos del cliente" ayuda="Los de la ficha del CRM (hasta 3, separados por «;»). Le llega a todos; Flow manda el comprobante al primero">
                <input value={correo} onChange={(e) => setCorreo(e.target.value)} className={inputCls} />
            </Campo>
            <p className="text-[12px] text-slate-500">
                Un link por cliente: Flow no deja anularlos desde acá. Si después cambias el precio, primero hay que anular el anterior en el panel de Flow.
            </p>
        </Modal>
    );
};

// ---------------------------------------------------------------------------
// «VER CORREOS» · 11-12-2026
// ---------------------------------------------------------------------------
// «Cuando se marca que pagó y se hace la factura, que le llegue el correo con
// la clave… y un botón para ver la información» (Felipe). El correo salía, pero
// por Resend: no queda en «Enviados» de Gmail y la pantalla no decía nada.
// Acá se ve cada correo de la renta tal cual le llegó al cliente.

/** El aviso después de «Registrar pago»: si salió el correo con la clave y a quién. */
const avisoDelPago = (data, r) => {
    const base = data.folio ? 'Pago registrado con su factura' : 'Pago registrado: la factura sale sola';
    if (!data.bienvenida) return base;
    if (r.bienvenidaEnviada) {
        return { title: base, description: `Le llegó «recibimos tu pago» con su clave${r.bienvenidaCorreos?.length ? ` a ${r.bienvenidaCorreos.join(', ')}` : ''}.`, duration: 6000 };
    }
    return {
        variant: 'destructive', duration: 12000, title: `${base}, pero el correo con la clave NO salió`,
        description: `${r.bienvenidaError || 'Revisa el correo de la ficha del CRM.'} Corrígelo y usa «Enviar clave por correo».`,
    };
};

const ESTADO_CORREO = {
    enviado: ['Enviado', 'bg-emerald-50 text-emerald-700'],
    fallido: ['No salió', 'bg-red-50 text-red-700'],
    rebotado: ['Rebotó', 'bg-red-50 text-red-700'],
    omitido: ['Omitido', 'bg-slate-100 text-slate-600'],
    pendiente: ['Pendiente', 'bg-slate-100 text-slate-600'],
    programado: ['Programado', 'bg-slate-100 text-slate-600'],
};

const ModalCorreos = ({ sid, cliente, anio, onCerrar }) => {
    const { data, isLoading, error } = useQuery({
        queryKey: ['renta-correos', cliente.id, anio],
        queryFn: () => correosRentaApi(sid, cliente.id, anio),
        staleTime: 0,
    });
    const correos = data?.correos || [];
    const [elegido, setElegido] = useState(null);
    const visto = correos.find((c) => c.id === elegido) || correos[0] || null;
    return (
        <Modal titulo="Correos de la renta" subtitulo={`${cliente.razonSocial} · lo que le llegó al cliente, tal cual`} onCerrar={onCerrar} ancho="max-w-4xl"
            pie={<Boton onClick={onCerrar}>Cerrar</Boton>}>
            {isLoading && <p className="text-[13px] text-slate-500">Cargando…</p>}
            {error && <p className="text-[13px] text-red-700">{error.message}</p>}
            {!isLoading && !error && !correos.length && (
                <p className="text-[13px] text-slate-600">Todavía no se le ha mandado ningún correo de la renta.</p>
            )}
            {correos.length > 0 && (
                <div className="grid gap-3 md:grid-cols-[260px_1fr]">
                    <div className="max-h-[60vh] space-y-1 overflow-y-auto">
                        {correos.map((c) => {
                            const [txt, cls] = ESTADO_CORREO[c.estado] || [c.estado, 'bg-slate-100 text-slate-600'];
                            return (
                                <button key={c.id} type="button" onClick={() => setElegido(c.id)}
                                    className={`w-full rounded-lg border px-3 py-2 text-left text-[12px] ${visto?.id === c.id ? 'border-[#199b4d] bg-emerald-50/40' : 'border-[#efe8dd] hover:bg-slate-50'}`}>
                                    <span className="flex items-center justify-between gap-2 text-slate-500">
                                        {fechaHora(c.fecha)}<span className={`rounded px-1.5 py-0.5 text-[10px] ${cls}`}>{txt}</span>
                                    </span>
                                    <span className="mt-0.5 block font-medium text-slate-800">{c.asunto}</span>
                                    <span className="block truncate text-slate-500">{c.para}</span>
                                </button>
                            );
                        })}
                    </div>
                    {visto && (
                        <div className="min-w-0 space-y-2">
                            <div className="text-[12px] text-slate-600">
                                <p><strong className="text-slate-800">{visto.asunto}</strong></p>
                                <p>Para: {visto.para} · {fechaHora(visto.fecha)}</p>
                                {visto.motivo && <p className="text-red-700">{visto.motivo}</p>}
                                {visto.reconstruido && (
                                    <p className="mt-1 rounded bg-amber-50 px-2 py-1 text-amber-900">
                                        Rearmado con la misma plantilla y su clave: este correo no se guarda tal cual porque lleva la clave del cliente.
                                    </p>
                                )}
                            </div>
                            {visto.html
                                ? <iframe title="Correo" sandbox="" srcDoc={visto.html} className="h-[55vh] w-full rounded-lg border border-[#efe8dd] bg-white" />
                                : <p className="text-[13px] text-slate-500">No quedó guardado el cuerpo de este correo.</p>}
                        </div>
                    )}
                </div>
            )}
        </Modal>
    );
};

// ---------------------------------------------------------------------------
// EL SERVICIO EN EL DETALLE DE UN CLIENTE
// ---------------------------------------------------------------------------
const TEXTO_FACTURA = {
    pendiente: 'Factura en cola: sale sola en unos minutos.',
    emitiendo: 'Emitiendo la factura en el SII…',
    error: 'El robot falló. Revisa en el SII si salió y anota el folio (hay una tarea con los datos).',
    tarea_manual: 'No se emitió sola: quedó una tarea para emitirla a mano.',
};

export const SeccionServicio = ({ sid, cliente, contrato, anio }) => {
    const refrescar = useRefrescar();
    const [modal, setModal] = useState(null);
    const [ocupado, setOcupado] = useState(null);
    const estado = contrato?.estado === 'cancelada' ? 'cancelada' : (contrato?.estado || cliente.servicio || null);
    const hacer = async (que, accion, data = {}, ok = null) => {
        setOcupado(que);
        try {
            const r = await servicioRentaApi(sid, cliente.id, accion, { anio, ...data });
            // `ok` puede ser una función: el aviso depende de la respuesta (p. ej. si salió el correo).
            const listo = typeof ok === 'function' ? ok(r) : ok;
            if (r.aviso) toast({ title: 'Atención', description: r.aviso, duration: 9000 });
            else if (listo && typeof listo === 'object') toast(listo);
            else if (listo) toast({ title: listo, duration: 2000 });
            await refrescar();
            setModal(null);
        } catch (e) {
            toast({ variant: 'destructive', title: 'No se pudo completar', description: e.message });
        } finally { setOcupado(null); }
    };
    const link = contrato?.linkUrl;
    // Pago registrado por el equipo (transferencia u otro medio): lleva factura y no se cancela.
    const pagoRegistrado = contrato?.via === 'manual' && Boolean(contrato?.pagadoAt);
    // El aviso del alza, si el link se creó con el precio de lista de ese mes.
    // La base: la de la lista; un externo sin lista, $100.000 (viene del panel).
    const base = contrato?.precioBase || cliente.precioBase || null;
    const alzaLink = base && contrato?.linkEnviadoAt
        && precioRentaDelMes(base, contrato.linkEnviadoAt, anio) === Number(contrato.precioNeto)
        ? proximaAlzaRenta(base, contrato.linkEnviadoAt, anio) : null;
    const mensajeLink = link && contrato?.precioNeto
        ? mensajeLinkPago({ anio, enlace: link, razonSocial: cliente.razonSocial, neto: Number(contrato.precioNeto), alza: alzaLink }) : null;

    return (
        <Seccion titulo="Servicio de renta" extra={<EtiquetaServicio estado={estado} />}>
            <div className="space-y-2 text-[13px]">
                {!contrato && cliente.servicio === 'contratada' && (
                    <p className="text-slate-600">Marcada «Contrato renta» en la ficha del CRM, sin precio ni pago registrados acá.</p>
                )}
                {contrato?.precioNeto && (
                    <p className="text-slate-700">Precio pactado: <strong>{clp(contrato.precioNeto)}</strong> neto ({clp(totalConIva(Number(contrato.precioNeto)))} con IVA)</p>
                )}
                {base && !servicioContratado(estado) && <>
                    {!cliente.precioDeLista && !contrato?.precioBase && <p className="text-[12px] text-slate-500">Externo: parte en $100.000 neto.</p>}
                    <TablaPreciosRenta base={base} anio={anio} />
                </>}
                {contrato?.via && servicioContratado(estado) && (
                    <p className="text-slate-600">{pagoRegistrado
                        ? `Pagó ${contrato.medioPago === 'otro' ? 'por otro medio' : 'por transferencia'} el ${fechaCorta(contrato.pagadoAt)}`
                        : VIA_CONTRATO[contrato.via]}{!pagoRegistrado && contrato.pagadoAt ? ` · pagó el ${fechaHora(contrato.pagadoAt)}` : !pagoRegistrado && contrato.contratadaAt ? ` · ${fechaCorta(contrato.contratadaAt)}` : ''}{contrato.nota ? ` · ${contrato.nota}` : ''}</p>
                )}
                {contrato?.abonoGlosa && (
                    <p className={`rounded-lg px-3 py-2 ${contrato.abonoEstado === 'CONCILIADO' ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-900'}`}>
                        Abono de la cartola: «{contrato.abonoGlosa}» · {clp(contrato.abonoMonto)} · {fechaCorta(`${contrato.abonoFecha}T12:00:00`)}
                        <span className="block text-[12px] opacity-80">{contrato.abonoEstado === 'CONCILIADO' ? 'Ligado a la factura en Bancos (conciliado).' : 'Se liga solo a la factura apenas salga.'}</span>
                    </p>
                )}
                {pagoRegistrado && contrato.medioPago === 'transferencia' && !contrato.abonoGlosa && (
                    <p className="rounded-lg bg-amber-50 px-3 py-2 text-amber-900">Sin el abono de la cartola: ligarlo a mano en Bancos cuando llegue.</p>
                )}
                {contrato?.claveAcceso && (
                    <div className="flex flex-wrap items-center gap-2 text-slate-600">
                        <span>Clave del cliente: <strong className="tracking-widest text-slate-800">{claveLegible(contrato.claveAcceso)}</strong></span>
                        <Boton onClick={() => copiar(contrato.linkCliente, 'Link del formulario copiado')}><Copy size={13} /> Copiar su link</Boton>
                    </div>
                )}
                {contrato && servicioContratado(contrato.estado) && (
                    <p className="text-slate-600">
                        {contrato.bienvenidaAt ? `Correo con el formulario enviado el ${fechaCorta(contrato.bienvenidaAt)}.` : 'Todavía no se le manda el correo con el formulario.'}
                    </p>
                )}
                {estado === 'link_enviado' && (
                    <div className="rounded-lg bg-amber-50 px-3 py-2">
                        {link ? <>
                            <p className="text-amber-900">Link enviado el {fechaCorta(contrato.linkEnviadoAt)} a {contrato.pagoCorreo}.</p>
                            <p className="text-[12px] text-amber-800">Si Flow anula o vence el link, al abrirlo se crea otro solo.</p>
                            <div className="mt-1.5 flex flex-wrap gap-2">
                                <Boton onClick={() => copiar(mensajeLink, 'Mensaje copiado')}><Copy size={13} /> Copiar mensaje</Boton>
                                <a href={whatsapp(mensajeLink, cliente.telefono)} target="_blank" rel="noreferrer"
                                    className="flex items-center gap-1.5 rounded-lg border border-[#efe8dd] bg-white px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-50"><MessageCircle size={13} /> WhatsApp</a>
                                <Boton cargando={ocupado === 'revisar'} onClick={() => hacer('revisar', 'revisar-pago', {}, 'Revisado en Flow')}>¿Pagó? Revisar en Flow</Boton>
                            </div>
                        </> : <p className="text-amber-900">El link venció sin pagarse. Genera uno nuevo.</p>}
                    </div>
                )}
                {contrato && contrato.docEstado && contrato.docEstado !== 'no_aplica' && (
                    <div className={`rounded-lg px-3 py-2 ${contrato.docEstado === 'emitido' ? 'bg-emerald-50 text-emerald-800' : ['error', 'tarea_manual'].includes(contrato.docEstado) ? 'bg-red-50 text-red-800' : 'bg-slate-50 text-slate-700'}`}>
                        {contrato.docEstado === 'emitido' ? `Factura N° ${contrato.docFolio} emitida el ${fechaCorta(contrato.docEmitidoAt)}.` : TEXTO_FACTURA[contrato.docEstado]}
                        {contrato.docError && contrato.docEstado !== 'emitido' && <span className="block text-[12px] opacity-80">{contrato.docError}</span>}
                        <div className="mt-1.5 flex gap-2">
                            {contrato.docEstado === 'pendiente' && <Boton cargando={ocupado === 'reintentar'} onClick={() => hacer('reintentar', 'reintentar-factura', {}, 'Factura en cola')}>Emitir ahora</Boton>}
                            {['error', 'tarea_manual'].includes(contrato.docEstado) && <Boton onClick={() => setModal('folio')}>Anotar folio</Boton>}
                        </div>
                    </div>
                )}
                <div className="flex flex-wrap gap-2 pt-1">
                    {!servicioContratado(estado) && (
                        <Boton primario onClick={() => setModal('link')}><CreditCard size={13} /> {estado === 'link_enviado' ? 'Nuevo link de pago' : 'Enviar link de pago'}</Boton>
                    )}
                    {estado !== 'pagada' && !pagoRegistrado && (
                        <Boton onClick={() => setModal('pago')}>Registrar pago</Boton>
                    )}
                    {!servicioContratado(estado) && <Boton onClick={() => setModal('contratar')}>Marcar contratada</Boton>}
                    {contrato && servicioContratado(contrato.estado) && (
                        <Boton cargando={ocupado === 'bienvenida'}
                            onClick={() => hacer('bienvenida', 'bienvenida', {}, (r) => ({ title: 'Correo enviado', description: `Le llegó la clave y el formulario a ${(r.correos || []).join(', ')}.`, duration: 5000 }))}>
                            <Mail size={13} /> {contrato.bienvenidaAt ? 'Reenviar clave por correo' : 'Enviar clave por correo'}
                        </Boton>
                    )}
                    {contrato && <Boton onClick={() => setModal('correos')}><Eye size={13} /> Ver correos</Boton>}
                    {estado && estado !== 'cancelada' && estado !== 'pagada' && !pagoRegistrado && <Boton peligro onClick={() => setModal('cancelar')}>Cancelar renta</Boton>}
                    {((!contrato && !cliente.servicio) || contrato?.estado === 'cancelada') && (
                        <Boton cargando={ocupado === 'agregar'} onClick={() => hacer('agregar', 'agregar', {}, 'Agregada a la renta')}>Agregar a la renta</Boton>
                    )}
                </div>
            </div>
            {modal === 'link' && <ModalLinkPago sid={sid} cliente={cliente} anio={anio} sugerido={cliente.precioSugerido} onCerrar={() => setModal(null)} />}
            {modal === 'contratar' && (
                <ModalEstado titulo="Marcar la renta contratada" subtitulo={cliente.razonSocial} pideMotivo textoBoton="Marcar contratada"
                    nota="Para quien ya la contrató sin pagar (incluida en su plan, la lista…). No emite factura ni manda correos. Si pagó, usa «Registrar pago»."
                    onConfirmar={({ motivo }) => hacer('contratar', 'contratar', { nota: motivo }, 'Renta contratada')} onCerrar={() => setModal(null)} />
            )}
            {modal === 'cancelar' && (
                <ModalEstado titulo="Cancelar la renta" subtitulo={cliente.razonSocial} pideMotivo textoBoton="Cancelar renta"
                    onConfirmar={({ motivo }) => hacer('cancelar', 'cancelar', { motivo }, 'Renta cancelada')} onCerrar={() => setModal(null)} />
            )}
            {modal === 'pago' && (
                <ModalPago sid={sid} cliente={cliente} anio={anio} sugerido={contrato?.precioNeto || cliente.precioSugerido} ocupado={ocupado === 'pago'}
                    onCerrar={() => setModal(null)}
                    onConfirmar={(data) => hacer('pago', 'pago', data, (r) => avisoDelPago(data, r))} />
            )}
            {modal === 'correos' && <ModalCorreos sid={sid} cliente={cliente} anio={anio} onCerrar={() => setModal(null)} />}
            {modal === 'folio' && <ModalFolio onCerrar={() => setModal(null)} onConfirmar={(folio) => hacer('folio', 'folio', { folio }, 'Folio anotado')} />}
            {contrato && servicioContratado(contrato.estado) && (
                <Etapas contrato={contrato} cliente={cliente} ocupado={ocupado === 'etapa'}
                    onCambiar={(data) => hacer('etapa', 'etapa', data, data.avisar ? 'Etapa cambiada y avisada al cliente' : 'Etapa cambiada')} />
            )}
        </Seccion>
    );
};

// ---------------------------------------------------------------------------
// LAS ETAPAS DE LA DECLARACIÓN · 10-12-2026
// ---------------------------------------------------------------------------
const Etapas = ({ contrato, cliente, ocupado, onCambiar }) => {
    const [elegida, setElegida] = useState(null);
    const [mensaje, setMensaje] = useState('');
    const [avisar, setAvisar] = useState(true);
    const actual = ETAPAS_RENTA.findIndex((e) => e.id === contrato.etapa);
    const e = etapaRenta(elegida);
    return (
        <div className="mt-3 border-t border-slate-100 pt-3 text-[13px]">
            <p className="mb-2 font-medium text-slate-700">Etapa de la declaración{contrato.etapaAt ? <span className="font-normal text-slate-500"> · desde el {fechaCorta(contrato.etapaAt)}</span> : ''}</p>
            <ol className="flex flex-wrap gap-1.5">
                {ETAPAS_RENTA.map((x, i) => (
                    <li key={x.id}>
                        <button type="button" disabled={i === actual} onClick={() => { setElegida(x.id); setMensaje(''); setAvisar(true); }}
                            className={`rounded-full border px-2.5 py-1 text-[12px] ${i === actual ? 'border-emerald-600 bg-emerald-600 text-white'
                                : i < actual ? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'}`}>
                            {i < actual ? '✔ ' : ''}{x.label}
                        </button>
                    </li>
                ))}
            </ol>
            {actual < 0 && <p className="mt-1.5 text-[12px] text-slate-500">Sin etapa todavía. Marca «Balance» cuando empiecen.</p>}
            {e && (
                <Modal titulo={`Pasar a «${e.label}»`} subtitulo={cliente.razonSocial} onCerrar={() => setElegida(null)}
                    pie={<>
                        <Boton onClick={() => setElegida(null)}>Cancelar</Boton>
                        <Boton primario cargando={ocupado} onClick={async () => { await onCambiar({ etapa: e.id, mensaje, avisar }); setElegida(null); }}>Cambiar etapa</Boton>
                    </>}>
                    <label className="flex items-center gap-2 text-[13px] text-slate-700">
                        <input type="checkbox" checked={avisar} onChange={(ev) => setAvisar(ev.target.checked)} />
                        Avisarle al cliente por correo
                    </label>
                    {avisar && <p className="rounded-lg bg-slate-50 px-3 py-2 text-[13px] text-slate-600">Le llega: «{e.cliente}» y cómo va el resto de las etapas.</p>}
                    <Campo label="Mensaje para el cliente" ayuda="opcional; queda también en el historial">
                        <textarea value={mensaje} onChange={(ev) => setMensaje(ev.target.value)} rows={3} maxLength={1500}
                            placeholder={e.id === 'pago_devolucion' ? 'Ej: te corresponde una devolución de $350.000, llega en mayo.' : 'Ej: nos falta la cartola de marzo.'} className={inputCls} />
                    </Campo>
                </Modal>
            )}
        </div>
    );
};

const hoyIso = () => new Date().toLocaleDateString('sv-SE');

/**
 * «Registrar pago»: lo registra el equipo y queda dicho CON QUÉ pagó (el abono
 * de la cartola, otra transferencia u otro medio) y CON QUÉ FACTURA (sale sola o
 * ya existía). Con abono y factura, el abono se liga solo (conciliado).
 */
const ModalPago = ({ sid, cliente, anio, sugerido, ocupado, onConfirmar, onCerrar }) => {
    const [medio, setMedio] = useState('transferencia');
    const [abonos, setAbonos] = useState(null);
    const [abono, setAbono] = useState(null);
    const [precio, setPrecio] = useState(sugerido ? Number(sugerido).toLocaleString('es-CL') : '');
    const [fecha, setFecha] = useState(hoyIso());
    const [factura, setFactura] = useState('emitir');
    const [folio, setFolio] = useState('');
    const [nota, setNota] = useState('');
    const [bienvenida, setBienvenida] = useState(true);
    useEffect(() => {
        abonosRentaApi(sid, cliente.id, anio).then((r) => setAbonos(r.abonos || [])).catch(() => setAbonos([]));
    }, [sid, cliente.id, anio]);
    const elegido = abonos?.find((a) => a.id === abono) || null;
    const neto = elegido ? elegido.neto : leerPrecioNeto(precio);
    const listo = neto && (medio !== 'otro' || nota.trim()) && (factura === 'emitir' || /^\d{1,10}$/.test(folio));
    const confirmar = () => onConfirmar({
        medio, movimientoId: elegido?.id || null, precioNeto: neto, fecha: elegido ? null : fecha,
        folio: factura === 'existente' ? folio : null, nota, bienvenida,
    });
    const opcion = (activo, onClick, children) => (
        <button type="button" onClick={onClick}
            className={`rounded-lg border px-3 py-1.5 text-[12px] ${activo ? 'border-slate-800 bg-slate-800 text-white' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'}`}>{children}</button>
    );
    return (
        <Modal titulo="Registrar pago" subtitulo={`${cliente.razonSocial} · Renta ${anioDeLaRenta(anio)}`} onCerrar={onCerrar} ancho="max-w-lg"
            pie={<>
                <Boton onClick={onCerrar}>Cancelar</Boton>
                <Boton primario disabled={!listo} cargando={ocupado} onClick={confirmar}>Registrar pago</Boton>
            </>}>
            <Campo label="¿Cómo pagó?">
                <div className="flex gap-2">
                    {opcion(medio === 'transferencia', () => setMedio('transferencia'), 'Transferencia')}
                    {opcion(medio === 'otro', () => { setMedio('otro'); setAbono(null); }, 'Otro medio')}
                </div>
            </Campo>
            {medio === 'transferencia' && (
                <Campo label="El abono en la cartola" ayuda="Primero los que nombran a la empresa. Al salir la factura, el abono se liga solo.">
                    {abonos === null ? <p className="text-[12px] text-slate-500">Buscando en la cartola…</p> : (
                        <ul className="max-h-48 divide-y divide-slate-100 overflow-auto rounded-lg border border-slate-200">
                            {abonos.map((a) => (
                                <li key={a.id}>
                                    <label className={`flex cursor-pointer items-center gap-2 px-3 py-2 text-[12px] ${abono === a.id ? 'bg-emerald-50' : 'hover:bg-slate-50'}`}>
                                        <input type="radio" name="abono" checked={abono === a.id} onChange={() => setAbono(a.id)} />
                                        <span className="min-w-0 flex-1">
                                            <span className="block truncate text-slate-800">{a.descripcion}</span>
                                            <span className="text-slate-500">{fechaCorta(`${a.fecha}T12:00:00`)}{a.nombra ? ' · nombra a la empresa' : ''}{a.calzaPrecio ? ' · calza con el precio' : ''}</span>
                                        </span>
                                        <strong className="text-slate-800">{clp(a.abono)}</strong>
                                    </label>
                                </li>
                            ))}
                            <li>
                                <label className={`flex cursor-pointer items-center gap-2 px-3 py-2 text-[12px] ${abono === null ? 'bg-slate-50' : 'hover:bg-slate-50'}`}>
                                    <input type="radio" name="abono" checked={abono === null} onChange={() => setAbono(null)} />
                                    <span className="text-slate-600">{abonos.length ? 'No está en la lista (todavía no llega a la cartola)' : 'No hay abonos sin conciliar que calcen: registrar sin abono'}</span>
                                </label>
                            </li>
                        </ul>
                    )}
                </Campo>
            )}
            {elegido ? (
                <p className="text-[13px] text-slate-700">Pagó <strong>{clp(elegido.abono)}</strong> = {clp(elegido.neto)} + IVA, el {fechaCorta(`${elegido.fecha}T12:00:00`)}.</p>
            ) : (
                <>
                    <Campo label="Precio neto" ayuda="lo que pagó, sin IVA">
                        <input value={precio} inputMode="numeric" placeholder="$0" className={inputCls}
                            onChange={(e) => { const n = e.target.value.replace(/\D/g, ''); setPrecio(n ? Number(n).toLocaleString('es-CL') : ''); }} />
                    </Campo>
                    {neto && <p className="text-[13px] text-slate-700">Total pagado: <strong>{clp(totalConIva(neto))}</strong> ({clp(neto)} + IVA).</p>}
                    <Campo label="Fecha del pago">
                        <input type="date" value={fecha} max={hoyIso()} onChange={(e) => setFecha(e.target.value)} className={inputCls} />
                    </Campo>
                </>
            )}
            <Campo label="La factura">
                <div className="flex flex-wrap gap-2">
                    {opcion(factura === 'emitir', () => setFactura('emitir'), 'Emitirla ahora (sale sola)')}
                    {opcion(factura === 'existente', () => setFactura('existente'), 'Ya tiene factura')}
                </div>
                {factura === 'existente' && (
                    <input value={folio} onChange={(e) => setFolio(e.target.value.replace(/\D/g, ''))} placeholder="Folio de la factura" className={`${inputCls} mt-2`} />
                )}
            </Campo>
            <Campo label="Nota" ayuda={medio === 'otro' ? 'obligatoria: cómo pagó' : 'opcional'}>
                <input value={nota} onChange={(e) => setNota(e.target.value)} placeholder={medio === 'otro' ? 'Ej: efectivo en la oficina' : 'Ej: pagó desde la cuenta personal'} className={inputCls} />
            </Campo>
            <label className="flex items-center gap-2 text-[13px] text-slate-700">
                <input type="checkbox" checked={bienvenida} onChange={(e) => setBienvenida(e.target.checked)} />
                Mandarle «recibimos tu pago» con el formulario y su clave
            </label>
        </Modal>
    );
};

const ModalFolio = ({ onConfirmar, onCerrar }) => {
    const [folio, setFolio] = useState('');
    return (
        <Modal titulo="Anotar el folio de la factura" onCerrar={onCerrar}
            pie={<><Boton onClick={onCerrar}>Cancelar</Boton><Boton primario disabled={!/^\d{1,10}$/.test(folio)} onClick={() => onConfirmar(folio)}>Anotar</Boton></>}>
            <p className="text-[12px] text-slate-600">Solo si la factura ya está emitida en el SII (la sacó el robot antes de caerse, o la emitiste a mano).</p>
            <Campo label="Folio"><input value={folio} onChange={(e) => setFolio(e.target.value.replace(/\D/g, ''))} autoFocus className={inputCls} /></Campo>
        </Modal>
    );
};

// ---------------------------------------------------------------------------
// AGREGAR UNA EMPRESA DEL CRM A LA RENTA
// ---------------------------------------------------------------------------
export const AgregarEmpresa = ({ sid, anio, onAbrir }) => {
    const refrescar = useRefrescar();
    const [abierto, setAbierto] = useState(false);
    const [q, setQ] = useState('');
    const [lista, setLista] = useState([]);
    useEffect(() => {
        if (!abierto || q.trim().length < 2) { setLista([]); return undefined; }
        const t = setTimeout(() => candidatasRentaApi(sid, q.trim(), anio).then((r) => setLista(r.empresas)).catch(() => setLista([])), 250);
        return () => clearTimeout(t);
    }, [q, abierto, sid, anio]);
    const agregar = async (e) => {
        try {
            await servicioRentaApi(sid, e.id, 'agregar', { anio });
            await refrescar();
            toast({ title: `${e.razonSocial} agregada a la renta`, duration: 2000 });
            setAbierto(false); setQ('');
            onAbrir?.({ id: e.id, razonSocial: e.razonSocial, rut: e.rut, estado: 'sin_abrir', servicio: 'por_contratar' });
        } catch (err) { toast({ variant: 'destructive', title: 'No se pudo agregar', description: err.message }); }
    };
    return (
        <>
            <Boton onClick={() => setAbierto(true)}><Plus size={13} /> Agregar empresa</Boton>
            {abierto && (
                <Modal titulo={`Agregar a la renta ${anioDeLaRenta(anio)}`} subtitulo="Una empresa del CRM: queda «por contratar»" onCerrar={() => setAbierto(false)}>
                    <div className="relative">
                        <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                        <input value={q} onChange={(e) => setQ(e.target.value)} autoFocus placeholder="Nombre o RUT" className={`${inputCls} pl-8`} />
                    </div>
                    <ul className="divide-y divide-slate-100">
                        {lista.map((e) => (
                            <li key={e.id} className="flex items-center justify-between gap-3 py-2 text-[13px]">
                                <span className="min-w-0">
                                    <span className="block truncate font-medium text-slate-900">{e.razonSocial}</span>
                                    <span className="text-[12px] text-slate-500">{e.rut || 'Sin RUT'}{e.activo === false ? ' · de baja' : ''}</span>
                                </span>
                                {e.contratoEstado && e.contratoEstado !== 'cancelada'
                                    ? <EtiquetaServicio estado={e.contratoEstado} />
                                    : <Boton onClick={() => agregar(e)}>Agregar</Boton>}
                            </li>
                        ))}
                        {q.trim().length >= 2 && !lista.length && <li className="py-3 text-[13px] text-slate-500">Nada con «{q}» en el CRM. Si no es cliente, que llene el formulario: queda en «Externas».</li>}
                    </ul>
                </Modal>
            )}
        </>
    );
};

// ---------------------------------------------------------------------------
// RECORDATORIOS · prueba primero, quien cumplió sale solo
// ---------------------------------------------------------------------------
const CORREO_PRUEBA = 'felipe.veram2001@gmail.com';

// ---------------------------------------------------------------------------
// LINKS DE PAGO EN BLOQUE (10-12-2026): los seleccionados en la lista
// ---------------------------------------------------------------------------
// Vista previa (a quién le llega con su precio, a quién no y por qué, y el
// correo del primero) → confirmar → el servidor crea el link de Flow y manda
// el correo de cada uno, de a uno; acá se mira el avance.
const barra = (p) => (p ? { total: p.total, actual: p.hechos, activo: p.activo, errores: p.fallidos } : null);

export const ModalLinksBloque = ({ sid, anio, empresaIds, onCerrar, onTerminado }) => {
    const qc = useQueryClient();
    const [progreso, setProgreso] = useState(null);
    const [enviando, setEnviando] = useState(false);
    const [confirmo, setConfirmo] = useState(false);
    const alTerminar = useRef(onTerminado);
    alTerminar.current = onTerminado;
    const { data, error, isLoading } = useQuery({
        queryKey: ['renta-links-vista', anio, empresaIds.join(',')],
        queryFn: () => vistaLinksBloqueApi(sid, anio, empresaIds),
    });
    useEffect(() => { if (data?.progreso?.activo) setProgreso(data.progreso); }, [data]);
    useEffect(() => {
        if (!progreso?.activo) return undefined;
        const t = setInterval(async () => {
            const r = await progresoLinksBloqueApi(sid).catch(() => null);
            if (r?.progreso) setProgreso(r.progreso);
            if (r?.progreso && !r.progreso.activo) {
                qc.invalidateQueries({ queryKey: ['renta-panel'] });
                qc.invalidateQueries({ queryKey: ['renta-cliente'] });
                alTerminar.current?.();
            }
        }, 1500);
        return () => clearInterval(t);
    }, [progreso?.activo, sid, qc]);

    const incluidos = data?.incluidos || [];
    const excluidos = data?.excluidos || [];
    const total = incluidos.reduce((s, i) => s + i.total, 0);
    const enviar = async () => {
        setEnviando(true);
        try {
            const r = await enviarLinksBloqueApi(sid, anio, empresaIds);
            setProgreso(r.progreso);
        } catch (e) {
            toast({ variant: 'destructive', title: 'No se enviaron', description: e.message });
        } finally { setEnviando(false); }
    };
    const terminado = progreso && !progreso.activo;

    return (
        <Modal titulo={`Enviar link de pago · Renta ${anioDeLaRenta(anio)}`} subtitulo={`${empresaIds.length} seleccionada${empresaIds.length === 1 ? '' : 's'} · el precio de la lista de este mes`}
            onCerrar={progreso?.activo ? () => {} : onCerrar} ancho="max-w-3xl"
            pie={progreso ? <Boton primario onClick={onCerrar} disabled={progreso.activo}>{progreso.activo ? 'Enviando…' : 'Listo'}</Boton> : <>
                <Boton onClick={onCerrar}>Cancelar</Boton>
                <Boton primario onClick={enviar} cargando={enviando} disabled={!incluidos.length || !confirmo || incluidos.length > (data?.maximo || 100)}>
                    <CreditCard size={13} /> Enviar {incluidos.length} link{incluidos.length === 1 ? '' : 's'}
                </Boton>
            </>}>
            {isLoading && <p className="text-[13px] text-slate-500">Armando la lista…</p>}
            {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-[13px] text-red-700">{error.message}</p>}
            {progreso && (
                <div className="space-y-2">
                    <BarraProgreso progreso={barra(progreso)} texto={progreso.activo ? 'Creando los links y mandando los correos' : 'Terminado'} />
                    {terminado && (
                        <p className={`rounded-lg px-3 py-2 text-[13px] ${progreso.fallidos.length ? 'bg-amber-50 text-amber-900' : 'bg-emerald-50 text-emerald-800'}`}>
                            {progreso.enviados.length} link{progreso.enviados.length === 1 ? '' : 's'} enviado{progreso.enviados.length === 1 ? '' : 's'} por correo.
                            {progreso.fallidos.length ? ` ${progreso.fallidos.length} con problema (arriba el detalle): revísalos en su ficha.` : ''}
                        </p>
                    )}
                </div>
            )}
            {data && !progreso && <>
                <div className="grid grid-cols-2 gap-2 text-[13px] sm:grid-cols-3">
                    <div className="rounded-lg bg-emerald-50 px-3 py-2 text-emerald-800"><span className="block text-[11px]">Le llega a</span><strong>{incluidos.length}</strong></div>
                    <div className="rounded-lg bg-slate-50 px-3 py-2 text-slate-700"><span className="block text-[11px]">No le llega a</span><strong>{excluidos.length}</strong></div>
                    <div className="rounded-lg bg-slate-50 px-3 py-2 text-slate-700"><span className="block text-[11px]">Si pagan todos (con IVA)</span><strong>{clp(total)}</strong></div>
                </div>
                {incluidos.length > 0 && (
                    <div className="max-h-56 overflow-y-auto rounded-lg border border-slate-200">
                        <table className="w-full text-left text-[12px]">
                            <thead className="sticky top-0 bg-slate-50 text-slate-500"><tr>
                                <th className="px-3 py-1.5 font-medium">Cliente</th><th className="px-3 py-1.5 font-medium">Correo</th>
                                <th className="px-3 py-1.5 text-right font-medium">Neto</th><th className="px-3 py-1.5 text-right font-medium">Con IVA</th>
                            </tr></thead>
                            <tbody>{incluidos.map((i) => (
                                <tr key={i.id} className="border-t border-slate-100">
                                    <td className="px-3 py-1.5 text-slate-800">{i.razonSocial}{i.reenvio && <span className="ml-1.5 text-[11px] text-slate-500">· reenvío</span>}</td>
                                    <td className="px-3 py-1.5 text-slate-500">{i.correo}</td>
                                    <td className="px-3 py-1.5 text-right tabular-nums">{clp(i.neto)}</td>
                                    <td className="px-3 py-1.5 text-right tabular-nums">{clp(i.total)}</td>
                                </tr>
                            ))}</tbody>
                        </table>
                    </div>
                )}
                {excluidos.length > 0 && (
                    <div className="rounded-lg bg-amber-50 px-3 py-2 text-[12px] text-amber-900">
                        <p className="mb-1 font-medium">No les llega:</p>
                        <ul className="max-h-28 space-y-0.5 overflow-y-auto">
                            {excluidos.map((e) => <li key={e.id}>{e.razonSocial} — {e.motivo}</li>)}
                        </ul>
                    </div>
                )}
                {data.ejemplo && (
                    <div>
                        <p className="mb-1 text-[12px] text-slate-500">Así le llega a {incluidos[0].razonSocial} · «{data.ejemplo.asunto}»</p>
                        <iframe title="Vista previa del correo" sandbox="" srcDoc={data.ejemplo.cuerpo} className="h-72 w-full rounded-lg border border-slate-200 bg-white" />
                    </div>
                )}
                {incluidos.length > 0 && (
                    <label className="flex items-start gap-2 text-[13px] text-slate-700">
                        <input type="checkbox" className="mt-0.5" checked={confirmo} onChange={(e) => setConfirmo(e.target.checked)} />
                        <span>Entiendo que se crea un link de Flow por cliente (a quien ya tenía uno vivo se le reenvía el mismo) y le llega el correo a cada uno. No se puede deshacer.</span>
                    </label>
                )}
            </>}
        </Modal>
    );
};

export const BotonRecordatorios = ({ sid, anio }) => {
    const [abierto, setAbierto] = useState(false);
    return (
        <>
            <Boton onClick={() => setAbierto(true)}><Bell size={13} /> Recordatorios</Boton>
            {abierto && <ModalRecordatorios sid={sid} anio={anio} onCerrar={() => setAbierto(false)} />}
        </>
    );
};

const ModalRecordatorios = ({ sid, anio, onCerrar }) => {
    const qc = useQueryClient();
    const [tipo, setTipo] = useState('formulario');
    const [fuera, setFuera] = useState(() => new Set());
    const [correoPrueba, setCorreoPrueba] = useState(() => { try { return localStorage.getItem('avisoCorreoPrueba') || CORREO_PRUEBA; } catch { return CORREO_PRUEBA; } });
    const [enviando, setEnviando] = useState(null);
    const [progreso, setProgreso] = useState(null);
    const { data, error, refetch } = useQuery({ queryKey: ['renta-recordatorio', tipo, anio], queryFn: () => vistaRecordatorioApi(sid, tipo, anio) });
    useEffect(() => { setFuera(new Set()); }, [tipo]);
    useEffect(() => {
        if (!progreso?.activo) return undefined;
        const t = setInterval(async () => {
            const r = await progresoRecordatorioApi(sid).catch(() => null);
            if (r?.progreso) setProgreso(r.progreso);
            if (r?.progreso && !r.progreso.activo) { refetch(); qc.invalidateQueries({ queryKey: ['renta-panel'] }); }
        }, 1500);
        return () => clearInterval(t);
    }, [progreso?.activo, sid, refetch, qc]);

    const elegidos = (data?.incluidos || []).filter((i) => !fuera.has(i.id));
    const enviar = async (prueba) => {
        setEnviando(prueba ? 'prueba' : 'real');
        try {
            if (prueba) { try { localStorage.setItem('avisoCorreoPrueba', correoPrueba); } catch { /* */ } }
            const r = await enviarRecordatorioApi(sid, { tipo, anio, prueba, correoPrueba: prueba ? correoPrueba : null, empresaIds: elegidos.map((i) => i.id) });
            setProgreso(r.progreso);
            toast({ title: prueba ? `Prueba enviada a ${correoPrueba}` : `Enviando a ${r.total} cliente${r.total === 1 ? '' : 's'}`, duration: 3000 });
            await refetch();
        } catch (e) {
            toast({ variant: 'destructive', title: 'No se envió', description: e.message });
        } finally { setEnviando(null); }
    };

    return (
        <Modal titulo={`Recordatorios · Renta ${anioDeLaRenta(anio)}`} subtitulo="Por correo, con tu remitente y tu firma" onCerrar={onCerrar} ancho="max-w-2xl"
            pie={<>
                <Boton onClick={onCerrar}>Cerrar</Boton>
                <Boton onClick={() => enviar(true)} cargando={enviando === 'prueba'} disabled={!elegidos.length || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(correoPrueba) || progreso?.activo}>1 · Enviar prueba</Boton>
                <Boton primario onClick={() => enviar(false)} cargando={enviando === 'real'}
                    disabled={!data?.pruebaHecha || !elegidos.length || elegidos.length > (data?.maximo || MAX_RECORDATORIOS) || progreso?.activo}
                    title={data?.pruebaHecha ? '' : 'Primero manda la prueba y revísala'}>
                    2 · Enviar a {elegidos.length}
                </Boton>
            </>}>
            <Pildoras valor={tipo} onChange={setTipo} opciones={Object.entries(TIPO_RECORDATORIO).map(([id, t]) => ({ id, label: t.label }))} />
            <p className="text-[12px] text-slate-600">{TIPO_RECORDATORIO[tipo].detalle} Quien ya cumplió sale solo de la lista.</p>
            {error && <p className="text-[13px] text-red-600">{error.message}</p>}
            {progreso && <BarraProgreso progreso={progreso} texto={progreso.prueba ? 'Enviando la prueba' : 'Enviando recordatorios'} />}
            {data && <>
                <Campo label="Prueba a" ayuda="llega UNA, la del primer cliente de la lista">
                    <input value={correoPrueba} onChange={(e) => setCorreoPrueba(e.target.value.trim())} className={inputCls} />
                </Campo>
                {!data.pruebaHecha && <p className="text-[12px] text-amber-800">El envío real se habilita después de mandar la prueba (vale por una hora).</p>}
                {elegidos.length > data.maximo && <p className="text-[12px] text-red-700">Máximo {data.maximo} por envío (el cupo diario de correos es 100). Desmarca algunos.</p>}
                <div className="max-h-56 overflow-y-auto rounded-lg border border-[#efe8dd]">
                    {!data.incluidos.length && <p className="px-3 py-4 text-center text-[13px] text-slate-500">No hay a quién recordarle.</p>}
                    {data.incluidos.map((i) => (
                        <label key={i.id} className="flex cursor-pointer items-center gap-2 border-b border-slate-100 px-3 py-1.5 text-[13px] last:border-0">
                            <input type="checkbox" checked={!fuera.has(i.id)} onChange={() => setFuera((s) => { const n = new Set(s); n.has(i.id) ? n.delete(i.id) : n.add(i.id); return n; })} />
                            <span className="min-w-0 flex-1 truncate">{i.razonSocial}</span>
                            <span className="truncate text-[12px] text-slate-500">{i.correos.join(', ')}</span>
                        </label>
                    ))}
                </div>
                {data.excluidos.length > 0 && (
                    <details className="text-[12px] text-slate-600">
                        <summary className="cursor-pointer">No reciben ({data.excluidos.length})</summary>
                        <ul className="mt-1 max-h-32 overflow-y-auto">{data.excluidos.map((x) => <li key={x.id}>{x.razonSocial} · {x.motivo}</li>)}</ul>
                    </details>
                )}
                {data.ejemplo && (
                    <div className="overflow-hidden rounded-lg border border-[#efe8dd]">
                        <div className="border-b border-[#efe8dd] bg-slate-50 px-3 py-2 text-[11px] text-slate-500">Vista previa · <span className="text-slate-800">{data.ejemplo.asunto}</span></div>
                        {/* El HTML lo arma el servidor con los datos escapados (lib/rentaServicio.js · correoRecordatorio). */}
                        <div className="max-h-60 overflow-y-auto px-4 py-3 text-[13px] text-slate-700 [&_p]:mb-2" dangerouslySetInnerHTML={{ __html: data.ejemplo.cuerpo }} />
                    </div>
                )}
            </>}
        </Modal>
    );
};

// ---------------------------------------------------------------------------
// EXTERNAS · el formulario largo de quien no está en el CRM
// ---------------------------------------------------------------------------
const descargarExternas = async (sid, anio) => {
    const { respuestas } = await respuestasExternasApi(sid, anio);
    if (!respuestas.length) { toast({ title: 'Todavía no hay externas', description: `Nadie sin ficha ha llenado el formulario de la renta ${anioDeLaRenta(anio)}.` }); return; }
    const { utils, writeFile } = await import('xlsx');
    const socios = Math.max(4, ...respuestas.map((r) => r.datos?.cantidadSocios || 0));
    const hoja = utils.json_to_sheet(respuestas.map((r) => filaExcelExterna({ ...r, anio }, socios)));
    hoja['!cols'] = Object.keys(hoja).filter((k) => /^[A-Z]+1$/.test(k)).map(() => ({ wch: 22 }));
    const libro = utils.book_new();
    utils.book_append_sheet(libro, hoja, `Externas ${anioDeLaRenta(anio)}`);
    writeFile(libro, `Operacion Renta ${anioDeLaRenta(anio)} - externas.xlsx`);
};

export const ExternasRenta = ({ sid, data, anio, onAbrirExterna }) => {
    const [bajando, setBajando] = useState(false);
    const bajar = async () => {
        setBajando(true);
        try { await descargarExternas(sid, anio); } catch (e) { toast({ variant: 'destructive', title: 'No se pudo descargar', description: e.message }); } finally { setBajando(false); }
    };
    const externas = data.externas || [];
    return (
        <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="max-w-2xl text-[13px] text-slate-600">
                    Empresas que entraron al formulario con un RUT que no está en el CRM y llenaron la versión larga. Revisa sus respuestas y dalas de alta:
                    quedan como cliente activo, sin plan mensual y sin F29, con la renta por contratar. Después mándales el link de pago.
                </p>
                <Boton onClick={bajar} cargando={bajando}><Download size={13} /> Excel de externas</Boton>
            </div>
            <div className="overflow-hidden rounded-xl border border-[#efe8dd] bg-white">
                {!externas.length && <p className="px-4 py-8 text-center text-[13px] text-slate-500">No hay externas esperando el alta.</p>}
                <ol className="divide-y divide-slate-100">
                    {externas.map((x) => (
                        <li key={x.id}>
                            <button type="button" onClick={() => onAbrirExterna(x)} className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-[13px] hover:bg-slate-50">
                                <span className="min-w-0 flex-1">
                                    <span className="block truncate font-medium text-slate-900">{x.razonSocial}</span>
                                    <span className="text-[12px] text-slate-500">AT {x.anioTributario} (renta {x.anioTributario - 1}) · {x.rut} · {x.correo || 'sin correo'}{x.version > 1 ? ` · ${x.version} envíos` : ''}</span>
                                </span>
                                <span className="shrink-0 text-[12px] text-slate-500">{fechaCorta(x.createdAt)}</span>
                                <UserPlus size={15} className="shrink-0 text-slate-400" />
                            </button>
                        </li>
                    ))}
                </ol>
            </div>
        </div>
    );
};

const D = ({ label, children }) => (
    <div className="flex justify-between gap-4 border-b border-slate-100 py-1.5 text-[13px] last:border-0">
        <span className="text-slate-500">{label}</span>
        <span className="min-w-0 break-words text-right text-slate-900">{children ?? '—'}</span>
    </div>
);
const siNo = (v) => (v ? 'Sí' : 'No');

export const DetalleExterna = ({ sid, externa, onCerrar }) => {
    const refrescar = useRefrescar();
    const [claves, setClaves] = useState(null);
    const [ocupado, setOcupado] = useState(null);
    const [descartar, setDescartar] = useState(false);
    const { data, error } = useQuery({ queryKey: ['renta-externa', externa.id], queryFn: () => externaRentaApi(sid, externa.id) });
    const f = data?.formularios?.[0];
    const d = f?.datos || {};
    const pendiente = data?.externa?.altaEstado === 'por_dar_de_alta';
    const hacer = async (que, fn, ok) => {
        setOcupado(que);
        try { await fn(); await refrescar(); toast({ title: ok, duration: 3000 }); onCerrar(); } catch (e) { toast({ variant: 'destructive', title: 'No se pudo completar', description: e.message }); } finally { setOcupado(null); }
    };
    const clave = (k) => (d.clavesEnviadas?.includes(k) ? 'La envió' : <span className="text-red-600">Falta</span>);
    return (
        <PanelLateral abierto onCerrar={onCerrar} titulo={externa.razonSocial}
            subtitulo={<><span>{externa.rut} · Externa{externa.anioTributario ? ` · AT ${externa.anioTributario} (renta ${externa.anioTributario - 1})` : ''}</span>{data && <EtiquetaEstado info={ALTA_EXTERNA[data.externa.altaEstado]} />}</>}>
            <div className="space-y-4 p-5">
                {error && <p className="text-[13px] text-red-600">{error.message}</p>}
                {pendiente && (
                    <div className="rounded-xl border border-[#efe8dd] bg-white px-4 py-3">
                        <p className="text-[13px] text-slate-700">Al darla de alta queda en el CRM como cliente activo, <strong>sin plan mensual y sin F29</strong> (no entra al Cobro del Mes ni a la cartera del F29), con la renta por contratar. Su régimen y sus claves del SII de la empresa y del representante pasan a la ficha nueva (las claves salen del formulario). Si el RUT ya estaba en el CRM, esa ficha no se toca.</p>
                        <div className="mt-2 flex gap-2">
                            <Boton primario cargando={ocupado === 'alta'} onClick={() => hacer('alta', () => altaExternaApi(sid, externa.id), 'Dada de alta en el CRM')}><UserPlus size={13} /> Dar de alta en el CRM</Boton>
                            <Boton peligro onClick={() => setDescartar(true)}>Descartar</Boton>
                        </div>
                    </div>
                )}
                {f && (
                    <Seccion titulo={`Respuestas · ${fechaHora(f.createdAt)}`} extra={d.clavesEnviadas?.length > 0 && (
                        <Boton cargando={ocupado === 'claves'} onClick={async () => {
                            if (claves) { setClaves(null); return; }
                            setOcupado('claves');
                            try { setClaves((await clavesRentaApi(sid, f.id)).claves); } catch (e) { toast({ variant: 'destructive', title: 'No se pudo', description: e.message }); } finally { setOcupado(null); }
                        }}>{claves ? 'Ocultar claves' : 'Ver claves'}</Boton>
                    )}>
                        {data.formularios.length > 1 && <p className="mb-2 text-[13px] text-amber-800">Lo envió {data.formularios.length} veces; se muestra el último.</p>}
                        {claves && <div className="mb-3 rounded-lg bg-slate-50 px-3 py-1">{Object.entries(claves).map(([k, v]) => <D key={k} label={`Clave SII ${k}`}><code>{v}</code></D>)}<p className="py-1.5 text-[11px] text-slate-500">Quedó registrado que las viste.</p></div>}
                        <p className="pb-1 pt-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400">La empresa</p>
                        <D label="Correo">{d.correo}</D>
                        <D label="¿Contabilidad con Simple Pyme?">{siNo(d.contabilidadSimplePyme)}</D>
                        <D label="Inicio de actividades">{d.fechaInicioActividades && fechaCorta(d.fechaInicioActividades)}</D>
                        <D label="Tipo de contabilidad">{d.tipoContabilidad}</D>
                        <D label="¿Tiene balance?">{siNo(d.tieneBalance)}</D>
                        <D label="Régimen tributario">{d.regimenTributario}</D>
                        <D label="Pendientes, convenios o multas SII">{d.detallePendientes || 'No indicó'}</D>
                        <D label="Clave SII empresa">{clave('empresa')}</D>
                        <D label="RUT representante legal">{d.rutRepresentante && formatRut(d.rutRepresentante)}</D>
                        <D label="Clave SII representante">{clave('representante')}</D>
                        <p className="pb-1 pt-4 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Socios</p>
                        <D label="Cantidad de socios">{d.cantidadSocios}</D>
                        <D label="Representante legal es socio">{d.repEsSocio === false ? <span className="text-amber-700">No: el socio 1 es otra persona</span> : 'Sí (socio 1)'}</D>
                        {(d.socios || []).map((s, i) => (
                            <React.Fragment key={i}>
                                {(i > 0 || s.rut) && <D label={`RUT socio ${i + 1}`}>{s.rut && formatRut(s.rut)}</D>}
                                {(i > 0 || s.rut) && <D label={`Clave SII socio ${i + 1}`}>{clave(`socio${i + 1}`)}</D>}
                                <D label={`Retiros socio ${i + 1}`}>{clp(s.retiros)}</D>
                            </React.Fragment>
                        ))}
                        <D label="Participación en otras empresas">{siNo(d.participaOtras)}</D>
                        <D label="Otros ingresos de los socios">{d.otrosIngresos ? d.detalleOtrosIngresos : 'No'}</D>
                        <p className="pb-1 pt-4 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Gastos del año</p>
                        <D label="Trabajadores">{d.trabajadores}</D>
                        <D label="Remuneraciones">{clp(d.remuneraciones)}</D>
                        {d.pagaHonorarios != null && <D label="Pagó boletas de honorarios">{d.pagaHonorarios ? 'Sí' : 'No'}</D>}
                        <D label="Arriendo">{clp(d.arriendo)}{d.arriendos?.length > 1 ? ` (${d.arriendos.length} propiedades)` : ''}</D>
                        {d.pagaArriendo && d.arriendos?.length ? d.arriendos.map((a, k) => (
                            <D key={k} label={d.arriendos.length > 1 ? `Propiedad ${k + 1}` : 'Propiedad'}>{`${clp(a.monto)} · ROL ${a.rol} · ${a.rutPropietario ? formatRut(a.rutPropietario) : '—'}`}</D>
                        )) : (<>
                            {d.pagaArriendo && <D label="ROL de la propiedad">{d.rolPropiedad}</D>}
                            {d.pagaArriendo && <D label="RUT del propietario">{d.rutPropietario && formatRut(d.rutPropietario)}</D>}
                        </>)}
                        <D label="Gastos no facturados">{clp(d.gastosNoFacturados)}</D>
                        {d.datosBancarios && (<>
                            <p className="pb-1 pt-4 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Datos bancarios de la empresa (devolución)</p>
                            <D label="Banco">{d.datosBancarios.banco}</D>
                            <D label="Tipo de cuenta">{d.datosBancarios.tipoCuenta}</D>
                            <D label="N° de cuenta">{d.datosBancarios.numeroCuenta}</D>
                        </>)}
                    </Seccion>
                )}
            </div>
            {descartar && (
                <ModalEstado titulo="Descartar esta externa" subtitulo={externa.razonSocial} pideMotivo textoBoton="Descartar"
                    nota="Sale de la lista. Si vuelve a llenar el formulario, aparece de nuevo."
                    onConfirmar={({ motivo }) => hacer('descartar', () => descartarExternaApi(sid, externa.id, motivo), 'Descartada')}
                    onCerrar={() => setDescartar(false)} />
            )}
        </PanelLateral>
    );
};

/** Resumen del servicio para el Dashboard. */
export const useCuentaServicio = (clientes) => useMemo(() => {
    const n = { contratadas: 0, link: 0, porContratar: 0, porCobrar: 0 };
    for (const c of clientes) {
        if (servicioContratado(c.servicio)) n.contratadas++;
        else if (c.servicio === 'link_enviado') { n.link++; n.porCobrar += totalConIva(Number(c.precioNeto) || 0); }
        else if (c.servicio === 'por_contratar') n.porContratar++;
    }
    return n;
}, [clientes]);
