// La caja de la oficina: saldo, proyección, cobranza y Flow · 05-12-2026
// Los cálculos están en src/lib/tesoreria.js.
import { pool } from '../../database/db.js'
import { hoyChile, sumarDias } from '../../lib/hoyChile.js'
import { atrasadosRespectoDeSuCostumbre, habitosDePago, proyectarCaja, saldoPorDia } from '../../lib/tesoreria.js'
import { montosDeCobro } from '../../lib/montosCobro.js'
import { identidadDeGlosa } from '../../lib/pagadores.js'
import { detectarDepositosFlow } from '../conciliacion/motor.js'
import { cobrosPendientes, empresaPropia } from '../flow/pagosFlow.js'
import { esFlow } from './pagadores.js'
import { ErrorTesoreria, exigirTesoreria, hayTesoreria, leerConfig } from './comun.js'

const suma = (l, k) => Math.round(l.reduce((s, x) => s + (Number(x[k]) || 0), 0))

export async function movimientosDe(empresaId, dias = 180) {
  const { rows } = await pool.query(
    `SELECT id, cuenta_id, to_char(fecha, 'YYYY-MM-DD') AS fecha, descripcion, documento, abono::float8 AS abono, cargo::float8 AS cargo, saldo::float8 AS saldo, estado
       FROM movimientos_bancarios WHERE empresa_id = $1::uuid AND fecha > current_date - $2::int`, [empresaId, dias])
  return rows
}

async function cobrosPagados(organizacionId) {
  const { rows } = await pool.query(
    `SELECT cm.empresa_id AS "empresaId", e.razon_social AS empresa,
            to_char(cm.fecha_emision AT TIME ZONE 'America/Santiago', 'YYYY-MM-DD') AS emision,
            to_char(cm.fecha_vencimiento, 'YYYY-MM-DD') AS vence,
            to_char(cm.fecha_pago AT TIME ZONE 'America/Santiago', 'YYYY-MM-DD') AS pago
       FROM cobro_mensual cm JOIN empresa e ON e.id = cm.empresa_id
      WHERE cm.organizacion_id IS NOT DISTINCT FROM $1::uuid AND cm.estado = 'PAGADA' AND cm.es_prueba IS NOT TRUE
        AND cm.fecha_pago IS NOT NULL AND cm.fecha_emision > now() - interval '12 months'`, [organizacionId])
  return rows
}

/** IVA del mes: lo facturado menos las compras. Es una reserva, no el F29. */
async function reservaIva(empresaId, hoy) {
  const desde = `${hoy.slice(0, 7)}-01`
  const previo = sumarDias(desde, -1).slice(0, 7)
  const signo = 'CASE WHEN tipo_dte = 61 THEN -1 ELSE 1 END'
  const { rows: [v] } = await pool.query(
    `SELECT (SELECT COALESCE(sum(monto_iva * ${signo}), 0) FROM documentos_emitidos WHERE tipo_dte IN (33, 39, 56, 61) AND fecha_emision >= $1::date)::float8 AS ventas,
            (SELECT COALESCE(sum(monto_iva * ${signo}), 0) FROM documentos_recibidos WHERE empresa_id = $2::uuid AND tipo_dte IN (33, 56, 61) AND fecha_emision >= $1::date)::float8 AS compras,
            (SELECT COALESCE(sum(monto_iva * ${signo}), 0) FROM documentos_emitidos WHERE tipo_dte IN (33, 39, 56, 61) AND fecha_emision >= $3::date AND fecha_emision < $1::date)::float8
          - (SELECT COALESCE(sum(monto_iva * ${signo}), 0) FROM documentos_recibidos WHERE empresa_id = $2::uuid AND tipo_dte IN (33, 56, 61) AND fecha_emision >= $3::date AND fecha_emision < $1::date)::float8 AS anterior,
            EXISTS (SELECT 1 FROM f29_declaracion WHERE empresa_id = $2::uuid AND vigente AND periodo = $3::date) AS hay_f29`,
    [desde, empresaId, `${previo}-01`])
  const { rows: f29 } = await pool.query(
    `SELECT to_char(periodo, 'YYYY-MM') AS periodo, total_pagar::float8 AS monto, to_char(vencimiento, 'YYYY-MM-DD') AS vence
       FROM f29_declaracion WHERE empresa_id = $1::uuid AND vigente AND fecha_pago IS NULL AND declarado_at IS NULL AND total_pagar > 0 AND vencimiento >= $2::date`, [empresaId, hoy])
  // El del mes pasado se paga este día 20. Si su F29 está hecho, manda el F29.
  if (!v.hay_f29 && v.anterior > 0 && Number(hoy.slice(8, 10)) <= 20) {
    f29.push({ periodo: previo, monto: Math.round(v.anterior), vence: `${hoy.slice(0, 7)}-20`, estimado: true })
  }
  const [a, m] = hoy.split('-').map(Number)
  const vence = m === 12 ? `${a + 1}-01-20` : `${a}-${String(m + 1).padStart(2, '0')}-20`
  return { mes: hoy.slice(0, 7), ventas: Math.round(v.ventas), compras: Math.round(v.compras), monto: Math.max(0, Math.round(v.ventas - v.compras)), vence, f29 }
}

export async function flowDelBanco(organizacionId, hoy = hoyChile()) {
  const { rows: meses } = await pool.query(
    `SELECT to_char(COALESCE(fecha_pago, created_at) AT TIME ZONE 'America/Santiago', 'YYYY-MM') AS mes, count(*)::int AS pagos,
            sum(monto)::float8 AS monto, sum(COALESCE(comision, 0) + COALESCE(impuesto, 0))::float8 AS comision
       FROM pago_flow WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid AND estado = 'pagado'
      GROUP BY 1 ORDER BY 1 DESC LIMIT 12`, [organizacionId])
  // Flow avisa la fecha de depósito. Pasados 4 días corridos (fin de semana
  // incluido) sin un abono que calce, hay que preguntarle.
  const { rows: sueltos } = await pool.query(
    `SELECT id, estado, neto::float8 AS neto, medio, to_char(fecha_deposito, 'YYYY-MM-DD') AS "fechaDeposito"
       FROM pago_flow WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid AND estado = 'pagado' AND deposito_movimiento_id IS NULL
        AND fecha_deposito < $2::date - 4 AND fecha_deposito > $2::date - 60`, [organizacionId, hoy])
  return { meses, sueltos }
}

export async function resumenCaja(organizacionId) {
  const hoy = hoyChile()
  const propia = await empresaPropia(organizacionId)
  if (!propia) throw new ErrorTesoreria('No se encontró la empresa de la oficina.', 404)
  const config = await leerConfig(organizacionId)
  const movs = await movimientosDe(propia.id)
  const serie = saldoPorDia(movs)
  const saldo = serie.at(-1)?.cierre ?? null
  const pendientes = await cobrosPendientes(organizacionId)
  const habitos = habitosDePago(await cobrosPagados(organizacionId))
  const compromisos = await hayTesoreria() ? (await pool.query(
    'SELECT id, nombre, categoria, monto::float8 AS monto, dia FROM tesoreria_compromiso WHERE organizacion_id = $1::uuid AND activo ORDER BY dia, nombre', [organizacionId])).rows : []
  const iva = await reservaIva(propia.id, hoy)
  const impuestos = [...iva.f29.map((f) => ({ fecha: f.vence, monto: f.monto, nombre: f.estimado ? `IVA de ${f.periodo} (estimado)` : `F29 de ${f.periodo}`, tipo: 'impuesto' })),
    { fecha: iva.vence, monto: iva.monto, nombre: `IVA de ${iva.mes} (estimado)`, tipo: 'impuesto' }]
  const proyeccion = proyectarCaja({
    saldo: saldo ?? 0, hoy, dias: 30, ingresos: pendientes, compromisos, egresos: impuestos,
    demoras: new Map(habitos.map((h) => [h.empresaId, Math.max(0, h.atraso ?? 0)])),
  })
  const flow = await flowDelBanco(organizacionId, hoy)
  // Se echa de menos solo lo que la cartola debería mostrar y no muestra: un
  // depósito que llegó y todavía no se une a sus pagos no falta.
  const llegaron = new Set([...detectarDepositosFlow(movs.filter((m) => m.abono > 0 && m.estado === 'PENDIENTE' && (esFlow(m.descripcion) || !identidadDeGlosa(m.descripcion)))
    .map((m) => ({ id: m.id, fecha: m.fecha, monto: m.abono })), flow.sueltos).values()].flatMap((d) => d.pagoIds))
  const faltan = flow.sueltos.filter((p) => !llegaron.has(p.id)
    && movs.some((m) => m.fecha >= p.fechaDeposito && m.fecha <= sumarDias(p.fechaDeposito, 4)) && movs.some((m) => m.fecha < p.fechaDeposito && m.fecha >= sumarDias(p.fechaDeposito, -7)))
  flow.tarde = [...new Set(faltan.map((p) => p.fechaDeposito))].sort().reverse()
    .map((fecha) => { const l = faltan.filter((p) => p.fechaDeposito === fecha); return { fecha, pagos: l.length, monto: suma(l, 'neto') } })
  delete flow.sueltos

  const { rows: [mes] } = await pool.query(
    `SELECT count(*) FILTER (WHERE estado = 'PAGADA')::int AS pagadas, count(*)::int AS facturas FROM cobro_mensual
      WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid AND es_prueba IS NOT TRUE AND folio IS NOT NULL AND periodo = $2::date`, [organizacionId, `${hoy.slice(0, 7)}-01`])
  const { rows: delMes } = await pool.query(
    `SELECT estado, monto_esperado, monto_facturado, monto_anulado, tipo_dte::text AS tipo_dte, (fecha_pago AT TIME ZONE 'America/Santiago')::date >= $2::date AS pagada_mes,
            (fecha_emision AT TIME ZONE 'America/Santiago')::date >= $2::date AS emitida_mes
       FROM cobro_mensual WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid AND es_prueba IS NOT TRUE AND folio IS NOT NULL
        AND (fecha_pago >= $2::date OR fecha_emision >= $2::date)`, [organizacionId, `${hoy.slice(0, 7)}-01`])
  const total = (l) => Math.round(l.reduce((s, r) => s + montosDeCobro({
    montoEsperado: Number(r.monto_esperado) || 0, montoFacturado: r.monto_facturado === null ? null : Number(r.monto_facturado),
    montoAnulado: Number(r.monto_anulado) || 0, tipoDte: r.tipo_dte }).bruto, 0))
  const { rows: [meta] } = await pool.query('SELECT meta_mensual::float8 AS m FROM crm_config WHERE organizacion_id = $1::uuid', [organizacionId])
  const { rows: favor } = await pool.query(
    `SELECT s.empresa_id AS "empresaId", e.razon_social AS empresa, sum(s.monto)::float8 AS monto
       FROM saldo_favor s JOIN empresa e ON e.id = s.empresa_id
      WHERE s.organizacion_id IS NOT DISTINCT FROM $1::uuid AND s.estado = 'disponible' GROUP BY 1, 2 ORDER BY 3 DESC`, [organizacionId])
  return {
    hoy, listo: await hayTesoreria(), config, saldo, al: serie.at(-1)?.fecha || null,
    serie: serie.slice(-90), bajo: saldo !== null && saldo < config.saldoMinimo,
    diasBajos: serie.filter((d) => d.fecha >= sumarDias(hoy, -30) && d.minimo < config.saldoMinimo).length,
    proyeccion, compromisos, iva, flow,
    cobranza: {
      meta: meta?.m || null, facturas: mes.facturas, pagadas: mes.pagadas,
      facturado: total(delMes.filter((r) => r.emitida_mes)), cobrado: total(delMes.filter((r) => r.pagada_mes && r.estado === 'PAGADA')),
      pendiente: suma(pendientes, 'saldo'),
      atrasados: atrasadosRespectoDeSuCostumbre(pendientes, habitos, hoy).slice(0, 50),
      habitos: habitos.sort((a, b) => b.demora - a.demora),
      // Saldo a favor de quien además debe algo: se le puede descontar.
      saldosAFavor: favor.map((f) => ({ ...f, debe: suma(pendientes.filter((p) => p.empresaId === f.empresaId), 'saldo') })),
    },
    hoyEntro: movs.filter((m) => m.fecha === hoy && m.abono > 0).map((m) => ({ nombre: identidadDeGlosa(m.descripcion)?.nombre || 'Sin nombre todavía', monto: m.abono })),
  }
}

export async function guardarCompromiso({ organizacionId, usuario, id, nombre, categoria = 'otro', monto, dia }) {
  await exigirTesoreria()
  const n = String(nombre || '').trim().slice(0, 120)
  const m = Math.round(Number(monto)); const d = Number(dia)
  if (!n) throw new ErrorTesoreria('Ponle un nombre al pago.')
  if (!(m > 0) || m > 1e10) throw new ErrorTesoreria('El monto no es válido.')
  if (!Number.isInteger(d) || d < 1 || d > 31) throw new ErrorTesoreria('El día va de 1 a 31.')
  const { rows: [r] } = id
    ? await pool.query('UPDATE tesoreria_compromiso SET nombre = $3, categoria = $4, monto = $5, dia = $6 WHERE id = $1::uuid AND organizacion_id = $2::uuid AND activo RETURNING id', [id, organizacionId, n, categoria, m, d])
    : await pool.query('INSERT INTO tesoreria_compromiso (organizacion_id, nombre, categoria, monto, dia, creado_nombre) VALUES ($1::uuid, $2, $3, $4, $5, $6) RETURNING id', [organizacionId, n, categoria, m, d, usuario?.nombre || null])
  if (!r) throw new ErrorTesoreria('No existe ese pago.', 404)
  return r
}
export async function quitarCompromiso({ organizacionId, id }) {
  await exigirTesoreria()
  const { rowCount } = await pool.query('UPDATE tesoreria_compromiso SET activo = false WHERE id = $1::uuid AND organizacion_id = $2::uuid AND activo', [id, organizacionId])
  if (!rowCount) throw new ErrorTesoreria('No existe ese pago.', 404)
  return { ok: true }
}
