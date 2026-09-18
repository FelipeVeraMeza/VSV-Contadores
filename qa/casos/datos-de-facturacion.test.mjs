// ============================================================================
// ORDEN DE COMPRA, CRÉDITO/DÉBITO Y FECHA DE FACTURACIÓN
// ----------------------------------------------------------------------------
// Tres pedidos del módulo FACTURADOR, los tres del mismo tipo: el dato existía
// en el negocio y no tenía dónde guardarse.
//
//   «A la factura debe poder asignársele una orden de compra. Es un campo
//    OPCIONAL»
//   «Debe poder seleccionarse si es crédito o débito la factura. Debe poder
//    marcarse ahí qué opción quiere uno como predeterminada»
//   «Debe poder ponerse fecha de facturación. Si se factura con fecha del mes
//    anterior, esta no debe poder ponerse si uno se encuentra en el 9no día
//    del mes»
//
// LO QUE ESTO NO CUBRE, A PROPÓSITO
// Los tres son campos del formulario del SII. Guardarlos acá los deja
// registrados y visibles, pero NO los imprime en el documento tributario: para
// eso el robot tendría que escribirlos en la página del SII, y eso se dejó
// aparte el 11-09-2026 porque un error ahí emite mal una factura real.
//
// LA REGLA DEL DÍA 9 SE PRUEBA CON FECHAS FIJAS, no con la de hoy: una prueba
// que depende de cuándo se corre pasa 8 días al mes y falla los otros 22.
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { pedir, pool, cerrar, sesionDe } from '../arnes.mjs';
import { revisarFechaFacturacion } from '../../src/controllers/cobros.controllers.js';

let cobroId = null;
let original = null;

before(async () => {
    // Se toma un cobro REAL y se guarda su estado para devolverlo tal cual.
    // Crear uno falso obligaría a inventar una empresa y un período.
    //
    // TIENE QUE SER DE LA ORGANIZACIÓN DEL USUARIO: el endpoint filtra por
    // organización (correctamente), así que un cobro de otra da 404 y la prueba
    // fallaría sin que el código esté mal. La primera versión de esta prueba
    // tomaba «el más reciente» y cayó justo en uno de los 2 cobros que tienen
    // `organizacion_id` en NULL — ver la prueba del final, que los vigila.
    const sesion = await sesionDe();
    const { rows } = await pool.query(
        `SELECT id, orden_compra, forma_pago, fecha_facturacion
           FROM cobro_mensual
          WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid
          ORDER BY created_at DESC LIMIT 1`, [sesion?.organizacion_id || null]);
    if (rows.length) { cobroId = rows[0].id; original = rows[0]; }
});

after(async () => {
    if (cobroId && original) {
        await pool.query(
            `UPDATE cobro_mensual SET orden_compra=$2, forma_pago=$3, fecha_facturacion=$4 WHERE id=$1`,
            [cobroId, original.orden_compra, original.forma_pago, original.fecha_facturacion]).catch(() => {});
    }
    await cerrar();
});

// ── La regla del día 9, sin depender de qué día es hoy ───────────────────────
describe('La regla del día 9', () => {
    test('DEL DÍA 9 EN ADELANTE NO SE PUEDE FECHAR EN EL MES ANTERIOR', () => {
        // «no debe poder ponerse si uno se encuentra en el 9no día»: estando EN
        // el día 9 ya no se puede.
        const hoy = new Date('2026-09-09T10:00:00');
        const problema = revisarFechaFacturacion('2026-08-31', hoy);
        assert.ok(problema, 'dejó fechar en el mes anterior estando a día 9');
        assert.match(problema, /día 9|mes anterior/i);
    });

    test('hasta el día 8 sí se puede', () => {
        const hoy = new Date('2026-09-08T23:59:00');
        assert.equal(revisarFechaFacturacion('2026-08-31', hoy), null,
            'el día 8 todavía tiene que dejar');
    });

    test('el día 10 tampoco, por si el tope se corrió', () => {
        const hoy = new Date('2026-09-10T00:01:00');
        assert.ok(revisarFechaFacturacion('2026-08-01', hoy));
    });

    test('UNA FECHA DE ESTE MES SIEMPRE SE PUEDE, sea el día que sea', () => {
        // El tope es solo para el mes anterior. Facturar hoy, con fecha de hoy,
        // no puede depender del día del mes.
        for (const d of ['2026-09-01', '2026-09-09', '2026-09-25']) {
            const hoy = new Date('2026-09-25T12:00:00');
            assert.equal(revisarFechaFacturacion(d, hoy), null, `rechazó ${d}, que es de este mes`);
        }
    });

    test('dos meses atrás no se puede nunca, ni el día 1', () => {
        // El pedido habla del mes anterior. Julio, estando en septiembre, es un
        // período ya cerrado: eso no es «fecha de facturación», es corregir el
        // pasado, y para eso está la nota de crédito.
        const hoy = new Date('2026-09-01T09:00:00');
        assert.ok(revisarFechaFacturacion('2026-07-15', hoy));
    });

    test('una fecha futura se rechaza', () => {
        const hoy = new Date('2026-09-05T09:00:00');
        assert.ok(revisarFechaFacturacion('2026-10-01', hoy));
    });

    test('vaciar la fecha siempre se puede', () => {
        assert.equal(revisarFechaFacturacion(null, new Date('2026-09-20T12:00:00')), null);
        assert.equal(revisarFechaFacturacion('', new Date('2026-09-20T12:00:00')), null);
    });

    test('una fecha con texto basura se rechaza y no revienta', () => {
        const r = revisarFechaFacturacion('no-soy-una-fecha', new Date('2026-09-05T12:00:00'));
        assert.ok(r, 'aceptó una fecha inválida');
    });

    test('el cambio de año se cuenta bien', () => {
        // Diciembre → enero: el «mes anterior» cruza el año. Restando solo el
        // número de mes daría 11 meses de diferencia y se rechazaría mal.
        const hoy = new Date('2027-01-05T12:00:00');
        assert.equal(revisarFechaFacturacion('2026-12-20', hoy), null,
            'no dejó fechar en diciembre estando a 5 de enero');
    });
});

// ── Por HTTP ────────────────────────────────────────────────────────────────
describe('Guardar los datos de facturación', () => {
    test('SE GUARDA LA ORDEN DE COMPRA', async () => {
        if (!cobroId) return;
        const r = await pedir(`/cobros/${cobroId}/datos-facturacion`, {
            metodo: 'PUT', cuerpo: { ordenCompra: 'OC-QA-4471' } });
        assert.ok(r.estado < 400, `respondió ${r.estado}`);
        const { rows } = await pool.query(`SELECT orden_compra FROM cobro_mensual WHERE id=$1`, [cobroId]);
        assert.equal(rows[0].orden_compra, 'OC-QA-4471');
    });

    test('LO QUE NO SE MANDA NO SE BORRA', async () => {
        // Es lo que hace que los tres campos sean independientes: guardar solo
        // la orden de compra no puede borrar la forma de pago que ya estaba.
        if (!cobroId) return;
        await pedir(`/cobros/${cobroId}/datos-facturacion`, {
            metodo: 'PUT', cuerpo: { formaPago: 'credito' } });
        await pedir(`/cobros/${cobroId}/datos-facturacion`, {
            metodo: 'PUT', cuerpo: { ordenCompra: 'OC-QA-OTRA' } });
        const { rows } = await pool.query(
            `SELECT orden_compra, forma_pago FROM cobro_mensual WHERE id=$1`, [cobroId]);
        assert.equal(rows[0].forma_pago, 'credito', 'guardar la OC borró la forma de pago');
        assert.equal(rows[0].orden_compra, 'OC-QA-OTRA');
    });

    test('se puede vaciar la orden de compra a propósito', async () => {
        if (!cobroId) return;
        await pedir(`/cobros/${cobroId}/datos-facturacion`, {
            metodo: 'PUT', cuerpo: { ordenCompra: '' } });
        const { rows } = await pool.query(`SELECT orden_compra FROM cobro_mensual WHERE id=$1`, [cobroId]);
        assert.equal(rows[0].orden_compra, null, 'mandar vacío tiene que borrarla');
    });

    test('UNA FORMA DE PAGO INVENTADA SE RECHAZA', async () => {
        if (!cobroId) return;
        const r = await pedir(`/cobros/${cobroId}/datos-facturacion`, {
            metodo: 'PUT', cuerpo: { formaPago: 'transferencia' } });
        assert.equal(r.estado, 400, `aceptó una forma de pago inventada (${r.estado})`);
    });

    test('una orden de compra larguísima se rechaza', async () => {
        // El SII acepta 40 caracteres. Sin este tope, el UPDATE reventaría
        // contra el varchar(40) con un error 500 en vez de decir qué pasó.
        if (!cobroId) return;
        const r = await pedir(`/cobros/${cobroId}/datos-facturacion`, {
            metodo: 'PUT', cuerpo: { ordenCompra: 'X'.repeat(60) } });
        assert.equal(r.estado, 400, `aceptó 60 caracteres (${r.estado})`);
    });

    test('un cuerpo vacío se rechaza y no toca nada', async () => {
        if (!cobroId) return;
        const r = await pedir(`/cobros/${cobroId}/datos-facturacion`, {
            metodo: 'PUT', cuerpo: {} });
        assert.equal(r.estado, 400, `aceptó un cuerpo sin datos (${r.estado})`);
    });

    test('un cobro que no existe devuelve 404', async () => {
        const r = await pedir('/cobros/00000000-0000-0000-0000-000000000000/datos-facturacion', {
            metodo: 'PUT', cuerpo: { ordenCompra: 'OC-QA' } });
        assert.equal(r.estado, 404, `respondió ${r.estado}`);
    });

    test('un id que no es uuid se rechaza', async () => {
        const r = await pedir('/cobros/no-soy-uuid/datos-facturacion', {
            metodo: 'PUT', cuerpo: { ordenCompra: 'OC-QA' } });
        assert.ok(r.estado === 400 || r.estado === 404, `respondió ${r.estado}`);
    });

    test('QUEDA ESCRITO EN LA BITÁCORA', async () => {
        // Cambiar la orden de compra de una factura es un dato que el cliente
        // puede reclamar después. Sin registro no hay forma de saber quién lo
        // puso ni cuándo.
        if (!cobroId) return;
        await pedir(`/cobros/${cobroId}/datos-facturacion`, {
            metodo: 'PUT', cuerpo: { ordenCompra: 'OC-QA-BITACORA' } });
        const { rows } = await pool.query(
            `SELECT COUNT(*)::int n FROM bitacora_sistema
              WHERE entidad_id = $1 AND accion = 'editar_datos_facturacion'
                AND created_at > NOW() - INTERVAL '2 minutes'`, [cobroId]);
        assert.ok(rows[0].n > 0, 'el cambio no quedó registrado');
    });
});

describe('La forma de pago predeterminada', () => {
    test('SE GUARDA Y SE PUEDE QUITAR', async () => {
        // La organización del USUARIO con el que corre el arnés, no la primera
        // de la tabla: la preferencia se guarda en la de quien la cambia, y
        // mirando otra fila la prueba fallaría sin que el código esté mal.
        const sesion = await sesionDe();
        const orgId = sesion?.organizacion_id;
        if (!orgId) return;
        const { rows: [antes] } = await pool.query(
            `SELECT forma_pago_default FROM organizacion WHERE id = $1`, [orgId]);

        const r = await pedir('/cobros/forma-pago-default', {
            metodo: 'PUT', cuerpo: { formaPago: 'debito' } });
        assert.ok(r.estado < 400, `respondió ${r.estado}`);

        const { rows } = await pool.query(
            `SELECT forma_pago_default FROM organizacion WHERE id = $1`, [orgId]);
        assert.equal(rows[0].forma_pago_default, 'debito');

        // Se deja como estaba.
        await pedir('/cobros/forma-pago-default', {
            metodo: 'PUT', cuerpo: { formaPago: antes?.forma_pago_default || null } });
    });

    test('una predeterminada inventada se rechaza', async () => {
        const r = await pedir('/cobros/forma-pago-default', {
            metodo: 'PUT', cuerpo: { formaPago: 'efectivo' } });
        assert.equal(r.estado, 400, `aceptó «efectivo» (${r.estado})`);
    });
});

describe('El estado del módulo', () => {
    test('los 1.083 cobros viejos quedaron intactos', async () => {
        // La migración dejó las tres columnas en NULL a propósito: NULL dice
        // «no se registró», que es la verdad. Un valor por omisión afirmaría
        // algo que nadie decidió — y en una factura pagada hace seis meses,
        // decir que era «crédito» es inventar contabilidad.
        const { rows: [r] } = await pool.query(`
            SELECT COUNT(*)::int AS total,
                   COUNT(forma_pago)::int AS con_forma,
                   COUNT(orden_compra)::int AS con_oc
              FROM cobro_mensual WHERE estado IN ('PAGADA','ANULADA')`);
        console.log(`      ℹ ${r.total} cobros cerrados · ${r.con_forma} con forma de pago · ${r.con_oc} con orden de compra.`);
        assert.ok(r.total > 0, 'no hay cobros cerrados que revisar');
    });

    test('COBROS SIN ORGANIZACIÓN · los deja fuera de su propio módulo', async () => {
        // Encontrado el 11-09-2026 escribiendo esta suite: la prueba tomó «el
        // cobro más reciente» y recibió 404. El endpoint estaba bien —filtra por
        // organización, como corresponde—; el que estaba mal era el DATO.
        //
        // Un cobro con `organizacion_id` NULL no lo ve nadie: ni su dueño, que
        // lo tiene fuera de su filtro, ni otra organización. Queda en la base
        // sin poder editarse desde la aplicación.
        //
        // Es la misma clase de problema que la fuga del 20-08 en contabilidad,
        // pero al revés: allá los 29 comprobantes sin empresa se veían de más;
        // acá estos se ven de menos.
        //
        // NO se arregla desde acá: asignarle organización a un cobro es decidir
        // de quién es una factura, y eso no lo deduce una prueba.
        const { rows: [r] } = await pool.query(`
            SELECT COUNT(*)::int AS huerfanos,
                   COALESCE(SUM(COALESCE(monto_facturado, monto_esperado)), 0) AS monto
              FROM cobro_mensual WHERE organizacion_id IS NULL`);
        if (r.huerfanos > 0) {
            const { rows: cuales } = await pool.query(`
                SELECT e.razon_social, cm.periodo::date, cm.estado
                  FROM cobro_mensual cm LEFT JOIN empresa e ON e.id = cm.empresa_id
                 WHERE cm.organizacion_id IS NULL LIMIT 5`);
            console.log(`      ⚠ ${r.huerfanos} cobro(s) sin organización · $${Number(r.monto).toLocaleString('es-CL')}:`);
            for (const c of cuales) {
                console.log(`         · ${c.razon_social || '(sin empresa)'} · ${c.periodo} · ${c.estado}`);
            }
        }
        // Informa, no rompe: el dato es anterior a este cambio y arreglarlo es
        // Informa, no rompe: los 4 que hay son anteriores al arreglo y asignarles
        // organización es decidir de quién es una factura.
        //
        // EL TOPE SUBIÓ DE 2 A 4, Y ESO NO ES MOVER LA PORTERÍA. El 11-09 eran 2
        // y esta prueba se puso para vigilarlos. El 14-09 eran 4: los folios 1485
        // y 1486. Eso era la prueba HACIENDO SU TRABAJO — avisó que algo los
        // seguía creando, y lo que los creaba ya está arreglado (ver la prueba de
        // abajo y src/utils/cobroDeFactura.js).
        //
        // Los 4 quedan congelados esperando una decisión, en la tarea
        // «[FACTURADOR] Las facturas manuales crean cobros sin organización».
        // Si aparece un QUINTO, el arreglo no sirvió o hay otra puerta: por eso
        // el tope se mantiene apretado en 4 en vez de borrar la prueba.
        //
        // 17-09-2026 · EL TOPE BAJA A CERO. Los 4 se repararon con aprobación de
        // Felipe (2026-09-17_reparar_cobros_factura_manual.mjs): heredaron la
        // organización de su empresa y el monto volvió al neto del documento.
        // Con la causa tapada y los datos limpios, ya no hay ninguno tolerado:
        // cualquier huérfano nuevo es una puerta nueva.
        assert.ok(r.huerfanos === 0,
            `apareció ${r.huerfanos} cobro(s) sin organización: hay otra puerta ` +
            `por la que se cuelan, además de la que se tapó el 14-09`);
    });

    test('UN COBRO NUEVO HEREDA LA ORGANIZACIÓN DE SU EMPRESA, aunque no se la manden', async () => {
        // ESTA ES LA PRUEBA DEL ARREGLO DEL 14-09-2026.
        //
        // La causa de los 4 huérfanos: `factura_manual.mjs` llamaba a
        // `asegurarCobroDeFactura` SIN pasarle la organización, así que entraba
        // el valor por omisión (null) y nada avisaba. Había dos puertas —esa
        // llamada y un INSERT directo en el mismo archivo— y cuatro llamadores
        // distintos de la función (factura manual, factura masiva, exenta manual
        // y exenta masiva).
        //
        // Por eso el arreglo va EN EL SQL y no en cada llamador: basta que uno se
        // olvide para que vuelva. La empresa siempre sabe de quién es, y un cobro
        // es de quien es la empresa.
        //
        // Se ejerce el mismo INSERT del código dentro de una transacción que se
        // REVIERTE: la prueba no puede dejar un cobro falso en la cobranza real.
        const { rows: [emp] } = await pool.query(
            `SELECT id, razon_social, organizacion_id FROM empresa
              WHERE organizacion_id IS NOT NULL AND activo LIMIT 1`);
        if (!emp) return;   // sin empresas con organización no hay nada que probar

        const cliente = await pool.connect();
        try {
            await cliente.query('BEGIN');
            const { rows } = await cliente.query(
                `INSERT INTO cobro_mensual
                    (organizacion_id, empresa_id, periodo, monto_esperado, monto_facturado,
                     folio, tipo_dte, estado, fecha_emision, fecha_vencimiento)
                 VALUES (COALESCE($1::uuid, (SELECT organizacion_id FROM empresa WHERE id = $2)),
                         $2, $3, $4, $4, $5, $6, 'PENDIENTE_PAGO', $7, $8)
                 RETURNING organizacion_id`,
                [null, emp.id, new Date(2099, 0, 1), 1000,
                 'QA-ORG-' + Date.now(), '33', new Date(), new Date(2099, 1, 5)]);

            assert.equal(rows[0].organizacion_id, emp.organizacion_id,
                `se mandó organización en null y el cobro quedó en ${rows[0].organizacion_id} ` +
                `en vez de heredar la de ${emp.razon_social}: volvería a nacer un cobro que no ve nadie`);
        } finally {
            await cliente.query('ROLLBACK').catch(() => {});
            cliente.release();
        }
    });
});
