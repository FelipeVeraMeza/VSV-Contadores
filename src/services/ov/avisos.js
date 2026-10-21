// OFICINA VIRTUAL · AVISOS AL EQUIPO · 20-10-2026
// ----------------------------------------------------------------------------
// Tres canales, de más a menos confiable:
//   1. una TAREA (ticket) para Matías: queda aunque nadie esté mirando;
//   2. una NOTIFICACIÓN en la campana del sistema;
//   3. una ALERTA POR WHATSAPP, solo para lo que no puede esperar (el chatbot
//      que no supo responder).
//
// LA ALERTA POR WHATSAPP SALE DE UN NÚMERO Y LLEGA A OTRO (Matías, 20-10-2026,
// 18:42). Un mensaje a uno mismo (el chat «Tú») NO suena. Al 20-10 el número de
// Simple Pyme (+56 9 2013 4015) no está conectado como sesión del sistema: la
// alerta sale de la sesión personal de Matías (OV_ALERTA_SESION) y llega al de
// Simple Pyme (OV_ALERTA_WHATSAPP). Si mañana conecta el de Simple Pyme, se
// invierten las dos variables y listo.
// ============================================================================
import { pool } from '../../database/db.js';
import { notificar } from '../../utils/notificaciones.js';
import { normalizarTelefono } from '../../lib/ovSolicitud.js';

// Quién recibe las tareas: OV_RESPONSABLE_USUARIO_ID si está; si no, Matías
// (firma siempre él por Simple Pyme); si no, el primer administrador activo.
export async function responsableOv(c = pool, organizacionId = null) {
  if (process.env.OV_RESPONSABLE_USUARIO_ID) return process.env.OV_RESPONSABLE_USUARIO_ID;
  const { rows: [u] } = await c.query(
    `SELECT id FROM usuario
      WHERE activo IS NOT FALSE AND organizacion_id IS NOT DISTINCT FROM $1::uuid
      ORDER BY (upper(nombre) LIKE '%MATIAS%OLIVOS%') DESC, (rol::text = 'Administrador') DESC, created_at
      LIMIT 1`, [organizacionId]);
  return u?.id || null;
}

/** Un ticket para el equipo. Devuelve el id de la tarea. */
export async function crearTarea(c, {
  organizacionId, titulo, descripcion, prioridad = 'media', venceAt = null, responsableId = null, empresaId = null, personaId = null,
}) {
  const responsable = responsableId || await responsableOv(c, organizacionId);
  const { rows: [t] } = await c.query(
    `INSERT INTO tarea (organizacion_id, empresa_id, persona_id, titulo, descripcion, tipo, prioridad, estado,
                        responsable_id, vence_at, origen, visibilidad)
     VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, 'ticket', $6, 'pendiente', $7::uuid, $8::timestamptz, 'manual', 'proyecto')
     RETURNING id`,
    [organizacionId, empresaId, personaId, String(titulo).slice(0, 200), descripcion, prioridad, responsable, venceAt]);
  return t.id;
}

/** Aviso en la campana. Nunca lanza (lo garantiza `notificar`). */
export async function avisarEquipo(organizacionId, { titulo, descripcion = null, solicitudId = null, prioridad = 'media' }) {
  try {
    const para = await responsableOv(pool, organizacionId);
    if (!para) return null;
    return await notificar({
      para, actor: { nombre: 'Oficina virtual' }, tipo: 'oficina_virtual', titulo, descripcion,
      entidad: 'ov_solicitud', entidadId: solicitudId, organizacionId, prioridad,
    });
  } catch (e) {
    console.warn('⚠️ [OV] No se pudo avisar en la campana:', e.message);
    return null;
  }
}

/** La configuración de la alerta, o el motivo por el que no se puede mandar. */
export function configuracionAlerta(env = process.env) {
  const sesionId = String(env.OV_ALERTA_SESION || '').trim();
  const destino = normalizarTelefono(env.OV_ALERTA_WHATSAPP || '');
  if (!sesionId) return { ok: false, motivo: 'falta OV_ALERTA_SESION' };
  if (!/^[0-9a-f-]{36}$/i.test(sesionId)) return { ok: false, motivo: 'OV_ALERTA_SESION no es el id de una sesión' };
  if (!destino) return { ok: false, motivo: 'falta OV_ALERTA_WHATSAPP' };
  return { ok: true, sesionId, destino: destino.replace(/^\+/, '') };
}

/**
 * Manda la alerta por WhatsApp. Devuelve { enviada, motivo }. Nunca lanza: si
 * WhatsApp está caído, quedan la tarea y la notificación.
 * `deps` permite probarla sin Baileys (qa/casos/ov-servicios.test.mjs).
 */
export async function alertaWhatsapp(texto, deps = {}) {
  const conf = configuracionAlerta(deps.env || process.env);
  if (!conf.ok) return { enviada: false, motivo: conf.motivo };
  try {
    const repo = deps.repo || await import('../whatsapp/whatsappRepo.js');
    const bot = deps.bot || await import('../whatsapp/whatsappBot.js');
    const sesion = await repo.obtenerSesion(conf.sesionId);
    if (!sesion) return { enviada: false, motivo: 'la sesión de OV_ALERTA_SESION no existe' };
    // Mismo número de origen y destino: el mensaje no notifica (ver arriba).
    if (String(sesion.telefono || '').replace(/\D/g, '') === conf.destino) {
      return { enviada: false, motivo: 'la sesión que envía es el mismo número que recibe: un mensaje a uno mismo no suena' };
    }
    const nueva = !(await repo.conversacionPorTelefono(conf.sesionId, conf.destino));
    const conv = await repo.obtenerOCrearConversacion(conf.sesionId, `${conf.destino}@s.whatsapp.net`, 'Alertas · oficina virtual', conf.destino);
    // El chat de alertas no lo atiende la IA de ventas: si Simple Pyme contesta
    // la alerta, el bot de la sesión personal no debe responderle como a un cliente.
    if (nueva || conv.auto_ia) await repo.setAutoIaConversacion(conv.id, false);
    await bot.enviarTexto(conf.sesionId, conv, String(texto).slice(0, 3500));
    return { enviada: true, motivo: null };
  } catch (e) {
    console.warn('⚠️ [OV] No salió la alerta por WhatsApp:', e.message);
    return { enviada: false, motivo: e.message };
  }
}
