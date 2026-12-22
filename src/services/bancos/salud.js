// ============================================================================
// REVISIÓN DE LA CONCILIACIÓN · 21-12-2026
// ----------------------------------------------------------------------------
// Lo que no cuadra entre facturas, pagos de Flow y banco, en una sola lista.
// Solo lee. Cada grupo dice qué hacer. Ver docs/bancos-flow-60-requerimientos.md.
// ============================================================================
import { pool } from '../../database/db.js'
import { enlacesPorAnular, empresaPropia } from '../flow/pagosFlow.js'
import { FIRMA } from '../flow/pagoPorEnlace.js'

const DIAS = 150
const DIAS_VIEJO = 30

export async function saludConciliacion(organizacionId) {
  const org = organizacionId || null
  // 1 · Factura pagada «por Flow» sin un pago de Flow que lo respalde.
  const { rows: sinRespaldo } = await pool.query(
    `SELECT cm.id, TRIM(cm.folio) AS folio, e.razon_social AS cliente, to_char(cm.periodo, 'YYYY-MM') AS periodo,
            to_char(cm.fecha_pago AT TIME ZONE 'America/Santiago', 'YYYY-MM-DD') AS "fechaPago", cm.pago_registrado_nombre AS "marcadaPor"
       FROM cobro_mensual cm JOIN empresa e ON e.id = cm.empresa_id
      WHERE cm.organizacion_id IS NOT DISTINCT FROM $1::uuid AND cm.estado = 'PAGADA' AND lower(COALESCE(cm.medio_pago, '')) = 'flow'
        AND cm.es_prueba IS NOT TRUE AND cm.fecha_pago > now() - make_interval(days => $2::int)
        AND NOT EXISTS (SELECT 1 FROM conciliacion_pago cp WHERE cp.cobro_id = cm.id)
        AND NOT EXISTS (SELECT 1 FROM pago_flow p WHERE p.cobro_id = cm.id AND p.estado = 'pagado')
      ORDER BY cm.fecha_pago DESC LIMIT 100`, [org, DIAS])
  // 2 · Un pago la dejó pagada y la factura ya no lo está (reabierta, anulada o con nota de crédito).
  const { rows: reabiertas } = await pool.query(
    `SELECT cp.cobro_id AS id, TRIM(cm.folio) AS folio, e.razon_social AS cliente, cm.estado, cp.origen, cp.monto::float8 AS monto,
            to_char(cp.created_at AT TIME ZONE 'America/Santiago', 'YYYY-MM-DD') AS aprobado, cp.aprobado_nombre AS "aprobadoPor",
            cp.pago_flow_id AS "pagoFlowId", cp.movimiento_id AS "movimientoId"
       FROM conciliacion_pago cp JOIN cobro_mensual cm ON cm.id = cp.cobro_id JOIN empresa e ON e.id = cm.empresa_id
      WHERE cp.organizacion_id IS NOT DISTINCT FROM $1::uuid AND cp.marco_pagada AND cm.estado <> 'PAGADA'
      ORDER BY cp.created_at DESC LIMIT 100`, [org])
  // 3 · Flow revirtió un pago ya aprobado (anulación o contracargo).
  const { rows: revertidos } = await pool.query(
    `SELECT p.id, p.commerce_order AS orden, p.estado, p.monto::float8 AS monto, p.revisado_nombre AS "aprobadoPor",
            to_char(p.fecha_pago AT TIME ZONE 'America/Santiago', 'YYYY-MM-DD') AS "fechaPago",
            (SELECT string_agg(TRIM(cm.folio), ', ') FROM conciliacion_pago cp JOIN cobro_mensual cm ON cm.id = cp.cobro_id WHERE cp.pago_flow_id = p.id) AS folios
       FROM pago_flow p
      WHERE p.organizacion_id IS NOT DISTINCT FROM $1::uuid AND p.revision = 'aprobado' AND p.estado <> 'pagado'
      ORDER BY p.updated_at DESC LIMIT 100`, [org])
  // 4 · Pagos esperando el visto bueno hace más de 30 días.
  const { rows: [viejosFlow] } = await pool.query(
    `SELECT count(*)::int AS n, COALESCE(sum(monto), 0)::float8 AS monto,
            count(*) FILTER (WHERE origen = 'cobro')::int AS "porLink"
       FROM pago_flow WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid AND estado = 'pagado' AND revision = 'por_revisar'
        AND COALESCE(fecha_pago, created_at) < now() - make_interval(days => $2::int)`, [org, DIAS_VIEJO])
  const propia = await empresaPropia(organizacionId)
  const { rows: [viejosBanco] } = propia ? await pool.query(
    `SELECT count(*)::int AS n, COALESCE(sum(abono), 0)::float8 AS monto
       FROM movimientos_bancarios WHERE empresa_id = $1 AND abono > 0 AND estado = 'PENDIENTE'
        AND fecha < current_date - $2::int AND fecha >= current_date - 90`, [propia.id, DIAS_VIEJO]) : { rows: [{ n: 0, monto: 0 }] }
  // 5 · Links abiertos de facturas que ya no se cobran (Flow no los anula por API).
  let porAnular = []
  try { porAnular = await enlacesPorAnular(organizacionId) } catch { porAnular = [] }
  // 6 · Lo aprobado solo en 30 días, para tenerlo a la vista.
  const { rows: [autos] } = await pool.query(
    `SELECT count(DISTINCT pago_flow_id)::int AS n, COALESCE(sum(monto), 0)::float8 AS monto
       FROM conciliacion_pago WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid AND aprobado_nombre = $2
        AND created_at > now() - interval '30 days'`, [org, FIRMA])

  const grupos = [
    { clave: 'revertidos', tono: 'rojo', titulo: 'Flow revirtió pagos ya aprobados', ayuda: 'La factura sigue pagada en el sistema. Deshaz la aprobación en «Últimos» si corresponde y vuelve a cobrar.', lista: revertidos },
    { clave: 'reabiertas', tono: 'rojo', titulo: 'Pagos aplicados a facturas que ya no están pagadas', ayuda: 'La factura se reabrió o se anuló después del pago: devuelve la plata o déjala como saldo a favor.', lista: reabiertas },
    { clave: 'sinRespaldo', tono: 'ambar', titulo: 'Marcadas «pagadas por Flow» sin el pago de Flow', ayuda: 'Se marcaron a mano con medio Flow y no hay un pago de Flow ligado. Búscalo en «Pagos por aprobar» o corrige el medio.', lista: sinRespaldo },
  ]
  return {
    grupos,
    contadores: {
      porRevisarViejos: { flow: viejosFlow, banco: viejosBanco, dias: DIAS_VIEJO },
      enlacesPorAnular: porAnular.length,
      automaticos30: autos,
    },
    problemas: grupos.reduce((s, g) => s + g.lista.length, 0),
  }
}
