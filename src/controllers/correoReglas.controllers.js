// Comunicaciones → Correo → Automático: interruptores, informe, aprobaciones,
// versiones de plantillas y archivos guardados. Todo de SU organización.
import { pool } from '../database/db.js';
import { registrar } from '../utils/bitacora.js';
import { notificar } from '../utils/notificaciones.js';
import { redactarCorreo } from '../services/correo/redactar.js';
import { leerReglas, guardarRegla } from '../services/correo/reglas.js';
import { REGLAS, reglaDe, numeroDe, sugerirCorreo, puntajeInteres } from '../lib/correoReglas.js';

const org = (req) => req.user?.organizacionId || null;
const con = (que, fn) => async (req, res) => {
  try { return res.json({ success: true, ...(await fn(req)) }); } catch (e) {
    if (e.estado) return res.status(e.estado).json({ success: false, message: e.message });
    console.error(`❌ [CORREO] ${que}:`, e.message);
    return res.status(500).json({ success: false, message: `No se pudo ${que}.` });
  }
};
const error = (estado, m) => Object.assign(new Error(m), { estado });

export const redactar = con('escribir el correo', (req) => redactarCorreo(req.body?.tema, { marcas: req.body?.marcas }));

export const verReglas = con('cargar las automatizaciones', async (req) => {
  const guardadas = await leerReglas(org(req));
  const { rows: personas } = await pool.query(`SELECT id, nombre FROM usuario WHERE organizacion_id = $1 AND activo AND rol::text = 'Administrador' ORDER BY nombre`, [org(req)]);
  return { personas, reglas: REGLAS.map((r) => ({ ...r, activa: Boolean(guardadas[r.clave]?.activa), valor: numeroDe(r.clave, guardadas[r.clave]?.config), elegidas: guardadas[r.clave]?.config?.personas || [] })) };
});
export const cambiarRegla = con('guardar', async (req) => {
  const r = reglaDe(req.params.clave);
  if (!r) throw error(404, 'Esa automatización no existe.');
  const config = {};
  if (r.numero) {
    const v = Number(req.body?.valor);
    if (!Number.isInteger(v) || v < r.numero.min || v > r.numero.max) throw error(400, `Tiene que ser un número entre ${r.numero.min} y ${r.numero.max}.`);
    config[r.numero.campo] = v;
  }
  if (r.personas) {
    config.personas = (Array.isArray(req.body?.elegidas) ? req.body.elegidas : []).map(String).slice(0, 50);
    // Que nadie se deje afuera solo: después no podría ni enviar ni deshacerlo con prisa.
    if (req.body?.activa && !config.personas.includes(req.user.usuarioId)) throw error(400, 'Inclúyete en la lista antes de activarlo.');
  }
  if (r.clave === 'doble_aprobacion' && req.body?.activa) {
    const { rows: [a] } = await pool.query(`SELECT count(*)::int AS n FROM usuario WHERE organizacion_id = $1 AND activo AND rol::text = 'Administrador'`, [org(req)]);
    if (a.n < 2) throw error(400, 'Se necesitan al menos dos administradores.');
  }
  await guardarRegla(org(req), r.clave, { activa: req.body?.activa === true, config }, req.user?.nombre);
  await registrar(req, { modulo: 'correos', accion: 'editar', entidad: 'automatizacion', entidadId: null, descripcion: `${req.body?.activa ? 'Activó' : 'Apagó'} «${r.nombre}»` });
  return {};
});

export const verAprobaciones = con('cargar lo pendiente', async (req) => ({
  aprobaciones: (await pool.query(
    `SELECT a.id, a.asunto, a.cuerpo, a.total, a.motivo, a.created_at, u.nombre AS pide, (a.pedida_por = $2) AS mia FROM correo_aprobacion a LEFT JOIN usuario u ON u.id = a.pedida_por
      WHERE a.organizacion_id = $1 AND a.estado = 'pendiente' AND a.created_at > now() - interval '7 days' ORDER BY a.created_at DESC`, [org(req), req.user?.usuarioId])).rows,
}));
export const decidirAprobacion = con('guardar la decisión', async (req) => {
  const si = req.body?.aprobar === true;
  const { rows: [a] } = await pool.query(
    `UPDATE correo_aprobacion SET estado = $3, revisada_por = $4, revisada_at = now()
      WHERE id = $1 AND organizacion_id = $2 AND estado = 'pendiente' AND pedida_por IS DISTINCT FROM $4 RETURNING *`,
    [req.params.id, org(req), si ? 'aprobada' : 'rechazada', req.user?.usuarioId]);
  if (!a) throw error(409, 'Ya se revisó, o lo pediste tú: tiene que aprobarlo otra persona.');
  await notificar({ para: a.pedida_por, actor: req.user, organizacionId: org(req), tipo: 'correo_aprobar', titulo: si ? 'Aprobaron tu correo: ya puedes enviarlo' : 'No aprobaron tu correo', descripcion: a.asunto });
  await registrar(req, { modulo: 'correos', accion: 'aprobar', entidad: 'correo', entidadId: a.id, descripcion: `${si ? 'Aprobó' : 'Rechazó'} «${a.asunto}» a ${a.total} personas` });
  return {};
});

const CLIENTE = `e.organizacion_id = $1 AND e.en_cartera IS NOT FALSE AND e.activo AND e.es_prueba IS NOT TRUE`;
export const informe = con('armar el informe', async (req) => {
  const o = [org(req)];
  const una = async (sql) => (await pool.query(sql, o)).rows;
  const [recuperado] = await una(
    `SELECT count(*)::int AS facturas, COALESCE(sum(ROUND(GREATEST(0, c.monto_facturado - COALESCE(c.monto_anulado, 0)) * CASE WHEN c.tipo_dte::text IN ('34','41') THEN 1 ELSE 1.19 END)), 0)::float AS monto
       FROM cobro_mensual c WHERE c.organizacion_id = $1 AND c.estado = 'PAGADA' AND c.fecha_pago > now() - interval '60 days' AND c.es_prueba IS NOT TRUE
        AND EXISTS (SELECT 1 FROM cobro_gestion g WHERE g.cobro_id = c.id AND g.tipo = 'correo' AND g.texto LIKE 'Recordatorio%'
                     AND c.fecha_pago::date BETWEEN (g.created_at AT TIME ZONE 'America/Santiago')::date AND (g.created_at AT TIME ZONE 'America/Santiago')::date + 7)`);
  const ventas = await una(
    `SELECT DISTINCT ON (e.id, p.nombre) e.razon_social AS cliente, p.nombre AS plan, x.asunto_final AS correo FROM empresa_plan ep JOIN empresa e ON e.id = ep.empresa_id JOIN plan p ON p.id = ep.plan_id
       JOIN correo_envio x ON x.empresa_id = e.id AND x.comercial AND NOT x.es_prueba AND ep.created_at BETWEEN x.created_at AND x.created_at + interval '30 days'
      WHERE e.organizacion_id = $1 ORDER BY e.id, p.nombre, x.created_at DESC LIMIT 50`);
  const interes = (await una(
    `SELECT e.razon_social AS cliente, count(i.envio_id)::int AS intereses, count(x.clic_at)::int AS clics, count(x.abierto_at)::int AS abiertos
       FROM empresa e JOIN correo_envio x ON x.empresa_id = e.id AND x.created_at > now() - interval '90 days' LEFT JOIN correo_interes i ON i.envio_id = x.id
      WHERE ${CLIENTE} GROUP BY e.id HAVING count(x.abierto_at) + count(x.clic_at) + count(i.envio_id) > 0`))
    .map((x) => ({ ...x, puntos: puntajeInteres(x) })).sort((a, b) => b.puntos - a.puntos).slice(0, 15);
  // Solo si Resend mide aperturas: sin eso todos parecerían dormidos.
  const dormidos = await una(
    `SELECT e.razon_social AS cliente, count(*)::int AS correos FROM empresa e JOIN correo_envio x ON x.empresa_id = e.id AND x.estado_entrega = 'entregado' AND x.created_at > now() - interval '60 days'
      WHERE ${CLIENTE} AND x.created_at > (SELECT min(abierto_at) FROM correo_envio WHERE organizacion_id = $1)
      GROUP BY e.id HAVING count(*) >= 5 AND count(x.abierto_at) = 0 ORDER BY 2 DESC LIMIT 30`);
  const dudosos = (await una(`SELECT e.razon_social AS cliente, e.email_corporativo AS correo FROM empresa e WHERE ${CLIENTE} AND e.email_corporativo LIKE '%@%'`))
    .flatMap((x) => x.correo.split(/[;,\s]+/).map((c) => ({ cliente: x.cliente, correo: c, detalle: sugerirCorreo(c) && `¿Será ${sugerirCorreo(c)}?` }))).filter((x) => x.detalle);
  dudosos.push(...await una(`SELECT COALESCE(e.razon_social, i.correo) AS cliente, i.correo, 'Rebotó' AS detalle FROM correo_invalido i LEFT JOIN empresa e ON e.id = i.empresa_id
     WHERE i.organizacion_id = $1 AND i.resuelto_at IS NULL AND (e.id IS NULL OR position(lower(i.correo) IN lower(e.email_corporativo)) > 0)`));
  const proximos = await una(`SELECT asunto, programada_para AS cuando, enviados AS total FROM correo_campana WHERE organizacion_id = $1 AND estado = 'programada' AND programada_para > now() ORDER BY 2 LIMIT 30`);
  const [cob] = await una('SELECT dias FROM cobranza_config WHERE organizacion_id = $1 AND activo');
  return { recuperado, ventas, interes, dormidos, dudosos, proximos, diasCobranza: cob?.dias || [] };
});

export const versiones = con('cargar las versiones', async (req) => ({
  versiones: (await pool.query(
    `SELECT v.id, p.nombre, v.asunto, v.guardada_por, v.created_at FROM correo_plantilla_version v JOIN correo_plantilla p ON p.id = v.plantilla_id
      WHERE p.organizacion_id = $1 AND (p.usuario_id IS NULL OR p.usuario_id = $2) ORDER BY v.created_at DESC LIMIT 50`, [org(req), req.user?.usuarioId])).rows,
}));
export const restaurarVersion = con('restaurar', async (req) => {
  // La que se reemplaza queda también como versión: restaurar se puede deshacer.
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const { rows: [v] } = await c.query(
      `SELECT v.*, p.asunto AS a0, p.cuerpo AS c0 FROM correo_plantilla_version v JOIN correo_plantilla p ON p.id = v.plantilla_id
        WHERE v.id = $1 AND p.organizacion_id = $2 AND (p.usuario_id IS NULL OR p.usuario_id = $3) FOR UPDATE OF p`, [req.params.id, org(req), req.user?.usuarioId]);
    if (!v) throw error(404, 'Esa versión no existe.');
    await c.query('INSERT INTO correo_plantilla_version (plantilla_id, asunto, cuerpo, guardada_por) VALUES ($1,$2,$3,$4)', [v.plantilla_id, v.a0, v.c0, req.user?.nombre || null]);
    await c.query('UPDATE correo_plantilla SET asunto = $2, cuerpo = $3 WHERE id = $1', [v.plantilla_id, v.asunto, v.cuerpo]);
    await c.query('COMMIT');
    return {};
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
});

const MAX_ARCHIVO = 7 * 1024 * 1024;
export const archivos = con('cargar los archivos', async (req) => ({ archivos: (await pool.query('SELECT id, nombre, tamano FROM correo_archivo WHERE organizacion_id = $1 ORDER BY nombre LIMIT 100', [org(req)])).rows }));
export const archivo = con('abrir el archivo', async (req) => {
  const { rows: [a] } = await pool.query('SELECT nombre, tamano, contenido AS "dataBase64" FROM correo_archivo WHERE id = $1 AND organizacion_id = $2', [req.params.id, org(req)]);
  if (!a) throw error(404, 'Ese archivo no existe.');
  return { archivo: a };
});
export const guardarArchivo = con('guardar el archivo', async (req) => {
  const { nombre, dataBase64 } = req.body || {};
  const tamano = Math.floor((String(dataBase64 || '').length * 3) / 4);
  if (!nombre || !/^data:[\w.+/-]+;base64,/.test(String(dataBase64)) || tamano > MAX_ARCHIVO) throw error(400, 'El archivo no es válido o pesa más de 7 MB.');
  await pool.query('INSERT INTO correo_archivo (organizacion_id, nombre, tamano, contenido, subido_por) VALUES ($1,$2,$3,$4,$5)', [org(req), String(nombre).slice(0, 200), tamano, dataBase64, req.user?.nombre || null]);
  return {};
});
export const borrarArchivo = con('borrar el archivo', async (req) => { await pool.query('DELETE FROM correo_archivo WHERE id = $1 AND organizacion_id = $2', [req.params.id, org(req)]); return {}; });
