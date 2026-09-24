// ============================================================================
// LA GLOSA DE LA FACTURA DICE EL MES DEL SERVICIO, NO EL DE HOY
// ----------------------------------------------------------------------------
// EL PEDIDO (Felipe, 23-09-2026)
// «debemos agregar una información donde indique el periodo de prestación del
//  servicio, debe indicar qué mes corresponde porque falta esa información»
//
// con el caso real: «ayer me llega un cliente para facturar, 21 de septiembre,
// pero los servicios son de agosto».
//
// LO QUE SE ENCONTRÓ
//
// construirFacturaRobot (cobros.controllers.js) arma la línea de detalle que el
// cliente lee en su factura:
//
//     descripcion: `Servicios contables ${mesNombre}`
//
// y `mesNombre` se calcula así, una sola vez, en facturarCobrosMasivo:
//
//     const mesNombre = new Date().toLocaleDateString('es-CL', {...})
//
// Es EL MES DE HOY. No el del cobro, ni el del servicio. Una factura emitida el
// 21 de septiembre por el servicio de agosto le dice al cliente «Servicios
// contables septiembre de 2026», que es justo lo contrario de lo que se quería.
//
// Y como es una sola variable para todo el lote, si la corrida cruza la
// medianoche de fin de mes, todas las facturas salen con el mes equivocado.
//
// LO QUE SE ARREGLA
// La glosa sale del periodo de SERVICIO del cobro (servicio_desde/hasta, que se
// agregaron el 24-09-2026). Si el cobro no lo tiene —los 1.085 anteriores—, se
// cae al periodo del cobro, y solo en última instancia al mes de hoy.
//
// ESTA PRUEBA SE ESCRIBIÓ ANTES DEL ARREGLO Y FALLABA.
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pool, cerrar } from '../arnes.mjs';

const CONTROLADOR = 'src/controllers/cobros.controllers.js';
let ctrl = '';

before(() => { ctrl = readFileSync(CONTROLADOR, 'utf8'); });
after(async () => { await cerrar(); });

// El cuerpo de construirFacturaRobot, que es donde se arma la glosa.
const constructor = () => {
    const i = ctrl.indexOf('const construirFacturaRobot');
    assert.ok(i > 0, 'no se encontró construirFacturaRobot');
    return ctrl.slice(i, ctrl.indexOf('\n};', i));
};

describe('La glosa sale del periodo del servicio', () => {
    test('LA FACTURA NO SE GLOSA CON EL MES DE HOY', async () => {
        // La comprobación que justifica el arreglo. Antes la descripción era
        // `Servicios contables ${mesNombre}` y mesNombre era new Date().
        const fn = constructor();
        assert.ok(!/descripcion: `Servicios contables \$\{mesNombre\}`/.test(fn),
            'la glosa sigue usando el mes de hoy: una factura de septiembre por el servicio de agosto diría «septiembre»');
    });

    test('construirFacturaRobot recibe el periodo del servicio', async () => {
        const fn = constructor();
        assert.ok(/servicioDesde/.test(fn),
            'construirFacturaRobot no recibe el periodo de servicio del cobro');
    });

    test('un servicio de varios meses se glosa como rango', async () => {
        // Una regularización de enero a marzo no se puede escribir con un solo
        // mes, y es el motivo de que servicio_desde y servicio_hasta sean dos
        // columnas y no una.
        const fn = constructor();
        assert.ok(/servicioHasta/.test(fn),
            'la glosa ignora servicioHasta: un servicio de varios meses saldría como uno solo');
    });

    test('cae al periodo del cobro cuando no hay periodo de servicio', async () => {
        // Los 1.085 cobros anteriores al 24-09-2026 lo tienen en NULL. Sin
        // respaldo, esas facturas saldrían sin glosa de mes.
        const fn = constructor();
        assert.ok(/periodo/.test(fn),
            'sin periodo de servicio la glosa no tiene de dónde sacar el mes');
    });
});

describe('El dato llega hasta el robot', () => {
    test('la consulta del lote trae el periodo de servicio', async () => {
        const i = ctrl.indexOf('const cobrosDelMesParaFacturar');
        assert.ok(i > 0, 'no se encontró cobrosDelMesParaFacturar');
        const fn = ctrl.slice(i, ctrl.indexOf('\n};', i));
        assert.ok(/servicio_desde/.test(fn),
            'la consulta del lote no trae servicio_desde: el robot no lo puede glosar');
        assert.ok(/servicioDesde:/.test(fn),
            'el periodo de servicio no se mapea al objeto que viaja al robot');
    });

    test('la previsualización lo muestra antes de emitir', async () => {
        // La emisión en el SII es irreversible: el mes que va a decir la factura
        // tiene que poder revisarse ANTES, no descubrirse después.
        const i = ctrl.indexOf('const cobrosDelMesParaFacturar');
        const fn = ctrl.slice(i, ctrl.indexOf('\n};', i));
        assert.ok(/servicioDesde/.test(fn),
            'la previsualización no expone el periodo de servicio');
    });
});

describe('La glosa que va a leer el cliente', () => {
    // Estas pruebas LLAMAN a la función en vez de leer su código. Es la
    // diferencia entre comprobar que la línea está escrita y comprobar que el
    // texto sale bien: lo primero pasa con un bug de zona horaria, lo segundo no.
    let construir = null;
    const base = { empresaId: 'x', rut: '77944164-4', razonSocial: 'MR PASTA SPA',
                   plan: 'GO', monto: 30000, correo: 'a@b.cl' };
    const HOY = 'mes de hoy';

    before(async () => {
        ({ construirFacturaRobot: construir } = await import('../../src/controllers/cobros.controllers.js'));
    });

    const glosa = (extra) => construir({ ...base, ...extra }, HOY).producto.descripcion;

    test('EL CASO DE FELIPE: factura de septiembre, servicio de agosto', async () => {
        // El caso exacto que motivó todo: «21 de septiembre, pero los servicios
        // son de agosto». La factura tiene que decir agosto.
        const d = glosa({ periodo: '2026-09-01', servicioDesde: '2026-08-01', servicioHasta: '2026-08-01' });
        assert.match(d, /agosto de 2026/i, `la factura dice «${d}»`);
        assert.ok(!/septiembre/i.test(d), `la factura menciona septiembre: «${d}»`);
    });

    test('UN SERVICIO DE VARIOS MESES SALE COMO RANGO', async () => {
        const d = glosa({ periodo: '2026-09-01', servicioDesde: '2026-01-01', servicioHasta: '2026-03-01' });
        assert.match(d, /enero de 2026 a marzo de 2026/i, `el rango salió como «${d}»`);
    });

    test('sin periodo de servicio cae al periodo del cobro', async () => {
        // Los 1.085 cobros anteriores al 24-09-2026 lo tienen en NULL.
        const d = glosa({ periodo: '2026-07-01' });
        assert.match(d, /julio de 2026/i, `sin servicio, la glosa dice «${d}»`);
    });

    test('sin ningún periodo cae al mes de hoy y nunca queda vacía', async () => {
        const d = glosa({});
        assert.ok(d.includes(HOY), `sin datos la glosa quedó en «${d}»`);
    });

    test('EL MES NO SE CORRE POR ZONA HORARIA', async () => {
        // '2026-03-01' leído como fecha local cae en febrero en GMT-3. Es el
        // error que una prueba de código no puede ver: la línea está escrita
        // igual, y el cliente recibe una factura que dice el mes anterior.
        for (const [iso, esperado] of [['2026-03-01', /marzo/i], ['2026-01-01', /enero/i]]) {
            const d = glosa({ servicioDesde: iso, servicioHasta: iso });
            assert.match(d, esperado, `${iso} se glosó como «${d}»`);
        }
    });

    test('un servicio de un mes no se escribe como rango', async () => {
        const d = glosa({ servicioDesde: '2026-08-01', servicioHasta: '2026-08-01' });
        assert.ok(!/ a /.test(d), `un mes solo salió como rango: «${d}»`);
    });
});

describe('El caso real, contra la base', () => {
    test('se puede reproducir: factura de un mes, servicio de otro', async () => {
        // Es el caso de Felipe. Se comprueba que el modelo lo admite, sin
        // escribir nada: la transacción se revierte.
        const c = await pool.connect();
        try {
            await c.query('BEGIN');
            const { rows: [cobro] } = await c.query(
                `SELECT id, periodo FROM cobro_mensual ORDER BY periodo DESC LIMIT 1`);
            assert.ok(cobro, 'no hay cobros para probar');
            await c.query(
                `UPDATE cobro_mensual SET servicio_desde='2026-08-01', servicio_hasta='2026-08-01'
                  WHERE id=$1`, [cobro.id]);
            const { rows: [v] } = await c.query(
                `SELECT periodo, servicio_desde FROM cobro_mensual WHERE id=$1`, [cobro.id]);
            const mesCobro = String(v.periodo).slice(0, 7);
            const mesServicio = v.servicio_desde.toISOString().slice(0, 7);
            assert.notEqual(mesCobro, mesServicio,
                'el caso de prueba quedó con el mismo mes en los dos lados');
            console.log(`      ℹ cobro de ${mesCobro} por servicio de ${mesServicio}: admitido.`);
        } finally {
            await c.query('ROLLBACK');
            c.release();
        }
    });
});

describe('El periodo sobrevive al camino normal de emisión', () => {
    const PANTALLA = 'src/components/facturacion/tabs/CobrosMensuales.jsx';
    let vista = '';
    before(() => { vista = readFileSync(PANTALLA, 'utf8'); });

    test('LA LISTA REVISADA LLEVA EL PERIODO HASTA EL ROBOT', async () => {
        // El agujero que casi se cuela: el backend usa lo que manda el navegador
        // cuando viene `facturas` en el body, y solo arma la lista desde la base
        // cuando NO viene. Emitir desde la previsualización —el camino normal—
        // perdía el periodo y la glosa volvía al mes de hoy.
        //
        // O sea: todas las pruebas de la glosa podían estar en verde y el
        // usuario recibir igual la factura con el mes equivocado.
        const i = vista.indexOf('const facturarMasivo');
        assert.ok(i > 0, 'no se encontró facturarMasivo');
        const fn = vista.slice(i, i + 1600);
        assert.ok(/servicioDesde/.test(fn),
            'la lista revisada no lleva servicioDesde: emitir desde la previsualización pierde el mes del servicio');
        assert.ok(/servicioHasta/.test(fn),
            'la lista revisada no lleva servicioHasta: un servicio de varios meses saldría como uno');
        assert.ok(/periodo/.test(fn),
            'la lista revisada no lleva el periodo del cobro: sin él no hay respaldo para los cobros viejos');
    });

    test('la previsualización muestra el mes antes de emitir', async () => {
        // La emisión en el SII es irreversible: corregir una glosa mal puesta
        // obliga a una nota de crédito.
        assert.ok(/servicio \{mesCorto\(it\.servicioDesde\)\}/.test(vista),
            'la tabla de previsualización no muestra el mes de servicio');
    });
});

describe('Lo que no hay que romper', () => {
    test('sigue sin emitirse una factura en $0 ni sin RUT', async () => {
        const fn = constructor();
        assert.ok(/if \(!rutFull\) return null/.test(fn), 'se perdió el filtro de RUT vacío');
        assert.ok(/if \(precio <= 0\) return null/.test(fn), 'se perdió el filtro de monto $0');
    });

    test('el nombre del producto sigue siendo el plan', async () => {
        // La glosa es la DESCRIPCIÓN, no el nombre del item. Cambiar el nombre
        // haría que la factura dejara de decir qué plan se cobró.
        const fn = constructor();
        assert.ok(/nombre: plan \|\| 'Servicios Contables'/.test(fn),
            'cambió el nombre del producto: la factura dejaría de decir el plan');
    });
});
