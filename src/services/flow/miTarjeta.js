// ============================================================================
// «MI TARJETA» · lo que el cliente hace solo · 23-12-2026
// ----------------------------------------------------------------------------
// Puntos 07 y 08 de docs/cobro-automatico-100-requerimientos.md. Se llega desde
// los correos con un enlace firmado de la empresa (tarjetaCorreos.js ·
// enlaceMiTarjeta): sin cuenta ni clave. Quien lo tiene puede ver los últimos 4
// números, cambiar la tarjeta (en la página de Flow) o darla de baja. No puede
// cobrar, ni ver el número completo, ni llegar a otra empresa.
//
// La BAJA funciona siempre, también con el cobro con tarjeta apagado. Registrar o
// cambiar, solo si está prendido para esa empresa.
// ============================================================================
import { pool } from '../../database/db.js'
import * as ct from './cargoTarjeta.js'
import * as flowApi from './flowApi.js'
import { cargoProgramado } from '../../lib/cargoTarjeta.js'
import { hoyChile } from '../../lib/hoyChile.js'
import { idDeToken } from '../../utils/tokenFirmado.js'
import { USO_MI_TARJETA } from './tarjetaCorreos.js'
import { registrarComo } from '../../utils/bitacora.js'

const CLIENTE = 'Cliente (Mi tarjeta)'

async function empresaDelToken(token) {
  const id = idDeToken(USO_MI_TARJETA, token)
  if (!id) return null
  const { rows: [e] } = await pool.query(
    `SELECT e.id, e.organizacion_id, e.razon_social, e.es_principal, fc.estado, fc.tarjeta_tipo, fc.tarjeta_ultimos,
            to_char(fc.inscrita_at AT TIME ZONE 'America/Santiago', 'YYYY-MM-DD') AS inscrita
       FROM empresa e LEFT JOIN flow_cliente fc ON fc.empresa_id = e.id AND fc.organizacion_id IS NOT DISTINCT FROM e.organizacion_id
      WHERE e.id = $1::uuid`, [id])
  return e || null
}

/** Lo que muestra la página. null si el enlace no es válido. */
export async function verMiTarjeta(token, { hoy = hoyChile() } = {}) {
  const e = await empresaDelToken(token)
  if (!e) return null
  const inscrita = e.estado === 'inscrita'
  const puede = ct.disponiblePara(e.es_principal) && await ct.hayConstancia()
  let proximo = null
  if (inscrita && puede) {
    for (const f of await ct.porPagarDeEmpresa(e.id)) {
      const c = ct.entradaDeFila(f)
      const p = cargoProgramado(c, hoy, { topeAbsoluto: ct.tope() })
      if (p && (!proximo || p.dia < proximo.dia)) proximo = { folio: c.folio, monto: Math.round(c.saldo), dia: p.dia }
    }
  }
  const { rows: cargos } = await pool.query(
    `SELECT TRIM(cm.folio) AS folio, t.monto::float8 AS monto, to_char(t.created_at AT TIME ZONE 'America/Santiago', 'YYYY-MM-DD') AS dia
       FROM cargo_tarjeta t JOIN cobro_mensual cm ON cm.id = t.cobro_id
      WHERE t.empresa_id = $1::uuid AND t.estado = 'pagado' ORDER BY t.created_at DESC LIMIT 6`, [e.id])
  return {
    empresa: e.razon_social,
    tarjeta: inscrita ? { tipo: e.tarjeta_tipo, ultimos: e.tarjeta_ultimos, desde: e.inscrita } : null,
    puedeRegistrar: puede, proximo, cargos,
  }
}

/** A la página de Flow para poner la tarjeta (nueva o en reemplazo). Devuelve { ir }. */
export async function cambiarMiTarjeta(token, { api = flowApi, desde = {} } = {}) {
  const e = await empresaDelToken(token)
  if (!e) return null
  return { ir: await ct.iniciarCambio({ organizacionId: e.organizacion_id, empresaId: e.id }, { api, desde }) }
}

export async function bajaMiTarjeta(token, { api = flowApi, avisarEquipo = async () => {} } = {}) {
  const e = await empresaDelToken(token)
  if (!e) return null
  if (e.estado !== 'inscrita') return { ok: true, yaEstaba: true }
  const r = await ct.darDeBaja({ organizacionId: e.organizacion_id, empresaId: e.id, usuario: { nombre: CLIENTE } }, { api })
  await registrarComo({ nombre: CLIENTE, organizacionId: e.organizacion_id })({
    modulo: 'cobros', accion: 'tarjeta_baja', entidad: 'empresa', entidadId: e.id,
    descripcion: `El cliente dio de baja su tarjeta terminada en ${e.tarjeta_ultimos || '?'}.${r.pendienteEnFlow ? ' FALTA borrarla en Flow: no respondió.' : ''}`,
  })
  await avisarEquipo({
    organizacionId: e.organizacion_id, prioridad: r.pendienteEnFlow ? 'alta' : 'media',
    titulo: `${e.razon_social} dio de baja su tarjeta`,
    descripcion: r.pendienteEnFlow
      ? 'Ya no se le cobra, pero Flow no respondió: borra la tarjeta a mano en el portal de Flow.'
      : 'Ya no se le cobra solo. Sus facturas siguen con la cobranza normal.',
  }).catch(() => {})
  return { ok: true }
}
