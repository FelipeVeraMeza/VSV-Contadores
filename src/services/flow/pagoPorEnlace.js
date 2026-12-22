// ============================================================================
// PAGO POR LINK DE FLOW, APROBADO SOLO · 21-12-2026
// ----------------------------------------------------------------------------
// Las reglas están en src/lib/pagoPorEnlace.js. Esto busca los pagos, aplica la
// decisión con la MISMA aprobación de «Pagos por aprobar» (pagosFlow.aprobar) y
// deja la firma «Sistema · pago por link de Flow» en la factura, el pago, la
// conciliación y la bitácora. Se deshace igual que uno aprobado a mano.
//
// Se llama desde tres lugares (el primero que llegue lo aprueba; los otros ven
// que ya no está «por revisar» y no hacen nada):
//   · el aviso de Flow al pagar (flow.controllers.js → efectosDePago)
//   · la vuelta del cliente desde Flow (mismo camino)
//   · la pasada de Flow cada 30 minutos y «Traer pagos de Flow»
//
// Nunca lanza: si algo falla, el pago queda en «Pagos por aprobar», como antes.
// ============================================================================
import { pool } from '../../database/db.js'
import { decidirPagoPorLink, facturasDelLink, textoAutomatico } from '../../lib/pagoPorEnlace.js'
import { saldoDeCobro } from '../../lib/montosCobro.js'
import { leerConfig } from '../bancos/comun.js'
import { registrarComo } from '../../utils/bitacora.js'
import * as pf from './pagosFlow.js'

export const FIRMA = pf.FIRMA_LINK
const USUARIO = Object.freeze({ id: null, nombre: FIRMA })
const pesos = (n) => `$${Math.round(Number(n) || 0).toLocaleString('es-CL')}`
const ES_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Las facturas que nombran los links, con su saldo y si ya tienen un pago ligado. */
export async function facturasDeLinks(organizacionId, ids, cliente = pool) {
  const validos = [...new Set(ids)].filter((x) => ES_UUID.test(String(x)))
  if (!validos.length) return new Map()
  const { rows } = await cliente.query(
    `SELECT cm.id, TRIM(cm.folio) AS folio, cm.estado, cm.monto_esperado, cm.monto_facturado, cm.monto_anulado,
            cm.tipo_dte::text AS tipo_dte, cm.es_prueba,
            to_char(cm.fecha_pago AT TIME ZONE 'America/Santiago', 'YYYY-MM-DD') AS fecha_pago,
            COALESCE((SELECT SUM(a.monto) FROM cobro_abono a WHERE a.cobro_id = cm.id), 0) AS abonado,
            EXISTS (SELECT 1 FROM conciliacion_pago cp WHERE cp.cobro_id = cm.id) AS con_pago
       FROM cobro_mensual cm
      WHERE cm.id = ANY($1::uuid[]) AND cm.organizacion_id IS NOT DISTINCT FROM $2::uuid`,
    [validos, organizacionId || null])
  return new Map(rows.map((r) => [r.id, {
    id: r.id, folio: r.folio, estado: r.estado, esPrueba: Boolean(r.es_prueba), fechaPago: r.fecha_pago, conPagoLigado: Boolean(r.con_pago),
    saldo: r.estado === 'PENDIENTE_PAGO' ? saldoDeCobro({
      estado: r.estado, montoEsperado: Number(r.monto_esperado) || 0,
      montoFacturado: r.monto_facturado === null ? null : Number(r.monto_facturado),
      montoAnulado: Number(r.monto_anulado) || 0, tipoDte: r.tipo_dte, montoPagado: Number(r.abonado) || 0,
    }).falta : 0,
  }]))
}

const comoPago = (p) => ({
  id: p.id, origen: p.origen, estado: p.estado, revision: p.revision, monto: Number(p.monto),
  fecha: p.dia_pago, cobroId: p.cobro_id, detalle: p.detalle, orden: p.commerce_order,
})

/** Los pagos por link de factura que Flow dio por pagados y nadie ha revisado. */
export async function pagosPorLinkSinRevisar(organizacionId, ids = null, cliente = pool) {
  const { rows } = await cliente.query(
    `SELECT id, origen, estado, revision, monto, cobro_id, detalle, commerce_order,
            to_char(fecha_pago AT TIME ZONE 'America/Santiago', 'YYYY-MM-DD') AS dia_pago
       FROM pago_flow
      WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid AND origen = 'cobro' AND estado = 'pagado' AND revision = 'por_revisar'
        AND (cobro_id IS NOT NULL OR (detalle ? 'cobros'))
        -- Uno que alguien deshizo a mano ya no se aprueba solo.
        AND COALESCE(nota_revision, '') <> $3
        AND ($2::uuid[] IS NULL OR id = ANY($2::uuid[]))
      ORDER BY fecha_pago NULLS LAST LIMIT 500`,
    [organizacionId || null, ids, pf.NOTA_DESHECHO])
  return rows.map(comoPago)
}

/** La decisión de cada pago, sin tocar nada (para la bandeja y para la pasada). */
export async function evaluar(organizacionId, pagos, cliente = pool) {
  const facturas = await facturasDeLinks(organizacionId, pagos.flatMap(facturasDelLink), cliente)
  return pagos.map((pago) => ({ pago, decision: decidirPagoPorLink(pago, facturas) }))
}

/**
 * La pasada: aprueba (o liga) los pagos por link que calzan. `ids` acota a esos
 * pagos (el aviso de Flow pasa el suyo). Devuelve lo que hizo.
 */
export async function aplicarPagosPorLink({ organizacionId, ids = null, origen = 'pasada' } = {}, deps = {}) {
  const r = { activo: true, revisados: 0, aprobados: [], ligados: [], quedan: [], errores: [] }
  try {
    if (!organizacionId) return { ...r, activo: false, motivo: 'Sin organización' }
    const config = await (deps.leerConfig || leerConfig)(organizacionId)
    if (config.flowAutoEnlace === false) return { ...r, activo: false }
    const aprobar = deps.aprobar || pf.aprobar
    const ligar = deps.vincularYaPagada || pf.vincularYaPagada
    const bitacora = deps.bitacora || registrarComo({ nombre: FIRMA, organizacionId })
    const lista = await evaluar(organizacionId, await pagosPorLinkSinRevisar(organizacionId, ids))
    r.revisados = lista.length
    for (const { pago, decision } of lista) {
      try {
        if (decision.accion === 'aprobar') {
          const x = await aprobar({
            organizacionId, usuario: USUARIO, origen: 'flow', id: pago.id, aplicaciones: decision.aplicaciones,
            via: 'orden', confianza: 'exacta', nota: `Aprobado solo (${origen}): ${decision.motivo}`,
          })
          const folios = x.aplicado.map((a) => a.folio)
          r.aprobados.push({ id: pago.id, folios, monto: pago.monto })
          await bitacora({
            modulo: 'cobros', accion: 'pago_link_automatico', entidad: 'pago_flow', entidadId: pago.id,
            descripcion: `Automático · Pago por link de Flow aprobado: factura${folios.length > 1 ? 's' : ''} ${folios.join(', ')} (${pesos(pago.monto)}).`,
            detalle: { orden: pago.orden, origen, aplicado: x.aplicado },
          }).catch(() => {})
        } else if (decision.accion === 'ligar') {
          const x = await ligar({ organizacionId, usuario: USUARIO, origen: 'flow', id: pago.id, cobroId: decision.aplicaciones[0].cobroId })
          r.ligados.push({ id: pago.id, folios: [x.folio], monto: pago.monto })
          await bitacora({
            modulo: 'cobros', accion: 'pago_link_ligado_solo', entidad: 'pago_flow', entidadId: pago.id,
            descripcion: `Automático · Pago por link de Flow ligado a la factura ${x.folio}, que ya figuraba pagada (${pesos(pago.monto)}).`,
            detalle: { orden: pago.orden, origen },
          }).catch(() => {})
        } else {
          r.quedan.push({ id: pago.id, motivo: decision.motivo })
        }
      } catch (e) {
        // Lo más común: otra pasada (o una persona) lo aprobó un instante antes (409).
        r.errores.push({ id: pago.id, motivo: e.message })
      }
    }
    if (r.aprobados.length || r.ligados.length) {
      console.log(`💳 Flow · pagos por link: ${r.aprobados.length} aprobado(s) y ${r.ligados.length} ligado(s) solos (${origen}).`)
    }
  } catch (e) {
    console.warn(`⚠️  Pagos por link de Flow (${origen}): ${e.message}`)
    r.error = e.message
  }
  return r
}

/** Lo aprobado solo en los últimos `dias`: para la lista con «Deshacer» de Bancos. */
export async function automaticosRecientes(organizacionId, { dias = 30 } = {}) {
  const { rows } = await pool.query(
    `SELECT cp.pago_flow_id AS id, max(p.commerce_order) AS orden, max(p.monto)::float8 AS monto,
            to_char(max(p.fecha_pago) AT TIME ZONE 'America/Santiago', 'YYYY-MM-DD') AS "fechaPago",
            to_char(min(cp.created_at) AT TIME ZONE 'America/Santiago', 'YYYY-MM-DD HH24:MI') AS aprobado,
            string_agg(DISTINCT TRIM(cm.folio), ', ') AS folios, string_agg(DISTINCT e.razon_social, ', ') AS cliente,
            bool_or(cp.marco_pagada) AS "marcoPagada", bool_and(cp.confianza = 'registrado') AS ligado,
            (max(p.revision) = 'aprobado') AS vigente
       FROM conciliacion_pago cp
       JOIN pago_flow p ON p.id = cp.pago_flow_id
       JOIN cobro_mensual cm ON cm.id = cp.cobro_id
       LEFT JOIN empresa e ON e.id = cm.empresa_id
      WHERE cp.organizacion_id IS NOT DISTINCT FROM $1::uuid AND cp.aprobado_nombre = $2
        AND cp.created_at > now() - make_interval(days => $3::int)
      GROUP BY cp.pago_flow_id ORDER BY min(cp.created_at) DESC LIMIT 200`,
    [organizacionId || null, FIRMA, Math.max(1, Math.min(365, Number(dias) || 30))])
  const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Santiago' })
  return {
    lista: rows,
    hoy: rows.filter((x) => String(x.aprobado).startsWith(hoy)).length,
    monto: rows.reduce((s, x) => s + (Number(x.monto) || 0), 0),
  }
}

/** Para el resumen diario: cuántos se aprobaron solos ese día y por cuánto. */
export async function automaticosDelDia(organizacionId, dia) {
  const { rows: [x] } = await pool.query(
    `SELECT count(DISTINCT cp.pago_flow_id)::int AS n, COALESCE(sum(cp.monto), 0)::float8 AS monto
       FROM conciliacion_pago cp
      WHERE cp.organizacion_id IS NOT DISTINCT FROM $1::uuid AND cp.aprobado_nombre = $2
        AND (cp.created_at AT TIME ZONE 'America/Santiago')::date = $3::date`, [organizacionId || null, FIRMA, dia])
  return x
}

/**
 * Para la bandeja: el texto de cada pago por link («No se aprobó solo: …»).
 * Map id del pago → texto.
 */
export async function motivosParaBandeja(organizacionId, filas) {
  const deshechos = new Set(filas.filter((p) => p.nota_revision === pf.NOTA_DESHECHO).map((p) => p.id))
  const pagos = filas.filter((p) => p.origen === 'cobro').map((p) => comoPago(p))
  if (!pagos.length) return new Map()
  const activo = (await leerConfig(organizacionId)).flowAutoEnlace !== false
  const lista = await evaluar(organizacionId, pagos)
  return new Map(lista.map(({ pago, decision }) => [pago.id, deshechos.has(pago.id)
    ? { accion: 'revisar', texto: 'Se aprobó solo y alguien lo deshizo: ahora espera tu visto bueno.' }
    : { accion: decision.accion, texto: textoAutomatico(decision, { activo }) }]))
}

/**
 * Flow informó otro estado para un pago que ya figuraba pagado (anulación o
 * contracargo). Nada se deshace solo: se avisa a los administradores para que
 * decidan (deshacer la aprobación y volver a cobrar). Nunca lanza.
 */
export async function avisarReversion(pago, deps = {}) {
  try {
    const { administradores } = await import('../bancos/avisos.js')
    const { notificarA } = await import('../../utils/notificaciones.js')
    const avisar = deps.avisar || notificarA
    const quienes = await (deps.administradores || administradores)(pago.organizacion_id)
    const { rows: [f] } = pago.cobro_id
      ? await pool.query('SELECT TRIM(folio) AS folio, estado FROM cobro_mensual WHERE id = $1::uuid', [pago.cobro_id])
      : { rows: [] }
    await avisar(quienes, {
      tipo: 'flow_revertido', organizacionId: pago.organizacion_id, prioridad: 'critica',
      titulo: `Flow revirtió un pago de ${pesos(pago.monto)}`,
      descripcion: `La orden ${pago.commerce_order} figuraba pagada y Flow ahora la informa «${pago.estado}».${f ? ` Es de la factura ${f.folio} (${String(f.estado).toLowerCase().replace(/_/g, ' ')}).` : ''} Revisa en Bancos › Pagos por aprobar › Revisión: si corresponde, deshaz la aprobación y vuelve a cobrar.`,
    })
    return true
  } catch (e) {
    console.warn(`⚠️  Aviso de pago revertido en Flow: ${e.message}`)
    return false
  }
}
