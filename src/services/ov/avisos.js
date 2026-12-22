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
// MODO PRUEBA (23-10-2026): todo título de la oficina virtual lleva el código
// de la solicitud; si es una PRUEBA-…, la tarea y el aviso quedan marcados
// «[PRUEBA]» (y la tarea con es_prueba, para «Borrar datos de prueba»).
export const esTextoDePrueba = (texto) => /\bPRUEBA-\d{4}-\d+/.test(String(texto || ''));
const conMarca = (titulo) => (esTextoDePrueba(titulo) && !String(titulo).startsWith('[PRUEBA]') ? `[PRUEBA] ${titulo}` : String(titulo));

// LA TAREA MADRE DE LA OFICINA VIRTUAL · 23-10-2026
// «Estas tareas deben quedar en una tarea padre especial» (Felipe): las de la
// venta online (enviar a MiGrup, revisar el SII, boleta, devolución…) ya no
// van sueltas en la lista: cuelgan de «Oficina virtual · ventas online». Las
// de una prueba, de «[PRUEBA] Oficina virtual · pruebas», que se borra con
// «Borrar datos de prueba». La madre se reconoce por origen 'oficina_virtual'.
export const ORIGEN_MADRE_OV = 'oficina_virtual';
const TITULO_MADRE = { real: 'Oficina virtual · ventas online', prueba: '[PRUEBA] Oficina virtual · pruebas' };

export async function tareaMadreOv(c, organizacionId, { esPrueba = false, responsableId = null } = {}) {
  // La madre existe casi siempre: se busca SIN candado. Antes se tomaba siempre, y
  // quien lo tuviera dejaba esperando a todos: el 22-12-2026 «Enviar al cliente»
  // no pasó durante 13 minutos. El candado queda solo para crear la primera
  // (dos tareas creadas a la vez no pueden crear dos madres).
  const buscar = async () => (await c.query(
    `SELECT id FROM tarea
      WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid AND origen = $2 AND parent_id IS NULL
        AND archivada_at IS NULL AND es_prueba = $3
      ORDER BY created_at LIMIT 1`, [organizacionId, ORIGEN_MADRE_OV, esPrueba])).rows[0]?.id;
  let madre = await buscar();
  if (madre) return madre;
  await c.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`ov_madre:${organizacionId}:${esPrueba}`]);
  madre = await buscar();
  if (madre) return madre;
  const { rows: [n] } = await c.query(
    `INSERT INTO tarea (organizacion_id, titulo, descripcion, tipo, prioridad, estado, responsable_id, origen, visibilidad, es_prueba)
     VALUES ($1::uuid, $2, $3, 'tarea', 'media', 'en_proceso', $4::uuid, $5, 'proyecto', $6)
     RETURNING id`,
    [organizacionId, esPrueba ? TITULO_MADRE.prueba : TITULO_MADRE.real,
     'Agrupa las tareas que crea la venta online de oficina virtual: cada una es un paso de una solicitud (firma en MiGrup, factura, boleta, devolución). Se cierran las subtareas; esta queda abierta.',
     responsableId || await responsableOv(c, organizacionId), ORIGEN_MADRE_OV, esPrueba]);
  return n.id;
}

export async function crearTarea(c, {
  organizacionId, titulo, descripcion, prioridad = 'media', venceAt = null, responsableId = null, empresaId = null, personaId = null,
  esPrueba = esTextoDePrueba(titulo),
}) {
  const responsable = responsableId || await responsableOv(c, organizacionId);
  const madre = await tareaMadreOv(c, organizacionId, { esPrueba: esPrueba === true, responsableId: responsable });
  const { rows: [t] } = await c.query(
    `INSERT INTO tarea (organizacion_id, empresa_id, persona_id, titulo, descripcion, tipo, prioridad, estado,
                        responsable_id, vence_at, origen, visibilidad, es_prueba, parent_id)
     VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, 'ticket', $6, 'pendiente', $7::uuid, $8::timestamptz, 'manual', 'proyecto', $9, $10::uuid)
     RETURNING id`,
    [organizacionId, empresaId, personaId, (esPrueba ? conMarca(titulo) : String(titulo)).slice(0, 200), descripcion, prioridad, responsable, venceAt, esPrueba === true, madre]);
  return t.id;
}

/** Aviso en la campana. Nunca lanza (lo garantiza `notificar`). */
export async function avisarEquipo(organizacionId, { titulo, descripcion = null, solicitudId = null, prioridad = 'media' }) {
  try {
    const para = await responsableOv(pool, organizacionId);
    if (!para) return null;
    return await notificar({
      para, actor: { nombre: 'Oficina virtual' }, tipo: 'oficina_virtual', titulo: conMarca(titulo), descripcion,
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
    await bot.enviarTexto(conf.sesionId, conv, (esTextoDePrueba(texto) ? `[PRUEBA] ${texto}` : String(texto)).slice(0, 3500));
    return { enviada: true, motivo: null };
  } catch (e) {
    console.warn('⚠️ [OV] No salió la alerta por WhatsApp:', e.message);
    return { enviada: false, motivo: e.message };
  }
}
