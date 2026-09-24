// ============================================================================
// LA FACTURA TIENE QUE DECIR QUÉ MES DE SERVICIO ESTÁ COBRANDO
// ----------------------------------------------------------------------------
// EL PEDIDO (Felipe, 23-09-2026), con el caso real:
// «ayer me llega un cliente para facturar, 21 de septiembre, pero los servicios
//  son de agosto»
//
// Y antes: «debemos agregar una información donde indique el periodo de
// prestación del servicio, debe indicar qué mes corresponde porque falta esa
// información».
//
// LO QUE FALTABA, MEDIDO EN LA BASE (23-09-2026)
//
// cobro_mensual tenía cuatro fechas y ninguna decía el mes del SERVICIO:
//
//     periodo             el mes del ciclo de cobro
//     fecha_emision       cuándo se emitió el DTE
//     fecha_facturacion   con qué fecha se factura
//     fecha_vencimiento   cuándo vence el pago
//
// «periodo» se le parece pero no es: es el mes del ciclo de cobro, que es
// cuándo toca cobrar, no qué se está cobrando. En el caso de Felipe el ciclo es
// septiembre y el servicio es agosto.
//
// POR QUÉ SON DOS CAMPOS Y NO UNO
//
// Un servicio puede cubrir más de un mes (una regularización de enero a marzo,
// un F29 atrasado). Con un solo mes no se puede escribir «enero a marzo 2026».
// Con desde/hasta iguales se escribe un mes solo, que es el caso normal.
//
// LO QUE ESTO NO ES
//
// Felipe también dijo «las facturas de agosto no las podemos emitir en
// septiembre, se le ve feo». Eso es otra cosa y tiene filo tributario: la
// factura se declara en el F29 del mes en que se EMITE, no del mes del
// servicio. Cambiar cuándo se emite es una decisión de Victor, no un campo.
// Acá solo se agrega la información que falta.
//
// ESTA PRUEBA SE ESCRIBIÓ ANTES DEL ARREGLO Y FALLABA.
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pool, cerrar } from '../arnes.mjs';

const CONTROLADOR = 'src/controllers/cobros.controllers.js';
let ctrl = '';
let columnas = new Set();

before(async () => {
    ctrl = readFileSync(CONTROLADOR, 'utf8');
    const { rows } = await pool.query(
        `SELECT column_name FROM information_schema.columns WHERE table_name = 'cobro_mensual'`);
    columnas = new Set(rows.map(r => r.column_name));
});

after(async () => { await cerrar(); });

describe('El dato existe en la base', () => {
    test('COBRO_MENSUAL GUARDA EL PERIODO DEL SERVICIO', async () => {
        // La comprobación que justifica el arreglo. Antes: ninguna de las
        // cuatro fechas decía el mes del servicio prestado.
        assert.ok(columnas.has('servicio_desde'),
            'falta cobro_mensual.servicio_desde: no hay dónde guardar desde qué mes es el servicio');
        assert.ok(columnas.has('servicio_hasta'),
            'falta cobro_mensual.servicio_hasta: no se puede facturar un servicio de varios meses');
    });

    test('son fechas, no texto', async () => {
        // Guardarlo como texto libre haría imposible ordenar, filtrar o sumar
        // por periodo de servicio, que es justo para lo que se pide.
        const { rows } = await pool.query(
            `SELECT column_name, data_type FROM information_schema.columns
              WHERE table_name = 'cobro_mensual'
                AND column_name IN ('servicio_desde', 'servicio_hasta')`);
        assert.equal(rows.length, 2, 'faltan columnas del periodo de servicio');
        for (const r of rows) {
            assert.equal(r.data_type, 'date',
                `${r.column_name} es ${r.data_type}: tiene que ser date para poder filtrar por periodo`);
        }
    });

    test('hasta no puede ser anterior a desde', async () => {
        // Sin la restricción, un dedazo deja «marzo a enero» guardado y la
        // glosa de la factura sale al revés.
        const { rows } = await pool.query(`
            SELECT pg_get_constraintdef(con.oid) AS def
              FROM pg_constraint con JOIN pg_class rel ON rel.oid = con.conrelid
             WHERE rel.relname = 'cobro_mensual' AND con.contype = 'c'`);
        const hay = rows.some(r => /servicio_hasta[\s\S]*servicio_desde|servicio_desde[\s\S]*servicio_hasta/.test(r.def));
        assert.ok(hay,
            'nada impide guardar un periodo de servicio que termina antes de empezar');
    });
});

describe('El dato viaja por la API', () => {
    test('el listado de cobros devuelve el periodo de servicio', async () => {
        // Si no sale en el listado, la pantalla no lo puede mostrar aunque esté
        // guardado.
        assert.ok(/servicio_desde/.test(ctrl),
            'el controlador de cobros no lee servicio_desde');
        assert.ok(/servicioDesde/.test(ctrl),
            'el listado no expone servicioDesde al front');
    });

    test('se puede editar junto con los otros datos de facturación', async () => {
        // Va en editarDatosFacturacion, con los otros tres campos que se
        // consultan de a uno sobre una factura concreta.
        const i = ctrl.indexOf('export const editarDatosFacturacion');
        assert.ok(i > 0, 'no se encontró editarDatosFacturacion');
        const fn = ctrl.slice(i, ctrl.indexOf('export const', i + 10));
        assert.ok(/servicioDesde/.test(fn),
            'editarDatosFacturacion no acepta el periodo de servicio');
        assert.ok(/servicio_desde\s*=\s*CASE WHEN/.test(fn),
            'el periodo de servicio no usa el patrón CASE WHEN: guardarlo pisaría los otros campos');
    });

    test('los tipos van casteados en el SQL', async () => {
        // Sin ::date, Postgres no deduce el tipo de un parámetro que solo
        // aparece dentro de un CASE y rechaza la consulta entera. Es el mismo
        // problema que tumbó la creación de tareas el 01-09-2026.
        const i = ctrl.indexOf('export const editarDatosFacturacion');
        const fn = ctrl.slice(i, ctrl.indexOf('export const', i + 10));
        // Los \s+ entre las palabras no son quisquillosidad: el SQL alinea las
        // columnas con varios espacios para que se lea en bloque, y una regex
        // que exija un espacio único falla por el formato y no por el fondo.
        // La primera versión de esta prueba contaba 1 de 2 por eso.
        const castes = (fn.match(
            /servicio_(desde|hasta)\s*=\s*CASE\s+WHEN\s+\$\d+::boolean\s+THEN\s+\$\d+::date/g
        ) || []).length;
        assert.equal(castes, 2,
            'las columnas del periodo de servicio no están casteadas a ::date en el CASE');
    });

    test('el periodo de servicio queda registrado en la bitácora', async () => {
        // Cambiar qué mes dice la factura es un cambio que alguien va a querer
        // rastrear después.
        const i = ctrl.indexOf('export const editarDatosFacturacion');
        const fn = ctrl.slice(i, ctrl.indexOf('export const', i + 10));
        assert.ok(/periodo de servicio/i.test(fn),
            'el cambio del periodo de servicio no se anota en la bitácora');
    });
});

describe('La pantalla deja verlo y corregirlo', () => {
    const PANTALLA = 'src/components/facturacion/tabs/CobrosMensuales.jsx';
    let vista = '';
    before(() => { vista = readFileSync(PANTALLA, 'utf8'); });

    test('EL PANEL DE FACTURACIÓN PIDE EL PERIODO DE SERVICIO', async () => {
        // Sin esto el dato existe en la base y no hay forma de escribirlo.
        assert.ok(/servDesde/.test(vista),
            'el panel de datos de facturación no pide el periodo de servicio');
        assert.ok(/type="month"/.test(vista),
            'el periodo se pide como fecha y no como mes: lo que se cobra es un MES de servicio');
    });

    test('se manda solo si cambió respecto de lo GUARDADO', async () => {
        // El campo arranca premarcado con el periodo del cobro. Si se comparara
        // contra el valor inicial del input en vez de contra lo guardado, abrir
        // y cerrar el panel escribiría un dato que nadie eligió.
        const i = vista.indexOf('const desdeOriginal');
        assert.ok(i > 0, 'no se compara el periodo contra lo guardado');
        const bloque = vista.slice(i, i + 400);
        assert.ok(/cobro\.servicioDesde/.test(bloque),
            'el periodo se compara contra el estado del campo y no contra lo guardado');
    });

    test('la fila lo muestra solo cuando NO coincide con el ciclo', async () => {
        // Cuando coinciden, el dato ya está en el encabezado o en la columna de
        // periodo. Repetirlo en cien filas es ruido. Cuando no coinciden es
        // justo lo que hay que ver: la factura de septiembre que cobra agosto.
        const i = vista.indexOf('servicio {mesCorto');
        assert.ok(i > 0, 'la fila no muestra el mes de servicio');
        const bloque = vista.slice(Math.max(0, i - 400), i);
        assert.ok(/!==\s*String\(c\.periodo/.test(bloque),
            'la glosa del servicio se muestra siempre, también cuando coincide con el ciclo');
    });

    test('el mes no se corre por zona horaria', async () => {
        // '2026-03-01' leído como fecha cae en febrero en GMT-3. La pantalla
        // ya toma ese cuidado en mesRelativo; el helper nuevo tiene que hacer
        // lo mismo o la factura diría el mes equivocado.
        const i = vista.indexOf('const mesCorto');
        assert.ok(i > 0, 'no existe el helper mesCorto');
        const fn = vista.slice(i, i + 400);
        assert.ok(/-02`/.test(fn),
            'mesCorto lee la fecha con el día 1: en GMT-3 se corre al mes anterior');
    });

    test('el guardado refresca la fila sin recargar', async () => {
        const i = vista.indexOf('const guardarDatosFacturacion');
        assert.ok(i > 0, 'no se encontró guardarDatosFacturacion');
        const fn = vista.slice(i, i + 900);
        assert.ok(/servicioDesde: d\.cobro\?\.servicio_desde/.test(fn),
            'tras guardar, la fila seguiría mostrando el periodo viejo hasta recargar');
    });
});

describe('Lo que ya funcionaba y no hay que romper', () => {
    test('los otros tres datos de facturación siguen ahí', async () => {
        const i = ctrl.indexOf('export const editarDatosFacturacion');
        const fn = ctrl.slice(i, ctrl.indexOf('export const', i + 10));
        for (const campo of ['orden_compra', 'forma_pago', 'fecha_facturacion']) {
            assert.ok(fn.includes(campo), `desapareció ${campo} de editarDatosFacturacion`);
        }
    });

    test('la regla del día 9 sigue vigente', async () => {
        // Del 9 en adelante no se puede facturar con fecha del mes anterior.
        // El periodo de SERVICIO no tiene esa restricción —justamente se
        // factura en septiembre un servicio de agosto— así que hay que
        // comprobar que agregar uno no relajó el otro.
        assert.ok(/no se puede facturar con fecha del mes anterior/i.test(ctrl),
            'se perdió la validación de la fecha de facturación');
    });

    test('el periodo de servicio NO hereda la regla del día 9', async () => {
        // Es el caso de Felipe: 21 de septiembre facturando agosto. Si el
        // periodo de servicio pasara por revisarFechaFacturacion, el caso que
        // motivó todo esto quedaría prohibido.
        const i = ctrl.indexOf('export const editarDatosFacturacion');
        const fn = ctrl.slice(i, ctrl.indexOf('export const', i + 10));
        const lineas = fn.split('\n').filter(l => /revisarFechaFacturacion/.test(l));
        for (const l of lineas) {
            assert.ok(!/servicio/i.test(l),
                `el periodo de servicio pasa por revisarFechaFacturacion: prohibiría facturar agosto en septiembre — ${l.trim()}`);
        }
    });
});
