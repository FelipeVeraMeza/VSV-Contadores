// ============================================================================
// AVISO DEL LOTE MENSUAL · 30-11-2026
// ----------------------------------------------------------------------------
// Tarea «COBRANZA · Emitir el lote del mes en fecha fija». Decisión: el lote NO
// se emite solo (se revisa la planilla antes); el día 28 se avisa a cada
// administrador que hoy toca emitir. Dependencias falsas: no toca la base.
// P = a favor · C = en contra.
// ============================================================================
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import cron from 'node-cron';
import { pasadaAvisoLote, textoAviso, periodoDeHoy, HORARIO, TIPO } from '../../src/utils/avisoLoteMensual.js';

const dbFalsa = ({ orgs = [], admins = {} } = {}) => ({
    query: async (sql, params) => {
        if (/FROM cobro_mensual/.test(sql)) return { rows: orgs };
        if (/FROM usuario u/.test(sql)) return { rows: (admins[params[0]] || []).map((id) => ({ id })) };
        return { rows: [] };
    },
});

describe('El horario y el texto', () => {
    test('P · día 28 a las 09:00, cron válido', () => {
        assert.equal(HORARIO, '0 9 28 * *');
        assert.ok(cron.validate(HORARIO));
    });
    test('P · el mes se mide en hora de Chile', () => {
        assert.equal(periodoDeHoy(new Date('2026-12-01T02:00:00Z')), '2026-11'); // 30-11 23:00 en Chile
    });
    test('P · el aviso dice el mes y cuántos faltan', () => {
        const t = textoAviso('2026-11', 97);
        assert.match(t.titulo, /noviembre/);
        assert.match(t.descripcion, /97 cobro/);
        assert.match(textoAviso('2026-11', 0).descripcion, /No quedan cobros por emitir/);
    });
});

describe('La pasada', () => {
    test('P · avisa a cada administrador de cada organización, con prioridad alta', async () => {
        const enviados = [];
        const r = await pasadaAvisoLote({
            db: dbFalsa({ orgs: [{ organizacion_id: 'o1', por_emitir: 5 }], admins: { o1: ['a1', 'a2'] } }),
            avisar: async (n) => { enviados.push(n); },
            ahora: () => new Date('2026-11-28T12:00:00Z'),
        });
        assert.equal(r.avisados, 2);
        assert.deepEqual(enviados.map((n) => n.para), ['a1', 'a2']);
        assert.ok(enviados.every((n) => n.tipo === TIPO && n.prioridad === 'alta'));
    });
    test('C · sin organizaciones con cobranza, no avisa a nadie', async () => {
        const r = await pasadaAvisoLote({ db: dbFalsa(), avisar: async () => { throw new Error('no debía'); } });
        assert.equal(r.avisados, 0);
    });
    test('C · si la base falla, no lanza', async () => {
        const r = await pasadaAvisoLote({ db: { query: async () => { throw new Error('sin base'); } } });
        assert.equal(r.error, 'sin base');
    });
});

describe('Lo que NO hace', () => {
    const src = readFileSync(new URL('../../src/utils/avisoLoteMensual.js', import.meta.url), 'utf8');
    test('C · no emite facturas ni llama al robot del SII', () => {
        assert.doesNotMatch(src, /import[^;]*(facturador|ejecutarProcesoMasivo|emitir)/i);
    });
    test('P · está conectado al arranque del servidor', () => {
        assert.match(readFileSync(new URL('../../src/server.js', import.meta.url), 'utf8'), /iniciarAvisoLoteMensual\(\)/);
    });
});
