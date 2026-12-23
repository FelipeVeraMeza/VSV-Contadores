// ============================================================================
// COBRO AUTOMÁTICO CON TARJETA INSCRITA (Flow) · 09-12-2026
// ----------------------------------------------------------------------------
// Plan: docs/plan-flow-cargo-automatico.md · reglas: src/lib/cargoTarjeta.js
//
//   · «Pagar con tarjeta» (correo): un enlace de un solo uso por factura. Lleva
//     a la página de Flow donde el cliente pone su tarjeta; al volver, la
//     tarjeta queda guardada y se cobra esa factura en el momento.
//   · El DÍA 3 se cobra solo a los inscritos que siguen impagos.
//   · Cada cargo queda en pago_flow ligado a su factura (origen 'tarjeta') y
//     espera el visto bueno en «Pagos por aprobar», como todo pago (D1).
//
// LO QUE IMPIDE COBRAR DOS VECES
//   · Número de orden FIJO por factura e intento (TJ-<factura>-<n>), UNIQUE.
//   · Antes de llamar a Flow se reserva el intento en la base (UNIQUE cobro +
//     intento) bajo el mismo candado que usa el enlace de pago de esa factura.
//   · Si Flow no responde, NO se reintenta: se le pregunta por la orden. Si
//     tampoco contesta, el cargo queda «dudoso» y bloquea la factura hasta
//     saber qué pasó.
//   · Una corrida por organización y día (cargo_corrida, UNIQUE).
//   · Antes de cobrar se traen los pagos de Flow; si eso falla, o el banco no
//     se leyó en las últimas horas, ese día NO se cobra (RQ-12).
//
// APAGADO POR OMISIÓN. FLOW_CARGO_AUTOMATICO=1 prende la corrida del día 3.
// FLOW_CARGO_MODO_PRUEBA (encendido salvo que valga 0) solo le cobra a la
// empresa propia (es_principal), para el piloto con la tarjeta de la oficina.
// ============================================================================
import { randomBytes, createHash } from 'node:crypto'
import { pool } from '../../database/db.js'
import * as flowApi from './flowApi.js'
import { ErrorFlow } from './flowApi.js'
import * as pf from './pagosFlow.js'
import { saldoDeCobro, montosDeCobro } from '../../lib/montosCobro.js'
import { decidirCargo, bloqueoPorEstado, ordenDeCargo, topeDeCargo } from '../../lib/cargoTarjeta.js'
import { bancoConRobot } from '../../lib/cartola.js'
import { hoyChile, sumarDias } from '../../lib/hoyChile.js'

const PUBLIC_API = (process.env.PUBLIC_API_URL || 'https://vsv-contadores-production-b077.up.railway.app/api').replace(/\/+$/, '')
const CORREO_VALIDO = /^[^@\s]+@[^@\s]+\.[^@\s]+$/
const VIGENCIA_ENLACE_DIAS = 30
export const HORAS_BANCO = 6
const pesos = (n) => `$${Math.round(Number(n) || 0).toLocaleString('es-CL')}`

export const cargoEncendido = (env = process.env) => env.FLOW_CARGO_AUTOMATICO === '1'
export const modoPrueba = (env = process.env) => env.FLOW_CARGO_MODO_PRUEBA !== '0'
export const limiteDiario = (env = process.env) => Math.max(1, Number(env.FLOW_CARGO_LIMITE_DIARIO) || 40)
export const tope = (env = process.env) => topeDeCargo(env.FLOW_CARGO_TOPE)

export const urlEnlaceTarjeta = (token) => `${PUBLIC_API}/flow/tarjeta/${token}`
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
                     'intento', t.intento, 'estado', t.estado,
                     'dia', to_char(t.created_at AT TIME ZONE 'America/Santiago', 'YYYY-MM-DD')) ORDER BY t.intento)
                     FROM cargo_tarjeta t WHERE t.cobro_id = cm.id), '[]'::json) AS intentos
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
// El enlace «Pagar con tarjeta» (uno por factura, de un solo uso)
// ---------------------------------------------------------------------------
export async function crearEnlaceTarjeta({ organizacionId, empresaId, cobroId = null }) {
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

/**
 * El cliente abrió el enlace del correo. Devuelve a dónde mandarlo: a la página
 * de Flow para poner la tarjeta, o a /pago con el motivo si no corresponde.
 */
export async function abrirEnlaceTarjeta(token, { api = flowApi } = {}) {
  if (!token || String(token).length > 100) return paginaPago({ estado: 'desconocido' })
  const { rows: [i] } = await pool.query(
    `SELECT i.*, (i.vence_at < now()) AS vencida FROM flow_inscripcion i WHERE i.token_hash = $1`, [hashDe(token)])
  if (!i) return paginaPago({ estado: 'desconocido' })
  if (i.estado === 'usada') return paginaPago({ estado: 'enlace_usado' })
  if (i.vencida) return paginaPago({ estado: 'enlace_vencido' })

  if (i.cobro_id) {
    const f = await cobroConDatos(i.cobro_id, i.organizacion_id)
    if (!f || f.estado !== 'PENDIENTE_PAGO' || f.pagadoPorFlow) return paginaPago({ estado: 'ya_pagada' })
  }
  const { rows: [fc] } = await pool.query(
    `SELECT estado, tarjeta_ultimos FROM flow_cliente WHERE empresa_id = $1::uuid AND organizacion_id IS NOT DISTINCT FROM $2::uuid`,
    [i.empresa_id, i.organizacion_id])
  // Ya tiene tarjeta: no se le pide otra. La factura se carga el día 3 (o ya se cargó).
  if (fc?.estado === 'inscrita') return paginaPago({ estado: 'tarjeta_inscrita', ultimos: fc.tarjeta_ultimos || '' })

  const cli = await asegurarCliente({ organizacionId: i.organizacion_id, empresaId: i.empresa_id }, { api })
  const ins = await api.iniciarInscripcion({ customerId: cli.customer_id, urlRetorno: urlRetornoTarjeta() })
  await pool.query(
    `UPDATE flow_inscripcion SET flow_token = $2, estado = 'en_flow', updated_at = now() WHERE id = $1::uuid`, [i.id, ins.token])
  return ins.enlace
}

/**
 * Vuelta desde Flow (url_return, con su token). Si la tarjeta quedó, se guarda y
 * se cobra la factura del enlace. Volver dos veces no cobra dos veces.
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
  await pool.query(
    `UPDATE flow_cliente SET estado = 'inscrita', tarjeta_tipo = $3, tarjeta_ultimos = $4, inscrita_at = now(),
            baja_at = NULL, baja_por = NULL, updated_at = now()
      WHERE empresa_id = $1::uuid AND organizacion_id IS NOT DISTINCT FROM $2::uuid`,
    [i.empresa_id, i.organizacion_id, r.tarjetaTipo, r.tarjetaUltimos])
  // Usado ANTES de cobrar: un segundo retorno ya no entra a cobrar.
  const { rowCount } = await pool.query(
    `UPDATE flow_inscripcion SET estado = 'usada', usada_at = now(), resultado = 'tarjeta inscrita', updated_at = now()
      WHERE id = $1::uuid AND estado <> 'usada'`, [i.id])
  if (!rowCount) return paginaPago({ estado: 'enlace_usado' })

  if (!i.cobro_id) return paginaPago({ estado: 'tarjeta_inscrita', ultimos: r.tarjetaUltimos || '' })
  const cargo = await cobrarCobro({ organizacionId: i.organizacion_id, cobroId: i.cobro_id, intento: 0, origen: 'inscripcion' }, { api })
  await pool.query('UPDATE flow_inscripcion SET resultado = $2 WHERE id = $1::uuid', [i.id, `cargo: ${cargo.estado}${cargo.motivo ? ` (${cargo.motivo})` : ''}`])
  return paginaPago({
    estado: cargo.estado === 'pagado' ? 'pagado_y_guardada' : cargo.estado === 'saltado' ? 'tarjeta_inscrita' : 'guardada_cargo_fallido',
    ultimos: r.tarjetaUltimos || '', monto: String(cargo.monto || ''), asunto: cargo.asunto || '',
  })
}

// ---------------------------------------------------------------------------
// El cargo de UNA factura
// ---------------------------------------------------------------------------
const estadoCargoDe = (estadoFlow) => (estadoFlow === 'pagado' ? 'pagado'
  : estadoFlow === 'rechazado' || estadoFlow === 'anulado' ? 'rechazado' : 'dudoso')

async function anotarResultado(cargoId, { estado, errorCodigo = null, errorMensaje = null }) {
  await pool.query(
    `UPDATE cargo_tarjeta SET estado = $2, error_codigo = $3, error_mensaje = $4, updated_at = now() WHERE id = $1::uuid`,
    [cargoId, estado, errorCodigo, errorMensaje])
}

/** Lo que dijo Flow de la orden: al pago (pago_flow) y al intento (cargo_tarjeta). */
async function aplicarRespuesta({ cargoId, orden, monto, organizacionId }, r) {
  await pf.registrarDesdeFlow({ ...r, commerceOrder: orden, monto: r.monto ?? monto }, { organizacionId })
  const estado = estadoCargoDe(r.estado)
  await anotarResultado(cargoId, { estado, errorCodigo: r.errorCodigo || null, errorMensaje: r.errorMensaje || null })
  return estado
}

/**
 * Cobra a la tarjeta inscrita el saldo de una factura. Vuelve a revisar TODO
 * justo antes (alguien pudo pagar entre la vista previa y el cargo).
 * intento: 0 al inscribir · 1 día 3 · 2 reintento · 3+ a mano.
 * Devuelve { estado: 'pagado'|'rechazado'|'dudoso'|'error'|'saltado', motivo, monto, asunto }.
 */
export async function cobrarCobro({ organizacionId, cobroId, intento, origen = 'automatico', usuario = null, senales = null }, { api = flowApi, leerSenales = pf.senalesDePago } = {}) {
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
  if (c.tarjeta.estado !== 'inscrita' || !f.customerId) return { estado: 'saltado', motivo: 'no tiene tarjeta inscrita' }
  // Las mismas razones de estado que el día 3 (ya pagó, transfirió, cargo sin
  // confirmar...). Las de fecha y topes las aplica quien decide cuándo cobrar.
  const bloqueo = bloqueoPorEstado(c)
  if (bloqueo) return { estado: 'saltado', motivo: bloqueo.motivo }

  const monto = Math.round(c.saldo)
  if (monto < flowApi.MONTO_MINIMO_FLOW) return { estado: 'saltado', motivo: 'el saldo es menor al mínimo de Flow' }
  const orden = ordenDeCargo(cobroId, intento)
  const asunto = `Factura N° ${c.folio}${c.periodo ? ` · ${c.periodo}` : ''} · ${c.empresa}`.slice(0, 250)

  // Se reserva el intento ANTES de llamar a Flow, con el candado del cobro (el
  // mismo que usa el enlace de pago de la factura).
  const cargoId = await enTransaccion(async (cx) => {
    await cx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`cobro:${cobroId}`])
    const { rows: [vivo] } = await cx.query(
      `SELECT 1 FROM cargo_tarjeta WHERE cobro_id = $1::uuid AND estado IN ('pagado', 'creando', 'dudoso') LIMIT 1`, [cobroId])
    if (vivo) return null
    const { rows: [pagado] } = await cx.query(
      `SELECT 1 FROM pago_flow WHERE cobro_id = $1::uuid AND estado = 'pagado' AND revision = 'por_revisar' LIMIT 1`, [cobroId])
    if (pagado) return null
    const { rows: [nuevo] } = await cx.query(
      `INSERT INTO cargo_tarjeta (organizacion_id, empresa_id, cobro_id, intento, commerce_order, monto, origen, creado_por)
       VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7, $8)
       ON CONFLICT DO NOTHING RETURNING id`,
      [organizacionId || null, c.empresaId, cobroId, intento, orden, monto, origen, usuario?.nombre || (origen === 'automatico' ? 'Automático' : null)])
    if (!nuevo) return null
    const { rows: [p] } = await cx.query(
      `INSERT INTO pago_flow (organizacion_id, commerce_order, origen, cobro_id, empresa_id, asunto, monto, email, estado)
       VALUES ($1::uuid, $2, 'tarjeta', $3::uuid, $4::uuid, $5, $6, $7, 'pendiente')
       ON CONFLICT (commerce_order) DO NOTHING RETURNING id`,
      [organizacionId || null, orden, cobroId, c.empresaId, asunto, monto, f.tarjetaEmail || null])
    if (p) await cx.query('UPDATE cargo_tarjeta SET pago_flow_id = $2 WHERE id = $1::uuid', [nuevo.id, p.id])
    return nuevo.id
  })
  if (!cargoId) return { estado: 'saltado', motivo: 'ya hay un cargo de esta factura hecho o en curso' }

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
/** A quién se le cobraría hoy, cuánto, y quién queda fuera y por qué (RQ-47). */
export async function vistaPrevia({ organizacionId, hoy = hoyChile(), soloPrincipal = modoPrueba(), senales = null }) {
  const { rows } = await pool.query(
    `${SQL_COBROS}
      WHERE cm.organizacion_id IS NOT DISTINCT FROM $1::uuid
        AND fc.estado = 'inscrita'
        AND cm.estado IN ('POR_EMITIR', 'PENDIENTE_PAGO')
        AND ($2::boolean IS NOT TRUE OR e.es_principal)
      ORDER BY e.razon_social, cm.periodo`, [organizacionId || null, soloPrincipal])
  if (!rows.length) return []
  const vistas = senales || await pf.senalesDePago(organizacionId)
  return rows.map((f) => {
    const c = entradaDeFila(f, vistas)
    return { cobroId: c.cobroId, empresaId: c.empresaId, empresa: c.empresa, folio: c.folio, periodo: c.periodo,
             monto: Math.round(c.saldo), ultimos: c.tarjeta.ultimos, ...decidirCargo(c, hoy, { topeAbsoluto: tope() }) }
  })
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
  if (!encendido) return { omitida: 'cargo automático apagado (FLOW_CARGO_AUTOMATICO)' }
  if (!api.flowConfigurado()) return { omitida: 'Flow no está configurado' }
  if (!organizacionId) return { omitida: 'sin organización' }
  const corrida = await tomarCorrida(organizacionId, hoy)
  if (!corrida) {
    // Las pasadas de las 12:00 y 15:00 no cobran, pero sí aclaran los cargos que
    // quedaron sin confirmar: antes esperaban hasta el día siguiente (23-12-2026).
    const dudososResueltos = await resolverDudosos(organizacionId, { api }).catch(() => null)
    return { omitida: 'ya corrió hoy', dudososResueltos }
  }

  const r = { dia: hoy, cobrados: [], rechazados: [], dudosos: [], revisar: [], esperan: 0, saltados: 0, porLimite: 0 }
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
      if (v.accion === 'saltar') { r.saltados++; continue }
      if (v.accion === 'esperar') { r.esperan++; continue }
      if (v.accion === 'revisar') { r.revisar.push({ empresa: v.empresa, folio: v.folio, motivo: v.motivo }); continue }
      if (hechos >= limite) { r.porLimite++; continue }
      hechos++
      const x = await cobrarCobro({ organizacionId, cobroId: v.cobroId, intento: v.intento, origen: 'automatico', senales }, { api })
      const linea = { empresa: v.empresa, folio: v.folio, monto: x.monto ?? v.monto, motivo: x.motivo || null }
      if (x.estado === 'pagado') r.cobrados.push(linea)
      else if (x.estado === 'rechazado' || x.estado === 'error') r.rechazados.push(linea)
      else if (x.estado === 'dudoso') r.dudosos.push(linea)
      else r.saltados++
    }
    await cerrarCorrida(corrida, 'hecha', r)

    if (r.cobrados.length || r.rechazados.length || r.dudosos.length || r.revisar.length || r.porLimite) {
      const total = r.cobrados.reduce((s, x) => s + (Number(x.monto) || 0), 0)
      await avisar({
        prioridad: r.rechazados.length || r.dudosos.length ? 'alta' : 'media',
        titulo: `Cargo a tarjetas: ${r.cobrados.length} cobrado(s) por ${pesos(total)}`,
        descripcion: [
          r.cobrados.length ? `Esperan tu visto bueno en Pagos por aprobar.` : null,
          r.rechazados.length ? `Rechazados (${r.rechazados.length}): ${r.rechazados.map((x) => `${x.empresa} (${x.motivo || 'rechazo'})`).join(', ')}.` : null,
          r.dudosos.length ? `Sin confirmar (${r.dudosos.length}): se revisan solos en la próxima pasada.` : null,
          r.revisar.length ? `Para revisar a mano (${r.revisar.length}): ${r.revisar.map((x) => `${x.empresa}: ${x.motivo}`).join('; ')}.` : null,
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

// ---------------------------------------------------------------------------
// Lo que hace el equipo desde la ficha
// ---------------------------------------------------------------------------
/** «Cobrar ahora» a mano (RQ-50): deuda antigua o algo que quedó para revisar. */
export async function cobrarAhora({ organizacionId, cobroId, usuario }, { api = flowApi } = {}) {
  const { rows: [m] } = await pool.query(
    'SELECT GREATEST(3, COALESCE(max(intento), 0) + 1)::int AS siguiente FROM cargo_tarjeta WHERE cobro_id = $1::uuid', [cobroId])
  return cobrarCobro({ organizacionId, cobroId, intento: m.siguiente, origen: 'manual', usuario }, { api })
}

/** Las últimas corridas del día 3 (y de los reintentos), para la pantalla. */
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

/** Borra la tarjeta en Flow y deja de cobrar (RQ-60). */
export async function darDeBaja({ organizacionId, empresaId, usuario }, { api = flowApi } = {}) {
  const { rows: [fc] } = await pool.query(
    `SELECT customer_id, estado FROM flow_cliente WHERE empresa_id = $1::uuid AND organizacion_id IS NOT DISTINCT FROM $2::uuid`,
    [empresaId, organizacionId || null])
  if (!fc) throw new pf.ErrorPago('Esa empresa no tiene tarjeta registrada.', 404)
  if (fc.estado === 'inscrita' && fc.customer_id) await api.borrarTarjeta(fc.customer_id)
  await pool.query(
    `UPDATE flow_cliente SET estado = 'baja', baja_at = now(), baja_por = $3, updated_at = now()
      WHERE empresa_id = $1::uuid AND organizacion_id IS NOT DISTINCT FROM $2::uuid`,
    [empresaId, organizacionId || null, usuario?.nombre || null])
  return { ok: true }
}
