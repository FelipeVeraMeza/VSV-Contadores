// ============================================================================
// CONCILIAR EL BANCO DE CUALQUIER EMPRESA · 05-12-2026
// ----------------------------------------------------------------------------
// La pantalla de Contabilidad cruzaba solo por monto, en el navegador, y metía
// TODOS los pagos en un asiento con la fecha del primero; además no marcaba nada
// como conciliado, así que al volver proponía lo mismo. Ahora cada pago queda en
// Recaudaciones con su fecha, su asiento y su movimiento marcado.
// La oficina (empresa principal) se concilia en Bancos › Pagos por aprobar.
// ============================================================================
import { pool } from '../../database/db.js'
import { registrarMovimientoCaja, borrarAsientoCaja } from '../../utils/caja.js'
import { calzaNombre, identidadDeGlosa } from '../../lib/pagadores.js'
import { ErrorTesoreria, exigirMesAbierto } from './comun.js'

const dias = (a, b) => (new Date(`${b}T12:00:00Z`) - new Date(`${a}T12:00:00Z`)) / 864e5
const rut = (r) => String(r || '').replace(/[^0-9kK]/g, '').toUpperCase()

/** Puro: qué factura propone cada abono. Cada factura se usa una vez. */
export function proponerFacturas(abonos = [], facturas = []) {
  const usadas = new Set()
  const calza = (a, f) => Math.abs(f.saldo - a.abono) <= 1 && dias(f.fecha, a.fecha) >= 0 && dias(f.fecha, a.fecha) <= 180
  const esDe = (a, f) => {
    const id = identidadDeGlosa(a.descripcion)
    return Boolean(id && ((id.rut && id.rut === rut(f.rut)) || calzaNombre(id.crudo, f.cliente)))
  }
  const salida = abonos.map((a) => ({ ...a, factura: null, seguro: false, posibles: [] }))
  const ordenadas = [...facturas].sort((x, y) => x.fecha.localeCompare(y.fecha))
  for (const s of salida) {
    const f = ordenadas.find((x) => !usadas.has(x.id) && calza(s, x) && esDe(s, x))
    if (f) { usadas.add(f.id); s.factura = f; s.seguro = true }
  }
  for (const s of salida.filter((x) => !x.factura)) {
    s.posibles = ordenadas.filter((x) => !usadas.has(x.id) && calza(s, x))
    // Solo el monto: se propone únicamente si nadie más lo disputa.
    const rivales = salida.filter((x) => !x.factura && Math.abs(x.abono - s.abono) <= 1).length
    if (s.posibles.length === 1 && rivales === 1) s.factura = s.posibles[0]
  }
  return salida
}

const leer = async (c, empresaId, cuales = null) => {
  const { rows: [e] } = await c.query('SELECT es_principal, organizacion_id FROM empresa WHERE id = $1::uuid', [empresaId])
  if (!e) throw new ErrorTesoreria('No existe esa empresa.', 404)
  if (e.es_principal) return { principal: true, abonos: [], facturas: [] }
  const { rows: abonos } = await c.query(
    `SELECT id, cuenta_id, to_char(fecha, 'YYYY-MM-DD') AS fecha, descripcion, abono::float8 AS abono FROM movimientos_bancarios
      WHERE empresa_id = $1::uuid AND abono > 0 AND estado = 'PENDIENTE' AND ($2::uuid[] IS NULL OR id = ANY($2::uuid[]))
      ORDER BY fecha DESC LIMIT 1000 ${cuales ? 'FOR UPDATE' : ''}`, [empresaId, cuales])
  const { rows: facturas } = await c.query(
    `SELECT * FROM (
       SELECT d.id, d.folio::text AS folio, d.rut_cliente AS rut, d.razon_social_cliente AS cliente, to_char(d.fecha_emision, 'YYYY-MM-DD') AS fecha, d.monto_total::float8 AS total,
              d.monto_total - COALESCE((SELECT sum(m.monto) FROM movimientos_caja m WHERE m.empresa_id::text = d.empresa_id::text AND m.tipo = 'recaudacion'
                                           AND m.folio_asociado = d.folio::text AND (COALESCE(m.rut, '') = '' OR m.rut = d.rut_cliente)), 0)::float8 AS saldo
         FROM documentos_emitidos_empresa d WHERE d.empresa_id = $1::uuid AND d.tipo_dte IN (33, 34) AND d.fecha_emision > now() - interval '12 months') x
      WHERE x.saldo > 1`, [empresaId])
  return { principal: false, organizacionId: e.organizacion_id, abonos, facturas }
}

export async function propuestas(empresaId) {
  const { principal, abonos, facturas } = await leer(pool, empresaId)
  if (principal) return { principal, abonos: [], facturas: [] }
  return { principal, abonos: proponerFacturas(abonos, facturas), facturas }
}

/** pares: [{ movimientoId, documentoId }]. Todo o nada. */
export async function conciliar({ empresaId, usuario, pares = [] }) {
  if (!pares.length || pares.length > 300) throw new ErrorTesoreria('Elige al menos un pago.')
  if (new Set(pares.map((p) => p.movimientoId)).size !== pares.length) throw new ErrorTesoreria('Un pago aparece dos veces.')
  const c = await pool.connect()
  try {
    await c.query('BEGIN')
    const { principal, organizacionId, abonos, facturas } = await leer(c, empresaId, pares.map((p) => p.movimientoId))
    if (principal) throw new ErrorTesoreria('La oficina se concilia en Bancos › Pagos por aprobar.')
    const saldo = new Map(facturas.map((f) => [f.id, { ...f }]))
    for (const p of pares) {
      const m = abonos.find((a) => a.id === p.movimientoId)
      const f = saldo.get(p.documentoId)
      if (!m) throw new ErrorTesoreria('Uno de los pagos ya fue conciliado.', 409)
      if (!f) throw new ErrorTesoreria('Una de las facturas ya está pagada o no existe.', 409)
      if (m.abono > f.saldo + 1) throw new ErrorTesoreria(`El pago supera lo que falta de la factura ${f.folio}.`)
      await exigirMesAbierto(c, m.cuenta_id, m.fecha)
      const { movimiento } = await registrarMovimientoCaja(c, {
        empId: empresaId, tipo: 'recaudacion', fecha: m.fecha, rut: f.rut, nombre: f.cliente, folioAsociado: f.folio,
        monto: Math.round(m.abono), medio: 'transferencia', glosa: `Cartola: ${m.descripcion}`,
        usuario: { nombre: usuario?.nombre, usuarioId: usuario?.id, organizacionId },
      })
      f.saldo -= m.abono
      await c.query(
        `UPDATE movimientos_bancarios SET estado = 'CONCILIADO', conciliado_at = now(), conciliado_por = $2::uuid, conciliado_nombre = $3, nota_conciliacion = $4 WHERE id = $1::uuid`,
        [m.id, usuario?.id || null, usuario?.nombre || null, `Factura N° ${f.folio} · ${f.cliente} [caja:${movimiento.id}]`.slice(0, 500)])
    }
    await c.query('COMMIT')
    return { conciliados: pares.length }
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e } finally { c.release() }
}

export async function deshacerConciliacion({ empresaId, movimientoId }) {
  const c = await pool.connect()
  try {
    await c.query('BEGIN')
    const { rows: [m] } = await c.query(
      `SELECT cuenta_id, to_char(fecha, 'YYYY-MM-DD') AS fecha, nota_conciliacion AS nota FROM movimientos_bancarios
        WHERE id = $1::uuid AND empresa_id = $2::uuid AND estado = 'CONCILIADO' FOR UPDATE`, [movimientoId, empresaId])
    const caja = m?.nota?.match(/\[caja:([0-9a-f-]{36})\]/)?.[1]
    if (!caja) throw new ErrorTesoreria('Ese pago no se concilió desde esta pantalla.', 404)
    await exigirMesAbierto(c, m.cuenta_id, m.fecha)
    const { rows: [k] } = await c.query('DELETE FROM movimientos_caja WHERE id = $1::uuid AND empresa_id::text = $2::text RETURNING comprobante_id', [caja, empresaId])
    if (k) await borrarAsientoCaja(c, k.comprobante_id)
    await c.query(`UPDATE movimientos_bancarios SET estado = 'PENDIENTE', conciliado_at = NULL, conciliado_por = NULL, conciliado_nombre = NULL, nota_conciliacion = NULL WHERE id = $1::uuid`, [movimientoId])
    await c.query('COMMIT')
    return { ok: true }
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e } finally { c.release() }
}
