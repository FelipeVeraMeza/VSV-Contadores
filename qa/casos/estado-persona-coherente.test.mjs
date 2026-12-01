// ============================================================================
// CRM · ESTADO Y ETAPA COMERCIAL NO SE CONTRADICEN · 30-11-2026
// ----------------------------------------------------------------------------
// Tarea «DATOS · Eduardo y Daniel Tiznado: Ganado y Perdido a la vez». Los dos
// figuraban «perdido» con etapa «Ganado». HECHO CUANDO: la pantalla no permite
// volver a dejar esa combinación. La regla vive en src/lib/estadoPersona.js y la
// aplican actualizarPersona (etapa) y cambiarEstadoPersona (estado).
// P = a favor · C = en contra.
// ============================================================================
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { estadoParaEtapa, etapaParaEstado, seContradicen } from '../../src/lib/estadoPersona.js';

const leer = (r) => readFileSync(new URL(`../../src/${r}`, import.meta.url), 'utf8');

describe('La regla', () => {
    test('P · etapa «Ganado» con estado «perdido» → el estado pasa a «activo»', () => {
        assert.equal(estadoParaEtapa('Ganado', 'perdido'), 'activo');
        assert.equal(estadoParaEtapa('Ganado', 'prospecto'), 'activo');
    });
    test('P · etapa «Perdido» → el estado pasa a «perdido»', () => {
        assert.equal(estadoParaEtapa('Perdido', 'activo'), 'perdido');
        assert.equal(estadoParaEtapa('Perdido', 'prospecto'), 'perdido');
    });
    test('C · etapas intermedias no tocan el estado', () => {
        for (const e of ['Por contactar', 'En conversación', 'Reunión', 'Propuesta enviada', 'En pausa', '', null]) {
            assert.equal(estadoParaEtapa(e, 'prospecto'), null, String(e));
        }
    });
    test('C · si ya está de acuerdo, no cambia nada', () => {
        assert.equal(estadoParaEtapa('Ganado', 'activo'), null);
        assert.equal(estadoParaEtapa('Perdido', 'perdido'), null);
    });
    test('P · estado «perdido» con etapa «Ganado» → la etapa pasa a «Perdido»', () => {
        assert.equal(etapaParaEstado('perdido', 'Ganado'), 'Perdido');
    });
    test('C · estado «perdido» con otra etapa no la toca', () => {
        assert.equal(etapaParaEstado('perdido', 'En pausa'), null);
        assert.equal(etapaParaEstado('activo', 'Ganado'), null);
    });
    test('P · detecta los casos viejos', () => {
        assert.equal(seContradicen('perdido', 'Ganado'), true);
        assert.equal(seContradicen('activo', 'Perdido'), true);
        assert.equal(seContradicen('activo', 'Ganado'), false);
    });
});

describe('Los dos caminos la aplican', () => {
    const src = leer('controllers/personas.controllers.js');
    test('P · actualizarPersona sincroniza el estado al cambiar la etapa', () => {
        assert.match(src, /estadoParaEtapa\(/);
    });
    test('P · cambiarEstadoPersona sincroniza la etapa al cambiar el estado', () => {
        assert.match(src, /etapaParaEstado\(/);
    });
    test('P · el cambio automático queda en el historial', () => {
        assert.match(src, /Etapa comercial «/);
    });
});
