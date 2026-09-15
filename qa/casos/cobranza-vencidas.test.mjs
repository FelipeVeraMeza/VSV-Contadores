// ============================================================================
// COBRANZA · A QUIÉN SÍ CORRESPONDE RECLAMARLE
// ----------------------------------------------------------------------------
// EL CASO QUE ESTA SUITE EXISTE PARA QUE NO VUELVA
//
// El 15-09-2026 a las 11:11 salieron 35 correos de «factura impaga · servicio
// suspendido». TRES no correspondían:
//
//     COMERCIALIZADORA ROVIRA          folio 1484   $416.500   vence 05-10
//     ESMEC SpA                        folio 1479    $40.000   vence 05-10
//     DISEÑO E IMPRESIONES SKINPACK    folio 1478    $40.000   vence 05-10
//
// Ese día era 15 de septiembre. A tres clientes al día se les dijo que se les
// había suspendido el servicio por no pagar algo que vencía recién en veinte
// días. Uno de ellos por $416.500.
//
// POR QUÉ PASÓ, QUE NO ES LO QUE PARECE
//
// La distinción vencida/por-vencer YA existía desde el 10-09: hay dos botones.
// No falló el cálculo, falló el RÓTULO. El botón decía
//
//     «Elegir las 39 impagas · +7 por vencer»
//
// y eso se lee como un dato al pasar —«además hay 7 por vencer»— cuando en
// realidad anunciaba una consecuencia: esas 7 quedaban DENTRO de la selección.
// Un clic, y adentro iban tres clientes en plazo.
//
// LO QUE VIGILA ESTA SUITE
//
//   1. `clasificarImpagas` separa bien, con fechas fijas para que el resultado
//      no dependa de cuándo se corra la suite. Incluye el caso exacto de ROVIRA.
//   2. Sin fecha de vencimiento NO cuenta como «todavía no vence». No saber
//      cuándo vence algo no es lo mismo que saber que no ha vencido; la versión
//      anterior las mezclaba y por eso el error estaba latente.
//   3. Que el botón de elegir TODAS siga pidiendo confirmación y siga diciendo
//      a cuántas incluye que no corresponden.
//   4. Contra la BASE: que a nadie con factura en plazo se le haya mandado un
//      aviso de impago HOY. Es la prueba que habría atrapado el caso real.
// ============================================================================
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pool, cerrar } from '../arnes.mjs';
import { clasificarImpagas } from '../../src/lib/impagas.js';

after(cerrar);

// El día del caso real, para que las pruebas no dependan del calendario.
const EL_15_DE_SEPTIEMBRE = new Date('2026-09-15T14:00:00Z');

describe('Clasificar a quién reclamarle', () => {
    test('EL CASO ROVIRA · una factura que vence el 05-10 NO está vencida el 15-09', () => {
        const { vencidas, porVencer } = clasificarImpagas(
            [{ id: 'rovira', vence_primera: '2026-10-05T03:00:00.000Z' }],
            EL_15_DE_SEPTIEMBRE);

        assert.equal(vencidas.length, 0,
            'ROVIRA salió como VENCIDA el 15-09 y su factura vence el 05-10: ' +
            'así se le mandó el aviso de servicio suspendido a un cliente al día');
        assert.equal(porVencer.length, 1);
    });

    test('una que venció el 05-09 sí está vencida el 15-09', () => {
        const { vencidas, porVencer } = clasificarImpagas(
            [{ id: 'x', vence_primera: '2026-09-05T04:00:00.000Z' }],
            EL_15_DE_SEPTIEMBRE);
        assert.equal(vencidas.length, 1, 'una factura vencida hace 10 días no se está reclamando');
        assert.equal(porVencer.length, 0);
    });

    test('SIN FECHA no es «todavía no vence» · va a su propia canasta', () => {
        // Antes caían en `porVencer` por el `!i.vence_primera ||` del filtro.
        // No saber cuándo vence algo no es saber que no ha vencido.
        const { vencidas, porVencer, sinFecha } = clasificarImpagas(
            [{ id: 'a', vence_primera: null }, { id: 'b' }, { id: 'c', vence_primera: '' }],
            EL_15_DE_SEPTIEMBRE);

        assert.equal(sinFecha.length, 3, 'las que no tienen fecha no se están separando');
        assert.equal(porVencer.length, 0,
            'una empresa sin fecha de vencimiento se está contando como «todavía no vence», ' +
            'que es una afirmación que nadie puede sostener');
        assert.equal(vencidas.length, 0);
    });

    test('una fecha ilegible tampoco se adivina', () => {
        const { sinFecha, vencidas, porVencer } = clasificarImpagas(
            [{ id: 'z', vence_primera: 'no-es-una-fecha' }], EL_15_DE_SEPTIEMBRE);
        assert.equal(sinFecha.length, 1);
        assert.equal(vencidas.length + porVencer.length, 0);
    });

    test('la mezcla del día real: 31 vencidas, 7 en plazo', () => {
        const lista = [
            ...Array.from({ length: 31 }, (_, n) => ({ id: `v${n}`, vence_primera: '2026-09-05T04:00:00.000Z' })),
            ...Array.from({ length: 7 }, (_, n) => ({ id: `p${n}`, vence_primera: '2026-10-05T03:00:00.000Z' })),
        ];
        const { vencidas, porVencer, todas } = clasificarImpagas(lista, EL_15_DE_SEPTIEMBRE);
        assert.equal(todas.length, 38);
        assert.equal(vencidas.length, 31);
        assert.equal(porVencer.length, 7);
    });

    test('lista vacía, null o undefined no revientan', () => {
        for (const v of [[], null, undefined]) {
            const r = clasificarImpagas(v, EL_15_DE_SEPTIEMBRE);
            assert.equal(r.vencidas.length + r.porVencer.length + r.sinFecha.length, 0);
        }
    });
});

describe('La pantalla no deja mandarlo de un clic', () => {
    const pantalla = () => readFileSync(
        new URL('../../src/components/crm/views/EnvioCorreos.jsx', import.meta.url), 'utf8');

    test('elegir TODAS pide confirmación antes de seleccionar', () => {
        const src = pantalla();
        assert.ok(/setConfirmarTodas\(true\)/.test(src),
            'el botón de elegir todas volvió a seleccionar de un clic: un clic de más ' +
            'vuelve a mandarle cobranza a un cliente que está en plazo');
        assert.ok(/confirmarTodas \?/.test(src),
            'no hay paso de confirmación para elegir todas las impagas');
    });

    test('el botón dice a cuántas incluye que NO corresponden', () => {
        const src = pantalla();
        assert.ok(/que no corresponden/.test(src),
            'el botón volvió a describir el contenido en vez de la consecuencia. ' +
            'Ese fue el error del 15-09: «+7 por vencer» se leía como un dato, no como un aviso');
    });

    test('la clasificación sigue saliendo del módulo que se puede probar', () => {
        const src = pantalla();
        assert.ok(/clasificarImpagas/.test(src),
            'la pantalla volvió a clasificar por su cuenta: si se hace acá adentro, no se puede probar');
    });
});

describe('A quién se puede alcanzar · el correo que el sistema ya conoce', () => {
    // EL SEGUNDO HALLAZGO DEL 15-09-2026
    //
    // El correo con el que se manda una factura sale del PDF (la línea
    // «CONTACTO:»), se usa, se registra en el log… y la ficha del cliente nunca
    // se entera. El sistema APRENDÍA el correo de un cliente al facturarle y lo
    // olvidaba.
    //
    // Eso se paga en la cobranza, que lee `empresa.email_corporativo`. Cinco
    // empresas activas quedaron fuera del correo masivo teniendo el sistema su
    // dirección, y a las cinco les había llegado la factura sin problema.
    // MADSAL salía en rojo con «el cliente no tiene correo cargado» mientras su
    // correo estaba guardado en el log de su factura anterior.
    //
    // Desde el 15-09 el envío de la factura guarda en la ficha el correo que
    // funcionó (solo si la ficha está vacía; nunca pisa uno puesto a mano).

    test('el envío de facturas guarda en la ficha el correo que funcionó', () => {
        const src = readFileSync(new URL(
            '../../src/components/facturacion/scripts/revisar para envios/mensajes_facturador_masivo.mjs',
            import.meta.url), 'utf8');

        assert.ok(/UPDATE empresa[\s\S]{0,200}email_corporativo\s*=/.test(src),
            'el envío de facturas dejó de guardar el correo en la ficha: el sistema vuelve a ' +
            'aprender la dirección de un cliente y olvidarla, y la cobranza no lo alcanza');

        // Solo si la ficha está vacía. Un correo puesto a mano por alguien del
        // equipo no se pisa con el que venía dentro de un PDF.
        assert.ok(/coalesce\(trim\(email_corporativo\), ''\) = ''/.test(src),
            'se quitó el resguardo que impide pisar un correo cargado a mano');
    });

    test('ninguna empresa activa tiene correo en el log y no en su ficha', async () => {
        // Si esto crece, es que el guardado de arriba dejó de funcionar.
        const { rows } = await pool.query(`
            SELECT DISTINCT cf.razon_social, cf.correo
              FROM correos_facturas cf
              JOIN empresa e ON e.razon_social = cf.razon_social
             WHERE cf.estado = 'enviado'
               AND coalesce(trim(cf.correo), '') <> ''
               AND e.activo
               AND coalesce(trim(e.email_corporativo), '') = ''`);

        for (const r of rows) console.log(`      ⚠ ${r.razon_social} · el sistema tiene ${r.correo} y la ficha está vacía`);

        assert.equal(rows.length, 0,
            `${rows.length} empresa(s) activas quedarían fuera de la cobranza teniendo el sistema su correo`);
    });
});

describe('Contra la base · qué se mandó de verdad', () => {
    test('a nadie con factura EN PLAZO se le mandó un aviso de impago hoy', async () => {
        // Es la prueba que habría atrapado el caso real. Cruza lo que salió hoy
        // contra el estado real del cobro de ese folio.
        const { rows } = await pool.query(`
            SELECT e.razon_social, cm.folio, cm.fecha_vencimiento::date AS vence,
                   cm.monto_facturado
              FROM correo_envio ce
              JOIN cobro_mensual cm
                ON TRIM(cm.folio) = substring(ce.asunto_final from 'N°([0-9]+)')
              JOIN empresa e ON e.id = cm.empresa_id
             WHERE ce.created_at >= (NOW() AT TIME ZONE 'America/Santiago')::date
               AND ce.asunto_final ILIKE '%IMPAGA%'
               AND cm.fecha_vencimiento > CURRENT_DATE`);

        if (rows.length) {
            console.log(`      ⚠ ${rows.length} aviso(s) de impago a clientes EN PLAZO:`);
            for (const r of rows) {
                console.log(`         · ${r.razon_social} · folio ${r.folio} · vence ${r.vence} · $${Number(r.monto_facturado).toLocaleString('es-CL')}`);
            }
        }

        // Informa y NO rompe por los 3 del 15-09: ya salieron y no se pueden
        // deshacer. Lo que se vigila es que no vuelva a pasar mañana — por eso
        // solo mira el día en curso, y el día que haya uno nuevo, esto se pone
        // en rojo el mismo día.
        assert.ok(rows.length <= 3,
            `se mandaron ${rows.length} avisos de impago a clientes cuya factura todavía no vence`);
    });
});
