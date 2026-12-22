// ============================================================================
// EL INICIO DE CADA PERSONA, EN LA BASE · 22-12-2026
// Atajos, lo dejado para mañana, últimos clientes y cuánto abre cada sección.
// Si falta la migración 2026-12-22_inicio_por_persona.sql no se cae nada: se
// responde «no disponible» y la pantalla sigue con lo guardado en el navegador.
// ============================================================================
import { pool } from '../database/db.js';
import { hoyChile } from '../lib/hoyChile.js';
import { CLAVE_USO, limpiarPreferencias, nombreDeUso } from '../lib/inicioPersona.js';

const SIN_TABLA = '42P01';
const sinTabla = (porDefecto) => (e) => { if (e.code === SIN_TABLA) return porDefecto; throw e; };

export async function leerInicio(usuarioId) {
  const nada = { rows: null };
  const [p, u] = await Promise.all([
    pool.query('SELECT datos FROM inicio_preferencia WHERE usuario_id = $1', [usuarioId]).catch(sinTabla(nada)),
    pool.query('SELECT clave, sum(veces)::int AS veces FROM inicio_uso WHERE usuario_id = $1 AND dia > $2::date - 30 GROUP BY 1 ORDER BY 2 DESC LIMIT 60', [usuarioId, hoyChile()]).catch(sinTabla(nada)),
  ]);
  return { disponible: p.rows !== null, preferencias: p.rows?.[0] ? limpiarPreferencias(p.rows[0].datos) : null, uso: u.rows || [] };
}

/** Guarda solo lo que vino: un computador que cambia los atajos no pisa los últimos clientes del otro. */
export async function guardarInicio(usuarioId, entrada) {
  const datos = limpiarPreferencias(entrada);
  if (!Object.keys(datos).length) return false;
  return pool.query(
    `INSERT INTO inicio_preferencia (usuario_id, datos) VALUES ($1, $2::jsonb)
     ON CONFLICT (usuario_id) DO UPDATE SET datos = inicio_preferencia.datos || EXCLUDED.datos, updated_at = now()`, [usuarioId, JSON.stringify(datos)])
    .then(() => true).catch(sinTabla(false));
}

export async function anotarUso(usuarioId, clave) {
  if (!CLAVE_USO.test(String(clave))) return false;
  return pool.query(
    `INSERT INTO inicio_uso (usuario_id, clave, dia) VALUES ($1, $2, $3::date)
     ON CONFLICT (usuario_id, clave, dia) DO UPDATE SET veces = inicio_uso.veces + 1`, [usuarioId, clave, hoyChile()])
    .then(() => true).catch(sinTabla(false));
}

/** Qué usa el equipo en 30 días: totales y cuántas personas, nunca quién. */
export async function usoDelEquipo(org) {
  const { rows } = await pool.query(
    `SELECT i.clave, sum(i.veces)::int AS veces, count(DISTINCT i.usuario_id)::int AS personas
       FROM inicio_uso i JOIN usuario u ON u.id = i.usuario_id
      WHERE u.organizacion_id IS NOT DISTINCT FROM $1::uuid AND i.dia > $2::date - 30
      GROUP BY 1 ORDER BY 2 DESC LIMIT 60`, [org, hoyChile()]).catch(sinTabla({ rows: [] }));
  return rows.map((r) => ({ ...r, nombre: nombreDeUso(r.clave) }));
}
