// PAGOS DE FLOW Y CONCILIACIÓN CON VISTO BUENO · 06-10-2026
//
// Todo lo que toca la base en el proyecto de pagos
// (docs/plan-pagos-flow-conciliacion.md):
//   · crear el enlace personalizado de una factura (o de una venta por WhatsApp)
//   · registrar lo que Flow informa de cada pago (aviso, retorno, sincronización)
//   · armar la bandeja «Pagos por aprobar» con la propuesta del motor
//   · aprobar (uno o en bloque), descartar y deshacer
//   · marcar como explicados los depósitos de Flow en la cartola
//
// LA REGLA QUE NO SE NEGOCIA (decisión de Felipe): ninguna factura pasa a
// pagada sin un visto bueno registrado. Flow avisa, el motor propone, una
// persona aprueba.
import { randomBytes } from 'node:crypto'
import { pool } from '../../database/db.js'
import { proponerBanco, avisosDelAbono } from '../bancos/abonos.js'
import { identidadDeGlosa, identificarPagador } from '../../lib/pagadores.js'
import { aprenderPagador, datosDePagadores, directorioDeCuentas, esFlow } from '../bancos/pagadores.js'
import { exigirMesAbierto, leerConfig } from '../bancos/comun.js'
import { asientoDePago, asientoDeDeposito, deshacerAsientoDePago } from '../bancos/asientos.js'
import { FRONTEND_URL } from '../../../config.js'
import * as flow from './flowApi.js'
import { saldoDeCobro, montosDeCobro } from '../../lib/montosCobro.js'
import { generateHash } from '../../utils/crypto.js'
import { cleanRut } from '../../lib/rut.js'
import { vaEnBloque } from '../../lib/bandejaPagos.js'
import { bancoConRobot } from '../../lib/cartola.js'
import { usaClaveDelEnv } from '../../utils/credencialesBanco.js'
import { proponer, detectarDepositosFlow, holguraDeposito, EN_BLOQUE, empresasDelCorreo } from '../conciliacion/motor.js'
import { puntajePago, sugerido, ordenarCandidatos, errorDePagoManual, repartirPago, pagosGemelos, HORAS_PAGO_DOBLE } from '../../lib/pagoDeCobro.js'

const PUBLIC_API = (process.env.PUBLIC_API_URL || 'https://vsv-contadores-production-b077.up.railway.app/api').replace(/\/+$/, '')
export const FRONT = (process.env.FRONTEND_URL || FRONTEND_URL).replace(/\/+$/, '')
export const urlConfirmacion = () => `${PUBLIC_API}/flow/confirmacion`
export const urlRetorno = () => `${PUBLIC_API}/flow/retorno`

// D7: 15 días para la cobranza, 3 en WhatsApp, 7 para un enlace a mano.
// Oficina virtual (20-10-2026): 1 día. El cliente paga en el momento; si vuelve
// otro día, la solicitud pide un enlace nuevo (src/services/ov/solicitudes.js).
// La renta (04-12-2026): el cliente la paga cuando junta sus papeles; 30 días.
const VIGENCIA_SEG = { cobro: 15 * 86400, whatsapp: 3 * 86400, manual: 7 * 86400, oficina_virtual: 86400, renta: 30 * 86400 }
const CORREO_VALIDO = /^[^@\s]+@[^@\s]+\.[^@\s]+$/
const RUT_PROPIO = () => process.env.RUT_EMPRESA_EMISORA || '78306207-0'
const pesos = (n) => `$${Math.round(Number(n) || 0).toLocaleString('es-CL')}`

// La firma de lo aprobado solo y la marca de lo que se deshizo a mano (21-12-2026,
// services/flow/pagoPorEnlace.js). Viven aquí para no importar ese archivo.
export const FIRMA_LINK = 'Sistema · pago por link de Flow'
export const NOTA_DESHECHO = 'Deshecho a mano: ya no se aprueba solo.'

export class ErrorPago extends Error {
  constructor(mensaje, status = 400) { super(mensaje); this.status = status }
}

// Nuestro número de orden: corto, único y sin datos del cliente (Flow lo muestra).
const nuevaOrden = () => `SP${Date.now().toString(36).toUpperCase()}${randomBytes(4).toString('hex').toUpperCase()}`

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

// ---------------------------------------------------------------------------
// Lo que el motor necesita: facturas pendientes con su saldo y correos → empresa
// ---------------------------------------------------------------------------
export async function cobrosPendientes(organizacionId, cliente = pool) {
  const { rows } = await cliente.query(
    `SELECT cm.id, cm.empresa_id, e.razon_social, TRIM(cm.folio) AS folio,
            to_char(cm.periodo, 'YYYY-MM') AS periodo,
            to_char(cm.fecha_emision AT TIME ZONE 'America/Santiago', 'YYYY-MM-DD') AS emision,
            to_char(cm.fecha_vencimiento, 'YYYY-MM-DD') AS vence,
            cm.estado, cm.monto_esperado, cm.monto_facturado, cm.monto_anulado, cm.tipo_dte::text AS tipo_dte,
            COALESCE((SELECT SUM(a.monto) FROM cobro_abono a WHERE a.cobro_id = cm.id), 0) AS abonado
       FROM cobro_mensual cm
       JOIN empresa e ON e.id = cm.empresa_id
      WHERE cm.estado = 'PENDIENTE_PAGO'
        AND cm.organizacion_id IS NOT DISTINCT FROM $1::uuid
        AND cm.es_prueba IS NOT TRUE`,
    [organizacionId || null])
  return rows.map((r) => ({
    id: r.id,
    empresaId: r.empresa_id,
    empresa: r.razon_social,
    folio: r.folio,
    periodo: r.periodo,
    emision: r.emision,
    vence: r.vence,
    saldo: saldoDeCobro({
      estado: r.estado, montoEsperado: Number(r.monto_esperado) || 0,
      montoFacturado: r.monto_facturado === null ? null : Number(r.monto_facturado),
      montoAnulado: Number(r.monto_anulado) || 0, tipoDte: r.tipo_dte, montoPagado: Number(r.abonado) || 0,
    }).falta,
  }))
}

// Facturas YA PAGADAS (a mano, con la planilla) de los últimos 150 días que
// todavía no tienen un pago ligado: para reconocer los pagos que ya estaban
// registrados (nivel «registrado» del motor) y no pedir revisarlos uno a uno.
export async function cobrosYaPagados(organizacionId, cliente = pool) {
  const { rows } = await cliente.query(
    `SELECT cm.id, cm.empresa_id, e.razon_social, TRIM(cm.folio) AS folio, to_char(cm.periodo, 'YYYY-MM') AS periodo,
            to_char(cm.fecha_pago AT TIME ZONE 'America/Santiago', 'YYYY-MM-DD') AS fecha_pago,
            to_char(cm.fecha_emision AT TIME ZONE 'America/Santiago', 'YYYY-MM-DD') AS emision,
            cm.monto_esperado, cm.monto_facturado, cm.monto_anulado, cm.tipo_dte::text AS tipo_dte
       FROM cobro_mensual cm JOIN empresa e ON e.id = cm.empresa_id
      WHERE cm.estado = 'PAGADA'
        AND cm.organizacion_id IS NOT DISTINCT FROM $1::uuid
        AND cm.es_prueba IS NOT TRUE
        AND COALESCE(cm.fecha_pago, cm.fecha_emision, cm.periodo::timestamptz) > now() - interval '150 days'
        AND NOT EXISTS (SELECT 1 FROM conciliacion_pago cp WHERE cp.cobro_id = cm.id)`,
    [organizacionId || null])
  return rows.map((r) => ({
    id: r.id, empresaId: r.empresa_id, empresa: r.razon_social, folio: r.folio, periodo: r.periodo,
    fechaPago: r.fecha_pago, emision: r.emision,
    monto: montosDeCobro({
      montoEsperado: Number(r.monto_esperado) || 0,
      montoFacturado: r.monto_facturado === null ? null : Number(r.monto_facturado),
      montoAnulado: Number(r.monto_anulado) || 0, tipoDte: r.tipo_dte,
    }).bruto,
  }))
}

// Correo → empresas, desde la ficha de la empresa, sus contactos y las personas
// del CRM ligadas a ella (caso D23: el que paga suele ser un contacto).
export async function correosPorEmpresa(organizacionId, cliente = pool) {
  const { rows } = await cliente.query(
    `SELECT lower(trim(x.correo)) AS correo, x.empresa_id
       FROM (
         SELECT regexp_split_to_table(COALESCE(e.email_corporativo, ''), '[;,[:space:]]+') AS correo, e.id AS empresa_id
           FROM empresa e WHERE e.organizacion_id IS NOT DISTINCT FROM $1::uuid
         UNION ALL
         SELECT ec.email, ec.empresa_id
           FROM empresa_contacto ec JOIN empresa e ON e.id = ec.empresa_id
          WHERE e.organizacion_id IS NOT DISTINCT FROM $1::uuid AND COALESCE(ec.activo, true)
         UNION ALL
         SELECT pc.correo, pe.empresa_id
           FROM persona_correo pc
           JOIN persona_empresa pe ON pe.persona_id = pc.persona_id
           JOIN empresa e ON e.id = pe.empresa_id
          WHERE e.organizacion_id IS NOT DISTINCT FROM $1::uuid
       ) x
      WHERE x.correo LIKE '%@%'`,
    [organizacionId || null])
  const mapa = new Map()
  for (const r of rows) {
    if (!mapa.has(r.correo)) mapa.set(r.correo, new Set())
    mapa.get(r.correo).add(r.empresa_id)
  }
  // Lo aprendido de pagos anteriores (21-12-2026). Sin la tabla, nada.
  try {
    const { rows: [t] } = await cliente.query("SELECT to_regclass('public.pagador_conocido') IS NOT NULL AS hay")
    if (t?.hay && organizacionId) {
      const { rows: a } = await cliente.query(
        `SELECT substr(llave, 8) AS correo, empresa_id FROM pagador_conocido WHERE organizacion_id = $1::uuid AND llave LIKE 'correo:%'`, [organizacionId])
      for (const r of a) {
        if (!mapa.has(r.correo)) mapa.set(r.correo, new Set())
        mapa.get(r.correo).add(r.empresa_id)
      }
    }
  } catch { /* sin aprendidos: queda lo del CRM */ }
  return mapa
}

// CORREOS APRENDIDOS · 21-12-2026. pagador_conocido con llave «correo:…»: el
// correo de un pago de Flow que una persona (o el link) ya ligó a su empresa.
export const LLAVE_CORREO = (c) => `correo:${String(c || '').trim().toLowerCase()}`.slice(0, 80)
const CORREO_OK = /^[^@\s]+@[^@\s]+\.[^@\s]+$/
export async function aprenderCorreoFlow({ organizacionId, correo, empresaIds, usuario }) {
  try {
    const c = String(correo || '').trim().toLowerCase()
    if (!organizacionId || !CORREO_OK.test(c) || !empresaIds?.length) return 0
    const { rows: [t] } = await pool.query("SELECT to_regclass('public.pagador_conocido') IS NOT NULL AS hay")
    if (!t.hay) return 0
    const { rowCount } = await pool.query(
      `INSERT INTO pagador_conocido (organizacion_id, llave, empresa_id, creado_nombre)
       SELECT $1::uuid, $2, x, $4 FROM unnest($3::uuid[]) x
       ON CONFLICT (organizacion_id, llave, empresa_id) DO UPDATE SET usos = pagador_conocido.usos + 1, updated_at = now()`,
      [organizacionId, LLAVE_CORREO(c), [...new Set(empresaIds)], usuario?.nombre || null])
    return rowCount
  } catch (e) { console.warn(`⚠️  No se pudo recordar el correo del pago: ${e.message}`); return 0 }
}

// Nombre de quien paga, para leer «Humberto León · humbrtoleon@gmail.com» y no
// solo el correo (19-10-2026, Felipe: «necesito entender qué persona viene, de
// qué empresa, a qué corresponde cada plata»). Manda el contacto de la ficha,
// después la persona del CRM y al final el representante de la empresa cuyo
// correo corporativo es ese.
export async function nombresPorCorreo(organizacionId, cliente = pool) {
  const { rows } = await cliente.query(
    `SELECT DISTINCT ON (x.correo) x.correo, trim(x.nombre) AS nombre
       FROM (
         SELECT lower(trim(ec.email)) AS correo, ec.nombre, 1 AS prioridad
           FROM empresa_contacto ec JOIN empresa e ON e.id = ec.empresa_id
          WHERE e.organizacion_id IS NOT DISTINCT FROM $1::uuid AND COALESCE(ec.activo, true)
         UNION ALL
         SELECT lower(trim(pc.correo)), concat_ws(' ', p.nombre, p.apellidos), 2
           FROM persona_correo pc JOIN persona p ON p.id = pc.persona_id
          WHERE p.organizacion_id IS NOT DISTINCT FROM $1::uuid
         UNION ALL
         SELECT lower(trim(regexp_split_to_table(COALESCE(e.email_corporativo, ''), '[;,[:space:]]+'))), e.nombre_rep, 3
           FROM empresa e WHERE e.organizacion_id IS NOT DISTINCT FROM $1::uuid
       ) x
      WHERE x.correo LIKE '%@%' AND COALESCE(trim(x.nombre), '') <> ''
      ORDER BY x.correo, x.prioridad`,
    [organizacionId || null])
  return new Map(rows.map((r) => [r.correo, r.nombre]))
}

/** id → razón social de todas las empresas de la organización. */
export async function nombresDeEmpresas(organizacionId, cliente = pool) {
  const { rows } = await cliente.query(
    `SELECT id, razon_social FROM empresa WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid`,
    [organizacionId || null])
  return new Map(rows.map((r) => [r.id, r.razon_social]))
}

/** La empresa de la propia oficina: su cartola es la que se concilia. */
export async function empresaPropia(organizacionId, cliente = pool) {
  const hash = generateHash(cleanRut(RUT_PROPIO()))
  const { rows } = await cliente.query(
    `SELECT e.id, e.razon_social FROM empresa e
      WHERE e.organizacion_id IS NOT DISTINCT FROM $1::uuid
        AND (e.rut_hash = $2
             OR upper(e.razon_social) = (SELECT upper(nombre) FROM organizacion WHERE id = $1::uuid))
      ORDER BY (e.rut_hash = $2) DESC
      LIMIT 1`,
    [organizacionId || null, hash])
  return rows[0] || null
}

// ---------------------------------------------------------------------------
// Registrar lo que informa Flow
// ---------------------------------------------------------------------------
const FILA = `*, to_char(fecha_pago AT TIME ZONE 'America/Santiago', 'YYYY-MM-DD') AS dia_pago,
              to_char(fecha_deposito, 'YYYY-MM-DD') AS dia_deposito`

/**
 * Inserta o actualiza el pago según lo que dijo Flow. Un pago que no es nuestro
 * (botón genérico) entra como «historico». Devuelve la fila y si quedó recién
 * pagado (para avisar una sola vez: casos A27 y C42).
 */
export async function registrarDesdeFlow(p, { organizacionId = null } = {}, cliente = pool) {
  if (!p?.commerceOrder) throw new ErrorPago('Flow no informó el número de orden.')
  const { rows: [antes] } = await cliente.query(`SELECT estado, revision FROM pago_flow WHERE commerce_order = $1`, [p.commerceOrder])
  const { rows: [fila] } = await cliente.query(
    `INSERT INTO pago_flow
        (organizacion_id, commerce_order, flow_order, origen, asunto, monto, email, estado, medio, pagador,
         fecha_pago, comision, impuesto, neto, fecha_deposito)
     VALUES ($1::uuid, $2, $3, 'historico', COALESCE($4, 'Pago por Flow'), $5, $6, $7, $8, $6,
             ($9::timestamp AT TIME ZONE 'America/Santiago'), $10, $11, $12, $13::date)
     ON CONFLICT (commerce_order) DO UPDATE SET
        organizacion_id = COALESCE(pago_flow.organizacion_id, EXCLUDED.organizacion_id),
        flow_order     = COALESCE(EXCLUDED.flow_order, pago_flow.flow_order),
        estado         = EXCLUDED.estado,
        medio          = COALESCE(EXCLUDED.medio, pago_flow.medio),
        pagador        = COALESCE(EXCLUDED.pagador, pago_flow.pagador),
        fecha_pago     = COALESCE(EXCLUDED.fecha_pago, pago_flow.fecha_pago),
        comision       = COALESCE(EXCLUDED.comision, pago_flow.comision),
        impuesto       = COALESCE(EXCLUDED.impuesto, pago_flow.impuesto),
        neto           = COALESCE(EXCLUDED.neto, pago_flow.neto),
        fecha_deposito = COALESCE(EXCLUDED.fecha_deposito, pago_flow.fecha_deposito),
        updated_at     = now()
     RETURNING ${FILA}, (xmax = 0) AS insertado`,
    [organizacionId || null, p.commerceOrder, p.flowOrder, p.asunto, p.monto, p.pagador, p.estado, p.medio,
     p.fechaPago || null, p.comision, p.impuesto, p.neto, p.fechaDeposito])
  return {
    pago: fila, nuevo: Boolean(fila.insertado), recienPagado: fila.estado === 'pagado' && antes?.estado !== 'pagado',
    // Figuraba pagado y Flow ahora dice otra cosa (anulación, contracargo): se
    // avisa, nada se deshace solo (21-12-2026, pagoPorEnlace.avisarReversion).
    revertido: antes?.estado === 'pagado' && fila.estado !== 'pagado',
  }
}

/** Aviso a los administradores de un pago revertido. Nunca lanza. */
export async function avisarSiRevirtio(r) {
  if (!r?.revertido) return false
  try { return await (await import('./pagoPorEnlace.js')).avisarReversion(r.pago) } catch { return false }
}

/** Aviso de Flow (urlConfirmation) o retorno del cliente: el token y nada más. */
export async function confirmarPorToken(token) {
  if (!token || String(token).length > 200) throw new ErrorPago('Token inválido.')
  const estado = await flow.estadoPorToken(String(token)) // si Flow no lo conoce, lanza
  return registrarDesdeFlow(estado, { organizacionId: process.env.FLOW_ORGANIZACION_ID || null })
}

/** Trae de Flow los pagos de un rango (máximo 92 días por vez, caso A44). */
export async function sincronizar({ organizacionId, desde, hasta }, { pagosDelDia = flow.pagosDelDia, estado = flow.estadoPorOrden } = {}) {
  const d0 = new Date(`${desde}T12:00:00Z`)
  const d1 = new Date(`${hasta}T12:00:00Z`)
  if (Number.isNaN(d0) || Number.isNaN(d1) || d1 < d0) throw new ErrorPago('Rango de fechas inválido.')
  const dias = Math.round((d1 - d0) / 864e5) + 1
  if (dias > 92) throw new ErrorPago('Trae como máximo 92 días por vez.')
  let leidos = 0; let nuevos = 0; let pagados = 0; let revertidos = 0
  for (let i = 0; i < dias; i++) {
    const dia = new Date(d0.getTime() + i * 864e5).toISOString().slice(0, 10)
    for (const p of await pagosDelDia(dia)) {
      leidos++
      const r = await registrarDesdeFlow(p, { organizacionId })
      if (r.nuevo) nuevos++
      if (r.recienPagado) pagados++
      if (r.revertido) { revertidos++; await avisarSiRevirtio(r) }
    }
  }
  const enlaces = await revisarEnlacesPorAnular(organizacionId, { estado })
  return { dias, leidos, nuevos, pagados, enlaces, ...(revertidos ? { revertidos } : {}) }
}

// ---------------------------------------------------------------------------
// Enlaces abiertos sobre facturas que ya no se cobran · 04-11-2026
// ---------------------------------------------------------------------------
// La API de Flow no anula órdenes de pago: solo el botón «Anular» de su panel.
// El enlace sigue cobrable después de marcar pagada la factura, y el cliente
// pagaría dos veces. El sistema muestra cuáles hay que anular y se entera cuando
// se anularon (cada vez que trae los pagos de Flow, también el automático).
export async function enlacesPorAnular(organizacionId, cliente = pool) {
  const { rows } = await cliente.query(
    `SELECT p.id, p.commerce_order AS orden, p.flow_order AS "ordenFlow", TRIM(cm.folio) AS folio, e.razon_social AS empresa,
            cm.estado AS factura, round(p.monto)::int AS monto,
            to_char(p.vence_at AT TIME ZONE 'America/Santiago', 'YYYY-MM-DD') AS vence,
            to_char(cm.fecha_pago AT TIME ZONE 'America/Santiago', 'YYYY-MM-DD') AS "fechaPago"
       FROM pago_flow p
       JOIN cobro_mensual cm ON cm.id = p.cobro_id
       JOIN empresa e ON e.id = cm.empresa_id
      WHERE p.organizacion_id IS NOT DISTINCT FROM $1::uuid
        AND p.estado = 'pendiente' AND p.url IS NOT NULL
        AND (p.vence_at IS NULL OR p.vence_at > now())
        AND cm.estado IN ('PAGADA', 'ANULADA')
      ORDER BY (p.vence_at IS NULL) DESC, cm.fecha_pago NULLS LAST, p.created_at`,
    [organizacionId || null])
  // OPERACIÓN RENTA (04-12-2026): un link de la renta todavía cobrable cuando
  // la renta ya se marcó contratada a mano o se canceló. No tiene factura
  // (sale al pagar), así que no entra por el JOIN de arriba. Consulta aparte: si
  // la tabla de la renta no existe todavía, la lista de siempre sigue igual.
  const renta = await cliente.query(
    `SELECT p.id, p.commerce_order AS orden, p.flow_order AS "ordenFlow", NULL AS folio, e.razon_social AS empresa,
            CASE rc.estado WHEN 'cancelada' THEN 'RENTA CANCELADA' ELSE 'RENTA CONTRATADA' END AS factura,
            round(p.monto)::int AS monto,
            to_char(p.vence_at AT TIME ZONE 'America/Santiago', 'YYYY-MM-DD') AS vence,
            to_char(rc.updated_at AT TIME ZONE 'America/Santiago', 'YYYY-MM-DD') AS "fechaPago"
       FROM pago_flow p
       JOIN renta_contrato rc ON rc.pago_flow_id = p.id
       JOIN empresa e ON e.id = rc.empresa_id
      WHERE p.organizacion_id IS NOT DISTINCT FROM $1::uuid
        AND p.estado = 'pendiente' AND p.url IS NOT NULL
        AND (p.vence_at IS NULL OR p.vence_at > now())
        AND rc.estado IN ('contratada', 'cancelada')
      ORDER BY rc.updated_at`,
    [organizacionId || null]).catch((e) => (e.code === '42P01' ? { rows: [] } : Promise.reject(e)))
  return [...rows, ...renta.rows]
}

/** Pregunta a Flow por cada enlace de la lista. Si Flow falla con uno, sigue con los demás. */
export async function revisarEnlacesPorAnular(organizacionId, { estado = flow.estadoPorOrden } = {}) {
  let anulados = 0; let pagados = 0; let errores = 0
  for (const e of await enlacesPorAnular(organizacionId)) {
    try {
      const f = await estado(e.orden)
      if (f.estado === 'pendiente') continue
      await registrarDesdeFlow({ ...f, commerceOrder: e.orden, monto: f.monto ?? e.monto }, { organizacionId })
      if (f.estado === 'anulado') anulados++
      if (f.estado === 'pagado') pagados++
    } catch (err) {
      errores++
      console.warn(`⚠️ [FLOW] No se pudo revisar la orden ${e.orden}: ${err.message}`)
    }
  }
  return { anulados, pagados, errores }
}

// ---------------------------------------------------------------------------
// ¿Se puede reutilizar el enlace abierto? · 23-11-2026
// ---------------------------------------------------------------------------
// Un enlace que nuestra base tiene como «pendiente» puede estar muerto en Flow.
// Se suponía que un cobro creado sin `timeout` quedaba vigente para siempre: no
// es así. El 23-11 se consultó a Flow y 71 de 76 enlaces «pendientes» estaban
// ANULADOS, incluidos los 23 sin vencimiento creados el 02-11. Los recordatorios
// los seguían mandando, y GYF COSMETIC abrió el suyo (factura 1709) y Flow le
// dijo «ya no está disponible para pago».
//
// Por eso, antes de reutilizar, se le pregunta a Flow:
//   pendiente → se reutiliza;
//   pagado    → NO se crea otro: la factura ya se pagó con ese enlace;
//   anulado / rechazado → se anota y se crea uno nuevo.
export const decidirReuso = (estadoEnFlow) =>
  estadoEnFlow === 'pendiente' ? 'reusar' : estadoEnFlow === 'pagado' ? 'ya_pagado' : 'reemplazar'

export class YaPagadoPorFlow extends ErrorPago {
  constructor() { super('Esa factura ya se pagó con su enlace de Flow: falta aprobarla en «Pagos por aprobar».', 409); this.yaPagado = true }
}

// ---------------------------------------------------------------------------
// Crear el enlace personalizado
// ---------------------------------------------------------------------------
export async function crearEnlace({
  organizacionId, origen, cobroId = null, empresaId = null, personaId = null, conversacionId = null,
  asunto, monto, email, detalle = null, creadoPor = null, sinVencimiento = false, vigenciaSegundos = null,
}, { estado = flow.estadoPorOrden } = {}) {
  if (!flow.flowConfigurado()) throw new ErrorPago('Flow no está configurado en este servidor (faltan FLOW_API_KEY y FLOW_SECRET_KEY).', 503)
  const total = Math.round(Number(monto) || 0)
  if (total <= 0) throw new ErrorPago('El monto tiene que ser mayor que cero.')
  if (total < flow.MONTO_MINIMO_FLOW) throw new ErrorPago(`Flow no cobra montos bajo ${pesos(flow.MONTO_MINIMO_FLOW)}.`)
  const correo = String(email || '').trim().toLowerCase()
  if (!CORREO_VALIDO.test(correo)) throw new ErrorPago('Hace falta un correo válido del cliente: Flow le manda ahí el comprobante.')
  const clave = cobroId ? `cobro:${cobroId}` : `conv:${conversacionId || personaId || correo}`

  const r = await enTransaccion(async (c) => {
    // Un solo enlace vigente por factura (o por venta del chat) y monto: el
    // segundo pedido reutiliza el primero (casos A07, A46, B08, C32).
    await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [clave])
    // Puede haber varios abiertos de la misma factura (la 1495 tenía tres): se
    // revisan del más nuevo al más viejo hasta dar con uno vivo. Si Flow no
    // responde, se lanza: quien llama pone el botón genérico, que siempre
    // sirve, en vez de mandar un enlace sin saber si está muerto.
    for (let intento = 0; intento < 5; intento++) {
      const { rows: [vigente] } = await c.query(
        `SELECT ${FILA} FROM pago_flow
          WHERE estado = 'pendiente' AND url IS NOT NULL
            AND (vence_at IS NULL OR vence_at > now() + interval '1 hour')
            -- El del correo no vence: no se le pega uno de 15 días (31-10-2026).
            AND ($6::boolean IS NOT TRUE OR vence_at IS NULL)
            AND round(monto) = $1
            AND ( ($2::uuid IS NOT NULL AND cobro_id = $2::uuid)
               OR ($2::uuid IS NULL AND origen = $3 AND conversacion_id IS NOT DISTINCT FROM $4::uuid
                   AND COALESCE(detalle, '{}'::jsonb) = COALESCE($5::jsonb, '{}'::jsonb)) )
          ORDER BY created_at DESC LIMIT 1`,
        [total, cobroId, origen, conversacionId, detalle ? JSON.stringify(detalle) : null, sinVencimiento])
      if (!vigente) break
      const f = await estado(vigente.commerce_order)
      const decision = decidirReuso(f.estado)
      if (decision === 'reusar') return { pago: vigente, enlace: vigente.url, reutilizado: true }
      // Se anota lo que dijo Flow (anulado, rechazado o pagado), así la base
      // deja de ofrecerlo y el pago, si lo hubo, aparece en «Pagos por aprobar».
      await registrarDesdeFlow({ ...f, commerceOrder: vigente.commerce_order, monto: f.monto ?? total }, { organizacionId }, c)
      // Se sale SIN lanzar, para que la transacción guarde el pago recién
      // conocido; el aviso se lanza afuera, ya confirmado.
      if (decision === 'ya_pagado') return { yaPagado: true }
    }

    const orden = nuevaOrden()
    // Sin `timeout` se suponía vigente para siempre; Flow igual los anula
    // (ver decidirReuso). Por eso se revisa antes de reutilizar.
    // `vigenciaSegundos`: el de la renta con lista de precios vence al terminar el mes (10-12-2026).
    const vigencia = sinVencimiento ? null : (Number.isInteger(vigenciaSegundos) && vigenciaSegundos > 0 ? vigenciaSegundos : (VIGENCIA_SEG[origen] || VIGENCIA_SEG.manual))
    const creado = await flow.crearPago({
      commerceOrder: orden, asunto, monto: total, email: correo,
      urlConfirmacion: urlConfirmacion(), urlRetorno: urlRetorno(), vigenciaSegundos: vigencia,
    })
    const { rows: [fila] } = await c.query(
      `INSERT INTO pago_flow
          (organizacion_id, commerce_order, flow_order, token, url, origen, cobro_id, empresa_id, persona_id,
           conversacion_id, asunto, detalle, monto, email, estado, vence_at, creado_por)
       VALUES ($1::uuid, $2, $3, $4, $5, $6, $7::uuid, $8::uuid, $9::uuid, $10::uuid, $11, $12::jsonb, $13, $14,
               'pendiente', now() + ($15 || ' seconds')::interval, $16::uuid)
       RETURNING ${FILA}`,
      [organizacionId || null, orden, creado.flowOrder, creado.token, creado.enlace, origen, cobroId, empresaId,
       personaId, conversacionId, String(asunto).slice(0, 250), detalle ? JSON.stringify(detalle) : null, total,
       correo, vigencia === null ? null : String(vigencia), creadoPor])
    return { pago: fila, enlace: creado.enlace, reutilizado: false }
  })
  if (r?.yaPagado) throw new YaPagadoPorFlow()
  return r
}

/** El enlace de una factura pendiente, por su saldo (casos A01, A08–A10, A32, A33). */
export async function enlaceDeCobro({ organizacionId, cobroId, creadoPor = null, email = null, sinVencimiento = false }) {
  const { rows: [c] } = await pool.query(
    `SELECT cm.id, cm.empresa_id, cm.estado, TRIM(cm.folio) AS folio, to_char(cm.periodo, 'YYYY-MM') AS periodo,
            cm.monto_esperado, cm.monto_facturado, cm.monto_anulado, cm.tipo_dte::text AS tipo_dte,
            COALESCE((SELECT SUM(a.monto) FROM cobro_abono a WHERE a.cobro_id = cm.id), 0) AS abonado,
            e.razon_social, e.email_corporativo, cm.es_prueba
       FROM cobro_mensual cm JOIN empresa e ON e.id = cm.empresa_id
      WHERE cm.id = $1::uuid AND cm.organizacion_id IS NOT DISTINCT FROM $2::uuid`,
    [cobroId, organizacionId || null])
  if (!c) throw new ErrorPago('No existe esa factura.', 404)
  // Modo prueba (23-10-2026): un cobro de prueba nunca recibe un enlace de pago real.
  if (c.es_prueba) throw new ErrorPago('Es un cobro de prueba: no se crea un enlace de pago real.', 409)
  if (c.estado !== 'PENDIENTE_PAGO') {
    throw new ErrorPago(c.estado === 'POR_EMITIR' ? 'La factura todavía no está emitida.' : 'Esa factura no está pendiente de pago.')
  }
  if (!c.folio) throw new ErrorPago('La factura no tiene folio.')
  const saldo = saldoDeCobro({
    estado: c.estado, montoEsperado: Number(c.monto_esperado) || 0,
    montoFacturado: c.monto_facturado === null ? null : Number(c.monto_facturado),
    montoAnulado: Number(c.monto_anulado) || 0, tipoDte: c.tipo_dte, montoPagado: Number(c.abonado) || 0,
  }).falta
  if (saldo <= 0) throw new ErrorPago('Esa factura no tiene saldo por pagar.')
  const correo = email || String(c.email_corporativo || '').split(/[;,\s]+/).find((x) => CORREO_VALIDO.test(x))
    || await correoDeContacto(c.empresa_id)
  const mes = c.periodo ? new Date(`${c.periodo}-02T12:00:00Z`).toLocaleDateString('es-CL', { month: 'long', year: 'numeric' }) : ''
  return crearEnlace({
    organizacionId, origen: 'cobro', cobroId: c.id, empresaId: c.empresa_id, creadoPor,
    asunto: `Factura N° ${c.folio}${mes ? ` · ${mes}` : ''} · ${c.razon_social}`,
    monto: saldo, email: correo, sinVencimiento,
  })
}

/**
 * UN SOLO ENLACE POR TODO LO QUE DEBE · 21-12-2026. Quien debe tres meses recibe
 * un enlace por el total, no tres. El asunto nombra cada folio: con eso «Pagos
 * por aprobar» propone repartirlo entre esas facturas. No marca nada pagado.
 */
export async function enlaceDeDeuda({ organizacionId, empresaId, cobroIds = null, creadoPor = null }) {
  const { rows } = await pool.query(
    `SELECT cm.id, TRIM(cm.folio) AS folio, cm.monto_esperado, cm.monto_facturado, cm.monto_anulado, cm.tipo_dte::text AS tipo_dte, cm.estado,
            COALESCE((SELECT SUM(a.monto) FROM cobro_abono a WHERE a.cobro_id = cm.id), 0) AS abonado, e.razon_social, e.email_corporativo
       FROM cobro_mensual cm JOIN empresa e ON e.id = cm.empresa_id
      WHERE cm.empresa_id = $1::uuid AND cm.organizacion_id IS NOT DISTINCT FROM $2::uuid AND cm.estado = 'PENDIENTE_PAGO' AND cm.es_prueba IS NOT TRUE
        AND NULLIF(TRIM(cm.folio), '') IS NOT NULL AND ($3::uuid[] IS NULL OR cm.id = ANY($3)) ORDER BY cm.fecha_vencimiento, cm.folio`,
    [empresaId, organizacionId || null, cobroIds])
  const facturas = rows.map((c) => ({ id: c.id, folio: c.folio, saldo: saldoDeCobro({
    estado: c.estado, montoEsperado: Number(c.monto_esperado) || 0, montoFacturado: c.monto_facturado === null ? null : Number(c.monto_facturado),
    montoAnulado: Number(c.monto_anulado) || 0, tipoDte: c.tipo_dte, montoPagado: Number(c.abonado) || 0 }).falta })).filter((f) => f.saldo > 0)
  if (!facturas.length) throw new ErrorPago('Ese cliente no tiene facturas por pagar.')
  if (facturas.length === 1) return { ...await enlaceDeCobro({ organizacionId, cobroId: facturas[0].id, creadoPor }), folios: [facturas[0].folio] }
  const correo = String(rows[0].email_corporativo || '').split(/[;,\s]+/).find((x) => CORREO_VALIDO.test(x)) || await correoDeContacto(empresaId)
  const r = await crearEnlace({
    organizacionId, origen: 'cobro', empresaId, creadoPor, email: correo,
    asunto: `Facturas N° ${facturas.map((f) => f.folio).join(', ')} · ${rows[0].razon_social}`,
    monto: facturas.reduce((a, f) => a + f.saldo, 0), detalle: { cobros: facturas.map((f) => f.id), folios: facturas.map((f) => f.folio) },
  })
  return { ...r, folios: facturas.map((f) => f.folio) }
}

// Flow exige un correo para crear el cobro. Si la ficha de la empresa no tiene
// uno, sirve el de un contacto activo (31-10-2026): sin esto, una empresa sin
// correo corporativo quedaba sin enlace aunque se le hubiera mandado la factura
// a su contador.
export async function correoDeContacto(empresaId) {
  if (!empresaId) return null
  const { rows } = await pool.query(
    `SELECT lower(trim(email)) AS email FROM empresa_contacto
      WHERE empresa_id = $1::uuid AND COALESCE(activo, true) AND email LIKE '%@%'
      ORDER BY (rol = 'pagador') DESC, created_at LIMIT 5`, [empresaId]).catch(() => ({ rows: [] }))
  return rows.map((r) => r.email).find((x) => CORREO_VALIDO.test(x)) || null
}

// ---------------------------------------------------------------------------
// El enlace de Flow del correo de la factura y del recordatorio · 31-10-2026
// ---------------------------------------------------------------------------
// Pedido de Felipe: el correo sale tal cual, pero en vez del botón genérico de
// Flow (el cliente escribía el monto y el pago llegaba sin factura) lleva un
// cobro creado con la API de Flow por el saldo de ESA factura. El pago nace
// ligado a la factura (pago_flow.cobro_id) y en «Pagos por aprobar» sale
// «exacta»: se aprueba en bloque.
//
// SIN VENCIMIENTO: se crea sin `timeout`, porque la documentación de
// payment/create dice que así la orden no vence. EN LA PRÁCTICA FLOW LOS ANULA
// IGUAL (23-11-2026: los 23 del 02-11 ya estaban anulados), así que el
// recordatorio solo reutiliza el cobro si Flow confirma que sigue cobrable
// (decidirReuso, en crearEnlace); si murió, crea otro.
//
// Nunca lanza: si Flow está caído, no hay correo o la factura no está
// pendiente, devuelve null y el correo sale con el botón genérico (D11).
export async function enlaceParaCorreo({ cobroId, correos = null }) {
  if (!cobroId) return null
  try {
    const { rows: [c] } = await pool.query(
      `SELECT cm.organizacion_id, TRIM(cm.folio) AS folio,
              EXISTS (SELECT 1 FROM pago_flow p WHERE p.cobro_id = cm.id AND p.estado = 'pagado'
                         AND p.revision = 'por_revisar') AS pagado_sin_aprobar
         FROM cobro_mensual cm WHERE cm.id = $1::uuid`, [cobroId])
    if (!c) return null
    // Ya pagó por Flow y falta el visto bueno: no se le ofrece pagar otra vez.
    if (c.pagado_sin_aprobar) return null
    const email = String(correos || '').split(/[;,\s]+/).map((x) => x.trim().toLowerCase()).find((x) => CORREO_VALIDO.test(x)) || null
    const r = await enlaceDeCobro({ organizacionId: c.organizacion_id, cobroId, email, sinVencimiento: true })
    return { enlace: r.enlace, monto: Math.round(Number(r.pago.monto) || 0), reutilizado: r.reutilizado }
  } catch (e) {
    // Flow acaba de decir que la pagó (23-11-2026): el recordatorio no se manda.
    if (e?.yaPagado) return { enlace: null, yaPagado: true }
    console.warn(`⚠️ [FLOW] Sin enlace de Flow para el correo (cobro ${cobroId}): ${e.message}`)
    return null
  }
}

// ---------------------------------------------------------------------------
// La bandeja «Pagos por aprobar»
// ---------------------------------------------------------------------------
// Un pago que entró por Flow se registra como 'flow' (23-10-2026: «debe quedar
// registrado cómo fue pagada»). Antes se guardaba el medio de DENTRO de Flow
// (tarjeta o transferencia) y en la factura no se distinguía de una
// transferencia directa a la cuenta. Ese detalle sigue en pago_flow.medio.
// Requiere la migración 2026-10-23_pagos_prueba_prospectos.sql.
const MEDIO_FLOW = 'flow'

// La bandeja mira por defecto los abonos de los últimos 90 días: los anteriores
// son de meses ya cobrados con la planilla (medido el 06-10: 421 abonos de
// febrero a mayo). Se cuentan aparte y se archivan con una acción.
export const DIAS_BANDEJA = 90
const ES_DIA = /^\d{4}-\d{2}-\d{2}$/

// POSIBLE PAGO DOBLE · 11-11-2026 (ver pagosGemelos en src/lib/pagoDeCobro.js).
// Se mira contra TODOS los pagos de Flow pagados desde `desde` (aprobados o no):
// el gemelo de uno suelto puede ser el que ya se ligó a la factura.
export async function gemelosFlow(organizacionId, desde) {
  const { rows } = await pool.query(
    `SELECT id, lower(trim(pagador)) AS pagador, monto, COALESCE(fecha_pago, created_at) AS at,
            commerce_order AS orden, (revision = 'aprobado') AS ligado
       FROM pago_flow
      WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid AND estado = 'pagado' AND pagador IS NOT NULL
        -- Uno ya descartado (p. ej. «Pago duplicado») no vuelve a levantar el aviso.
        AND revision <> 'descartado'
        AND COALESCE(fecha_pago, created_at) >= $2::date - make_interval(hours => $3::int)`,
    [organizacionId || null, desde, HORAS_PAGO_DOBLE])
  return pagosGemelos(rows.map((r) => ({ ...r, at: r.at instanceof Date ? r.at.toISOString() : r.at })))
}

// Lo que se puede aprobar sin mirar uno por uno: `vaEnBloque` (src/lib/bandejaPagos.js),
// la misma regla que pinta «Aprobar» en la fila. Con una advertencia (pago doble,
// cliente de baja…) no entra; un pago de contratos de trabajo, tampoco.

export async function bandeja(organizacionId, { desde = null } = {}) {
  const [cobros, correos, propia, yaPagadas, nombres, empresas, porAnular] = await Promise.all([
    cobrosPendientes(organizacionId), correosPorEmpresa(organizacionId), empresaPropia(organizacionId),
    cobrosYaPagados(organizacionId), nombresPorCorreo(organizacionId), nombresDeEmpresas(organizacionId),
    enlacesPorAnular(organizacionId),
  ])
  const porId = new Map([...cobros, ...yaPagadas.map((c) => ({ ...c, saldo: 0, pagada: true }))].map((c) => [c.id, c]))
  const datos = { cobros, correos, yaPagadas }
  const inicio = ES_DIA.test(desde || '') ? desde
    : new Date(Date.now() - DIAS_BANDEJA * 864e5).toLocaleDateString('en-CA', { timeZone: 'America/Santiago' })

  const { rows: pagos } = await pool.query(
    `SELECT ${FILA} FROM pago_flow
      WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid AND estado = 'pagado' AND revision = 'por_revisar'
      ORDER BY fecha_pago DESC NULLS LAST LIMIT 500`, [organizacionId || null])
  const masAntiguo = pagos.reduce((m, p) => (p.dia_pago && p.dia_pago < m ? p.dia_pago : m), inicio)
  // FACTURA RESERVADA POR SU LINK · 21-12-2026. Una factura que el cliente ya pagó
  // por su link (aunque falte aprobarlo) no se propone para otro pago: un cliente
  // pagó una por link el 28-11 y su pago del 21-12 salía propuesto a la misma.
  // Factura → los pagos por link que la nombran: cada uno sigue viendo la suya
  // (dos pagos por link a la misma factura son un pago doble y ambos deben verse).
  const reservadas = new Map()
  for (const p of pagos) {
    if (p.origen !== 'cobro') continue
    for (const id of [p.cobro_id, ...(Array.isArray(p.detalle?.cobros) ? p.detalle.cobros : [])].filter(Boolean)) {
      if (!reservadas.has(id)) reservadas.set(id, new Set())
      reservadas.get(id).add(p.id)
    }
  }
  const datosPara = (pagoId) => {
    if (!reservadas.size) return datos
    return { ...datos, cobros: cobros.filter((c) => !reservadas.has(c.id) || reservadas.get(c.id).has(pagoId)) }
  }
  let motivosAuto = new Map()
  try { motivosAuto = await (await import('./pagoPorEnlace.js')).motivosParaBandeja(organizacionId, pagos) } catch (e) { console.warn('⚠️ [Pagos] Motivo automático:', e.message) }
  const gemelos = pagos.length ? await gemelosFlow(organizacionId, masAntiguo) : new Map()

  // Abonos de la cartola de la oficina aún sin conciliar.
  let abonos = []
  let depositos = new Map()
  let ultimaCartola = null
  let abonosAnteriores = 0
  let historia = []          // abonos de un año: lo que ya pagó cada pagador
  let pagadores = null       // quién es quién (05-12-2026, services/bancos/pagadores.js)
  if (propia) {
    const { rows } = await pool.query(
      `SELECT id, to_char(fecha, 'YYYY-MM-DD') AS fecha, descripcion, documento, oficina, abono::float8 AS abono
         FROM movimientos_bancarios
        WHERE empresa_id = $1 AND abono > 0 AND estado = 'PENDIENTE' AND fecha >= $2::date
        ORDER BY fecha DESC LIMIT 1000`, [propia.id, inicio])
    abonos = rows
    ;({ rows: historia } = await pool.query(
      `SELECT id, to_char(fecha, 'YYYY-MM-DD') AS fecha, descripcion, documento, abono::float8 AS abono, cargo::float8 AS cargo, estado
         FROM movimientos_bancarios WHERE empresa_id = $1 AND fecha > current_date - 365`, [propia.id]))
    pagadores = { ...await datosDePagadores(organizacionId), directorio: directorioDeCuentas(historia) }
    const { rows: [ant] } = await pool.query(
      `SELECT count(*)::int AS n FROM movimientos_bancarios
        WHERE empresa_id = $1 AND abono > 0 AND estado = 'PENDIENTE' AND fecha < $2::date`, [propia.id, inicio])
    abonosAnteriores = ant.n
    const { rows: [u] } = await pool.query(
      `SELECT to_char(max(fecha), 'YYYY-MM-DD') AS ultima FROM movimientos_bancarios WHERE empresa_id = $1`, [propia.id])
    ultimaCartola = u?.ultima || null
    // Los depósitos de Flow se cruzan contra TODOS sus pagos, aprobados o no.
    const { rows: todosFlow } = await pool.query(
      `SELECT id, estado, neto, medio, to_char(fecha_deposito, 'YYYY-MM-DD') AS "fechaDeposito"
         FROM pago_flow
        WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid AND estado = 'pagado'
          AND fecha_deposito IS NOT NULL AND deposito_movimiento_id IS NULL`, [organizacionId || null])
    // Una transferencia con el nombre de un cliente nunca es un depósito de Flow.
    depositos = detectarDepositosFlow(abonos.filter((a) => esFlow(a.descripcion) || !identidadDeGlosa(a.descripcion)).map((a) => ({ id: a.id, fecha: a.fecha, monto: a.abono })), todosFlow)
  }

  const conCandidatas = (prop) => ({
    ...prop,
    aplicaciones: prop.aplicaciones.map((a) => ({ ...a, cobro: porId.get(a.cobroId) || null })),
    candidatas: prop.candidatas.map((id) => porId.get(id)).filter(Boolean),
  })

  // Quién es el que paga: su nombre y las empresas donde está ese correo, para
  // que la pantalla diga «de dónde viene la plata» sin abrir el CRM.
  const quienPaga = (correo) => {
    const c = String(correo || '').trim().toLowerCase()
    return {
      pagadorNombre: nombres.get(c) || null,
      empresasPagador: [...empresasDelCorreo(c, correos)].map((id) => empresas.get(id)).filter(Boolean).sort(),
    }
  }

  const itemsFlow = pagos.map((p) => ({
    origen: 'flow',
    id: p.id,
    fecha: p.dia_pago,
    monto: Number(p.monto),
    pagador: p.pagador,
    ...quienPaga(p.pagador),
    // cobro (enlace de una factura) · whatsapp · manual · historico (botón de
    // la web, sin factura): dice qué pretendía pagar el cliente.
    tipo: p.origen,
    medio: p.medio,
    detalle: p.asunto,
    orden: p.commerce_order,
    neto: p.neto === null ? null : Number(p.neto),
    comision: p.comision === null ? null : Number(p.comision),
    deposito: p.dia_deposito,
    // La oficina virtual vendida en la web también es venta nueva: no tiene
    // factura previa (la suya sale al aceptar el contrato y, cuando sale, el
    // pago queda ligado a ese cobro y deja de ser «venta nueva»).
    ventaNueva: !p.cobro_id && ['whatsapp', 'manual', 'oficina_virtual'].includes(p.origen),
    posibleDoble: gemelos.get(p.id) || null,
    propuesta: conCandidatas(proponer(
      { monto: p.monto, fecha: p.dia_pago, pagador: p.pagador, cobroOrdenId: p.cobro_id, texto: p.asunto },
      datosPara(p.id))),
    // Pago por link: si se aprueba solo o por qué no (21-12-2026).
    automatico: motivosAuto.get(p.id) || null,
  }))

  const sueltos = abonos.filter((a) => !depositos.has(a.id)).map((a) => ({ a, ...proponerBanco(a, datosPara(null), pagadores) }))
  const avisos = await avisosDelAbono(organizacionId, sueltos, { historia, pagadores })
  // Contratos de trabajo (RRHH, 16-12-2026): el abono que es de una empresa con
  // contratos por pagar y calza peso a peso sale propuesto; se aprueba acá.
  let contratos = new Map()
  try {
    const { propuestasDeContratos } = await import('../rrhh/solicitudesContrato.js')
    contratos = await propuestasDeContratos({ organizacionId, abonos: sueltos.map(({ a }) => a) })
  } catch (e) { console.warn('⚠️ [Pagos] Contratos de trabajo:', e.message) }
  const itemsBanco = sueltos.map(({ a, propuesta, pagador }) => ({
    origen: 'banco',
    id: a.id,
    fecha: a.fecha,
    monto: a.abono,
    detalle: a.descripcion,
    documento: a.documento,
    pagadorBanco: pagador && { ...pagador, empresas: pagador.empresaIds.map((id) => empresas.get(id)).filter(Boolean) },
    ...avisos.get(a.id),
    propuesta: conCandidatas(propuesta),
    contratos: contratos.get(a.id) || null,
  }))

  const itemsDeposito = abonos.filter((a) => depositos.has(a.id)).map((a) => {
    const g = depositos.get(a.id)
    return { origen: 'deposito', id: a.id, fecha: a.fecha, monto: a.abono, detalle: a.descripcion, fechaDeposito: g.fechaDeposito, pagoIds: g.pagoIds }
  })

  const items = [...itemsFlow, ...itemsBanco]
  const porConfianza = {}
  for (const it of items) {
    const k = it.propuesta.confianza || 'sin_propuesta'
    porConfianza[k] = (porConfianza[k] || 0) + 1
  }
  return {
    items,
    depositos: itemsDeposito,
    enlacesPorAnular: porAnular,
    // Para «elegir otra factura» (D12): todas las pendientes, la más antigua arriba.
    pendientes: [...cobros].sort((a, b) => String(a.periodo).localeCompare(String(b.periodo))),
    resumen: {
      porConfianza,
      enBloque: items.filter(vaEnBloque).length,
      totalPorAprobar: items.reduce((s, it) => s + it.monto, 0),
      registrados: items.filter((it) => it.propuesta.confianza === 'registrado').length,
      desde: inicio,
      abonosAnteriores,
      ultimaCartola,
      empresaPropia: propia?.razon_social || null,
    },
  }
}

// ---------------------------------------------------------------------------
// Visto bueno
// ---------------------------------------------------------------------------
async function bloquearPago(c, { organizacionId, origen, id }) {
  if (origen === 'flow') {
    const { rows: [p] } = await c.query(
      `SELECT ${FILA} FROM pago_flow WHERE id = $1::uuid AND organizacion_id IS NOT DISTINCT FROM $2::uuid FOR UPDATE`,
      [id, organizacionId || null])
    if (!p) throw new ErrorPago('No existe ese pago.', 404)
    if (p.estado !== 'pagado') throw new ErrorPago('Ese pago no está pagado en Flow.')
    return { monto: Number(p.monto), fecha: p.dia_pago, medio: p.origen === 'tarjeta' ? 'tarjeta' : MEDIO_FLOW, pagador: p.pagador, fila: p }
  }
  if (origen === 'banco') {
    const propia = await empresaPropia(organizacionId, c)
    const { rows: [m] } = await c.query(
      `SELECT id, estado, abono::float8 AS abono, to_char(fecha, 'YYYY-MM-DD') AS fecha, descripcion, documento, cuenta_id, empresa_id
         FROM movimientos_bancarios WHERE id = $1::uuid AND empresa_id = $2 FOR UPDATE`,
      [id, propia?.id || null])
    if (!m) throw new ErrorPago('No existe ese movimiento en la cuenta de la oficina.', 404)
    await exigirMesAbierto(c, m.cuenta_id, m.fecha)
    if (!(m.abono > 0)) throw new ErrorPago('Solo un abono puede pagar una factura.')
    return { monto: m.abono, fecha: m.fecha, medio: 'transferencia', pagador: null, fila: m }
  }
  throw new ErrorPago('Origen inválido.')
}

/**
 * Aplica un pago a una o más facturas. Transaccional: o se aplica todo, o nada.
 * @param aplicaciones [{ cobroId, monto }]  vacío solo para una venta nueva sin factura
 */
export async function aprobar(datos) {
  const r = await aprobarPago(datos)
  // Lo que una persona confirma se recuerda: el próximo mes ese pagador sale solo.
  if (datos.origen === 'banco' && r.empresaIds.length) {
    await aprenderPagador({ organizacionId: datos.organizacionId, glosa: r.glosa, empresaIds: r.empresaIds, usuario: datos.usuario })
  }
  // El correo con que se pagó por Flow (21-12-2026): si no estaba en el CRM, la
  // próxima vez ese pago sale con su cliente en vez de «no se sabe quién pagó».
  if (datos.origen === 'flow' && r.empresaIds.length) {
    await aprenderCorreoFlow({ organizacionId: datos.organizacionId, correo: r.pagador, empresaIds: r.empresaIds, usuario: datos.usuario })
  }
  const { glosa, empresaIds, pagador, ...resultado } = r
  return resultado
}

async function aprobarPago({ organizacionId, usuario, origen, id, aplicaciones = [], via = 'sugerida', confianza = null, nota = null }) {
  return enTransaccion(async (c) => {
    const pago = await bloquearPago(c, { organizacionId, origen, id })
    const estadoActual = origen === 'flow' ? pago.fila.revision : pago.fila.estado
    if ((origen === 'flow' && estadoActual !== 'por_revisar') || (origen === 'banco' && estadoActual !== 'PENDIENTE')) {
      throw new ErrorPago('Ese pago ya fue revisado por otra persona.', 409)
    }
    const lista = (aplicaciones || []).map((a) => ({ cobroId: a.cobroId, monto: Math.round(Number(a.monto) || 0) }))
    if (lista.some((a) => !a.cobroId || a.monto <= 0)) throw new ErrorPago('Cada factura necesita un monto mayor que cero.')
    if (new Set(lista.map((a) => a.cobroId)).size !== lista.length) throw new ErrorPago('La misma factura aparece dos veces.')
    const suma = lista.reduce((s, a) => s + a.monto, 0)
    if (suma > Math.round(pago.monto) + 1) throw new ErrorPago(`Se aplican ${pesos(suma)} y el pago es de ${pesos(pago.monto)}.`)
    if (!lista.length && !(origen === 'flow' && !pago.fila.cobro_id && ['whatsapp', 'manual'].includes(pago.fila.origen))) {
      throw new ErrorPago('Elige al menos una factura (o descarta el pago).')
    }

    const resultado = []
    for (const a of lista) {
      const { rows: [cm] } = await c.query(
        `SELECT cm.id, cm.empresa_id, cm.estado, TRIM(cm.folio) AS folio, cm.monto_esperado, cm.monto_facturado, cm.monto_anulado,
                cm.tipo_dte::text AS tipo_dte,
                COALESCE((SELECT SUM(x.monto) FROM cobro_abono x WHERE x.cobro_id = cm.id), 0) AS abonado
           FROM cobro_mensual cm
          WHERE cm.id = $1::uuid AND cm.organizacion_id IS NOT DISTINCT FROM $2::uuid
          FOR UPDATE`, [a.cobroId, organizacionId || null])
      if (!cm) throw new ErrorPago('Una de las facturas no existe.', 404)
      if (cm.estado !== 'PENDIENTE_PAGO') throw new ErrorPago(`La factura ${cm.folio || ''} ya no está pendiente.`, 409)
      const saldo = saldoDeCobro({
        estado: cm.estado, montoEsperado: Number(cm.monto_esperado) || 0,
        montoFacturado: cm.monto_facturado === null ? null : Number(cm.monto_facturado),
        montoAnulado: Number(cm.monto_anulado) || 0, tipoDte: cm.tipo_dte, montoPagado: Number(cm.abonado) || 0,
      }).falta
      if (a.monto > saldo + 1) throw new ErrorPago(`A la factura ${cm.folio} le faltan ${pesos(saldo)} y se le aplican ${pesos(a.monto)}.`)

      let abonoId = null
      let marcoPagada = false
      if (a.monto >= saldo - 1) {
        await c.query(
          `UPDATE cobro_mensual
              SET estado = 'PAGADA', fecha_pago = (COALESCE($2::date, (now() AT TIME ZONE 'America/Santiago')::date) + time '12:00') AT TIME ZONE 'America/Santiago',
                  medio_pago = $3, pagado_por_nombre = COALESCE($4, pagado_por_nombre),
                  pago_registrado_por = $5::uuid, pago_registrado_nombre = $6, updated_at = now()
            WHERE id = $1::uuid`,
          [cm.id, pago.fecha, pago.medio, pago.pagador, usuario?.id || null, usuario?.nombre || null])
        marcoPagada = true
      } else {
        const { rows: [ab] } = await c.query(
          `INSERT INTO cobro_abono (cobro_id, monto, fecha, medio_pago, nota, registrado_por, registrado_nombre)
           VALUES ($1::uuid, $2, COALESCE($3::date, (now() AT TIME ZONE 'America/Santiago')::date), $4, $5, $6::uuid, $7) RETURNING id`,
          [cm.id, a.monto, pago.fecha, pago.medio,
           origen === 'flow' ? `Flow orden ${pago.fila.commerce_order}` : `Cartola: ${pago.fila.descripcion || 'abono'}`,
           usuario?.id || null, usuario?.nombre || null])
        abonoId = ab.id
      }
      await c.query(
        `INSERT INTO conciliacion_pago
            (organizacion_id, origen, pago_flow_id, movimiento_id, cobro_id, monto, via, confianza,
             aprobado_por, aprobado_nombre, abono_id, marco_pagada)
         VALUES ($1::uuid, $2, $3::uuid, $4::uuid, $5::uuid, $6, $7, $8, $9::uuid, $10, $11::uuid, $12)`,
        [organizacionId || null, origen, origen === 'flow' ? id : null, origen === 'banco' ? id : null,
         cm.id, a.monto, via, confianza, usuario?.id || null, usuario?.nombre || null, abonoId, marcoPagada])
      resultado.push({ cobroId: cm.id, empresaId: cm.empresa_id, folio: cm.folio, monto: a.monto, pagada: marcoPagada })
    }

    const sobra = Math.round(pago.monto) - suma
    const empresaIds = [...new Set(resultado.map((r) => r.empresaId))]
    // LO QUE SOBRA QUEDA DISPONIBLE · 05-12-2026. Antes solo se anotaba «por
    // revisar» y se perdía. Con un solo cliente se guarda como saldo a favor; con
    // varios no se adivina de quién es.
    if (sobra > 1 && empresaIds.length === 1) {
      await c.query(
        `INSERT INTO saldo_favor (organizacion_id, empresa_id, monto, origen_cobro_id, nota, usuario_nombre)
         VALUES ($1::uuid, $2::uuid, $3, $4::uuid, $5, $6)`,
        [organizacionId || null, empresaIds[0], sobra, resultado[0].cobroId, `Sobró del pago ${origen}:${id}`, usuario?.nombre || null])
    }
    if (resultado.length && (await leerConfig(organizacionId, c)).asientoAutomatico) {
      await asientoDePago(c, { organizacionId, usuario, origen, id, pago, aplicado: resultado, sobra, empresaPropia: await empresaPropia(organizacionId, c) })
    }
    const notaFinal = [nota, sobra > 1 ? `Saldo a favor por revisar: ${pesos(sobra)}` : null,
      !lista.length ? 'Pago de venta nueva verificado (sin factura todavía).' : null].filter(Boolean).join(' · ') || null
    if (origen === 'flow') {
      await c.query(
        `UPDATE pago_flow SET revision = 'aprobado', revisado_por = $2::uuid, revisado_nombre = $3,
                revisado_at = now(), nota_revision = $4, updated_at = now() WHERE id = $1::uuid`,
        [id, usuario?.id || null, usuario?.nombre || null, notaFinal])
    } else {
      await c.query(
        `UPDATE movimientos_bancarios SET estado = 'CONCILIADO', conciliado_at = now(), conciliado_por = $2::uuid,
                conciliado_nombre = $3, nota_conciliacion = $4 WHERE id = $1::uuid`,
        [id, usuario?.id || null, usuario?.nombre || null, notaFinal])
    }
    return { aplicado: resultado, sobra: sobra > 1 ? sobra : 0, ventaNueva: !lista.length, glosa: pago.fila.descripcion, empresaIds, pagador: pago.pagador }
  })
}

/** Deshace un visto bueno: las facturas vuelven a como estaban (casos D14, E12). */
export async function deshacer({ organizacionId, origen, id }) {
  return enTransaccion(async (c) => {
    const col = origen === 'flow' ? 'pago_flow_id' : 'movimiento_id'
    if (!['flow', 'banco'].includes(origen)) throw new ErrorPago('Origen inválido.')
    const { rows } = await c.query(
      `SELECT * FROM conciliacion_pago WHERE ${col} = $1::uuid AND organizacion_id IS NOT DISTINCT FROM $2::uuid FOR UPDATE`,
      [id, organizacionId || null])
    if (origen === 'banco') {
      const { rows: [m] } = await c.query("SELECT cuenta_id, to_char(fecha, 'YYYY-MM-DD') AS fecha FROM movimientos_bancarios WHERE id = $1::uuid", [id])
      if (m) await exigirMesAbierto(c, m.cuenta_id, m.fecha)
    }
    // El saldo a favor que dejó este pago: si ya se usó en otra factura, primero
    // hay que deshacer ese uso.
    const { rows: favor } = await c.query(
      `SELECT id, estado FROM saldo_favor WHERE nota = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid FOR UPDATE`,
      [`Sobró del pago ${origen}:${id}`, organizacionId || null])
    if (favor.some((f) => f.estado === 'aplicado')) throw new ErrorPago('El saldo a favor de este pago ya se usó en otra factura: no se puede deshacer.', 409)
    if (favor.length) await c.query('DELETE FROM saldo_favor WHERE id = ANY($1::uuid[])', [favor.map((f) => f.id)])
    await deshacerAsientoDePago(c, origen, id)
    for (const r of rows) {
      if (r.marco_pagada) {
        await c.query(
          `UPDATE cobro_mensual SET estado = 'PENDIENTE_PAGO', fecha_pago = NULL, medio_pago = NULL,
                  pagado_por_nombre = NULL, pago_registrado_por = NULL, pago_registrado_nombre = NULL,
                  pago_nota = NULL, updated_at = now()
            WHERE id = $1::uuid AND estado = 'PAGADA'`, [r.cobro_id])
      }
      if (r.abono_id) await c.query('DELETE FROM cobro_abono WHERE id = $1::uuid', [r.abono_id])
    }
    await c.query(`DELETE FROM conciliacion_pago WHERE ${col} = $1::uuid`, [id])
    if (origen === 'flow') {
      // Deshacer uno aprobado solo (21-12-2026): queda anotado y la pasada ya no
      // lo vuelve a aprobar; espera el visto bueno de una persona.
      const eraAutomatico = rows.some((r) => r.aprobado_nombre === FIRMA_LINK)
      const { rowCount } = await c.query(
        `UPDATE pago_flow SET revision = 'por_revisar', revisado_por = NULL, revisado_nombre = NULL,
                revisado_at = NULL, nota_revision = $3, updated_at = now()
          WHERE id = $1::uuid AND organizacion_id IS NOT DISTINCT FROM $2::uuid`, [id, organizacionId || null, eraAutomatico ? NOTA_DESHECHO : null])
      if (!rowCount) throw new ErrorPago('No existe ese pago.', 404)
    } else {
      const propia = await empresaPropia(organizacionId, c)
      const { rowCount } = await c.query(
        `UPDATE movimientos_bancarios SET estado = 'PENDIENTE', conciliado_at = NULL, conciliado_por = NULL,
                conciliado_nombre = NULL, nota_conciliacion = NULL
          WHERE id = $1::uuid AND empresa_id = $2`, [id, propia?.id || null])
      if (!rowCount) throw new ErrorPago('No existe ese movimiento.', 404)
      await c.query('UPDATE pago_flow SET deposito_movimiento_id = NULL WHERE deposito_movimiento_id = $1::uuid', [id])
    }
    return { facturasRevertidas: rows.length }
  })
}

/** Descartar: no es el pago de una factura (aporte, devolución, prueba). */
export async function descartar({ organizacionId, usuario, origen, id, nota }) {
  if (!String(nota || '').trim()) throw new ErrorPago('Escribe por qué se descarta.')
  if (origen === 'flow') {
    const { rowCount } = await pool.query(
      `UPDATE pago_flow SET revision = 'descartado', revisado_por = $3::uuid, revisado_nombre = $4,
              revisado_at = now(), nota_revision = $5, updated_at = now()
        WHERE id = $1::uuid AND organizacion_id IS NOT DISTINCT FROM $2::uuid AND revision = 'por_revisar'`,
      [id, organizacionId || null, usuario?.id || null, usuario?.nombre || null, String(nota).slice(0, 500)])
    if (!rowCount) throw new ErrorPago('Ese pago no está por revisar.', 409)
    return { ok: true }
  }
  if (origen === 'banco') {
    const propia = await empresaPropia(organizacionId)
    const { rows: [mov] } = await pool.query("SELECT cuenta_id, to_char(fecha, 'YYYY-MM-DD') AS fecha FROM movimientos_bancarios WHERE id = $1::uuid", [id])
    if (mov) await exigirMesAbierto(pool, mov.cuenta_id, mov.fecha)
    const { rowCount } = await pool.query(
      `UPDATE movimientos_bancarios SET estado = 'IGNORADO', conciliado_at = now(), conciliado_por = $3::uuid,
              conciliado_nombre = $4, nota_conciliacion = $5
        WHERE id = $1::uuid AND empresa_id = $2 AND estado = 'PENDIENTE'`,
      [id, propia?.id || null, usuario?.id || null, usuario?.nombre || null, String(nota).slice(0, 500)])
    if (!rowCount) throw new ErrorPago('Ese movimiento no está pendiente.', 409)
    return { ok: true }
  }
  throw new ErrorPago('Origen inválido.')
}

/** El abono del banco es un depósito de Flow: queda explicado (E08, E19). */
export async function marcarDeposito({ organizacionId, usuario, movimientoId, pagoIds }) {
  return enTransaccion(async (c) => {
    const propia = await empresaPropia(organizacionId, c)
    const { rows: [m] } = await c.query(
      `SELECT id, abono::float8 AS abono, estado, cuenta_id, to_char(fecha, 'YYYY-MM-DD') AS fecha FROM movimientos_bancarios WHERE id = $1::uuid AND empresa_id = $2 FOR UPDATE`,
      [movimientoId, propia?.id || null])
    if (!m) throw new ErrorPago('No existe ese movimiento.', 404)
    await exigirMesAbierto(c, m.cuenta_id, m.fecha)
    if (m.estado !== 'PENDIENTE') throw new ErrorPago('Ese movimiento ya fue revisado.', 409)
    const { rows } = await c.query(
      `UPDATE pago_flow SET deposito_movimiento_id = $1::uuid, updated_at = now()
        WHERE id = ANY($2::uuid[]) AND organizacion_id IS NOT DISTINCT FROM $3::uuid
          AND estado = 'pagado' AND deposito_movimiento_id IS NULL
        RETURNING neto, monto::float8 AS monto, comision::float8 AS comision, impuesto::float8 AS impuesto`, [movimientoId, pagoIds || [], organizacionId || null])
    const suma = rows.reduce((s, r) => s + Math.round(Number(r.neto) || 0), 0)
    if (!rows.length || Math.abs(suma - Math.round(m.abono)) > holguraDeposito(rows.length)) {
      throw new ErrorPago(`Los pagos suman ${pesos(suma)} y el depósito es de ${pesos(m.abono)}.`)
    }
    await c.query(
      `UPDATE movimientos_bancarios SET estado = 'CONCILIADO', conciliado_at = now(), conciliado_por = $2::uuid,
              conciliado_nombre = $3, nota_conciliacion = $4 WHERE id = $1::uuid`,
      [movimientoId, usuario?.id || null, usuario?.nombre || null, `Depósito de Flow: ${rows.length} pago(s)`])
    if ((await leerConfig(organizacionId, c)).asientoAutomatico) {
      await asientoDeDeposito(c, { usuario, movimiento: m, pagos: rows, empresaPropia: propia })
    }
    return { pagos: rows.length, suma }
  })
}

/**
 * LOS DEPÓSITOS DE FLOW SE LIGAN SOLOS · 05-12-2026. Había 82 pagos de Flow sin
 * unir a su depósito. Unirlos no marca ninguna factura (eso sigue pidiendo visto
 * bueno): solo explica de dónde viene ese abono. Exige que la suma calce.
 */
export async function ligarDepositos({ organizacionId, usuario = { nombre: 'Automático' } }) {
  const { depositos } = await bandeja(organizacionId)
  const r = { depositos: 0, pagos: 0, saltados: 0 }
  for (const d of depositos) {
    try {
      const x = await marcarDeposito({ organizacionId, usuario, movimientoId: d.id, pagoIds: d.pagoIds })
      r.depositos++; r.pagos += x.pagos
    } catch { r.saltados++ }
  }
  return r
}

/**
 * Facturas pendientes que ya tienen una transferencia reconocida por revisar: a
 * ese cliente no se le manda recordatorio (05-12-2026). Solo las que se saben por
 * quién pagó, nunca las que calzan nada más que por el monto.
 */
export async function cobrosConTransferencia(organizacionId) {
  const { items } = await bandeja(organizacionId)
  return new Set(items.filter((i) => i.origen === 'banco' && i.pagadorBanco?.via && ['exacta', 'alta', 'media'].includes(i.propuesta.confianza))
    .flatMap((i) => i.propuesta.aplicaciones.map((a) => a.cobroId)))
}

/**
 * TODO LO QUE HACE PENSAR QUE UN CLIENTE YA PAGÓ · 23-12-2026. Lo mira el cargo
 * automático a la tarjeta antes de cobrar. A propósito NO traga errores: si no se
 * puede leer, quien llama no debe cobrar (antes un fallo se leía como «nadie
 * transfirió»).
 *   cobros  → facturas con un pago propuesto por revisar, de Flow o del banco.
 *   sueltos → pagos por revisar de un cliente conocido SIN factura propuesta (el
 *             botón de la web, una transferencia que no calza), con su día.
 */
export async function senalesDePago(organizacionId) {
  const [{ items }, correos] = await Promise.all([bandeja(organizacionId), correosPorEmpresa(organizacionId)])
  const cobros = new Set()
  const sueltos = []
  for (const i of items) {
    // La renta y la oficina virtual vendida en la web se pagan aparte.
    if (i.origen === 'flow' && ['renta', 'oficina_virtual'].includes(i.tipo)) continue
    if (i.contratos) continue
    // «baja» es un pago anterior a la factura: de eso decide la fecha, en `sueltos`.
    if (i.propuesta.confianza !== 'baja' && (i.origen === 'flow' || i.pagadorBanco?.via)) {
      for (const a of i.propuesta.aplicaciones) cobros.add(a.cobroId)
    }
    // Ya calza con una factura (o con una ya pagada): no frena las otras del cliente.
    if (['exacta', 'alta', 'registrado'].includes(i.propuesta.confianza)) continue
    const empresas = i.origen === 'flow' ? [...empresasDelCorreo(i.pagador, correos)] : (i.pagadorBanco?.empresaIds || [])
    for (const empresaId of empresas) sueltos.push({ empresaId, dia: i.fecha, monto: i.monto, origen: i.origen })
  }
  return { cobros, sueltos }
}

/**
 * Liga un pago a una factura que YA estaba pagada (registrada a mano): deja
 * trazado qué pago fue, sin cambiar la factura. Deshacer solo borra el vínculo.
 */
export async function vincularYaPagada({ organizacionId, usuario, origen, id, cobroId }) {
  return enTransaccion(async (c) => {
    const pago = await bloquearPago(c, { organizacionId, origen, id })
    const pendiente = origen === 'flow' ? pago.fila.revision === 'por_revisar' : pago.fila.estado === 'PENDIENTE'
    if (!pendiente) throw new ErrorPago('Ese pago ya fue revisado por otra persona.', 409)
    const { rows: [cm] } = await c.query(
      `SELECT id, estado, TRIM(folio) AS folio FROM cobro_mensual
        WHERE id = $1::uuid AND organizacion_id IS NOT DISTINCT FROM $2::uuid FOR UPDATE`, [cobroId, organizacionId || null])
    if (!cm) throw new ErrorPago('No existe esa factura.', 404)
    if (cm.estado !== 'PAGADA') throw new ErrorPago(`La factura ${cm.folio} no figura pagada: apruébala como pago normal.`)
    const { rows: [ya] } = await c.query('SELECT 1 FROM conciliacion_pago WHERE cobro_id = $1::uuid LIMIT 1', [cm.id])
    if (ya) throw new ErrorPago(`La factura ${cm.folio} ya tiene un pago ligado.`, 409)
    await c.query(
      `INSERT INTO conciliacion_pago
          (organizacion_id, origen, pago_flow_id, movimiento_id, cobro_id, monto, via, confianza,
           aprobado_por, aprobado_nombre, abono_id, marco_pagada)
       VALUES ($1::uuid, $2, $3::uuid, $4::uuid, $5::uuid, $6, 'sugerida', 'registrado', $7::uuid, $8, NULL, false)`,
      [organizacionId || null, origen, origen === 'flow' ? id : null, origen === 'banco' ? id : null,
       cm.id, Math.round(pago.monto), usuario?.id || null, usuario?.nombre || null])
    const nota = `Ya figuraba pagada: factura ${cm.folio}`
    if (origen === 'flow') {
      await c.query(
        `UPDATE pago_flow SET revision = 'aprobado', revisado_por = $2::uuid, revisado_nombre = $3,
                revisado_at = now(), nota_revision = $4, updated_at = now() WHERE id = $1::uuid`,
        [id, usuario?.id || null, usuario?.nombre || null, nota])
    } else {
      await c.query(
        `UPDATE movimientos_bancarios SET estado = 'CONCILIADO', conciliado_at = now(), conciliado_por = $2::uuid,
                conciliado_nombre = $3, nota_conciliacion = $4 WHERE id = $1::uuid`,
        [id, usuario?.id || null, usuario?.nombre || null, nota])
    }
    return { folio: cm.folio }
  })
}

// ---------------------------------------------------------------------------
// «Marcar pagada» desde el Cobro del Mes · 23-10-2026
// ---------------------------------------------------------------------------
// Ver src/lib/pagoDeCobro.js. Ligar un pago reutiliza `aprobar` (lo mismo que
// el visto bueno de la bandeja): el pago sale de «Pagos por aprobar», queda en
// conciliacion_pago y la factura pasa a PAGADA o recibe el abono.

const DIAS_CANDIDATOS = 180

/** El cobro con lo que necesita el diálogo: empresa, folio, emisión y saldo. */
async function cobroParaPagar(c, organizacionId, cobroId, { bloquear = false } = {}) {
  const { rows: [cm] } = await c.query(
    `SELECT cm.id, cm.empresa_id, e.razon_social, TRIM(cm.folio) AS folio, cm.estado, cm.es_prueba,
            to_char(cm.periodo, 'YYYY-MM') AS periodo,
            to_char(cm.fecha_emision AT TIME ZONE 'America/Santiago', 'YYYY-MM-DD') AS emision,
            cm.monto_esperado, cm.monto_facturado, cm.monto_anulado, cm.tipo_dte::text AS tipo_dte,
            COALESCE((SELECT SUM(a.monto) FROM cobro_abono a WHERE a.cobro_id = cm.id), 0) AS abonado
       FROM cobro_mensual cm JOIN empresa e ON e.id = cm.empresa_id
      WHERE cm.id = $1::uuid AND cm.organizacion_id IS NOT DISTINCT FROM $2::uuid
      ${bloquear ? 'FOR UPDATE OF cm' : ''}`, [cobroId, organizacionId || null])
  if (!cm) return null
  const s = saldoDeCobro({
    estado: cm.estado, montoEsperado: Number(cm.monto_esperado) || 0,
    montoFacturado: cm.monto_facturado === null ? null : Number(cm.monto_facturado),
    montoAnulado: Number(cm.monto_anulado) || 0, tipoDte: cm.tipo_dte, montoPagado: Number(cm.abonado) || 0,
  })
  return {
    id: cm.id, empresaId: cm.empresa_id, empresa: cm.razon_social, folio: cm.folio, estado: cm.estado,
    esPrueba: cm.es_prueba === true, periodo: cm.periodo, emision: cm.emision,
    bruto: Math.round(s.bruto), pagado: Math.round(s.pagado), saldo: Math.round(s.falta),
  }
}

/**
 * Los pagos que todavía no tienen dueño (Flow por revisar y abonos de la
 * cartola sin conciliar), ordenados por lo probable que sean de ESTA factura.
 */
export async function candidatosDeCobro({ organizacionId, cobroId }) {
  const cobro = await cobroParaPagar(pool, organizacionId, cobroId)
  if (!cobro) throw new ErrorPago('No existe esa factura.', 404)
  const { ordenados, sugerido: mejor, cobros, cartola, cartolaHasta, cartolaSinFecha, cuentaBanco } = await puntuarCandidatos(organizacionId, cobro)
  return {
    cobro,
    // Para repartir un pago entre varias facturas de la empresa (04-11-2026).
    facturasEmpresa: cobros
      .filter((c) => c.empresaId === cobro.empresaId)
      .sort((a, b) => String(a.periodo).localeCompare(String(b.periodo)) || String(a.emision).localeCompare(String(b.emision)))
      .map(({ id, folio, periodo, emision, vence, saldo }) => ({ id, folio, periodo, emision, vence, saldo: Math.round(saldo) })),
    sugerido: mejor,
    candidatos: ordenados.slice(0, 200).map(paraLaPantalla),
    cartola,
    cartolaHasta,
    cartolaSinFecha,
    cuentaBanco,
  }
}

// `otraFactura` viaja solo con folio y empresa: la fila completa no hace falta.
const paraLaPantalla = ({ otraFactura, ...x }) => ({
  ...x, otraFactura: otraFactura ? { folio: otraFactura.folio, empresa: otraFactura.empresa } : null,
})

// ---------------------------------------------------------------------------
// EL PUNTAJE, SEPARADO DEL COBRO · 11-12-2026
// ---------------------------------------------------------------------------
// Antes vivía dentro de candidatosDeCobro y necesitaba un cobro de la base. La
// factura única con «El cliente ya pagó» (abono de la cartola) busca el abono
// ANTES de que exista la factura: no hay id, folio ni fecha de emisión, solo la
// empresa y el total. Por eso el puntaje recibe un cobro «de papel»:
//   cobro = { id|null, empresaId|null, empresa, folio|null, emision|null, saldo }
//   · sin emisión: no se compara con la fecha de la factura (puntajePago ya se
//     salta ese bloque) y no hay ventana de cartola que revisar.
//   · sin id: nada sale «propuesto»; `otraFactura` sigue avisando si el motor
//     cree que el abono es de otra factura pendiente.
//   · origenes: sin 'flow' no se consulta Flow (el abono es una transferencia).
//   · excluirReservados: saca los abonos que ya tienen dueño aunque sigan
//     PENDIENTE (ligados a medias, la renta que lo registró, o un depósito de Flow).
async function puntuarCandidatos(organizacionId, cobro, { origenes = ['flow', 'banco'], excluirReservados = false } = {}) {
  const conFlow = origenes.includes('flow')
  const conBanco = origenes.includes('banco')
  const [cobros, correos, yaPagadas, nombres, empresas, propia] = await Promise.all([
    cobrosPendientes(organizacionId), correosPorEmpresa(organizacionId), cobrosYaPagados(organizacionId),
    conFlow ? nombresPorCorreo(organizacionId) : new Map(), nombresDeEmpresas(organizacionId), empresaPropia(organizacionId),
  ])
  const datos = { cobros, correos, yaPagadas }
  const desde = new Date(Date.now() - DIAS_CANDIDATOS * 864e5).toLocaleDateString('en-CA', { timeZone: 'America/Santiago' })

  const { rows: flowRows } = conFlow
    ? await pool.query(
      `SELECT ${FILA} FROM pago_flow
        WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid AND estado = 'pagado' AND revision = 'por_revisar'
          AND COALESCE(fecha_pago, created_at) >= $2::date
        ORDER BY fecha_pago DESC NULLS LAST LIMIT 300`, [organizacionId || null, desde])
    : { rows: [] }
  const gemelos = flowRows.length ? await gemelosFlow(organizacionId, desde) : new Map()
  let bancoRows = []
  // HASTA DÓNDE LLEGA LA CARTOLA · 10-11-2026. «Solo muestra los depósitos de
  // mayo» no eran fechas malas: la cartola de la oficina no se cargaba desde el
  // 09-06 y llegaba al 29-05. El diálogo ahora lo dice, en vez de mostrar una
  // lista corta que parece un error.
  let cartolaHasta = null
  let cartolaSinFecha = null
  // LA CUENTA QUE SE PUEDE BAJAR SOLA · 16-11-2026. Con la cartola atrasada, el
  // diálogo ofrece bajarla del banco con el robot (Bancos → sincronizar). Para
  // eso necesita saber qué cuenta es, si tiene la clave guardada y cuándo se
  // intentó por última vez (para no lanzar el robot en cada factura que se abre).
  let cuentaBanco = null
  if (propia) {
    // LA CARTOLA NO CUBRE ESTA FACTURA · 01-12-2026. La de la oficina tiene
    // feb-may y noviembre, con un hueco de junio a octubre: un pago de agosto
    // de una factura de agosto no puede aparecer, y la lista mostraba abonos de
    // noviembre de otros clientes «por monto». Si en los 60 días desde la
    // emisión no hay NI UN movimiento, y la cartola ya pasó esa ventana (si no,
    // es solo que está atrasada, y eso se avisa aparte), el diálogo abre
    // directo en «registrar con fecha». Caso: PARTY CARS, folio 1366.
    const { rows: [u] } = await pool.query(
      `SELECT to_char(max(fecha), 'YYYY-MM-DD') AS hasta,
              to_char($2::date + 60, 'YYYY-MM-DD') AS fin_ventana,
              COUNT(*) FILTER (WHERE fecha BETWEEN $2::date AND $2::date + 60)::int AS en_ventana
         FROM movimientos_bancarios WHERE empresa_id = $1`, [propia.id, cobro.emision || null])
    cartolaHasta = u?.hasta || null
    if (cobro.emision && u?.hasta && u.fin_ventana <= u.hasta && u.en_ventana === 0) {
      cartolaSinFecha = { desde: cobro.emision, hasta: u.fin_ventana }
    }
    const { rows: cuentas } = await pool.query(
      `SELECT id, banco, organizacion_id, empresa_id, (usuario_encrypted IS NOT NULL AND clave_encrypted IS NOT NULL) AS con_clave,
              ultima_sincronizacion, ultimo_resultado
         FROM cuenta_bancaria WHERE empresa_id = $1 AND activo
        ORDER BY (usuario_encrypted IS NULL), created_at`, [propia.id])
    const c = cuentas.find((x) => bancoConRobot(x.banco))
    if (c) {
      cuentaBanco = {
        // La cuenta de la oficina entra con la clave del .env (30-11-2026).
        id: c.id, banco: c.banco, conClave: c.con_clave || await usaClaveDelEnv(c),
        ultimaSincronizacion: c.ultima_sincronizacion, ultimoResultado: c.ultimo_resultado,
      }
    }
    if (conBanco) {
      ;({ rows: bancoRows } = await pool.query(
        `SELECT m.id, to_char(m.fecha, 'YYYY-MM-DD') AS fecha, m.descripcion, m.documento, m.abono::float8 AS abono
           FROM movimientos_bancarios m
          WHERE m.empresa_id = $1 AND m.abono > 0 AND m.estado = 'PENDIENTE' AND m.fecha >= $2::date
          ${excluirReservados ? `AND NOT EXISTS (SELECT 1 FROM conciliacion_pago cp WHERE cp.movimiento_id = m.id)
            AND NOT EXISTS (SELECT 1 FROM renta_contrato rc WHERE rc.movimiento_id = m.id)
            AND NOT EXISTS (SELECT 1 FROM pago_flow p WHERE p.deposito_movimiento_id = m.id)` : ''}
          ORDER BY m.fecha DESC LIMIT 300`, [propia.id, desde]))
    }
  }

  const quienes = bancoRows.length ? await datosDePagadores(organizacionId) : {}
  const evaluar = (base, pagoMotor) => {
    const empresasPagador = [...new Set([...empresasDelCorreo(pagoMotor.pagador, correos), ...(pagoMotor.empresasPista || [])])]
    const { puntos, razones, cuadra } = puntajePago(pagoMotor, cobro, { empresasDelPagador: empresasPagador })
    const propuesta = proponer(pagoMotor, datos)
    const propuesto = propuesta.aplicaciones.some((a) => a.cobroId === cobro.id)
    // El pago suma exacto varias facturas: decir «sobran» sería engañoso (04-11-2026).
    const sumaVarias = propuesto && propuesta.aplicaciones.length > 1 && !propuesta.excedente
    return {
      ...base, puntos, cuadra, propuesto,
      razones: sumaVarias
        ? [...razones.filter((r) => !r.startsWith('Sobran')), `Suma exacto ${propuesta.aplicaciones.length} facturas de la empresa`]
        : razones,
      // Si el motor lo propone para OTRA factura, se avisa: no se esconde.
      otraFactura: !propuesto && propuesta.aplicaciones.length
        ? (porIdDe(cobros, yaPagadas).get(propuesta.aplicaciones[0].cobroId) || null) : null,
      empresasPagador: empresasPagador.map((id) => empresas.get(id)).filter(Boolean).sort(),
    }
  }
  const candidatos = [
    ...flowRows.map((p) => evaluar({
      origen: 'flow', id: p.id, fecha: p.dia_pago, monto: Number(p.monto), pagador: p.pagador,
      pagadorNombre: nombres.get(String(p.pagador || '').trim().toLowerCase()) || null,
      detalle: p.asunto, orden: p.commerce_order, medio: p.medio,
      posibleDoble: gemelos.get(p.id) || null,
    }, { monto: p.monto, fecha: p.dia_pago, pagador: p.pagador, cobroOrdenId: p.cobro_id, texto: p.asunto })),
    ...bancoRows.map((a) => {
      const quien = identificarPagador(a.descripcion, quienes)
      return evaluar({
        origen: 'banco', id: a.id, fecha: a.fecha, monto: a.abono, pagador: null, pagadorNombre: quien.identidad?.nombre || null,
        detalle: [a.descripcion, Number(a.documento) ? `doc. ${a.documento}` : ''].filter(Boolean).join(' · '),
      }, { monto: a.abono, fecha: a.fecha, texto: `${a.descripcion || ''} ${/[^\d\s]/.test(a.documento || '') ? a.documento : ''}`, empresasPista: quien.empresaIds })
    }),
  ]
  const ordenados = ordenarCandidatos(candidatos)
  const mejorFlow = sugerido(ordenados.filter((x) => x.origen === 'flow'))
  const mejorBanco = sugerido(ordenados.filter((x) => x.origen === 'banco'))
  return {
    ordenados,
    sugerido: { flow: mejorFlow, banco: mejorBanco },
    cobros,
    yaPagadas,
    cartola: !!propia,
    cartolaHasta,
    cartolaSinFecha,
    cuentaBanco,
  }
}

const porIdDe = (cobros, yaPagadas) => new Map([...cobros, ...yaPagadas].map((c) => [c.id, c]))

// ---------------------------------------------------------------------------
// EL ABONO DE LA CARTOLA, ANTES DE EMITIR · 11-12-2026
// ---------------------------------------------------------------------------
// Facturación › Factura Única › «El cliente ya pagó» con transferencia: el
// cliente ya transfirió y el equipo ve el abono en la cartola de la oficina.
// Antes la factura quedaba PAGADA sin conciliar y había que ir a Bancos a
// ligar el abono a mano. Ahora se elige el abono al emitir y, apenas sale el
// folio, se liga con `pagarCobro` (lo mismo que el Cobro del Mes): PAGADA con
// la fecha del abono, conciliacion_pago, movimiento CONCILIADO, pagador
// aprendido y asiento. Aquí, solo la lista y la revisión de antes de emitir.
const ES_UUID_PAGO = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// ¿LA GLOSA NOMBRA A LA EMPRESA? · 11-12-2026 (QA). glosaNombraA (la de la renta)
// busca la primera palabra como subcadena y daba falsos positivos: «INVERSIONES
// BETA» ~ «INVERSIONES ALFA», «RED» ~ «CREDITO», «MAR» ~ «MARIA». Aquí la pista
// suma puntos, así que es más estricta: palabras COMPLETAS, sin las genéricas, y
// al menos una distintiva de 4 letras o más.
const PALABRAS_GENERICAS = new Set([
  'INVERSIONES', 'INVERSION', 'SERVICIOS', 'SERVICIO', 'ASESORIAS', 'ASESORIA', 'COMERCIAL', 'COMERCIALIZADORA', 'SOCIEDAD',
  'EMPRESA', 'EMPRESAS', 'CONSTRUCTORA', 'INMOBILIARIA', 'TRANSPORTES', 'CONSULTORES', 'CONSULTORIA', 'INGENIERIA',
  'IMPORTADORA', 'EXPORTADORA', 'DISTRIBUIDORA', 'GRUPO', 'CHILE', 'COMPANIA', 'SPA', 'LTDA', 'LIMITADA', 'EIRL', 'CIA',
  'TRANSF', 'TRANSFERENCIA', 'ABONO', 'PAGO', 'CUENTA', 'DESDE', 'PARA', 'Y', 'E', 'DE', 'DEL', 'LA', 'LAS', 'EL', 'LOS', 'SA',
])
const palabrasDe = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase()
  .replace(/[^A-Z0-9 ]/g, ' ').split(/\s+/).filter(Boolean)
export const glosaNombraEmpresa = (glosa, razonSocial) => {
  const enGlosa = new Set(palabrasDe(glosa))
  return palabrasDe(razonSocial).some((p) => p.length >= 4 && !PALABRAS_GENERICAS.has(p) && enGlosa.has(p))
}

/**
 * Los abonos sin conciliar que pueden ser el pago de una factura que todavía
 * no existe. Solo la cartola (una transferencia), sin los que ya tienen dueño.
 * @returns {{ total, candidatos, sugerido, cartola, cartolaHasta }}
 */
export async function candidatosAntesDeEmitir({ organizacionId, empresaId = null, razonSocial = null, neto }) {
  let idEmpresa = null
  let nombre = String(razonSocial || '').trim().slice(0, 150) || null
  if (empresaId && empresaId !== 'EXTERNO' && empresaId !== 'SIN_ID') {
    if (!ES_UUID_PAGO.test(String(empresaId))) throw new ErrorPago('Esa empresa no es de tu organización.', 404)
    const { rows: [e] } = await pool.query(
      'SELECT id, razon_social FROM empresa WHERE id = $1::uuid AND organizacion_id IS NOT DISTINCT FROM $2::uuid',
      [empresaId, organizacionId || null])
    if (!e) throw new ErrorPago('Esa empresa no es de tu organización.', 404)
    idEmpresa = e.id
    nombre = e.razon_social || nombre
  }
  const total = montosDeCobro({ montoEsperado: neto, tipoDte: 33 }).bruto
  const cobro = { id: null, empresaId: idEmpresa, empresa: nombre, folio: null, emision: null, saldo: total }
  const r = await puntuarCandidatos(organizacionId, cobro, { origenes: ['banco'], excluirReservados: true })
  let ordenados = r.ordenados
  let mejor = r.sugerido.banco
  // Un cliente nuevo (o que nunca pagó por transferencia) no tiene pagador
  // aprendido: si la glosa lo nombra, cuenta como pista fuerte.
  if (nombre) {
    let cambio = false
    ordenados = ordenados.map((c) => {
      if (c.razones.some((t) => t.startsWith('El pagador es de') || t.startsWith('El correo'))) return c
      if (!glosaNombraEmpresa(c.detalle, nombre)) return c
      cambio = true
      return { ...c, puntos: c.puntos + 50, razones: [`La glosa nombra a ${nombre}`, ...c.razones] }
    })
    if (cambio) {
      ordenados = ordenarCandidatos(ordenados)
      mejor = sugerido(ordenados)
    }
  }
  const limpio = (c) => (c ? paraLaPantalla(c) : null)
  return {
    total,
    candidatos: ordenados.slice(0, 100).map(paraLaPantalla),
    sugerido: limpio(mejor),
    cartola: r.cartola,
    cartolaHasta: r.cartolaHasta,
  }
}

/**
 * Revisa, ANTES de abrir el SII, que el abono elegido pueda pagar la factura.
 * Solo lectura: la reserva de verdad es el FOR UPDATE de `aprobar` al ligarlo.
 * Si el monto no calza con el total con IVA, hay que confirmarlo
 * (`aceptarDiferencia`), igual que en el Cobro del Mes.
 * @returns {{ id, fecha, abono, total, descripcion, sobra, falta }}
 */
export async function revisarAbonoParaEmitir({ organizacionId, movimientoId, total, aceptarDiferencia = false }, cliente = pool) {
  if (!ES_UUID_PAGO.test(String(movimientoId || ''))) throw new ErrorPago('Ese abono no es válido.')
  const propia = await empresaPropia(organizacionId, cliente)
  if (!propia) throw new ErrorPago('No se encontró la cuenta de la oficina: emite sin elegir abono.', 404)
  const { rows: [m] } = await cliente.query(
    `SELECT m.id, m.estado, m.abono::float8 AS abono, to_char(m.fecha, 'YYYY-MM-DD') AS fecha, m.descripcion, m.cuenta_id,
            EXISTS (SELECT 1 FROM conciliacion_pago cp WHERE cp.movimiento_id = m.id) AS ya_ligado,
            EXISTS (SELECT 1 FROM pago_flow p WHERE p.deposito_movimiento_id = m.id) AS deposito_flow,
            (SELECT e.razon_social FROM renta_contrato rc JOIN empresa e ON e.id = rc.empresa_id WHERE rc.movimiento_id = m.id LIMIT 1) AS renta_de
       FROM movimientos_bancarios m
      WHERE m.id = $1::uuid AND m.empresa_id = $2`, [movimientoId, propia.id])
  if (!m) throw new ErrorPago('Ese abono no está en la cartola de la oficina.', 404)
  if (!(m.abono > 0)) throw new ErrorPago('Solo un abono puede pagar una factura.')
  if (m.estado !== 'PENDIENTE' || m.ya_ligado) throw new ErrorPago('Ese abono ya está conciliado (o ignorado) en Bancos: elige otro o desmárcalo.', 409)
  if (m.renta_de) throw new ErrorPago(`Ese abono ya pagó la Operación Renta de ${m.renta_de}.`, 409)
  if (m.deposito_flow) throw new ErrorPago('Ese abono es un depósito de Flow, no la transferencia de un cliente.', 409)
  await exigirMesAbierto(cliente, m.cuenta_id, m.fecha)
  const abono = Math.round(m.abono)
  const t = Math.round(Number(total) || 0)
  const sobra = abono - t > 1 ? abono - t : 0
  const falta = t - abono > 1 ? t - abono : 0
  if ((sobra || falta) && !aceptarDiferencia) {
    const e = new ErrorPago(falta
      ? `El abono es de ${pesos(abono)} y la factura suma ${pesos(t)} con IVA: quedaría como pago parcial y la factura seguiría pendiente por ${pesos(falta)}. Si es este abono, marca la confirmación y emite de nuevo.`
      : `El abono es de ${pesos(abono)} y la factura suma ${pesos(t)} con IVA: sobran ${pesos(sobra)}, que quedan como saldo a favor del cliente. Si es este abono, marca la confirmación y emite de nuevo.`, 409)
    e.diferencia = { abono, total: t }
    throw e
  }
  // `total`: contra qué se revisó; pagarAlEmitir lo compara con lo que dejó el robot.
  return { id: m.id, fecha: m.fecha, abono, total: t, descripcion: m.descripcion, sobra, falta }
}

/**
 * Marca pagada (o abona) una factura desde el Cobro del Mes.
 *   · con `pago` ({ origen: 'flow'|'banco', id }): se liga ese pago (aprobar).
 *     Si el monto no calza con el saldo hay que confirmarlo (`aceptarDiferencia`).
 *     `otrasFacturas`: más facturas de la misma empresa que paga ese mismo pago.
 *   · sin `pago`: medio a mano (transferencia, efectivo, cheque, tarjeta, otro),
 *     con fecha, quién pagó y nota; queda quién lo registró.
 */
export async function pagarCobro({
  organizacionId, usuario, cobroId, medio, pago = null, fecha = null, pagadoPor = null, nota = null, aceptarDiferencia = false,
  otrasFacturas = [],
  // Desde dónde se ligó, para la nota del abono (11-12-2026: también al emitir).
  desde = 'Cobranza',
}) {
  const textoNota = String(nota || '').trim().slice(0, 500) || null
  const quien = String(pagadoPor || '').trim().slice(0, 150) || null

  if (pago) {
    if (!['flow', 'banco'].includes(pago.origen) || !/^[0-9a-f-]{36}$/i.test(String(pago.id || ''))) {
      throw new ErrorPago('Ese pago no es válido.')
    }
    const cobro = await cobroParaPagar(pool, organizacionId, cobroId)
    if (!cobro) throw new ErrorPago('No existe esa factura.', 404)
    if (cobro.esPrueba) throw new ErrorPago('Es un cobro de prueba: no se liga a un pago real.', 409)
    if (cobro.estado !== 'PENDIENTE_PAGO') {
      throw new ErrorPago(cobro.estado === 'PAGADA' ? 'Esa factura ya figura pagada.' : 'Solo se liga un pago a una factura emitida y pendiente.', 409)
    }
    const otras = []
    for (const id of new Set((Array.isArray(otrasFacturas) ? otrasFacturas : []).map(String))) {
      if (id === cobroId) continue
      if (!/^[0-9a-f-]{36}$/i.test(id)) throw new ErrorPago('Una de las facturas no es válida.')
      const o = await cobroParaPagar(pool, organizacionId, id)
      if (!o) throw new ErrorPago('Una de las facturas no existe.', 404)
      if (o.empresaId !== cobro.empresaId) throw new ErrorPago('Un pago solo se reparte entre facturas de la misma empresa.')
      if (o.esPrueba) throw new ErrorPago(`La factura ${o.folio || ''} es de prueba: no se liga a un pago real.`, 409)
      if (o.estado !== 'PENDIENTE_PAGO') throw new ErrorPago(`La factura ${o.folio || ''} no está pendiente.`, 409)
      otras.push(o)
    }
    const facturas = [cobro, ...otras]
    const monto = await montoDelPago(organizacionId, pago)
    const { aplicaciones, sobra, falta, sinPlata } = repartirPago(monto, facturas)
    if (sinPlata.length) {
      const sinNada = facturas.filter((f) => sinPlata.includes(f.id)).map((f) => f.folio || 's/folio').join(', ')
      throw new ErrorPago(`El pago de ${pesos(monto)} no alcanza para la factura ${sinNada}: desmárcala.`)
    }
    if ((sobra || falta) && !aceptarDiferencia) {
      const debe = facturas.reduce((s, f) => s + f.saldo, 0)
      const cuales = facturas.length > 1 ? `las ${facturas.length} facturas deben` : 'la factura debe'
      const e = new ErrorPago(falta
        ? `El pago es de ${pesos(monto)} y ${cuales} ${pesos(debe)}: quedaría como abono parcial. ¿Confirmas?`
        : `El pago es de ${pesos(monto)} y ${cuales} ${pesos(debe)}: sobran ${pesos(sobra)} que quedan anotados para revisar. ¿Confirmas?`, 409)
      e.diferencia = { monto, saldo: debe }
      throw e
    }
    const r = await aprobar({
      organizacionId, usuario, origen: pago.origen, id: pago.id, aplicaciones,
      via: 'manual', nota: [`Ligado desde ${desde}`, textoNota].filter(Boolean).join(' · '),
    })
    const pagadas = r.aplicado.filter((a) => a.pagada).map((a) => a.cobroId)
    if (pagadas.length) {
      await pool.query(
        `UPDATE cobro_mensual SET pago_nota = COALESCE($2, pago_nota), pagado_por_nombre = COALESCE($3, pagado_por_nombre)
          WHERE id = ANY($1::uuid[])`, [pagadas, textoNota, quien])
    }
    return { ...r, folio: cobro.folio, empresa: cobro.empresa, ligado: true }
  }

  const error = errorDePagoManual({ medio, fecha, nota: textoNota }, hoyChileIso())
  if (error) throw new ErrorPago(error)
  return enTransaccion(async (c) => {
    const cobro = await cobroParaPagar(c, organizacionId, cobroId, { bloquear: true })
    if (!cobro) throw new ErrorPago('No existe esa factura.', 404)
    if (cobro.estado === 'PAGADA') throw new ErrorPago('Esa factura ya figura pagada.', 409)
    if (cobro.estado === 'ANULADA') throw new ErrorPago('Esa factura está anulada por una nota de crédito: no se le puede registrar un pago.', 409)
    if (cobro.estado === 'POR_EMITIR') throw new ErrorPago('Ese cobro todavía no tiene factura emitida. Emítela antes de registrar el pago.', 409)
    const { rows: [cm] } = await c.query(
      `UPDATE cobro_mensual
          SET estado = 'PAGADA',
              fecha_pago = (COALESCE($2::date, (now() AT TIME ZONE 'America/Santiago')::date) + time '12:00') AT TIME ZONE 'America/Santiago',
              medio_pago = $3, pagado_por_nombre = COALESCE($4, pagado_por_nombre), pago_nota = $5,
              pago_registrado_por = $6::uuid, pago_registrado_nombre = $7, updated_at = now()
        WHERE id = $1::uuid AND estado IN ('PENDIENTE_PAGO', 'PENDIENTE_RECIBO')
        RETURNING id, TRIM(folio) AS folio`,
      [cobroId, fecha || null, medio, quien, textoNota, usuario?.id || null, usuario?.nombre || null])
    if (!cm) throw new ErrorPago('La factura cambió mientras la marcabas: recarga e intenta de nuevo.', 409)
    // `monto`: lo que se pagó, o sea lo que debía. Lo usa el aviso al cliente (10-11-2026).
    return { folio: cobro.folio, empresa: cobro.empresa, ligado: false, medio, monto: cobro.saldo }
  })
}

async function montoDelPago(organizacionId, pago) {
  if (pago.origen === 'flow') {
    const { rows: [p] } = await pool.query(
      `SELECT monto, estado, revision FROM pago_flow WHERE id = $1::uuid AND organizacion_id IS NOT DISTINCT FROM $2::uuid`,
      [pago.id, organizacionId || null])
    if (!p) throw new ErrorPago('No existe ese pago.', 404)
    if (p.estado !== 'pagado') throw new ErrorPago('Ese pago no está pagado en Flow.')
    if (p.revision !== 'por_revisar') throw new ErrorPago('Ese pago ya está ligado a otra factura (o se descartó).', 409)
    return Math.round(Number(p.monto))
  }
  const propia = await empresaPropia(organizacionId)
  const { rows: [m] } = await pool.query(
    `SELECT abono::float8 AS abono, estado FROM movimientos_bancarios WHERE id = $1::uuid AND empresa_id = $2`,
    [pago.id, propia?.id || null])
  if (!m) throw new ErrorPago('No existe ese movimiento en la cuenta de la oficina.', 404)
  if (m.estado !== 'PENDIENTE') throw new ErrorPago('Ese abono ya está conciliado con otra factura.', 409)
  return Math.round(Number(m.abono))
}

const hoyChileIso = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Santiago' })

/** Abonos de la cartola anteriores a una fecha: se archivan como históricos. */
export async function archivarAnteriores({ organizacionId, usuario, hasta }) {
  if (!ES_DIA.test(hasta || '')) throw new ErrorPago('Fecha inválida.')
  const propia = await empresaPropia(organizacionId)
  if (!propia) throw new ErrorPago('No se encontró la empresa de la oficina.', 404)
  const { rowCount } = await pool.query(
    `UPDATE movimientos_bancarios SET estado = 'IGNORADO', conciliado_at = now(), conciliado_por = $3::uuid,
            conciliado_nombre = $4, nota_conciliacion = 'Histórico: anterior al inicio de la conciliación'
      WHERE empresa_id = $1 AND estado = 'PENDIENTE' AND abono > 0 AND fecha < $2::date`,
    [propia.id, hasta, usuario?.id || null, usuario?.nombre || null])
  return { archivados: rowCount }
}

/**
 * En bloque: `tipo = 'aprobables'` aprueba lo «exacta» y «alta» sin excedente
 * (D11, D37); `tipo = 'registrados'` liga los que ya figuraban pagados. Las
 * pantallas mandan `ids`: se aprueba lo que la persona tiene a la vista (22-12-2026).
 */
export async function aprobarEnBloque({ organizacionId, usuario, ids = null, tipo = 'aprobables' }) {
  const { items } = await bandeja(organizacionId)
  if (tipo === 'registrados') {
    let ligados = 0
    const saltados = []
    for (const it of items.filter((x) => x.propuesta.confianza === 'registrado' && (!ids || ids.includes(x.id)))) {
      try {
        await vincularYaPagada({ organizacionId, usuario, origen: it.origen, id: it.id, cobroId: it.propuesta.aplicaciones[0].cobroId })
        ligados++
      } catch (e) { saltados.push({ id: it.id, motivo: e.message }) }
    }
    return { aprobados: ligados, monto: 0, saltados }
  }
  const elegibles = items.filter((it) => vaEnBloque(it) && (!ids || ids.includes(it.id)))
  let aprobados = 0; let monto = 0
  const saltados = []
  for (const it of elegibles) {
    try {
      await aprobar({
        organizacionId, usuario, origen: it.origen, id: it.id,
        aplicaciones: it.propuesta.aplicaciones.map(({ cobroId, monto: m }) => ({ cobroId, monto: m })),
        via: it.propuesta.confianza === 'exacta' && it.origen === 'flow' ? 'orden' : 'sugerida',
        confianza: it.propuesta.confianza,
      })
      aprobados++; monto += it.monto
    } catch (e) {
      // Dos pagos que apuntaban a la misma factura: el segundo ya no calza (D26).
      saltados.push({ id: it.id, motivo: e.message })
    }
  }
  return { aprobados, monto, saltados }
}

export const enBloque = EN_BLOQUE
