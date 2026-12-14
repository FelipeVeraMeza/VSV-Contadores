// ============================================================================
// GUARDAR LAS BOLETAS DE HONORARIOS QUE TRAE EL ROBOT · 14-12-2026
// ----------------------------------------------------------------------------
// Van a honorario_recibido (la misma tabla del libro auxiliar de Reportería),
// SIN asiento: quedan «pendientes de contabilizar», igual que las compras que
// trae el RCV. Se contabilizan desde la pestaña Honorarios.
//
// Volver a extraer el mismo mes no duplica: la llave es (empresa, tipo, RUT,
// folio). Una boleta todavía sin asiento se pone al día con lo que diga el SII
// (por ejemplo, si la anularon). Una ya contabilizada NO se toca: si el SII la
// anuló después, se avisa para que alguien revise el asiento.
// ============================================================================
import { pool } from '../database/db.js';
import { tasaRetencionDe } from '../utils/declaracionesComun.js';

const llave = (b) => `${b.rut}|${b.folio}`;

/**
 * `db`: el pool, o un cliente con una transacción abierta (las pruebas).
 * @returns {{ nuevas, actualizadas, sinCambio, anuladasContabilizadas: string[] }}
 */
export async function guardarHonorariosSii(empresaId, boletas = [], db = pool) {
    // Sin repetidos dentro del lote: un INSERT … ON CONFLICT no acepta dos filas
    // con la misma llave en la misma sentencia.
    const unicas = [...new Map(boletas.filter((b) => b.folio > 0 && b.rut && b.fecha && b.bruto > 0).map((b) => [llave(b), b])).values()];
    if (!unicas.length) return { nuevas: 0, actualizadas: 0, sinCambio: 0, anuladasContabilizadas: [] };

    const { rows: [emp] } = await db.query('SELECT organizacion_id FROM empresa WHERE id = $1', [empresaId]);
    if (!emp?.organizacion_id) throw new Error('La empresa no tiene organización: no se pueden guardar sus honorarios.');

    const tasas = new Map();
    for (const anio of new Set(unicas.map((b) => Number(b.fecha.slice(0, 4))))) tasas.set(anio, await tasaRetencionDe(anio));
    // La tasa queda copiada en la boleta (así lo pide la tabla). Si el prestador
    // no tuvo retención (la retuvo él mismo o es sociedad profesional), es 0.
    const tasaDe = (b) => (b.retencion > 0 ? tasas.get(Number(b.fecha.slice(0, 4))) || 0 : 0);

    // Las ya contabilizadas que el SII anuló después: no se tocan, se avisan.
    const { rows: yaContab } = await db.query(
        `SELECT rut_prestador, folio FROM honorario_recibido
          WHERE empresa_id = $1 AND tipo = 'BHE' AND comprobante_id IS NOT NULL AND NOT anulada
            AND (rut_prestador, folio) IN (SELECT * FROM unnest($2::text[], $3::bigint[]))`,
        [empresaId, unicas.filter((b) => b.anulada).map((b) => b.rut), unicas.filter((b) => b.anulada).map((b) => b.folio)]);
    const anuladasContabilizadas = yaContab.map((r) => `N° ${r.folio} (RUT ${r.rut_prestador})`);

    const col = (f) => unicas.map(f);
    const { rows } = await db.query(
        `INSERT INTO honorario_recibido
                (organizacion_id, empresa_id, fecha, folio, tipo, rut_prestador, nombre_prestador,
                 monto_bruto, tasa_retencion, monto_retencion, monto_liquido, anulada, creado_por)
         SELECT $1, $2, x.fecha, x.folio, 'BHE', x.rut, x.nombre, x.bruto, x.tasa, x.retencion, x.liquido, x.anulada, 'SII'
           FROM unnest($3::date[], $4::bigint[], $5::text[], $6::text[], $7::numeric[], $8::numeric[],
                       $9::numeric[], $10::numeric[], $11::boolean[])
                AS x(fecha, folio, rut, nombre, bruto, tasa, retencion, liquido, anulada)
         ON CONFLICT (empresa_id, tipo, rut_prestador, folio) DO UPDATE SET
                fecha = EXCLUDED.fecha, nombre_prestador = EXCLUDED.nombre_prestador,
                monto_bruto = EXCLUDED.monto_bruto, tasa_retencion = EXCLUDED.tasa_retencion,
                monto_retencion = EXCLUDED.monto_retencion, monto_liquido = EXCLUDED.monto_liquido,
                anulada = EXCLUDED.anulada
          WHERE honorario_recibido.comprobante_id IS NULL
            AND (honorario_recibido.anulada, honorario_recibido.monto_bruto, honorario_recibido.monto_retencion,
                 honorario_recibido.monto_liquido, honorario_recibido.fecha)
                IS DISTINCT FROM (EXCLUDED.anulada, EXCLUDED.monto_bruto, EXCLUDED.monto_retencion,
                 EXCLUDED.monto_liquido, EXCLUDED.fecha)
         RETURNING (xmax = 0) AS nueva`,
        [emp.organizacion_id, empresaId,
         col((b) => b.fecha), col((b) => b.folio), col((b) => b.rut), col((b) => (b.nombre || 'SIN NOMBRE').toUpperCase().slice(0, 255)),
         col((b) => b.bruto), col(tasaDe), col((b) => b.retencion), col((b) => b.liquido), col((b) => !!b.anulada)]);

    const nuevas = rows.filter((r) => r.nueva).length;
    const actualizadas = rows.length - nuevas;
    return { nuevas, actualizadas, sinCambio: unicas.length - rows.length, anuladasContabilizadas };
}
