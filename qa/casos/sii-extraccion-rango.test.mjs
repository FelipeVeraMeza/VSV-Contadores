// ============================================================================
// EXTRAER VARIOS MESES DEL SII · 04-12-2026
// ----------------------------------------------------------------------------
// Con un robot de mentira, sin entrar al SII ni tocar la base:
// `node --test qa/casos/sii-extraccion-rango.test.mjs`
// ============================================================================
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { extraerRangoSii, rangoDeMeses, periodoDeIndice } from '../../src/services/extraccionSii.js';
import { pool } from '../../src/database/db.js';

after(() => pool.end());

const HOY = new Date(2026, 11, 4);
const anio2026 = rangoDeMeses({ mesDesde: '01', anioDesde: '2026', mesHasta: '12', anioHasta: '2026' }, HOY);
const credenciales = { rutRepresentante: '1-9', clave: 'x', rutEmpresa: '2-7' };

/** Robot que recorre los meses como el real y se cae en los que se le digan. */
const robotFalso = (caidas = {}) => {
    const entradas = [];
    const robot = async ({ mesDesde, mesHasta, anioHasta, onMesListo }) => {
        entradas.push(mesHasta);
        for (let mes = mesHasta; mes >= mesDesde; mes--) {
            if (caidas[mes] > 0) { caidas[mes]--; return { success: false, error: caidas.motivo || 'Navigation timeout', avisos: [] }; }
            try { await onMesListo({ mes, anio: anioHasta, documentos: [{}, {}] }); }
            catch (e) { return { success: false, error: e.message, avisos: [] }; }
        }
        return { success: true, avisos: [] };
    };
    return { robot, entradas };
};
const guardar = async (_, docs) => ({ compras: docs.length, ventas: 0, omitidos: 0, resumenes: 0, errores: 0 });
const correr = (robot, extra = {}) => extraerRangoSii({ empresaId: 'e', credenciales, ...anio2026, robot, guardar, pausaMs: 0, ...extra });

describe('Extraer varios meses del SII', () => {
    test('un año completo: doce meses, una sola entrada al SII', async () => {
        const { robot, entradas } = robotFalso();
        const r = await correr(robot);
        assert.equal(r.ok, true);
        assert.equal(r.meses.length, 12);
        assert.deepEqual(entradas, [12]);
    });

    test('si el SII se corta, sigue desde el mes pendiente sin repetir los guardados', async () => {
        const { robot, entradas } = robotFalso({ 8: 2, 3: 1 });
        const r = await correr(robot);
        assert.equal(r.ok, true);
        assert.deepEqual(entradas, [12, 8, 8, 3]);
        assert.equal(new Set(r.meses.map(m => m.periodo)).size, 12);
    });

    test('si un mes no sale nunca, se queda con lo guardado y dice por qué', async () => {
        const { robot, entradas } = robotFalso({ 5: 99 });
        const r = await correr(robot);
        assert.equal(r.ok, false);
        assert.equal(r.meses.length, 7);
        assert.match(r.error, /El SII dejó de responder/);
        assert.ok(entradas.length <= 4, `entró ${entradas.length} veces`);
    });

    test('una clave rechazada no se reintenta', async () => {
        const { robot, entradas } = robotFalso({ 12: 99, motivo: 'El SII respondió: "La Clave Tributaria ingresada no es correcta"' });
        const r = await correr(robot);
        assert.equal(r.falla, 'clave');
        assert.equal(entradas.length, 1);
    });

    test('si la base no guarda, el mes no se da por hecho', async () => {
        const { robot } = robotFalso();
        const r = await correr(robot, { guardar: async () => false });
        assert.equal(r.ok, false);
        assert.equal(r.meses.length, 0);
        assert.match(r.error, /No se pudieron guardar/);
    });

    test('el rango no pide meses futuros y rechaza los imposibles', () => {
        const r = rangoDeMeses({ mesDesde: '10', anioDesde: '2026', mesHasta: '06', anioHasta: '2027' }, HOY);
        assert.deepEqual([periodoDeIndice(r.desde), periodoDeIndice(r.hasta)], ['2026-10', '2026-12']);
        assert.throws(() => rangoDeMeses({ mesDesde: '01', anioDesde: '2027', mesHasta: '02', anioHasta: '2027' }, HOY), /todavía no empieza/);
        assert.throws(() => rangoDeMeses({ mesDesde: '05', anioDesde: '2026', mesHasta: '04', anioHasta: '2026' }, HOY), /posterior/);
        assert.throws(() => rangoDeMeses({ mesDesde: 'x', anioDesde: '2026', mesHasta: '04', anioHasta: '2026' }, HOY), /no es válido/);
    });
});
