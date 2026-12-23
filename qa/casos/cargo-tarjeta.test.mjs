// ============================================================================
// COBRO CON TARJETA INSCRITA · de punta a punta · 09-12-2026
// ----------------------------------------------------------------------------
// services/flow/cargoTarjeta.js contra un Postgres DESECHABLE (PGlite, con la
// estructura de producción de qa/fixtures/esquema-bancos.sql + la migración
// 2026-12-09_flow_tarjeta.sql) y un Flow FALSO que anota cada llamada: así se
// cuenta exactamente cuántos cargos salieron. Ni Flow ni la base real se tocan.
//
// Lo que más importa: NUNCA dos cargos por la misma factura.
// ============================================================================
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { abrirPostgres, ORG } from '../rentaPostgres.mjs';

let pg; let ct; let ErrorFlow;

before(async () => {
    pg = await abrirPostgres({
        esquema: './fixtures/esquema-bancos.sql',
        migraciones: ['../src/DatabaseThings/migrations/2026-12-09_flow_tarjeta.sql'],
    });
    ct = await import('../../src/services/flow/cargoTarjeta.js');
    ({ ErrorFlow } = await import('../../src/services/flow/flowApi.js'));
});
after(async () => { await pg?.cerrar(); });

beforeEach(async () => {
    await pg.db.exec(`DELETE FROM cargo_corrida; DELETE FROM cargo_tarjeta; DELETE FROM pago_flow; DELETE FROM flow_inscripcion;
                  DELETE FROM flow_cliente; DELETE FROM cobro_abono; DELETE FROM cobro_mensual; DELETE FROM cuenta_bancaria; DELETE FROM empresa;`);
});

// Flow falso. `st` cambia su comportamiento; `ll` anota lo que se le pidió.
let ordenFlow = 5000;
function falsoFlow() {
    const ll = { crear: [], inscribir: [], cargos: [], estado: [], borrar: [] };
    const st = {
        inscripcion: { inscrita: true, tarjetaTipo: 'Visa', tarjetaUltimos: '4242' },
        cargo: (a) => ({ estado: 'pagado', monto: a.monto, commerceOrder: a.commerceOrder, flowOrder: ++ordenFlow,
            fechaPago: '2026-12-03 09:00:05', medio: 'Webpay', pagador: 'pago@cliente.cl' }),
        ordenes: new Map(), estadoPorOrden: null,
    };
    const api = {
        flowConfigurado: () => true,
        crearCliente: async (a) => { ll.crear.push(a); return { customerId: `cus_${ll.crear.length}` }; },
        iniciarInscripcion: async (a) => { ll.inscribir.push(a); const t = `tok${ll.inscribir.length}`; return { token: t, enlace: `https://flow.test/registro?token=${t}` }; },
        estadoInscripcion: async () => st.inscripcion,
        cobrarTarjeta: async (a) => { ll.cargos.push(a); const r = await st.cargo(a); st.ordenes.set(a.commerceOrder, r); return r; },
        estadoPorOrden: async (o) => {
            ll.estado.push(o);
            if (st.estadoPorOrden) return st.estadoPorOrden(o);
            const r = st.ordenes.get(o);
            if (!r) throw new ErrorFlow('orden desconocida', { status: 400 });
            return r;
        },
        borrarTarjeta: async (id) => { ll.borrar.push(id); return {}; },
    };
    return { api, ll, st };
}

// Una empresa con su factura de noviembre (emitida el 28-11, vence el 05-12).
async function caso({ nombre = 'CLIENTE QA SPA', principal = false, inscrita = true, neto = 60500, estado = 'PENDIENTE_PAGO', puntual = false } = {}) {
    const [e] = await pg.sql(
        `INSERT INTO empresa (organizacion_id, razon_social, email_corporativo, es_principal)
         VALUES ($1, $2, 'pago@cliente.cl', $3) RETURNING id`, [ORG, nombre, principal]);
    const [c] = await pg.sql(
        `INSERT INTO cobro_mensual (organizacion_id, empresa_id, periodo, monto_esperado, monto_facturado, folio, tipo_dte,
                                    estado, fecha_emision, fecha_vencimiento, empresa_plan_id)
         VALUES ($1, $2, '2026-11-01', $3, $3, $4, '33', $5, '2026-11-28 12:00:00-03', '2026-12-05', ${puntual ? 'NULL' : 'gen_random_uuid()'}) RETURNING id`,
        [ORG, e.id, neto, String(1800 + Math.floor(Math.random() * 900)), estado]);
    if (inscrita) {
        await pg.sql(`INSERT INTO flow_cliente (organizacion_id, empresa_id, customer_id, email, estado, tarjeta_ultimos)
                      VALUES ($1, $2, $3, 'pago@cliente.cl', 'inscrita', '4242')`, [ORG, e.id, `cus_${e.id.slice(0, 8)}`]);
    }
    return { empresaId: e.id, cobroId: c.id };
}

const corrida = (api, extra = {}) => ct.corridaDelDia({
    organizacionId: ORG, hoy: '2026-12-03', api, encendido: true, soloPrincipal: false, limite: 40,
    sincronizar: async () => ({ leidos: 0 }), banco: async () => ({ alDia: true }), avisar: async () => {},
    ...extra,
});
const cargosDe = (cobroId) => pg.sql('SELECT intento, estado, origen, commerce_order FROM cargo_tarjeta WHERE cobro_id = $1 ORDER BY intento', [cobroId]);
const pagosDe = (cobroId) => pg.sql(`SELECT origen, estado, revision, round(monto)::int AS monto FROM pago_flow WHERE cobro_id = $1`, [cobroId]);

describe('«Pagar con tarjeta»: poner la tarjeta es pagar y dejarla guardada', () => {
    test('I01 P · enlace → Flow → vuelta: queda inscrita y la factura se cobra en el momento', async () => {
        const { api, ll } = falsoFlow();
        const { empresaId, cobroId } = await caso({ inscrita: false });
        const enlace = await ct.crearEnlaceTarjeta({ organizacionId: ORG, empresaId, cobroId });
        const token = enlace.url.split('/').pop();
        assert.equal((await ct.abrirEnlaceTarjeta(token, { api })), 'https://flow.test/registro?token=tok1');
        assert.equal(ll.crear.length, 1, 'crea el cliente en Flow una vez');
        const destino = await ct.retornoTarjeta('tok1', { api });
        assert.match(destino, /estado=pagado_y_guardada/);
        assert.match(destino, /ultimos=4242/);
        assert.equal(ll.cargos.length, 1);
        assert.equal(ll.cargos[0].monto, 71995, 'cobra el saldo CON IVA (60.500 + 19 %)');
        const [fc] = await pg.sql('SELECT estado, tarjeta_ultimos FROM flow_cliente WHERE empresa_id = $1', [empresaId]);
        assert.deepEqual(fc, { estado: 'inscrita', tarjeta_ultimos: '4242' });
        assert.deepEqual(await pagosDe(cobroId), [{ origen: 'tarjeta', estado: 'pagado', revision: 'por_revisar', monto: 71995 }],
            'queda en «Pagos por aprobar» ligado a su factura (D1)');
        assert.deepEqual((await cargosDe(cobroId)).map((x) => [x.intento, x.estado, x.origen]), [[0, 'pagado', 'inscripcion']]);
    });
    test('I04 C · volver dos veces de Flow (o recargar) NO cobra dos veces', async () => {
        const { api, ll } = falsoFlow();
        const { empresaId, cobroId } = await caso({ inscrita: false });
        const token = (await ct.crearEnlaceTarjeta({ organizacionId: ORG, empresaId, cobroId })).url.split('/').pop();
        await ct.abrirEnlaceTarjeta(token, { api });
        await ct.retornoTarjeta('tok1', { api });
        assert.match(await ct.retornoTarjeta('tok1', { api }), /enlace_usado/);
        assert.match(await ct.abrirEnlaceTarjeta(token, { api }), /enlace_usado/);
        assert.equal(ll.cargos.length, 1);
    });
    test('I02 C · no puso la tarjeta → no se guarda ni se cobra, y puede reintentar', async () => {
        const { api, ll, st } = falsoFlow();
        st.inscripcion = { inscrita: false };
        const { empresaId, cobroId } = await caso({ inscrita: false });
        const token = (await ct.crearEnlaceTarjeta({ organizacionId: ORG, empresaId, cobroId })).url.split('/').pop();
        await ct.abrirEnlaceTarjeta(token, { api });
        assert.match(await ct.retornoTarjeta('tok1', { api }), /tarjeta_no_inscrita/);
        assert.equal(ll.cargos.length, 0);
        assert.match(await ct.abrirEnlaceTarjeta(token, { api }), /flow\.test/, 'el mismo enlace vuelve a llevar a Flow');
    });
    test('I01b · se guardó la tarjeta pero el cargo rechazó → queda guardada, factura impaga, sin reintento', async () => {
        const { api, ll, st } = falsoFlow();
        st.cargo = (a) => ({ estado: 'rechazado', monto: a.monto, commerceOrder: a.commerceOrder, flowOrder: ++ordenFlow, errorCodigo: '-6', errorMensaje: 'rechazo del banco' });
        const { empresaId, cobroId } = await caso({ inscrita: false });
        const token = (await ct.crearEnlaceTarjeta({ organizacionId: ORG, empresaId, cobroId })).url.split('/').pop();
        await ct.abrirEnlaceTarjeta(token, { api });
        assert.match(await ct.retornoTarjeta('tok1', { api }), /guardada_cargo_fallido/);
        assert.equal(ll.cargos.length, 1);
        const [cm] = await pg.sql('SELECT estado FROM cobro_mensual WHERE id = $1', [cobroId]);
        assert.equal(cm.estado, 'PENDIENTE_PAGO');
        assert.equal((await cargosDe(cobroId))[0].estado, 'rechazado');
    });
    test('C · enlace de una factura que ya se pagó → no lleva a Flow', async () => {
        const { api, ll } = falsoFlow();
        const { empresaId, cobroId } = await caso({ inscrita: false, estado: 'PAGADA' });
        const token = (await ct.crearEnlaceTarjeta({ organizacionId: ORG, empresaId, cobroId })).url.split('/').pop();
        assert.match(await ct.abrirEnlaceTarjeta(token, { api }), /ya_pagada/);
        assert.equal(ll.crear.length + ll.inscribir.length, 0);
    });
    test('I05 · en la base solo queda el HASH del token, y un token inventado no sirve', async () => {
        const { api } = falsoFlow();
        const { empresaId, cobroId } = await caso({ inscrita: false });
        const token = (await ct.crearEnlaceTarjeta({ organizacionId: ORG, empresaId, cobroId })).url.split('/').pop();
        const filas = await pg.sql('SELECT token_hash FROM flow_inscripcion');
        assert.ok(filas.every((f) => f.token_hash !== token && f.token_hash.length === 64));
        assert.match(await ct.abrirEnlaceTarjeta('inventado123', { api }), /desconocido/);
    });
    test('C · enlace vencido → no lleva a Flow', async () => {
        const { api } = falsoFlow();
        const { empresaId, cobroId } = await caso({ inscrita: false });
        const token = (await ct.crearEnlaceTarjeta({ organizacionId: ORG, empresaId, cobroId })).url.split('/').pop();
        await pg.sql(`UPDATE flow_inscripcion SET vence_at = now() - interval '1 day'`);
        assert.match(await ct.abrirEnlaceTarjeta(token, { api }), /enlace_vencido/);
    });
});

describe('La corrida del día 3', () => {
    test('C01 P / C01a C · cobra al impago y NO al que ya pagó por Flow', async () => {
        const { api, ll } = falsoFlow();
        const impaga = await caso({ nombre: 'IMPAGA SPA' });
        const pagada = await caso({ nombre: 'PAGO EL 28 SPA' });
        await pg.sql(`INSERT INTO pago_flow (organizacion_id, commerce_order, origen, cobro_id, asunto, monto, estado)
                      VALUES ($1, 'SPLINK1', 'cobro', $2, 'pago del 28', 71995, 'pagado')`, [ORG, pagada.cobroId]);
        const r = await corrida(api);
        assert.equal(r.cobrados.length, 1);
        assert.equal(r.cobrados[0].empresa, 'IMPAGA SPA');
        assert.equal(ll.cargos.length, 1);
        assert.equal((await cargosDe(pagada.cobroId)).length, 0);
    });
    test('C02 C · la corrida no corre dos veces el mismo día (dos servidores)', async () => {
        const { api, ll } = falsoFlow();
        await caso();
        const [a, b] = await Promise.all([corrida(api), corrida(api)]);
        assert.ok([a, b].some((x) => x.omitida === 'ya corrió hoy'));
        assert.equal(ll.cargos.length, 1);
        assert.equal((await corrida(api)).omitida, 'ya corrió hoy');
    });
    test('C02 C · dos cargos a la vez sobre la misma factura → sale uno solo', async () => {
        const { api, ll } = falsoFlow();
        const { cobroId } = await caso();
        const rs = await Promise.all([1, 2, 3].map(() => ct.cobrarCobro({ organizacionId: ORG, cobroId, intento: 1 }, { api })));
        assert.equal(ll.cargos.length, 1);
        assert.equal(rs.filter((x) => x.estado === 'pagado').length, 1);
    });
    test('RQ-12 C · si no se pueden traer los pagos de Flow, ese día no se cobra (y se reintenta)', async () => {
        const { api, ll } = falsoFlow();
        await caso();
        const avisos = [];
        const r = await corrida(api, { sincronizar: async () => { throw new Error('Flow caído'); }, avisar: async (a) => { avisos.push(a); } });
        assert.ok(r.fallida);
        assert.equal(ll.cargos.length, 0);
        assert.equal(avisos.length, 1);
        const r2 = await corrida(api);
        assert.equal(r2.cobrados.length, 1, 'la pasada de las 12:00 sí cobra');
    });
    test('RQ-12 C · banco sin leer hace horas → no se cobra', async () => {
        const { api, ll } = falsoFlow();
        await caso();
        const r = await corrida(api, { banco: async () => ({ alDia: false, motivo: 'el banco no se lee hace más de 6 horas' }) });
        assert.match(r.fallida, /banco/);
        assert.equal(ll.cargos.length, 0);
    });
    test('C03 · Flow no responde pero SÍ cobró → se pregunta por la orden y queda pagado, sin segundo cargo', async () => {
        const { api, ll, st } = falsoFlow();
        const { cobroId } = await caso();
        st.cargo = async (a) => { st.ordenes.set(a.commerceOrder, { estado: 'pagado', monto: a.monto, commerceOrder: a.commerceOrder, flowOrder: ++ordenFlow }); throw new ErrorFlow('Flow no respondió a tiempo.'); };
        await corrida(api);
        assert.equal(ll.cargos.length, 1);
        assert.equal((await cargosDe(cobroId))[0].estado, 'pagado');
        assert.equal((await pagosDe(cobroId))[0].estado, 'pagado');
    });
    test('C03 · Flow no responde a nada → «dudoso», bloquea, y al día siguiente se confirma sin cobrar otra vez', async () => {
        const { api, ll, st } = falsoFlow();
        const { cobroId } = await caso();
        st.cargo = async (a) => { st.ordenes.set(a.commerceOrder, { estado: 'pagado', monto: a.monto, commerceOrder: a.commerceOrder, flowOrder: ++ordenFlow }); throw new ErrorFlow('Flow no respondió a tiempo.'); };
        st.estadoPorOrden = async () => { throw new ErrorFlow('No se pudo conectar con Flow'); };
        const r = await corrida(api);
        assert.equal(r.dudosos.length, 1);
        assert.equal((await cargosDe(cobroId))[0].estado, 'dudoso');
        // Al día siguiente Flow responde: confirma el cargo y no cobra otra vez.
        st.estadoPorOrden = null;
        await pg.sql(`UPDATE cargo_tarjeta SET updated_at = now() - interval '1 hour'`);
        const r2 = await corrida(api, { hoy: '2026-12-04' });
        assert.equal(r2.dudososResueltos.resueltos, 1);
        assert.equal(ll.cargos.length, 1);
        assert.equal((await cargosDe(cobroId))[0].estado, 'pagado');
    });
    test('C08 · rechaza el 3 → el 4 no, el 5 reintenta (intento 2); después no más', async () => {
        const { api, ll, st } = falsoFlow();
        const { cobroId } = await caso();
        st.cargo = (a) => ({ estado: 'rechazado', monto: a.monto, commerceOrder: a.commerceOrder, flowOrder: ++ordenFlow, errorCodigo: '-8', errorMensaje: 'tarjeta vencida' });
        const r3 = await corrida(api);
        assert.equal(r3.rechazados[0].motivo, 'tarjeta vencida');
        await pg.sql(`UPDATE cargo_tarjeta SET created_at = '2026-12-03 09:00:00-03'`);
        await corrida(api, { hoy: '2026-12-04' });
        assert.equal(ll.cargos.length, 1);
        await corrida(api, { hoy: '2026-12-05' });
        assert.equal(ll.cargos.length, 2);
        assert.deepEqual((await cargosDe(cobroId)).map((x) => x.intento), [1, 2]);
        await pg.sql(`UPDATE cargo_tarjeta SET created_at = '2026-12-05 09:00:00-03' WHERE intento = 2`);
        await corrida(api, { hoy: '2026-12-06' });
        assert.equal(ll.cargos.length, 2, 'nunca un tercer intento automático');
    });
    test('RQ-19 · modo prueba: solo la empresa propia', async () => {
        const { api } = falsoFlow();
        await caso({ nombre: 'CLIENTE SPA' });
        await caso({ nombre: 'LA OFICINA', principal: true });
        const r = await corrida(api, { soloPrincipal: true });
        assert.deepEqual(r.cobrados.map((x) => x.empresa), ['LA OFICINA']);
    });
    test('RQ-18 · límite diario: lo que no cabe queda para mañana', async () => {
        const { api, ll } = falsoFlow();
        await caso({ nombre: 'A SPA' }); await caso({ nombre: 'B SPA' }); await caso({ nombre: 'C SPA' });
        const r = await corrida(api, { limite: 2 });
        assert.equal(ll.cargos.length, 2);
        assert.equal(r.porLimite, 1);
        const r2 = await corrida(api, { hoy: '2026-12-04' });
        assert.equal(r2.cobrados.length, 1);
    });
    test('apagado (FLOW_CARGO_AUTOMATICO) → no hace nada', async () => {
        const { api, ll } = falsoFlow();
        await caso();
        assert.match((await corrida(api, { encendido: false })).omitida, /apagado/);
        assert.equal(ll.cargos.length, 0);
    });
});

// 23-12-2026: dos huecos por donde se podía cobrar dos veces, y el cobro de más.
describe('Nunca cobrarle a quien quizá ya pagó', () => {
    // Un pago por el botón de la web: llega sin factura, solo con el correo del cliente.
    const pagoSuelto = (monto, dia, pagador = 'pago@cliente.cl', origen = 'historico') => pg.sql(
        `INSERT INTO pago_flow (organizacion_id, commerce_order, origen, asunto, monto, estado, pagador, fecha_pago)
         VALUES ($1, $2, $3, 'Pago Simple Pyme', $4, 'pagado', $5, $6::timestamptz)`,
        [ORG, `WEB${Math.random()}`, origen, monto, pagador, `${dia} 12:00:00-03`]);

    test('C · pagó por el botón de la web, sin factura → no se cobra, queda para revisar', async () => {
        const { api, ll } = falsoFlow();
        const { cobroId } = await caso();
        await pagoSuelto(70000, '2026-12-01');   // ni siquiera el monto exacto
        const r = await corrida(api);
        assert.equal(ll.cargos.length, 0);
        assert.equal(r.cobrados.length, 0);
        assert.equal((await cargosDe(cobroId)).length, 0);
        assert.equal((await ct.cobrarAhora({ organizacionId: ORG, cobroId, usuario: { nombre: 'Matías' } }, { api })).estado, 'saltado', 'a mano tampoco');
        assert.equal(ll.cargos.length, 0);
    });
    test('P · el pago suelto es de otro cliente, o muy anterior a la factura → sí se cobra', async () => {
        const { api, ll } = falsoFlow();
        await caso();
        await pagoSuelto(70000, '2026-12-01', 'otro@cliente.cl');
        await pagoSuelto(70000, '2026-10-05');
        await corrida(api);
        assert.equal(ll.cargos.length, 1);
    });
    test('C · no se puede leer quién ya pagó → la corrida no cobra, avisa y se reintenta', async () => {
        const { api, ll } = falsoFlow();
        await caso();
        const avisos = [];
        const r = await corrida(api, { leerSenales: async () => { throw new Error('base ocupada'); }, avisar: async (a) => { avisos.push(a); } });
        assert.equal(r.fallida, 'base ocupada');
        assert.equal(ll.cargos.length, 0);
        assert.equal(avisos.length, 1);
        assert.equal((await corrida(api)).cobrados.length, 1, 'la pasada siguiente sí cobra');
    });
    test('C · lo mismo al cobrar una sola factura', async () => {
        const { api, ll } = falsoFlow();
        const { cobroId } = await caso();
        const r = await ct.cobrarCobro({ organizacionId: ORG, cobroId, intento: 1 }, { api, leerSenales: async () => { throw new Error('base ocupada'); } });
        assert.equal(r.estado, 'saltado');
        assert.equal(ll.cargos.length, 0);
    });
    test('C · una factura puntual no se cobra sola', async () => {
        const { api, ll } = falsoFlow();
        await caso({ puntual: true });
        const r = await corrida(api);
        assert.match(r.revisar[0].motivo, /puntual/);
        assert.equal(ll.cargos.length, 0);
    });
    test('C · más del doble de lo que pagó los meses anteriores → revisar', async () => {
        const { api, ll } = falsoFlow();
        const { empresaId, cobroId } = await caso({ neto: 130000 });
        await pg.sql(`INSERT INTO cobro_mensual (organizacion_id, empresa_id, periodo, monto_esperado, folio, tipo_dte, estado, empresa_plan_id)
                      SELECT organizacion_id, empresa_id, '2026-10-01', 60000, '1500', '33', 'PAGADA', empresa_plan_id FROM cobro_mensual WHERE id = $1`, [cobroId]);
        const r = await corrida(api);
        assert.match(r.revisar[0].motivo, /doble/);
        assert.equal(ll.cargos.length, 0);
        void empresaId;
    });
    test('el servidor se cayó a mitad de la corrida → otra pasada la termina sin repetir', async () => {
        const { api, ll } = falsoFlow();
        await caso({ nombre: 'A SPA' });
        await corrida(api);
        await caso({ nombre: 'B SPA' });
        await pg.sql(`UPDATE cargo_corrida SET estado = 'corriendo', updated_at = now() - interval '10 minutes'`);
        assert.equal((await corrida(api)).omitida, 'ya corrió hoy', 'puede seguir viva: no se pisa');
        await pg.sql(`UPDATE cargo_corrida SET updated_at = now() - interval '2 hours'`);
        assert.deepEqual((await corrida(api)).cobrados.map((x) => x.empresa), ['B SPA']);
        assert.equal(ll.cargos.length, 2);
    });
    test('un cargo sin confirmar se aclara en la pasada de las 12:00, no al día siguiente', async () => {
        const { api, ll, st } = falsoFlow();
        const { cobroId } = await caso();
        st.cargo = async (a) => { st.ordenes.set(a.commerceOrder, { estado: 'pagado', monto: a.monto, commerceOrder: a.commerceOrder, flowOrder: ++ordenFlow }); throw new ErrorFlow('sin respuesta'); };
        st.estadoPorOrden = async () => { throw new ErrorFlow('sin conexión'); };
        await corrida(api);
        st.estadoPorOrden = null;
        await pg.sql(`UPDATE cargo_tarjeta SET updated_at = now() - interval '1 hour'`);
        assert.equal((await corrida(api)).omitida, 'ya corrió hoy');
        assert.equal((await cargosDe(cobroId))[0].estado, 'pagado');
        assert.equal(ll.cargos.length, 1);
    });
});

describe('Lo que hace el equipo', () => {
    test('RQ-60 · dar de baja: se borra en Flow y no se cobra más', async () => {
        const { api, ll } = falsoFlow();
        const { empresaId } = await caso();
        await ct.darDeBaja({ organizacionId: ORG, empresaId, usuario: { nombre: 'Matías' } }, { api });
        assert.equal(ll.borrar.length, 1);
        await corrida(api);
        assert.equal(ll.cargos.length, 0);
    });
    test('RQ-20 · pausa del mes: ese mes no se cobra; sin motivo no se puede pausar', async () => {
        const { api, ll } = falsoFlow();
        const { empresaId } = await caso();
        await assert.rejects(ct.pausar({ organizacionId: ORG, empresaId, mes: '2026-12', motivo: '' }), /motivo/);
        await ct.pausar({ organizacionId: ORG, empresaId, mes: '2026-12', motivo: 'acuerdo de pago', usuario: { nombre: 'Matías' } });
        await corrida(api);
        assert.equal(ll.cargos.length, 0);
    });
    test('RQ-50 · «Cobrar ahora» a mano usa el intento 3+ y respeta lo ya cobrado', async () => {
        const { api, ll } = falsoFlow();
        const { cobroId } = await caso();
        const r = await ct.cobrarAhora({ organizacionId: ORG, cobroId, usuario: { nombre: 'Matías' } }, { api });
        assert.equal(r.estado, 'pagado');
        assert.equal((await cargosDe(cobroId))[0].intento, 3);
        const r2 = await ct.cobrarAhora({ organizacionId: ORG, cobroId, usuario: { nombre: 'Matías' } }, { api });
        assert.equal(r2.estado, 'saltado');
        assert.equal(ll.cargos.length, 1);
    });
    test('RQ-47 · la vista previa dice a quién, cuánto y por qué no, sin cobrar', async () => {
        const { api, ll } = falsoFlow();
        await caso({ nombre: 'IMPAGA SPA' });
        await caso({ nombre: 'PAGADA SPA', estado: 'PAGADA' });
        const v = await ct.vistaPrevia({ organizacionId: ORG, hoy: '2026-12-03', soloPrincipal: false });
        assert.deepEqual(v.map((x) => [x.empresa, x.accion, x.monto]), [['IMPAGA SPA', 'cobrar', 71995]]);
        assert.equal(ll.cargos.length, 0);
        void api;
    });
});
