// ============================================================================
// DASHBOARD · SOLO DATOS DE VERDAD · 01-12-2026
// ----------------------------------------------------------------------------
// Tarea «DECIDIR · Qué sobra y qué falta en el dashboard». El 23-11 la pantalla
// mostraba serie, gastos, actividad, vencimientos y cobranza INVENTADOS (con
// deudores ficticios) y las cifras de arriba caían a números de ejemplo si el
// mes venía en cero.
//   · Sobra: todo número inventado y los botones que solo decían «en desarrollo».
//   · Falta: que cada sección lea del servidor, o que no se muestre.
// P = a favor · C = en contra.
// ============================================================================
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const ui = readFileSync(new URL('../../src/components/Dashboard.jsx', import.meta.url), 'utf8');
const srv = readFileSync(new URL('../../src/controllers/dashboard.controllers.js', import.meta.url), 'utf8');

describe('La pantalla', () => {
    test('C · no queda ningún dato de ejemplo ni la etiqueta «Ejemplo»', () => {
        assert.doesNotMatch(ui, /DEMO_[A-Z]/);
        assert.doesNotMatch(ui, /TagEjemplo|>\s*Ejemplo\s*</);
        // Sin comentarios: el encabezado del archivo cuenta la historia.
        const codigo = ui.replace(/^\s*\/\/.*$/gm, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '');
        assert.doesNotMatch(codigo, /datos de ejemplo/i);
    });
    test('C · las cifras de arriba no caen a números inventados', () => {
        assert.doesNotMatch(ui, /hayReales \?/);
    });
    test('C · no hay botones que solo avisan «en desarrollo»', () => {
        assert.doesNotMatch(ui, /showNotImplementedToast|no está implementada/);
    });
    test('P · cada sección lee su campo del servidor', () => {
        for (const campo of ['serie', 'proveedores', 'actividad', 'cobranza', 'vencimientos']) {
            assert.match(ui, new RegExp(`dashboardData\\?\\.${campo}`), campo);
        }
    });
    test('P · sin datos se dice, no se rellena', () => {
        assert.match(ui, /Sin compras registradas este mes/);
        assert.match(ui, /Sin movimientos registrados todavía/);
        assert.match(ui, /\{vencimientos && \(/);
        assert.match(ui, /\{cobranza && \(/);
    });
});

describe('El servidor', () => {
    test('P · entrega serie, proveedores, actividad, cobranza y vencimientos', () => {
        assert.match(srv, /export async function datosExtra/);
        assert.match(srv, /return \{ serie, proveedores, actividad, cobranza, vencimientos, oficinas \}/);
    });
    test('C · cobranza y vencimientos son solo de la firma', () => {
        assert.match(srv, /if \(!firma\) return \{ serie, proveedores, actividad, cobranza: null, vencimientos: null, oficinas: null \}/);
    });
    test('C · la actividad no muestra lo que crean las pruebas automáticas', () => {
        assert.match(srv, /!~ '\(\^\|\[\^A-Za-z\]\)QA\[- \]'/);
    });
});

describe('Contra la base', () => {
    let pool;
    after(async () => { await pool?.end?.(); });
    test('P · la serie trae 12 meses seguidos que terminan en el mes de Chile', async () => {
        ({ pool } = await import('../../src/database/db.js'));
        const { datosExtra } = await import('../../src/controllers/dashboard.controllers.js');
        const { rows: [e] } = await pool.query(
            `SELECT id, organizacion_id FROM empresa WHERE es_principal LIMIT 1`);
        if (!e) return;
        // Los mismos argumentos que arma el controlador para la firma.
        const r = await datosExtra({
            firma: true, org: e.organizacion_id, empresaId: e.id,
            tablaVentas: 'documentos_emitidos',
            filtroVentas: 'd.empresa_id IN (SELECT id FROM empresa WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid)',
            valVentas: e.organizacion_id, tablaCompras: 'documentos_recibidos',
        });
        assert.equal(r.serie.length, 12);
        assert.ok(r.cobranza && typeof r.cobranza.porCobrar === 'number', 'la firma trae cobranza');
        assert.equal(r.vencimientos?.length, 4);

        // Oficinas virtuales: el mismo número que «Contratos → Por renovar».
        const { vencimientos } = await import('../../src/services/ov/contratosEquipo.js');
        const ov = await vencimientos(e.organizacion_id);
        assert.ok(r.oficinas, 'la firma trae el indicador de oficinas virtuales');
        assert.equal(r.oficinas.total, ov.resumen.total);
        assert.equal(r.oficinas.vencidas, ov.resumen.vencidos);
        assert.equal(r.oficinas.porVencer, ov.resumen.porVencer);
        assert.equal(r.oficinas.vigentes + r.oficinas.porVencer + r.oficinas.vencidas + r.oficinas.sinFecha, r.oficinas.total,
            'las cuatro cajas suman el total');
        console.log(`      ℹ oficinas virtuales: ${r.oficinas.total} · vigentes ${r.oficinas.vigentes} · por vencer ${r.oficinas.porVencer} · vencidas ${r.oficinas.vencidas} · sin fecha ${r.oficinas.sinFecha}`);
        const mesChile = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Santiago' }).slice(0, 7);
        assert.equal(r.serie.at(-1).mes, mesChile);
    });
});
