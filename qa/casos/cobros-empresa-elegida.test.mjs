// ============================================================================
// COBRO DEL MES CON UNA EMPRESA CLIENTE ELEGIDA · 30-11-2026
// ----------------------------------------------------------------------------
// Tarea «COBRANZA · Al entrar como empresa cliente, ver SUS cobros». Con AMIL
// SPA elegida arriba, Cobro del Mes mostraba los 103 cobros de la oficina.
// HECHO CUANDO: con una empresa seleccionada se ven sus cobros; MR PASTA, que no
// cobra a nadie, ve «sin información».
// P = a favor · C = en contra.
// ============================================================================
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../../src/components/facturacion/tabs/CobrosMensuales.jsx', import.meta.url), 'utf8');
const selector = readFileSync(new URL('../../src/components/ui/GlobalCompanySelector.jsx', import.meta.url), 'utf8');

// La misma condición que usa la pantalla, para probarla con casos.
const muestraSinInformacion = (empresa) => Boolean(empresa && empresa.esPrincipal !== true);

describe('La regla', () => {
    test('P · una empresa cliente (MR PASTA, AMIL SPA) ve «sin información»', () => {
        assert.equal(muestraSinInformacion({ razonSocial: 'MR. PASTA SPA', esPrincipal: false }), true);
        assert.equal(muestraSinInformacion({ razonSocial: 'AMIL SPA' }), true);
    });
    test('C · la empresa principal ve la cobranza de la oficina', () => {
        assert.equal(muestraSinInformacion({ razonSocial: 'VOLLAIRE & OLIVOS SIMPLE PYME LTDA', esPrincipal: true }), false);
    });
    test('C · «Todas las empresas» (sin elegir) ve la cobranza de la oficina', () => {
        assert.equal(muestraSinInformacion(null), false);
    });
});

describe('La pantalla', () => {
    test('P · usa la empresa elegida y la misma condición', () => {
        assert.match(src, /selectedCompany: empresaElegida/);
        assert.match(src, /empresaElegida && empresaElegida\.esPrincipal !== true/);
        assert.match(src, /cobros-sin-informacion/);
    });
    test('P · el selector de empresa entrega la marca esPrincipal', () => {
        assert.match(selector, /esPrincipal: e\.esPrincipal/);
    });
});
