// «ME INTERESA» y «QUÉ QUIERO RECIBIR» · 05-12-2026
// El cliente llega desde el correo, sin cuenta: la seguridad es la firma.
import crypto from 'node:crypto';
import { pool } from '../../database/db.js';
import { notificar } from '../../utils/notificaciones.js';
import { responsableDeEmpresa } from '../../utils/responsablePorDefecto.js';

const API = () => (process.env.PUBLIC_API_URL || 'https://vsv-contadores-production-b077.up.railway.app/api').replace(/\/+$/, '');
const firma = (id) => crypto.createHmac('sha256', process.env.CORREO_RESPUESTAS_SECRETO || process.env.ENCRYPTION_KEY || '').update(`interes:${id}`).digest('hex').slice(0, 24);
export const enlaceInteres = (envioId) => `${API()}/baja/interes?e=${envioId}&f=${firma(envioId)}`;
export const firmaValida = (id, f) => {
  const a = Buffer.from(firma(id)); const b = Buffer.from(String(f || ''));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};
export const botonInteres = (envioId) => `<p style="margin:22px 0"><a href="${enlaceInteres(envioId)}" style="display:inline-block;background:#1fa34a;color:#fff;text-decoration:none;padding:11px 20px;border-radius:6px;font-weight:600">Me interesa</a></p>`;

/** Una tarea para quien atiende a ese cliente, con su aviso en la campana. */
export async function tareaParaResponsable(c, { org, empresaId = null, titulo, descripcion, dias = 1, responsable }) {
  const r = responsable !== undefined ? responsable : await responsableDeEmpresa(empresaId, org);
  const { rows: [t] } = await c.query(
    `INSERT INTO tarea (organizacion_id, empresa_id, titulo, descripcion, tipo, prioridad, estado, responsable_id, vence_at, origen, visibilidad)
     VALUES ($1,$2,$3,$4,'ticket','alta','pendiente',$5, now() + make_interval(days => $6),'manual','proyecto') RETURNING id`,
    [org, empresaId, String(titulo).slice(0, 200), descripcion, r?.id || null, dias]);
  return { id: t.id, para: r?.id || null };
}

export async function envioDe(id) {
  const { rows: [e] } = await pool.query('SELECT * FROM correo_envio WHERE id = $1', [id]);
  return e || null;
}

/** Deja la tarea UNA vez por correo, aunque aprieten varias veces. */
export async function registrarInteres(envio, horario = null) {
  // Antes de la transacción: adentro pediría una segunda conexión con esta tomada.
  const responsable = await responsableDeEmpresa(envio.empresa_id, envio.organizacion_id);
  const c = await pool.connect();
  let aviso = null;
  try {
    await c.query('BEGIN');
    const { rowCount } = await c.query(
      `INSERT INTO correo_interes (envio_id, organizacion_id, empresa_id, horario) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`,
      [envio.id, envio.organizacion_id, envio.empresa_id, horario]);
    if (rowCount) {
      const quien = envio.razon_social || envio.destinatario;
      const t = await tareaParaResponsable(c, {
        responsable, org: envio.organizacion_id, empresaId: envio.empresa_id, titulo: `Le interesa: ${quien}`,
        descripcion: `Apretó «Me interesa» en «${envio.asunto_final || 'un correo'}».\nCorreo: ${envio.destinatario}${horario ? `\nLe acomoda: ${horario}` : ''}`,
      });
      await c.query('UPDATE correo_interes SET tarea_id = $2 WHERE envio_id = $1', [envio.id, t.id]);
      aviso = { para: t.para, titulo: `${quien} está interesado`, entidadId: t.id };
    }
    await c.query('COMMIT');
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
  if (aviso?.para) await notificar({ para: aviso.para, tipo: 'correo_interes', titulo: aviso.titulo, descripcion: horario ? `Le acomoda: ${horario}` : envio.asunto_final, entidad: 'tarea', entidadId: aviso.entidadId, organizacionId: envio.organizacion_id, prioridad: 'alta' });
  return Boolean(aviso);
}
