// ============================================================================
// ARNÉS DE PRUEBAS · VSV PRO
// ----------------------------------------------------------------------------
// Sin dependencias: node:test y assert bastan, y así la suite corre en
// cualquier máquina y en CI sin instalar nada. Una suite que necesita `npm i`
// para arrancar es una suite que deja de correrse.
//
// Lo que aporta este archivo sobre node:test a secas:
//
//   · sesión real de la base — probar contra la autenticación de verdad, no
//     contra un doble, es lo que hace que las pruebas de permisos valgan
//   · un cliente HTTP que habla como el frontend (x-session-id, x-company-id)
//   · limpieza de lo que cada prueba crea, para poder correrla mil veces
// ============================================================================
import { pool } from '../src/database/db.js';

export const API = process.env.QA_API || 'http://127.0.0.1:4000/api';

// ── Sesiones ────────────────────────────────────────────────────────────────
const cache = new Map();

/**
 * Devuelve una sesión válida del rol pedido. Se toma una EXISTENTE en vez de
 * crearla: así la prueba se ejerce contra usuarios reales con sus permisos
 * reales, que es donde aparecen los problemas de aislamiento.
 *
 * ENTRE VARIOS CANDIDATOS, GANA LA CUENTA GENÉRICA.
 *
 * Los tres usuarios de la oficina son «Administrador», así que pedir el rol a
 * secas devolvía a quien tuviera la sesión más nueva —una persona real—. Todo
 * lo que el arnés escribiera quedaba firmado con su nombre.
 *
 * El 10-09-2026 eso puso 10 comentarios en el tablero a nombre de Víctor y de
 * Matías que ninguno de los dos escribió. Hubo que reponerlos uno por uno.
 *
 * No es cosmético: los comentarios son el registro de quién dijo qué, y una
 * firma equivocada corrompe justamente eso. Ordenar primero por la cuenta
 * genérica hace que lo que escribe una herramienta se vea como lo que es.
 */
export async function sesionDe(rol = 'Administrador') {
  if (cache.has(rol)) return cache.get(rol);

  // ── SI LA CUENTA GENÉRICA NO TIENE SESIÓN, SE LE CREA UNA · 17-09-2026 ──
  //
  // Preferir la cuenta genérica no alcanzaba: solo gana si TIENE una sesión
  // viva. Cuando la de master había expirado, la consulta de abajo caía en la
  // siguiente —una persona real— y todo lo que la suite escribía quedaba
  // firmado con su nombre.
  //
  // Pasó otra vez el 17 y el 18-09: la bitácora quedó con «Forma de pago
  // predeterminada: debito» y pagos parciales A NOMBRE DE VÍCTOR, que no hizo
  // nada de eso. La bitácora es justamente el registro de quién hizo qué con la
  // plata; una firma prestada la corrompe.
  //
  // Ahora, para Administrador, la suite usa SIEMPRE la cuenta master: su
  // sesión si tiene una, y si no, una propia de una hora que se borra al
  // terminar. Los demás roles no tienen cuenta genérica y siguen tomando una
  // sesión existente — eso queda anotado como pendiente aparte.
  if (rol === 'Administrador') {
    const { rows: [master] } = await pool.query(
      `SELECT id AS usuario_id, nombre, rol::text AS rol, organizacion_id
         FROM usuario WHERE activo AND rol::text = 'Administrador' AND nombre ILIKE '%master%'
        LIMIT 1`);
    if (master) {
      const { rows: [viva] } = await pool.query(
        `SELECT session_id FROM sessions WHERE usuario_id = $1 AND expires_at > NOW()
          ORDER BY expires_at DESC LIMIT 1`, [master.usuario_id]);
      let sessionId = viva?.session_id;
      if (!sessionId) {
        const { randomUUID } = await import('node:crypto');
        sessionId = randomUUID();
        await pool.query(
          `INSERT INTO sessions (session_id, usuario_id, expires_at)
           VALUES ($1, $2, NOW() + INTERVAL '1 hour')`, [sessionId, master.usuario_id]);
        alTerminar(() => pool.query('DELETE FROM sessions WHERE session_id = $1', [sessionId]));
      }
      const s = { session_id: sessionId, ...master };
      cache.set(rol, s);
      return s;
    }
  }
  const { rows } = await pool.query(
    `SELECT s.session_id, u.id AS usuario_id, u.nombre, u.rol::text AS rol,
            u.organizacion_id
       FROM sessions s JOIN usuario u ON u.id = s.usuario_id
      WHERE s.expires_at > NOW() AND u.activo = true AND u.rol::text = $1
      ORDER BY (u.nombre ILIKE '%master%') DESC, s.expires_at DESC
      LIMIT 1`, [rol]);
  if (!rows.length) return null;
  cache.set(rol, rows[0]);
  return rows[0];
}

/** Qué roles hay con sesión viva. Las pruebas de permisos se saltan solas si
 *  falta el rol que necesitan, en vez de fallar por algo ajeno al código. */
export async function rolesDisponibles() {
  const { rows } = await pool.query(
    `SELECT DISTINCT u.rol::text AS rol FROM sessions s JOIN usuario u ON u.id = s.usuario_id
      WHERE s.expires_at > NOW() AND u.activo = true`);
  return rows.map(r => r.rol);
}

// ── Cliente HTTP ────────────────────────────────────────────────────────────
export async function pedir(ruta, { metodo = 'GET', cuerpo, sesion, empresaId,
                                    sinSesion = false } = {}) {
  const cabeceras = { 'Content-Type': 'application/json' };
  if (!sinSesion) {
    const s = sesion || await sesionDe();
    if (s) cabeceras['x-session-id'] = s.session_id;
  }
  if (empresaId) cabeceras['x-company-id'] = empresaId;

  const inicio = performance.now();
  const res = await fetch(`${API}${ruta}`, {
    method: metodo, headers: cabeceras,
    ...(cuerpo ? { body: JSON.stringify(cuerpo) } : {}),
  });
  const ms = Math.round(performance.now() - inicio);

  const texto = await res.text();
  let datos = null;
  try { datos = texto ? JSON.parse(texto) : null; } catch { datos = { _crudo: texto.slice(0, 300) }; }

  return { estado: res.status, ok: res.ok, datos, ms, cabeceras: res.headers };
}

// ── Limpieza ────────────────────────────────────────────────────────────────
// Lo que una prueba crea, la prueba lo borra. Sin esto la suite ensucia la base
// de producción y la segunda corrida falla por datos de la primera.
const basura = [];
export function alTerminar(fn) { basura.push(fn); }
export async function limpiar() {
  for (const fn of basura.reverse()) {
    try { await fn(); } catch (e) { console.error('  ⚠ limpieza:', e.message); }
  }
  basura.length = 0;
}

export { pool };
export async function cerrar() { await limpiar(); await pool.end(); }
