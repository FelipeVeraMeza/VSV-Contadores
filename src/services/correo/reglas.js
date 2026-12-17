// ============================================================================
// AUTOMATIZACIONES DE CORREO · el motor · 05-12-2026
// ----------------------------------------------------------------------------
// Se revisa cada 30 minutos. Cada una parte APAGADA (tabla correo_regla) y solo
// actúa sobre lo que pase después de prenderla: activarla no le escribe de golpe
// a toda la cartera. Lo hecho queda en correo_regla_hecho: nunca dos veces.
//
// A los clientes se les escribe de lunes a viernes, de 9 a 18. Una oferta no va
// a quien debe, pidió no recibirlas, o recibió otra en los últimos 7 días.
// ============================================================================
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import cron from 'node-cron';
import { pool } from '../../database/db.js';
import { enviarCorreo } from '../../utils/mailer.js';
import { notificar } from '../../utils/notificaciones.js';
import { responsableDeEmpresa } from '../../utils/responsablePorDefecto.js';
import { numeroDe, primerNombre, sugerirCorreo, reglaDe } from '../../lib/correoReglas.js';
import { botonInteres, tareaParaResponsable } from './interes.js';

export async function leerReglas(org) {
  const { rows } = await pool.query('SELECT clave, activa, activa_desde, config FROM correo_regla WHERE organizacion_id = $1', [org]);
  return Object.fromEntries(rows.map((r) => [r.clave, r]));
}
export async function guardarRegla(org, clave, { activa, config = {} }, usuario) {
  if (!reglaDe(clave)) throw new Error('Esa automatización no existe.');
  await pool.query(
    `INSERT INTO correo_regla (organizacion_id, clave, activa, activa_desde, config, updated_by)
     VALUES ($1,$2,$3, CASE WHEN $3 THEN now() END, $4::jsonb, $5)
     ON CONFLICT (organizacion_id, clave) DO UPDATE SET activa = $3, config = $4::jsonb, updated_by = $5, updated_at = now(),
       activa_desde = CASE WHEN NOT $3 THEN NULL WHEN correo_regla.activa THEN correo_regla.activa_desde ELSE now() END`,
    [org, clave, activa === true, JSON.stringify(config), usuario || null]);
}

// Reserva y ejecuta una vez. Si falla, se libera para el próximo intento.
async function unaVez(org, clave, objeto, fn) {
  const { rowCount } = await pool.query('INSERT INTO correo_regla_hecho (organizacion_id, clave, objeto) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [org, clave, String(objeto)]);
  if (!rowCount) return false;
  try { await fn(); return true; } catch (e) {
    await pool.query('DELETE FROM correo_regla_hecho WHERE organizacion_id = $1 AND clave = $2 AND objeto = $3', [org, clave, String(objeto)]).catch(() => {});
    console.error(`⚠️ [REGLA ${clave}] ${e.message}`);
    return false;
  }
}
const hecha = async (org, clave, objeto) => (await pool.query('SELECT 1 FROM correo_regla_hecho WHERE organizacion_id=$1 AND clave=$2 AND objeto=$3', [org, clave, String(objeto)])).rowCount > 0;

/** ¿Por qué NO corresponde escribirle ahora? null = se puede. */
export async function motivoFreno(org, empresa, { oferta, max = null }) {
  const correo = String(empresa.email_corporativo || '').split(/[;,\s]+/)[0].toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(correo)) return 'sin correo';
  const { rows: [r] } = await pool.query(
    `SELECT EXISTS (SELECT 1 FROM correo_baja WHERE lower(correo) = $2 AND organizacion_id = $1) AS baja,
            EXISTS (SELECT 1 FROM correo_preferencia WHERE lower(correo) = $2 AND organizacion_id = $1 AND NOT ofertas) AS sin_ofertas,
            EXISTS (SELECT 1 FROM cobro_mensual WHERE empresa_id = $3 AND estado = 'PENDIENTE_PAGO' AND fecha_vencimiento < (now() AT TIME ZONE 'America/Santiago')::date) AS debe,
            EXISTS (SELECT 1 FROM correo_envio WHERE empresa_id = $3 AND comercial AND NOT es_prueba AND estado IN ('enviado','programado') AND created_at > now() - interval '7 days') AS reciente,
            (SELECT count(*) FROM correo_envio WHERE empresa_id = $3 AND NOT es_prueba AND estado = 'enviado' AND created_at > now() - interval '30 days')::int AS mes`,
    [org, correo, empresa.id]);
  if (r.baja) return 'se dio de baja';
  if (!oferta) return null;
  if (r.sin_ofertas) return 'no quiere ofertas';
  if (r.debe) return 'tiene facturas vencidas';
  if (r.reciente) return 'recibió otra oferta esta semana';
  if (max && r.mes >= max) return 'llegó al máximo del mes';
  return null;
}

async function escribir({ org, clave, objeto, empresa, asunto, parrafos, oferta = false, max, enviar }) {
  if (await hecha(org, clave, objeto) || await motivoFreno(org, empresa, { oferta, max })) return false;
  return unaVez(org, clave, objeto, async () => {
    const { perfilDe, armarRemitente, armarHtml, urlBajaPara } = await import('../../controllers/correos.controllers.js');
    const para = String(empresa.email_corporativo).split(/[;,\s]+/).filter((x) => x.includes('@'));
    const perfil = await perfilDe((await responsableDeEmpresa(empresa.id, org))?.id);
    const id = crypto.randomUUID();
    const urlBaja = urlBajaPara(para, org);
    const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const nombre = primerNombre(empresa.nombre_rep);
    const cuerpo = [`Hola${nombre ? ` ${nombre}` : ''}:`, ...parrafos].map((p) => `<p>${esc(p)}</p>`).join('');
    await enviar({
      seguimientoId: id, to: para.join(', '), from: armarRemitente(perfil), subject: asunto, urlBaja,
      ...(perfil?.correo_respuesta ? { replyTo: perfil.correo_respuesta } : {}),
      html: armarHtml(cuerpo, perfil?.firma_texto || 'Equipo Simple Pyme', null, urlBaja, oferta ? botonInteres(id) : ''),
      registro: { tipo: 'automatico', organizacionId: org, empresaId: empresa.id, razonSocial: empresa.razon_social, guardarCuerpo: true },
    });
    if (oferta) await pool.query('UPDATE correo_envio SET comercial = true WHERE id = $1', [id]);
  });
}

const avisarJefe = async (org, titulo, descripcion) => {
  const r = await responsableDeEmpresa(null, org);
  if (r?.id) await notificar({ para: r.id, organizacionId: org, tipo: 'correo_control', titulo, descripcion, prioridad: 'alta' });
};
const CONTA = `EXISTS (SELECT 1 FROM empresa_plan ep JOIN plan p ON p.id = ep.plan_id WHERE ep.empresa_id = e.id AND (ep.fecha_termino IS NULL OR ep.fecha_termino > now()) AND p.nombre !~* 'OFICINA VIRTUAL|RRHH|FREE')`;
const VIVA = `e.en_cartera IS NOT FALSE AND e.activo AND e.es_prueba IS NOT TRUE AND e.es_principal IS NOT TRUE`;
const OV_SIN_PAGAR = `s.organizacion_id = $1 AND s.origen = 'web' AND s.interna IS NOT TRUE AND s.codigo NOT LIKE 'PRUEBA-%'
   AND s.estado IN ('iniciada','pago_pendiente','pago_rechazado') AND s.pagado_at IS NULL AND s.vencida_at IS NULL AND s.created_at >= $2::timestamptz - interval '2 days'`;
const BIENVENIDA = [
  [1, '¡Bienvenido a Simple Pyme!', ['Gracias por confiar en nosotros. Desde ahora puedes responder este correo cuando tengas una duda contable o tributaria.']],
  [7, '¿Cómo va tu primera semana?', ['Queremos saber si tienes todo lo que necesitas para partir.', 'Si te falta algún acceso o documento, responde este correo.']],
  [30, 'Tu primer mes con nosotros', ['Ya cumpliste un mes con Simple Pyme. ¿Hay algo que podamos hacer mejor?', 'Responde este correo, lo leemos nosotros.']],
];

// Cada regla: (contexto) => hace lo suyo. `r` es su fila: activa_desde y config.
const HACER = {
  // Correo + WhatsApp cada 2 días a quien no pagó (17-12-2026). Lleva su propia
  // cuenta en ov_evento (no en correo_regla_hecho): son hasta 3 por solicitud.
  async ov_seguimiento({ org, enviar }) {
    const { pasadaSeguimiento } = await import('../ov/seguimiento.js');
    const r = await pasadaSeguimiento({ org, enviar });
    if (r.enviadas) console.log(`📣 [OV] Seguimiento: ${r.enviadas} enviado(s) · ${r.correos} correo(s) · ${r.whatsapps} WhatsApp.`);
  },
  async ov_invitar({ org, r, enviar }) {
    const { invitarATerminar } = await import('../ov/admin.js');
    const { rows } = await pool.query(`SELECT s.id FROM ov_solicitud s WHERE ${OV_SIN_PAGAR} AND s.created_at < now() - interval '24 hours'`, [org, r.activa_desde]);
    for (const s of rows) await unaVez(org, 'ov_invitar', s.id, async () => {
      // 409 = ya pagó o ya lo invitaron a mano: no hay nada que reintentar.
      try { await invitarATerminar(org, s.id, { nombre: 'Automático' }, enviar); } catch (e) { if (e.status !== 409) throw e; }
    });
  },
  async ov_llamar({ org, r }) {
    const { rows } = await pool.query(`SELECT s.id, s.codigo, s.correo FROM ov_solicitud s WHERE ${OV_SIN_PAGAR} AND s.created_at < now() - interval '3 days'`, [org, r.activa_desde]);
    for (const s of rows) await unaVez(org, 'ov_llamar', s.id, () => tareaParaResponsable(pool, { org, titulo: `Contactar a ${s.correo}: no terminó de pagar`, descripcion: `Solicitud de oficina virtual ${s.codigo}. Lleva 3 días sin pagar.` }));
  },
  async bienvenida({ org, r, enviar }) {
    const { rows } = await pool.query(`SELECT e.*, floor(extract(epoch FROM now() - e.created_at) / 86400)::int AS dias FROM empresa e WHERE e.organizacion_id = $1 AND ${VIVA} AND e.created_at >= $2`, [org, r.activa_desde]);
    for (const e of rows) {
      // Solo el paso que toca hoy: si estuvo apagado, no se le mandan tres juntos.
      const paso = BIENVENIDA.filter(([d]) => e.dias >= d && e.dias <= d + 4).pop();
      if (paso) await escribir({ org, clave: 'bienvenida', objeto: `${e.id}:${paso[0]}`, empresa: e, asunto: paso[1], parrafos: paso[2], enviar });
    }
  },
  async ov_contabilidad({ org, r, max, enviar }) {
    const { rows } = await pool.query(`SELECT e.* FROM empresa e JOIN ov_solicitud s ON s.empresa_id = e.id WHERE e.organizacion_id = $1 AND ${VIVA} AND s.alta_at >= $2 AND s.alta_at < now() - interval '15 days' AND NOT ${CONTA}`, [org, r.activa_desde]);
    for (const e of rows) await escribir({ org, clave: 'ov_contabilidad', objeto: e.id, empresa: e, oferta: true, max, enviar, asunto: `¿Quién lleva la contabilidad de ${e.razon_social}?`, parrafos: ['Ya tienes tu oficina virtual con nosotros. También podemos encargarnos de tu contabilidad y tus declaraciones mensuales.'] });
  },
  async empresa_contabilidad({ org, r, max, enviar }) {
    const { rows } = await pool.query(`SELECT e.* FROM empresa e JOIN empresa_servicio es ON es.empresa_id = e.id JOIN servicio s ON s.id = es.servicio_id WHERE e.organizacion_id = $1 AND ${VIVA} AND s.nombre = 'Creación de Empresa' AND es.fecha_inicio >= $2::date AND es.fecha_inicio <= current_date - 7 AND NOT ${CONTA}`, [org, r.activa_desde]);
    for (const e of rows) await escribir({ org, clave: 'empresa_contabilidad', objeto: e.id, empresa: e, oferta: true, max, enviar, asunto: 'El siguiente paso para tu empresa', parrafos: ['Tu empresa ya está creada. Desde el primer mes hay declaraciones que presentar, y podemos encargarnos de ellas.'] });
  },
  async aniversario({ org, hoy, enviar }) {
    // Quien parte en el primer mes del sistema no tiene fecha real: se omite.
    const { rows } = await pool.query(
      `SELECT e.*, extract(year FROM age($2::date, p.d))::int AS anios FROM empresa e
         JOIN (SELECT empresa_id, min(fecha_emision)::date AS d, min(periodo) AS m FROM cobro_mensual WHERE organizacion_id = $1 AND folio IS NOT NULL GROUP BY 1) p ON p.empresa_id = e.id
        WHERE e.organizacion_id = $1 AND ${VIVA} AND to_char(p.d, 'MM-DD') = to_char($2::date, 'MM-DD') AND p.d < $2::date - 300
          AND p.m > (SELECT min(periodo) FROM cobro_mensual WHERE organizacion_id = $1)`, [org, hoy]);
    for (const e of rows) await escribir({ org, clave: 'aniversario', objeto: `${e.id}:${hoy.slice(0, 4)}`, empresa: e, enviar, asunto: `${e.anios === 1 ? 'Un año' : `${e.anios} años`} trabajando juntos`, parrafos: [`Hoy se ${e.anios === 1 ? 'cumple un año' : `cumplen ${e.anios} años`} desde que ${e.razon_social} trabaja con nosotros. ¡Gracias por la confianza!`] });
  },
  async clic_tarea({ org, r }) {
    const { rows } = await pool.query(
      `SELECT x.* FROM correo_envio x WHERE x.organizacion_id = $1 AND x.comercial AND x.clic_at >= $2 AND x.clic_at < now() - interval '2 days'
          AND NOT EXISTS (SELECT 1 FROM correo_interes i WHERE i.envio_id = x.id)`, [org, r.activa_desde]);
    for (const x of rows) await unaVez(org, 'clic_tarea', x.id, () => tareaParaResponsable(pool, { org, empresaId: x.empresa_id, titulo: `Hizo clic y no respondió: ${x.razon_social || x.destinatario}`, descripcion: `Correo «${x.asunto_final}». Puede valer la pena llamarlo.` }));
  },
  async flow_aprobar({ org }) {
    const { bandeja, aprobarEnBloque } = await import('../flow/pagosFlow.js');
    const { items } = await bandeja(org);
    const ids = items.filter((i) => i.origen === 'flow' && i.propuesta.confianza === 'exacta' && !i.propuesta.excedente).map((i) => i.id);
    if (!ids.length) return;
    const res = await aprobarEnBloque({ organizacionId: org, usuario: { id: null, nombre: 'Automático' }, ids });
    if (res.aprobados) await avisarJefe(org, `${res.aprobados} pago(s) de Flow aprobados`, `Calzaban justo con su factura: $${Math.round(res.monto).toLocaleString('es-CL')}.`);
  },
  async correo_nuevo({ org, r, resolverMx = dns.resolveMx }) {
    const { rows } = await pool.query(`SELECT e.id, e.razon_social, e.email_corporativo FROM empresa e WHERE e.organizacion_id = $1 AND ${VIVA} AND e.created_at >= $2 AND e.email_corporativo LIKE '%@%'`, [org, r.activa_desde]);
    for (const e of rows) for (const correo of e.email_corporativo.split(/[;,\s]+/).filter((x) => x.includes('@'))) await unaVez(org, 'correo_nuevo', `${e.id}:${correo}`.slice(0, 120), async () => {
      const mejor = sugerirCorreo(correo);
      let sinMx = false;
      if (!mejor) try { sinMx = !(await resolverMx(correo.split('@')[1])).length; } catch (x) { if (!['ENOTFOUND', 'ENODATA'].includes(x.code)) throw x; sinMx = true; }
      if (mejor || sinMx) await avisarJefe(org, `Revisa el correo de ${e.razon_social}`, mejor ? `Dice ${correo}. ¿Será ${mejor}?` : `${correo}: ese dominio no recibe correos.`);
    });
  },
  async resend_vigila({ org, hoy }) {
    const { rows: [x] } = await pool.query(
      `SELECT count(*) FILTER (WHERE estado = 'fallido' AND created_at > now() - interval '3 hours')::int AS fallidos,
              count(*) FILTER (WHERE proveedor_id IS NOT NULL AND estado = 'enviado' AND created_at < now() - interval '1 hour')::int AS salidos,
              count(*) FILTER (WHERE proveedor_id IS NOT NULL AND estado_entrega IS NOT NULL AND created_at < now() - interval '1 hour')::int AS informados
         FROM correo_envio WHERE organizacion_id = $1 AND created_at > now() - interval '24 hours'`, [org]);
    if (x.fallidos >= 3) await unaVez(org, 'resend_vigila', `fallos:${hoy}`, () => avisarJefe(org, `Fallaron ${x.fallidos} correos`, 'En las últimas 3 horas. Revisa Enviados → Fallidos.'));
    if (x.salidos >= 10 && !x.informados) await unaVez(org, 'resend_vigila', `mudo:${hoy}`, () => avisarJefe(org, 'Resend no está informando entregas', `Salieron ${x.salidos} correos y ninguno informó si llegó. Revisa el webhook.`));
  },
  async prueba_diaria({ org, hoy, hora, enviar }) {
    const { perfilDe, armarRemitente } = await import('../../controllers/correos.controllers.js');
    const { rows: [p] } = await pool.query(`SELECT id, estado_entrega FROM correo_envio WHERE organizacion_id = $1 AND asunto_final = $2 ORDER BY created_at DESC LIMIT 1`, [org, `Prueba diaria ${hoy}`]);
    if (!p && hora === 9) await unaVez(org, 'prueba_diaria', hoy, async () => {
      const perfil = await perfilDe((await responsableDeEmpresa(null, org))?.id);
      const from = armarRemitente(perfil);
      await enviar({ to: perfil?.correo_respuesta || from.match(/<([^>]+)>/)?.[1] || from, from, subject: `Prueba diaria ${hoy}`, html: '<p>El correo de Octopus está funcionando.</p>', registro: { tipo: 'interno', organizacionId: org } });
    });
    if (p && hora >= 11 && p.estado_entrega !== 'entregado') await unaVez(org, 'prueba_diaria', `${hoy}:aviso`, () => avisarJefe(org, 'El correo de prueba no llegó', 'No hay confirmación de entrega del correo de las 9:00.'));
  },
};

/** El cliente invitado volvió a abrir su solicitud. Nunca lanza. */
export async function avisarVueltaOv(codigo) {
  try {
    const { rows: [s] } = await pool.query(
      `SELECT s.id, s.organizacion_id, s.correo FROM ov_solicitud s JOIN correo_regla r ON r.organizacion_id = s.organizacion_id AND r.clave = 'ov_volvio' AND r.activa
        WHERE s.codigo = $1 AND s.pagado_at IS NULL AND s.interna IS NOT TRUE
          AND EXISTS (SELECT 1 FROM ov_evento v WHERE v.solicitud_id = s.id AND v.detalle LIKE 'Invitación a terminar%')`, [codigo]);
    if (s) await unaVez(s.organizacion_id, 'ov_volvio', s.id, () => avisarJefe(s.organizacion_id, `${s.correo} volvió a ver su oficina virtual`, `Solicitud ${codigo}. Es buen momento para escribirle.`));
  } catch (e) { console.error('⚠️ [REGLA ov_volvio]', e.message); }
}

let corriendo = false;
export async function pasadaReglas({ ahora = new Date(), enviar = enviarCorreo, soloOrg = null } = {}) {
  if (corriendo) return { omitida: true };
  corriendo = true;
  const hechas = [];
  try {
    const f = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Santiago', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23', weekday: 'short' }).formatToParts(ahora).map((p) => [p.type, p.value]));
    const hoy = `${f.year}-${f.month}-${f.day}`; const hora = Number(f.hour);
    const laboral = !['Sat', 'Sun'].includes(f.weekday) && hora >= 9 && hora < 18;
    const { rows } = await pool.query('SELECT * FROM correo_regla WHERE activa AND ($1::uuid IS NULL OR organizacion_id = $1) ORDER BY organizacion_id, clave', [soloOrg]);
    for (const r of rows) {
      const def = reglaDe(r.clave);
      if (!HACER[r.clave] || (def?.cliente && !laboral)) continue;
      const tope = rows.find((x) => x.clave === 'tope_mensual' && x.organizacion_id === r.organizacion_id);
      try {
        await HACER[r.clave]({ org: r.organizacion_id, r, hoy, hora, enviar, max: tope ? numeroDe('tope_mensual', tope.config) : null });
        hechas.push(r.clave);
      } catch (e) { console.error(`⚠️ [REGLA ${r.clave}] ${e.message}`); }
    }
    return { hechas };
  } catch (e) { console.error('⚠️ [REGLAS]', e.message); return { error: e.message }; } finally { corriendo = false; }
}

let tarea = null;
export function iniciarReglasCorreo() {
  if (tarea) return;
  tarea = cron.schedule('*/30 * * * *', () => { pasadaReglas(); }, { timezone: 'America/Santiago' });
  console.log('📬 Automatizaciones de correo: se revisan cada 30 minutos (solo las que estén prendidas).');
}
