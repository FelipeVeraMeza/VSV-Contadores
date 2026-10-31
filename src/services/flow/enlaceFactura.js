// EL ENLACE DE PAGO DE UNA FACTURA · 31-10-2026
//
// Pedido de Felipe: «que el correo de la factura salga tal cual, pero que el
// link sea un monto a pagar», y que el pago se pueda conciliar sin adivinar.
//
// El correo llevaba el botón genérico de Flow (flow.cl/btn.php): el cliente
// escribía el monto a mano y el pago llegaba sin factura. Había que adivinar de
// quién era por el correo del pagador o por el monto (13 montos distintos entre
// 53 facturas: por monto solo no se puede).
//
// POR QUÉ UN ENLACE PROPIO Y NO EL DE FLOW DIRECTO
// Un enlace de Flow tiene monto fijo y vence (15 días para la cobranza). El
// correo de la factura vive meses en la bandeja del cliente: si pagaba tarde,
// abría un enlace vencido, y si entremedio hubo una nota de crédito o un abono,
// el monto ya no era el correcto. Por eso el correo lleva un enlace NUESTRO,
// que no vence: /pagar/<código>. Al abrirlo, el servidor mira la factura ESE
// día y:
//   · si está pendiente, crea (o reutiliza) el enlace de Flow por el saldo real
//     y manda al cliente ahí;
//   · si ya está pagada, se lo dice: no se cobra dos veces;
//   · si hay un pago de Flow recibido y todavía sin aprobar, también lo dice.
// El pago nace ligado a la factura (pago_flow.cobro_id): en «Pagos por aprobar»
// sale como «exacta» y se aprueba en bloque.
//
// EL CÓDIGO: el id del cobro (uuid, 16 bytes) + una firma HMAC de 12 bytes,
// todo en base64url. Sin tabla nueva ni migración: la firma prueba que el
// enlace lo hicimos nosotros, y nadie puede armar el de otra factura cambiando
// el id. La clave es ENLACE_PAGO_SECRET o, si no está, ENCRYPTION_KEY: esa no se
// rota nunca (cifra las claves del SII), así que los enlaces de correos viejos
// siguen funcionando. NO se usa la clave de Flow: se va a regenerar (D10).
//
// Este archivo no toca la base: se puede probar sin red y sin datos.
import { createHmac, timingSafeEqual } from 'node:crypto'

const ES_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const LARGO_ID = 22 // 16 bytes en base64url
const LARGO_FIRMA = 16 // 12 bytes en base64url
const CODIGO_VALIDO = /^[A-Za-z0-9_-]{38}$/

const clave = () => process.env.ENLACE_PAGO_SECRET || process.env.ENCRYPTION_KEY || ''
const front = () => (process.env.FRONTEND_URL || 'https://vsv-contadores.vercel.app').replace(/\/+$/, '')

/** Si se pueden armar enlaces de pago (hay clave para firmarlos). */
export const enlacesDeFacturaDisponibles = () => Boolean(clave())

const firma = (id, secreto) =>
  createHmac('sha256', secreto).update(`pagar-factura:${id}`).digest().subarray(0, 12).toString('base64url')

const idABytes = (id) => Buffer.from(id.replace(/-/g, ''), 'hex')
const bytesAId = (b) => {
  const h = b.toString('hex')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

/** El código del enlace de un cobro, o null si no se puede armar. */
export function codigoDeCobro(cobroId, secreto = clave()) {
  const id = String(cobroId || '').trim().toLowerCase()
  if (!ES_UUID.test(id) || !secreto) return null
  return `${idABytes(id).toString('base64url')}${firma(id, secreto)}`
}

/** El id del cobro si el código es nuestro; null si no (inventado, cortado, otra clave). */
export function cobroDeCodigo(codigo, secreto = clave()) {
  const c = String(codigo || '').trim()
  if (!CODIGO_VALIDO.test(c) || !secreto) return null
  const bytes = Buffer.from(c.slice(0, LARGO_ID), 'base64url')
  if (bytes.length !== 16) return null
  const id = bytesAId(bytes)
  const esperada = Buffer.from(firma(id, secreto))
  const recibida = Buffer.from(c.slice(LARGO_ID, LARGO_ID + LARGO_FIRMA))
  if (esperada.length !== recibida.length || !timingSafeEqual(esperada, recibida)) return null
  return id
}

/**
 * La dirección que va en el correo: https://<front>/pagar/<código>.
 * Va al dominio del front (Vercel) y no al del backend: si el backend se muda de
 * servidor, los correos ya enviados siguen funcionando (la página lee la API de
 * config.js).
 */
export function urlPagoDeFactura(cobroId, { base = front(), secreto = clave() } = {}) {
  const codigo = codigoDeCobro(cobroId, secreto)
  return codigo ? `${String(base).replace(/\/+$/, '')}/pagar/${codigo}` : null
}
