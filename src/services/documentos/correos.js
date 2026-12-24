// CONTRATOS CON FIRMA · los correos · 24-12-2026
// El de «clientes actuales» es el texto que pidió gerencia (punto 6 de la tarea).
import { fechaLarga } from '../../lib/documentoFirma.js';
import { diaDe } from '../../lib/hoyChile.js';

const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const P = 'margin:0 0 14px';
const boton = (url, t) => `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 18px"><tr><td style="background:#199b4d;border-radius:6px"><a href="${esc(url)}" target="_blank" style="display:inline-block;padding:11px 22px;color:#ffffff;font-weight:bold;text-decoration:none;font-size:14px">${esc(t)}</a></td></tr></table>`;
const marco = (saludo, cuerpo) => `<div style="font-family:Arial,Helvetica,sans-serif;color:#333;line-height:1.55;font-size:14px;max-width:600px">
<p style="${P}">${esc(saludo)}:</p>
${cuerpo}
<p style="${P}">Saludos cordiales.</p>
<p style="margin:0"><strong>Equipo Simple Pyme</strong><br><a href="https://www.simple-pyme.cl" style="color:#5f6b72">www.simple-pyme.cl</a></p>
</div>`;
const parrafos = (...ps) => ps.filter(Boolean).map((t) => `<p style="${P}">${t}</p>`).join('\n');
const otraForma = 'Si lo prefieres, también puedes descargar el documento, firmarlo de puño y letra o mediante firma electrónica avanzada y adjuntar el contrato firmado en la misma página.';

export function correoFirma({ motivo, plan, enlace, vence, recordatorio = false, prueba = false }) {
  const actual = motivo === 'actual';
  const asunto = `${prueba ? '[PRUEBA] ' : ''}${recordatorio ? 'Recordatorio: ' : ''}${actual ? 'Actualización de tu contrato de contabilidad - Simple Pyme' : 'Tu contrato de contabilidad - Simple Pyme'}`;
  const inicio = recordatorio
    ? 'Tu contrato de contabilidad todavía está pendiente de firma. Toma un par de minutos.'
    : actual
      ? 'Como parte de nuestro proceso de actualización y formalización de los servicios de contabilidad de Simple Pyme, hemos confeccionado el contrato correspondiente a tu plan contable, en el cual se establecen las condiciones del servicio.'
      : `Ya está listo el contrato de tu plan${plan ? ` ${esc(plan)}` : ''} de contabilidad, con las condiciones del servicio.`;
  return {
    asunto,
    html: marco('Estimado cliente', `${parrafos(inicio, 'Te solicitamos revisar y firmar el contrato mediante el siguiente enlace.')}
${boton(enlace, 'Revisar y firmar contrato')}
${parrafos('Podrás firmarlo electrónicamente desde tu teléfono o computador, de manera sencilla y sin costo.', otraForma, 'Una vez completado el proceso, recibirás una copia de tu contrato.',
    vence ? `El enlace sirve hasta el ${esc(fechaLarga(diaDe(vence)))}.` : '', 'Ante cualquier consulta, puedes comunicarte con nuestro equipo respondiendo este correo.')}`),
  };
}

export const correoCodigo = ({ codigo, minutos, titulo }) => ({
  // Sin el código en el asunto: el asunto queda en el registro de envíos.
  asunto: 'Tu código para firmar - Simple Pyme',
  html: marco('Hola', `${parrafos(`Escribe este código para firmar «${esc(titulo)}»:`)}
<p style="margin:0 0 18px;font-size:30px;letter-spacing:6px;font-weight:bold;color:#2f3a40">${esc(codigo)}</p>
${parrafos(`Vence en ${minutos} minutos. No lo compartas: nadie de nuestro equipo te lo va a pedir.`, 'Si no estabas firmando nada, ignora este correo.')}`),
});

export const correoCopia = ({ empresa, codigo, titulo, huella, prueba = false }) => ({
  asunto: `${prueba ? '[PRUEBA] ' : ''}Tu contrato firmado - ${codigo}`,
  html: marco('Estimado cliente', parrafos(`Adjuntamos la copia firmada de «${esc(titulo)}» de ${esc(empresa)}. Guárdala: es el documento definitivo.`,
    `<span style="color:#5f6b72;font-size:12px">Huella del documento (SHA-256): ${esc(huella)}</span>`)),
});

/** Las pruebas ponen acá su propia vía; en la app sale por utils/mailer.js. */
export const via = { fn: null };
export async function mandar({ para, asunto, html, adjunto = null, doc, idempotencia = null, guardarCuerpo = true }) {
  const o = {
    to: para, subject: asunto, html, tipo: 'contrato',
    ...(idempotencia ? { idempotencia } : {}),
    ...(adjunto ? { attachments: [{ filename: adjunto.nombre, content: adjunto.contenido, contentType: 'application/pdf' }] } : {}),
    registro: { tipo: 'contrato', organizacionId: doc.organizacion_id, empresaId: doc.empresa_id, razonSocial: doc.razon_social, guardarCuerpo },
  };
  const salio = via.fn ? await via.fn(o) : await (await import('../../utils/mailer.js')).enviarCorreo(o);
  // El mensajero devuelve false, sin lanzar, cuando la dirección no sirve.
  if (salio === false) throw new Error('la dirección de correo no es válida');
  return salio;
}
