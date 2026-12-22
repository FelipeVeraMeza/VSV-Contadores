// Lo que comparten los servicios de tesorería · 05-12-2026
import { pool } from '../../database/db.js'

export class ErrorTesoreria extends Error {
  constructor(mensaje, estado = 400) { super(mensaje); this.status = estado }
}

// LA MIGRACIÓN PUEDE NO ESTAR APLICADA. Se pregunta antes: una consulta a una
// tabla que no existe, dentro de una transacción, tumba el pago completo.
let lista = false
export const hayTesoreria = async (cliente = pool) => {
  if (lista) return true
  const { rows: [r] } = await cliente.query("SELECT to_regclass('public.tesoreria_config') IS NOT NULL AS hay")
  lista = r.hay
  return lista
}
export const exigirTesoreria = async (cliente = pool) => {
  if (!await hayTesoreria(cliente)) throw new ErrorTesoreria('Falta aplicar la migración de Tesorería (2026-12-05_tesoreria.sql).', 503)
}

// flowAutoEnlace (21-12-2026): el pago por link de Flow se aprueba solo. Parte
// PRENDIDO (pedido de Felipe) y sigue prendido aunque falte la migración
// 2026-12-21_flow_link_automatico.sql: sin la columna no se puede apagar.
export const CONFIG_BASE = { saldoMinimo: 50000, avisos: true, asientoAutomatico: false, flowAutoEnlace: true }
let conInterruptor = null
export const hayInterruptorFlow = async (cliente = pool) => {
  if (conInterruptor) return true
  const { rows: [r] } = await cliente.query(
    "SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'tesoreria_config' AND column_name = 'flow_auto_enlace') AS hay")
  conInterruptor = r.hay
  return conInterruptor
}
export async function leerConfig(organizacionId, cliente = pool) {
  if (!organizacionId || !await hayTesoreria(cliente)) return { ...CONFIG_BASE }
  const interruptor = await hayInterruptorFlow(cliente)
  const { rows: [c] } = await cliente.query(
    `SELECT saldo_minimo::float8 AS "saldoMinimo", avisos, asiento_automatico AS "asientoAutomatico",
            ${interruptor ? 'flow_auto_enlace' : 'true'} AS "flowAutoEnlace",
            to_char(ultimo_resumen, 'YYYY-MM-DD') AS "ultimoResumen", to_char(ultima_alerta, 'YYYY-MM-DD') AS "ultimaAlerta"
       FROM tesoreria_config WHERE organizacion_id = $1::uuid`, [organizacionId])
  return c || { ...CONFIG_BASE }
}
export async function guardarConfig(organizacionId, usuario, { saldoMinimo, avisos, asientoAutomatico, flowAutoEnlace }) {
  await exigirTesoreria()
  const actual = await leerConfig(organizacionId)
  const minimo = saldoMinimo === undefined ? actual.saldoMinimo : Number(saldoMinimo)
  if (!Number.isFinite(minimo) || minimo < 0 || minimo > 1e10) throw new ErrorTesoreria('El saldo mínimo no es válido.')
  const interruptor = await hayInterruptorFlow()
  if (flowAutoEnlace !== undefined && typeof flowAutoEnlace !== 'boolean') throw new ErrorTesoreria('El interruptor de Flow es sí o no.')
  if (flowAutoEnlace === false && !interruptor) throw new ErrorTesoreria('Para apagarlo falta aplicar la migración 2026-12-21_flow_link_automatico.sql.', 503)
  const auto = flowAutoEnlace ?? actual.flowAutoEnlace
  await pool.query(
    `INSERT INTO tesoreria_config (organizacion_id, saldo_minimo, avisos, asiento_automatico, updated_nombre${interruptor ? ', flow_auto_enlace' : ''})
     VALUES ($1::uuid, $2, $3, $4, $5${interruptor ? ', $6' : ''})
     ON CONFLICT (organizacion_id) DO UPDATE SET saldo_minimo = $2, avisos = $3, asiento_automatico = $4, updated_nombre = $5,
       ${interruptor ? 'flow_auto_enlace = $6, ' : ''}updated_at = now()`,
    [organizacionId, Math.round(minimo), avisos ?? actual.avisos, asientoAutomatico ?? actual.asientoAutomatico, usuario?.nombre || null, ...(interruptor ? [auto !== false] : [])])
  return leerConfig(organizacionId)
}

// MESES CERRADOS: ¿se puede tocar un movimiento de esta cuenta y fecha?
export async function exigirMesAbierto(cliente, cuentaId, fecha) {
  if (!cuentaId || !fecha || !await hayTesoreria(cliente)) return
  const periodo = String(fecha).slice(0, 7)
  const { rowCount } = await cliente.query('SELECT 1 FROM banco_cierre WHERE cuenta_id = $1::uuid AND periodo = $2', [cuentaId, periodo])
  if (rowCount) throw new ErrorTesoreria(`El mes ${periodo.split('-').reverse().join('-')} está cerrado. Reábrelo en «Cuentas y movimientos» para cambiarlo.`, 409)
}
export async function periodosCerrados(cuentaId, cliente = pool) {
  if (!await hayTesoreria(cliente)) return new Set()
  const { rows } = await cliente.query('SELECT periodo FROM banco_cierre WHERE cuenta_id = $1::uuid', [cuentaId])
  return new Set(rows.map((r) => r.periodo))
}
