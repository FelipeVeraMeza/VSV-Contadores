// ============================================================================
// COBRO CON TARJETA · por las rutas, como lo usa la pantalla · 23-12-2026
// ----------------------------------------------------------------------------
// routes/conciliacion.routes.js y routes/flow.routes.js de verdad, sobre un
// Postgres desechable y sin Flow (sin claves). Quién puede pedir un cobro, qué
// responde cada ruta y qué queda en la bitácora.
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { abrirPostgres, ORG, OTRA_ORG } from '../rentaPostgres.mjs';

let pg; let servidor; let base; let correos = []; let cobroId; let empresaId;
let quien = {};
const ADMIN = { nombre: 'Matías', rol: 'Administrador', organizacionId: ORG };

before(async () => {
    Object.assign(process.env, { FLOW_CARGO_AUTOMATICO: '1', FLOW_CARGO_MODO_PRUEBA: '0', ENLACES_SECRETO: 'qa-secreto' });
    pg = await abrirPostgres({ esquema: './fixtures/esquema-bancos.sql', migraciones: ['../src/DatabaseThings/migrations/2026-12-09_flow_tarjeta.sql', '../src/DatabaseThings/migrations/2026-12-23_tarjeta_autorizacion.sql'] });
    const { envioTarjeta } = await import('../../src/services/flow/tarjetaCorreos.js');
    envioTarjeta.fn = async (m) => { correos.push(m.subject); };
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => { req.user = quien; next(); });
    app.use('/api/conciliacion', (await import('../../src/routes/conciliacion.routes.js')).default);
    app.use('/api/flow', (await import('../../src/routes/flow.routes.js')).default);
    servidor = app.listen(0, '127.0.0.1'); await new Promise((ok) => { servidor.once('listening', ok); });
    base = `http://127.0.0.1:${servidor.address().port}/api`;
    [{ id: empresaId }] = await pg.sql(`INSERT INTO empresa (organizacion_id, razon_social, email_corporativo) VALUES ($1, 'CLIENTE QA SPA', 'pago@cliente.cl') RETURNING id`, [ORG]);
    [{ id: cobroId }] = await pg.sql(`INSERT INTO cobro_mensual (organizacion_id, empresa_id, periodo, monto_esperado, monto_facturado, folio, tipo_dte, estado, fecha_emision, fecha_vencimiento, empresa_plan_id)
        VALUES ($1, $2, date_trunc('month', now()), 60500, 60500, '1801', '33', 'PENDIENTE_PAGO', now(), now()::date + 5, gen_random_uuid()) RETURNING id`, [ORG, empresaId]);
});
after(async () => { servidor?.close(); await pg?.cerrar(); });

const pide = async (metodo, ruta, cuerpo, como = ADMIN) => {
    quien = como;
    const r = await fetch(base + ruta, { method: metodo, redirect: 'manual', headers: { 'Content-Type': 'application/json' }, body: cuerpo ? JSON.stringify(cuerpo) : undefined });
    return { s: r.status, ...(await r.json().catch(() => ({}))) };
};
const espera = (ms) => new Promise((ok) => { setTimeout(ok, ms); });
const inscribir = () => pg.sql(`INSERT INTO flow_cliente (organizacion_id, empresa_id, customer_id, email, estado, tarjeta_ultimos) VALUES ($1, $2, 'cus_qa', 'pago@cliente.cl', 'inscrita', '4242')`, [ORG, empresaId]);

describe('Las rutas del cobro con tarjeta', () => {
    test('el enlace para registrar la tarjeta: de la empresa, y nunca de otra organización', async () => {
        assert.deepEqual((await pide('GET', '/conciliacion/tarjetas')).sinTarjeta, [{ empresaId, empresa: 'CLIENTE QA SPA', sinCorreo: false }]);
        const r = await pide('POST', `/conciliacion/tarjetas/${empresaId}/enlace`);
        assert.equal(r.s, 200); assert.match(r.url, /\/tarjeta\/[\w-]{30,}$/);
        assert.equal((await pide('POST', `/conciliacion/tarjetas/${empresaId}/enlace`, null, { ...ADMIN, organizacionId: OTRA_ORG })).s, 404);
        assert.equal((await pide('POST', '/conciliacion/tarjetas/nada/enlace')).s, 400);
    });
    test('C · quien no es administrador no puede pedir un cobro', async () => {
        await inscribir();
        const r = await pide('POST', '/conciliacion/tarjetas/pedir', { cobros: [{ cobroId, monto: 71995 }], espera: 2 }, { ...ADMIN, rol: 'Consultor' });
        assert.equal(r.s, 403); assert.equal((await pg.sql('SELECT 1 FROM cargo_solicitud')).length, 0);
    });
    test('C · datos malos → 400, sin pedir nada', async () => {
        for (const cuerpo of [{}, { cobros: [] }, { cobros: 'x' }, { cobros: [{ cobroId: 'x', monto: 1 }] }, { cobros: [null] }]) {
            assert.equal((await pide('POST', '/conciliacion/tarjetas/pedir', cuerpo)).s, 400, JSON.stringify(cuerpo));
        }
        assert.equal((await pg.sql('SELECT 1 FROM cargo_solicitud')).length, 0);
    });
    test('P · pedir: queda programado, se ve en la pantalla, avisa al cliente y va a la bitácora', async () => {
        const r = await pide('POST', '/conciliacion/tarjetas/pedir', { cobros: [{ cobroId, monto: 71995 }], espera: 1, avisar: true });
        assert.equal(r.s, 200); assert.equal(r.programadas.length, 1);
        await espera(300);
        const [x] = (await pide('GET', '/conciliacion/tarjetas/vista-previa')).items;
        assert.deepEqual([x.accion, x.dia, x.solicitud.por, x.solicitud.avisada], ['esperar', r.dia, 'Matías', true]);
        assert.match(correos[0], /cobraremos la factura N° 1801/);
        assert.equal((await pg.sql(`SELECT descripcion FROM bitacora_sistema WHERE accion = 'tarjeta_pedido'`)).length, 1);
    });
    test('P · cancelar: lo puede hacer cualquiera del equipo, avisa al cliente y deja registro; dos veces no', async () => {
        const [{ id }] = await pg.sql('SELECT id FROM cargo_solicitud');
        assert.equal((await pide('POST', `/conciliacion/tarjetas/pedidos/${id}/cancelar`, null, { ...ADMIN, organizacionId: OTRA_ORG })).s, 404);
        const r = await pide('POST', `/conciliacion/tarjetas/pedidos/${id}/cancelar`, null, { ...ADMIN, rol: 'Consultor' });
        assert.deepEqual([r.s, r.avisado], [200, true]); assert.match(correos[1], /No se hará el cargo/);
        assert.equal((await pide('POST', `/conciliacion/tarjetas/pedidos/${id}/cancelar`)).s, 409);
        assert.equal((await pg.sql(`SELECT 1 FROM bitacora_sistema WHERE accion = 'tarjeta_pedido_cancelado'`)).length, 1);
    });
    test('C · sin marcar «Avisar al cliente» no sale ningún correo', async () => {
        correos = [];
        assert.equal((await pide('POST', '/conciliacion/tarjetas/pedir', { cobros: [{ cobroId, monto: 71995 }] })).programadas.length, 1);
        await espera(200); assert.deepEqual(correos, []);
    });
    test('C · no existe ninguna ruta para cobrar en el momento', async () => {
        assert.equal((await pide('POST', `/conciliacion/cobros/${cobroId}/cobrar-tarjeta`)).s, 404);
    });
    test('45 · la marca de cada factura en Cobranza: la ve el equipo, solo lo de su organización', async () => {
        const r = await pide('GET', '/conciliacion/tarjetas/marcas', null, { ...ADMIN, rol: 'Consultor' });
        assert.deepEqual(Object.keys(r.porCobro), [cobroId]);
        assert.equal(r.porCobro[cobroId].tarjeta, 'Tarjeta ···4242'); assert.match(r.porCobro[cobroId].cobro, /^\d{4}-\d{2}-\d{2}$/);
        assert.deepEqual((await pide('GET', '/conciliacion/tarjetas/marcas', null, { ...ADMIN, organizacionId: OTRA_ORG })).porCobro, {});
    });
    test('C · apagado: 409, nada se programa y Cobranza no muestra ninguna marca', async () => {
        process.env.FLOW_CARGO_AUTOMATICO = '0';
        assert.deepEqual((await pide('GET', '/conciliacion/tarjetas/marcas')).porCobro, {});
        const r = await pide('POST', '/conciliacion/tarjetas/pedir', { cobros: [{ cobroId, monto: 71995 }] });
        assert.equal(r.s, 409); assert.match(r.message, /apagado/);
    });
});
