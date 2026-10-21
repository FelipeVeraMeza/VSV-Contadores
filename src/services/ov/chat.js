// OFICINA VIRTUAL · CHATBOT DE LA WEB · 20-10-2026
// ----------------------------------------------------------------------------
// Solo en la web y solo de la oficina virtual: NO deriva a WhatsApp (Matías,
// 19-10-2026). Va aparte del bot de ventas de WhatsApp: tiene su propio
// conocimiento (los textos de la landing, `ov_contenido`).
//
// CÓMO RESPONDE
//   1. Las preguntas mínimas (precio, dirección, bodega, sala, patente, firma,
//      correo que no llegó…) se contestan con el texto fijo de ovContenido.js,
//      sin la IA: una pregunta de precio nunca recibe un precio inventado.
//   2. Lo demás va a la IA (ia.js) con el conocimiento de la oficina virtual.
//      Su respuesta pasa por `respuestaSegura`: con un monto que no es del
//      sistema, una promesa de bodega o sala, o un pedido de claves, se descarta.
//   3. Si no sabe: «Estamos verificando los datos, te contactamos», la
//      conversación queda «sin respuesta» y sale la alerta (una por
//      conversación, con tope por hora): tarea + campana + WhatsApp.
//
// Todo queda registrado en `ov_chat_mensaje`, con tope de mensajes por sesión.
// ============================================================================
import { createHash } from 'node:crypto';
import { pool } from '../../database/db.js';
import {
  intencionDe, contactoEnMensaje, conocimientoParaIa, INSTRUCCIONES_CHAT, respuestaSegura,
} from '../../lib/ovContenido.js';
import { enTransaccion, orgOv, buscarPorToken, ErrorOv } from './solicitudes.js';
import { leerContenido } from './admin.js';
import { crearTarea, avisarEquipo, alertaWhatsapp } from './avisos.js';

export const MAX_MENSAJES = 40;            // por conversación
export const MAX_LARGO = 500;              // caracteres por mensaje
export const ALERTAS_POR_HORA = () => Number(process.env.OV_ALERTAS_POR_HORA) || 10;
const SESION_VALIDA = /^[A-Za-z0-9_-]{16,64}$/;

const iaPorDefecto = async ({ historial, mensaje, conocimiento, instrucciones }) => {
  const ia = await import('../whatsapp/ia.js');
  if (!ia.iaDisponible()) return null;
  return ia.responder({ historial, mensaje, conocimiento, instrucciones });
};

/**
 * Un mensaje del visitante → la respuesta. `deps` reemplaza la IA y la alerta
 * en las pruebas.
 */
export async function responderChat({ sesion, mensaje, token = null, ip = null } = {}, deps = {}) {
  if (!SESION_VALIDA.test(String(sesion || ''))) throw new ErrorOv('Sesión de chat inválida.');
  const texto = String(mensaje ?? '').replace(/\s+/g, ' ').trim();
  if (!texto) throw new ErrorOv('Escribe tu pregunta.');
  if (texto.length > MAX_LARGO) throw new ErrorOv(`Escribe tu pregunta en menos de ${MAX_LARGO} caracteres.`);
  const org = await (deps.orgOv || orgOv)();
  if (!org) throw new ErrorOv('El chat no está disponible.', 503);
  const contenido = deps.contenido || await leerContenido(org);
  const r = contenido.chat;

  // La conversación (y la solicitud, si el visitante está en una).
  let solicitudId = null;
  if (token) { const s = await buscarPorToken(pool, token); if (s && s.organizacion_id === org) solicitudId = s.id; }
  const ipHash = ip ? createHash('sha256').update(String(ip)).digest('hex') : null;
  const chat = await enTransaccion(async (c) => {
    const { rows: [ch] } = await c.query(
      `INSERT INTO ov_chat (organizacion_id, sesion, solicitud_id, ip_hash) VALUES ($1::uuid, $2, $3::uuid, $4)
       ON CONFLICT (sesion) DO UPDATE SET solicitud_id = COALESCE(ov_chat.solicitud_id, EXCLUDED.solicitud_id), updated_at = now()
       RETURNING *`, [org, sesion, solicitudId, ipHash]);
    if (ch.organizacion_id !== org) throw new ErrorOv('Sesión de chat inválida.');
    if (ch.mensajes >= MAX_MENSAJES) throw new ErrorOv('Llegaste al límite de mensajes de este chat. Escríbenos a ' + contenido.soporteCorreo + '.', 429);
    return ch;
  });

  const { rows: historialDb } = await pool.query(
    `SELECT rol, texto FROM ov_chat_mensaje WHERE chat_id = $1 ORDER BY created_at DESC, (rol = 'bot') DESC, id DESC LIMIT 8`, [chat.id]);
  const historial = historialDb.reverse().map((m) => ({ role: m.rol === 'bot' ? 'model' : 'user', parts: [{ text: m.texto }] }));

  let respuesta = null; let intencion = intencionDe(texto); let sinRespuesta = false; let contacto = null;

  // ¿Es el contacto que se le pidió después de un «te contactamos»?
  if (chat.sin_respuesta && !chat.contacto) contacto = contactoEnMensaje(texto);
  if (contacto) {
    respuesta = r.contactoRecibido; intencion = 'contacto';
  } else if (intencion && r[intencion]) {
    respuesta = r[intencion];
  } else {
    try {
      const ia = deps.ia || iaPorDefecto;
      const crudo = await ia({ historial, mensaje: texto, conocimiento: conocimientoParaIa(contenido), instrucciones: INSTRUCCIONES_CHAT });
      respuesta = respuestaSegura(crudo);
      intencion = respuesta ? 'ia' : null;
    } catch (e) {
      console.warn('⚠️ [OV] chatbot: la IA no respondió:', e.message);
      respuesta = null;
    }
    if (!respuesta) { respuesta = r.sinRespuesta; sinRespuesta = true; intencion = 'sin_respuesta'; }
  }

  const alertar = await enTransaccion(async (c) => {
    // clock_timestamp() y no now(): las dos filas van en la misma transacción y
    // now() les daba la misma hora; el orden pregunta → respuesta quedaba al azar.
    await c.query(`INSERT INTO ov_chat_mensaje (chat_id, rol, texto, created_at) VALUES ($1, 'cliente', $2, clock_timestamp())`, [chat.id, texto]);
    await c.query(`INSERT INTO ov_chat_mensaje (chat_id, rol, texto, intencion, sin_respuesta, created_at) VALUES ($1, 'bot', $2, $3, $4, clock_timestamp())`, [chat.id, respuesta, intencion, sinRespuesta]);
    const { rows: [ch] } = await c.query(
      `UPDATE ov_chat SET mensajes = mensajes + 2, sin_respuesta = sin_respuesta OR $2, contacto = COALESCE(contacto, $3)
        WHERE id = $1 RETURNING *`, [chat.id, sinRespuesta, contacto]);
    if (contacto && ch.tarea_id) {
      await c.query(`UPDATE tarea SET descripcion = descripcion || $2 WHERE id = $1`, [ch.tarea_id, `\n\nContacto que dejó el visitante: ${contacto}`]);
    }
    if (!sinRespuesta || ch.alerta_enviada_at) return null;
    // Tope global por hora: un curioso o un bot no le llenan el WhatsApp a Matías.
    const { rows: [h] } = await c.query(
      `SELECT count(*)::int AS n FROM ov_chat WHERE organizacion_id = $1::uuid AND alerta_enviada_at > now() - interval '1 hour'`, [org]);
    if (h.n >= ALERTAS_POR_HORA()) return null;
    const tareaId = await crearTarea(c, {
      organizacionId: org, prioridad: 'alta',
      titulo: 'Chat de la oficina virtual: pregunta sin respuesta',
      descripcion: `Un visitante preguntó en el chat de la web y el asistente no supo responder:\n«${texto}»\n\nRespóndele${ch.contacto ? ` a ${ch.contacto}` : ' (todavía no deja su contacto; míralo en Oficina Virtual → Chatbot)'} y, si la pregunta es frecuente, agrégala a las preguntas de la landing.`,
    });
    await c.query(`UPDATE ov_chat SET alerta_enviada_at = now(), tarea_id = $2 WHERE id = $1`, [ch.id, tareaId]);
    return { chatId: ch.id, contacto: ch.contacto };
  });

  if (alertar) {
    const aviso = `Chat de la web (oficina virtual): un visitante preguntó algo que el asistente no supo responder.\n«${texto.slice(0, 300)}»\n${alertar.contacto ? `Contacto: ${alertar.contacto}` : 'Aún no deja su contacto.'}\nQuedó una tarea en el sistema.`;
    const wa = await (deps.alerta || alertaWhatsapp)(aviso);
    await pool.query(`UPDATE ov_chat SET alerta_resultado = $2 WHERE id = $1`,
      [alertar.chatId, wa.enviada ? 'WhatsApp enviado' : `WhatsApp no salió: ${wa.motivo}`]).catch(() => {});
    await avisarEquipo(org, { titulo: 'Chat de la oficina virtual: pregunta sin respuesta', descripcion: texto.slice(0, 200), prioridad: 'alta' });
  }
  return { respuesta, sinRespuesta };
}
