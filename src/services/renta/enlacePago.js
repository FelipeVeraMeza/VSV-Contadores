// ============================================================================
// EL LINK DE PAGO DE LA RENTA QUE NO SE MUERE · 21-12-2026
// ----------------------------------------------------------------------------
// Flow anula links antes del vencimiento que le pedimos: Constructora AJV y
// otro cliente abrieron el del correo del 10-12 y Flow les dijo «Esta
// transacción ya no está disponible para pago» (pasó igual con las facturas el
// 23-11, ver pagosFlow.js · decidirReuso).
//
// Por eso el correo ya no lleva el link de Flow, sino uno nuestro:
// simple-pyme.cl/octopus/pagar/<token>. Esa página le pregunta al servidor
// (POST /api/flow/renta/:token) y el servidor le pregunta a Flow: si el link
// sigue vivo manda ahí; si murió crea otro en el momento; si ya pagó, lo dice.
// Es POST desde la página para que los revisores de enlaces de los correos
// (Outlook, Gmail) que abren el link solos no creen cobros en Flow.
//
// EL TOKEN: «<id del contrato de renta>.<firma>», HMAC con el secreto del
// servidor (el mismo esquema de la sala de reunión, utils/salaPublica.js). Sin
// columna nueva en la base. Sin secreto no hay token: se manda el de Flow.
// ============================================================================
import crypto from 'node:crypto';
import { FRONTEND_URL } from '../../../config.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const secreto = () => process.env.RENTA_PAGO_SECRETO || process.env.ENCRYPTION_KEY || '';
const firma = (id) => crypto.createHmac('sha256', secreto()).update(`renta-pago:${String(id).toLowerCase()}`).digest('base64url').slice(0, 22);

/** El token del contrato de renta, o null si el servidor no tiene secreto. */
export function tokenPagoRenta(contratoId) {
  if (!secreto() || !UUID.test(String(contratoId || ''))) return null;
  return `${String(contratoId).toLowerCase()}.${firma(contratoId)}`;
}

/** El id del contrato si el token es válido; si no, null. */
export function contratoDeToken(token) {
  const [id, f] = String(token || '').split('.');
  if (!secreto() || !UUID.test(id || '') || !f || f.length !== 22) return null;
  const esperada = Buffer.from(firma(id));
  const recibida = Buffer.from(f);
  return esperada.length === recibida.length && crypto.timingSafeEqual(esperada, recibida) ? id.toLowerCase() : null;
}

/** https://simple-pyme.cl/octopus/pagar/<token>, o null (sin secreto: quien llama usa el de Flow). */
export function enlacePagoRenta(contratoId) {
  const t = tokenPagoRenta(contratoId);
  const base = String(process.env.FRONTEND_URL || FRONTEND_URL).replace(/\/+$/, '');
  return t ? `${base}/pagar/${t}` : null;
}
