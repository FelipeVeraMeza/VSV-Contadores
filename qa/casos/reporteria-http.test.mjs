// ============================================================================
// REPORTERÍA · rutas por HTTP (28-10-2026)
// ----------------------------------------------------------------------------
// Lo que reporteria-controlador.test.mjs no puede ver: que /api/reporteria esté
// montado, que pida sesión y que tenga el candado del módulo Contabilidad.
// El cálculo y el portero por empresa ya se prueban allá sin servidor.
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { pedir, sesionDe, cerrar, pool } from '../arnes.mjs';

let hayRuta = true;
let FIRMA;

before(async () => {
    await sesionDe();
    ({ rows: [{ id: FIRMA }] } = await pool.query('SELECT id FROM empresa WHERE es_principal LIMIT 1'));
    // Sin empresaId el controlador contesta 400; si contesta 404 es que el
    // backend en marcha no tiene la ruta (no se recarga solo).
    const r = await pedir('/reporteria/dashboard');
    if (r.estado === 404) {
        hayRuta = false;
        console.log('      ℹ ⚠ SALTADAS las pruebas por HTTP de la Reportería: el backend en marcha no tiene '
                  + '/reporteria todavía. Reinícialo (no se recarga solo) y vuelve a correr.');
    }
});

after(cerrar);

describe('Reportería · HTTP', () => {
    test('H01 sin sesión → 401', async (t) => {
        if (!hayRuta) return t.skip('ruta no montada');
        const r = await pedir(`/reporteria/dashboard?empresaId=${FIRMA}`, { sinSesion: true });
        assert.equal(r.estado, 401);
    });
    test('H02 sin empresa → 400 con mensaje', async (t) => {
        if (!hayRuta) return t.skip('ruta no montada');
        const r = await pedir('/reporteria/cuentas/cobrar');
        assert.equal(r.estado, 400);
        assert.match(r.datos.error, /empresa/i);
    });
    test('H03 dashboard de la firma responde y no filtra datos de error', async (t) => {
        if (!hayRuta) return t.skip('ruta no montada');
        const r = await pedir(`/reporteria/dashboard?empresaId=${FIRMA}&desde=2026-01-01&hasta=2026-10-28`);
        assert.equal(r.estado, 200);
        assert.equal(r.datos.cuadres.length, 8);
        assert.ok(r.ms < 8000, `tardó ${r.ms} ms`);
    });
    test('H04 los nueve libros responden', async (t) => {
        if (!hayRuta) return t.skip('ruta no montada');
        for (const ruta of ['libro/ventas', 'libro/compras', 'cuentas/cobrar', 'cuentas/pagar', 'honorarios', 'remuneraciones', 'activos', 'inventario', 'retiros']) {
            const r = await pedir(`/reporteria/${ruta}?empresaId=${FIRMA}`);
            assert.equal(r.estado, 200, `${ruta}: ${r.estado} ${JSON.stringify(r.datos)?.slice(0, 120)}`);
        }
    });
    test('H05 id que no es UUID → 404, no 500', async (t) => {
        if (!hayRuta) return t.skip('ruta no montada');
        const r = await pedir(`/reporteria/retiros/xyz?empresaId=${FIRMA}`, { metodo: 'DELETE' });
        assert.equal(r.estado, 404);
    });
});
