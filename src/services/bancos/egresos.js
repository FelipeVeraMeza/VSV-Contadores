// En qué se va la plata: lista, categorías y documento de respaldo · 05-12-2026
import { pool } from '../../database/db.js'
import { categoriaValida, compararMeses, cuentaDeCategoria, destinatarioDe, directorioDeCuentas, nombreCategoria, pagosRepetidos, proponerCategoria } from '../../lib/egresos.js'
import { calzaNombre } from '../../lib/pagadores.js'
import { crearAsientoAuxiliar, borrarAsientoAuxiliar } from '../../utils/asientosAuxiliares.js'
import { BANCO } from './asientos.js'
import { ErrorTesoreria, exigirMesAbierto, exigirTesoreria, hayTesoreria, leerConfig } from './comun.js'

/** Los egresos de una empresa desde `desde`, con su categoría (elegida o propuesta). */
export async function listarEgresos({ organizacionId, empresaId, desde }) {
  const hay = await hayTesoreria()
  const { rows: movs } = await pool.query(
    `SELECT m.id, to_char(m.fecha, 'YYYY-MM-DD') AS fecha, m.descripcion, m.documento, m.cargo::float8 AS cargo, m.cuenta_id
            ${hay ? `, d.categoria, d.destinatario, d.nota, d.documento_texto AS respaldo, d.usuario_nombre AS "porQuien"` : ''}
       FROM movimientos_bancarios m ${hay ? 'LEFT JOIN movimiento_detalle d ON d.movimiento_id = m.id' : ''}
      WHERE m.empresa_id = $1::uuid AND m.cargo > 0 AND m.fecha > current_date - 365
      ORDER BY m.fecha DESC, m.created_at DESC LIMIT 2000`, [empresaId])
  const reglas = new Map(hay ? (await pool.query(
    'SELECT llave, categoria FROM regla_egreso WHERE organizacion_id = $1::uuid', [organizacionId])).rows.map((r) => [r.llave, r.categoria]) : [])
  const { rows: socios } = await pool.query(
    `SELECT nombre FROM usuario WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid
      UNION SELECT nombre_rep FROM empresa WHERE id = $2::uuid UNION SELECT nombre_socio FROM retiro_socio WHERE empresa_id = $2::uuid`,
    [organizacionId, empresaId])
  // Se aprende de todo el año y se muestra solo el período pedido.
  const directorio = directorioDeCuentas(movs)
  const ctx = { directorio, reglas, socios: socios.filter((s) => s.nombre).map((s) => (n) => calzaNombre(n, s.nombre, true)) }
  const egresos = movs.map((m) => {
    const d = destinatarioDe(m, directorio)
    const p = m.categoria ? null : proponerCategoria(m, ctx)
    return { ...m, destinatario: m.destinatario || d?.nombre || null, llave: d?.llave || null, categoria: m.categoria || null, propuesta: p }
  })
  const repetidos = pagosRepetidos(egresos)
  const lista = egresos.filter((e) => !desde || e.fecha >= desde).map((e) => ({ ...e, repetido: repetidos.has(e.id) }))
  // Para comparar sirve también lo propuesto: si no, los gráficos nacen vacíos.
  const conCategoria = lista.map((e) => ({ ...e, categoria: e.categoria || e.propuesta?.categoria || null }))
  return {
    listo: hay, egresos: lista, comparacion: compararMeses(conCategoria),
    resumen: {
      total: lista.reduce((s, e) => s + e.cargo, 0),
      sinDestino: lista.filter((e) => !e.destinatario && !e.categoria).reduce((s, e) => s + e.cargo, 0),
      porClasificar: lista.filter((e) => !e.categoria).length,
      retiros: conCategoria.filter((e) => e.categoria === 'retiro_socio').reduce((s, e) => s + e.cargo, 0),
    },
  }
}

const bloquear = async (c, id, empresaId) => {
  const { rows: [m] } = await c.query(
    `SELECT id, empresa_id, cuenta_id, to_char(fecha, 'YYYY-MM-DD') AS fecha, descripcion, documento, cargo::float8 AS cargo
       FROM movimientos_bancarios WHERE id = $1::uuid AND empresa_id = $2::uuid FOR UPDATE`, [id, empresaId])
  if (!m || !(m.cargo > 0)) throw new ErrorTesoreria('No existe ese egreso.', 404)
  await exigirMesAbierto(c, m.cuenta_id, m.fecha)
  return m
}

/**
 * Clasifica uno o varios egresos. `recordar` deja la categoría para los próximos
 * pagos al mismo destinatario. Con documento de respaldo, solo de a uno.
 */
export async function clasificar({ organizacionId, usuario, empresaId, ids = [], categoria, destinatario = null, nota = null, documento = null, recordar = true }) {
  await exigirTesoreria()
  if (!categoriaValida(categoria)) throw new ErrorTesoreria('Elige una categoría.')
  const unicos = [...new Set(ids)]
  if (!unicos.length || unicos.length > 200) throw new ErrorTesoreria('Elige entre 1 y 200 egresos.')
  if (documento && unicos.length > 1) throw new ErrorTesoreria('El documento de respaldo se une de a un egreso.')
  const config = await leerConfig(organizacionId)
  const c = await pool.connect()
  try {
    await c.query('BEGIN')
    const directorio = directorioDeCuentas((await c.query(
      "SELECT descripcion, documento FROM movimientos_bancarios WHERE empresa_id = $1::uuid AND descripcion ILIKE 'transfer a %'", [empresaId])).rows)
    if (documento) {
      const valido = (await respaldos(c, { organizacionId, empresaId, mov: await bloquear(c, unicos[0], empresaId) })).find((d) => d.tipo === documento.tipo && d.id === documento.id)
      if (!valido) throw new ErrorTesoreria('Ese documento no calza con el egreso o ya está unido a otro.', 409)
      documento = valido
    }
    for (const id of unicos) {
      const m = await bloquear(c, id, empresaId)
      const { rows: [previo] } = await c.query('SELECT comprobante_id FROM movimiento_detalle WHERE movimiento_id = $1::uuid', [id])
      if (previo?.comprobante_id) await borrarAsientoAuxiliar(c, previo.comprobante_id)
      const d = destinatarioDe(m, directorio)
      let asiento = null
      if (config.asientoAutomatico) {
        asiento = await crearAsientoAuxiliar(c, {
          empId: empresaId, fecha: m.fecha, tipo: 'EGRESO', rut: null,
          glosa: `${nombreCategoria(categoria)}${destinatario || d?.nombre ? ` · ${destinatario || d.nombre}` : ''} [banco:${id}]`,
          lineas: [{ cuenta: cuentaDeCategoria(categoria), debe: Math.round(m.cargo), haber: 0 }, { cuenta: BANCO, debe: 0, haber: Math.round(m.cargo) }],
          usuario: { nombre: usuario?.nombre, usuarioId: usuario?.id },
        })
      }
      await c.query(
        `INSERT INTO movimiento_detalle (movimiento_id, organizacion_id, categoria, destinatario, nota, documento_tipo, documento_id, documento_texto, comprobante_id, usuario_id, usuario_nombre)
         VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6, $7::uuid, $8, $9::uuid, $10::uuid, $11)
         ON CONFLICT (movimiento_id) DO UPDATE SET categoria = $3, destinatario = COALESCE($4, movimiento_detalle.destinatario), nota = COALESCE($5, movimiento_detalle.nota),
            documento_tipo = COALESCE($6, movimiento_detalle.documento_tipo), documento_id = COALESCE($7::uuid, movimiento_detalle.documento_id),
            documento_texto = COALESCE($8, movimiento_detalle.documento_texto), comprobante_id = $9::uuid, usuario_id = $10::uuid, usuario_nombre = $11, updated_at = now()`,
        [id, organizacionId, categoria, destinatario ? String(destinatario).slice(0, 120) : null, nota ? String(nota).slice(0, 500) : null,
         documento?.tipo || null, documento?.id || null, documento?.texto?.slice(0, 200) || null, asiento?.id || null, usuario?.id || null, usuario?.nombre || null])
      if (recordar && d?.llave) {
        await c.query(
          `INSERT INTO regla_egreso (organizacion_id, llave, categoria) VALUES ($1::uuid, $2, $3)
           ON CONFLICT (organizacion_id, llave) DO UPDATE SET categoria = $3, updated_at = now()`, [organizacionId, d.llave.slice(0, 80), categoria])
      }
    }
    await c.query('COMMIT')
    return { clasificados: unicos.length }
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e } finally { c.release() }
}

// Los documentos de la empresa por ese monto y esas fechas que aún no están
// unidos a otro egreso: facturas de compra, honorarios, sueldos, gastos menores
// y retiros. Los libros de la firma y de las demás empresas son tablas distintas.
async function respaldos(c, { organizacionId, empresaId, mov }) {
  const { rows: [e] } = await c.query('SELECT es_principal FROM empresa WHERE id = $1::uuid', [empresaId])
  const compras = e?.es_principal ? 'documentos_recibidos' : 'documentos_recibidos_empresa'
  const { rows } = await c.query(
    `SELECT x.* FROM (
       SELECT 'compra' AS tipo, id, to_char(fecha_emision, 'YYYY-MM-DD') AS fecha, monto_total::float8 AS monto,
              concat('Factura ', folio, ' · ', razon_social_proveedor) AS texto
         FROM ${compras} WHERE empresa_id = $1::uuid AND tipo_dte IN (33, 34, 46, 45, 30)
       UNION ALL
       SELECT 'honorario', id, to_char(fecha, 'YYYY-MM-DD'), monto_liquido::float8, concat('Boleta ', folio, ' · ', nombre_prestador)
         FROM honorario_recibido WHERE empresa_id = $1::uuid AND anulada IS NOT TRUE
       UNION ALL
       SELECT 'sueldo', id, to_char(periodo, 'YYYY-MM-DD'), liquido_pagar::float8, concat('Liquidación de sueldo ', to_char(periodo, 'MM-YYYY'))
         FROM rem_liquidacion WHERE empresa_id = $1::uuid
       UNION ALL
       SELECT 'gasto_menor', g.id, to_char(g.fecha, 'YYYY-MM-DD'), g.monto::float8, concat('Gasto menor · ', g.proveedor)
         FROM gasto_menor g JOIN gasto_menor_envio n ON n.id = g.envio_id WHERE n.empresa_id = $1::uuid
       UNION ALL
       SELECT 'retiro', id, to_char(fecha, 'YYYY-MM-DD'), monto::float8, concat('Retiro · ', nombre_socio)
         FROM retiro_socio WHERE empresa_id = $1::uuid
     ) x
      WHERE abs(x.monto - $2) <= 1 AND x.fecha::date BETWEEN $3::date - 120 AND $3::date + 10
        AND NOT EXISTS (SELECT 1 FROM movimiento_detalle d WHERE d.documento_tipo = x.tipo AND d.documento_id = x.id AND d.movimiento_id <> $4::uuid)
      ORDER BY abs(x.fecha::date - $3::date) LIMIT 20`, [empresaId, mov.cargo, mov.fecha, mov.id])
  return rows
}
export async function respaldosDe({ organizacionId, empresaId, id }) {
  await exigirTesoreria()
  const { rows: [m] } = await pool.query(
    "SELECT id, to_char(fecha, 'YYYY-MM-DD') AS fecha, cargo::float8 AS cargo FROM movimientos_bancarios WHERE id = $1::uuid AND empresa_id = $2::uuid AND cargo > 0", [id, empresaId])
  if (!m) throw new ErrorTesoreria('No existe ese egreso.', 404)
  return respaldos(pool, { organizacionId, empresaId, mov: m })
}
