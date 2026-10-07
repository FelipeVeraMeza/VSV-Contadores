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
