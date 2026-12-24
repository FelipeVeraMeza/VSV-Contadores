// ============================================================================
// COBRO CON TARJETA · publicado sin la migración · 23-12-2026
// ----------------------------------------------------------------------------
// El código llega a producción antes que 2026-12-23_tarjeta_autorizacion.sql.
// Mientras tanto nada debe romperse ni cobrarse, tampoco si alguien prende el
// interruptor por error. Postgres desechable, sin Flow.
// ============================================================================
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { abrirPostgres, ORG } from '../rentaPostgres.mjs';

let pg; let servidor; let base; let cobroId; let empresaId; let ct; let correos;
const llamadas = [];
const api = new Proxy({}, { get: (_t, n) => async () => { llamadas.push(n); throw new Error('no se debe llamar a Flow'); } });

before(async () => {
    delete process.env.FLOW_CARGO_AUTOMATICO; process.env.ENLACES_SECRETO = 'qa-secreto';
    pg = await abrirPostgres({ esquema: './fixtures/esquema-bancos.sql', migraciones: ['../src/DatabaseThings/migrations/2026-12-09_flow_tarjeta.sql'] });
    ct = await import('../../src/services/flow/cargoTarjeta.js');
    correos = await import('../../src/services/flow/tarjetaCorreos.js');
    const app = express(); app.use(express.json());
    app.use((req, _res, next) => { req.user = { nombre: 'QA', rol: 'Administrador', organizacionId: ORG }; next(); });
    app.use('/api/conciliacion', (await import('../../src/routes/conciliacion.routes.js')).default);
    app.use('/api/flow', (await import('../../src/routes/flow.routes.js')).default);
    servidor = app.listen(0, '127.0.0.1'); await new Promise((ok) => { servidor.once('listening', ok); });
    base = `http://127.0.0.1:${servidor.address().port}/api`;
    [{ id: empresaId }] = await pg.sql(`INSERT INTO empresa (organizacion_id, razon_social, email_corporativo) VALUES ($1, 'CLIENTE QA SPA', 'pago@cliente.cl') RETURNING id`, [ORG]);
    [{ id: cobroId }] = await pg.sql(`INSERT INTO cobro_mensual (organizacion_id, empresa_id, periodo, monto_esperado, monto_facturado, folio, tipo_dte, estado, fecha_emision, fecha_vencimiento)
        VALUES ($1, $2, date_trunc('month', now()), 60500, 60500, '1801', '33', 'PENDIENTE_PAGO', now() - interval '5 days', now()::date) RETURNING id`, [ORG, empresaId]);
    await pg.sql(`INSERT INTO flow_cliente (organizacion_id, empresa_id, customer_id, email, estado, tarjeta_ultimos) VALUES ($1, $2, 'cus_qa', 'pago@cliente.cl', 'inscrita', '4242')`, [ORG, empresaId]);
});
after(async () => { servidor?.close(); await pg?.cerrar(); });

const pide = async (metodo, ruta, cuerpo) => {
    const r = await fetch(base + ruta, { method: metodo, redirect: 'manual', headers: { 'Content-Type': 'application/json' }, body: cuerpo ? JSON.stringify(cuerpo) : undefined });
    return { s: r.status, ...(await r.json().catch(() => ({}))) };
};

for (const encendido of [false, true]) {
    test(`${encendido ? 'con el interruptor prendido por error' : 'apagado'}: las pantallas abren y no se cobra ni se avisa nada`, async () => {
        if (encendido) Object.assign(process.env, { FLOW_CARGO_AUTOMATICO: '1', FLOW_CARGO_MODO_PRUEBA: '0' });
        const t = await pide('GET', '/conciliacion/tarjetas');
        assert.equal(t.s, 200); assert.equal(t.automatico.encendido, encendido); assert.equal(t.automatico.constancia, false);
        assert.deepEqual([(await pide('GET', '/conciliacion/tarjetas/vista-previa')).s, (await pide('GET', '/conciliacion/tarjetas/marcas')).s], [200, 200]);
        assert.equal((await pide('POST', '/conciliacion/tarjetas/pedir', { cobros: [{ cobroId, monto: 71995 }], espera: 1 })).s, encendido ? 503 : 409);
        assert.equal((await pide('POST', `/conciliacion/tarjetas/${empresaId}/enlace`)).s, encendido ? 503 : 409);
        assert.ok((await pide('POST', '/flow/mi-tarjeta/cualquiera')).s < 500); assert.ok((await pide('POST', '/flow/tarjeta/cualquiera')).s !== 500);
        const r = await ct.corridaDelDia({ organizacionId: ORG }, { api });
        assert.ok(r.omitida, JSON.stringify(r)); assert.deepEqual(llamadas, []);
        assert.equal((await pg.sql('SELECT 1 FROM cargo_tarjeta')).length, 0);
    });
}
test('los módulos de correo cargan', () => assert.ok(Object.keys(correos).length));
