// QUIÉN TRANSFIRIÓ: los datos del CRM y lo aprendido · 05-12-2026
// La lógica está en src/lib/pagadores.js.
import { pool } from '../../database/db.js'
import { generateHash } from '../../utils/crypto.js'
import { cleanRut } from '../../lib/rut.js'
import { identidadDeGlosa, identificarPagador, normalizarNombre } from '../../lib/pagadores.js'
import { cuentaContraparte, directorioDeCuentas } from '../../lib/egresos.js'
import { ErrorTesoreria, exigirTesoreria, hayTesoreria } from './comun.js'

export const hashRut = (rut) => generateHash(cleanRut(rut))

/** Todo lo que sirve para reconocer a un pagador de esta organización. */
export async function datosDePagadores(organizacionId, cliente = pool) {
  const org = [organizacionId || null]
  const { rows } = await cliente.query(
    `SELECT e.id AS empresa_id, e.razon_social AS nombre, false AS persona, e.rut_hash AS rut
       FROM empresa e WHERE e.organizacion_id IS NOT DISTINCT FROM $1::uuid AND e.es_principal IS NOT TRUE
     UNION ALL
     SELECT e.id, e.nombre_rep, true, e.rut_rep_hash
       FROM empresa e WHERE e.organizacion_id IS NOT DISTINCT FROM $1::uuid AND e.es_principal IS NOT TRUE
     UNION ALL
     SELECT e.id, c.nombre, true, c.rut_hash
       FROM empresa_contacto c JOIN empresa e ON e.id = c.empresa_id
      WHERE e.organizacion_id IS NOT DISTINCT FROM $1::uuid AND e.es_principal IS NOT TRUE AND COALESCE(c.activo, true)
     UNION ALL
     SELECT e.id, concat_ws(' ', p.nombre, p.segundo_nombre, p.apellidos), true, p.rut_hash
       FROM persona p JOIN persona_empresa pe ON pe.persona_id = p.id JOIN empresa e ON e.id = pe.empresa_id
      WHERE e.organizacion_id IS NOT DISTINCT FROM $1::uuid AND e.es_principal IS NOT TRUE`, org)
  const ruts = new Map()
  const nombres = []
  for (const r of rows) {
    if (r.rut) { if (!ruts.has(r.rut)) ruts.set(r.rut, new Set()); ruts.get(r.rut).add(r.empresa_id) }
    if (String(r.nombre || '').trim()) nombres.push({ nombre: r.nombre, empresaId: r.empresa_id, persona: r.persona })
  }
  const aprendidos = new Map()
  if (await hayTesoreria(cliente)) {
    const { rows: a } = await cliente.query('SELECT llave, empresa_id FROM pagador_conocido WHERE organizacion_id = $1::uuid', org)
    for (const r of a) { if (!aprendidos.has(r.llave)) aprendidos.set(r.llave, new Set()); aprendidos.get(r.llave).add(r.empresa_id) }
  }
  return { ruts, nombres, aprendidos, hashRut }
}

/**
 * La glosa con nombre. «Transferencia de fondos autoservicio» no lo dice, pero su
 * documento trae la cuenta: si a esa cuenta ya se le transfirió, se sabe de quién es.
 */
export const glosaConNombre = (m, directorio = new Map()) => {
  const n = directorio.get(cuentaContraparte(m))
  return n && !identidadDeGlosa(m.descripcion) ? `TRANSFER DE ${n}` : m.descripcion
}
export { directorioDeCuentas }

/** Recuerda que este pagador paga por estas empresas. Nunca lanza: el pago ya quedó aplicado. */
export async function aprenderPagador({ organizacionId, glosa, empresaIds, usuario }) {
  try {
    const id = identidadDeGlosa(glosa)
    if (!organizacionId || !id?.llave || !empresaIds?.length || !await hayTesoreria()) return 0
    const { rowCount } = await pool.query(
      `INSERT INTO pagador_conocido (organizacion_id, llave, empresa_id, creado_nombre)
       SELECT $1::uuid, $2, x, $4 FROM unnest($3::uuid[]) x
       ON CONFLICT (organizacion_id, llave, empresa_id) DO UPDATE SET usos = pagador_conocido.usos + 1, updated_at = now()`,
      [organizacionId, id.llave.slice(0, 80), [...new Set(empresaIds)], usuario?.nombre || null])
    return rowCount
  } catch (e) { console.warn(`⚠️  No se pudo recordar al pagador: ${e.message}`); return 0 }
}

/** Asigna a mano un pagador a una o más empresas (reemplaza lo que hubiera). */
export async function asignarPagador({ organizacionId, llave, empresaIds = [], usuario }) {
  await exigirTesoreria()
  const k = normalizarNombre(llave).slice(0, 80)
  if (!k) throw new ErrorTesoreria('Falta el pagador.')
  const ids = [...new Set(empresaIds)]
  const { rows } = await pool.query(
    'SELECT id FROM empresa WHERE id = ANY($1::uuid[]) AND organizacion_id IS NOT DISTINCT FROM $2::uuid', [ids, organizacionId])
  if (rows.length !== ids.length) throw new ErrorTesoreria('Una de las empresas no existe.', 404)
  const c = await pool.connect()
  try {
    await c.query('BEGIN')
    await c.query('DELETE FROM pagador_conocido WHERE organizacion_id = $1::uuid AND llave = $2', [organizacionId, k])
    if (ids.length) {
      await c.query(`INSERT INTO pagador_conocido (organizacion_id, llave, empresa_id, creado_nombre)
                     SELECT $1::uuid, $2, x, $4 FROM unnest($3::uuid[]) x`, [organizacionId, k, ids, usuario?.nombre || null])
    }
    await c.query('COMMIT')
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e } finally { c.release() }
  return { llave: k, empresas: ids.length }
}

/** Los pagadores de los últimos 12 meses que nadie ha asignado y el sistema no reconoce. */
export async function pagadoresSinCliente(organizacionId, empresaPropiaId) {
  if (!empresaPropiaId) return []
  const datos = await datosDePagadores(organizacionId)
  const { rows } = await pool.query(
    `SELECT to_char(fecha, 'YYYY-MM-DD') AS fecha, descripcion, documento, abono::float8 AS abono, cargo::float8 AS cargo
       FROM movimientos_bancarios WHERE empresa_id = $1::uuid AND fecha > current_date - 365`, [empresaPropiaId])
  const directorio = directorioDeCuentas(rows)
  const g = new Map()
  for (const m of rows) {
    if (!(m.abono > 0) || esFlow(m.descripcion)) continue
    const r = identificarPagador(glosaConNombre(m, directorio), datos)
    if (!r.identidad || r.empresaIds.length === 1 || r.via === 'aprendido') continue
    const x = g.get(r.identidad.llave) || { llave: r.identidad.llave, nombre: r.identidad.nombre, rut: r.identidad.rut, pagos: 0, total: 0, ultimo: '', posibles: r.empresaIds }
    x.pagos++; x.total += m.abono; if (m.fecha > x.ultimo) x.ultimo = m.fecha
    g.set(x.llave, x)
  }
  return [...g.values()].sort((a, b) => b.total - a.total)
}

/** «TRANSFER DE FLOW SPA» es Flow depositando, no un cliente. */
export const esFlow = (glosa) => /\bFLOW (SPA|PAGOS)/i.test(glosa || '')
