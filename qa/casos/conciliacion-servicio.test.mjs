// ============================================================================
// CONCILIACIÓN CON VISTO BUENO · el servicio contra la base real
// ----------------------------------------------------------------------------
// Corre dentro de una transacción que se deshace al final (qa/ovArnes.mjs): las
// transacciones de src/services/flow/pagosFlow.js pasan a ser SAVEPOINT. Antes
// escribía de verdad y borraba al terminar: un pago «QA» se veía en la bandeja
// real mientras corría. Casos del plan: A27, D10, D14–D16, D21, D26–D29, D33,
// E08, E10–E12, E34.
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { pool } from '../../src/database/db.js';
import { abrirTransaccion } from '../ovArnes.mjs';
import * as pf from '../../src/services/flow/pagosFlow.js';

const ORG = 'e5815fad-7ecb-4903-a28c-0c2188583e24';
const usuario = { id: null, nombre: 'QA conciliación' };
const marca = `QA-${Date.now().toString(36)}`;
let empresaId; let propia; let transaccion;
const creados = { cobros: [], pagos: [], movs: [] };

const nuevoCobro = async ({ neto = 30000, estado = 'PENDIENTE_PAGO', folio = String(800000 + Math.floor(Math.random() * 99999)) } = {}) => {
    const { rows: [c] } = await pool.query(
        `INSERT INTO cobro_mensual (organizacion_id, empresa_id, periodo, monto_esperado, monto_facturado, folio, tipo_dte,
                                    estado, fecha_emision, fecha_vencimiento)
         VALUES ($1, $2, '2026-09-01', $3, $3, $4, '33', $5, '2026-10-01', '2026-10-05') RETURNING id`,
        [ORG, empresaId, neto, folio, estado]);
    creados.cobros.push(c.id);
    return { id: c.id, folio };
};
const nuevoPago = async ({ monto, cobroId = null, origen = 'cobro', estado = 'pagado', neto = null, deposito = null }) => {
    const { rows: [p] } = await pool.query(
        `INSERT INTO pago_flow (organizacion_id, commerce_order, origen, cobro_id, asunto, monto, estado, medio,
                                pagador, fecha_pago, neto, fecha_deposito)
         VALUES ($1, $2, $3, $4, 'QA', $5, $6, 'Webpay Mall', 'qa@qa-conciliacion.cl', '2026-10-02 12:00-03', $7, $8)
         RETURNING id`,
        [ORG, `${marca}-${randomUUID().slice(0, 8)}`, origen, cobroId, monto, estado, neto, deposito]);
    creados.pagos.push(p.id);
    return p.id;
};
const estadoCobro = async (id) => (await pool.query(
    `SELECT estado, medio_pago, (SELECT count(*)::int FROM cobro_abono WHERE cobro_id = $1) abonos FROM cobro_mensual WHERE id = $1`, [id])).rows[0];

before(async () => {
    transaccion = await abrirTransaccion();
    const { rows: [e] } = await pool.query(
        `INSERT INTO empresa (razon_social, organizacion_id, email_corporativo) VALUES ($1, $2, 'qa@qa-conciliacion.cl') RETURNING id`,
        [`EMPRESA ${marca}`, ORG]);
    empresaId = e.id;
    propia = await pf.empresaPropia(ORG);
});

after(async () => {
    await transaccion?.cerrar();
});

describe('Visto bueno de un pago de Flow', () => {
    test('D01/D10 la bandeja propone «exacta» y al aprobar la factura queda PAGADA', async () => {
        const c = await nuevoCobro();
        const pago = await nuevoPago({ monto: 35700, cobroId: c.id });
        const { items } = await pf.bandeja(ORG);
        const it = items.find((x) => x.id === pago);
        assert.equal(it.propuesta.confianza, 'exacta');
        assert.equal((await estadoCobro(c.id)).estado, 'PENDIENTE_PAGO', 'se marcó pagada antes del visto bueno');
        const r = await pf.aprobar({ organizacionId: ORG, usuario, origen: 'flow', id: pago, aplicaciones: it.propuesta.aplicaciones, via: 'orden' });
        assert.equal(r.aplicado[0].pagada, true);
        const ec = await estadoCobro(c.id);
        assert.equal(ec.estado, 'PAGADA');
        // Desde el 23-10-2026 un pago de Flow se guarda como 'flow' (pagosFlow.js,
        // MEDIO_FLOW); «Webpay Mall» sigue en pago_flow.medio.
        assert.equal(ec.medio_pago, 'flow');
    });

    test('D27/D28 aprobar dos veces el mismo pago → 409', async () => {
        const c = await nuevoCobro();
        const pago = await nuevoPago({ monto: 35700, cobroId: c.id });
        await pf.aprobar({ organizacionId: ORG, usuario, origen: 'flow', id: pago, aplicaciones: [{ cobroId: c.id, monto: 35700 }] });
        await assert.rejects(
            pf.aprobar({ organizacionId: ORG, usuario, origen: 'flow', id: pago, aplicaciones: [{ cobroId: c.id, monto: 35700 }] }),
            (e) => e.status === 409);
    });

    test('D14 deshacer: la factura vuelve a pendiente y el pago a la bandeja', async () => {
        const c = await nuevoCobro();
        const pago = await nuevoPago({ monto: 35700, cobroId: c.id });
        await pf.aprobar({ organizacionId: ORG, usuario, origen: 'flow', id: pago, aplicaciones: [{ cobroId: c.id, monto: 35700 }] });
        await pf.deshacer({ organizacionId: ORG, origen: 'flow', id: pago });
        assert.equal((await estadoCobro(c.id)).estado, 'PENDIENTE_PAGO');
        const { rows: [p] } = await pool.query('SELECT revision FROM pago_flow WHERE id = $1', [pago]);
        assert.equal(p.revision, 'por_revisar');
    });

    test('D15 pago parcial: abono, la factura sigue pendiente; deshacer borra el abono', async () => {
        const c = await nuevoCobro();
        const pago = await nuevoPago({ monto: 20000, cobroId: c.id });
        const r = await pf.aprobar({ organizacionId: ORG, usuario, origen: 'flow', id: pago, aplicaciones: [{ cobroId: c.id, monto: 20000 }] });
        assert.equal(r.aplicado[0].pagada, false);
        let ec = await estadoCobro(c.id);
        assert.equal(ec.estado, 'PENDIENTE_PAGO');
        assert.equal(ec.abonos, 1);
        await pf.deshacer({ organizacionId: ORG, origen: 'flow', id: pago });
        ec = await estadoCobro(c.id);
        assert.equal(ec.abonos, 0);
    });

    test('D16/E34 aplicar más que el saldo de la factura se rechaza', async () => {
        const c = await nuevoCobro();
        const pago = await nuevoPago({ monto: 50000, cobroId: c.id });
        await assert.rejects(pf.aprobar({ organizacionId: ORG, usuario, origen: 'flow', id: pago, aplicaciones: [{ cobroId: c.id, monto: 50000 }] }),
            /le faltan/);
        const r = await pf.aprobar({ organizacionId: ORG, usuario, origen: 'flow', id: pago, aplicaciones: [{ cobroId: c.id, monto: 35700 }] });
        assert.equal(r.sobra, 14300, 'el excedente tiene que quedar anotado');
    });

    test('D29 aplicar a una factura ya pagada se rechaza', async () => {
        const c = await nuevoCobro({ estado: 'PAGADA' });
        const pago = await nuevoPago({ monto: 35700 });
        await assert.rejects(pf.aprobar({ organizacionId: ORG, usuario, origen: 'flow', id: pago, aplicaciones: [{ cobroId: c.id, monto: 35700 }] }),
            (e) => e.status === 409);
    });

    test('D30 una factura que no es de la organización → 404', async () => {
        const pago = await nuevoPago({ monto: 35700 });
        await assert.rejects(pf.aprobar({ organizacionId: ORG, usuario, origen: 'flow', id: pago, aplicaciones: [{ cobroId: randomUUID(), monto: 100 }] }),
            (e) => e.status === 404);
    });

    test('un pago del botón genérico sin factura elegida no se puede aprobar', async () => {
        const pago = await nuevoPago({ monto: 35700, origen: 'historico' });
        await assert.rejects(pf.aprobar({ organizacionId: ORG, usuario, origen: 'flow', id: pago, aplicaciones: [] }), /Elige al menos una factura/);
    });

    test('D21 un pago de venta nueva por WhatsApp se aprueba sin factura', async () => {
        const pago = await nuevoPago({ monto: 119000, origen: 'whatsapp' });
        const r = await pf.aprobar({ organizacionId: ORG, usuario, origen: 'flow', id: pago, aplicaciones: [] });
        assert.equal(r.ventaNueva, true);
    });

    test('D33 un pago anulado en Flow no se puede aprobar', async () => {
        const c = await nuevoCobro();
        const pago = await nuevoPago({ monto: 35700, cobroId: c.id, estado: 'anulado' });
        await assert.rejects(pf.aprobar({ organizacionId: ORG, usuario, origen: 'flow', id: pago, aplicaciones: [{ cobroId: c.id, monto: 35700 }] }));
    });

    test('D13 descartar exige motivo', async () => {
        const pago = await nuevoPago({ monto: 1000, origen: 'historico' });
        await assert.rejects(pf.descartar({ organizacionId: ORG, usuario, origen: 'flow', id: pago, nota: ' ' }), /por qué/);
        await pf.descartar({ organizacionId: ORG, usuario, origen: 'flow', id: pago, nota: 'Pago de prueba' });
        const { rows: [p] } = await pool.query('SELECT revision, nota_revision FROM pago_flow WHERE id = $1', [pago]);
        assert.equal(p.revision, 'descartado');
    });
});

describe('Pagos que ya estaban registrados a mano', () => {
    test('se ligan a la factura pagada SIN cambiarla, y no dos veces', async () => {
        const c = await nuevoCobro({ estado: 'PAGADA' });
        const p1 = await nuevoPago({ monto: 35700, origen: 'historico' });
        const p2 = await nuevoPago({ monto: 35700, origen: 'historico' });
        await pf.vincularYaPagada({ organizacionId: ORG, usuario, origen: 'flow', id: p1, cobroId: c.id });
        assert.equal((await estadoCobro(c.id)).estado, 'PAGADA');
        await assert.rejects(pf.vincularYaPagada({ organizacionId: ORG, usuario, origen: 'flow', id: p2, cobroId: c.id }), (e) => e.status === 409);
        // Deshacer borra el vínculo y NO reabre la factura (no la había pagado él).
        await pf.deshacer({ organizacionId: ORG, origen: 'flow', id: p1 });
        assert.equal((await estadoCobro(c.id)).estado, 'PAGADA');
    });

    test('ligar a una factura pendiente se rechaza: eso es una aprobación normal', async () => {
        const c = await nuevoCobro();
        const p = await nuevoPago({ monto: 35700, origen: 'historico' });
        await assert.rejects(pf.vincularYaPagada({ organizacionId: ORG, usuario, origen: 'flow', id: p, cobroId: c.id }), /no figura pagada/);
    });
});

describe('En bloque', () => {
    // 22-12-2026: mismo correo y monto con minutos de diferencia es posible pago
    // doble: ninguno de los dos va en bloque, los mira una persona.
    test('D11/D26 dos pagos iguales a la misma factura no van en bloque', async () => {
        const c = await nuevoCobro();
        const p1 = await nuevoPago({ monto: 35700, cobroId: c.id });
        const p2 = await nuevoPago({ monto: 35700, cobroId: c.id });
        const r = await pf.aprobarEnBloque({ organizacionId: ORG, usuario, ids: [p1, p2] });
        assert.equal(r.aprobados, 0);
        assert.equal((await estadoCobro(c.id)).estado, 'PENDIENTE_PAGO');
    });
});

describe('Cartola de la oficina', () => {
    const nuevoMov = async ({ abono, fecha = '2099-01-03', descripcion = 'Abono Cuenta BCI QA' }) => {
        const { rows: [m] } = await pool.query(
            `INSERT INTO movimientos_bancarios (empresa_id, banco, fecha, descripcion, abono, cargo, saldo)
             VALUES ($1, 'BCI', $2, $3, $4, 0, 0) RETURNING id`, [propia.id, fecha, `${descripcion} ${marca}`, abono]);
        creados.movs.push(m.id);
        return m.id;
    };

    test('E08 el depósito de Flow se detecta y se marca explicado; deshacer lo devuelve', async () => {
        const a = await nuevoPago({ monto: 59500, neto: 57241, deposito: '2099-01-02', origen: 'historico' });
        const b = await nuevoPago({ monto: 100000, neto: 96204, deposito: '2099-01-02', origen: 'historico' });
        const mov = await nuevoMov({ abono: 153445 });
        const { depositos, items } = await pf.bandeja(ORG, { desde: '2099-01-01' });
        const d = depositos.find((x) => x.id === mov);
        assert.ok(d, 'no se detectó el depósito de Flow');
        assert.deepEqual(d.pagoIds.sort(), [a, b].sort());
        assert.ok(!items.some((x) => x.id === mov), 'el depósito se propuso como transferencia');
        await pf.marcarDeposito({ organizacionId: ORG, usuario, movimientoId: mov, pagoIds: d.pagoIds });
        const { rows: [m] } = await pool.query('SELECT estado FROM movimientos_bancarios WHERE id = $1', [mov]);
        assert.equal(m.estado, 'CONCILIADO');
        await pf.deshacer({ organizacionId: ORG, origen: 'banco', id: mov });
        const { rows: [m2] } = await pool.query('SELECT estado FROM movimientos_bancarios WHERE id = $1', [mov]);
        assert.equal(m2.estado, 'PENDIENTE');
    });

    test('E10 una transferencia se aprueba contra una factura', async () => {
        const c = await nuevoCobro({ neto: 41234 });
        const mov = await nuevoMov({ abono: 49068, descripcion: `Abono Por Transf factura ${c.folio}` });
        const { items } = await pf.bandeja(ORG, { desde: '2099-01-01' });
        const it = items.find((x) => x.id === mov);
        assert.ok(['alta', 'media'].includes(it.propuesta.confianza), `confianza ${it.propuesta.confianza}`);
        await pf.aprobar({ organizacionId: ORG, usuario, origen: 'banco', id: mov, aplicaciones: [{ cobroId: c.id, monto: 49068 }] });
        const ec = await estadoCobro(c.id);
        assert.equal(ec.estado, 'PAGADA');
        assert.equal(ec.medio_pago, 'transferencia');
    });

    test('E11 ignorar un abono exige motivo y lo saca de la bandeja', async () => {
        const mov = await nuevoMov({ abono: 777 });
        await pf.descartar({ organizacionId: ORG, usuario, origen: 'banco', id: mov, nota: 'Aporte de socio' });
        const { items } = await pf.bandeja(ORG, { desde: '2099-01-01' });
        assert.ok(!items.some((x) => x.id === mov));
    });
});

describe('Lo que informa Flow', () => {
    test('A27 el mismo pago informado dos veces: se actualiza, no se duplica ni se avisa dos veces', async () => {
        const orden = `${marca}-REP`;
        const p = { commerceOrder: orden, flowOrder: null, estado: 'pagado', monto: 1234, asunto: 'QA', pagador: 'qa@qa.cl', medio: 'Mach',
            fechaPago: '2026-10-01 10:00:00', comision: 40, impuesto: 8, neto: 1186, fechaDeposito: '2026-10-02' };
        const r1 = await pf.registrarDesdeFlow(p, { organizacionId: ORG });
        creados.pagos.push(r1.pago.id);
        const r2 = await pf.registrarDesdeFlow(p, { organizacionId: ORG });
        assert.equal(r1.nuevo, true);
        assert.equal(r1.recienPagado, true);
        assert.equal(r2.nuevo, false);
        assert.equal(r2.recienPagado, false, 'avisaría dos veces el mismo pago');
    });
});

// Flow no anula órdenes por API (solo «Anular» en su panel): lo que sí hace el
// sistema es mostrar cuáles quedaron abiertas y enterarse cuando se anularon.
describe('Enlaces abiertos sobre facturas que ya no se cobran', () => {
    const enlace = async ({ cobroId, vence = null, estado = 'pendiente', url = 'https://www.flow.cl/app/web/pay.php?token=QA', org = ORG, monto = 35700 }) => {
        const orden = `${marca}-${randomUUID().slice(0, 8)}`;
        await pool.query(
            `INSERT INTO pago_flow (organizacion_id, commerce_order, origen, cobro_id, asunto, monto, estado, url, vence_at)
             VALUES ($1, $2, 'cobro', $3, 'QA', $4, $5, $6, $7::timestamptz)`,
            [org, orden, cobroId, monto, estado, url, vence]);
        return orden;
    };
    const laLista = async () => (await pf.enlacesPorAnular(ORG)).map((e) => e.orden);
    const estadoDe = async (orden) => (await pool.query('SELECT estado FROM pago_flow WHERE commerce_order = $1', [orden])).rows[0].estado;

    test('F90 el enlace sin vencimiento de una factura PAGADA aparece', async () => {
        const c = await nuevoCobro({ estado: 'PAGADA' });
        const orden = await enlace({ cobroId: c.id });
        const fila = (await pf.enlacesPorAnular(ORG)).find((e) => e.orden === orden);
        assert.equal(fila.folio, c.folio);
        assert.equal(fila.monto, 35700);
        assert.equal(fila.vence, null);
        assert.equal(fila.empresa, `EMPRESA ${marca}`);
    });
    test('F91 el de una factura ANULADA también', async () => {
        const c = await nuevoCobro({ estado: 'ANULADA' });
        const orden = await enlace({ cobroId: c.id });
        assert.ok((await laLista()).includes(orden));
    });
    test('F92 no aparece el de una factura pendiente: ese enlace sirve', async () => {
        const c = await nuevoCobro();
        const orden = await enlace({ cobroId: c.id });
        assert.ok(!(await laLista()).includes(orden));
    });
    test('F93 no aparece el que ya venció: Flow ya no lo cobra', async () => {
        const c = await nuevoCobro({ estado: 'PAGADA' });
        const orden = await enlace({ cobroId: c.id, vence: '2026-01-01' });
        assert.ok(!(await laLista()).includes(orden));
    });
    test('F94 sí aparece el que vence más adelante', async () => {
        const c = await nuevoCobro({ estado: 'PAGADA' });
        const orden = await enlace({ cobroId: c.id, vence: '2099-01-01' });
        assert.ok((await laLista()).includes(orden));
    });
    test('F95 no aparece el que ya se pagó ni el anulado', async () => {
        const c = await nuevoCobro({ estado: 'PAGADA' });
        const lista = [await enlace({ cobroId: c.id, estado: 'pagado' }), await enlace({ cobroId: c.id, estado: 'anulado' })];
        const hoy = await laLista();
        assert.ok(lista.every((o) => !hoy.includes(o)));
    });
    test('F96 no aparece el de otra organización', async () => {
        const c = await nuevoCobro({ estado: 'PAGADA' });
        const orden = await enlace({ cobroId: c.id });
        assert.ok(!(await pf.enlacesPorAnular(randomUUID())).some((e) => e.orden === orden));
    });
    test('F97 los que no vencen van primero: son los que no se resuelven solos', async () => {
        const lista = await pf.enlacesPorAnular(ORG);
        const primeroConFecha = lista.findIndex((e) => e.vence);
        assert.ok(primeroConFecha >= 0);
        assert.ok(lista.slice(primeroConFecha).every((e) => e.vence), 'un enlace sin vencimiento quedó debajo de uno con fecha');
    });
    test('F98 la bandeja trae la lista', async () => {
        const c = await nuevoCobro({ estado: 'PAGADA' });
        const orden = await enlace({ cobroId: c.id });
        assert.ok((await pf.bandeja(ORG)).enlacesPorAnular.some((e) => e.orden === orden));
    });
    test('F99 lo anulado en el panel de Flow sale de la lista; lo pendiente se queda', async () => {
        const c = await nuevoCobro({ estado: 'PAGADA' });
        const anulado = await enlace({ cobroId: c.id });
        const sigue = await enlace({ cobroId: c.id });
        const estado = async (o) => ({ commerceOrder: o, flowOrder: null, estado: o === anulado ? 'anulado' : 'pendiente', monto: 35700, pagador: null, asunto: null, medio: null, fechaPago: null, comision: null, impuesto: null, neto: null, fechaDeposito: null });
        const r = await pf.revisarEnlacesPorAnular(ORG, { estado });
        assert.ok(r.anulados >= 1);
        assert.equal(await estadoDe(anulado), 'anulado');
        assert.equal(await estadoDe(sigue), 'pendiente');
        const hoy = await laLista();
        assert.ok(!hoy.includes(anulado));
        assert.ok(hoy.includes(sigue));
    });
    test('F100 si en Flow ya está pagado, queda por revisar en la bandeja', async () => {
        const c = await nuevoCobro({ estado: 'PAGADA' });
        const pagado = await enlace({ cobroId: c.id });
        const estado = async (o) => ({ commerceOrder: o, flowOrder: null, estado: o === pagado ? 'pagado' : 'pendiente', monto: 35700, pagador: 'qa@qa-conciliacion.cl', asunto: null, medio: 'Webpay', fechaPago: '2026-11-04 10:00:00', comision: null, impuesto: null, neto: null, fechaDeposito: null });
        const r = await pf.revisarEnlacesPorAnular(ORG, { estado });
        assert.ok(r.pagados >= 1);
        const { rows: [f] } = await pool.query('SELECT estado, revision, cobro_id FROM pago_flow WHERE commerce_order = $1', [pagado]);
        assert.deepEqual([f.estado, f.revision, f.cobro_id], ['pagado', 'por_revisar', c.id]);
    });
    test('F101 Flow falla con uno: se cuenta y sigue con los demás', async () => {
        const c = await nuevoCobro({ estado: 'PAGADA' });
        const malo = await enlace({ cobroId: c.id });
        const bueno = await enlace({ cobroId: c.id });
        const estado = async (o) => {
            if (o === malo) throw new Error('Flow caído');
            return { commerceOrder: o, flowOrder: null, estado: o === bueno ? 'anulado' : 'pendiente', monto: 35700, pagador: null, asunto: null, medio: null, fechaPago: null, comision: null, impuesto: null, neto: null, fechaDeposito: null };
        };
        const r = await pf.revisarEnlacesPorAnular(ORG, { estado });
        assert.ok(r.errores >= 1);
        assert.equal(await estadoDe(malo), 'pendiente');
        assert.equal(await estadoDe(bueno), 'anulado');
    });
    test('F102 traer los pagos de Flow también revisa los enlaces', async () => {
        const c = await nuevoCobro({ estado: 'PAGADA' });
        const orden = await enlace({ cobroId: c.id });
        const estado = async (o) => ({ commerceOrder: o, flowOrder: null, estado: o === orden ? 'anulado' : 'pendiente', monto: 35700, pagador: null, asunto: null, medio: null, fechaPago: null, comision: null, impuesto: null, neto: null, fechaDeposito: null });
        const r = await pf.sincronizar({ organizacionId: ORG, desde: '2026-11-01', hasta: '2026-11-01' }, { pagosDelDia: async () => [], estado });
        assert.ok(r.enlaces.anulados >= 1);
        assert.equal(await estadoDe(orden), 'anulado');
    });
});
