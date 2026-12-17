// OFICINA VIRTUAL · CORREOS AL CLIENTE · 20-10-2026
// ----------------------------------------------------------------------------
// Cuatro momentos: recibimos tu pago (con el enlace para seguir), aceptaste el
// contrato (próximos pasos de la firma), pediste la devolución (plazo) y el
// correo FINAL con el contrato firmado y los anexos.
//
// El enlace del expediente es la única forma que tiene el cliente de volver si
// cierra la pestaña: por eso va en el primer correo.
//
// LOS ADJUNTOS VAN COMO ARCHIVOS TEMPORALES. Las tres vías de envío
// (src/utils/mailer.js) leen el adjunto desde `path`; un Buffer en memoria no
// lo toma ninguna. Se escriben en la carpeta temporal del sistema y se borran
// apenas sale el correo, salga o no.
// ============================================================================
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { enviarCorreo } from '../../utils/mailer.js';
import { FRONTEND_URL } from '../../../config.js';
import { escaparValor as esc } from '../../utils/htmlCorreo.js';
import { PRECIO_TOTAL, pesos, fechaEnPalabras, DIRECCION_OV, planDeSolicitud } from '../../lib/ovSolicitud.js';
import { CONTENIDO_POR_DEFECTO } from '../../lib/ovContenido.js';
import { asuntoSeguimiento } from '../../lib/ovSeguimiento.js';
// El adjunto lleva el nombre del cliente (02-12-2026): ver src/lib/ovNombreArchivo.js.
import { nombreArchivoContrato, nombreDelClienteFila } from '../../lib/ovNombreArchivo.js';

// La venta vive dentro de la app (Felipe, 20-10-2026). Desde el 06-11-2026 la
// app está en simple-pyme.cl/octopus, así que los enlaces van a
// simple-pyme.cl/octopus/oficina-virtual/... (FRONTEND_URL de config.js).
// OV_URL_PUBLICA solo si algún día la venta se separa a otro dominio: debe
// incluir la ruta donde vive la app, o los enlaces caen fuera de ella.
export const URL_PUBLICA = () => (process.env.OV_URL_PUBLICA || process.env.FRONTEND_URL || FRONTEND_URL).replace(/\/+$/, '');
export const enlaceSolicitud = (token) => `${URL_PUBLICA()}/oficina-virtual/solicitud/${encodeURIComponent(token)}`;
const REMITENTE = () => process.env.OV_CORREO_REMITENTE || undefined;      // si no, el de RESEND_FROM
const RESPONDER_A = () => process.env.OV_CORREO_SOPORTE || CONTENIDO_POR_DEFECTO.soporteCorreo;

const marco = (titulo, cuerpo) => `
<div style="font-family:system-ui,-apple-system,'Segoe UI',Arial,sans-serif;font-size:15px;line-height:1.6;color:#1f2937;max-width:560px;margin:0 auto">
  <div style="border-bottom:3px solid #1fa34a;padding:12px 0;margin-bottom:16px">
    <span style="font-size:17px;font-weight:600;color:#2f3a40">Oficinas Tributarias</span>
    <span style="font-size:17px;font-weight:600;color:#1fa34a"> Simple Pyme</span>
  </div>
  <h1 style="font-size:18px;font-weight:600;margin:0 0 12px;color:#111827">${esc(titulo)}</h1>
  ${cuerpo}
  <p style="margin-top:24px;font-size:12px;color:#6b7280">Simple Pyme · VOLLAIRE &amp; OLIVOS SIMPLE PYME LTDA · ${esc(DIRECCION_OV)}<br>
  ¿Dudas? Responde este correo o escríbenos a ${esc(RESPONDER_A())}.</p>
</div>`;

const boton = (url, texto) => `<p style="margin:20px 0"><a href="${esc(url)}" style="display:inline-block;background:#1fa34a;color:#fff;text-decoration:none;padding:10px 18px;border-radius:6px;font-weight:600">${esc(texto)}</a></p>
<p style="font-size:12px;color:#6b7280">Si el botón no funciona, copia este enlace: ${esc(url)}</p>`;

// Al representante y, si es otro, al correo con que se pagó. Como texto con
// comas: lo entienden igual Resend, la API de Gmail y el SMTP.
export const destinatarios = (s) => [...new Set([s.rep_correo, s.correo].filter(Boolean).map((x) => String(x).toLowerCase()))].join(', ');

async function conAdjuntos(adjuntos, fn) {
  if (!adjuntos?.length) return fn([]);
  const dir = await mkdtemp(join(tmpdir(), 'ov-'));
  try {
    const lista = [];
    for (const [i, a] of adjuntos.entries()) {
      // El nombre del archivo va limpio: sin barras ni caracteres que rompan la ruta.
      const nombre = String(a.nombre || `adjunto-${i + 1}.pdf`).replace(/[\\/:*?"<>|]+/g, '-');
      const ruta = join(dir, `${i}-${nombre}`);
      await writeFile(ruta, a.contenido);
      lista.push({ filename: nombre, path: ruta });
    }
    return await fn(lista);
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

// Las pruebas (qa/casos/ov-*.test.mjs) reemplazan acá el envío: recorren el
// flujo completo y ningún correo puede salir de verdad a un cliente.
export const envioDePrueba = { fn: null };

// MODO PRUEBA (23-10-2026): lo único que sale de verdad en una prueba son los
// correos, y salen marcados: asunto con «[PRUEBA]» y una franja arriba.
export const esSolicitudDePrueba = (s) => /^PRUEBA-/.test(String(s?.codigo || ''));
const FRANJA_PRUEBA = `<div style="background:#fef3c7;border:1px solid #f59e0b;color:#92400e;padding:8px 12px;border-radius:6px;font:600 13px system-ui,Arial,sans-serif;margin-bottom:12px">PRUEBA · Este correo es de una solicitud de prueba. No hubo cobro y no se emitió ningún documento tributario.</div>`;
export const marcarPrueba = (opciones, s) => (esSolicitudDePrueba(s)
  ? { ...opciones, subject: `[PRUEBA] ${opciones.subject}`, html: `${FRANJA_PRUEBA}${opciones.html || ''}` }
  : opciones);

const enviar = (opciones, adjuntos = [], envio = null, s = null) => conAdjuntos(adjuntos, (attachments) =>
  (envio || envioDePrueba.fn || enviarCorreo)({ ...marcarPrueba(opciones, s), from: REMITENTE(), replyTo: RESPONDER_A(),
    // Sin guardar el cuerpo: lleva el enlace de acceso a la solicitud.
    registro: { tipo: 'ov', organizacionId: s?.organizacion_id || null, empresaId: s?.empresa_id || null },
    ...(attachments.length ? { attachments } : {}) }));

export function correoPagoRecibido(s, token, envio) {
  return enviar({
    to: s.correo,
    subject: `Recibimos tu pago · oficina virtual Simple Pyme (${s.codigo})`,
    html: marco('¡Recibimos tu pago!', `
      <p>Confirmamos tu pago de <strong>${esc(pesos(s.monto || PRECIO_TOTAL))}</strong> por la oficina virtual en Providencia (${esc(planDeSolicitud(s).plazoLargo)}).</p>
      <p>Ahora completa los datos para el contrato. Te toma unos minutos: razón social, RUT, representante, giro y código de actividad.</p>
      ${boton(enlaceSolicitud(token), 'Completar mis datos')}
      <p>Tu código de solicitud es <strong>${esc(s.codigo)}</strong>. Guarda este correo: el enlace es tu acceso a la solicitud.</p>`),
  }, [], envio, s);
}

export function correoEnlaceSolicitud(s, token, envio) {
  return enviar({
    to: s.correo,
    subject: `Tu solicitud de oficina virtual (${s.codigo})`,
    html: marco('Tu solicitud de oficina virtual', `
      <p>Pediste continuar con tu solicitud <strong>${esc(s.codigo)}</strong>. Entra desde aquí:</p>
      ${boton(enlaceSolicitud(token), 'Ver mi solicitud')}
      <p>Si no fuiste tú, ignora este correo: nadie puede entrar sin este enlace.</p>`),
  }, [], envio, s);
}

/**
 * «QUEDASTE A UN PASO» · 05-12-2026
 * A quien empezó a contratar y no pagó. Lo manda una persona con el botón
 * «Invitar a terminar»; los topes están en admin.js (invitarATerminar).
 */
export function correoInvitarATerminar(s, token, envio) {
  const plan = planDeSolicitud(s);
  return enviar({
    to: s.correo,
    subject: '¿Te ayudamos a terminar tu oficina virtual?',
    html: marco('Quedaste a un paso de tu oficina virtual', `
      <p>Hola. Vimos que te interesó nuestra oficina virtual en Providencia y alcanzaste a dejar tu solicitud lista. <strong>La guardamos para ti</strong>: puedes seguir justo donde quedaste.</p>
      <p>Son <strong>${esc(pesos(s.monto || plan.total))}</strong> por ${esc(plan.plazoLargo)}, IVA incluido. La firma electrónica del contrato va en el precio.</p>
      ${boton(enlaceSolicitud(token), 'Terminar mi contratación')}
      <p><strong>¿Te quedó una duda o tuviste un problema al pagar?</strong> Responde este correo y te ayudamos.</p>
      <p style="font-size:13px;color:#6b7280">Si ya no te interesa, no tienes que hacer nada.</p>`),
  }, [], envio, s);
}

/**
 * SEGUIMIENTO AUTOMÁTICO · 17-12-2026 (src/services/ov/seguimiento.js).
 * Mensaje N de 3 a quien no terminó de pagar: pregunta qué pasó y ofrece
 * seguir por WhatsApp con el mismo número que le escribe.
 */
export function correoSeguimiento(s, token, { n = 1, whatsapp = null } = {}, envio) {
  const plan = planDeSolicitud(s);
  const precio = `<strong>${esc(pesos(s.monto || plan.total))}</strong> por ${esc(plan.plazoLargo)}, IVA incluido`;
  const cuerpo = {
    1: `<p>Hola. Vimos que empezaste a contratar tu oficina virtual en Providencia (${precio}) y no alcanzaste a pagar.</p>
      <p><strong>¿Tuviste algún problema con el pago o te quedó alguna duda?</strong> Respóndenos este correo y te ayudamos. Tu solicitud quedó guardada: sigues justo donde quedaste.</p>`,
    2: `<p>Hola de nuevo. ¿Pudiste ver lo de tu oficina virtual?</p>
      <p>Si algo no te convenció (el precio, el contrato, la patente o cómo recibes la correspondencia), cuéntanos y lo vemos contigo. Son ${precio}, con el contrato firmado en línea.</p>`,
    3: `<p>Te escribimos por última vez por tu oficina virtual. Si ya no la necesitas, no tienes que hacer nada.</p>
      <p>Si todavía te sirve, tu solicitud sigue guardada (${precio}). Y si prefieres verlo en una videollamada de 15 minutos, respóndenos y te agendamos.</p>`,
  }[n] || '';
  const wa = whatsapp
    ? `<p style="margin:4px 0 16px"><a href="${esc(whatsapp)}" style="color:#1fa34a;font-weight:600">¿Prefieres WhatsApp? Escríbenos aquí</a></p>`
    : '';
  return enviar({
    to: s.correo,
    subject: asuntoSeguimiento(n),
    html: marco(n === 3 ? 'Tu oficina virtual sigue guardada' : 'Quedaste a un paso de tu oficina virtual', `
      ${cuerpo}
      ${boton(enlaceSolicitud(token), 'Terminar mi contratación')}
      ${wa}`),
  }, [], envio, s);
}

export function correoAceptado(s, token, pdfAceptado, envio) {
  return enviar({
    to: destinatarios(s),
    subject: `Aceptaste tu contrato de oficina virtual (${s.codigo})`,
    html: marco('Recibimos tu aceptación', `
      <p>Gracias. Adjuntamos el contrato que aceptaste el ${esc(fechaEnPalabras(s.fecha_contrato))}.</p>
      <p><strong>Próximo paso, la firma:</strong> te llegará un correo de <strong>MiGrup</strong> para firmar el contrato electrónicamente. La firma está incluida en el precio. Simple Pyme nunca te pedirá claves.</p>
      <p>Cuando firmen las dos partes te enviaremos el contrato firmado y sus anexos.</p>
      ${boton(enlaceSolicitud(token), 'Ver el estado de mi solicitud')}`),
  }, pdfAceptado ? [{ nombre: nombreArchivoContrato({ codigo: s.codigo, cliente: nombreDelClienteFila(s), etapa: 'aceptado' }), contenido: pdfAceptado }] : [], envio, s);
}

/**
 * CONTRATO HECHO POR EL EQUIPO (14-11-2026): renovación o cliente nuevo que
 * arma Simple Pyme desde el módulo. Lleva el contrato, el enlace de pago de
 * Flow (si no está pagado) y avisa que llega el correo de MiGrup para firmar.
 */
export function correoContratoEquipo(s, { urlPago = null, pdf = null, corregido = false } = {}, envio) {
  const plan = planDeSolicitud(s);
  const renovacion = s.motivo === 'renovacion';
  // Pagado de antes (transferencia, 17-11-2026): no se le pide pagar.
  const pagado = Boolean(s.pagado_at);
  return enviar({
    to: destinatarios(s),
    subject: `${renovacion ? 'Renovación de tu' : 'Tu'} oficina virtual Simple Pyme · contrato ${corregido ? 'corregido ' : ''}para firmar (${s.codigo})`,
    html: marco(renovacion ? 'Renovación de tu oficina virtual' : 'Tu contrato de oficina virtual', `
      <p>Hola${s.rep_nombre ? ` ${esc(String(s.rep_nombre).split(' ')[0])}` : ''}. Te enviamos el contrato de ${renovacion ? 'renovación de ' : ''}tu oficina virtual en Providencia (${esc(plan.plazoLargo)}), con vigencia del ${esc(fechaEnPalabras(s.inicio_vigencia))} al ${esc(fechaEnPalabras(s.fin_vigencia))}. Va adjunto para que lo revises.</p>
      ${corregido ? '<p><strong>Este contrato reemplaza al que te enviamos antes.</strong> Firma solo este.</p>' : ''}
      <table style="border-collapse:collapse;margin:12px 0;font-size:14px">
        <tr><td style="padding:3px 14px 3px 0;color:#6b7280">Valor</td><td><strong>${esc(pesos(plan.neto))} + IVA</strong> (${esc(pesos(s.monto))} en total)</td></tr>
        <tr><td style="padding:3px 14px 3px 0;color:#6b7280">Contrato</td><td>${esc(s.codigo)}</td></tr>
        ${pagado ? '<tr><td style="padding:3px 14px 3px 0;color:#6b7280">Pago</td><td><strong>Recibido</strong>, gracias</td></tr>' : ''}
      </table>
      ${pagado ? `
      <p><strong>Ya recibimos tu pago. Solo falta firmar:</strong> te llegará un correo de <strong>MiGrup</strong> para firmar el contrato electrónicamente. La firma está incluida.</p>
      <p>Cuando esté firmado por las dos partes te enviaremos el contrato firmado con sus anexos. Simple Pyme nunca te pedirá claves.</p>` : `
      <p><strong>Para dejarlo listo son dos pasos:</strong></p>
      <ol style="padding-left:18px">
        ${urlPago ? '<li>Pagar con el botón de abajo (tarjeta o transferencia, por Flow).</li>' : '<li>Pagar: te enviaremos el enlace de pago.</li>'}
        <li>Firmar: apenas se confirme el pago te llegará un correo de <strong>MiGrup</strong> para firmar el contrato electrónicamente. La firma está incluida.</li>
      </ol>
      ${urlPago ? boton(urlPago, `Pagar ${pesos(s.monto)}`) : ''}
      <p>Cuando esté pagado y firmado por las dos partes te enviaremos el contrato firmado con sus anexos. Simple Pyme nunca te pedirá claves.</p>`}`),
  }, pdf ? [{ nombre: nombreArchivoContrato({ codigo: s.codigo, cliente: nombreDelClienteFila(s) }), contenido: pdf }] : [], envio, s);
}

/**
 * Llegó el pago de un contrato del equipo (Flow o transferencia) y todavía no
 * está firmado (16-12-2026): el cliente sabe que se recibió y qué sigue. Si ya
 * estaba firmado no se usa: sale el correo final con el contrato.
 */
export function correoPagoEquipo(s, { medio = 'Flow' } = {}, envio) {
  const enFirma = s.estado === 'en_firma';
  return enviar({
    to: destinatarios(s),
    subject: `Recibimos tu pago · oficina virtual Simple Pyme (${s.codigo})`,
    html: marco('¡Recibimos tu pago!', `
      <p>Hola${s.rep_nombre ? ` ${esc(String(s.rep_nombre).split(' ')[0])}` : ''}. Confirmamos tu pago de <strong>${esc(pesos(s.monto))}</strong>${medio === 'transferencia' ? ' por transferencia' : ''} por la oficina virtual en Providencia (contrato ${esc(s.codigo)}).</p>
      <p><strong>Solo falta firmar:</strong> ${enFirma
        ? 'ya te llegó un correo de <strong>MiGrup</strong> para firmar el contrato electrónicamente. Si no lo encuentras, revisa la carpeta de spam.'
        : 'en unos minutos te llegará un correo de <strong>MiGrup</strong> para firmar el contrato electrónicamente.'} La firma está incluida.</p>
      <p>Cuando esté firmado por las dos partes te enviaremos el contrato firmado con sus anexos. Simple Pyme nunca te pedirá claves.</p>`),
  }, [], envio, s);
}

export function correoDevolucion(s, venceDia, envio) {
  return enviar({
    to: destinatarios(s),
    subject: `Recibimos tu solicitud de devolución (${s.codigo})`,
    html: marco('Recibimos tu solicitud de devolución', `
      <p>Te devolveremos <strong>${esc(pesos(s.monto || PRECIO_TOTAL))}</strong> a la cuenta que indicaste, en un plazo de <strong>10 días hábiles</strong> (a más tardar el ${esc(fechaEnPalabras(venceDia))}).</p>
      <p>Si quieres retomar la contratación antes de eso, responde este correo.</p>`),
  }, [], envio, s);
}

/** «Tu oficina virtual vence…»: 60 y 15 días antes (renovacion.js). No se renueva sola. */
export function correoRenovacion(s, { fin, dias }, envio) {
  const urgente = dias <= 15;
  return enviar({
    to: destinatarios(s),
    subject: urgente
      ? `Tu oficina virtual vence el ${fechaEnPalabras(fin)} (${s.codigo})`
      : `Renueva tu oficina virtual: vence el ${fechaEnPalabras(fin)}`,
    html: marco(urgente ? `Tu oficina virtual vence en ${dias} días` : 'Es hora de renovar tu oficina virtual', `
      <p>El contrato de oficina virtual de <strong>${esc(s.razon_social)}</strong> en ${esc(DIRECCION_OV)} tiene como último día de vigencia el <strong>${esc(fechaEnPalabras(fin))}</strong>.</p>
      <p>El contrato <strong>no se renueva solo</strong>. Para seguir usando la dirección sin interrupción, la renovación tiene que quedar acordada y pagada antes de esa fecha. ${planDeSolicitud(s).meses === 12
        ? `El precio sigue siendo <strong>${esc(pesos(PRECIO_TOTAL))}</strong> al año, IVA incluido.`
        : `Puedes renovar por otros ${esc(planDeSolicitud(s).plazo)} a <strong>${esc(pesos(planDeSolicitud(s).total))}</strong>, IVA incluido, o elegir otro plazo.`}</p>
      <p><strong>¿Quieres renovar?</strong> Responde este correo y te enviamos el contrato del nuevo período.</p>
      ${urgente ? '<p>Si no vas a renovar, recuerda cambiar el domicilio ante el SII y la municipalidad antes del vencimiento.</p>' : ''}`),
  }, [], envio, s);
}

/** El correo FINAL: solo con el contrato firmado (RF-11). */
export function correoFinal(s, { firmado, anexos = [] }, envio) {
  if (!firmado?.contenido) throw new Error('No hay un contrato firmado para enviar.');
  const soporte = `${RESPONDER_A()}${CONTENIDO_POR_DEFECTO.soporteWhatsapp ? ` · WhatsApp ${CONTENIDO_POR_DEFECTO.soporteWhatsapp}` : ''}`;
  return enviar({
    to: destinatarios(s),
    subject: 'Tu contrato de oficina virtual Simple Pyme está firmado',
    html: marco('Tu contrato está firmado', `
      <p>Ya está todo listo. Adjuntamos tu contrato firmado por las dos partes${anexos.length ? ' y sus anexos' : ''}.</p>
      <table style="border-collapse:collapse;margin:12px 0;font-size:14px">
        <tr><td style="padding:3px 14px 3px 0;color:#6b7280">Dirección contratada</td><td><strong>${esc(DIRECCION_OV)}</strong></td></tr>
        <tr><td style="padding:3px 14px 3px 0;color:#6b7280">Inicio de vigencia</td><td>${esc(fechaEnPalabras(s.inicio_vigencia))}</td></tr>
        <tr><td style="padding:3px 14px 3px 0;color:#6b7280">Último día</td><td>${esc(fechaEnPalabras(s.fin_vigencia))}</td></tr>
        <tr><td style="padding:3px 14px 3px 0;color:#6b7280">Solicitud</td><td>${esc(s.codigo)}</td></tr>
        <tr><td style="padding:3px 14px 3px 0;color:#6b7280">Soporte</td><td>${esc(soporte)}</td></tr>
      </table>
      <p>El contrato no se renueva solo: antes del último día te escribiremos para renovarlo.</p>`),
  }, [
    { nombre: nombreArchivoContrato({ codigo: s.codigo, cliente: nombreDelClienteFila(s), etapa: 'firmado' }), contenido: firmado.contenido },
    ...anexos.map((a) => ({ nombre: /\.pdf$/i.test(a.nombre) ? a.nombre : `${a.nombre}.pdf`, contenido: a.contenido })),
  ], envio, s);
}

/**
 * MODO PRUEBA · la «factura» de una solicitud PRUEBA-… (23-10-2026). No pasa
 * por el SII: es un PDF marcado «sin validez tributaria» para poder probar el
 * correo de punta a punta. Ver documentoTributario.js · simularFactura.
 */
export function correoFacturaSimulada(s, { folio, pdf }, envio) {
  return enviar({
    to: destinatarios(s),
    subject: `Factura N° ${folio} · oficina virtual Simple Pyme (${s.codigo})`,
    html: marco('Tu factura', `
      <p>Adjuntamos la factura N° <strong>${esc(folio)}</strong> por la oficina virtual (${esc(planDeSolicitud(s).plazoLargo)}), <strong>pagada</strong> con Flow.</p>
      <p>No tienes que pagar nada más.</p>`),
  }, pdf ? [{ nombre: `Factura ${folio} (PRUEBA, sin validez).pdf`, contenido: pdf }] : [], envio, s);
}
