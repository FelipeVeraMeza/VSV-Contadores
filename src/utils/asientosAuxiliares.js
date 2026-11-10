// ============================================================================
// Asientos que nacen de un libro auxiliar (honorarios y retiros) · 03-11-2026
// ----------------------------------------------------------------------------
// Mismo patrón que utils/caja.js: reciben un `client` con la transacción YA
// abierta por quien llama, para que el registro y su asiento se confirmen o se
// deshagan juntos, nunca a medias.
//
// Van con clase 'auxiliar' y folio NULL: no son documentos tributarios, así que
// no entran en la deduplicación por documento (el índice único es parcial, sobre
// folio NOT NULL). Eliminarlos desde Centralización está bloqueado: se deshacen
// desde su libro (ver eliminarComprobante).
//
// LA GLOSA NO LLEVA «#». Recaudaciones y Pagos dan por contabilizada una factura
// si encuentran «#folio» en la glosa de CUALQUIER comprobante de la empresa: una
// «BHE #15» haría parecer contabilizada a la factura 15. Por eso va «N° 15».
// ============================================================================
import { siguienteNumeroComprobante } from './comprobantes.js';

/** Devuelve { id, numero }. Lanza si el asiento no cuadra: nunca se guarda uno descuadrado. */
export async function crearAsientoAuxiliar(client, { empId, fecha, tipo, glosa, rut, lineas, usuario = {} }) {
  const debe = lineas.reduce((s, l) => s + Number(l.debe), 0);
  const haber = lineas.reduce((s, l) => s + Number(l.haber), 0);
  if (debe !== haber || debe <= 0) throw new Error(`Asiento descuadrado: debe ${debe}, haber ${haber}.`);

  const numero = await siguienteNumeroComprobante(client, empId);
  const { rows: [comp] } = await client.query(
    `INSERT INTO comprobantes (id, empresa_id, numero_comprobante, fecha, tipo, glosa, estado,
            clase, contabilizado_por, contabilizado_por_id, contabilizado_at)
     VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, 'Contabilizado', 'auxiliar', $6, $7, NOW()) RETURNING id`,
    [empId, numero, fecha, tipo, glosa, usuario.nombre || null, usuario.usuarioId || null]
  );
  for (const l of lineas) {
    await client.query(
      `INSERT INTO comprobantes_detalle (id, comprobante_id, cuenta_codigo, rut_asociado, debe, haber)
       VALUES (gen_random_uuid(), $1, $2, $3, $4, $5)`,
      // Cada línea puede traer su propio RUT (gastos menores: el de cada proveedor, 10-11-2026).
      [comp.id, l.cuenta, (l.rut !== undefined ? l.rut : rut) || null, l.debe, l.haber]
    );
  }
  return { id: comp.id, numero };
}

/**
 * Borra el asiento de un registro del auxiliar. Uno aprobado no se toca: aprobar
 * es el punto donde queda firme (ver revisarComprobante), así que deshacerlo
 * tiene que ser una corrección a la vista, no un borrado.
 */
export async function borrarAsientoAuxiliar(client, comprobanteId) {
  if (!comprobanteId) return;
  const { rows: [c] } = await client.query(
    'SELECT estado, numero_comprobante FROM comprobantes WHERE id = $1 FOR UPDATE', [comprobanteId]);
  if (!c) return;
  if (c.estado === 'Aprobado') {
    const err = new Error(`El comprobante N° ${c.numero_comprobante} ya está aprobado: no se puede deshacer desde acá.`);
    err.status = 409;
    throw err;
  }
  await client.query('DELETE FROM comprobantes_detalle WHERE comprobante_id = $1', [comprobanteId]);
  await client.query('DELETE FROM comprobantes WHERE id = $1', [comprobanteId]);
}
