// ============================================================================
// LO QUE PASA SOLO DESPUÉS DE LEER EL BANCO · 05-12-2026
// ----------------------------------------------------------------------------
//   · liga los depósitos de Flow con sus pagos (no marca facturas)
//   · avisa si el saldo bajó del mínimo (una vez al día)
//   · a las 20:30, quién pagó hoy y cuánto entró
//   · si el robot falla dos veces o el banco rechaza la clave, avisa por correo
// Todo va a los administradores de la oficina. Nunca lanza: leer el banco ya
// quedó hecho y un aviso no puede echarlo a perder.
// ============================================================================
import cron from 'node-cron'
import { pool } from '../../database/db.js'
import { hoyChile } from '../../lib/hoyChile.js'
import { saldoPorDia } from '../../lib/tesoreria.js'
import { identidadDeGlosa } from '../../lib/pagadores.js'
import { notificarA } from '../../utils/notificaciones.js'
import { ligarDepositos } from '../flow/pagosFlow.js'
import { movimientosDe } from './caja.js'
import { hayTesoreria, leerConfig } from './comun.js'

const clp = (n) => `$${Math.round(n).toLocaleString('es-CL')}`
export const administradores = async (organizacionId) => (await pool.query(
  `SELECT id FROM usuario WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid AND activo AND rol::text = 'Administrador'`, [organizacionId])).rows.map((r) => r.id)

// Marca el día en la configuración y dice si era la primera vez: dos procesos (o
// seis lecturas al día) no repiten el aviso.
const primeraVezHoy = async (organizacionId, columna, hoy) => {
  const { rowCount } = await pool.query(
    `INSERT INTO tesoreria_config (organizacion_id, ${columna}) VALUES ($1::uuid, $2::date)
     ON CONFLICT (organizacion_id) DO UPDATE SET ${columna} = $2::date WHERE tesoreria_config.${columna} IS DISTINCT FROM $2::date`, [organizacionId, hoy])
  return rowCount > 0
}

export async function despuesDeSincronizar(cuenta, { ligar = ligarDepositos, avisar = notificarA, hoy = hoyChile() } = {}) {
  const r = { depositos: 0, alerta: false }
  try {
    const { rows: [e] } = await pool.query('SELECT es_principal FROM empresa WHERE id = $1::uuid', [cuenta.empresa_id])
    if (!e?.es_principal || !await hayTesoreria()) return r
    r.depositos = (await ligar({ organizacionId: cuenta.organizacion_id })).depositos
    const config = await leerConfig(cuenta.organizacion_id)
    const saldo = saldoPorDia((await movimientosDe(cuenta.empresa_id, 60)).filter((m) => m.cuenta_id === cuenta.id)).at(-1)?.cierre
    if (config.avisos && saldo !== undefined && saldo < config.saldoMinimo && await primeraVezHoy(cuenta.organizacion_id, 'ultima_alerta', hoy)) {
      await avisar(await administradores(cuenta.organizacion_id), {
        tipo: 'banco_saldo_bajo', organizacionId: cuenta.organizacion_id, prioridad: 'alta',
        titulo: `Saldo bajo en el banco: ${clp(saldo)}`, descripcion: `Bajó del mínimo de ${clp(config.saldoMinimo)}. Revisa los pagos que vienen en Bancos › Caja.`,
      })
      r.alerta = true
    }
  } catch (e) { console.warn(`⚠️  Después de leer el banco: ${e.message}`) }
  return r
}

export async function avisarFallaRobot(cuenta, motivo, { avisar = notificarA } = {}) {
  try {
    await avisar(await administradores(cuenta.organizacion_id), {
      tipo: 'banco_sin_conexion', organizacionId: cuenta.organizacion_id, prioridad: 'critica',
      titulo: 'El banco no se está actualizando', descripcion: `${motivo} Entra a Bancos › Cuentas y movimientos y presiona «Actualizar».`,
    })
  } catch (e) { console.warn(`⚠️  Aviso de falla del banco: ${e.message}`) }
}

/** «Hoy entraron $X de N pagos». Una vez al día; sin pagos, no molesta. */
export async function resumenDiario({ avisar = notificarA, hoy = hoyChile() } = {}) {
  let enviados = 0
  try {
    if (!await hayTesoreria()) return 0
    const { rows } = await pool.query(
      `SELECT e.organizacion_id AS org, m.descripcion, m.abono::float8 AS abono FROM movimientos_bancarios m JOIN empresa e ON e.id = m.empresa_id
        WHERE e.es_principal AND e.organizacion_id IS NOT NULL AND m.abono > 0 AND m.fecha = $1::date ORDER BY m.abono DESC`, [hoy])
    const porOrg = new Map()
    for (const r of rows) { if (!porOrg.has(r.org)) porOrg.set(r.org, []); porOrg.get(r.org).push(r) }
    for (const [org, l] of porOrg) {
      if (!(await leerConfig(org)).avisos || !await primeraVezHoy(org, 'ultimo_resumen', hoy)) continue
      // Lo que salió sin decir a quién: se pregunta el mismo día, que es cuando alguien se acuerda.
      const { rows: [s] } = await pool.query(
        `SELECT count(*)::int AS n FROM movimientos_bancarios m JOIN empresa e ON e.id = m.empresa_id
          WHERE e.es_principal AND e.organizacion_id = $1::uuid AND m.cargo > 0 AND m.fecha > $2::date - 7
            AND m.descripcion !~* '^transfer a |comision' AND NOT EXISTS (SELECT 1 FROM movimiento_detalle d WHERE d.movimiento_id = m.id)`, [org, hoy])
      const nombres = l.map((m) => identidadDeGlosa(m.descripcion)?.nombre).filter(Boolean)
      // Lo que se aprobó solo y lo que lleva más de 30 días esperando (21-12-2026).
      const auto = await (await import('../flow/pagoPorEnlace.js')).automaticosDelDia(org, hoy).catch(() => ({ n: 0, monto: 0 }))
      const { rows: [viejos] } = await pool.query(
        `SELECT count(*)::int AS n FROM pago_flow WHERE organizacion_id = $1::uuid AND estado = 'pagado' AND revision = 'por_revisar'
            AND COALESCE(fecha_pago, created_at) < now() - interval '30 days'`, [org]).catch(() => ({ rows: [{ n: 0 }] }))
      await avisar(await administradores(org), {
        tipo: 'banco_resumen', organizacionId: org,
        titulo: `Hoy entraron ${clp(l.reduce((s, m) => s + m.abono, 0))} en ${l.length} pago${l.length === 1 ? '' : 's'}`,
        descripcion: `${nombres.length ? `${nombres.slice(0, 6).join(', ')}${nombres.length > 6 ? ` y ${nombres.length - 6} más` : ''}.` : 'El banco dirá mañana quién transfirió.'}${auto.n ? ` ${auto.n} pago${auto.n === 1 ? '' : 's'} por link de Flow quedaron aprobados solos (${clp(auto.monto)}).` : ''}${s.n ? ` Faltan ${s.n} gastos por explicar en Bancos › Gastos.` : ''}${viejos?.n ? ` ${viejos.n} pago${viejos.n === 1 ? '' : 's'} de Flow llevan más de 30 días sin revisar.` : ''}`,
      })
      enviados++
    }
  } catch (e) { console.warn(`⚠️  Resumen diario del banco: ${e.message}`) }
  return enviados
}

let tarea = null
export function iniciarResumenDiario() {
  if (tarea) return
  tarea = cron.schedule('30 20 * * *', () => { resumenDiario() }, { timezone: 'America/Santiago' })
}
