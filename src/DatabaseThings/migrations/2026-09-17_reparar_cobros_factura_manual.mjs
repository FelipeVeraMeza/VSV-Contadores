// ============================================================================
// 2026-09-17 · REPARAR LOS 4 COBROS DE FACTURA MANUAL (folios 1483-1486)
// ----------------------------------------------------------------------------
// Tenían dos defectos, los dos de la misma puerta (factura_manual.mjs):
//
//   1. organizacion_id en NULL → no los veía nadie, ni su dueño.
//   2. el monto guardado era el TOTAL CON IVA, cuando la columna guarda NETO
//      (así están los otros 951 cobros con documento al lado).
//
// La causa de los dos ya está arreglada hacia adelante. Esto repara los que
// quedaron. Aprobado por Felipe el 17-09-2026 («Sí, repara ambos»).
//
// DE DÓNDE SALE CADA DATO — nada se inventa:
//   · la organización, de la EMPRESA del cobro (la misma regla que ya aplica
//     el código nuevo: un cobro es de quien es la empresa);
//   · el monto, del NETO del DOCUMENTO EMITIDO con ese folio.
//
// Corre en UNA transacción y verifica el resultado antes de confirmar: si
// alguna fila no queda como debe, se revierte todo. Es idempotente: una segunda
// corrida no encuentra nada que reparar.
//
// Uso:  node src/DatabaseThings/migrations/2026-09-17_reparar_cobros_factura_manual.mjs
//       (agregar --simular para ver el antes/después sin escribir)
// ============================================================================
import { pool } from '../../database/db.js';

const SIMULAR = process.argv.includes('--simular');
const FOLIOS = ['1483', '1484', '1485', '1486'];

const cliente = await pool.connect();
try {
    await cliente.query('BEGIN');

    const { rows: antes } = await cliente.query(
        `SELECT cm.id, TRIM(cm.folio) AS folio, e.razon_social,
                cm.organizacion_id, e.organizacion_id AS org_empresa,
                cm.monto_esperado::bigint AS esperado, cm.monto_facturado::bigint AS facturado,
                d.monto_neto::bigint AS neto_dte, d.monto_total::bigint AS total_dte
           FROM cobro_mensual cm
           JOIN empresa e ON e.id = cm.empresa_id
           JOIN documentos_emitidos d ON d.folio::text = TRIM(cm.folio) AND d.empresa_id = cm.empresa_id
                                     AND d.tipo_dte = 33
          WHERE TRIM(cm.folio) = ANY($1)
            AND (cm.organizacion_id IS NULL OR cm.monto_facturado <> d.monto_neto)
          ORDER BY cm.folio`, [FOLIOS]);

    if (!antes.length) {
        console.log('Nada que reparar: los 4 cobros ya están bien.');
        await cliente.query('ROLLBACK');
        process.exit(0);
    }

    console.log('ANTES');
    console.table(antes.map(r => ({
        folio: r.folio, empresa: r.razon_social.slice(0, 32),
        organizacion: r.organizacion_id ? 'sí' : 'NULL',
        cobro: r.facturado, 'neto del DTE': r.neto_dte,
    })));

    // Ninguna empresa sin organización: si la hubiera, no hay de dónde heredarla
    // y el cobro seguiría invisible. Mejor parar que reparar a medias.
    const sinOrg = antes.filter(r => !r.org_empresa);
    if (sinOrg.length) throw new Error(`empresa sin organización: ${sinOrg.map(r => r.folio).join(', ')}`);

    const { rowCount } = await cliente.query(
        `UPDATE cobro_mensual cm
            SET organizacion_id = e.organizacion_id,
                monto_esperado  = d.monto_neto,
                monto_facturado = d.monto_neto,
                updated_at      = NOW()
           FROM empresa e, documentos_emitidos d
          WHERE e.id = cm.empresa_id
            AND d.folio::text = TRIM(cm.folio) AND d.empresa_id = cm.empresa_id AND d.tipo_dte = 33
            AND cm.id = ANY($1::uuid[])`,
        [antes.map(r => r.id)]);

    // Verificación dentro de la transacción: cada fila tiene que haber quedado
    // con la organización de su empresa y el neto de su documento.
    const { rows: despues } = await cliente.query(
        `SELECT TRIM(cm.folio) AS folio, cm.organizacion_id = e.organizacion_id AS org_ok,
                cm.monto_facturado = d.monto_neto AND cm.monto_esperado = d.monto_neto AS monto_ok,
                cm.monto_facturado::bigint AS monto
           FROM cobro_mensual cm
           JOIN empresa e ON e.id = cm.empresa_id
           JOIN documentos_emitidos d ON d.folio::text = TRIM(cm.folio) AND d.empresa_id = cm.empresa_id
                                     AND d.tipo_dte = 33
          WHERE cm.id = ANY($1::uuid[])`, [antes.map(r => r.id)]);
    const malas = despues.filter(r => !r.org_ok || !r.monto_ok);
    if (rowCount !== antes.length || malas.length) {
        throw new Error(`la verificación falló (${rowCount} actualizadas, ${malas.length} mal)`);
    }

    console.log('DESPUÉS');
    console.table(despues.map(r => ({ folio: r.folio, organizacion: 'ok', monto: r.monto })));

    const quitado = antes.reduce((s, r) => s + Number(r.facturado) - Number(r.neto_dte), 0);

    if (SIMULAR) {
        await cliente.query('ROLLBACK');
        console.log(`SIMULACIÓN: no se escribió nada. Se quitarían $${quitado.toLocaleString('es-CL')} de IVA mal guardado.`);
    } else {
        // Queda en la bitácora: es plata, y dentro de un mes alguien va a
        // preguntar por qué JESÚSTEAMA pasó de deber $83.300 a $70.000.
        await cliente.query(
            `INSERT INTO bitacora_sistema
                (usuario_nombre, organizacion_id, modulo, accion, entidad, descripcion, resultado, detalle)
             VALUES ('Registro de cambios', $1, 'cobros', 'reparar_cobros_factura_manual', 'cobro', $2, 'ok', $3)`,
            [antes[0].org_empresa,
             `Reparados ${antes.length} cobros de factura manual (folios ${antes.map(r => r.folio).join(', ')}): ` +
             `se les asignó la organización de su empresa y el monto pasó del total con IVA al neto del documento. ` +
             `Se quitaron $${quitado.toLocaleString('es-CL')} de IVA mal guardado. Aprobado por Felipe el 17-09-2026.`,
             JSON.stringify({ antes, despues })]);
        await cliente.query('COMMIT');
        console.log(`✅ Reparados ${antes.length}. Se quitaron $${quitado.toLocaleString('es-CL')} de IVA mal guardado.`);
    }
} catch (e) {
    await cliente.query('ROLLBACK').catch(() => {});
    console.error('❌ Se revirtió todo:', e.message);
    process.exitCode = 1;
} finally {
    cliente.release();
    await pool.end();
}
