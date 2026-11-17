// ============================================================================
// LA CUENTA DE GASTO DE UNA COMPRA, CON SEMÁFORO · 17-11-2026
// ----------------------------------------------------------------------------
//   node --test qa/casos/cuenta-sugerida.test.mjs
//
// Hasta el 17-11 toda compra se proponía contra 4201-08 GASTOS GENERALES y
// nada decía si estaba bien. src/lib/cuentaSugerida.js propone por proveedor:
// la cuenta de siempre (verde), una sugerida por el nombre (ámbar) o ninguna
// (rojo, no entra al lote sin elegirla). Funciones puras: sin base ni servidor.
// ============================================================================
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
    cuentasAprendidas, proponerCuentaGasto, reglaPorNombre, buscarCuentas, rutLimpio, normalizarTexto,
} from '../../src/lib/cuentaSugerida.js';

const PLAN = [
    { codigo: '4101-03', descripcion: 'COMBUSTIBLES Y LUBRICANTES' },
    { codigo: '4201-08', descripcion: 'GASTOS GENERALES' },
    { codigo: '4201-18', descripcion: 'SEGUROS' },
    { codigo: '4201-10', descripcion: 'GASTOS BANCARIOS' },
    { codigo: '4201-25', descripcion: 'LUZ GAS AGUA ASEO' },
    { codigo: '4201-30', descripcion: 'ARRIENDOS Y GASTOS COMUNES' },
    { codigo: '4201-31', descripcion: 'TELEFONOS TELEX CORREO' },
];
const CODIGOS = new Set(PLAN.map(c => c.codigo));

// Un asiento de compra como lo devuelve /accounting/comprobantes (camelizado).
const comp = (rut, cuenta, extra = {}) => ({
    clase: 'compra', rutContraparte: rut,
    lineas: [
        { cuentaCodigo: cuenta, debe: 10_000, haber: 0 },
        { cuentaCodigo: '1108-02', debe: 1_900, haber: 0 },
        { cuentaCodigo: '2116-01', debe: 0, haber: 11_900 },
    ],
    ...extra,
});

describe('Normalización', () => {
    test('RUT con puntos y guion, o sin ellos, es el mismo', () => {
        assert.equal(rutLimpio('76.123.456-k'), '76123456K');
        assert.equal(rutLimpio('76123456-K'), '76123456K');
    });
    test('tildes y minúsculas no importan', () => {
        assert.equal(normalizarTexto('Compañía  de Petróleos'), 'COMPANIA DE PETROLEOS');
    });
});

describe('Lo aprendido de asientos anteriores', () => {
    test('toma la línea del gasto, no el IVA ni el proveedor', () => {
        const a = cuentasAprendidas([comp('76.111.111-1', '4201-30')]);
        assert.deepEqual(a.get('761111111'), { codigo: '4201-30', veces: 1, total: 1 });
    });
    test('si el proveedor tuvo dos cuentas, gana la más usada', () => {
        const a = cuentasAprendidas([
            comp('76111111-1', '4201-08'), comp('76111111-1', '4201-30'), comp('76.111.111-1', '4201-30'),
        ]);
        assert.equal(a.get('761111111').codigo, '4201-30');
        assert.equal(a.get('761111111').veces, 2);
    });
    test('las ventas no enseñan nada sobre gastos', () => {
        const a = cuentasAprendidas([comp('76111111-1', '5101-01', { clase: 'venta' })]);
        assert.equal(a.size, 0);
    });
});

describe('La propuesta y su semáforo', () => {
    test('verde: el proveedor ya tiene cuenta en esta empresa (gana a la regla por nombre)', () => {
        const aprendidas = cuentasAprendidas([comp('96.505.760-9', '4201-08')]);
        const p = proponerCuentaGasto({ rut: '96505760-9', razonSocial: 'COMPAÑÍA DE PETRÓLEOS DE CHILE COPEC S.A.', aprendidas, codigosPlan: CODIGOS });
        assert.equal(p.nivel, 'aprendida');
        assert.equal(p.codigo, '4201-08');
    });
    test('ámbar: sin historia, el nombre dice qué es', () => {
        const casos = [
            ['COMPAÑÍA DE PETRÓLEOS DE CHILE COPEC S.A.', '4101-03'],
            ['ENEL DISTRIBUCIÓN CHILE S.A.', '4201-25'],
            ['ENTEL PCS TELECOMUNICACIONES S.A.', '4201-31'],
            ['BCI SEGUROS GENERALES S.A.', '4201-18'],
            ['INMOBILIARIA LOS ALERCES LTDA', '4201-30'],
        ];
        for (const [nombre, cuenta] of casos) {
            const p = proponerCuentaGasto({ rut: '1-9', razonSocial: nombre, codigosPlan: CODIGOS });
            assert.equal(p.nivel, 'sugerida', nombre);
            assert.equal(p.codigo, cuenta, nombre);
        }
    });
    test('rojo: ni historia ni pista → la cuenta por omisión, marcada para elegir', () => {
        const p = proponerCuentaGasto({ rut: '1-9', razonSocial: 'COMERCIAL XYZ SPA', codigosPlan: CODIGOS });
        assert.deepEqual([p.nivel, p.codigo], ['sin', '4201-08']);
    });
    test('una regla cuya cuenta no está en el plan de la empresa no se aplica', () => {
        assert.equal(reglaPorNombre('COPEC S.A.', new Set(['4201-08'])), null);
    });
    test('una cuenta aprendida que ya no existe en el plan no se propone', () => {
        const aprendidas = cuentasAprendidas([comp('77777777-7', '4999-99')]);
        const p = proponerCuentaGasto({ rut: '77777777-7', razonSocial: 'COMERCIAL XYZ', aprendidas, codigosPlan: CODIGOS });
        assert.equal(p.nivel, 'sin');
    });
});

describe('Buscar una cuenta por palabras', () => {
    test('«internet» encuentra teléfonos aunque el plan no diga internet', () => {
        assert.equal(buscarCuentas(PLAN, 'internet')[0].codigo, '4201-31');
    });
    test('«luz» y «arriendo» van directo', () => {
        assert.equal(buscarCuentas(PLAN, 'luz')[0].codigo, '4201-25');
        assert.equal(buscarCuentas(PLAN, 'arriendo')[0].codigo, '4201-30');
    });
    test('por código también', () => {
        assert.equal(buscarCuentas(PLAN, '4101')[0].codigo, '4101-03');
    });
    test('sin texto devuelve la lista', () => {
        assert.equal(buscarCuentas(PLAN, '').length, PLAN.length);
    });
});
