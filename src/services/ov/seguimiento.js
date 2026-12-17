// ============================================================================
// OFICINA VIRTUAL · SEGUIMIENTO POR CORREO Y WHATSAPP · 17-12-2026
// ----------------------------------------------------------------------------
// Pedido de Felipe (17-12-2026). Medido ese día: desde el 10-11 hubo ~720
// visitas, 8 personas llegaron a pagar y 1 compró; ninguna automatización de
// seguimiento estaba prendida y nadie les escribió.
//
//   1. pasadaSeguimiento: a quien quedó sin pagar, un correo y un WhatsApp
//      (desde el número de ventas) a las 2 horas y después cada 2 días, máximo
//      3 veces. Se corta si pagó, si abrió otra solicitud o si respondió por
//      WhatsApp. Es la automatización «ov_seguimiento» (Correos →
//      Automatizaciones): parte APAGADA y se prende desde Octopus.
//   2. leadOficinaVirtual: el bot pregunta si quien escribe viene de la
//      oficina virtual (dejó su WhatsApp al contratar o escribió desde el botón
//      de la página). Si viene, la IA le contesta y le vende aunque esté
//      apagada en ese número: así el número personal de Matías atiende a los
//      interesados de la página y a nadie más.
//
// Reglas puras en src/lib/ovSeguimiento.js. Nunca lanza hacia afuera.
// ============================================================================
import { pool } from '../../database/db.js';
import { normalizarTelefono, planDeSolicitud, pesos } from '../../lib/ovSolicitud.js';
import {
  MAX_TOQUES, DIAS_VENTANA, EVENTO_SEGUIMIENTO, toqueQueCorresponde, horaDeEscribir,
  textoWhatsappSeguimiento, esMensajeDeLaLanding, PATRON_MENSAJE_BOTON, contextoLeadOv, enlaceWhatsapp,
  NUMERO_WHATSAPP_EMPRESA,
} from '../../lib/ovSeguimiento.js';
import { tokenDe, enTransaccion, anotar } from './solicitudes.js';
import { enlaceSolicitud, URL_PUBLICA } from './correos.js';
import { INVITACION } from './admin.js';

const TEL8 = (col) => `RIGHT(REGEXP_REPLACE(COALESCE(${col}, ''), '\\D', '', 'g'), 8)`;
const ESTADOS_SIN_PAGAR = ['iniciada', 'pago_pendiente', 'pago_rechazado'];

/** La sesión de WhatsApp que escribe a los interesados (la de ventas). */
export const sesionSeguimiento = (env = process.env) =>
  String(env.OV_SEGUIMIENTO_SESION || env.OV_ALERTA_SESION || '').trim() || null;

/**
 * El número al que lleva el botón de WhatsApp de la página y el «¿Prefieres
 * WhatsApp?» de los correos: OV_WHATSAPP_VENTAS o, si no está, el de la
 * empresa, +56 9 2013 4015 (Felipe, 17-12-2026). Ese número NO es una sesión
 * del sistema: ahí contesta una persona, no la IA. Los mensajes de seguimiento
 * salen de la sesión de ventas (sesionSeguimiento) y ahí sí contesta la IA.
 */
export async function numeroWhatsappVentas(env = process.env) {
  const fijo = String(env.OV_WHATSAPP_VENTAS || '').replace(/\D/g, '');
  return fijo || NUMERO_WHATSAPP_EMPRESA;
}

// ----------------------------------------------------------------------------
// 1. QUIÉN VIENE DE LA OFICINA VIRTUAL (lo llama el bot con cada mensaje)
// ----------------------------------------------------------------------------
/**
 * Devuelve null o { contexto, enlace, solicitud } para la IA. Viene de la
 * oficina virtual quien dejó ESE WhatsApp en una solicitud web sin pagar de los
 * últimos 30 días, o quien escribió en este chat el mensaje del botón de la
 * página. Nunca lanza.
 */
export async function leadOficinaVirtual({ sesion, conv, telefono, texto = '' }, db = pool) {
  try {
    if (!sesion || !conv) return null;
    const digitos = String(telefono || '').replace(/\D/g, '');
    let s = null;
    if (digitos.length >= 8) {
      const { rows: [x] } = await db.query(
        `SELECT * FROM ov_solicitud
          WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid AND origen = 'web' AND interna IS NOT TRUE
            AND codigo NOT LIKE 'PRUEBA-%' AND pagado_at IS NULL AND estado = ANY($2::text[])
            AND created_at > now() - interval '30 days' AND ${TEL8('rep_telefono')} = RIGHT($3, 8)
          ORDER BY created_at DESC LIMIT 1`, [sesion.organizacion_id || null, ESTADOS_SIN_PAGAR, digitos]);
      s = x || null;
    }
    let desdeBoton = esMensajeDeLaLanding(texto);
    if (!s && !desdeBoton) {
      const { rows } = await db.query(
        `SELECT 1 FROM whatsapp_mensaje WHERE conversacion_id = $1 AND direccion = 'in'
            AND created_at > now() - interval '30 days' AND cuerpo ILIKE $2 LIMIT 1`,
        [conv.id, `%${PATRON_MENSAJE_BOTON}%`]);
      desdeBoton = rows.length > 0;
    }
    if (!s && !desdeBoton) return null;
    const enlaceContratar = `${URL_PUBLICA()}/oficina-virtual/contratar`;
    let solicitud = null;
    const token = s ? tokenDe(s) : null;
    if (s && token) {
      const p = planDeSolicitud(s);
      solicitud = { codigo: s.codigo, plan: p.nombre.toLowerCase(), neto: pesos(p.neto), total: pesos(p.total), plazo: p.plazoLargo, enlace: enlaceSolicitud(token) };
    }
    return { contexto: contextoLeadOv({ solicitud, enlaceContratar }), enlace: solicitud?.enlace || enlaceContratar, solicitud };
  } catch (e) {
    console.warn('⚠️ [OV] ¿Viene de la oficina virtual?:', e.message);
    return null;
  }
}

// ----------------------------------------------------------------------------
// 2. EL SEGUIMIENTO (cada pasada de la automatización)
// ----------------------------------------------------------------------------
/** Las solicitudes web sin pagar de la ventana, con lo que hace falta para decidir. */
async function candidatas(db, org) {
  const { rows } = await db.query(
    `SELECT s.*,
            (SELECT array_agg(e.created_at ORDER BY e.created_at) FROM ov_evento e
              WHERE e.solicitud_id = s.id AND (e.detalle LIKE $3 OR e.detalle LIKE $4)) AS toques
       FROM ov_solicitud s
      WHERE s.organizacion_id IS NOT DISTINCT FROM $1::uuid AND s.origen = 'web' AND s.interna IS NOT TRUE
        AND s.codigo NOT LIKE 'PRUEBA-%' AND s.pagado_at IS NULL AND s.estado = ANY($2::text[])
        AND COALESCE(s.correo, '') <> ''
        AND s.created_at > now() - make_interval(days => $5)
        -- Abrió otra solicitud después, o ya compró con el mismo correo o
        -- WhatsApp: se sigue esa, no esta.
        AND NOT EXISTS (
          SELECT 1 FROM ov_solicitud o
           WHERE o.organizacion_id IS NOT DISTINCT FROM s.organizacion_id AND o.id <> s.id
             AND (lower(o.correo) = lower(s.correo)
                  OR (COALESCE(s.rep_telefono, '') <> '' AND ${TEL8('o.rep_telefono')} = ${TEL8('s.rep_telefono')}))
             AND (o.created_at > s.created_at OR o.pagado_at IS NOT NULL))
      ORDER BY s.created_at`,
    [org, ESTADOS_SIN_PAGAR, `${EVENTO_SEGUIMIENTO}%`, `${INVITACION}%`, DIAS_VENTANA]);
  return rows;
}

/** ¿Contestó por WhatsApp desde el primer mensaje? Entonces ya conversa: no se insiste. */
async function respondioPorWhatsapp(db, sesionId, telefono, desde) {
  const tel = String(telefono || '').replace(/\D/g, '');
  if (!sesionId || tel.length < 8 || !desde) return false;
  const { rows } = await db.query(
    `SELECT 1 FROM whatsapp_mensaje m JOIN whatsapp_conversacion c ON c.id = m.conversacion_id
      WHERE c.sesion_id = $1 AND ${TEL8('c.telefono')} = RIGHT($2, 8) AND m.direccion = 'in' AND m.created_at > $3
      LIMIT 1`, [sesionId, tel, desde]).catch(() => ({ rows: [] }));
  return rows.length > 0;
}

/** Manda el WhatsApp desde la sesión de ventas. Devuelve { enviado, motivo }. Nunca lanza. */
export async function enviarWhatsappSeguimiento({ telefono, nombre, texto }, deps = {}) {
  const sesionId = deps.sesionId || sesionSeguimiento();
  if (!sesionId) return { enviado: false, motivo: 'falta OV_SEGUIMIENTO_SESION (o OV_ALERTA_SESION)' };
  const tel = normalizarTelefono(telefono)?.replace(/^\+/, '');
  if (!tel) return { enviado: false, motivo: 'no dejó un WhatsApp válido' };
  try {
    const repo = deps.repo || await import('../whatsapp/whatsappRepo.js');
    const bot = deps.bot || await import('../whatsapp/whatsappBot.js');
    const sesion = await repo.obtenerSesion(sesionId);
    if (!sesion) return { enviado: false, motivo: 'la sesión de WhatsApp de ventas no existe' };
    if (String(sesion.telefono || '').replace(/\D/g, '') === tel) return { enviado: false, motivo: 'es el mismo número que envía' };
    const jid = await bot.existeEnWhatsapp(sesionId, tel);
    if (!jid) return { enviado: false, motivo: `el ${tel} no tiene WhatsApp` };
    const conv = await repo.obtenerOCrearConversacion(sesionId, jid, nombre || null, tel);
    await bot.enviarTexto(sesionId, conv, String(texto).slice(0, 3500));
    return { enviado: true, motivo: null };
  } catch (e) {
    return { enviado: false, motivo: String(e.message || e).slice(0, 200) };
  }
}

/**
 * Una pasada: a cada solicitud a la que le toca, el mensaje N por correo y por
 * WhatsApp. Devuelve el resumen. `deps` para probarla sin base, correo ni Baileys.
 */
export async function pasadaSeguimiento({ org, ahora = new Date(), enviar = null } = {}, deps = {}) {
  const db = deps.db || pool;
  const r = { revisadas: 0, enviadas: 0, correos: 0, whatsapps: 0, respondieron: 0 };
  if (!deps.sinHorario && !horaDeEscribir(ahora)) return { ...r, omitida: 'fuera de horario' };
  const correoDe = deps.correo || (await import('./correos.js')).correoSeguimiento;
  const whatsapp = deps.whatsapp || enviarWhatsappSeguimiento;
  const sesionId = deps.sesionId || sesionSeguimiento();
  const numero = deps.numeroVentas !== undefined ? deps.numeroVentas : await numeroWhatsappVentas(process.env);
  for (const s of await candidatas(db, org)) {
    r.revisadas++;
    const toques = s.toques || [];
    const n = toqueQueCorresponde({ creada: s.created_at, toques, ahora });
    if (!n) continue;
    if (toques.length && await respondioPorWhatsapp(db, sesionId, s.rep_telefono, toques[0])) { r.respondieron++; continue; }
    const token = (deps.tokenDe || tokenDe)(s);
    if (!token) continue;
    // Reservar el mensaje N: dos pasadas a la vez no le escriben dos veces.
    const evento = await (deps.reservar || reservar)(s.id, n);
    if (!evento) continue;
    const p = planDeSolicitud(s);
    const enlace = enlaceSolicitud(token);
    const resultado = [];
    let algo = false;
    try {
      await correoDe(s, token, { n, whatsapp: enlaceWhatsapp(numero) }, enviar || undefined);
      resultado.push(`correo a ${s.correo}`); r.correos++; algo = true;
    } catch (e) { resultado.push(`correo NO salió (${String(e.message).slice(0, 120)})`); }
    if (s.rep_telefono) {
      const w = await whatsapp({ telefono: s.rep_telefono, nombre: s.rep_nombre, texto: textoWhatsappSeguimiento({ n, nombre: s.rep_nombre, total: pesos(p.total), plazo: p.plazoLargo, enlace }) });
      if (w.enviado) { resultado.push(`WhatsApp a ${s.rep_telefono}`); r.whatsapps++; algo = true; } else resultado.push(`WhatsApp NO (${w.motivo})`);
    } else resultado.push('sin WhatsApp');
    if (!algo) {
      // No salió nada: se libera para la próxima pasada.
      await (deps.liberar || liberar)(evento);
      continue;
    }
    r.enviadas++;
    await (deps.completar || completar)(evento, `${EVENTO_SEGUIMIENTO} ${n} de ${MAX_TOQUES}: ${resultado.join(' · ')}`);
  }
  return r;
}

async function reservar(solicitudId, n) {
  return enTransaccion(async (c) => {
    const { rows: [s] } = await c.query('SELECT * FROM ov_solicitud WHERE id = $1 FOR UPDATE', [solicitudId]);
    if (!s || s.pagado_at || !ESTADOS_SIN_PAGAR.includes(s.estado)) return null;
    // Cuentan los automáticos y la invitación a mano: si otra pasada ya mandó
    // el N, la cuenta ya no es N-1 y esta no manda nada.
    const { rows: [k] } = await c.query(
      `SELECT count(*)::int AS n FROM ov_evento WHERE solicitud_id = $1 AND (detalle LIKE $2 OR detalle LIKE $3)`,
      [s.id, `${EVENTO_SEGUIMIENTO}%`, `${INVITACION}%`]);
    if (k.n >= MAX_TOQUES || k.n !== n - 1) return null;
    await anotar(c, s, `${EVENTO_SEGUIMIENTO} ${n} de ${MAX_TOQUES}: enviando`);
    const { rows: [e] } = await c.query(
      `SELECT id FROM ov_evento WHERE solicitud_id = $1 AND detalle LIKE $2 ORDER BY created_at DESC LIMIT 1`,
      [s.id, `${EVENTO_SEGUIMIENTO} ${n} de%`]);
    return e?.id || null;
  });
}
const liberar = (eventoId) => pool.query('DELETE FROM ov_evento WHERE id = $1', [eventoId]).catch(() => {});
const completar = (eventoId, detalle) => pool.query('UPDATE ov_evento SET detalle = $2 WHERE id = $1', [eventoId, detalle.slice(0, 1000)]).catch(() => {});
