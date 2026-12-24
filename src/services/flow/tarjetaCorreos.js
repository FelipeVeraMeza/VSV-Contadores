// ============================================================================
// LO QUE SE LE ESCRIBE AL CLIENTE SOBRE SU TARJETA · 23-12-2026
// ----------------------------------------------------------------------------
// docs/cobro-automatico-100-requerimientos.md, puntos 01, 08, 37 a 41 y 92.
//
//   · tarjetaParaCorreo  → qué agregarle al correo de la factura y al
//     recordatorio: el enlace para registrar la tarjeta, o el cargo que viene.
//   · frenosDeTarjeta    → a quién no se le recuerda porque su cobro ya está pedido.
//   · avisarPedido       → «el día X se cargará…», al pedir el cobro (y si se cancela).
//   · avisarCargo        → comprobante, o aviso de rechazo en palabras simples.
//   · avisarBaja         → confirmación de la baja.
//
// CON EL COBRO AUTOMÁTICO APAGADO (FLOW_CARGO_AUTOMATICO distinto de 1) las dos
// primeras responden «nada» sin tocar la base: los correos salen idénticos a los
// de siempre (qa/casos/cargo-tarjeta-correos.test.mjs los compara letra por letra).
//
// Nada de acá frena un cobro ni un envío: si algo falla, se anota y se sigue.
// ============================================================================
import { pool } from '../../database/db.js'
import * as ct from './cargoTarjeta.js'
import { cargoProgramado, frenoPorTarjeta, puedeOfrecerse, diaEnPalabras, decidirCargo } from '../../lib/cargoTarjeta.js'
import { hoyChile } from '../../lib/hoyChile.js'
import { tokenFirmado, urlPublica } from '../../utils/tokenFirmado.js'

export const USO_MI_TARJETA = 'mi-tarjeta'
/** simple-pyme.cl/octopus/mi-tarjeta/<token>, o null si el servidor no tiene secreto. */
export function enlaceMiTarjeta(empresaId) {
  const t = tokenFirmado(USO_MI_TARJETA, empresaId)
  return t ? urlPublica(`mi-tarjeta/${t}`) : null
}

// ---------------------------------------------------------------------------
// En los correos de cobranza
// ---------------------------------------------------------------------------
/**
 * Qué decir de la tarjeta en el correo de ESTA factura:
 *   null → nada (apagado, no corresponde o algo falló): el correo de siempre.
 *   { inscrita: false, enlace } → además del pago de siempre, registrar la tarjeta.
 *   { inscrita: true, ultimos, dia, miTarjeta } → «el día X se cargará a…»;
 *     sin `dia` nadie ha pedido el cobro y solo va el enlace a «Mi tarjeta».
 */
export async function tarjetaParaCorreo({ cobroId, hoy = hoyChile() }) {
  if (!cobroId || !ct.cargoEncendido()) return null
  try {
    if (!await ct.hayConstancia()) return null
    const f = await ct.cobroPorId(cobroId)
    if (!f || !ct.disponiblePara(f.esPrincipal)) return null
    const c = ct.entradaDeFila(f)
    const topeAbsoluto = ct.tope()
    if (c.tarjeta.estado === 'inscrita') {
      return { inscrita: true, ultimos: c.tarjeta.ultimos, dia: cargoProgramado(c, hoy, { topeAbsoluto })?.dia || null, miTarjeta: enlaceMiTarjeta(c.empresaId) }
    }
    if (!puedeOfrecerse(c, { topeAbsoluto })) return null
    const e = await ct.crearEnlaceTarjeta({ organizacionId: f.organizacionId, empresaId: c.empresaId, cobroId })
    return { inscrita: false, enlace: e.url }
  } catch (e) {
    console.warn(`⚠️ [TARJETA] El correo sale sin la tarjeta (cobro ${cobroId}): ${e.message}`)
    return null
  }
}

/** Map cobroId → por qué no se le recuerda hoy. Apagado, vacío y sin tocar la base. */
export async function frenosDeTarjeta(organizacionId, { hoy = hoyChile() } = {}) {
  const r = new Map()
  if (!ct.cargoEncendido() || !await ct.hayConstancia()) return r
  const topeAbsoluto = ct.tope()
  for (const f of await ct.porPagarConTarjeta(organizacionId)) {
    if (!ct.disponiblePara(f.esPrincipal)) continue
    const motivo = frenoPorTarjeta(ct.entradaDeFila(f), hoy, { topeAbsoluto })
    if (motivo) r.set(f.cobroId, motivo)
  }
  return r
}

// ---------------------------------------------------------------------------
// Los correos propios (puros: los prueba cargo-tarjeta-correos.test.mjs)
// ---------------------------------------------------------------------------
const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const clp = (n) => `$${Math.round(Number(n) || 0).toLocaleString('es-CL')}`
const P = 'margin:0 0 14px'
const VERDE = '#199b4d'
const boton = (url, texto) => `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 18px"><tr><td style="background:${VERDE};border-radius:6px"><a href="${esc(url)}" target="_blank" style="display:inline-block;padding:11px 22px;color:#ffffff;font-weight:bold;text-decoration:none;font-size:14px">${esc(texto)}</a></td></tr></table>`
const tabla = (filas) => `<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;background:#f4f8f5;border-left:4px solid ${VERDE};border-radius:4px;margin:0 0 18px"><tr><td style="padding:12px 16px"><table role="presentation" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-size:14px">${filas.map(([k, v]) => `<tr><td style="padding:5px 12px 5px 0;color:#5f6b72;white-space:nowrap;vertical-align:top"><strong>${esc(k)}:</strong></td><td style="padding:5px 0;color:#2f3a40">${esc(v)}</td></tr>`).join('')}</table></td></tr></table>`
const pieMiTarjeta = (url) => (url ? `<p style="${P};color:#5f6b72;font-size:13px">Para ver, cambiar o dar de baja la tarjeta: <a href="${esc(url)}">Mi tarjeta</a>.</p>` : '')
const marco = (nombre, cuerpo) => `<div style="font-family: Arial, Helvetica, sans-serif; color: #333; line-height: 1.55; font-size: 14px; max-width: 600px;">
<p style="${P}">Estimados, ${esc(nombre)}:</p>
${cuerpo}
<p style="${P}">Saludos cordiales,</p>
<p style="margin:0"><strong>Equipo Simple Pyme</strong><br><span style="color:#5f6b72">Administración y Finanzas</span></p>
</div>`
const deTarjeta = (u) => (u ? `la tarjeta terminada en ${u}` : 'la tarjeta registrada')

/** 37 · Se pidió el cobro: qué día y cuánto, con tiempo para decir que no. */
export function correoPedido({ empresa, folio, monto, dia, ultimos, miTarjeta }) {
  return {
    asunto: `El ${diaEnPalabras(dia)} cobraremos la factura N° ${folio}`,
    html: marco(empresa, `<p style="${P}">El ${esc(diaEnPalabras(dia))} cargaremos ${esc(clp(monto))} a ${esc(deTarjeta(ultimos))} por la factura N° ${esc(folio)}. No tienen que hacer nada.</p>
${tabla([['Factura', `N° ${folio}`], ['Monto', `${clp(monto)} (IVA incluido)`], ['Día del cargo', diaEnPalabras(dia)], ...(ultimos ? [['Tarjeta', `terminada en ${ultimos}`]] : [])])}
<p style="${P}">Si ya la pagaron, el monto no corresponde o prefieren pagarla de otra forma, respondan este correo antes de ese día.</p>
${pieMiTarjeta(miTarjeta)}`),
  }
}

/** Se canceló un cobro que ya se le había avisado. */
export function correoPedidoCancelado({ empresa, folio, monto, dia, ultimos }) {
  return {
    asunto: `No se hará el cargo de la factura N° ${folio}`,
    html: marco(empresa, `<p style="${P}">Cancelamos el cargo de ${esc(clp(monto))} que íbamos a hacer el ${esc(diaEnPalabras(dia))} a ${esc(deTarjeta(ultimos))} por la factura N° ${esc(folio)}. <strong>No se cobró nada.</strong></p>
<p style="${P}">Si hay algo que corregir, les escribiremos. Ante cualquier duda, respondan este correo.</p>`),
  }
}

/** 38 · Se cobró. */
export function correoComprobante({ empresa, folio, monto, dia, ultimos, orden, miTarjeta }) {
  return {
    asunto: `Pago recibido – Factura N° ${folio}`,
    html: marco(empresa, `<p style="${P}">Pagamos la factura N° ${esc(folio)} con ${esc(deTarjeta(ultimos))}. No tienen que hacer nada más.</p>
${tabla([['Factura', `N° ${folio}`], ['Monto cargado', `${clp(monto)} (IVA incluido)`], ['Fecha', diaEnPalabras(dia)], ...(ultimos ? [['Tarjeta', `terminada en ${ultimos}`]] : []), ['N° de orden', orden]])}
<p style="${P}">Si no reconocen este cargo o ya habían pagado la factura por otra vía, respondan este correo y lo resolvemos.</p>
${pieMiTarjeta(miTarjeta)}`),
  }
}

/** 39 · No pasó. `reintento`: el día que se prueba de nuevo, o null si no se prueba más. */
export function correoRechazo({ empresa, folio, monto, ultimos, motivo, reintento, enlacePago, miTarjeta }) {
  return {
    asunto: `No pudimos cobrar la factura N° ${folio}`,
    html: marco(empresa, `<p style="${P}">Intentamos cobrar la factura N° ${esc(folio)} por ${esc(clp(monto))} a ${esc(deTarjeta(ultimos))} y el pago no pasó${motivo ? ` (${esc(motivo)})` : ''}. <strong>No se hizo ningún cargo.</strong></p>
<p style="${P}">${reintento
    ? `Lo intentaremos de nuevo el ${esc(diaEnPalabras(reintento))}. Si prefieren pagarla antes, pueden hacerlo ahora y no se cargará nada a la tarjeta.`
    : 'No lo intentaremos de nuevo: la factura queda pendiente de pago.'}</p>
${enlacePago ? boton(enlacePago, 'Pagar ahora') : ''}
${miTarjeta ? `<p style="${P}">Si la tarjeta venció o la cambiaron, <a href="${esc(miTarjeta)}">regístrenla de nuevo en «Mi tarjeta»</a>.</p>` : ''}
<p style="${P}">También pueden pagar por transferencia. Ante cualquier duda, respondan este correo.</p>`),
  }
}

/** 41 · Baja. */
export function correoBaja({ empresa, ultimos }) {
  return {
    asunto: 'Dimos de baja su tarjeta',
    html: marco(empresa, `<p style="${P}">Dimos de baja ${esc(deTarjeta(ultimos))}. Desde hoy no se le hará ningún cargo.</p>
<p style="${P}">Sus próximas facturas se pagan como antes: por transferencia o con el enlace que va en cada correo.</p>`),
  }
}

// ---------------------------------------------------------------------------
// Enviarlos
// ---------------------------------------------------------------------------
/** Las pruebas ponen acá su propia vía de envío; en la app sale por utils/mailer.js. */
export const envioTarjeta = { fn: null }

async function mandar({ organizacionId, empresaId, empresa, para, cobroId = null, folio = null, asunto, html, idempotencia }) {
  if (!para) { console.warn(`⚠️ [TARJETA] ${empresa}: sin correo, no se le mandó «${asunto}».`); return false }
  const opciones = {
    to: para, subject: asunto, html, tipo: 'aviso_pago', idempotencia,
    registro: { tipo: 'aviso_pago', organizacionId, empresaId, razonSocial: empresa, cobroId, folio, guardarCuerpo: true },
  }
  if (envioTarjeta.fn) await envioTarjeta.fn(opciones)
  else await (await import('../../utils/mailer.js')).enviarCorreo(opciones)
  return true
}

const correosDe = (texto) => [...new Set(String(texto || '').split(/[;,\s]+/).map((x) => x.trim().toLowerCase())
  .filter((x) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x)))]
/** Los correos de la ficha; sin ellos, el del contacto que paga. */
async function correoDe(empresaId, ficha) {
  const propios = correosDe(ficha)
  if (propios.length) return propios.join(', ')
  return (await import('./pagosFlow.js')).correoDeContacto(empresaId)
}

/**
 * Le avisa al cliente que se pidió el cobro (una sola vez), o que se canceló si
 * ya se le había avisado. Nunca lanza.
 */
export async function avisarPedido(solicitudId) {
  try {
    const { rows: [s] } = await pool.query(
      `SELECT s.cobro_id AS "cobroId", s.estado, s.monto::float8 AS monto, to_char(s.cobrar_el, 'YYYY-MM-DD') AS dia, s.avisada_at IS NOT NULL AS avisada
         FROM cargo_solicitud s WHERE s.id = $1::uuid`, [solicitudId])
    const cancelada = s?.estado === 'cancelada'
    if (!s || (cancelada ? !s.avisada : s.estado !== 'programada' || s.avisada)) return false
    const f = await ct.cobroPorId(s.cobroId)
    const datos = { empresa: f.empresa, folio: f.folio, monto: s.monto, dia: s.dia, ultimos: f.tarjetaUltimos, miTarjeta: enlaceMiTarjeta(f.empresaId) }
    const salio = await mandar({
      organizacionId: f.organizacionId, empresaId: f.empresaId, empresa: f.empresa, para: await correoDe(f.empresaId, f.email_corporativo),
      cobroId: s.cobroId, folio: f.folio, ...(cancelada ? correoPedidoCancelado(datos) : correoPedido(datos)),
      idempotencia: `tarjeta-pedido-${cancelada ? 'cancelado-' : ''}${solicitudId}`,
    })
    if (salio && !cancelada) await pool.query('UPDATE cargo_solicitud SET avisada_at = now() WHERE id = $1::uuid', [solicitudId])
    return salio
  } catch (e) {
    console.warn(`⚠️ [TARJETA] No salió el aviso del pedido ${solicitudId}: ${e.message}`)
    return false
  }
}

/**
 * El correo del resultado de un cargo. Nunca lanza. Un error de Flow que no es de
 * la tarjeta no se le cuenta al cliente (llega al equipo).
 */
export async function avisarCargo(cargoId) {
  try {
    const { rows: [t] } = await pool.query(
      `SELECT t.estado, t.commerce_order AS orden, t.monto::float8 AS monto, t.error_mensaje AS motivo, t.cobro_id AS "cobroId",
              to_char(t.created_at AT TIME ZONE 'America/Santiago', 'YYYY-MM-DD') AS dia
         FROM cargo_tarjeta t WHERE t.id = $1::uuid`, [cargoId])
    if (!t || !['pagado', 'rechazado'].includes(t.estado)) return false
    const f = await ct.cobroPorId(t.cobroId)
    const datos = {
      empresa: f.empresa, folio: f.folio, monto: t.monto, ultimos: f.tarjetaUltimos, miTarjeta: enlaceMiTarjeta(f.empresaId),
    }
    let correo
    if (t.estado === 'pagado') correo = correoComprobante({ ...datos, dia: t.dia, orden: t.orden })
    else {
      const d = decidirCargo(ct.entradaDeFila(f), hoyChile(), { topeAbsoluto: ct.tope() })
      const pago = await (await import('./pagosFlow.js')).enlaceParaCorreo({ cobroId: t.cobroId, correos: f.email_corporativo })
      correo = correoRechazo({ ...datos, motivo: t.motivo, reintento: d.accion === 'esperar' ? d.dia : null, enlacePago: pago?.enlace || null })
    }
    return await mandar({
      organizacionId: f.organizacionId, empresaId: f.empresaId, empresa: f.empresa, para: await correoDe(f.empresaId, f.email_corporativo),
      cobroId: t.cobroId, folio: f.folio, ...correo, idempotencia: `tarjeta-${t.estado}-${t.orden}`,
    })
  } catch (e) {
    console.warn(`⚠️ [TARJETA] No salió el correo del cargo ${cargoId}: ${e.message}`)
    return false
  }
}

export async function avisarBaja({ empresaId, organizacionId, ultimos }) {
  try {
    const { rows: [e] } = await pool.query('SELECT razon_social, email_corporativo FROM empresa WHERE id = $1::uuid', [empresaId])
    if (!e) return false
    return await mandar({
      organizacionId, empresaId, empresa: e.razon_social, para: await correoDe(empresaId, e.email_corporativo),
      ...correoBaja({ empresa: e.razon_social, ultimos }), idempotencia: `tarjeta-baja-${empresaId}-${hoyChile()}`,
    })
  } catch (e) {
    console.warn(`⚠️ [TARJETA] No salió la confirmación de la baja (${empresaId}): ${e.message}`)
    return false
  }
}
