// =============================================================================
// SEGUIMIENTO AUTOMÁTICO DE PROSPECTOS · 08-12-2026
// -----------------------------------------------------------------------------
// docs/prospectos-requerimientos.md, puntos 10, 14, 70, 71 y 73.
//
//   · avisarRespuesta: un prospecto (o un perdido) vuelve a escribir por
//     WhatsApp → aviso a su ejecutivo. Medido el 08-12: 54 prospectos habían
//     vuelto a escribir después de creados y nadie lo vio.
//   · pasadaDiaria (8:30, lunes a viernes): a cada ejecutivo, un aviso con a
//     quién contactar hoy, quién respondió y qué propuestas esperan; al dueño
//     de cada WhatsApp, las sugerencias «¿Es prospecto?» de más de 48 h; y una
//     acción de seguimiento a cada cotización enviada hace 3 días sin respuesta.
//
// Solo avisos dentro de Octopus (campana): nada de correos ni WhatsApp a
// clientes. Nunca lanza: un error acá no puede frenar el bot ni el servidor.
// =============================================================================
import cron from 'node-cron';
import { pool } from '../../database/db.js';
import { notificar } from '../../utils/notificaciones.js';
import { hoyChile, instanteDesdeTexto } from '../../lib/hoyChile.js';

const TEL8 = (col) => `RIGHT(REGEXP_REPLACE(COALESCE(${col}, ''), '\\D', '', 'g'), 8)`;
const HORAS_ENTRE_AVISOS = 12;

/**
 * Llamar con cada mensaje ENTRANTE de WhatsApp. Si el número es de un
 * prospecto o de un perdido de la organización, avisa a su ejecutivo (una vez
 * cada 12 h por persona, para no avisar cada mensaje de una conversación).
 */
export async function avisarRespuesta({ sesion, telefono }, deps = {}) {
  const db = deps.db || pool;
  const avisar = deps.notificar || notificar;
  try {
    const digitos = String(telefono || '').replace(/\D/g, '');
    if (!sesion || sesion.empresa_id || digitos.length < 8) return { avisado: false };
    const { rows } = await db.query(
      `SELECT p.id, p.nombre, p.apellidos, p.estado, COALESCE(p.ejecutivo_id, p.creado_por) AS para
         FROM persona p JOIN persona_telefono pt ON pt.persona_id = p.id
        WHERE p.activo AND p.estado IN ('prospecto', 'perdido')
          AND p.organizacion_id IS NOT DISTINCT FROM $1::uuid
          AND ${TEL8('pt.telefono_norm')} = RIGHT($2, 8)
        LIMIT 1`,
      [sesion.organizacion_id || null, digitos]);
    const p = rows[0];
    if (!p?.para) return { avisado: false };
    const { rows: recientes } = await db.query(
      `SELECT 1 FROM notificacion WHERE tipo = 'prospecto_respondio' AND entidad_id = $1
          AND created_at > now() - make_interval(hours => $2) LIMIT 1`, [p.id, HORAS_ENTRE_AVISOS]);
    if (recientes.length) return { avisado: false, motivo: 'reciente' };
    const nombre = [p.nombre, p.apellidos].filter(Boolean).join(' ') || 'Un prospecto';
    await avisar({
      para: p.para, actor: { nombre: 'WhatsApp' }, tipo: 'prospecto_respondio',
      titulo: p.estado === 'perdido' ? `${nombre} volvió a escribir (estaba perdido)` : `${nombre} respondió por WhatsApp`,
      descripcion: p.estado === 'perdido'
        ? 'Escribió después de marcarse como perdido: conviene revivirlo y contestarle hoy.'
        : 'Contéstale pronto: quien responde rápido cierra más.',
      entidad: 'persona', entidadId: p.id, organizacionId: sesion.organizacion_id || null, prioridad: 'alta',
    });
    return { avisado: true, personaId: p.id };
  } catch (e) {
    console.warn('[Prospectos] No se pudo avisar la respuesta:', e.message);
    return { avisado: false, error: e.message };
  }
}

/** El aviso diario de cada ejecutivo, armado con datos (puro, para probarlo). */
export function textoResumen({ hoy = 0, atrasados = 0, respondieron = 0, propuestas = 0 }) {
  const partes = [];
  if (hoy) partes.push(`${hoy} para contactar hoy`);
  if (atrasados) partes.push(`${atrasados} atrasado${atrasados === 1 ? '' : 's'}`);
  if (respondieron) partes.push(`${respondieron} respondi${respondieron === 1 ? 'ó' : 'eron'} y esperan`);
  if (propuestas) partes.push(`${propuestas} propuesta${propuestas === 1 ? '' : 's'} sin respuesta`);
  return partes.length ? partes.join(' · ') : null;
}

export async function pasadaDiaria({ hoy = hoyChile() } = {}, deps = {}) {
  const db = deps.db || pool;
  const avisar = deps.notificar || notificar;
  const resultado = { resumenes: 0, sugerencias: 0, seguimientos: 0, desdeOficinaVirtual: 0 };
  try {
    // 0) Quien empezó a contratar en la oficina virtual y no pagó (#16).
    resultado.desdeOficinaVirtual = await (deps.desdeOv || prospectosDesdeOficinaVirtual)({ db });
    // 1) Seguimiento a cotizaciones enviadas hace 3 días o más, sin respuesta
    //    y sin una acción pendiente (#71).
    const { rows: cot } = await db.query(
      `SELECT c.id, c.numero, c.persona_id, c.creado_por
         FROM cotizacion c JOIN persona p ON p.id = c.persona_id
        WHERE c.estado = 'enviada' AND c.respondida_at IS NULL
          AND c.enviada_at < now() - interval '3 days' AND p.activo AND p.estado = 'prospecto'
          AND NOT EXISTS (SELECT 1 FROM persona_accion a WHERE a.persona_id = c.persona_id AND a.estado = 'pendiente')`);
    for (const c of cot) {
      await db.query(
        `INSERT INTO persona_accion (persona_id, tipo, titulo, fecha_hora, estado, creado_por)
         VALUES ($1, 'seguimiento', $2, $3, 'pendiente', $4)`,
        [c.persona_id, `Seguimiento de la cotización N° ${c.numero}`, instanteDesdeTexto(hoy, 10), c.creado_por || null]);
      await db.query(
        `UPDATE persona SET proximo_contacto = $2, accion_siguiente = $3 WHERE id = $1`,
        [c.persona_id, instanteDesdeTexto(hoy, 10), `Seguimiento de la cotización N° ${c.numero}`]);
      resultado.seguimientos++;
    }

    // 2) El resumen de cada ejecutivo (#70).
    const { rows: res } = await db.query(
      `SELECT COALESCE(p.ejecutivo_id, p.creado_por) AS para, p.organizacion_id,
              COUNT(*) FILTER (WHERE (p.proximo_contacto AT TIME ZONE 'America/Santiago')::date = $1::date)::int AS hoy,
              COUNT(*) FILTER (WHERE (p.proximo_contacto AT TIME ZONE 'America/Santiago')::date < $1::date)::int AS atrasados,
              COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM cotizacion c WHERE c.persona_id = p.id AND c.estado = 'enviada'
                                              AND c.respondida_at IS NULL))::int AS propuestas
         FROM persona p
        WHERE p.activo AND p.estado = 'prospecto' AND COALESCE(p.ejecutivo_id, p.creado_por) IS NOT NULL
        GROUP BY 1, 2`, [hoy]);
    const { rows: resp } = await db.query(
      `SELECT COALESCE(p.ejecutivo_id, p.creado_por) AS para, COUNT(DISTINCT p.id)::int AS n
         FROM persona p JOIN notificacion n ON n.entidad_id = p.id AND n.tipo = 'prospecto_respondio' AND n.leida_at IS NULL
        WHERE p.activo AND p.estado IN ('prospecto', 'perdido') GROUP BY 1`).catch(() => ({ rows: [] }));
    const respondieron = new Map(resp.map((r) => [r.para, r.n]));
    for (const r of res) {
      const texto = textoResumen({ ...r, respondieron: respondieron.get(r.para) || 0 });
      if (!texto) continue;
      await avisar({
        para: r.para, actor: { nombre: 'Prospectos' }, tipo: 'prospectos_dia',
        titulo: 'Tu venta de hoy', descripcion: texto,
        entidad: 'prospectos', organizacionId: r.organizacion_id || null, prioridad: r.atrasados > 10 ? 'alta' : 'media',
      });
      resultado.resumenes++;
    }

    // 3) Sugerencias de WhatsApp esperando más de 48 h (#14).
    const { rows: sug } = await db.query(
      `SELECT s.creado_por AS para, s.organizacion_id, COUNT(*)::int AS n
         FROM whatsapp_conversacion c JOIN whatsapp_sesion s ON s.id = c.sesion_id
        WHERE c.calif_estado = 'por_confirmar' AND s.activo AND c.calif_at < now() - interval '48 hours'
        GROUP BY 1, 2`).catch(() => ({ rows: [] }));
    for (const s of sug) {
      if (!s.para) continue;
      await avisar({
        para: s.para, actor: { nombre: 'WhatsApp' }, tipo: 'whatsapp',
        titulo: `${s.n} posible${s.n === 1 ? '' : 's'} prospecto${s.n === 1 ? '' : 's'} esperando tu respuesta`,
        descripcion: 'La IA vio interés en estos números nuevos. Confirma en Prospectos › «¿Es prospecto?».',
        entidad: 'prospectos', organizacionId: s.organizacion_id || null, prioridad: 'alta',
      });
      resultado.sugerencias++;
    }
  } catch (e) {
    console.error('⚠️  Pasada diaria de prospectos:', e.message);
    resultado.error = e.message;
  }
  return resultado;
}

/**
 * OFICINA VIRTUAL SIN PAGAR → PROSPECTO (#16).
 * Una solicitud web que quedó en «iniciada» o con el pago pendiente o rechazado
 * hace más de 2 horas (y menos de 30 días) es alguien que quiso contratar y no
 * terminó. Si su correo o teléfono no está en el CRM, se crea el prospecto con
 * origen «web», para que alguien lo llame. No las internas ni las del equipo.
 */
export async function prospectosDesdeOficinaVirtual(deps = {}) {
  const db = deps.db || pool;
  let creados = 0;
  try {
    const { rows } = await db.query(
      `SELECT s.id, s.organizacion_id, s.codigo, s.estado, s.correo, s.rep_nombre, s.rep_telefono, s.razon_social
         FROM ov_solicitud s
        WHERE s.estado IN ('iniciada', 'pago_pendiente', 'pago_rechazado')
          AND COALESCE((to_jsonb(s) ->> 'origen'), 'web') = 'web'
          AND COALESCE((to_jsonb(s) ->> 'interna')::boolean, false) = false
          AND s.created_at < now() - interval '2 hours' AND s.created_at > now() - interval '30 days'
          AND (COALESCE(s.correo, '') <> '' OR COALESCE(s.rep_telefono, '') <> '')`);
    for (const s of rows) {
      const tel = String(s.rep_telefono || '').replace(/\D/g, '');
      const { rows: ya } = await db.query(
        `SELECT 1 FROM persona p
          WHERE p.organizacion_id IS NOT DISTINCT FROM $1::uuid AND (
                EXISTS (SELECT 1 FROM persona_correo c WHERE c.persona_id = p.id AND c.correo_norm = LOWER($2))
             OR ($3 <> '' AND EXISTS (SELECT 1 FROM persona_telefono t WHERE t.persona_id = p.id AND ${TEL8('t.telefono_norm')} = RIGHT($3, 8))))
          LIMIT 1`, [s.organizacion_id, String(s.correo || ''), tel]);
      if (ya.length) continue;
      const { rows: [cfg] } = await db.query(
        `SELECT responsable_defecto_id FROM crm_config WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid LIMIT 1`, [s.organizacion_id])
        .catch(() => ({ rows: [] }));
      const nombre = String(s.rep_nombre || s.razon_social || '').trim() || String(s.correo || '').split('@')[0] || 'Interesado oficina virtual';
      const { rows: [p] } = await db.query(
        `INSERT INTO persona (nombre, estado, origen, organizacion_id, ejecutivo_id, creado_por, necesidad, estado_comercial, proximo_contacto, observaciones)
         VALUES ($1, 'prospecto', 'web', $2, $3, $3, $4, 'Nuevo', $5, $6) RETURNING id`,
        [nombre.slice(0, 120), s.organizacion_id, cfg?.responsable_defecto_id || null,
         `Oficina virtual: empezó la solicitud ${s.codigo || ''} y no pagó`.trim(),
         instanteDesdeTexto(hoyChile(), 10),
         `Solicitud ${s.codigo || s.id} quedó en «${s.estado}». Llamar para ayudarle a terminar.`]);
      // $2 y LOWER($2) en la misma fila hacían que Postgres no supiera el tipo
      // («inconsistent types deduced for parameter $2»): el correo nunca se
      // guardaba y al día siguiente la solicitud no se encontraba y se creaba
      // OTRO prospecto (5 copias de OV-2026-2267, 10 al 16-12-2026).
      if (s.correo) await db.query(
        `INSERT INTO persona_correo (persona_id, correo, correo_norm, principal) VALUES ($1, $2::text, LOWER($2::text), true)`, [p.id, s.correo]);
      if (tel.length >= 8) await db.query(
        `INSERT INTO persona_telefono (persona_id, telefono, telefono_norm, principal, tipo) VALUES ($1, $2, $3, true, 'movil')`, [p.id, s.rep_telefono, tel]);
      creados++;
    }
  } catch (e) {
    console.warn('[Prospectos] Oficina virtual → prospectos:', e.message);
  }
  return creados;
}

let tarea = null;
export function iniciarSeguimientoProspectos() {
  if (tarea) return;
  tarea = cron.schedule('30 8 * * 1-5', () => { pasadaDiaria(); }, { timezone: 'America/Santiago' });
  console.log('🌱 Prospectos: resumen diario a las 8:30 (lunes a viernes).');
}
