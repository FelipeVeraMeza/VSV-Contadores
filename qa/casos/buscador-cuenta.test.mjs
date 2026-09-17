// ============================================================================
// UX-02 · BUSCAR EL PLAN DE CUENTAS POR NOMBRE
// ----------------------------------------------------------------------------
// De la reunión con Victor del 10-09-2026:
//
//   «El selector muestra "5101-01 — VENTAS" y se busca escribiendo el código.
//    Nadie se acuerda de los códigos: uno sabe que quiere "ventas", no que
//    quiere 5101-01.»
//
// Lo que se prueba acá es el FILTRO, que es donde está la regla de negocio.
// El render del desplegable se verificó en el navegador con las 197 cuentas
// reales (flechas, Enter, Escape, clic afuera); repetirlo acá obligaría a
// montar jsdom para cubrir lo que ya se midió.
//
// LAS CUENTAS DE ESTA PRUEBA SON REALES: salen del plan de la firma. Si se
// inventaran, la prueba pasaría con datos que no se parecen a los del sistema
// —en el plan real hay cuatro cuentas con «VENTA» y eso es justamente lo que
// hace útil al buscador.
// ============================================================================
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { filtrarCuentas, normalizarTexto } from '../../src/lib/buscarCuenta.js';

// Del plan real (289 cuentas, 197 imputables).
const PLAN = [
    { codigo: '1101-01', descripcion: 'CUENTA CAJA' },
    { codigo: '1101-02', descripcion: 'BANCO' },
    { codigo: '1104-01', descripcion: 'DEUDORES CLIENTES' },
    { codigo: '4101-01', descripcion: 'COSTO DE VENTA' },
    { codigo: '4301-05', descripcion: 'OTROS GASTOS VENTAS' },
    { codigo: '5101-01', descripcion: 'VENTAS' },
    { codigo: '5101-02', descripcion: 'EXPORTACIONES' },
    { codigo: '5201-05', descripcion: 'VENTAS ACTIVO FIJO' },
];

describe('UX-02 · buscar cuenta por nombre', () => {
    test('sin texto devuelve el plan completo', () => {
        assert.equal(filtrarCuentas(PLAN, '').length, PLAN.length);
        assert.equal(filtrarCuentas(PLAN, '   ').length, PLAN.length);
    });

    test('lo que pidió Victor: escribir «vent» encuentra las de ventas', () => {
        const r = filtrarCuentas(PLAN, 'vent');
        assert.equal(r.length, 4);
        assert.ok(r.some(c => c.codigo === '5101-01'), 'VENTAS tiene que estar');
    });

    test('quien ya se sabe el código lo sigue pudiendo usar', () => {
        const r = filtrarCuentas(PLAN, '5101');
        assert.equal(r.length, 2);
        assert.ok(r.every(c => c.codigo.startsWith('5101')));
    });

    test('no distingue mayúsculas: el plan está en mayúsculas y nadie escribe así', () => {
        assert.deepEqual(
            filtrarCuentas(PLAN, 'VENTAS').map(c => c.codigo),
            filtrarCuentas(PLAN, 'ventas').map(c => c.codigo),
        );
    });

    test('la tilde no puede dejar sin resultados: el plan está cargado sin tildes', () => {
        // Quien escribe «exportación» tiene que llegar a EXPORTACIONES.
        const r = filtrarCuentas(PLAN, 'exportación');
        assert.equal(r.length, 1);
        assert.equal(r[0].codigo, '5101-02');
    });

    test('varias palabras filtran en cualquier orden', () => {
        // «fijo activo» tiene que encontrar VENTAS ACTIVO FIJO igual que
        // «activo fijo»: nadie recuerda el orden exacto del nombre.
        const r = filtrarCuentas(PLAN, 'fijo activo');
        assert.equal(r.length, 1);
        assert.equal(r[0].codigo, '5201-05');
    });

    test('un término que no existe devuelve vacío, no el plan entero', () => {
        // Si devolviera todo, el usuario creería que su búsqueda no se aplicó
        // y elegiría una cuenta equivocada de una lista de 197.
        assert.equal(filtrarCuentas(PLAN, 'zzzzz').length, 0);
    });

    test('busca en el nombre Y en el código a la vez', () => {
        assert.equal(filtrarCuentas(PLAN, 'ventas 5101')[0].codigo, '5101-01');
    });

    test('no explota con un plan vacío o ausente', () => {
        assert.deepEqual(filtrarCuentas([], 'vent'), []);
        assert.deepEqual(filtrarCuentas(null, 'vent'), []);
        assert.deepEqual(filtrarCuentas(undefined, ''), []);
    });

    test('tolera cuentas sin descripción sin tumbar la búsqueda', () => {
        const roto = [...PLAN, { codigo: '9999-99', descripcion: null }];
        assert.equal(filtrarCuentas(roto, 'vent').length, 4);
    });
});

describe('normalizarTexto', () => {
    test('saca tildes y baja a minúsculas', () => {
        assert.equal(normalizarTexto('EXPORTACIÓN'), 'exportacion');
    });

    test('la ñ también se aplana, y eso está bien', () => {
        // NFD descompone la ñ y el filtro le quita la virgulilla, así que
        // «diseño» queda «diseno». No es un defecto: hace que quien escribe
        // «diseno» encuentre igual la cuenta. El plan real no tiene ninguna
        // cuenta con ñ (verificado contra la base el 17-09-2026), así que hoy
        // no cambia ningún resultado; queda escrito para que nadie lo
        // "arregle" más adelante creyendo que es un error.
        assert.equal(normalizarTexto('DISEÑO'), normalizarTexto('diseno'));
    });

    test('no se cae con null ni undefined', () => {
        assert.equal(normalizarTexto(null), '');
        assert.equal(normalizarTexto(undefined), '');
    });
});
