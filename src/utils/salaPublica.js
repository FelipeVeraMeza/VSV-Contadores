// ============================================================================
// EL ENLACE DE LA SALA PARA EL CLIENTE · 16-12-2026
// ----------------------------------------------------------------------------
// Al cliente le llegaba el enlace pelado del servidor de video
// (jitsi.riot.im/vsv-…): sin marca, sin la hora, sin cómo cambiarla. Ahora le
// llega simple-pyme.cl/octopus/reunion/<token>: la página de Simple Pyme con
// la fecha, la cuenta regresiva, «Agregar al calendario», «Cambiar hora» y el
// video adentro cuando llega la hora (components/publico/SalaReunion.jsx).
//
// EL TOKEN: «<id de la reunión>.<firma>». La firma es un HMAC del id con un
// secreto del servidor: sin el secreto nadie arma el enlace de otra reunión
// probando ids. No requiere columna nueva en la base. Se invalida solo si se
// cambia el secreto (todos los enlaces viejos dejan de servir).
// ============================================================================
import crypto from 'node:crypto';
import { FRONTEND_URL } from '../../config.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const secreto = () => process.env.REUNION_ENLACE_SECRETO || process.env.ENCRYPTION_KEY || '';
const firma = (id) => crypto.createHmac('sha256', secreto()).update(`sala:${String(id).toLowerCase()}`).digest('base64url').slice(0, 22);

/** El token de una reunión, o null si el servidor no tiene secreto (nunca uno adivinable). */
export function tokenSala(reunionId) {
  if (!secreto() || !UUID.test(String(reunionId || ''))) return null;
  return `${String(reunionId).toLowerCase()}.${firma(reunionId)}`;
}

/** El id de la reunión si el token es válido; si no, null. */
export function reunionDeToken(token) {
  const [id, f] = String(token || '').split('.');
  if (!secreto() || !UUID.test(id || '') || !f || f.length !== 22) return null;
  const esperada = Buffer.from(firma(id));
  const recibida = Buffer.from(f);
  return esperada.length === recibida.length && crypto.timingSafeEqual(esperada, recibida) ? id.toLowerCase() : null;
}

/** https://simple-pyme.cl/octopus/reunion/<token>, o null. */
export function enlaceSala(reunionId) {
  const t = tokenSala(reunionId);
  const base = String(process.env.FRONTEND_URL || FRONTEND_URL).replace(/\/+$/, '');
  return t ? `${base}/reunion/${t}` : null;
}
