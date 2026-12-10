// CLIENTE DE LA API DE FLOW · 06-10-2026
//
// Solo habla con Flow: firma, llama y traduce. No toca la base (eso es
// pagosFlow.js), así se puede probar sin red y sin datos.
//
// LO QUE SE MIDIÓ CONTRA LA CUENTA REAL (06-10-2026), no de la documentación:
//   · las claves son de PRODUCCIÓN: www.flow.cl/api las acepta y el sandbox
//     responde «apiKey not found». No hay ambiente de pruebas con estas claves.
//   · estados de un pago: 1 pendiente, 2 pagado, 3 rechazado, 4 anulado (los
//     anulados vienen sin paymentData).
//   · paymentData trae fee (comisión), taxes (IVA de la comisión), balance (lo
//     que llega al banco) y transferDate (cuándo Flow lo deposita).
//   · las liquidaciones (settlement/*) NO están habilitadas en esta cuenta
//     («No services available»): el depósito se cruza con los pagos, no con la
//     liquidación.
//   · la firma: parámetros ordenados por nombre, «nombrevalor» concatenados sin
//     separador, HMAC-SHA256 con la secretKey, en hexadecimal, como parámetro «s».
import { createHmac } from 'node:crypto'

const config = () => ({
  apiKey: process.env.FLOW_API_KEY || '',
  secreto: process.env.FLOW_SECRET_KEY || '',
  url: (process.env.FLOW_API_URL || 'https://www.flow.cl/api').replace(/\/+$/, ''),
})

export const flowConfigurado = () => Boolean(config().apiKey && config().secreto)

// Monto mínimo que Flow acepta por cobro. Si Flow cambia el mínimo, su
// respuesta lo dice igual: esto solo evita una llamada que se sabe perdida.
export const MONTO_MINIMO_FLOW = 350

export class ErrorFlow extends Error {
  constructor(mensaje, { codigo = null, status = null } = {}) {
    super(mensaje)
    this.name = 'ErrorFlow'
    this.codigo = codigo
    this.status = status
  }
}

export function firmar(params, secreto = config().secreto) {
  const cadena = Object.keys(params).sort().map((k) => `${k}${params[k]}`).join('')
  return createHmac('sha256', secreto).update(cadena).digest('hex')
}

const ESPERA_MS = 15_000

async function llamar(metodo, servicio, params = {}) {
  const { apiKey, url } = config()
  if (!flowConfigurado()) throw new ErrorFlow('Flow no está configurado: faltan FLOW_API_KEY y FLOW_SECRET_KEY.')
  const p = { apiKey, ...Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== '')) }
  const cuerpo = new URLSearchParams({ ...Object.fromEntries(Object.entries(p).map(([k, v]) => [k, String(v)])), s: firmar(p) })
  const corte = new AbortController()
  const reloj = setTimeout(() => corte.abort(), ESPERA_MS)
  let res
  try {
    res = metodo === 'GET'
      ? await fetch(`${url}/${servicio}?${cuerpo}`, { signal: corte.signal })
      : await fetch(`${url}/${servicio}`, {
        method: 'POST', body: cuerpo, signal: corte.signal,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      })
  } catch (e) {
    throw new ErrorFlow(e.name === 'AbortError' ? 'Flow no respondió a tiempo.' : `No se pudo conectar con Flow: ${e.message}`)
  } finally {
    clearTimeout(reloj)
  }
  const texto = await res.text()
  let datos
  try { datos = JSON.parse(texto) } catch {
    throw new ErrorFlow(`Flow respondió algo que no es JSON (${res.status}).`, { status: res.status })
  }
  if (!res.ok) {
    throw new ErrorFlow(`Flow: ${datos?.message || 'error'} (código ${datos?.code ?? res.status}).`,
      { codigo: datos?.code ?? null, status: res.status })
  }
  return datos
}

const ESTADOS = { 1: 'pendiente', 2: 'pagado', 3: 'rechazado', 4: 'anulado' }
const numero = (v) => (v === null || v === undefined || v === '' ? null : Number(v))

/** Lo que Flow informa de un pago, con nombres nuestros. */
export function normalizarPago(p = {}) {
  const d = p.paymentData || {}
  return {
    flowOrder: numero(p.flowOrder),
    commerceOrder: p.commerceOrder || null,
    estado: ESTADOS[Number(p.status)] || 'pendiente',
    monto: numero(p.amount),
    asunto: p.subject || null,
    pagador: p.payer ? String(p.payer).trim().toLowerCase() : null,
    medio: d.media || null,
    // Flow informa la hora de Chile sin zona: se guarda tal cual y la base la
    // interpreta como America/Santiago (ver pagosFlow.js).
    fechaPago: d.date || null,
    fechaSolicitud: p.requestDate || null,
    comision: numero(d.fee),
    impuesto: numero(d.taxes),
    neto: numero(d.balance),
    fechaDeposito: d.transferDate ? String(d.transferDate).slice(0, 10) : null,
  }
}

/**
 * Crea un cobro en Flow y devuelve el enlace para pagarlo.
 * paymentMethod 9 = todos los medios que tenga habilitados la cuenta.
 */
export async function crearPago({ commerceOrder, asunto, monto, email, urlConfirmacion, urlRetorno, vigenciaSegundos, opcional }) {
  const r = await llamar('POST', 'payment/create', {
    commerceOrder,
    subject: String(asunto).slice(0, 250),
    currency: 'CLP',
    amount: Math.round(Number(monto)),
    email,
    paymentMethod: 9,
    urlConfirmation: urlConfirmacion,
    urlReturn: urlRetorno,
    timeout: vigenciaSegundos,
    optional: opcional ? JSON.stringify(opcional) : undefined,
  })
  if (!r?.url || !r?.token) throw new ErrorFlow('Flow no devolvió el enlace de pago.')
  return { url: r.url, token: r.token, flowOrder: numero(r.flowOrder), enlace: `${r.url}?token=${r.token}` }
}

export const estadoPorToken = async (token) => normalizarPago(await llamar('GET', 'payment/getStatus', { token }))

export const estadoPorOrden = async (commerceOrder) =>
  normalizarPago(await llamar('GET', 'payment/getStatusByCommerceId', { commerceId: commerceOrder }))

// ---------------------------------------------------------------------------
// TARJETA INSCRITA (Cargo Automático) · 09-12-2026
// ---------------------------------------------------------------------------
// Ver docs/plan-flow-cargo-automatico.md. Nombres de parámetros según
// developers.flow.cl/en/api (sección Customer). ANTES DE PRENDERLO EN
// PRODUCCIÓN: probar cada llamada con la cuenta real (F0 del plan); hasta el
// 09-12 no se había hablado nunca con estos servicios.
//
//   customer/create            → el cliente en Flow (uno por empresa)
//   customer/register          → la página de Flow donde el cliente pone su tarjeta
//   customer/getRegisterStatus → si quedó inscrita, tipo y últimos 4 dígitos
//   customer/charge            → cargo a la tarjeta inscrita (responde como un pago)
//   customer/unRegister        → borra la tarjeta

/** El cliente en Flow, con nombres nuestros. Status "1" activo, "0" eliminado. */
export function normalizarCliente(c = {}) {
  return {
    customerId: c.customerId || null,
    email: c.email || null,
    activo: String(c.status) === '1',
    tarjetaTipo: c.creditCardType || null,
    tarjetaUltimos: c.last4CardDigits ? String(c.last4CardDigits).slice(-4) : null,
    modo: c.pay_mode || null,
  }
}

export async function crearCliente({ nombre, email, externalId }) {
  const r = await llamar('POST', 'customer/create', {
    name: String(nombre || 'Cliente').slice(0, 100), email, externalId: String(externalId),
  })
  if (!r?.customerId) throw new ErrorFlow('Flow no devolvió el cliente creado.')
  return normalizarCliente(r)
}

export const obtenerCliente = async (customerId) => normalizarCliente(await llamar('GET', 'customer/get', { customerId }))

/** Abre la inscripción de la tarjeta: devuelve el enlace de Flow y su token. */
export async function iniciarInscripcion({ customerId, urlRetorno }) {
  const r = await llamar('POST', 'customer/register', { customerId, url_return: urlRetorno })
  if (!r?.url || !r?.token) throw new ErrorFlow('Flow no devolvió la página para inscribir la tarjeta.')
  return { token: r.token, enlace: `${r.url}?token=${r.token}` }
}

/** Resultado de la inscripción. status "1" = registrada. */
export async function estadoInscripcion(token) {
  const r = await llamar('GET', 'customer/getRegisterStatus', { token })
  return {
    inscrita: String(r?.status) === '1',
    customerId: r?.customerId || null,
    tarjetaTipo: r?.creditCardType || null,
    tarjetaUltimos: r?.last4CardDigits ? String(r.last4CardDigits).slice(-4) : null,
  }
}

export const borrarTarjeta = async (customerId) => normalizarCliente(await llamar('POST', 'customer/unRegister', { customerId }))

// Códigos de rechazo de Flow (lastError.code), en palabras para el cliente y el equipo.
export const RECHAZOS = {
  '-1': 'tarjeta inválida', '-2': 'error de conexión', '-3': 'excede el monto máximo',
  '-4': 'fecha de vencimiento inválida', '-5': 'problema de autenticación', '-6': 'rechazo del banco',
  '-7': 'tarjeta bloqueada', '-8': 'tarjeta vencida', '-9': 'transacción no soportada',
  '-10': 'problema en la transacción', '-11': 'demasiados rechazos seguidos', 999: 'error desconocido',
}

/**
 * Cargo a la tarjeta inscrita. Responde como un pago (estado 'pagado',
 * 'rechazado', ...) más el motivo del rechazo si lo hubo. Si Flow no responde,
 * lanza: quien llama NO reintenta a ciegas, pregunta por la orden (estadoPorOrden).
 */
export async function cobrarTarjeta({ customerId, monto, asunto, commerceOrder }) {
  const r = await llamar('POST', 'customer/charge', {
    customerId, commerceOrder, subject: String(asunto).slice(0, 250),
    amount: Math.round(Number(monto)), currency: 'CLP',
  })
  const pago = normalizarPago(r)
  const e = r?.lastError || null
  return {
    ...pago,
    commerceOrder: pago.commerceOrder || commerceOrder,
    errorCodigo: e?.code !== undefined && e?.code !== null ? String(e.code) : null,
    errorMensaje: e ? (RECHAZOS[String(e.code)] || e.message || 'rechazado') : null,
  }
}

/** Todos los pagos de un día (AAAA-MM-DD), página por página. */
export async function pagosDelDia(fecha) {
  const todos = []
  for (let start = 0; start < 5000; start += 100) {
    const r = await llamar('GET', 'payment/getPayments', { date: fecha, start, limit: 100 })
    todos.push(...(r?.data || []))
    if (!r?.hasMore) break
  }
  return todos.map(normalizarPago)
}
