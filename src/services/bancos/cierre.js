// Cierre del mes, cuadre con contabilidad e informe en PDF · 05-12-2026
import PDFDocument from 'pdfkit'
import { pool } from '../../database/db.js'
import { hoyChile } from '../../lib/hoyChile.js'
import { resumenPorMes } from '../../lib/cartola.js'
import { BANCO } from './asientos.js'
import { ErrorTesoreria, exigirTesoreria, hayTesoreria } from './comun.js'

const ES_MES = /^\d{4}-(0[1-9]|1[0-2])$/
const clp = (n) => `${n < 0 ? '-' : ''}$${Math.abs(Math.round(Number(n) || 0)).toLocaleString('es-CL')}`
const mesLargo = (p) => new Date(`${p}-15T12:00:00Z`).toLocaleDateString('es-CL', { month: 'long', year: 'numeric', timeZone: 'UTC' })

/** Cómo quedó el mes: cartola, revisión y comparación con el Mayor. */
export async function estadoDelMes(cuenta, periodo) {
  if (!ES_MES.test(String(periodo))) throw new ErrorTesoreria('El mes no es válido.')
  const { rows } = await pool.query(
    `SELECT id, to_char(fecha, 'YYYY-MM-DD') AS fecha, descripcion, documento, abono::float8 AS abono, cargo::float8 AS cargo,
            saldo::float8 AS saldo, estado, nota_conciliacion AS nota FROM movimientos_bancarios WHERE cuenta_id = $1::uuid`, [cuenta.id])
  const mes = resumenPorMes(rows).find((m) => m.mes === periodo)
  if (!mes) throw new ErrorTesoreria('Ese mes no tiene movimientos cargados.', 404)
  const delMes = rows.filter((m) => m.fecha.slice(0, 7) === periodo)
  const { rows: [mayor] } = await pool.query(
    `SELECT COALESCE(sum(d.debe - d.haber), 0)::float8 AS saldo, count(*)::int AS lineas
       FROM comprobantes_detalle d JOIN comprobantes c ON c.id = d.comprobante_id
      WHERE c.empresa_id = $1::uuid AND d.cuenta_codigo = $2 AND c.fecha < ($3 || '-01')::date + interval '1 month'`, [cuenta.empresa_id, BANCO, periodo])
  const cerrado = await hayTesoreria() ? (await pool.query(
    'SELECT cerrado_nombre AS nombre, cerrado_at AS at FROM banco_cierre WHERE cuenta_id = $1::uuid AND periodo = $2', [cuenta.id, periodo])).rows[0] || null : null
  return {
    periodo, cerrado, cuadra: mes.cuadraMes, saldoInicial: mes.saldoInicial, saldoFinal: mes.saldoFinal, abonos: mes.abonos, cargos: mes.cargos,
    movimientos: delMes.length, porRevisar: delMes.filter((m) => m.abono > 0 && m.estado === 'PENDIENTE').length,
    contabilidad: { saldo: Math.round(mayor.saldo), diferencia: Math.round(mes.saldoFinal - mayor.saldo), conAsientos: mayor.lineas > 0 },
    detalle: delMes,
  }
}

export async function cerrarMes({ cuenta, periodo, usuario, aunque = false }) {
  await exigirTesoreria()
  const e = await estadoDelMes(cuenta, periodo)
  if (e.cerrado) throw new ErrorTesoreria('Ese mes ya está cerrado.', 409)
  if (periodo >= hoyChile().slice(0, 7)) throw new ErrorTesoreria('El mes todavía no termina.')
  if (!e.cuadra) throw new ErrorTesoreria('La cartola de ese mes no cuadra: falta un movimiento. Complétala antes de cerrar.', 409)
  if (e.porRevisar && !aunque) throw new ErrorTesoreria(`Quedan ${e.porRevisar} abonos sin revisar en ese mes.`, 409)
  const { detalle, cerrado, ...resumen } = e
  await pool.query('INSERT INTO banco_cierre (cuenta_id, periodo, resumen, cerrado_nombre) VALUES ($1::uuid, $2, $3, $4) ON CONFLICT DO NOTHING',
    [cuenta.id, periodo, JSON.stringify(resumen), usuario?.nombre || null])
  return resumen
}
export async function reabrirMes({ cuenta, periodo }) {
  await exigirTesoreria()
  const { rowCount } = await pool.query('DELETE FROM banco_cierre WHERE cuenta_id = $1::uuid AND periodo = $2', [cuenta.id, periodo])
  if (!rowCount) throw new ErrorTesoreria('Ese mes no está cerrado.', 404)
  return { ok: true }
}

/** Informe de conciliación del mes. Devuelve un Buffer con el PDF. */
export async function informeDelMes({ cuenta, periodo, empresa }) {
  const e = await estadoDelMes(cuenta, periodo)
  const doc = new PDFDocument({ size: 'LETTER', margin: 48, bufferPages: true, info: { Title: `Conciliación bancaria ${periodo}` } })
  const partes = []
  doc.on('data', (d) => partes.push(d))
  const fin = new Promise((ok, mal) => { doc.on('end', ok); doc.on('error', mal) })
  const fila = (a, b, opt = {}) => {
    const y = doc.y
    doc.font(opt.negrita ? 'Helvetica-Bold' : 'Helvetica').fontSize(10).fillColor('#1f2937').text(a, 48, y, { width: 340 })
    doc.text(b, 400, y, { width: 164, align: 'right' }).moveDown(0.35)
  }
  doc.font('Helvetica-Bold').fontSize(16).fillColor('#111827').text('Conciliación bancaria')
  doc.font('Helvetica').fontSize(10).fillColor('#6b7280')
    .text(`${empresa || ''} · ${cuenta.banco} ${cuenta.numero_cuenta || ''} · ${mesLargo(periodo)}`).moveDown()
  fila('Saldo inicial según el banco', clp(e.saldoInicial))
  fila('Entradas del mes', clp(e.abonos))
  fila('Salidas del mes', clp(-e.cargos))
  fila('Saldo final según el banco', clp(e.saldoFinal), { negrita: true })
  fila('Saldo según contabilidad (cuenta Banco)', clp(e.contabilidad.saldo))
  fila('Diferencia por explicar', clp(e.contabilidad.diferencia), { negrita: true })
  doc.moveDown(0.5)
  fila('La cartola cuadra', e.cuadra ? 'Sí' : 'No: falta un movimiento')
  fila('Abonos sin revisar', String(e.porRevisar))
  fila('Estado del mes', e.cerrado ? `Cerrado por ${e.cerrado.nombre || 'el sistema'}` : 'Abierto')
  const tabla = (titulo, lista, campo) => {
    if (!lista.length) return
    doc.moveDown().font('Helvetica-Bold').fontSize(11).fillColor('#111827').text(titulo, 48).moveDown(0.3)
    for (const m of lista) {
      if (doc.y > 710) doc.addPage()
      const y = doc.y
      doc.font('Helvetica').fontSize(8.5).fillColor('#374151').text(m.fecha.split('-').reverse().join('-'), 48, y, { width: 60 })
      doc.text(`${m.descripcion}${m.nota ? ` · ${m.nota}` : ''}`.slice(0, 80), 110, y, { width: 350, height: 11, ellipsis: true })
      doc.text(clp(m[campo]), 470, y, { width: 94, align: 'right' })
      doc.y = y + 13
    }
  }
  const orden = [...e.detalle].sort((a, b) => a.fecha.localeCompare(b.fecha))
  tabla('Abonos sin revisar', orden.filter((m) => m.abono > 0 && m.estado === 'PENDIENTE'), 'abono')
  tabla('Abonos revisados', orden.filter((m) => m.abono > 0 && m.estado !== 'PENDIENTE'), 'abono')
  tabla('Salidas', orden.filter((m) => m.cargo > 0), 'cargo')
  const { count } = doc.bufferedPageRange()
  for (let i = 0; i < count; i++) {
    doc.switchToPage(i)
    doc.page.margins.bottom = 0
    doc.font('Helvetica').fontSize(8).fillColor('#9ca3af').text(`Página ${i + 1} de ${count}`, 48, 752, { width: 516, align: 'right', lineBreak: false })
  }
  doc.end()
  await fin
  return Buffer.concat(partes)
}
