// ============================================================================
// BUG · NO EXTRAE BOLETAS NI BOLETAS VOUCHER
// ----------------------------------------------------------------------------
// «MODULO DE CONTABILIDAD NO EXTRAE BOLETAS NI BOLETAS VOUCHER
//  REVISAR PRUEBA CON MR PASTA»
//
// LO QUE SE ENCONTRÓ (17-09-2026), medido contra la base:
// 1.296 documentos emitidos en el historial y NI UNA sola boleta (ni 39 ni 41).
// Solo 33 (factura), 61 (nota de crédito) y 34 (exenta).
//
// La causa no era el extractor: era el mapa de tipos del script de subida de
// EMITIDOS, que tenía 4 tipos mientras el de RECIBIDOS tenía 8. Y el documento
// que no estaba en el mapa NO se descartaba: `MAPEO_DTE[doc] || 33` lo guardaba
// COMO FACTURA AFECTA, con IVA calculado que no le corresponde. Silencioso.
//
// El mismo bug se había arreglado en el script de RECIBIDOS el 10-09-2026,
// incluyendo la normalización del texto del SII. Acá se aplica el mismo
// criterio a los EMITIDOS.
//
// POR QUÉ IMPORTA: de estos documentos salen el libro de ventas y el F29.
// ============================================================================
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { codigoDte, esExento, desglosarMontos, MAPEO_DTE } from '../../src/lib/tiposDte.js';

describe('BUG boletas · el mapa de tipos', () => {
    test('la boleta electrónica (39) está en el mapa', () => {
        assert.equal(codigoDte('Boleta Electronica'), 39);
    });

    test('la boleta exenta (41) está en el mapa', () => {
        assert.equal(codigoDte('Boleta Exenta Electronica'), 41);
    });

    test('los tipos que ya andaban siguen andando', () => {
        assert.equal(codigoDte('Factura Electronica'), 33);
        assert.equal(codigoDte('Factura Exenta Electronica'), 34);
        assert.equal(codigoDte('Nota de Credito Electronica'), 61);
        assert.equal(codigoDte('Guia de Despacho Electronica'), 52);
    });

    test('también los que faltaban además de las boletas', () => {
        assert.equal(codigoDte('Nota de Debito Electronica'), 56);
        assert.equal(codigoDte('Factura de Compra Electronica'), 46);
    });

    test('el mapa de emitidos cubre lo mismo que el de recibidos', () => {
        // El bug nació de que uno tenía 4 tipos y el otro 8.
        assert.ok(Object.keys(MAPEO_DTE).length >= 8);
    });
});

describe('BUG boletas · el SII no escribe siempre igual', () => {
    test('con tilde encuentra igual', () => {
        // El SII devuelve «Boleta Electrónica» con tilde. Comparando exacto,
        // no encontraba nada y el documento caía al tipo por defecto.
        assert.equal(codigoDte('Boleta Electrónica'), 39);
    });

    test('en mayúsculas encuentra igual', () => {
        assert.equal(codigoDte('BOLETA ELECTRONICA'), 39);
    });

    test('con espacios de más encuentra igual', () => {
        assert.equal(codigoDte('  Boleta   Electronica '), 39);
    });
});

describe('BUG boletas · lo desconocido NO se adivina', () => {
    test('un documento que no está en el mapa devuelve null, no 33', () => {
        // Este es el corazón del bug: antes devolvía 33 y el documento se
        // guardaba disfrazado de factura.
        assert.equal(codigoDte('Comprobante Marciano'), null);
    });

    test('vacío, null y undefined tampoco caen a 33', () => {
        assert.equal(codigoDte(''), null);
        assert.equal(codigoDte(null), null);
        assert.equal(codigoDte(undefined), null);
    });
});

describe('BUG boletas · el IVA de cada tipo', () => {
    test('la boleta AFECTA (39) lleva IVA, como la factura', () => {
        // Confundirla con una exenta infla el neto en un 19%.
        assert.equal(esExento(39), false);
        const m = desglosarMontos(11900, 39);
        assert.deepEqual(m, { neto: 10000, iva: 1900, total: 11900 });
    });

    test('la boleta EXENTA (41) no lleva IVA', () => {
        assert.equal(esExento(41), true);
        assert.deepEqual(desglosarMontos(10000, 41), { neto: 10000, iva: 0, total: 10000 });
    });

    test('la factura exenta (34) no lleva IVA', () => {
        assert.equal(esExento(34), true);
        assert.deepEqual(desglosarMontos(50000, 34), { neto: 50000, iva: 0, total: 50000 });
    });

    test('la factura afecta (33) lleva IVA', () => {
        assert.equal(esExento(33), false);
        assert.deepEqual(desglosarMontos(59500, 33), { neto: 50000, iva: 9500, total: 59500 });
    });

    test('neto + IVA da exactamente el total, sin perder un peso', () => {
        // El redondeo se hace UNA vez, en el neto, y el IVA es la diferencia.
        for (const total of [1, 999, 11900, 59500, 123457, 1000000]) {
            const { neto, iva } = desglosarMontos(total, 33);
            assert.equal(neto + iva, total, `no cuadra con total ${total}`);
        }
    });

    test('un total ausente o basura no rompe el cálculo', () => {
        assert.deepEqual(desglosarMontos(null, 33), { neto: 0, iva: 0, total: 0 });
        assert.deepEqual(desglosarMontos('no es un número', 33), { neto: 0, iva: 0, total: 0 });
    });
});
