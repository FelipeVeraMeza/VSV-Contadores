// ============================================================================
// COBRO CON LA TARJETA GUARDADA DEL CLIENTE (Flow) · 09-12-2026
// ----------------------------------------------------------------------------
// Plan: docs/plan-flow-cargo-automatico.md · reglas: src/lib/cargoTarjeta.js
//
// Regla de Felipe del 23-12-2026 (reemplaza el «día 3 automático»):
//   1. El cliente registra su tarjeta en la página de Flow. Solo se guarda: no se
//      cobra nada, y sirve pague como pague (transferencia o enlace).
//   2. Una persona PIDE el cobro de una factura viendo el monto (pedirCobros).
//   3. Pasan 1 o 2 días. En ese plazo se puede cancelar (cancelarCobro).
//   4. Ese día a las 09:00 se carga la tarjeta (corridaDelDia). Si el saldo cambió
//      o el cliente ya pagó, no se cobra y el pedido se cierra con el motivo.
//   5. Cada cargo queda en pago_flow ligado a su factura (origen 'tarjeta') y
//      espera el visto bueno en «Pagos por aprobar», como todo pago (D1).
//
// LO QUE IMPIDE COBRAR SIN PEDIDO O COBRAR DOS VECES
//   · cobrarCobro es el ÚNICO lugar que llama a Flow para cobrar, y vuelve a
//     decidir todo ahí mismo. La base tampoco acepta un cargo sin su pedido.
//   · Número de orden por factura e intento (TJ-<factura>-<n>), UNIQUE.
//   · Antes de llamar a Flow se reserva el cargo en la base (UNIQUE pedido +
//     vuelta) bajo el mismo candado que usa el enlace de pago de esa factura.
//   · Si Flow no responde, NO se reintenta: se le pregunta por la orden. Si
//     tampoco contesta, el cargo queda «dudoso» y bloquea la factura hasta
//     saber qué pasó.
//   · Una corrida por organización y día (cargo_corrida, UNIQUE).
//   · Antes de cobrar se traen los pagos de Flow; si eso falla, o el banco no
//     se leyó en las últimas horas, ese día NO se cobra (RQ-12).
//
// APAGADO POR OMISIÓN. FLOW_CARGO_AUTOMATICO=1 lo prende.
// FLOW_CARGO_MODO_PRUEBA (encendido salvo que valga 0) solo le cobra a la
// empresa propia (es_principal), para el piloto con la tarjeta de la oficina.
// ============================================================================
import { randomBytes, createHash } from 'node:crypto'
import { pool } from '../../database/db.js'
import * as flowApi from './flowApi.js'
import { ErrorFlow } from './flowApi.js'
import * as pf from './pagosFlow.js'
import { saldoDeCobro, montosDeCobro } from '../../lib/montosCobro.js'
import {
  decidirCargo, avisosDeCargo, esperaDe, ordenDeCargo, marcaDeTarjeta, VUELTAS, topeDeCargo, TEXTO_AUTORIZACION, VERSION_AUTORIZACION,
  HORA_CARGO, HORAS_REINTENTO, REINTENTO_DIAS, MARGEN_DIAS,
} from '../../lib/cargoTarjeta.js'
import { bancoConRobot } from '../../lib/cartola.js'
import { hoyChile, sumarDias } from '../../lib/hoyChile.js'
import { registrarComo } from '../../utils/bitacora.js'
import { urlPublica } from '../../utils/tokenFirmado.js'

const PUBLIC_API = (process.env.PUBLIC_API_URL || 'https://vsv-contadores-production-b077.up.railway.app/api').replace(/\/+$/, '')
const CORREO_VALIDO = /^[^@\s]+@[^@\s]+\.[^@\s]+$/
const VIGENCIA_ENLACE_DIAS = 30
export const HORAS_BANCO = 6
const pesos = (n) => `$${Math.round(Number(n) || 0).toLocaleString('es-CL')}`

export const cargoEncendido = (env = process.env) => env.FLOW_CARGO_AUTOMATICO === '1'
export const modoPrueba = (env = process.env) => env.FLOW_CARGO_MODO_PRUEBA !== '0'
export const limiteDiario = (env = process.env) => Math.max(1, Number(env.FLOW_CARGO_LIMITE_DIARIO) || 40)
export const tope = (env = process.env) => topeDeCargo(env.FLOW_CARGO_TOPE)

/**
 * ¿Se le puede ofrecer o cobrar a esta empresa hoy? (punto 70, 23-12-2026).
 * Apagado, a nadie; en modo prueba, solo a la empresa propia. Lo miran el
 * enlace, el pedido y el cargo.
 */
export const disponiblePara = (esPrincipal, env = process.env) => cargoEncendido(env) && (!modoPrueba(env) || Boolean(esPrincipal))
const POR_QUE_NO = (env = process.env) => (cargoEncendido(env)
  ? 'el cobro con tarjeta está en modo prueba: solo cobra a la empresa propia'
  : 'el cobro con tarjeta está apagado')

// ¿Está la migración 2026-12-23_tarjeta_autorizacion.sql? Sin dónde guardar la
// autorización del cliente (punto 72) ni los pedidos de cobro, no se ofrece ni se
// cobra nada. Un «sí» se recuerda; un «no» se vuelve a mirar al minuto.
let constancia = false; let miradaAt = 0
export async function hayConstancia() {
  if (constancia) return true
  if (Date.now() - miradaAt < 60_000) return false
  miradaAt = Date.now()
  const { rows: [r] } = await pool.query(
    `SELECT to_regclass('public.cargo_solicitud') IS NOT NULL AS ok`)
  constancia = Boolean(r?.ok)
  return constancia
}

// El enlace abre una página NUESTRA que muestra lo que se autoriza y sigue sola a
// Flow (components/publico/AbrirTarjeta.jsx). Antes iba directo a la API con un
// GET: los revisores de enlaces de Outlook y Gmail lo abrían solos y habrían
// dejado una autorización que el cliente nunca dio (mismo caso que la renta, 21-12).
export const urlEnlaceTarjeta = (token) => urlPublica(`tarjeta/${token}`)
export const urlRetornoTarjeta = () => `${PUBLIC_API}/flow/tarjeta-retorno`
const hashDe = (token) => createHash('sha256').update(String(token)).digest('hex')

const enTransaccion = async (fn) => {
  const c = await pool.connect()
  try {
    await c.query('BEGIN')
    const r = await fn(c)
    await c.query('COMMIT')
    return r
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {})
    throw e
  } finally {
    c.release()
  }
}

const primerCorreo = (texto) => String(texto || '').split(/[;,\s]+/).map((x) => x.trim().toLowerCase()).find((x) => CORREO_VALIDO.test(x)) || null

// ---------------------------------------------------------------------------
// Los cobros, con todo lo que la regla necesita
// ---------------------------------------------------------------------------
const SQL_COBROS = `
  SELECT cm.id AS "cobroId", cm.empresa_id AS "empresaId", cm.organizacion_id AS "organizacionId",
         cm.estado, TRIM(cm.folio) AS folio, cm.es_prueba AS "esPrueba",
         to_char(cm.fecha_vencimiento, 'YYYY-MM-DD') AS vence,
         to_char(cm.periodo, 'YYYY-MM') AS periodo,
         to_char(cm.fecha_emision AT TIME ZONE 'America/Santiago', 'YYYY-MM-DD') AS emitida,
         cm.monto_esperado, cm.monto_facturado, cm.monto_anulado, cm.tipo_dte::text AS tipo_dte,
         COALESCE((SELECT SUM(a.monto) FROM cobro_abono a WHERE a.cobro_id = cm.id), 0) AS abonado,
         EXISTS (SELECT 1 FROM pago_flow p WHERE p.cobro_id = cm.id AND p.estado = 'pagado'
                   AND p.revision = 'por_revisar') AS "pagadoPorFlow",
         -- Lo que pagó normalmente: el mayor de sus últimos 6 meses del mismo plan (el
         -- cobro mismo no sirve de comparación, siempre calza consigo).
         (SELECT max(x.monto_esperado) FROM (SELECT h.monto_esperado FROM cobro_mensual h
            WHERE h.empresa_id = cm.empresa_id AND h.id <> cm.id AND h.es_prueba IS NOT TRUE
              AND h.empresa_plan_id IS NOT DISTINCT FROM cm.empresa_plan_id
              AND h.estado <> 'ANULADA' AND h.periodo < cm.periodo
            ORDER BY h.periodo DESC LIMIT 6) x) AS "habitual",
         (cm.empresa_plan_id IS NULL) AS "puntual",
         e.razon_social AS empresa, e.email_corporativo, e.es_principal AS "esPrincipal",
         (e.en_cartera IS NOT FALSE AND e.activo IS NOT FALSE) AS "enCartera",
         fc.estado AS "tarjetaEstado", fc.customer_id AS "customerId", fc.tarjeta_ultimos AS "tarjetaUltimos",
         fc.email AS "tarjetaEmail", to_char(fc.pausa_mes, 'YYYY-MM') AS "pausaMes",
         COALESCE((SELECT json_agg(json_build_object(
                     'intento', t.intento, 'vuelta', t.vuelta, 'solicitudId', t.solicitud_id, 'estado', t.estado,
                     'dia', to_char(t.created_at AT TIME ZONE 'America/Santiago', 'YYYY-MM-DD')) ORDER BY t.intento)
                     FROM cargo_tarjeta t WHERE t.cobro_id = cm.id), '[]'::json) AS intentos,
         -- El pedido vigente: cuánto, para qué día y quién lo pidió.
         (SELECT json_build_object('id', s.id, 'monto', s.monto, 'dia', to_char(s.cobrar_el, 'YYYY-MM-DD'), 'por', s.pedida_por,
                                   'pedidaEl', to_char(s.created_at AT TIME ZONE 'America/Santiago', 'YYYY-MM-DD HH24:MI'), 'avisada', s.avisada_at IS NOT NULL)
            FROM cargo_solicitud s WHERE s.cobro_id = cm.id AND s.estado = 'programada') AS solicitud
    FROM cobro_mensual cm
    JOIN empresa e ON e.id = cm.empresa_id
    LEFT JOIN flow_cliente fc ON fc.empresa_id = cm.empresa_id
                             AND fc.organizacion_id IS NOT DISTINCT FROM cm.organizacion_id`

/** Lo que decidirCargo recibe, a partir de una fila de SQL_COBROS. */
export function entradaDeFila(f, senales = { cobros: new Set(), sueltos: [] }) {
  const base = {
    estado: f.estado, montoEsperado: Number(f.monto_esperado) || 0,
    montoFacturado: f.monto_facturado === null ? null : Number(f.monto_facturado),
    montoAnulado: Number(f.monto_anulado) || 0, tipoDte: f.tipo_dte, montoPagado: Number(f.abonado) || 0,
  }
  return {
    cobroId: f.cobroId, empresaId: f.empresaId, empresa: f.empresa,
    estado: f.estado, folio: f.folio, esPrueba: Boolean(f.esPrueba),
    saldo: saldoDeCobro(base).falta,
    // Lo que paga normalmente, con IVA (para el tope del doble). Sin historia, su precio pactado.
    referencia: montosDeCobro({ montoEsperado: Number(f.habitual) || base.montoEsperado, tipoDte: f.tipo_dte }).bruto,
    puntual: Boolean(f.puntual),
    vence: f.vence, periodo: f.periodo, emitida: f.emitida,
    pagadoPorFlow: Boolean(f.pagadoPorFlow), transferido: senales.cobros.has(f.cobroId),
    pagoSinLigar: sueltoDe(senales.sueltos, f),
    enCartera: f.enCartera !== false,
    tarjeta: { estado: f.tarjetaEstado || null, pausaMes: f.pausaMes || null, ultimos: f.tarjetaUltimos || null },
    intentos: Array.isArray(f.intentos) ? f.intentos : (typeof f.intentos === 'string' ? JSON.parse(f.intentos) : []),
    solicitud: (typeof f.solicitud === 'string' ? JSON.parse(f.solicitud) : f.solicitud) || null,
  }
}

// Un pago del cliente sin factura, del día de la emisión en adelante (con 5 días
// de margen: hay quien paga antes de recibir la factura). Uno más viejo es de otra cosa.
const DIAS_ANTES_DE_EMITIR = 5
const sueltoDe = (sueltos, f) => sueltos.find((s) => s.empresaId === f.empresaId
  && (!f.emitida || !s.dia || s.dia >= sumarDias(f.emitida, -DIAS_ANTES_DE_EMITIR))) || null

async function cobroConDatos(cobroId, organizacionId) {
  const { rows: [f] } = await pool.query(
    `${SQL_COBROS} WHERE cm.id = $1::uuid AND cm.organizacion_id IS NOT DISTINCT FROM $2::uuid`, [cobroId, organizacionId || null])
  return f || null
}
/** Lo mismo sabiendo solo el cobro (los correos) o la empresa («Mi tarjeta»). */
export async function cobroPorId(cobroId) {
  const { rows: [f] } = await pool.query(`${SQL_COBROS} WHERE cm.id = $1::uuid`, [cobroId])
  return f || null
}
export async function porPagarDeEmpresa(empresaId) {
  const { rows } = await pool.query(
    `${SQL_COBROS} WHERE cm.empresa_id = $1::uuid AND cm.estado = 'PENDIENTE_PAGO' AND cm.es_prueba IS NOT TRUE ORDER BY cm.periodo`, [empresaId])
  return rows
}
/** Las facturas por pagar de quienes tienen la tarjeta inscrita (para no cobrarles por correo). */
export async function porPagarConTarjeta(organizacionId) {
  const { rows } = await pool.query(
    `${SQL_COBROS} WHERE cm.organizacion_id IS NOT DISTINCT FROM $1::uuid AND fc.estado = 'inscrita' AND cm.estado = 'PENDIENTE_PAGO'`, [organizacionId || null])
  return rows
}

// ---------------------------------------------------------------------------
// El cliente en Flow (uno por empresa)
// ---------------------------------------------------------------------------
export async function asegurarCliente({ organizacionId, empresaId, email = null }, { api = flowApi } = {}) {
  return enTransaccion(async (c) => {
    await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`flowcli:${empresaId}`])
    const { rows: [ya] } = await c.query(
      `SELECT * FROM flow_cliente WHERE empresa_id = $1::uuid AND organizacion_id IS NOT DISTINCT FROM $2::uuid`,
      [empresaId, organizacionId || null])
    if (ya?.customer_id) return ya
    const { rows: [e] } = await c.query('SELECT razon_social, email_corporativo FROM empresa WHERE id = $1::uuid', [empresaId])
    if (!e) throw new pf.ErrorPago('No existe esa empresa.', 404)
    const correo = primerCorreo(email) || primerCorreo(e.email_corporativo)
    if (!correo) throw new pf.ErrorPago('La empresa no tiene un correo válido: Flow lo exige para guardar la tarjeta.')
    const cli = await api.crearCliente({ nombre: e.razon_social, email: correo, externalId: empresaId })
    const { rows: [fila] } = await c.query(
      `INSERT INTO flow_cliente (organizacion_id, empresa_id, customer_id, email)
       VALUES ($1::uuid, $2::uuid, $3, $4)
       ON CONFLICT (organizacion_id, empresa_id) DO UPDATE
          SET customer_id = EXCLUDED.customer_id, email = EXCLUDED.email, updated_at = now()
       RETURNING *`, [organizacionId || null, empresaId, cli.customerId, correo])
    return fila
  })
}

// ---------------------------------------------------------------------------
// El enlace para registrar la tarjeta (de un solo uso; con o sin factura)
// ---------------------------------------------------------------------------
export async function crearEnlaceTarjeta({ organizacionId, empresaId, cobroId = null }) {
  const { rows: [e] } = await pool.query('SELECT es_principal FROM empresa WHERE id = $1::uuid', [empresaId])
  if (!e) throw new pf.ErrorPago('No existe esa empresa.', 404)
  if (!disponiblePara(e.es_principal)) throw new pf.ErrorPago(`No se puede crear el enlace: ${POR_QUE_NO()}.`, 409)
  if (!await hayConstancia()) throw new pf.ErrorPago('Falta aplicar la migración 2026-12-23_tarjeta_autorizacion.sql.', 503)
  const token = randomBytes(24).toString('base64url')
  const { rows: [f] } = await pool.query(
    `INSERT INTO flow_inscripcion (organizacion_id, empresa_id, cobro_id, token_hash, vence_at)
     VALUES ($1::uuid, $2::uuid, $3::uuid, $4, now() + ($5 || ' days')::interval)
     RETURNING id, to_char(vence_at AT TIME ZONE 'America/Santiago', 'YYYY-MM-DD') AS vence`,
    [organizacionId || null, empresaId, cobroId, hashDe(token), String(VIGENCIA_ENLACE_DIAS)])
  return { id: f.id, url: urlEnlaceTarjeta(token), vence: f.vence }
}

/** Página pública /pago del front con lo justo para mostrar. */
const paginaPago = (q) => `${pf.FRONT}/pago?${new URLSearchParams({ tarjeta: '1', ...q })}`

const recortar = (t, n) => (t ? String(t).slice(0, n) : null)

/**
 * El cliente abrió el enlace del correo. Devuelve a dónde mandarlo: a la página
 * de Flow para poner la tarjeta, o a /pago con el motivo si no corresponde.
 * `desde`: { ip, agente } de quien lo abrió, para la constancia (punto 72).
 */
export async function abrirEnlaceTarjeta(token, { api = flowApi, desde = {} } = {}) {
  if (!token || String(token).length > 100) return paginaPago({ estado: 'desconocido' })
  const { rows: [i] } = await pool.query(
    `SELECT i.*, (i.vence_at < now()) AS vencida FROM flow_inscripcion i WHERE i.token_hash = $1`, [hashDe(token)])
  if (!i) return paginaPago({ estado: 'desconocido' })
  if (i.estado === 'usada') return paginaPago({ estado: 'enlace_usado' })
  if (i.vencida) return paginaPago({ estado: 'enlace_vencido' })

  // El correo salió con el cobro con tarjeta prendido y después se apagó.
  const { rows: [e] } = await pool.query('SELECT es_principal FROM empresa WHERE id = $1::uuid', [i.empresa_id])
  if (!disponiblePara(e?.es_principal)) return paginaPago({ estado: 'no_disponible' })
  const { rows: [fc] } = await pool.query(
    `SELECT estado, tarjeta_ultimos FROM flow_cliente WHERE empresa_id = $1::uuid AND organizacion_id IS NOT DISTINCT FROM $2::uuid`,
    [i.empresa_id, i.organizacion_id])
  // Ya tiene tarjeta: no se le pide otra. Para cambiarla está «Mi tarjeta».
  if (fc?.estado === 'inscrita') return paginaPago({ estado: 'tarjeta_inscrita', ultimos: fc.tarjeta_ultimos || '' })

  return mandarAFlow(i, { api, desde })
}

/** Abre la página de Flow para esta inscripción y deja la constancia de qué se autorizó. */
async function mandarAFlow(i, { api, desde }) {
  const cli = await asegurarCliente({ organizacionId: i.organizacion_id, empresaId: i.empresa_id }, { api })
  const ins = await api.iniciarInscripcion({ customerId: cli.customer_id, urlRetorno: urlRetornoTarjeta() })
  await pool.query(
    `UPDATE flow_inscripcion SET flow_token = $2, estado = 'en_flow', updated_at = now(),
            autorizacion_version = $3, autorizacion_texto = $4, autorizacion_ip = $5, autorizacion_agente = $6, autorizacion_at = now()
      WHERE id = $1::uuid`,
    [i.id, ins.token, VERSION_AUTORIZACION, TEXTO_AUTORIZACION, recortar(desde.ip, 64), recortar(desde.agente, 300)])
  return ins.enlace
}

/**
 * Cambiar de tarjeta (o registrarla sin una factura de por medio) desde «Mi
 * tarjeta» (punto 07). La anterior sigue valiendo hasta que Flow confirme la
 * nueva: si el cliente se arrepiente a mitad de camino, no queda sin tarjeta.
 */
export async function iniciarCambio({ organizacionId, empresaId }, { api = flowApi, desde = {} } = {}) {
  const enlace = await crearEnlaceTarjeta({ organizacionId, empresaId })
  const { rows: [i] } = await pool.query(`UPDATE flow_inscripcion SET tipo = 'cambio' WHERE id = $1::uuid RETURNING *`, [enlace.id])
  return mandarAFlow(i, { api, desde })
}

/**
 * ¿La tarjeta que volvió de Flow es del cliente de esta inscripción? (punto 71).
 * Si Flow no dice de quién es, se le pregunta por nuestro cliente y tiene que
 * tener esa misma tarjeta. Ante la duda, no.
 */
async function esDelCliente(r, customerId, api) {
  if (!customerId) return false
  if (r.customerId) return r.customerId === customerId
  try {
    const c = await api.obtenerCliente(customerId)
    return Boolean(c.tarjetaUltimos) && c.tarjetaUltimos === r.tarjetaUltimos
  } catch { return false }
}

/**
 * Vuelta desde Flow (url_return, con su token). Si la tarjeta quedó, se guarda.
 * NO se cobra nada: eso lo pide una persona (23-12-2026).
 */
export async function retornoTarjeta(flowToken, { api = flowApi } = {}) {
  if (!flowToken || String(flowToken).length > 120) return paginaPago({ estado: 'desconocido' })
  const { rows: [i] } = await pool.query('SELECT * FROM flow_inscripcion WHERE flow_token = $1', [String(flowToken)])
  if (!i) return paginaPago({ estado: 'desconocido' })
  if (i.estado === 'usada') return paginaPago({ estado: 'enlace_usado' })

  const r = await api.estadoInscripcion(String(flowToken))
  if (!r.inscrita) {
    // Puede volver a intentarlo con el mismo enlace.
    await pool.query(`UPDATE flow_inscripcion SET estado = 'abierta', resultado = 'no se inscribió la tarjeta', updated_at = now() WHERE id = $1::uuid`, [i.id])
    return paginaPago({ estado: 'tarjeta_no_inscrita' })
  }
  const { rows: [fc] } = await pool.query(
    `SELECT fc.customer_id, fc.estado, fc.tarjeta_ultimos, e.es_principal FROM flow_cliente fc JOIN empresa e ON e.id = fc.empresa_id
      WHERE fc.empresa_id = $1::uuid AND fc.organizacion_id IS NOT DISTINCT FROM $2::uuid`, [i.empresa_id, i.organizacion_id])
  const anotar = registrarComo({ nombre: 'Cliente (página de Flow)', organizacionId: i.organizacion_id })
  if (!await esDelCliente(r, fc?.customer_id, api)) {
    await pool.query(`UPDATE flow_inscripcion SET estado = 'fallida', resultado = 'la tarjeta es de otro cliente de Flow: no se guardó ni se cobró', updated_at = now() WHERE id = $1::uuid`, [i.id])
    await anotar({ modulo: 'cobros', accion: 'tarjeta_inscrita', entidad: 'empresa', entidadId: i.empresa_id, resultado: 'error',
      descripcion: 'Volvió de Flow una tarjeta que no es de este cliente: no se guardó ni se cobró. Revisar en Flow.' })
    return paginaPago({ estado: 'error' })
  }
  await pool.query(
    `UPDATE flow_cliente SET estado = 'inscrita', tarjeta_tipo = $3, tarjeta_ultimos = $4, inscrita_at = now(),
            baja_at = NULL, baja_por = NULL, updated_at = now()
      WHERE empresa_id = $1::uuid AND organizacion_id IS NOT DISTINCT FROM $2::uuid`,
    [i.empresa_id, i.organizacion_id, r.tarjetaTipo, r.tarjetaUltimos])
  const { rowCount } = await pool.query(
    `UPDATE flow_inscripcion SET estado = 'usada', usada_at = now(), resultado = 'tarjeta inscrita', updated_at = now()
      WHERE id = $1::uuid AND estado <> 'usada'`, [i.id])
  if (!rowCount) return paginaPago({ estado: 'enlace_usado' })
  const cambio = fc.estado === 'inscrita'
  await anotar({ modulo: 'cobros', accion: cambio ? 'tarjeta_cambiada' : 'tarjeta_inscrita', entidad: 'empresa', entidadId: i.empresa_id,
    descripcion: cambio
      ? `El cliente cambió su tarjeta: de la terminada en ${fc.tarjeta_ultimos || '?'} a la terminada en ${r.tarjetaUltimos || '?'}.`
      : `El cliente registró su tarjeta terminada en ${r.tarjetaUltimos || '?'} . No se le cobró nada.`,
    detalle: { autorizacion: i.autorizacion_version || null, ip: i.autorizacion_ip || null, inscripcion: i.id } })

  return paginaPago({ estado: cambio ? 'tarjeta_cambiada' : 'tarjeta_inscrita', ultimos: r.tarjetaUltimos || '' })
}

// ---------------------------------------------------------------------------
// EL PEDIDO DE COBRO · 23-12-2026
// ---------------------------------------------------------------------------
const MAX_PEDIDOS = 200
/**
 * Pide cobrar estas facturas a la tarjeta de sus clientes dentro de `espera` días
 * (1 o 2). No cobra nada: deja el pedido programado.
 *
 * @param cobros [{ cobroId, monto, revisado }]
 *   monto    = lo que se vio en pantalla. Si no es lo que debe ahora, no se programa.
 *   revisado = true si una persona vio los avisos de esa factura (deuda antigua,
 *              más del doble de lo habitual…). Sin eso, una con avisos no pasa.
 * @returns {{ dia, programadas: [...], fuera: [{ empresa, folio, motivo }] }}
 */
export async function pedirCobros({ organizacionId, cobros, espera, usuario = null, hoy = hoyChile() }, { leerSenales = pf.senalesDePago } = {}) {
  if (!cargoEncendido()) throw new pf.ErrorPago(`No se programó nada: ${POR_QUE_NO()}.`, 409)
  if (!await hayConstancia()) throw new pf.ErrorPago('Falta aplicar la migración 2026-12-23_tarjeta_autorizacion.sql.', 503)
  const pedidos = [...new Map((Array.isArray(cobros) ? cobros : []).map((p) => [p?.cobroId, p])).values()]
  if (!pedidos.length) throw new pf.ErrorPago('Elige al menos una factura.')
  if (pedidos.length > MAX_PEDIDOS) throw new pf.ErrorPago(`Son demasiadas facturas de una vez (máximo ${MAX_PEDIDOS}).`)
  let senales
  try { senales = await leerSenales(organizacionId) } catch (e) {
    console.error('❌ [CARGO TARJETA] Pedido sin revisar pagos:', e.message)
    throw new pf.ErrorPago('No se pudo revisar quién ya pagó, así que no se programó nada. Intenta de nuevo.', 503)
  }

  const dia = sumarDias(hoy, esperaDe(espera))
  const r = { dia, programadas: [], fuera: [] }
  for (const p of pedidos) {
    const f = await cobroConDatos(p.cobroId, organizacionId)
    const fuera = (motivo) => r.fuera.push({ cobroId: p.cobroId, empresa: f?.empresa || null, folio: f?.folio || null, motivo })
    if (!f) { fuera('no existe esa factura'); continue }
    if (!disponiblePara(f.esPrincipal)) { fuera(POR_QUE_NO()); continue }
    const c = entradaDeFila(f, senales)
    const d = decidirCargo(c, hoy, { topeAbsoluto: tope() })
    if (d.accion === 'cobrar' || (d.accion === 'esperar' && c.solicitud)) { fuera(`ya está pedida: ${d.motivo}`); continue }
    if (d.accion !== 'pedir' && !d.detener) { fuera(d.motivo); continue }
    const monto = Math.round(c.saldo)
    if (Math.round(Number(p.monto) || 0) !== monto) { fuera(`el monto cambió: ahora debe ${pesos(monto)}. Revísalo y pídelo de nuevo`); continue }
    const avisos = avisosDeCargo(c, hoy)
    if (avisos.length && p.revisado !== true) { fuera(`hay que revisarla antes: ${avisos.join('; ')}`); continue }

    const nueva = await enTransaccion(async (cx) => {
      await cx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`cobro:${p.cobroId}`])
      // Un pedido que ya no servía (cambió el saldo) se reemplaza por este.
      if (d.detener) {
        await cx.query(
          `UPDATE cargo_solicitud SET estado = 'detenida', motivo = $2, cerrada_por = $3, updated_at = now() WHERE id = $1::uuid AND estado = 'programada'`,
          [c.solicitud.id, d.motivo, usuario?.nombre || null])
      }
      const { rows: [n] } = await cx.query(
        `INSERT INTO cargo_solicitud (organizacion_id, empresa_id, cobro_id, monto, cobrar_el, pedida_por)
         VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5::date, $6)
         ON CONFLICT DO NOTHING RETURNING id`,
        [organizacionId || null, c.empresaId, p.cobroId, monto, dia, usuario?.nombre || null])
      return n || null
    })
    if (!nueva) { fuera('otra persona la acaba de pedir'); continue }
    r.programadas.push({ solicitudId: nueva.id, cobroId: p.cobroId, empresa: c.empresa, folio: c.folio, monto })
  }
  return r
}

/** Quita un pedido antes de su día. Si ya salió hacia Flow, no se puede. */
export async function cancelarCobro({ organizacionId, solicitudId, usuario = null }) {
  if (!await hayConstancia()) throw new pf.ErrorPago('No existe ese pedido.', 404)
  const { rows: [s] } = await pool.query(
    `SELECT s.cobro_id, s.empresa_id, s.monto::float8 AS monto, e.razon_social AS empresa, TRIM(cm.folio) AS folio, s.avisada_at IS NOT NULL AS avisada
       FROM cargo_solicitud s JOIN empresa e ON e.id = s.empresa_id JOIN cobro_mensual cm ON cm.id = s.cobro_id
      WHERE s.id = $1::uuid AND s.organizacion_id IS NOT DISTINCT FROM $2::uuid`, [solicitudId, organizacionId || null])
  if (!s) throw new pf.ErrorPago('No existe ese pedido.', 404)
  await enTransaccion(async (cx) => {
    // El mismo candado con que se reserva el cargo: o se cancela, o se cobra.
    await cx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`cobro:${s.cobro_id}`])
    const { rows: [vivo] } = await cx.query(
      `SELECT 1 FROM cargo_tarjeta WHERE solicitud_id = $1::uuid AND estado IN ('creando', 'dudoso', 'pagado') LIMIT 1`, [solicitudId])
    if (vivo) throw new pf.ErrorPago('Ese cobro ya se mandó a Flow: no alcanzó a cancelarse.', 409)
    const { rowCount } = await cx.query(
      `UPDATE cargo_solicitud SET estado = 'cancelada', motivo = 'la canceló el equipo', cerrada_por = $2, updated_at = now()
        WHERE id = $1::uuid AND estado = 'programada'`, [solicitudId, usuario?.nombre || null])
    if (!rowCount) throw new pf.ErrorPago('Ese pedido ya no estaba programado.', 409)
  })
  return { ok: true, empresa: s.empresa, folio: s.folio, monto: s.monto, avisada: s.avisada }
}

/** El pedido dejó de corresponder (ya pagó, cambió el saldo, se venció): se cierra sin cobrar. */
const detenerPedido = (id, motivo) => pool.query(
  `UPDATE cargo_solicitud SET estado = 'detenida', motivo = $2, cerrada_por = 'Automático', updated_at = now()
    WHERE id = $1::uuid AND estado = 'programada'`, [id, motivo])

// ---------------------------------------------------------------------------
// El cargo de UNA factura
// ---------------------------------------------------------------------------
const estadoCargoDe = (estadoFlow) => (estadoFlow === 'pagado' ? 'pagado'
  : estadoFlow === 'rechazado' || estadoFlow === 'anulado' ? 'rechazado' : 'dudoso')

async function anotarResultado(cargoId, { estado, errorCodigo = null, errorMensaje = null }) {
  await pool.query(
    `UPDATE cargo_tarjeta SET estado = $2, error_codigo = $3, error_mensaje = $4, updated_at = now() WHERE id = $1::uuid`,
    [cargoId, estado, errorCodigo, errorMensaje])
  // El pedido se cierra al cobrarse o al segundo rechazo. Con uno solo sigue
  // programado: viene el reintento, y todavía se puede cancelar.
  await pool.query(
    `UPDATE cargo_solicitud s SET estado = CASE WHEN t.estado = 'pagado' THEN 'cobrada' ELSE 'rechazada' END, motivo = t.error_mensaje, updated_at = now()
       FROM cargo_tarjeta t
      WHERE t.id = $1::uuid AND s.id = t.solicitud_id AND s.estado = 'programada'
        AND (t.estado = 'pagado' OR (t.estado IN ('rechazado', 'error') AND t.vuelta >= $2))`, [cargoId, VUELTAS])
}

/**
 * Lo que dijo Flow de la orden: al pago (pago_flow) y al intento (cargo_tarjeta).
 * Por acá pasa TODO resultado (el cargo, el reintento y los que se aclaran
 * después), así que acá se le escribe al cliente (puntos 38 y 39).
 */
async function aplicarRespuesta({ cargoId, orden, monto, organizacionId }, r) {
  await pf.registrarDesdeFlow({ ...r, commerceOrder: orden, monto: r.monto ?? monto }, { organizacionId })
  const estado = estadoCargoDe(r.estado)
  await anotarResultado(cargoId, { estado, errorCodigo: r.errorCodigo || null, errorMensaje: r.errorMensaje || null })
  if (estado !== 'dudoso') await (await import('./tarjetaCorreos.js')).avisarCargo(cargoId)
  return estado
}

/**
 * Cobra a la tarjeta el saldo de una factura YA PEDIDA y cuyo día llegó. Vuelve a
 * decidir TODO justo antes: entre el pedido y hoy el cliente pudo pagar, o alguien
 * pudo cancelar.
 * Devuelve { estado: 'pagado'|'rechazado'|'dudoso'|'error'|'saltado', motivo, monto, asunto }.
 */
export async function cobrarCobro({ organizacionId, cobroId, hoy = hoyChile(), senales = null }, { api = flowApi, leerSenales = pf.senalesDePago, permitido = disponiblePara } = {}) {
  const f = await cobroConDatos(cobroId, organizacionId)
  if (!f) throw new pf.ErrorPago('No existe esa factura.', 404)
  // La corrida pasa las señales que acaba de leer; los demás las leen acá. Si no
  // se pueden leer, NO se cobra: no se sabe si el cliente ya pagó.
  let vistas = senales
  if (!vistas) {
    try { vistas = await leerSenales(organizacionId) } catch (e) {
      console.error('❌ [CARGO TARJETA] No se pudo revisar si ya pagó:', e.message)
      return { estado: 'saltado', motivo: 'no se pudo revisar si ya pagó por otra vía: no se cobró' }
    }
  }
  const c = entradaDeFila(f, vistas)
  if (!permitido(f.esPrincipal)) return { estado: 'saltado', motivo: POR_QUE_NO() }
  const d = decidirCargo(c, hoy, { topeAbsoluto: tope() })
  if (d.accion !== 'cobrar') return { estado: 'saltado', motivo: d.motivo }
  if (!f.customerId) return { estado: 'saltado', motivo: 'no tiene tarjeta registrada' }

  const monto = Math.round(c.saldo)
  const asunto = `Factura N° ${c.folio}${c.periodo ? ` · ${c.periodo}` : ''} · ${c.empresa}`.slice(0, 250)

  // Se reserva el cargo ANTES de llamar a Flow, con el candado del cobro (el
  // mismo que usan el enlace de pago de la factura y la cancelación del pedido).
  let orden = null
  const cargoId = await enTransaccion(async (cx) => {
    await cx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`cobro:${cobroId}`])
    const { rows: [pedido] } = await cx.query(
      `SELECT pedida_por FROM cargo_solicitud WHERE id = $1::uuid AND estado = 'programada' AND monto = $2 FOR UPDATE`, [c.solicitud.id, monto])
    if (!pedido) return null
    const { rows: [vivo] } = await cx.query(
      `SELECT 1 FROM cargo_tarjeta WHERE cobro_id = $1::uuid AND estado IN ('pagado', 'creando', 'dudoso') LIMIT 1`, [cobroId])
    if (vivo) return null
    const { rows: [pagado] } = await cx.query(
      `SELECT 1 FROM pago_flow WHERE cobro_id = $1::uuid AND estado = 'pagado' AND revision = 'por_revisar' LIMIT 1`, [cobroId])
    if (pagado) return null
    const { rows: [{ intento }] } = await cx.query('SELECT (COALESCE(max(intento), 0) + 1)::int AS intento FROM cargo_tarjeta WHERE cobro_id = $1::uuid', [cobroId])
    orden = ordenDeCargo(cobroId, intento)
    const { rows: [nuevo] } = await cx.query(
      `INSERT INTO cargo_tarjeta (organizacion_id, empresa_id, cobro_id, intento, commerce_order, monto, origen, creado_por, solicitud_id, vuelta)
       VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, 'automatico', $7, $8::uuid, $9)
       ON CONFLICT DO NOTHING RETURNING id`,
      [organizacionId || null, c.empresaId, cobroId, intento, orden, monto, pedido.pedida_por, c.solicitud.id, d.vuelta])
    if (!nuevo) return null
    const { rows: [p] } = await cx.query(
      `INSERT INTO pago_flow (organizacion_id, commerce_order, origen, cobro_id, empresa_id, asunto, monto, email, estado)
       VALUES ($1::uuid, $2, 'tarjeta', $3::uuid, $4::uuid, $5, $6, $7, 'pendiente')
       ON CONFLICT (commerce_order) DO NOTHING RETURNING id`,
      [organizacionId || null, orden, cobroId, c.empresaId, asunto, monto, f.tarjetaEmail || null])
    if (p) await cx.query('UPDATE cargo_tarjeta SET pago_flow_id = $2 WHERE id = $1::uuid', [nuevo.id, p.id])
    return nuevo.id
  })
  if (!cargoId) return { estado: 'saltado', motivo: 'el pedido ya no está programado, o la factura tiene otro cargo o pago en curso' }

  let r
  try {
    r = await api.cobrarTarjeta({ customerId: f.customerId, monto, asunto, commerceOrder: orden })
  } catch (e) {
    // Un rechazo de negocio (4xx) es seguro: no se cobró.
    if (e instanceof ErrorFlow && e.status && e.status < 500) {
      await anotarResultado(cargoId, { estado: 'error', errorCodigo: e.codigo ? String(e.codigo) : null, errorMensaje: e.message })
      return { estado: 'error', motivo: e.message, monto, asunto }
    }
    // Timeout o caída: ¿se cobró o no? Se pregunta por la orden; nunca se reintenta a ciegas.
    try {
      r = await api.estadoPorOrden(orden)
    } catch (e2) {
      if (e2 instanceof ErrorFlow && e2.status && e2.status < 500) {
        await anotarResultado(cargoId, { estado: 'error', errorMensaje: `Flow no registra la orden: ${e.message}` })
        return { estado: 'error', motivo: e.message, monto, asunto }
      }
      await anotarResultado(cargoId, { estado: 'dudoso', errorMensaje: `Sin respuesta de Flow: ${e.message}` })
      return { estado: 'dudoso', motivo: 'Flow no respondió; se confirma en la próxima pasada', monto, asunto }
    }
  }
  const estado = await aplicarRespuesta({ cargoId, orden, monto, organizacionId }, r)
  return { estado, motivo: r.errorMensaje || null, monto, asunto, orden }
}

/** Los cargos que quedaron sin saber (servidor caído, Flow sin responder). */
export async function resolverDudosos(organizacionId, { api = flowApi } = {}) {
  const { rows } = await pool.query(
    `SELECT id, commerce_order, monto FROM cargo_tarjeta
      WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid AND estado IN ('creando', 'dudoso')
        AND updated_at < now() - interval '2 minutes'`, [organizacionId || null])
  const r = { resueltos: 0, siguen: 0 }
  for (const x of rows) {
    try {
      const p = await api.estadoPorOrden(x.commerce_order)
      if (p.estado === 'pendiente') { r.siguen++; continue }
      await aplicarRespuesta({ cargoId: x.id, orden: x.commerce_order, monto: Number(x.monto), organizacionId }, p)
      r.resueltos++
    } catch (e) {
      if (e instanceof ErrorFlow && e.status && e.status < 500) {
        await anotarResultado(x.id, { estado: 'error', errorMensaje: 'Flow no registra la orden: no se cobró' })
        r.resueltos++
      } else r.siguen++
    }
  }
  return r
}

// ---------------------------------------------------------------------------
// Vista previa y corrida del día
// ---------------------------------------------------------------------------
/**
 * Las facturas de quienes tienen la tarjeta guardada: cuáles se pueden pedir,
 * cuáles ya están pedidas y para cuándo, y cuáles quedan fuera y por qué (RQ-47).
 */
export async function vistaPrevia({ organizacionId, hoy = hoyChile(), soloPrincipal = modoPrueba(), senales = null }) {
  if (!await hayConstancia()) return []
  const { rows } = await pool.query(
    `${SQL_COBROS}
      WHERE cm.organizacion_id IS NOT DISTINCT FROM $1::uuid
        AND fc.estado = 'inscrita'
        AND (cm.estado IN ('POR_EMITIR', 'PENDIENTE_PAGO')
             -- Una que se pagó o se anuló con el cobro ya pedido: hay que cerrar el pedido.
             OR EXISTS (SELECT 1 FROM cargo_solicitud s WHERE s.cobro_id = cm.id AND s.estado = 'programada'))
        AND ($2::boolean IS NOT TRUE OR e.es_principal)
      ORDER BY e.razon_social, cm.periodo`, [organizacionId || null, soloPrincipal])
  if (!rows.length) return []
  const vistas = senales || await pf.senalesDePago(organizacionId)
  return rows.map((f) => {
    const c = entradaDeFila(f, vistas)
    return { cobroId: c.cobroId, empresaId: c.empresaId, empresa: c.empresa, folio: c.folio, periodo: c.periodo,
             vence: c.vence, esPrincipal: Boolean(f.esPrincipal), monto: Math.round(c.saldo), ultimos: c.tarjeta.ultimos,
             avisos: avisosDeCargo(c, hoy), solicitud: c.solicitud, ...decidirCargo(c, hoy, { topeAbsoluto: tope() }) }
  })
}

/** La marca «Tarjeta ···1234» de las facturas por cobrar, por cobro (punto 45). Apagado, ninguna. */
export async function marcas({ organizacionId, hoy = hoyChile() }) {
  if (!cargoEncendido()) return {}
  return Object.fromEntries((await vistaPrevia({ organizacionId, hoy })).map((v) => [v.cobroId, marcaDeTarjeta(v, hoy)]))
}

/** ¿Se leyó el banco hace poco? Si hay cuentas con robot y no, no se cobra. */
export async function bancoAlDia(organizacionId, ahora = new Date()) {
  const { rows } = await pool.query(
    `SELECT c.banco, c.ultima_sincronizacion, c.ultimo_resultado
       FROM cuenta_bancaria c JOIN empresa e ON e.id = c.empresa_id
      WHERE e.es_principal AND c.activo AND e.organizacion_id IS NOT DISTINCT FROM $1::uuid`, [organizacionId || null])
  const conRobot = rows.filter((c) => bancoConRobot(c.banco))
  if (!conRobot.length) return { alDia: true, motivo: 'sin cuentas con lectura automática' }
  const ok = conRobot.filter((c) => c.ultima_sincronizacion && !/^Error/.test(String(c.ultimo_resultado || ''))
    && (ahora - new Date(c.ultima_sincronizacion)) / 36e5 <= HORAS_BANCO)
  return ok.length ? { alDia: true } : { alDia: false, motivo: `el banco no se lee hace más de ${HORAS_BANCO} horas` }
}

/** Toma la corrida del día. Si ya corrió (o está corriendo), devuelve null. */
async function tomarCorrida(organizacionId, hoy) {
  const { rows: [f] } = await pool.query(
    `INSERT INTO cargo_corrida (organizacion_id, dia) VALUES ($1::uuid, $2::date)
     ON CONFLICT (organizacion_id, dia) DO UPDATE SET estado = 'corriendo', updated_at = now()
        WHERE cargo_corrida.estado = 'fallida'
           -- El servidor se reinició a mitad de camino: otra pasada la termina. Cada
           -- factura tiene su intento reservado, así que lo ya cobrado no se repite.
           OR (cargo_corrida.estado = 'corriendo' AND cargo_corrida.updated_at < now() - interval '1 hour')
     RETURNING id`, [organizacionId, hoy])
  return f?.id || null
}
const cerrarCorrida = (id, estado, resultado) => pool.query(
  `UPDATE cargo_corrida SET estado = $2, resultado = $3::jsonb, updated_at = now() WHERE id = $1::uuid`,
  [id, estado, JSON.stringify(resultado)])

/**
 * La corrida del día. Nunca lanza (es una tarea programada). Dependencias
 * cambiables para las pruebas.
 */
export async function corridaDelDia({
  organizacionId, hoy = hoyChile(), api = flowApi,
  sincronizar = pf.sincronizar, banco = bancoAlDia, leerSenales = pf.senalesDePago,
  avisar = async () => {}, encendido = cargoEncendido(), soloPrincipal = modoPrueba(), limite = limiteDiario(),
} = {}) {
  if (!encendido) return { omitida: 'cobro con tarjeta apagado (FLOW_CARGO_AUTOMATICO)' }
  if (!api.flowConfigurado()) return { omitida: 'Flow no está configurado' }
  if (!await hayConstancia()) return { omitida: 'falta la migración 2026-12-23_tarjeta_autorizacion.sql' }
  if (!organizacionId) return { omitida: 'sin organización' }
  const corrida = await tomarCorrida(organizacionId, hoy)
  if (!corrida) {
    // Las pasadas de las 12:00 y 15:00 no cobran, pero sí aclaran los cargos que
    // quedaron sin confirmar: antes esperaban hasta el día siguiente (23-12-2026).
    const dudososResueltos = await resolverDudosos(organizacionId, { api }).catch(() => null)
    const dobles = await revisarDobles(organizacionId, { avisar }).catch(() => null)
    return { omitida: 'ya corrió hoy', dudososResueltos, dobles }
  }

  const r = { dia: hoy, cobrados: [], rechazados: [], dudosos: [], revisar: [], cerrados: [], esperan: 0, porLimite: 0 }
  try {
    // 1. Lo último de Flow: quien pagó anoche no puede recibir el cargo.
    try {
      await sincronizar({ organizacionId, desde: sumarDias(hoy, -6), hasta: hoy })
    } catch (e) {
      await cerrarCorrida(corrida, 'fallida', { motivo: `no se pudieron traer los pagos de Flow: ${e.message}` })
      await avisar({ prioridad: 'alta', titulo: 'Hoy no se cobró a las tarjetas', descripcion: `No se pudieron traer los pagos de Flow (${e.message}). Se reintenta en la próxima pasada.` })
      return { fallida: e.message }
    }
    // 2. El banco al día: una transferencia de anoche tiene que verse antes.
    const b = await banco(organizacionId)
    if (!b.alDia) {
      await cerrarCorrida(corrida, 'fallida', { motivo: b.motivo })
      await avisar({ prioridad: 'alta', titulo: 'Hoy no se cobró a las tarjetas', descripcion: `${b.motivo}. Actualiza el banco en Bancos › Cuentas; se reintenta en la próxima pasada.` })
      return { fallida: b.motivo }
    }
    // 3. Los cargos que quedaron sin saber, antes de cobrar nada nuevo.
    r.dudososResueltos = await resolverDudosos(organizacionId, { api })

    // 4. A cobrar.
    let hechos = 0
    // Quién ya pagó, leído recién. Si falla, se corta acá: la corrida queda fallida.
    let senales
    try { senales = await leerSenales(organizacionId) } catch (e) {
      await cerrarCorrida(corrida, 'fallida', { motivo: `no se pudo revisar quién ya pagó: ${e.message}` })
      await avisar({ prioridad: 'alta', titulo: 'Hoy no se cobró a las tarjetas', descripcion: 'No se pudo revisar quién ya pagó por otra vía. Se reintenta en la próxima pasada.' })
      return { fallida: e.message }
    }
    for (const v of await vistaPrevia({ organizacionId, hoy, soloPrincipal, senales })) {
      if (!v.solicitud) continue   // nadie pidió cobrarla
      if (v.accion === 'saltar' || v.detener) {
        await detenerPedido(v.solicitud.id, v.motivo)
        r.cerrados.push({ empresa: v.empresa, folio: v.folio, monto: Number(v.solicitud.monto), motivo: v.motivo })
        continue
      }
      if (v.accion === 'revisar') {
        // Solo si le toca hoy: antes de su día todavía se puede aclarar solo.
        if (hoy >= v.solicitud.dia) r.revisar.push({ empresa: v.empresa, folio: v.folio, motivo: v.motivo })
        else r.esperan++
        continue
      }
      if (v.accion !== 'cobrar') { r.esperan++; continue }
      if (hechos >= limite) { r.porLimite++; continue }
      hechos++
      const x = await cobrarCobro({ organizacionId, cobroId: v.cobroId, hoy, senales }, { api, permitido: (principal) => !soloPrincipal || principal })
      const linea = { empresa: v.empresa, folio: v.folio, monto: x.monto ?? v.monto, motivo: x.motivo || null }
      if (x.estado === 'pagado') r.cobrados.push(linea)
      else if (x.estado === 'rechazado' || x.estado === 'error') r.rechazados.push(linea)
      else if (x.estado === 'dudoso') r.dudosos.push(linea)
      else r.revisar.push({ empresa: v.empresa, folio: v.folio, motivo: x.motivo })
    }
    await cerrarCorrida(corrida, 'hecha', r)
    // Los cargos de los días anteriores a los que después les llegó otro pago.
    r.dobles = await revisarDobles(organizacionId, { avisar }).catch((e) => { console.warn('⚠️ [CARGO TARJETA] Sin revisar dobles:', e.message); return null })

    if (r.cobrados.length || r.rechazados.length || r.dudosos.length || r.revisar.length || r.cerrados.length || r.porLimite) {
      const total = r.cobrados.reduce((s, x) => s + (Number(x.monto) || 0), 0)
      await avisar({
        prioridad: r.rechazados.length || r.dudosos.length ? 'alta' : 'media',
        titulo: `Cargo a tarjetas: ${r.cobrados.length} cobrado(s) por ${pesos(total)}`,
        descripcion: [
          r.cobrados.length ? `Esperan tu visto bueno en Pagos por aprobar.` : null,
          r.rechazados.length ? `Rechazados (${r.rechazados.length}): ${r.rechazados.map((x) => `${x.empresa} (${x.motivo || 'rechazo'})`).join(', ')}.` : null,
          r.dudosos.length ? `Sin confirmar (${r.dudosos.length}): se revisan solos en la próxima pasada.` : null,
          r.revisar.length ? `Para revisar (${r.revisar.length}): ${r.revisar.map((x) => `${x.empresa}: ${x.motivo}`).join('; ')}.` : null,
          r.cerrados.length ? `Pedidos que no se cobraron (${r.cerrados.length}): ${r.cerrados.map((x) => `${x.empresa}: ${x.motivo}`).join('; ')}.` : null,
          r.porLimite ? `${r.porLimite} quedaron para mañana por el límite diario.` : null,
        ].filter(Boolean).join(' '),
      })
    }
    return r
  } catch (e) {
    console.error('❌ [CARGO TARJETA] La corrida falló:', e.message)
    await cerrarCorrida(corrida, 'fallida', { ...r, error: e.message }).catch(() => {})
    await avisar({ prioridad: 'critica', titulo: 'El cargo a tarjetas falló', descripcion: e.message }).catch(() => {})
    return { ...r, error: e.message }
  }
}

/**
 * ¿Corrió hoy la pasada? (punto 90). La corrida avisa cuando falla, pero no cuando
 * ni siquiera partió: servidor caído a las 09:00, cobro apagado con pedidos
 * pendientes, Flow sin claves o un reinicio a mitad de camino.
 * Si había cobros pedidos para hoy, avisa UNA vez y deja el día como fallido: así
 * la próxima pasada lo toma y ningún otro servidor repite el aviso. No cobra nada.
 */
export async function vigilarPasada({ organizacionId, hoy = hoyChile(), hora, avisar = async () => {}, encendido = cargoEncendido(), conFlow = flowApi.flowConfigurado() }) {
  if (!organizacionId || hora < HORA_CARGO || !await hayConstancia()) return { pedidos: 0 }
  // Lo que le tocaba hoy: pedidos cuyo día llegó, sin contar los que esperan su reintento.
  const { rows: [p] } = await pool.query(
    `SELECT count(*)::int AS n, COALESCE(sum(s.monto), 0)::float8 AS total
       FROM cargo_solicitud s
      WHERE s.organizacion_id = $1::uuid AND s.estado = 'programada' AND s.cobrar_el <= $2::date
        AND NOT EXISTS (SELECT 1 FROM cargo_tarjeta t WHERE t.solicitud_id = s.id
                           AND (t.created_at AT TIME ZONE 'America/Santiago')::date + $3::int > $2::date)`,
    [organizacionId, hoy, REINTENTO_DIAS])
  if (!p.n) return { pedidos: 0 }

  const motivo = !encendido ? 'el cobro con tarjeta está apagado'
    : !conFlow ? 'faltan las claves de Flow en el servidor' : 'el servidor estaba detenido o se reinició a esa hora'
  const { rowCount } = await pool.query(
    `INSERT INTO cargo_corrida (organizacion_id, dia, estado, resultado) VALUES ($1::uuid, $2::date, 'fallida', $3::jsonb)
     ON CONFLICT (organizacion_id, dia) DO UPDATE SET estado = 'fallida', resultado = EXCLUDED.resultado, updated_at = now()
        WHERE cargo_corrida.estado = 'corriendo' AND cargo_corrida.updated_at < now() - interval '1 hour'`,
    [organizacionId, hoy, JSON.stringify({ motivo: `la pasada no corrió: ${motivo}` })])
  if (!rowCount) return { pedidos: p.n, corrio: true }

  const proxima = HORAS_REINTENTO.find((h) => h > hora)
  await avisar({
    prioridad: 'alta', titulo: `${p.n === 1 ? 'No salió 1 cobro con tarjeta pedido' : `No salieron ${p.n} cobros con tarjeta pedidos`} para hoy`,
    descripcion: `Suman ${pesos(p.total)}. La pasada de las ${HORA_CARGO} no corrió: ${motivo}. `
      + (encendido && conFlow ? `Se intenta sola ${proxima ? `hoy a las ${proxima}` : `mañana a las ${HORA_CARGO}`}. ` : 'No se cobrarán hasta que eso se arregle. ')
      + `Un pedido se cierra sin cobrar ${MARGEN_DIAS} días después de su fecha. Puedes verlos o cancelarlos en Bancos › Cobro con tarjeta.`,
  })
  return { pedidos: p.n, avisado: true, motivo }
}

// ---------------------------------------------------------------------------
// ¿Pagó también por otra vía DESPUÉS del cargo? (punto 26)
// ---------------------------------------------------------------------------
const DIAS_DOBLE = 20
/**
 * Compara cada cargo hecho con los otros pagos de la misma factura: otro pago de
 * Flow, otro pago ya aprobado, o una transferencia por revisar del mismo cliente
 * por el mismo monto. Avisa UNA vez por cargo. No mueve ni devuelve plata.
 */
export async function revisarDobles(organizacionId, { avisar = async () => {}, leerBandeja = pf.bandeja } = {}) {
  if (!await hayConstancia()) return { revisados: 0, avisados: [] }
  const { rows } = await pool.query(
    `SELECT t.id, t.cobro_id AS "cobroId", t.empresa_id AS "empresaId", t.monto::float8 AS monto, t.commerce_order AS orden,
            to_char(t.created_at AT TIME ZONE 'America/Santiago', 'YYYY-MM-DD') AS dia, e.razon_social AS empresa, TRIM(cm.folio) AS folio,
            EXISTS (SELECT 1 FROM pago_flow p WHERE p.cobro_id = t.cobro_id AND p.estado = 'pagado' AND p.commerce_order <> t.commerce_order
                      -- Un abono parcial ANTERIOR al cargo no es doble: la tarjeta pagó solo el resto.
                      AND (p.revision = 'por_revisar' OR (p.revision <> 'descartado' AND COALESCE(p.fecha_pago, p.created_at) > t.created_at))) AS "otroFlow",
            EXISTS (SELECT 1 FROM conciliacion_pago k WHERE k.cobro_id = t.cobro_id AND k.pago_flow_id IS DISTINCT FROM t.pago_flow_id
                      AND k.created_at > t.created_at) AS "otroAprobado"
       FROM cargo_tarjeta t JOIN empresa e ON e.id = t.empresa_id JOIN cobro_mensual cm ON cm.id = t.cobro_id
       LEFT JOIN pago_flow propio ON propio.id = t.pago_flow_id
      WHERE t.organizacion_id IS NOT DISTINCT FROM $1::uuid AND t.estado = 'pagado' AND t.doble_avisado_at IS NULL
        AND t.created_at > now() - make_interval(days => $2::int)
        AND propio.revision IS DISTINCT FROM 'descartado'`, [organizacionId || null, DIAS_DOBLE])
  if (!rows.length) return { revisados: 0, avisados: [] }
  const banco = (await leerBandeja(organizacionId)).items.filter((i) => i.origen === 'banco' && !i.contratos)
  const avisados = []
  for (const t of rows) {
    const transferencia = banco.find((i) => i.fecha >= sumarDias(t.dia, -DIAS_ANTES_DE_EMITIR)
      && Math.abs(Math.round(i.monto) - Math.round(t.monto)) <= 1
      && (i.pagadorBanco?.empresaIds || []).includes(t.empresaId))
    const como = t.otroFlow ? 'otro pago de Flow' : t.otroAprobado ? 'otro pago ya aprobado'
      : transferencia ? `una transferencia del ${String(transferencia.fecha).split('-').reverse().join('-')}` : null
    if (!como) continue
    // Se marca antes de avisar: dos servidores no mandan el mismo aviso dos veces.
    const { rowCount } = await pool.query('UPDATE cargo_tarjeta SET doble_avisado_at = now() WHERE id = $1::uuid AND doble_avisado_at IS NULL', [t.id])
    if (!rowCount) continue
    avisados.push({ empresa: t.empresa, folio: t.folio, monto: t.monto, como })
  }
  if (avisados.length) {
    await avisar({
      prioridad: 'alta', titulo: `Posible pago doble: ${avisados.length} factura(s) cobradas a la tarjeta`,
      descripcion: `${avisados.map((a) => `${a.empresa}, factura ${a.folio}, ${pesos(a.monto)}: se cargó a la tarjeta y además hay ${a.como}`).join('; ')}. No apruebes los dos: devuelve uno desde el portal de Flow.`,
    })
  }
  return { revisados: rows.length, avisados }
}

// ---------------------------------------------------------------------------
// Lo que hace el equipo desde la ficha
// ---------------------------------------------------------------------------
/** Las últimas pasadas, para la pantalla. */
export async function ultimasCorridas(organizacionId, limite = 10) {
  const { rows } = await pool.query(
    `SELECT to_char(dia, 'YYYY-MM-DD') AS dia, estado, resultado,
            to_char(updated_at AT TIME ZONE 'America/Santiago', 'YYYY-MM-DD HH24:MI') AS "terminoA"
       FROM cargo_corrida WHERE organizacion_id = $1::uuid ORDER BY dia DESC LIMIT $2`, [organizacionId, limite])
  return rows
}

export async function tarjetas(organizacionId) {
  const { rows } = await pool.query(
    `SELECT fc.empresa_id AS "empresaId", e.razon_social AS empresa, fc.estado, fc.tarjeta_tipo AS tipo,
            fc.tarjeta_ultimos AS ultimos, fc.email,
            to_char(fc.inscrita_at AT TIME ZONE 'America/Santiago', 'YYYY-MM-DD') AS "inscritaEl",
            to_char(fc.pausa_mes, 'YYYY-MM') AS "pausaMes", fc.pausa_motivo AS "pausaMotivo",
            to_char(fc.baja_at AT TIME ZONE 'America/Santiago', 'YYYY-MM-DD') AS "bajaEl", fc.baja_por AS "bajaPor"
       FROM flow_cliente fc JOIN empresa e ON e.id = fc.empresa_id
      WHERE fc.organizacion_id IS NOT DISTINCT FROM $1::uuid
      ORDER BY (fc.estado = 'inscrita') DESC, e.razon_social`, [organizacionId || null])
  return rows
}

/**
 * Los últimos cargos, para la pantalla: qué se cobró, qué rechazó y por qué.
 */
export async function ultimosCargos(organizacionId, limite = 60) {
  if (!await hayConstancia()) return []
  const { rows } = await pool.query(
    `SELECT t.id, t.cobro_id AS "cobroId", t.empresa_id AS "empresaId", e.razon_social AS empresa, TRIM(cm.folio) AS folio,
            t.vuelta, t.monto::float8 AS monto, t.estado, t.error_mensaje AS motivo, t.creado_por AS "hechoPor", t.commerce_order AS orden,
            to_char(t.created_at AT TIME ZONE 'America/Santiago', 'YYYY-MM-DD') AS dia, p.revision
       FROM cargo_tarjeta t JOIN empresa e ON e.id = t.empresa_id JOIN cobro_mensual cm ON cm.id = t.cobro_id
       LEFT JOIN pago_flow p ON p.id = t.pago_flow_id
      WHERE t.organizacion_id IS NOT DISTINCT FROM $1::uuid ORDER BY t.created_at DESC LIMIT $2`, [organizacionId || null, limite])
  return rows
}

/** Los clientes que aún no registran su tarjeta, para copiarles el enlace. Da igual cómo paguen. */
export async function sinTarjeta(organizacionId) {
  if (!cargoEncendido() || !await hayConstancia()) return []
  const { rows } = await pool.query(
    `SELECT e.id AS "empresaId", e.razon_social AS empresa, e.es_principal AS "esPrincipal", e.email_corporativo AS correo
       FROM empresa e
       LEFT JOIN flow_cliente fc ON fc.empresa_id = e.id AND fc.organizacion_id IS NOT DISTINCT FROM e.organizacion_id
      WHERE e.organizacion_id IS NOT DISTINCT FROM $1::uuid AND e.en_cartera IS NOT FALSE AND e.activo IS NOT FALSE
        AND fc.estado IS DISTINCT FROM 'inscrita'
      ORDER BY e.razon_social`, [organizacionId || null])
  return rows.filter((e) => disponiblePara(e.esPrincipal))
    // Flow exige un correo para guardar la tarjeta.
    .map((e) => ({ empresaId: e.empresaId, empresa: e.empresa, sinCorreo: !primerCorreo(e.correo) }))
}

/** «No cobrar este mes» (mes = 'AAAA-MM'; null quita la pausa). */
export async function pausar({ organizacionId, empresaId, mes, motivo, usuario }) {
  if (mes !== null && !/^\d{4}-\d{2}$/.test(String(mes || ''))) throw new pf.ErrorPago('Mes inválido (AAAA-MM).')
  if (mes !== null && !String(motivo || '').trim()) throw new pf.ErrorPago('Escribe el motivo de la pausa.')
  const { rowCount } = await pool.query(
    `UPDATE flow_cliente SET pausa_mes = $3::date, pausa_motivo = $4, pausa_por = $5, updated_at = now()
      WHERE empresa_id = $1::uuid AND organizacion_id IS NOT DISTINCT FROM $2::uuid`,
    [empresaId, organizacionId || null, mes ? `${mes}-01` : null, mes ? String(motivo).trim().slice(0, 500) : null, usuario?.nombre || null])
  if (!rowCount) throw new pf.ErrorPago('Esa empresa no tiene tarjeta registrada.', 404)
  return { ok: true }
}

/**
 * Borra la tarjeta en Flow y deja de cobrar (RQ-60).
 * PRIMERO se deja de cobrar acá y DESPUÉS se borra en Flow (23-12-2026): antes era
 * al revés, y con Flow caído el cliente que pidió la baja seguía inscrito y se le
 * cobraba. Si Flow no contesta, `pendienteEnFlow` dice que hay que borrarla a mano
 * en su portal. Los cobros que tenía pedidos se cancelan.
 */
export async function darDeBaja({ organizacionId, empresaId, usuario }, { api = flowApi } = {}) {
  const { rows: [fc] } = await pool.query(
    `SELECT customer_id, estado, tarjeta_ultimos FROM flow_cliente WHERE empresa_id = $1::uuid AND organizacion_id IS NOT DISTINCT FROM $2::uuid`,
    [empresaId, organizacionId || null])
  if (!fc) throw new pf.ErrorPago('Esa empresa no tiene tarjeta registrada.', 404)
  await pool.query(
    `UPDATE flow_cliente SET estado = 'baja', baja_at = now(), baja_por = $3, updated_at = now()
      WHERE empresa_id = $1::uuid AND organizacion_id IS NOT DISTINCT FROM $2::uuid`,
    [empresaId, organizacionId || null, usuario?.nombre || null])
  if (await hayConstancia()) {
    await pool.query(
      `UPDATE cargo_solicitud SET estado = 'cancelada', motivo = 'se dio de baja la tarjeta', cerrada_por = $3, updated_at = now()
        WHERE empresa_id = $1::uuid AND organizacion_id IS NOT DISTINCT FROM $2::uuid AND estado = 'programada'`,
      [empresaId, organizacionId || null, usuario?.nombre || null])
  }
  let pendienteEnFlow = false
  if (fc.estado === 'inscrita' && fc.customer_id) {
    try { await api.borrarTarjeta(fc.customer_id) } catch (e) {
      pendienteEnFlow = true
      console.error(`❌ [CARGO TARJETA] Baja de ${empresaId}: no se pudo borrar en Flow:`, e.message)
    }
    await (await import('./tarjetaCorreos.js')).avisarBaja({ organizacionId, empresaId, ultimos: fc.tarjeta_ultimos })
  }
  return { ok: true, pendienteEnFlow }
}
