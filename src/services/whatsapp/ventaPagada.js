// ============================================================================
// PAGÓ → PASA A CLIENTE · 16-12-2026
// ----------------------------------------------------------------------------
// Felipe: «cuando paga es porque pasa a ser cliente, pasa al CRM».
//
// Cuando Flow confirma el pago de una venta del chat (la confirmación se le
// PREGUNTA a Flow con nuestra firma: no es algo que diga el cliente), la
// persona deja de ser prospecto: estado «activo» (cliente), etapa «Ganado», una
// línea en su historial y una nota con lo que compró y lo que hay que hacer.
//
// Es la ÚNICA cosa automática que marca «Ganado» (src/lib/embudoProspectos.js
// dice que Ganado y Perdido los decide una persona): un pago verificado por
// Flow no es una opinión. La transferencia la sigue verificando una persona y
// es ella quien lo pasa a cliente (con la etapa «Ganado» basta).
//
// La empresa NO se crea sola: para eso hace falta su RUT y razón social, y en
// una creación de empresa todavía no existe. La nota y la tarea le dicen al
// equipo que la cree desde la ficha («Crear empresa»).
// ============================================================================
import { pool } from '../../database/db.js'
import { notaClienteNuevo } from '../../lib/ventaPagada.js'

/**
 * @returns {Promise<{ personaId: string|null, convertido: boolean, estadoAnterior?: string }>}
 */
export async function clienteDesdePago({ personaId, pago, grupos }, cliente = pool) {
  if (!personaId) return { personaId: null, convertido: false }
  const c = cliente === pool ? await pool.connect() : cliente
  const propia = cliente === pool
  try {
    if (propia) await c.query('BEGIN')
    const { rows: [p] } = await c.query(
      `SELECT id, estado, estado_comercial FROM persona WHERE id = $1 AND activo FOR UPDATE`, [personaId])
    if (!p) {
      if (propia) await c.query('ROLLBACK')
      return { personaId: null, convertido: false }
    }
    const monto = Math.round(Number(pago?.monto) || 0)
    const convertido = p.estado !== 'activo'
    if (convertido) {
      await c.query(
        `UPDATE persona SET estado = 'activo', estado_comercial = 'Ganado',
                fecha_ultimo_contacto = now(), updated_at = now()
          WHERE id = $1`, [personaId])
      await c.query(
        `INSERT INTO persona_estado_historial (persona_id, estado_anterior, estado_nuevo, motivo, usuario_id, usuario_nombre)
         VALUES ($1, $2, 'activo', $3, NULL, 'Flow')`,
        [personaId, p.estado,
         `Pagó $${monto.toLocaleString('es-CL')} por Flow desde WhatsApp${pago?.commerce_order ? ` (orden ${pago.commerce_order})` : ''}: pasa a cliente`.slice(0, 300)])
    }
    await c.query(
      `INSERT INTO nota (persona_id, texto, usuario_id, usuario_nombre, es_ia) VALUES ($1, $2, NULL, 'Flow', TRUE)`,
      [personaId, notaClienteNuevo({ monto, asunto: pago?.asunto || null, orden: pago?.commerce_order || null, grupos })])
    if (propia) await c.query('COMMIT')
    return { personaId, convertido, estadoAnterior: p.estado }
  } catch (e) {
    if (propia) await c.query('ROLLBACK').catch(() => {})
    throw e
  } finally {
    if (propia) c.release()
  }
}
