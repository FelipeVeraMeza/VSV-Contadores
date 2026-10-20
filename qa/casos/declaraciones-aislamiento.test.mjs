// ============================================================================
// DECLARACIONES · CADA UNO EN SU MUNDO · 20-10-2026
// ----------------------------------------------------------------------------
// El F29 y la planilla de Previred de un cliente dicen cuánto vende, cuánto le
// paga a cada trabajador y cuánto debe de impuestos. Y la ficha guarda la clave
// de Previred del cliente. Nada de eso puede verlo otra organización.
//
// Se crea, en OTRA organización, una empresa con su declaración y su planilla,
// y se comprueba que la sesión de la suite no puede leerlas, cambiarlas, ni
// pedir sus claves: para ella esas filas no existen (404, nunca 403, que ya
// confirmaría que existen). CA-20 y CA-21 del documento de requerimientos.
//
// Necesita la migración 2026-10-20_modulos_iva_previred.sql aplicada: sin las
// tablas, se salta sola.
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { pedir, pool, cerrar, alTerminar, sesionDe } from '../arnes.mjs';

after(cerrar);

const MARCA = `QA-decl-${Date.now().toString(36)}`;
let listo = false;
let sesion = null;
let ajena = { empresa: null, f29: null, planilla: null };

before(async () => {
    const { rows: [t] } = await pool.query(`SELECT to_regclass('public.f29_declaracion') AS r`);
    if (!t?.r) return;                                  // migración pendiente
    sesion = await sesionDe('Administrador');
    if (!sesion) return;
    const { rows: [otra] } = await pool.query(
        `SELECT id FROM organizacion WHERE id IS DISTINCT FROM $1::uuid LIMIT 1`, [sesion.organizacion_id]);
    if (!otra) return;                                  // un solo tenant: nada que probar

    const { rows: [e] } = await pool.query(
        `INSERT INTO empresa (razon_social, organizacion_id, activo, en_cartera)
         VALUES ($1, $2, true, false) RETURNING id`, [`${MARCA} SPA`, otra.id]);
    const { rows: [d] } = await pool.query(
        `INSERT INTO f29_declaracion (organizacion_id, empresa_id, periodo, total_pagar)
         VALUES ($1, $2, DATE '2026-09-01', 123456) RETURNING id`, [otra.id, e.id]);
    const { rows: [p] } = await pool.query(
        `INSERT INTO previred_planilla (organizacion_id, empresa_id, periodo)
         VALUES ($1, $2, DATE '2026-09-01') RETURNING id`, [otra.id, e.id]);
    alTerminar(async () => {
        await pool.query('DELETE FROM f29_declaracion WHERE empresa_id = $1', [e.id]);
        await pool.query('DELETE FROM previred_planilla WHERE empresa_id = $1', [e.id]);
        await pool.query('DELETE FROM empresa_credenciales WHERE empresa_id = $1', [e.id]);
        await pool.query('DELETE FROM empresa WHERE id = $1', [e.id]);
    });
    ajena = { empresa: e.id, f29: d.id, planilla: p.id };
    listo = true;
});

describe('Sin sesión no hay nada', () => {
    test('las listas piden sesión', async () => {
        const a = await pedir('/iva?periodo=2026-09', { sinSesion: true });
        const b = await pedir('/previred?periodo=2026-09', { sinSesion: true });
        assert.equal(a.estado, 401);
        assert.equal(b.estado, 401);
    });
});

describe('F29 de otra organización', () => {
    test('no aparece en la lista del mes', async (t) => {
        if (!listo) return t.skip('migración pendiente o un solo tenant');
        const r = await pedir('/iva?periodo=2026-09', { sesion });
        assert.equal(r.estado, 200);
        assert.ok(!(r.datos.declaraciones || []).some(d => d.id === ajena.f29));
    });

    test('leerla, ajustarla o cambiarle el estado responde 404', async (t) => {
        if (!listo) return t.skip('migración pendiente o un solo tenant');
        assert.equal((await pedir(`/iva/${ajena.f29}`, { sesion })).estado, 404);
        assert.equal((await pedir(`/iva/${ajena.f29}`, { sesion, metodo: 'PATCH', cuerpo: { campos: { ventas_netas: 1 } } })).estado, 404);
        assert.equal((await pedir(`/iva/${ajena.f29}/estado`, { sesion, metodo: 'POST', cuerpo: { estado: 'datos_listos' } })).estado, 404);
        const { rows: [d] } = await pool.query('SELECT estado, ventas_netas FROM f29_declaracion WHERE id = $1', [ajena.f29]);
        assert.equal(d.estado, 'pendiente', 'la declaración ajena no cambió');
        assert.equal(Number(d.ventas_netas), 0);
    });

    test('su ficha tributaria no se puede leer ni escribir', async (t) => {
        if (!listo) return t.skip('migración pendiente o un solo tenant');
        assert.equal((await pedir(`/iva/ficha/${ajena.empresa}`, { sesion })).estado, 404);
        assert.equal((await pedir(`/iva/ficha/${ajena.empresa}`, { sesion, metodo: 'PUT', cuerpo: { tasaPpm: 1 } })).estado, 404);
    });

    test('un aviso masivo con su id no la incluye', async (t) => {
        if (!listo) return t.skip('migración pendiente o un solo tenant');
        const r = await pedir('/iva/avisar', { sesion, metodo: 'POST', cuerpo: { ids: [ajena.f29], tipo: 'disponible', prueba: true, correoPrueba: 'qa@example.com' } });
        assert.equal(r.estado, 400);
        assert.ok((r.datos.rechazos || []).some(x => x.id === ajena.f29));
    });
});

describe('Previred de otra organización', () => {
    test('la planilla no se ve ni se toca', async (t) => {
        if (!listo) return t.skip('migración pendiente o un solo tenant');
        const lista = await pedir('/previred?periodo=2026-09', { sesion });
        assert.ok(!(lista.datos.planillas || []).some(p => p.id === ajena.planilla));
        assert.equal((await pedir(`/previred/${ajena.planilla}`, { sesion })).estado, 404);
        assert.equal((await pedir(`/previred/${ajena.planilla}/archivo`, { sesion })).estado, 404);
        assert.equal((await pedir(`/previred/${ajena.planilla}/lineas`, { sesion, metodo: 'POST', cuerpo: { lineas: [{ nombres: 'X' }] } })).estado, 404);
    });

    test('CA-21 · su clave de Previred no se entrega ni se puede pisar', async (t) => {
        if (!listo) return t.skip('migración pendiente o un solo tenant');
        assert.equal((await pedir(`/previred/credenciales/${ajena.empresa}`, { sesion })).estado, 404);
        const put = await pedir(`/previred/credenciales/${ajena.empresa}`, { sesion, metodo: 'PUT', cuerpo: { clave: 'robada' } });
        assert.equal(put.estado, 404);
        const { rows } = await pool.query('SELECT 1 FROM empresa_credenciales WHERE empresa_id = $1', [ajena.empresa]);
        assert.equal(rows.length, 0, 'no se creó ninguna credencial');
    });
});

describe('Las respuestas no traen claves', () => {
    test('la lista de Previred dice si hay clave, nunca cuál', async (t) => {
        if (!listo) return t.skip('migración pendiente o un solo tenant');
        const r = await pedir('/previred?periodo=2026-09', { sesion });
        const texto = JSON.stringify(r.datos);
        assert.ok(!/password|_encrypted/i.test(texto), 'no viajan columnas cifradas');
    });
});
