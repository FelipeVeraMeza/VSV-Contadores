// ============================================================================
// LAS LLAVES DE WHATSAPP NO PUEDEN TUMBAR EL SERVIDOR
// ----------------------------------------------------------------------------
// LA CAÍDA (05-10-2026, 19:11): Mati vinculó su WhatsApp personal. Al
// sincronizar, Baileys pidió guardar miles de llaves y `set` hacía UNA CONSULTA
// POR LLAVE, TODAS A LA VEZ. Se comieron las 10 conexiones del pool:
//
//     Error: timeout exceeded when trying to connect
//         at async escribir (authStatePg.js:33)
//     ⚠️ UNHANDLED REJECTION! Apagado de seguridad iniciado...
//
// El servidor se apagaba, Railway lo levantaba, reconectaba el WhatsApp y
// volvía a caer. Producción en 502: nadie podía ni iniciar sesión.
//
// LO QUE SE VIGILA
//   · miles de llaves se guardan en pocas consultas (por bloques), no en miles
//   · dos `set` a la vez no se pisan: van en fila, una conexión por sesión
//   · si la base falla, `set` y `saveCreds` NO rechazan (no hay promesa suelta)
//
// ESTA PRUEBA SE CORRIÓ CONTRA LA VERSIÓN VIEJA Y FALLABA.
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { pool, cerrar } from '../arnes.mjs';
import { usePostgresAuthState, TAM_LOTE } from '../../src/services/whatsapp/authStatePg.js';

let sesionId, auth;

before(async () => {
    const { rows: [u] } = await pool.query(
        `SELECT id, organizacion_id FROM usuario WHERE activo AND rol::text = 'Administrador' ORDER BY created_at LIMIT 1`);
    const { rows: [s] } = await pool.query(
        `INSERT INTO whatsapp_sesion (organizacion_id, nombre, activo, estado, creado_por)
         VALUES ($1, 'QA-credenciales-lote', false, 'desconectado', $2) RETURNING id`, [u.organizacion_id, u.id]);
    sesionId = s.id;
    auth = await usePostgresAuthState(sesionId);
});
after(async () => {
    await pool.query('DELETE FROM whatsapp_credencial WHERE sesion_id = $1', [sesionId]);
    await pool.query('DELETE FROM whatsapp_sesion WHERE id = $1', [sesionId]);
    await cerrar();
});

// Cuenta las consultas a la tabla de credenciales y cuántas van a la vez.
async function midiendo(fn) {
    const original = pool.query.bind(pool);
    let consultas = 0, enVuelo = 0, maxEnVuelo = 0;
    pool.query = async (...args) => {
        if (/whatsapp_credencial/.test(String(args[0]))) {
            consultas++; enVuelo++; maxEnVuelo = Math.max(maxEnVuelo, enVuelo);
            try { return await original(...args); } finally { enVuelo--; }
        }
        return original(...args);
    };
    try { await fn(); } finally { pool.query = original; }
    return { consultas, maxEnVuelo };
}

const llaves = (n, prefijo = 'k') => Object.fromEntries(
    Array.from({ length: n }, (_, i) => [`${prefijo}${i}`, { valor: i, buf: Buffer.from([i % 256]) }]));

describe('Guardar llaves de WhatsApp', () => {
    test('2.000 llaves se guardan en pocas consultas, no en 2.000', async () => {
        const m = await midiendo(() => auth.state.keys.set({ 'session': llaves(2000) }));
        assert.ok(m.consultas <= Math.ceil(2000 / TAM_LOTE),
            `hizo ${m.consultas} consultas para 2.000 llaves: así se agota el pool`);
        const { rows: [c] } = await pool.query(
            `SELECT count(*)::int n FROM whatsapp_credencial WHERE sesion_id = $1 AND clave LIKE 'session-%'`, [sesionId]);
        assert.equal(c.n, 2000);
    });

    test('lo guardado se lee igual (Buffers incluidos)', async () => {
        const r = await auth.state.keys.get('session', ['k7', 'k1999']);
        assert.equal(r.k7.valor, 7);
        assert.ok(Buffer.isBuffer(r.k1999.buf));
    });

    test('dos guardados a la vez van en fila: una sola conexión por sesión', async () => {
        const m = await midiendo(() => Promise.all([
            auth.state.keys.set({ 'pre-key': llaves(600, 'a') }),
            auth.state.keys.set({ 'pre-key': llaves(600, 'b') }),
            auth.saveCreds(),
        ]));
        assert.equal(m.maxEnVuelo, 1, `llegaron a ir ${m.maxEnVuelo} consultas de credenciales a la vez`);
    });

    test('borrar (valor null) también va en lote', async () => {
        const borrar = Object.fromEntries(Array.from({ length: 1200 }, (_, i) => [`a${i % 600}`, null]));
        const m = await midiendo(() => auth.state.keys.set({ 'pre-key': borrar }));
        assert.ok(m.consultas <= 2, `${m.consultas} consultas para borrar 600 llaves`);
        const r = await auth.state.keys.get('pre-key', ['a0', 'b0']);
        assert.equal(r.a0, undefined);
        assert.ok(r.b0);
    });

    test('si la base falla, NO hay promesa rechazada (no se apaga el servidor)', async () => {
        const original = pool.query.bind(pool);
        pool.query = async (...a) => {
            if (/whatsapp_credencial/.test(String(a[0]))) throw new Error('timeout exceeded when trying to connect');
            return original(...a);
        };
        const errores = console.error; console.error = () => {};
        try {
            await assert.doesNotReject(auth.state.keys.set({ 'session': llaves(3) }));
            await assert.doesNotReject(auth.saveCreds());
        } finally { pool.query = original; console.error = errores; }
    });
});
