// ============================================================================
// ENLACES FIRMADOS · 23-12-2026
// ----------------------------------------------------------------------------
// Un enlace público que solo sirve para UNA cosa de UN cliente: «<id>.<firma>»,
// con un HMAC del id hecho con un secreto del servidor. Sin el secreto nadie
// arma el de otro probando ids, y no hace falta una columna en la base.
//
// Es el mismo esquema de services/renta/enlacePago.js y utils/salaPublica.js,
// con el uso («mi-tarjeta», …) dentro de la firma: el token de una página no
// abre otra.
// ============================================================================
import crypto from 'node:crypto';
import { FRONTEND_URL } from '../../config.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LARGO = 22;
const secreto = () => process.env.ENLACES_SECRETO || process.env.ENCRYPTION_KEY || '';
const firma = (uso, id) => crypto.createHmac('sha256', secreto()).update(`${uso}:${String(id).toLowerCase()}`).digest('base64url').slice(0, LARGO);

/** El token, o null si el servidor no tiene secreto (nunca uno adivinable). */
export function tokenFirmado(uso, id) {
  if (!uso || !secreto() || !UUID.test(String(id || ''))) return null;
  return `${String(id).toLowerCase()}.${firma(uso, id)}`;
}

/** El id si el token es de ese uso y no está alterado; si no, null. */
export function idDeToken(uso, token) {
  const [id, f, ...resto] = String(token || '').split('.');
  if (!uso || resto.length || !secreto() || !UUID.test(id || '') || !f || f.length !== LARGO) return null;
  const esperada = Buffer.from(firma(uso, id));
  const recibida = Buffer.from(f);
  return esperada.length === recibida.length && crypto.timingSafeEqual(esperada, recibida) ? id.toLowerCase() : null;
}

/** La dirección de una página pública de la app, sin barra final repetida. */
export const urlPublica = (ruta) =>
  `${String(process.env.FRONTEND_URL || FRONTEND_URL).replace(/\/+$/, '')}/${String(ruta).replace(/^\/+/, '')}`;
