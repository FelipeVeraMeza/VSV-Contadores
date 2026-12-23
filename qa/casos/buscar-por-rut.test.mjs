// ============================================================================
// BUSCAR POR NOMBRE SIN CONFUNDIRLO CON UN RUT · 22-12-2026
// ----------------------------------------------------------------------------
// En Facturación › Historial, «ROSA PÉREZ MINIMARKET E.I.R.L.» mostraba 226
// ventas de otros clientes: del nombre quedaba la «k» y calzaba con todo RUT
// terminado en K. Emitir factura y Factura exenta buscaban igual.
// P = a favor · C = en contra.
// ============================================================================
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { rutBuscado } from '../../src/lib/rut.js';

describe('rutBuscado', () => {
    test('C · un nombre nunca es un RUT, aunque tenga «k» o números', () => {
        for (const t of ['ROSA PÉREZ MINIMARKET E.I.R.L.', 'KALA MARÍA SPA', 'k', 'Inversiones 2020', '', '  ', null, undefined, '.-']) assert.equal(rutBuscado(t), '', String(t));
    });
    test('P · un RUT, entero o un pedazo, con o sin puntos', () => {
        assert.equal(rutBuscado('78.581.827-K'), '78581827k');
        assert.equal(rutBuscado(' 78581827k '), '78581827k');
        assert.equal(rutBuscado('785 818'), '785818');
        assert.equal(rutBuscado(78581827), '78581827');
    });
    test('P · los buscadores de Facturación la usan', () => {
        const leer = (r) => readFileSync(new URL(`../../src/components/facturacion/${r}`, import.meta.url), 'utf8');
        for (const [r, n] of [['tabs/DocumentosDTE.jsx', 2], ['modals/dte/FacturaElectronicaModal.jsx', 2], ['modals/dte/ExentaElectronicaModal.jsx', 1]]) {
            const s = leer(r);
            assert.equal([...s.matchAll(/termRut = rutBuscado\(/g)].length, n, r);
            assert.equal([...s.matchAll(/termRut = /g)].length, n, `${r}: queda un buscador con la regla vieja`);
        }
    });
});
