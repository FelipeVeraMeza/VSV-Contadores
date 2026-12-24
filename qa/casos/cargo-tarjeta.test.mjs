// ============================================================================
// COBRO CON TARJETA INSCRITA · de punta a punta · 09-12-2026
// ----------------------------------------------------------------------------
// services/flow/cargoTarjeta.js contra un Postgres DESECHABLE (PGlite, con la
// estructura de producción de qa/fixtures/esquema-bancos.sql + la migración
// 2026-12-09_flow_tarjeta.sql) y un Flow FALSO que anota cada llamada: así se
// cuenta exactamente cuántos cargos salieron. Ni Flow ni la base real se tocan.
//
// Lo que más importa: NUNCA un cargo que nadie pidió, ni dos por la misma factura.
// ============================================================================
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { abrirPostgres, ORG, OTRA_ORG } from '../rentaPostgres.mjs';

let pg; let ct; let tc; let mt; let ErrorFlow;
// Prendido y para todos: desde el 23-12-2026 apagado no se ofrece ni se cobra nada
// (punto 70). El caso apagado y el modo prueba tienen sus propias pruebas abajo.
const PRENDIDO = { FLOW_CARGO_AUTOMATICO: '1', FLOW_CARGO_MODO_PRUEBA: '0', ENLACES_SECRETO: 'qa-secreto' };
let correos = [];

before(async () => {
    Object.assign(process.env, PRENDIDO);
    pg = await abrirPostgres({
        esquema: './fixtures/esquema-bancos.sql',
        migraciones: ['../src/DatabaseThings/migrations/2026-12-09_flow_tarjeta.sql',
            '../src/DatabaseThings/migrations/2026-12-23_tarjeta_autorizacion.sql'],
    });
    ct = await import('../../src/services/flow/cargoTarjeta.js');
    tc = await import('../../src/services/flow/tarjetaCorreos.js');
    mt = await import('../../src/services/flow/miTarjeta.js');
    tc.envioTarjeta.fn = async (m) => { correos.push(m); };
    ({ ErrorFlow } = await import('../../src/services/flow/flowApi.js'));
});
after(async () => { await pg?.cerrar(); });

beforeEach(async () => {
    Object.assign(process.env, PRENDIDO);
    correos = [];
    await pg.db.exec(`DELETE FROM conciliacion_pago; DELETE FROM movimientos_bancarios; DELETE FROM bitacora_sistema;
                  DELETE FROM cargo_corrida; DELETE FROM cargo_tarjeta; DELETE FROM cargo_solicitud; DELETE FROM pago_flow; DELETE FROM flow_inscripcion;
                  DELETE FROM flow_cliente; DELETE FROM cobro_abono; DELETE FROM cobro_mensual; DELETE FROM cuenta_bancaria; DELETE FROM empresa;`);
});

// Flow falso. `st` cambia su comportamiento; `ll` anota lo que se le pidió.
let ordenFlow = 5000; let clienteFlow = 0;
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
        crearCliente: async (a) => { ll.crear.push(a); return { customerId: `cus_qa${++clienteFlow}` }; },
        iniciarInscripcion: async (a) => { ll.inscribir.push(a); const t = `tok${ll.inscribir.length}`; return { token: t, enlace: `https://flow.test/registro?token=${t}` }; },
        // Flow dice de qué cliente es la tarjeta: el último que abrió la página.
        estadoInscripcion: async () => ({ customerId: ll.inscribir.at(-1)?.customerId || null, ...st.inscripcion }),
        obtenerCliente: async (id) => (st.cliente ? st.cliente(id) : { customerId: id, tarjetaUltimos: null }),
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
// `pedida`: alguien pidió cobrarla el 1 de diciembre, para el 3 (regla del 23-12).
async function caso({ nombre = 'CLIENTE QA SPA', principal = false, inscrita = true, neto = 60500, estado = 'PENDIENTE_PAGO', puntual = false, pedida = true } = {}) {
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
    if (inscrita && pedida && estado === 'PENDIENTE_PAGO') await pedir([{ cobroId: c.id, monto: Math.round(neto * 1.19), revisado: true }]);
    return { empresaId: e.id, cobroId: c.id };
}
const QUIEN = { nombre: 'Matías' };
const pedir = (cobros, extra = {}) => ct.pedirCobros({ organizacionId: ORG, cobros, espera: 2, usuario: QUIEN, hoy: '2026-12-01', ...extra });
const pedidosDe = (cobroId) => pg.sql(`SELECT id, estado, monto::int AS monto, to_char(cobrar_el, 'YYYY-MM-DD') AS dia, motivo FROM cargo_solicitud WHERE cobro_id = $1 ORDER BY created_at`, [cobroId]);

const corrida = (api, extra = {}) => ct.corridaDelDia({
    organizacionId: ORG, hoy: '2026-12-03', api, encendido: true, soloPrincipal: false, limite: 40,
    sincronizar: async () => ({ leidos: 0 }), banco: async () => ({ alDia: true }), avisar: async () => {},
    ...extra,
});
const cargosDe = (cobroId) => pg.sql('SELECT intento, estado, origen, commerce_order FROM cargo_tarjeta WHERE cobro_id = $1 ORDER BY intento', [cobroId]);
const pagosDe = (cobroId) => pg.sql(`SELECT origen, estado, revision, round(monto)::int AS monto FROM pago_flow WHERE cobro_id = $1`, [cobroId]);

describe('Registrar la tarjeta solo la guarda', () => {
    test('I01 P · enlace → Flow → vuelta: queda guardada y NO se cobra nada', async () => {
        const { api, ll } = falsoFlow();
        const { empresaId, cobroId } = await caso({ inscrita: false });
        const enlace = await ct.crearEnlaceTarjeta({ organizacionId: ORG, empresaId, cobroId });
        const token = enlace.url.split('/').pop();
        assert.equal((await ct.abrirEnlaceTarjeta(token, { api })), 'https://flow.test/registro?token=tok1');
        assert.equal(ll.crear.length, 1, 'crea el cliente en Flow una vez');
        const destino = await ct.retornoTarjeta('tok1', { api });
        assert.match(destino, /estado=tarjeta_inscrita/); assert.match(destino, /ultimos=4242/);
        assert.equal(ll.cargos.length, 0);
        const [fc] = await pg.sql('SELECT estado, tarjeta_ultimos FROM flow_cliente WHERE empresa_id = $1', [empresaId]);
        assert.deepEqual(fc, { estado: 'inscrita', tarjeta_ultimos: '4242' });
        assert.equal((await pg.sql('SELECT estado FROM cobro_mensual WHERE id = $1', [cobroId]))[0].estado, 'PENDIENTE_PAGO');
        assert.deepEqual([await pagosDe(cobroId), await cargosDe(cobroId), await pedidosDe(cobroId)], [[], [], []]);
        // Y las pasadas siguientes tampoco: nadie lo pidió.
        for (const hoy of ['2026-12-03', '2026-12-05', '2026-12-31']) await corrida(api, { hoy });
        assert.equal(ll.cargos.length, 0);
    });
    test('I01b P · se registra sin ninguna factura de por medio (paga por transferencia)', async () => {
        const { api, ll } = falsoFlow();
        const { empresaId } = await caso({ inscrita: false, estado: 'PAGADA' });
        const token = (await ct.crearEnlaceTarjeta({ organizacionId: ORG, empresaId })).url.split('/').pop();
        await ct.abrirEnlaceTarjeta(token, { api });
        assert.match(await ct.retornoTarjeta('tok1', { api }), /tarjeta_inscrita/);
        assert.equal(ll.cargos.length, 0);
    });
    test('I04 C · volver dos veces de Flow (o recargar) no hace nada más', async () => {
        const { api, ll } = falsoFlow();
        const { empresaId, cobroId } = await caso({ inscrita: false });
        const token = (await ct.crearEnlaceTarjeta({ organizacionId: ORG, empresaId, cobroId })).url.split('/').pop();
        await ct.abrirEnlaceTarjeta(token, { api });
        await ct.retornoTarjeta('tok1', { api });
        assert.match(await ct.retornoTarjeta('tok1', { api }), /enlace_usado/);
        assert.match(await ct.abrirEnlaceTarjeta(token, { api }), /enlace_usado/);
        assert.equal(ll.inscribir.length, 1);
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
    test('P · la factura del correo ya se pagó → igual puede guardar su tarjeta', async () => {
        const { api } = falsoFlow();
        const { empresaId, cobroId } = await caso({ inscrita: false, estado: 'PAGADA' });
        const token = (await ct.crearEnlaceTarjeta({ organizacionId: ORG, empresaId, cobroId })).url.split('/').pop();
        assert.match(await ct.abrirEnlaceTarjeta(token, { api }), /flow\.test/);
    });
    test('P · la lista para copiar enlaces trae a quien no tiene tarjeta, deba o no', async () => {
        await caso({ nombre: 'CON TARJETA SPA' });
        await caso({ nombre: 'AL DIA SPA', inscrita: false, estado: 'PAGADA' });
        const { empresaId } = await caso({ nombre: 'SIN CORREO SPA', inscrita: false });
        await pg.sql(`UPDATE empresa SET email_corporativo = NULL WHERE id = $1`, [empresaId]);
        assert.deepEqual((await ct.sinTarjeta(ORG)).map((x) => [x.empresa, x.sinCorreo]), [['AL DIA SPA', false], ['SIN CORREO SPA', true]]);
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

// ============================================================================
// EL PEDIDO DE COBRO · regla de Felipe del 23-12-2026
// ============================================================================
describe('Nunca se cobra sin que alguien lo pida, y hay 1 o 2 días para cancelar', () => {
    test('C · sin pedido, todo diciembre y enero sin un solo cargo', async () => {
        const { api, ll } = falsoFlow();
        await caso({ pedida: false });
        for (let d = 1; d <= 31; d++) await corrida(api, { hoy: `2026-12-${String(d).padStart(2, '0')}` });
        await corrida(api, { hoy: '2027-01-03' });
        assert.equal(ll.cargos.length, 0);
    });
    test('P · pedida el 1 a 2 días: el 1 y el 2 nada, el 3 se carga el monto visto', async () => {
        const { api, ll } = falsoFlow();
        const { cobroId } = await caso({ pedida: false });
        const r = await pedir([{ cobroId, monto: 71995 }]);
        assert.equal(r.dia, '2026-12-03'); assert.equal(r.programadas.length, 1); assert.deepEqual(r.fuera, []);
        await corrida(api, { hoy: '2026-12-01' }); await corrida(api, { hoy: '2026-12-02' });
        assert.equal(ll.cargos.length, 0);
        const c = await corrida(api, { hoy: '2026-12-03' });
        assert.equal(c.cobrados.length, 1); assert.equal(ll.cargos[0].monto, 71995, '60.500 + 19 %');
        assert.deepEqual((await pedidosDe(cobroId)).map((x) => x.estado), ['cobrada']);
        assert.deepEqual(await pagosDe(cobroId), [{ origen: 'tarjeta', estado: 'pagado', revision: 'por_revisar', monto: 71995 }], 'queda en «Pagos por aprobar»');
        assert.equal((await pg.sql('SELECT creado_por FROM cargo_tarjeta'))[0].creado_por, 'Matías', 'queda quién lo pidió');
    });
    test('la espera: 1 día o 2; nunca el mismo día aunque se pida 0', async () => {
        for (const [espera, dia] of [[1, '2026-12-02'], [2, '2026-12-03'], [0, '2026-12-03'], [-5, '2026-12-03'], ['ya', '2026-12-03'], [30, '2026-12-03']]) {
            const { cobroId } = await caso({ pedida: false });
            assert.equal((await pedir([{ cobroId, monto: 71995 }], { espera })).dia, dia, String(espera));
        }
    });
    test('C · se cancela a tiempo → no se cobra; cancelar de nuevo dice que ya no estaba', async () => {
        const { api, ll } = falsoFlow();
        const { cobroId } = await caso();
        const [p] = await pedidosDe(cobroId);
        await ct.cancelarCobro({ organizacionId: ORG, solicitudId: p.id, usuario: QUIEN });
        await corrida(api);
        assert.equal(ll.cargos.length, 0);
        assert.equal((await pedidosDe(cobroId))[0].estado, 'cancelada');
        await assert.rejects(ct.cancelarCobro({ organizacionId: ORG, solicitudId: p.id }), /ya no estaba/);
    });
    test('C · cancelar después del cargo, o un pedido de otra organización → no', async () => {
        const { api } = falsoFlow();
        const { cobroId } = await caso();
        const [p] = await pedidosDe(cobroId);
        await assert.rejects(ct.cancelarCobro({ organizacionId: OTRA_ORG, solicitudId: p.id }), (e) => e.status === 404);
        await corrida(api);
        await assert.rejects(ct.cancelarCobro({ organizacionId: ORG, solicitudId: p.id }), /ya se mandó/);
        assert.equal((await pedidosDe(cobroId))[0].estado, 'cobrada');
    });
    test('C · cancelar y cobrar en el mismo instante → una cosa o la otra, nunca las dos', async () => {
        for (let i = 0; i < 6; i++) {
            const { api, ll } = falsoFlow();
            const { cobroId } = await caso({ nombre: `CARRERA ${i} SPA` });
            const [p] = await pedidosDe(cobroId);
            const cobrar = () => ct.cobrarCobro({ organizacionId: ORG, cobroId, hoy: '2026-12-03' }, { api });
            const cancelar = () => ct.cancelarCobro({ organizacionId: ORG, solicitudId: p.id }).then(() => 'cancelado', () => 'tarde');
            const [a, b] = await Promise.all(i % 2 ? [cancelar(), cobrar()] : [cobrar(), cancelar()]);
            const cancelado = [a, b].includes('cancelado');
            assert.equal(ll.cargos.length, cancelado ? 0 : 1);
            assert.equal((await pedidosDe(cobroId))[0].estado, cancelado ? 'cancelada' : 'cobrada');
        }
    });
    test('C · el monto que se vio en pantalla no es el que debe → no se programa', async () => {
        const { cobroId } = await caso({ pedida: false });
        for (const monto of [60500, 71994, 0, null, undefined, 'mucho']) {
            const r = await pedir([{ cobroId, monto }]);
            assert.equal(r.programadas.length, 0); assert.match(r.fuera[0].motivo, /ahora debe \$71\.995/);
        }
        assert.deepEqual(await pedidosDe(cobroId), []);
    });
    test('C · EL CASO DE FELIPE: el monto estaba malo y se corrige dentro del plazo → no se cobra el malo', async () => {
        const { api, ll } = falsoFlow(); const avisos = [];
        const { cobroId } = await caso();
        await pg.sql('UPDATE cobro_mensual SET monto_facturado = 50000 WHERE id = $1', [cobroId]);
        const r = await corrida(api, { avisar: async (a) => { avisos.push(a); } });
        assert.equal(ll.cargos.length, 0);
        assert.match(r.cerrados[0].motivo, /se pidió cobrar \$71\.995 y ahora debe \$59\.500/);
        assert.equal((await pedidosDe(cobroId))[0].estado, 'detenida');
        assert.match(avisos[0].descripcion, /no se cobraron \(1\)/);
        // Se pide de nuevo con el monto bueno.
        assert.equal((await pedir([{ cobroId, monto: 59500 }], { hoy: '2026-12-03' })).dia, '2026-12-05');
        await corrida(api, { hoy: '2026-12-05' });
        assert.deepEqual(ll.cargos.map((x) => x.monto), [59500]);
    });
    test('P · pedirla de nuevo con el monto corregido reemplaza el pedido viejo, sin esperar a la pasada', async () => {
        const { cobroId } = await caso();
        await pg.sql('UPDATE cobro_mensual SET monto_facturado = 50000 WHERE id = $1', [cobroId]);
        assert.equal((await pedir([{ cobroId, monto: 59500 }])).programadas.length, 1);
        assert.deepEqual((await pedidosDe(cobroId)).map((x) => [x.estado, x.monto]), [['detenida', 71995], ['programada', 59500]]);
    });
    test('C · la piden dos veces, o dos personas a la vez → un solo pedido', async () => {
        const { cobroId } = await caso({ pedida: false });
        const rs = await Promise.all([1, 2, 3].map(() => pedir([{ cobroId, monto: 71995 }, { cobroId, monto: 71995 }])));
        assert.equal(rs.reduce((s, r) => s + r.programadas.length, 0), 1);
        assert.match((await pedir([{ cobroId, monto: 71995 }])).fuera[0].motivo, /ya está pedida: se cobra el 03-12-2026/);
        assert.equal((await pedidosDe(cobroId)).length, 1);
    });
    test('C · con avisos (puntual, el doble, deuda vieja) no pasa sin que alguien la revise', async () => {
        const { cobroId } = await caso({ puntual: true, pedida: false });
        assert.match((await pedir([{ cobroId, monto: 71995 }])).fuera[0].motivo, /revisarla antes: es una factura puntual/);
        assert.match((await pedir([{ cobroId, monto: 71995 }], { hoy: '2027-01-10' })).fuera[0].motivo, /mes anterior/);
        assert.equal((await pedir([{ cobroId, monto: 71995, revisado: true }])).programadas.length, 1);
    });
    test('C · más del doble de lo que pagó los meses anteriores → aviso', async () => {
        const { cobroId } = await caso({ neto: 130000, pedida: false });
        await pg.sql(`INSERT INTO cobro_mensual (organizacion_id, empresa_id, periodo, monto_esperado, folio, tipo_dte, estado, empresa_plan_id)
                      SELECT organizacion_id, empresa_id, '2026-10-01', 60000, '1500', '33', 'PAGADA', empresa_plan_id FROM cobro_mensual WHERE id = $1`, [cobroId]);
        assert.match((await pedir([{ cobroId, monto: 154700 }])).fuera[0].motivo, /doble/);
    });
    test('C · sobre el tope de Flow, sin tarjeta o ya pagada no se puede pedir ni revisándola', async () => {
        const grande = await caso({ neto: 300000, pedida: false }); const sin = await caso({ inscrita: false }); const pagada = await caso({ estado: 'PAGADA' });
        const r = await pedir([{ cobroId: grande.cobroId, monto: 357000, revisado: true }, { cobroId: sin.cobroId, monto: 71995, revisado: true }, { cobroId: pagada.cobroId, monto: 71995, revisado: true }]);
        assert.equal(r.programadas.length, 0);
        assert.deepEqual(r.fuera.map((x) => /tope|tarjeta|pagada/.exec(x.motivo)?.[0]), ['tope', 'tarjeta', 'pagada']);
    });
    test('C · no se puede revisar quién ya pagó → no se programa nada', async () => {
        const { cobroId } = await caso({ pedida: false });
        await assert.rejects(ct.pedirCobros({ organizacionId: ORG, cobros: [{ cobroId, monto: 71995 }], hoy: '2026-12-01' }, { leerSenales: async () => { throw new Error('base ocupada'); } }), /no se programó nada/);
        assert.deepEqual(await pedidosDe(cobroId), []);
        await assert.rejects(pedir([]), /al menos una/);
    });
    test('C · pagó entre el pedido y el cargo → se cierra con el motivo', async () => {
        const { api, ll } = falsoFlow();
        const { cobroId } = await caso();
        await pg.sql(`UPDATE cobro_mensual SET estado = 'PAGADA' WHERE id = $1`, [cobroId]);
        await corrida(api);
        assert.equal(ll.cargos.length, 0);
        // La vista previa solo mira lo que está por pagar: el pedido de una pagada también se cierra.
        assert.equal((await pedidosDe(cobroId))[0].estado, 'detenida');
    });
    test('C · el servidor estuvo caído dos semanas → no aparece un cargo viejo', async () => {
        const { api, ll } = falsoFlow();
        const { cobroId } = await caso();
        await corrida(api, { hoy: '2026-12-17' });
        assert.equal(ll.cargos.length, 0); assert.match((await pedidosDe(cobroId))[0].motivo, /era para el 03-12-2026/);
    });
    test('C · dar de baja la tarjeta cancela lo pedido', async () => {
        const { api } = falsoFlow();
        const { empresaId, cobroId } = await caso();
        await ct.darDeBaja({ organizacionId: ORG, empresaId, usuario: QUIEN }, { api });
        assert.deepEqual((await pedidosDe(cobroId)).map((x) => [x.estado, x.motivo]), [['cancelada', 'se dio de baja la tarjeta']]);
    });
    test('C · LA BASE LO EXIGE: un cargo sin pedido no se puede ni guardar', async () => {
        const { empresaId, cobroId } = await caso({ pedida: false });
        await assert.rejects(pg.sql(`INSERT INTO cargo_tarjeta (organizacion_id, empresa_id, cobro_id, intento, commerce_order, monto, origen) VALUES ($1, $2, $3, 1, 'TJ-X', 1000, 'automatico')`, [ORG, empresaId, cobroId]), /cargo_tarjeta_con_pedido_check/);
    });
    test('P · rechazó dos veces → se puede pedir otra vez, con otra orden en Flow', async () => {
        const { api, ll, st } = falsoFlow();
        const { cobroId } = await caso();
        const cobrar = st.cargo;
        st.cargo = (a) => ({ estado: 'rechazado', monto: a.monto, commerceOrder: a.commerceOrder, flowOrder: ++ordenFlow });
        await corrida(api); await pg.sql(`UPDATE cargo_tarjeta SET created_at = '2026-12-03 09:00:00-03'`);
        await corrida(api, { hoy: '2026-12-05' });
        assert.equal((await pedidosDe(cobroId))[0].estado, 'rechazada');
        await pg.sql(`UPDATE cargo_tarjeta SET created_at = '2026-12-05 09:00:00-03' WHERE intento = 2`);
        assert.match((await pedir([{ cobroId, monto: 71995 }], { hoy: '2026-12-08' })).fuera[0].motivo, /ya rechazó el 05-12-2026/);
        await pedir([{ cobroId, monto: 71995, revisado: true }], { hoy: '2026-12-08', espera: 1 });
        st.cargo = cobrar;
        assert.equal((await corrida(api, { hoy: '2026-12-09' })).cobrados.length, 1);
        assert.equal(new Set(ll.cargos.map((x) => x.commerceOrder)).size, 3);
    });
    test('al cliente se le avisa el día y el monto una vez; si se cancela, también', async () => {
        const { cobroId } = await caso(); const [p] = await pedidosDe(cobroId);
        assert.equal(await tc.avisarPedido(p.id), true); assert.equal(await tc.avisarPedido(p.id), false);
        assert.equal(correos.length, 1); assert.match(correos[0].subject, /^El 3 de diciembre cobraremos la factura N° /);
        assert.match(correos[0].html, /71\.995/); assert.match(correos[0].html, /terminada en 4242/); assert.match(correos[0].html, /antes de ese día/);
        const r = await ct.cancelarCobro({ organizacionId: ORG, solicitudId: p.id }); assert.equal(r.avisada, true);
        await tc.avisarPedido(p.id);
        assert.match(correos[1].subject, /^No se hará el cargo/); assert.match(correos[1].html, /No se cobró nada/);
    });
    test('C · si no se le había avisado, cancelar no le manda nada', async () => {
        const { cobroId } = await caso(); const [p] = await pedidosDe(cobroId);
        await ct.cancelarCobro({ organizacionId: ORG, solicitudId: p.id }); await tc.avisarPedido(p.id);
        assert.equal(correos.length, 0);
    });
});

describe('La pasada de las 09:00', () => {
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
        const rs = await Promise.all([1, 2, 3].map(() => ct.cobrarCobro({ organizacionId: ORG, cobroId, hoy: '2026-12-03' }, { api })));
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
    test('C08 · rechaza el 3 → el 4 no, el 5 reintenta; después no más', async () => {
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

    test('C · pagó por el botón de la web, sin factura → no se cobra y el pedido se cierra', async () => {
        const { api, ll } = falsoFlow();
        const { cobroId } = await caso();
        await pagoSuelto(70000, '2026-12-01');   // ni siquiera el monto exacto
        const r = await corrida(api);
        assert.equal(ll.cargos.length, 0);
        assert.equal(r.cobrados.length, 0);
        assert.equal((await cargosDe(cobroId)).length, 0);
        assert.match(r.cerrados[0].motivo, /pagó por la web; falta el visto bueno/);
        assert.equal((await ct.cobrarCobro({ organizacionId: ORG, cobroId, hoy: '2026-12-03' }, { api })).estado, 'saltado', 'llamándolo directo tampoco');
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
        const r = await ct.cobrarCobro({ organizacionId: ORG, cobroId, hoy: '2026-12-03' }, { api, leerSenales: async () => { throw new Error('base ocupada'); } });
        assert.equal(r.estado, 'saltado');
        assert.equal(ll.cargos.length, 0);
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

// ============================================================================
// 23-12-2026 · Apagado de verdad, de quién es la tarjeta, constancia, correos,
// «Mi tarjeta» y pagos dobles (puntos 07, 08, 26, 33, 37-41, 70, 71 y 72).
// ============================================================================
const registrarTarjeta = async (api, { empresaId, cobroId }, desde) => {
    const token = (await ct.crearEnlaceTarjeta({ organizacionId: ORG, empresaId, cobroId })).url.split('/').pop();
    const ir = await ct.abrirEnlaceTarjeta(token, { api, desde });
    return { token, ir, volver: () => ct.retornoTarjeta(`tok${api.__ll.inscribir.length}`, { api }) };
};
const conLl = (f) => { f.api.__ll = f.ll; return f; };

describe('70 · Apagado o en modo prueba no se ofrece ni se cobra', () => {
    test('C · apagado: ni enlace, ni pedidos, ni cargos, ni nada en el correo', async () => {
        const { api, ll } = falsoFlow();
        const sin = await caso({ inscrita: false }); const con = await caso({ nombre: 'CON TARJETA SPA' });
        process.env.FLOW_CARGO_AUTOMATICO = '0';
        await assert.rejects(ct.crearEnlaceTarjeta({ organizacionId: ORG, ...sin }), /apagado/);
        await assert.rejects(pedir([{ cobroId: con.cobroId, monto: 71995 }]), /apagado/);
        const r = await ct.cobrarCobro({ organizacionId: ORG, cobroId: con.cobroId, hoy: '2026-12-03' }, { api });
        assert.equal(r.estado, 'saltado'); assert.match(r.motivo, /apagado/);
        assert.equal(ll.cargos.length, 0);
        assert.equal(await tc.tarjetaParaCorreo({ cobroId: sin.cobroId }), null);
        assert.equal(await tc.tarjetaParaCorreo({ cobroId: con.cobroId }), null);
        assert.equal((await tc.frenosDeTarjeta(ORG)).size, 0);
        assert.deepEqual(await ct.sinTarjeta(ORG), []);
    });
    test('C · se apagó después de mandar el correo: el enlace no lleva a Flow', async () => {
        const { api, ll } = falsoFlow();
        const x = await caso({ inscrita: false });
        const token = (await ct.crearEnlaceTarjeta({ organizacionId: ORG, ...x })).url.split('/').pop();
        process.env.FLOW_CARGO_AUTOMATICO = '0';
        assert.match(await ct.abrirEnlaceTarjeta(token, { api }), /no_disponible/);
        assert.equal(ll.inscribir.length, 0);
    });
    test('C · se apagó mientras ponía la tarjeta: se guarda, pero no se cobra', async () => {
        const f = conLl(falsoFlow());
        const x = await caso({ inscrita: false });
        const p = await registrarTarjeta(f.api, x);
        process.env.FLOW_CARGO_AUTOMATICO = '0';
        await p.volver();
        assert.equal(f.ll.cargos.length, 0);
        assert.equal((await pg.sql('SELECT estado FROM flow_cliente WHERE empresa_id = $1', [x.empresaId]))[0].estado, 'inscrita');
    });
    test('C · modo prueba: a un cliente no, a la empresa propia sí', async () => {
        process.env.FLOW_CARGO_MODO_PRUEBA = '1';
        const { api, ll } = falsoFlow();
        const cliente = await caso(); const propia = await caso({ nombre: 'LA FIRMA', principal: true });
        assert.match((await pedir([{ cobroId: cliente.cobroId, monto: 71995 }])).fuera[0].motivo, /modo prueba/);
        assert.match((await ct.cobrarCobro({ organizacionId: ORG, cobroId: cliente.cobroId, hoy: '2026-12-03' }, { api })).motivo, /modo prueba/);
        assert.equal((await ct.cobrarCobro({ organizacionId: ORG, cobroId: propia.cobroId, hoy: '2026-12-03' }, { api })).estado, 'pagado');
        assert.equal(ll.cargos.length, 1);
    });
});

describe('71 y 72 · De quién es la tarjeta y qué autorizó', () => {
    test('C · Flow devuelve la tarjeta de OTRO cliente → no se guarda ni se cobra', async () => {
        const f = conLl(falsoFlow());
        const x = await caso({ inscrita: false });
        const p = await registrarTarjeta(f.api, x);
        f.st.inscripcion = { inscrita: true, customerId: 'cus_de_otro', tarjetaUltimos: '9999' };
        assert.match(await p.volver(), /estado=error/);
        assert.equal(f.ll.cargos.length, 0);
        assert.notEqual((await pg.sql('SELECT estado FROM flow_cliente WHERE empresa_id = $1', [x.empresaId]))[0].estado, 'inscrita');
        const [b] = await pg.sql(`SELECT resultado FROM bitacora_sistema WHERE accion = 'tarjeta_inscrita'`);
        assert.equal(b.resultado, 'error');
    });
    for (const [ultimos, esperado, que] of [['4242', /tarjeta_inscrita/, 'es la suya → P'], ['1111', /estado=error/, 'no es la suya → C']]) {
        test(`Flow no dice de quién es la tarjeta → se le pregunta por el cliente: ${que}`, async () => {
            const f = conLl(falsoFlow());
            const x = await caso({ inscrita: false });
            const p = await registrarTarjeta(f.api, x);
            f.st.inscripcion = { inscrita: true, customerId: null, tarjetaUltimos: '4242' };
            f.st.cliente = (id) => ({ customerId: id, tarjetaUltimos: ultimos });
            assert.match(await p.volver(), esperado);
        });
    }
    test('P · queda la constancia: texto, versión, fecha, IP y navegador', async () => {
        const { TEXTO_AUTORIZACION, VERSION_AUTORIZACION } = await import('../../src/lib/cargoTarjeta.js');
        const f = conLl(falsoFlow());
        const x = await caso({ inscrita: false });
        const p = await registrarTarjeta(f.api, x, { ip: '200.1.2.3', agente: 'Navegador QA' });
        await p.volver();
        const [i] = await pg.sql('SELECT * FROM flow_inscripcion WHERE empresa_id = $1', [x.empresaId]);
        assert.equal(i.autorizacion_texto, TEXTO_AUTORIZACION);
        assert.equal(i.autorizacion_version, VERSION_AUTORIZACION);
        assert.equal(i.autorizacion_ip, '200.1.2.3'); assert.equal(i.autorizacion_agente, 'Navegador QA');
        assert.ok(i.autorizacion_at);
        const [b] = await pg.sql(`SELECT detalle FROM bitacora_sistema WHERE accion = 'tarjeta_inscrita'`);
        assert.equal(b.detalle.ip, '200.1.2.3');
    });
});

describe('38 y 39 · Al cliente se le dice qué pasó', () => {
    test('P · cada cargo hecho lleva su comprobante, una sola vez', async () => {
        const { api } = falsoFlow();
        await caso();
        await corrida(api); await corrida(api); await corrida(api, { hoy: '2026-12-05' });
        assert.equal(correos.length, 1);
        assert.match(correos[0].subject, /^Pago recibido – Factura N° /);
        assert.match(correos[0].html, /71\.995/); assert.match(correos[0].html, /terminada en 4242/);
        assert.match(correos[0].html, /mi-tarjeta\//);
        assert.equal(correos[0].to, 'pago@cliente.cl');
    });
    test('P · rechazo del 3: dice que se reintenta el 5; el segundo, que no se intenta más', async () => {
        const { api, st } = falsoFlow();
        st.cargo = (a) => ({ estado: 'rechazado', monto: a.monto, commerceOrder: a.commerceOrder, errorCodigo: '-8', errorMensaje: 'tarjeta vencida' });
        const { cobroId } = await caso();
        await corrida(api);
        assert.match(correos[0].subject, /No pudimos cobrar/);
        assert.match(correos[0].html, /tarjeta vencida/); assert.match(correos[0].html, /No se hizo ningún cargo/);
        await pg.sql(`UPDATE cargo_tarjeta SET created_at = '2026-12-03 12:00:00-03' WHERE cobro_id = $1`, [cobroId]);
        await corrida(api, { hoy: '2026-12-05' });
        assert.equal(correos.length, 2);
        assert.match(correos[1].html, /No lo intentaremos de nuevo/);
    });
    test('C · quedó sin confirmar → no se le escribe hasta saber; al aclararse, el comprobante', async () => {
        const { api, st, ll } = falsoFlow();
        const cobrar = st.cargo;
        st.cargo = () => { throw new ErrorFlow('Flow no respondió a tiempo.'); };
        st.estadoPorOrden = () => { throw new ErrorFlow('Flow no respondió a tiempo.'); };
        const { cobroId } = await caso();
        await corrida(api);
        assert.equal(correos.length, 0);
        st.estadoPorOrden = (o) => cobrar({ monto: 71995, commerceOrder: o });
        await pg.sql(`UPDATE cargo_tarjeta SET updated_at = now() - interval '10 minutes' WHERE cobro_id = $1`, [cobroId]);
        await ct.resolverDudosos(ORG, { api });
        assert.equal(correos.length, 1); assert.match(correos[0].subject, /^Pago recibido/);
        assert.equal(ll.cargos.length, 1, 'y no se cobró otra vez');
    });
    test('C · un error de Flow que no es de la tarjeta no se le cuenta al cliente', async () => {
        const { api, st } = falsoFlow();
        st.cargo = () => { throw new ErrorFlow('Flow: límite excedido', { status: 400, codigo: 1605 }); };
        await caso();
        const r = await corrida(api);
        assert.equal(r.rechazados.length, 1);
        assert.equal(correos.length, 0);
    });
    test('C · si el correo falla, el cargo queda hecho igual', async () => {
        const { api } = falsoFlow();
        const { cobroId } = await caso();
        const antes = tc.envioTarjeta.fn;
        tc.envioTarjeta.fn = async () => { throw new Error('Resend caído'); };
        try { assert.equal((await corrida(api)).cobrados.length, 1); } finally { tc.envioTarjeta.fn = antes; }
        assert.equal((await cargosDe(cobroId))[0].estado, 'pagado');
    });
});

describe('01, 37 y 40 · En los correos de cobranza', () => {
    test('P · sin tarjeta: el enlace; con tarjeta: el día y los 4 números, solo si alguien lo pidió', async () => {
        const sin = await caso({ inscrita: false }); const con = await caso({ nombre: 'CON TARJETA SPA' });
        const sinPedir = await caso({ nombre: 'SIN PEDIR SPA', pedida: false });
        assert.equal((await tc.tarjetaParaCorreo({ cobroId: sinPedir.cobroId, hoy: '2026-12-01' })).dia, null);
        assert.equal((await tc.frenosDeTarjeta(ORG, { hoy: '2026-12-01' })).has(sinPedir.cobroId), false, 'sin pedido se le recuerda como a cualquiera');
        const a = await tc.tarjetaParaCorreo({ cobroId: sin.cobroId, hoy: '2026-11-28' });
        assert.equal(a.inscrita, false); assert.match(a.enlace, /\/tarjeta\/[\w-]{30,}$/);
        const b = await tc.tarjetaParaCorreo({ cobroId: con.cobroId, hoy: '2026-11-28' });
        assert.deepEqual([b.inscrita, b.ultimos, b.dia], [true, '4242', '2026-12-03']);
    });
    test('C · no se ofrece en una puntual, ni sobre el tope, ni en una ya pagada por Flow', async () => {
        const puntual = await caso({ inscrita: false, puntual: true });
        const grande = await caso({ inscrita: false, neto: 300000, nombre: 'GRANDE SPA' });
        const pagada = await caso({ inscrita: false, nombre: 'PAGADA SPA' });
        await pg.sql(`INSERT INTO pago_flow (organizacion_id, commerce_order, origen, cobro_id, asunto, monto, estado) VALUES ($1, 'SPX1', 'cobro', $2, 'x', 71995, 'pagado')`, [ORG, pagada.cobroId]);
        for (const x of [puntual, grande, pagada]) assert.equal(await tc.tarjetaParaCorreo({ cobroId: x.cobroId, hoy: '2026-12-01' }), null);
    });
    test('R01 P / R02 C · con cargo por venir no se le recuerda; después de dos rechazos, sí', async () => {
        const { api, st } = falsoFlow();
        const { cobroId } = await caso();
        assert.match((await tc.frenosDeTarjeta(ORG, { hoy: '2026-12-01' })).get(cobroId), /···4242 el 03-12-2026/);
        st.cargo = (a) => ({ estado: 'rechazado', monto: a.monto, commerceOrder: a.commerceOrder });
        await corrida(api);
        await pg.sql(`UPDATE cargo_tarjeta SET created_at = '2026-12-03 12:00:00-03' WHERE cobro_id = $1`, [cobroId]);
        assert.match((await tc.frenosDeTarjeta(ORG, { hoy: '2026-12-04' })).get(cobroId), /05-12-2026 \(reintento\)/);
        await corrida(api, { hoy: '2026-12-05' });
        assert.equal((await tc.frenosDeTarjeta(ORG, { hoy: '2026-12-06' })).size, 0);
    });
    test('C · pausada este mes, o deuda de un mes anterior → se le recuerda como a cualquiera', async () => {
        const { empresaId, cobroId } = await caso();
        assert.equal((await tc.frenosDeTarjeta(ORG, { hoy: '2027-01-10' })).size, 0, 'deuda antigua');
        await ct.pausar({ organizacionId: ORG, empresaId, mes: '2026-12', motivo: 'acuerdo', usuario: {} });
        assert.equal((await tc.frenosDeTarjeta(ORG, { hoy: '2026-12-01' })).size, 0);
        assert.equal((await tc.tarjetaParaCorreo({ cobroId, hoy: '2026-12-01' })).dia, null, 'el correo no promete un cargo que no va a pasar');
    });
});

describe('07 y 08 · «Mi tarjeta»', () => {
    const tokenDe = (empresaId) => tc.enlaceMiTarjeta(empresaId).split('/').pop();
    test('P · muestra los 4 números, el próximo cargo y los hechos', async () => {
        const { empresaId } = await caso();
        const v = await mt.verMiTarjeta(tokenDe(empresaId), { hoy: '2026-12-01' });
        assert.equal(v.tarjeta.ultimos, '4242');
        assert.deepEqual([v.proximo.monto, v.proximo.dia], [71995, '2026-12-03']);
        assert.equal(v.puedeRegistrar, true);
    });
    test('C · un token ajeno, alterado o de otra página no abre nada', async () => {
        const { tokenFirmado } = await import('../../src/utils/tokenFirmado.js');
        const a = await caso(); const b = await caso({ nombre: 'B SPA' });
        const mezcla = `${b.empresaId}.${tokenDe(a.empresaId).split('.')[1]}`;
        for (const t of [mezcla, `${tokenDe(a.empresaId)}x`, tokenFirmado('otra-pagina', a.empresaId), a.empresaId, '', null]) {
            assert.equal(await mt.verMiTarjeta(t), null);
            assert.equal(await mt.bajaMiTarjeta(t), null);
        }
        assert.equal((await pg.sql(`SELECT 1 FROM flow_cliente WHERE estado = 'inscrita'`)).length, 2);
    });
    test('P · cambiar: reemplaza la anterior, no cobra nada y no quedan dos', async () => {
        const f = conLl(falsoFlow());
        const { empresaId } = await caso();
        const r = await mt.cambiarMiTarjeta(tokenDe(empresaId), { api: f.api, desde: { ip: '1.1.1.1' } });
        assert.match(r.ir, /flow\.test/);
        f.st.inscripcion = { inscrita: true, tarjetaTipo: 'Visa', tarjetaUltimos: '7777' };
        assert.match(await ct.retornoTarjeta('tok1', { api: f.api }), /tarjeta_cambiada/);
        assert.equal(f.ll.cargos.length, 0);
        assert.deepEqual(await pg.sql('SELECT estado, tarjeta_ultimos FROM flow_cliente WHERE empresa_id = $1', [empresaId]), [{ estado: 'inscrita', tarjeta_ultimos: '7777' }]);
    });
    test('C · se arrepiente a mitad del cambio → sigue con la que tenía', async () => {
        const f = conLl(falsoFlow());
        const { empresaId } = await caso();
        await mt.cambiarMiTarjeta(tokenDe(empresaId), { api: f.api });
        f.st.inscripcion = { inscrita: false };
        assert.match(await ct.retornoTarjeta('tok1', { api: f.api }), /tarjeta_no_inscrita/);
        assert.deepEqual(await pg.sql('SELECT estado, tarjeta_ultimos FROM flow_cliente WHERE empresa_id = $1', [empresaId]), [{ estado: 'inscrita', tarjeta_ultimos: '4242' }]);
    });
    test('P · baja: funciona aunque el cobro esté apagado, avisa al equipo y confirma al cliente', async () => {
        const { api, ll } = falsoFlow(); const avisos = [];
        const { empresaId } = await caso();
        process.env.FLOW_CARGO_AUTOMATICO = '0';
        assert.deepEqual(await mt.bajaMiTarjeta(tokenDe(empresaId), { api, avisarEquipo: async (a) => { avisos.push(a); } }), { ok: true });
        assert.equal(ll.borrar.length, 1); assert.equal(avisos.length, 1);
        assert.match(correos[0].subject, /baja/);
        assert.deepEqual(await mt.bajaMiTarjeta(tokenDe(empresaId), { api }), { ok: true, yaEstaba: true });
    });
    test('C · EL HUECO: pide la baja con Flow caído → igual NO se le cobra', async () => {
        const { api, ll } = falsoFlow(); const avisos = [];
        api.borrarTarjeta = async () => { throw new ErrorFlow('Flow no respondió a tiempo.'); };
        const { empresaId } = await caso();
        await mt.bajaMiTarjeta(tokenDe(empresaId), { api, avisarEquipo: async (a) => { avisos.push(a); } });
        await corrida(api);
        assert.equal(ll.cargos.length, 0);
        assert.equal(avisos[0].prioridad, 'alta'); assert.match(avisos[0].descripcion, /a mano/);
    });
});

describe('26 y 33 · Pago doble y medio de pago', () => {
    const otroPago = (cobroId, revision = 'por_revisar') => pg.sql(
        `INSERT INTO pago_flow (organizacion_id, commerce_order, origen, cobro_id, asunto, monto, estado, revision, fecha_pago)
         VALUES ($1, $2, 'cobro', $3, 'Factura', 71995, 'pagado', $4, now() + interval '1 hour')`, [ORG, `SP${Math.random()}`, cobroId, revision]);
    test('P · se cobró y además pagó por el enlace → un aviso, una sola vez', async () => {
        const { api } = falsoFlow(); const avisos = [];
        const { cobroId } = await caso();
        await corrida(api);
        await otroPago(cobroId);
        const avisar = async (a) => { avisos.push(a); };
        await ct.revisarDobles(ORG, { avisar }); await ct.revisarDobles(ORG, { avisar });
        assert.equal(avisos.length, 1);
        assert.match(avisos[0].titulo, /Posible pago doble/); assert.match(avisos[0].descripcion, /otro pago de Flow/);
    });
    test('P · se cobró y además transfirió el mismo monto → se avisa; otro monto u otro cliente, no', async () => {
        const { api } = falsoFlow();
        const { empresaId, cobroId } = await caso();
        await corrida(api);
        const bandeja = (monto, empresaIds, fecha) => async () => ({ items: [{ origen: 'banco', fecha, monto, pagadorBanco: { empresaIds } }] });
        const hoy = new Date().toISOString().slice(0, 10);
        assert.equal((await ct.revisarDobles(ORG, { leerBandeja: bandeja(50000, [empresaId], hoy) })).avisados.length, 0);
        assert.equal((await ct.revisarDobles(ORG, { leerBandeja: bandeja(71995, ['otra'], hoy) })).avisados.length, 0);
        assert.equal((await ct.revisarDobles(ORG, { leerBandeja: bandeja(71995, [empresaId], hoy) })).avisados.length, 1);
        assert.equal((await cargosDe(cobroId)).length, 1);
    });
    test('C · un abono parcial ANTERIOR al cargo no es un pago doble', async () => {
        const { api } = falsoFlow();
        const { cobroId } = await caso({ pedida: false });
        const [p] = await pg.sql(`INSERT INTO pago_flow (organizacion_id, commerce_order, origen, cobro_id, asunto, monto, estado, revision, fecha_pago)
            VALUES ($1, 'SPABONO', 'cobro', $2, 'Abono', 20000, 'pagado', 'aprobado', now() - interval '3 days') RETURNING id`, [ORG, cobroId]);
        await pg.sql(`INSERT INTO conciliacion_pago (organizacion_id, origen, pago_flow_id, cobro_id, monto, via, created_at) VALUES ($1, 'flow', $2, $3, 20000, 'manual', now() - interval '2 days')`, [ORG, p.id, cobroId]);
        await pg.sql(`INSERT INTO cobro_abono (cobro_id, monto, fecha) VALUES ($1, 20000, '2026-11-30')`, [cobroId]);
        await pedir([{ cobroId, monto: 51995 }]);
        await corrida(api);
        assert.equal((await pagosDe(cobroId)).find((x) => x.origen === 'tarjeta').monto, 51995, 'cobró solo el resto');
        assert.equal((await ct.revisarDobles(ORG)).avisados.length, 0);
    });
    test('P · al aprobar el cargo, la factura queda pagada con «Tarjeta (automático)»', async () => {
        const { comoSePago } = await import('../../src/lib/pagoDeCobro.js');
        const pf = await import('../../src/services/flow/pagosFlow.js');
        const { api } = falsoFlow();
        const { cobroId } = await caso();
        await corrida(api);
        const [p] = await pg.sql(`SELECT id, monto::float8 AS monto, commerce_order FROM pago_flow WHERE cobro_id = $1`, [cobroId]);
        await pf.aprobar({ organizacionId: ORG, usuario: { nombre: 'Matías' }, origen: 'flow', id: p.id, aplicaciones: [{ cobroId, monto: p.monto }] });
        const [c] = await pg.sql('SELECT estado, medio_pago FROM cobro_mensual WHERE id = $1', [cobroId]);
        assert.deepEqual(c, { estado: 'PAGADA', medio_pago: 'tarjeta' });
        assert.match(comoSePago({ medioPago: c.medio_pago, flowOrden: p.commerce_order }), /^Tarjeta \(automático\)/);
        assert.equal(comoSePago({ medioPago: 'tarjeta' }), 'Tarjeta', 'una tarjeta pasada a mano sigue igual');
    });
});

describe('90 · Si la pasada no corrió y había cobros pedidos, se avisa', () => {
    let avisos = [];
    beforeEach(() => { avisos = []; });
    const vigilar = (extra = {}) => ct.vigilarPasada({ organizacionId: ORG, hoy: '2026-12-03', hora: '09:30', encendido: true, conFlow: true, avisar: async (a) => { avisos.push(a); }, ...extra });
    const corridas = () => pg.sql(`SELECT estado, resultado->>'motivo' AS motivo FROM cargo_corrida`);

    test('servidor caído a las 09:00: avisa una sola vez y la pasada de las 12:00 igual cobra', async () => {
        const { api, ll } = falsoFlow();
        await caso(); await caso({ nombre: 'OTRO SPA' });
        assert.equal((await vigilar()).avisado, true);
        assert.match(avisos[0].titulo, /No salieron 2 cobros con tarjeta pedidos para hoy/);
        assert.match(avisos[0].descripcion, /Suman \$143\.990/); assert.match(avisos[0].descripcion, /hoy a las 12:00/);
        await vigilar({ hora: '10:30' }); await vigilar({ hora: '11:30' });
        assert.equal(avisos.length, 1);
        assert.equal(ll.cargos.length, 0, 'vigilar no cobra');
        await corrida(api);
        assert.equal(ll.cargos.length, 2); assert.equal((await corridas())[0].estado, 'hecha');
        await vigilar({ hora: '12:30' });
        assert.equal(avisos.length, 1); assert.equal((await corridas())[0].estado, 'hecha', 'no toca una pasada terminada');
    });
    test('C · la pasada corrió, falló avisando o sigue en marcha: no dice nada', async () => {
        await caso();
        for (const estado of ['hecha', 'fallida', 'corriendo']) {
            await pg.sql('DELETE FROM cargo_corrida');
            await pg.sql(`INSERT INTO cargo_corrida (organizacion_id, dia, estado, resultado) VALUES ($1, '2026-12-03', $2, '{"motivo":"otro"}')`, [ORG, estado]);
            await vigilar();
            assert.deepEqual(await corridas(), [{ estado, motivo: 'otro' }]);
        }
        assert.equal(avisos.length, 0);
    });
    test('se cortó a mitad de camino hace más de una hora: avisa', async () => {
        await caso();
        await pg.sql(`INSERT INTO cargo_corrida (organizacion_id, dia, updated_at) VALUES ($1, '2026-12-03', now() - interval '90 minutes')`, [ORG]);
        await vigilar({ hora: '10:30' });
        assert.equal(avisos.length, 1); assert.equal((await corridas())[0].estado, 'fallida');
    });
    test('C · sin nada pedido para hoy no avisa ni anota nada', async () => {
        await caso({ pedida: false });
        const { cobroId } = await caso({ nombre: 'PARA DESPUÉS SPA' });
        await vigilar({ hoy: '2026-12-02' });
        await vigilar({ hora: '08:30' });
        await ct.cancelarCobro({ organizacionId: ORG, solicitudId: (await pedidosDe(cobroId))[0].id });
        await vigilar();
        await vigilar({ organizacionId: OTRA_ORG });
        assert.deepEqual([avisos.length, await corridas()], [0, []]);
    });
    test('el reintento cuenta el día que toca, no antes', async () => {
        const { api, st } = falsoFlow();
        await caso(); st.cargo = (a) => ({ estado: 'rechazado', monto: a.monto, commerceOrder: a.commerceOrder, flowOrder: ++ordenFlow });
        await corrida(api); await pg.sql(`UPDATE cargo_tarjeta SET created_at = '2026-12-03 09:00:00-03'`);
        await vigilar({ hoy: '2026-12-04' }); assert.equal(avisos.length, 0);
        await vigilar({ hoy: '2026-12-05' }); assert.equal(avisos.length, 1);
    });
    test('se apagó con cobros pedidos, o faltan las claves de Flow: lo dice y no promete otra pasada', async () => {
        await caso();
        await vigilar({ encendido: false });
        assert.match(avisos[0].descripcion, /está apagado/); assert.doesNotMatch(avisos[0].descripcion, /Se intenta sola/);
        await pg.sql('DELETE FROM cargo_corrida'); await vigilar({ conFlow: false });
        assert.match(avisos[1].descripcion, /claves de Flow/);
    });
    test('después de las 15:00 dice que sigue mañana', async () => {
        await caso(); await vigilar({ hora: '15:30' });
        assert.match(avisos[0].descripcion, /mañana a las 09:00/);
    });
    test('la tarea programada deja el aviso en la campanita de cada administrador', async () => {
        const [u] = await pg.sql(`INSERT INTO usuario (organizacion_id, nombre, rut_encrypted, rut_hash, email_encrypted, email_hash, clave, rol) VALUES ($1, 'Admin QA', 'x', 'qa90', 'x', 'qa90', 'x', 'Administrador') RETURNING id`, [ORG]);
        const { cobroId } = await caso();
        await pg.sql(`UPDATE cargo_solicitud SET cobrar_el = (now() AT TIME ZONE 'America/Santiago')::date WHERE cobro_id = $1`, [cobroId]);
        process.env.FLOW_ORGANIZACION_ID = ORG;
        const { pasadaVigilancia } = await import('../../src/utils/cargoTarjetaAutomatico.js');
        assert.equal((await pasadaVigilancia({ hora: '09:30' })).avisado, true); await pasadaVigilancia({ hora: '10:30' });
        const enCampana = await pg.sql(`SELECT titulo FROM notificacion WHERE tipo = 'cargo_tarjeta' AND usuario_id = $1`, [u.id]);
        assert.deepEqual(enCampana.map((n) => n.titulo), ['No salió 1 cobro con tarjeta pedido para hoy']);
        await pg.sql('DELETE FROM notificacion'); await pg.sql('DELETE FROM usuario WHERE id = $1', [u.id]);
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
    test('RQ-47 · la pantalla dice cuáles están pedidas, cuáles faltan y por qué no, sin cobrar', async () => {
        const { api, ll } = falsoFlow();
        await caso({ nombre: 'A PEDIDA SPA' });
        await caso({ nombre: 'B POR PEDIR SPA', pedida: false });
        const c = await caso({ nombre: 'C PAGO SPA', pedida: false });
        await pg.sql(`INSERT INTO pago_flow (organizacion_id, commerce_order, origen, cobro_id, asunto, monto, estado) VALUES ($1, 'SPX2', 'cobro', $2, 'x', 71995, 'pagado')`, [ORG, c.cobroId]);
        await caso({ nombre: 'D PAGADA SPA', estado: 'PAGADA' });
        const v = await ct.vistaPrevia({ organizacionId: ORG, hoy: '2026-12-01', soloPrincipal: false });
        assert.deepEqual(v.map((x) => [x.empresa, x.accion, x.monto, x.solicitud?.dia || null, x.solicitud?.por || null]),
            [['A PEDIDA SPA', 'esperar', 71995, '2026-12-03', 'Matías'], ['B POR PEDIR SPA', 'pedir', 71995, null, null], ['C PAGO SPA', 'saltar', 71995, null, null]]);
        assert.equal(ll.cargos.length, 0);
        void api;
    });
});
