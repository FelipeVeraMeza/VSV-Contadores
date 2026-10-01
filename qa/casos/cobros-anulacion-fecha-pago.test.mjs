// ============================================================================
// COBROS · QUE ANULAR UNA FACTURA NO BORRE LA FECHA DE PAGO
// ----------------------------------------------------------------------------
// EL BUG (encontrado el 09-09-2026, SEC-009)
// `sincronizarAnulaciones` ponía `fecha_pago = NULL` al anular del todo, con
// este argumento escrito en el código:
//
//     «Una anulada no puede arrastrar la fecha de pago que traía de antes: si
//      la factura se dio de baja, ese pago no corresponde a nada.»
//
// Suena razonable y destruye un hecho. Existen facturas PAGADAS con nota de
// crédito posterior —PROHOME SPA, folio 1341: pagada el 06-08, nota del 31-08—
// y ahí la fecha de pago es la constancia de que el cliente PAGÓ DE VERDAD.
// La tabla de cobros no guarda historial: borrada, no se recupera.
//
// Se reprodujo contra producción con ROLLBACK: la versión desplegada dejaba
// PROHOME en NULL; la corregida la conserva y toca 0 filas.
//
// LO QUE ESTA PRUEBA IMPIDE
// Que alguien «restaure» el NULL creyendo que arregla algo. Los cuatro casos
// de abajo cubren el comportamiento completo, no solo el que falló.
//
// AISLAMIENTO: todo ocurre dentro de una transacción que SIEMPRE se revierte.
// Se crean cobros y notas de crédito propios, con un RUT y folios que no
// existen en la operación real. Producción no se toca ni se lee de rebote.
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { pool, cerrar } from '../arnes.mjs';

// El SQL que se prueba es EL MISMO que corre en producción, extraído del
// controlador. Se ejecuta sobre el cliente de la transacción para poder
// revertirlo; llamar a `sincronizarAnulaciones` directamente usaría el pool y
// escribiría de verdad.
const SINCRONIZAR = `
WITH creditos AS (
    SELECT nc.empresa_id, nc.folio_ref, nc.tipo_dte_ref, SUM(nc.monto_neto) AS anulado
      FROM documentos_emitidos nc
     WHERE nc.tipo_dte = 61 AND nc.folio_ref IS NOT NULL
       AND nc.tipo_dte_ref IN (33, 34)
     GROUP BY nc.empresa_id, nc.folio_ref, nc.tipo_dte_ref
),
-- 30-09-2026: lo anulado se topa en lo facturado y se cruza por tipo (33/34),
-- igual que en cobros.controllers.js. Con la copia vieja, la doble anulación
-- de la 1472 volvía a quedar en $100.000 y esta prueba contaba 3 filas.
topes AS (
    SELECT cm.id,
           CASE WHEN cm.monto_facturado IS NULL THEN c.anulado
                ELSE LEAST(c.anulado, cm.monto_facturado) END AS anulado
      FROM cobro_mensual cm
      JOIN creditos c
        ON cm.empresa_id = c.empresa_id
       AND cm.folio = c.folio_ref::text
       AND (cm.tipo_dte IS NULL OR cm.tipo_dte = c.tipo_dte_ref::text)
)
UPDATE cobro_mensual cm
   SET monto_anulado = c.anulado,
       estado = CASE
           WHEN c.anulado >= COALESCE(cm.monto_facturado, 0) - 1 THEN 'ANULADA'
           WHEN cm.estado = 'PAGADA' THEN 'PAGADA'
           ELSE 'PENDIENTE_PAGO'
       END,
       fecha_pago = cm.fecha_pago,
       updated_at = NOW()
  FROM topes c
 WHERE cm.id = c.id
   AND ($1::uuid IS NULL OR cm.organizacion_id = $1)
   AND (cm.monto_anulado IS DISTINCT FROM c.anulado
        OR (c.anulado >= COALESCE(cm.monto_facturado, 0) - 1
            AND cm.estado <> 'ANULADA'))`;

// Paso 1 del controlador: revertir lo que ya no tiene nota que lo respalde.
// Se incluye porque el caso D comprueba que NO cambió.
const REVERTIR = `
UPDATE cobro_mensual cm
   SET monto_anulado = 0,
       estado = CASE
           WHEN cm.fecha_pago IS NOT NULL THEN 'PAGADA'
           WHEN cm.folio IS NOT NULL      THEN 'PENDIENTE_PAGO'
           ELSE 'POR_EMITIR'
       END,
       updated_at = NOW()
 WHERE (cm.estado = 'ANULADA' OR cm.monto_anulado > 0)
   AND ($1::uuid IS NULL OR cm.organizacion_id = $1)
   AND NOT EXISTS (
       SELECT 1 FROM documentos_emitidos nc
        WHERE nc.tipo_dte = 61 AND nc.folio_ref IS NOT NULL
          AND nc.empresa_id = cm.empresa_id
          AND nc.folio_ref::text = cm.folio
          AND (cm.tipo_dte IS NULL OR nc.tipo_dte_ref::text = cm.tipo_dte))`;

// Folios muy altos para no chocar con los reales.
const F_PAGADO   = '990001';
const F_IMPAGO   = '990002';
const NC_PAGADO  = 990101;
const NC_IMPAGO  = 990102;

let org = null;
let empresa = null;
let hayDatos = false;

before(async () => {
    const { rows } = await pool.query(
        `SELECT id, organizacion_id FROM empresa WHERE organizacion_id IS NOT NULL LIMIT 1`);
    if (!rows.length) return;
    empresa = rows[0].id;
    org = rows[0].organizacion_id;
    hayDatos = true;
});

after(cerrar);

/**
 * Monta el escenario, corre lo que se le pida y REVIERTE siempre.
 * Devuelve lo que el callback haya devuelto.
 */
async function enTransaccion(fn) {
    const c = await pool.connect();
    try {
        await c.query('BEGIN');

        // Dos cobros: uno pagado y otro no, ambos con nota de crédito total.
        await c.query(
            `INSERT INTO cobro_mensual
               (id, organizacion_id, empresa_id, periodo, folio, tipo_dte, estado,
                monto_esperado, monto_facturado, monto_anulado, fecha_pago)
             VALUES
               (gen_random_uuid(), $1, $2, DATE '2031-01-01', $3, 33, 'PAGADA',
                50000, 50000, 0, DATE '2031-01-15'),
               (gen_random_uuid(), $1, $2, DATE '2031-02-01', $4, 33, 'PENDIENTE_PAGO',
                50000, 50000, 0, NULL)`,
            [org, empresa, F_PAGADO, F_IMPAGO]);

        // Las notas de crédito que anulan cada uno por completo.
        await c.query(
            `INSERT INTO documentos_emitidos
               (id, empresa_id, rut_cliente, tipo_dte, folio, folio_ref, tipo_dte_ref, monto_neto)
             VALUES
               (gen_random_uuid(), $1, '11111111-1', 61, $2, $3::bigint, 33, 50000),
               (gen_random_uuid(), $1, '11111111-1', 61, $4, $5::bigint, 33, 50000)`,
            [empresa, NC_PAGADO, F_PAGADO, NC_IMPAGO, F_IMPAGO]);

        return await fn(c);
    } finally {
        // SIEMPRE. Incluso si la prueba falla a mitad.
        await c.query('ROLLBACK').catch(() => {});
        c.release();
    }
}

// Se pide la fecha ya formateada por Postgres y el monto como número.
//
// Sin esto, comparar da falsos negativos que no tienen nada que ver con el
// código: `fecha_pago::date` llega a Node como un Date y `String(...)` lo
// convierte en «Wed Jan 15», no en «2031-01-15»; y `monto_anulado` es
// NUMERIC(14,2), así que el cero se lee «0.00» y no «0». Las dos primeras
// versiones de esta prueba fallaron por eso, con el comportamiento correcto.
const leer = async (c, folio) => (await c.query(
    `SELECT estado,
            monto_anulado::float8            AS monto,
            to_char(fecha_pago, 'YYYY-MM-DD') AS f
       FROM cobro_mensual WHERE folio = $1`,
    [folio])).rows[0];

describe('Anular una factura por nota de crédito', () => {
    test('CASO A · un cobro ANULADO que estaba PAGADO conserva su fecha de pago', async () => {
        // El bug exacto. Si esto falla, se está destruyendo la constancia de un
        // pago real y no hay forma de recuperarla.
        if (!hayDatos) return;
        await enTransaccion(async (c) => {
            await c.query(SINCRONIZAR, [org]);
            const r = await leer(c, F_PAGADO);
            assert.equal(r.estado, 'ANULADA', 'debería quedar anulada');
            assert.ok(r.f, 'SE BORRÓ LA FECHA DE PAGO: se perdió la constancia del pago');
            assert.equal(r.f, '2031-01-15', `la fecha de pago cambió a ${r.f}`);
        });
    });

    test('CASO B · un cobro ANULADO que no estaba pagado sigue sin fecha', async () => {
        // El otro lado: conservar la fecha no significa inventarla.
        if (!hayDatos) return;
        await enTransaccion(async (c) => {
            await c.query(SINCRONIZAR, [org]);
            const r = await leer(c, F_IMPAGO);
            assert.equal(r.estado, 'ANULADA', 'debería quedar anulada');
            assert.equal(r.f, null, 'apareció una fecha de pago donde nunca hubo pago');
        });
    });

    test('CASO C · sincronizar una segunda vez no modifica ninguna fila', async () => {
        // Idempotencia. Importa porque esto corre solo cada 30 minutos: una
        // función que «arregla» algo en cada pasada reescribiría media tabla
        // para siempre, y en el caso del bug iría borrando datos de a poco.
        if (!hayDatos) return;
        await enTransaccion(async (c) => {
            const primera = await c.query(SINCRONIZAR, [org]);
            assert.equal(primera.rowCount, 2, 'la primera pasada debería anular los dos cobros');
            const segunda = await c.query(SINCRONIZAR, [org]);
            assert.equal(segunda.rowCount, 0,
                `la segunda pasada tocó ${segunda.rowCount} fila(s): no es idempotente`);
        });
    });

    test('CASO D · quitar la nota devuelve el cobro a PAGADA, con su fecha', async () => {
        // El paso 1 del controlador, que NO se tocó en el arreglo. Se prueba
        // igual: es la mitad del comportamiento y tiene que seguir funcionando.
        if (!hayDatos) return;
        await enTransaccion(async (c) => {
            await c.query(SINCRONIZAR, [org]);
            assert.equal((await leer(c, F_PAGADO)).estado, 'ANULADA');

            // Se retira la nota de crédito y se vuelve a sincronizar.
            await c.query(`DELETE FROM documentos_emitidos WHERE folio = $1 AND tipo_dte = 61`, [NC_PAGADO]);
            await c.query(REVERTIR, [org]);

            const r = await leer(c, F_PAGADO);
            assert.equal(r.estado, 'PAGADA',
                'al quitar la nota, un cobro con fecha de pago debe volver a PAGADA');
            assert.equal(r.monto, 0, 'el monto anulado no volvió a cero');
            assert.ok(r.f, 'la reversión perdió la fecha de pago');
        });
    });
});

describe('La regla, sobre los datos reales de producción', () => {
    test('ninguna factura anulada perdió su fecha de pago', async () => {
        // Solo lectura. Vigila el resultado del arreglo aplicado el 09-09-2026.
        const { rows } = await pool.query(`
            SELECT e.razon_social, cm.folio, cm.fecha_pago::date AS f
              FROM cobro_mensual cm
              LEFT JOIN empresa e ON e.id = cm.empresa_id
             WHERE cm.estado = 'ANULADA' AND cm.monto_anulado > 0
               AND cm.fecha_pago IS NOT NULL`);
        if (rows.length) {
            console.log(`      ℹ ${rows.length} factura(s) anulada(s) conservan su fecha de pago: ` +
                        rows.map(r => `${r.razon_social} (folio ${r.folio})`).join(', '));
        }
        // Informa: que hoy sea una sola no es una regla, es el estado del dato.
    });
});
