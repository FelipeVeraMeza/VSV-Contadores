// ============================================================================
// «MARCAR PAGADA» CON EL MEDIO DE PAGO · 23-10-2026
// ----------------------------------------------------------------------------
// «Cuando diga que está pagada debe indicar cómo se pagó: Flow, transferencia
// u otro medio. Si es por Flow debe vincular el pago con los que ya están
// registrados (“oye, ¿es este?”) o buscarlo a mano» (Felipe, 22-10-2026).
//
// Parte 1 · lógica pura (src/lib/pagoDeCobro.js): siempre.
// Parte 2 · contra la base, dentro de UNA transacción que se deshace
//           (pagosFlow.candidatosDeCobro y pagarCobro). Solo corre si la
//           migración 2026-10-23_pagos_prueba_prospectos.sql ya está aplicada:
//           aplicarla acá dentro tomaría cobro_mensual en exclusiva mientras
//           corren las pruebas y dejaría esperando a producción.
//
// P = caso a favor · C = caso en contra
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import 'dotenv/config';
import {
  puntajePago, sugerido, ordenarCandidatos, coincideBusqueda, comoSePago, errorDePagoManual, MEDIOS_PAGO,
} from '../../src/lib/pagoDeCobro.js';

const COBRO = { id: 'c1', empresaId: 'e1', empresa: 'ACME SPA', folio: '1591', emision: '2026-09-30', saldo: 30000 };

describe('Puntaje: qué pago es de qué factura', () => {
  test('P01 · el enlace de pago era de esta factura → puntaje alto y razón clara', () => {
    const r = puntajePago({ monto: 30000, fecha: '2026-10-02', cobroOrdenId: 'c1' }, COBRO);
    assert.ok(r.puntos >= 140);
    assert.match(r.razones.join(' '), /enlace de pago era de esta factura/);
  });
  test('P02 · el correo del pagador es de la empresa y el monto calza → sugerible', () => {
    const r = puntajePago({ monto: 30000, fecha: '2026-10-02', pagador: 'a@acme.cl' }, COBRO, { empresasDelPagador: ['e1'] });
    assert.ok(r.puntos >= 90, `puntos ${r.puntos}`);
    assert.equal(r.cuadra, 'exacto');
  });
  test('P03 · menciona el folio en la glosa', () => {
    const r = puntajePago({ monto: 30000, texto: 'pago factura 1591' }, COBRO);
    assert.match(r.razones.join(' '), /N° 1591/);
  });
  test('C04 · el folio 1591 NO se confunde con 15910', () => {
    const r = puntajePago({ monto: 30000, texto: 'orden 15910' }, COBRO);
    assert.doesNotMatch(r.razones.join(' '), /N° 1591/);
  });
  test('C05 · solo calza el monto (sin correo ni orden) → no se sugiere solo', () => {
    const r = puntajePago({ monto: 30000, fecha: '2026-10-02' }, COBRO);
    assert.ok(r.puntos < 90);
    assert.equal(sugerido([{ ...r, id: 'p1' }]), null);
  });
  test('P06 · abono parcial y sobrante quedan dichos', () => {
    assert.equal(puntajePago({ monto: 10000 }, COBRO).cuadra, 'parcial');
    const sobra = puntajePago({ monto: 50000 }, COBRO);
    assert.equal(sobra.cuadra, 'sobra');
    assert.match(sobra.razones.join(' '), /Sobran \$20\.000/);
  });
  test('C07 · un pago anterior a la factura baja el puntaje', () => {
    const antes = puntajePago({ monto: 30000, fecha: '2026-09-01', cobroOrdenId: 'c1' }, COBRO);
    const despues = puntajePago({ monto: 30000, fecha: '2026-10-01', cobroOrdenId: 'c1' }, COBRO);
    assert.ok(antes.puntos < despues.puntos);
    assert.match(antes.razones.join(' '), /anterior a la factura/);
  });
});

describe('Sugerencia «¿es este?»', () => {
  test('P08 · lo que propone el motor de la bandeja va primero', () => {
    const l = ordenarCandidatos([{ id: 'a', puntos: 150 }, { id: 'b', puntos: 40, propuesto: true }]);
    assert.equal(l[0].id, 'b');
    assert.equal(sugerido(l).id, 'b');
  });
  test('C09 · dos candidatos igual de buenos → no sugiere: elige una persona', () => {
    const l = ordenarCandidatos([{ id: 'a', puntos: 95 }, { id: 'b', puntos: 93 }]);
    assert.equal(sugerido(l), null);
  });
  test('C10 · sin candidatos → null', () => assert.equal(sugerido([]), null));
});

describe('Búsqueda manual', () => {
  const c = { monto: 35700, pagador: 'Carolina@gomez.cl', pagadorNombre: 'Carolina Unurraga', orden: 'SP9X2', empresasPagador: ['GOMEZ & UNDURRAGA'] };
  test('P11 · por monto con o sin puntos', () => {
    assert.ok(coincideBusqueda(c, '35.700'));
    assert.ok(coincideBusqueda(c, '35700'));
  });
  test('P12 · por nombre, correo, orden o empresa', () => {
    for (const t of ['carolina', 'gomez.cl', 'sp9x2', 'undurraga']) assert.ok(coincideBusqueda(c, t), t);
  });
  test('C13 · algo que no está → no coincide', () => assert.equal(coincideBusqueda(c, 'telex'), false));
  test('P14 · vacío muestra todo', () => assert.ok(coincideBusqueda(c, '  ')));
});

describe('Cómo se pagó, en la fila', () => {
  test('P15 · Flow con orden y quién registró', () => {
    assert.equal(comoSePago({ medioPago: 'flow', flowOrden: 'SP1', pagoRegistradoPor: 'Matías' }), 'Flow · orden SP1 · registró Matías');
  });
  test('P16 · transferencia sola', () => assert.equal(comoSePago({ medioPago: 'transferencia' }), 'Transferencia'));
  test('C17 · sin medio (pagos viejos) → vacío, la pantalla dice «medio sin registrar»', () => assert.equal(comoSePago({}), ''));
});

describe('Validación del pago a mano', () => {
  const hoy = '2026-10-23';
  test('P18 · transferencia con fecha de hoy pasa', () => assert.equal(errorDePagoManual({ medio: 'transferencia', fecha: hoy }, hoy), null));
  test('C19 · sin medio no pasa', () => assert.match(errorDePagoManual({ medio: '' }, hoy), /Elige cómo se pagó/));
  test('C20 · Flow a mano no pasa: se elige el pago de Flow', () => assert.match(errorDePagoManual({ medio: 'flow' }, hoy), /lista de pagos de Flow/));
  test('C21 · «otro» sin nota no pasa', () => assert.match(errorDePagoManual({ medio: 'otro', nota: '  ' }, hoy), /cuál fue el medio/));
  test('P22 · «otro» con nota pasa', () => assert.equal(errorDePagoManual({ medio: 'otro', nota: 'depósito en caja' }, hoy), null));
  test('C23 · fecha futura no pasa', () => assert.match(errorDePagoManual({ medio: 'efectivo', fecha: '2026-10-24' }, hoy), /futura/));
  test('C24 · fecha inválida no pasa', () => assert.match(errorDePagoManual({ medio: 'efectivo', fecha: '23-10-2026' }, hoy), /no es válida/));
  test('P25 · los medios son los mismos que acepta la base', () => {
    assert.deepEqual(MEDIOS_PAGO, ['flow', 'transferencia', 'efectivo', 'cheque', 'tarjeta', 'otro']);
  });
});

// ---------------------------------------------------------------------------
// Parte 2 · contra la base
// ---------------------------------------------------------------------------
const { pool } = await import('../../src/database/db.js');
const { rows: [mig] } = await pool.query(
  `SELECT 1 FROM information_schema.columns WHERE table_name = 'cobro_mensual' AND column_name = 'pago_registrado_nombre'`).catch(() => ({ rows: [] }));
const conMigracion = !!mig;
// QA_MIGRAR=1 aplica la migración DENTRO de la transacción (se deshace al
// final). Toma las tablas en exclusiva mientras dura: usarlo solo para una
// corrida corta, nunca en un barrido completo.
const migrarAca = !conMigracion && process.env.QA_MIGRAR === '1';
if (!conMigracion && !migrarAca) await pool.end().catch(() => {});

describe('Contra la base (transacción que se deshace)', { skip: (conMigracion || migrarAca) ? false : 'falta aplicar la migración 2026-10-23_pagos_prueba_prospectos.sql (o QA_MIGRAR=1)' }, () => {
  let t; let pf; let org; let empresaId; let cobroId; let flowId;
  const USUARIO = { id: null, nombre: 'QA pago-de-cobro' };

  before(async () => {
    const { abrirTransaccion, orgVyO } = await import('../ovArnes.mjs');
    t = await abrirTransaccion();   // con QA_MIGRAR=1 aplica la migración adentro
    pf = await import('../../src/services/flow/pagosFlow.js');
    org = await orgVyO(t.q);
    ({ rows: [{ id: empresaId }] } = await t.q(
      `INSERT INTO empresa (razon_social, organizacion_id, activo, en_cartera) VALUES ('QA PAGOS SPA', $1, true, true) RETURNING id`, [org]));
    await t.q(`INSERT INTO empresa_contacto (empresa_id, nombre, email) VALUES ($1, 'Pagadora QA', 'pagadora.qa@example.com')`, [empresaId])
      .catch(() => t.q(`UPDATE empresa SET email_corporativo = 'pagadora.qa@example.com' WHERE id = $1`, [empresaId]));
    await t.q(`UPDATE empresa SET email_corporativo = 'pagadora.qa@example.com' WHERE id = $1`, [empresaId]);
    ({ rows: [{ id: cobroId }] } = await t.q(
      `INSERT INTO cobro_mensual (organizacion_id, empresa_id, periodo, monto_esperado, monto_facturado, folio, tipo_dte, estado,
                                  fecha_emision, fecha_vencimiento)
       VALUES ($1, $2, '2026-09-01', 25210, 25210, '999001', '33', 'PENDIENTE_PAGO', now() - interval '20 days', current_date - 15)
       RETURNING id`, [org, empresaId]));
    ({ rows: [{ id: flowId }] } = await t.q(
      `INSERT INTO pago_flow (organizacion_id, commerce_order, origen, monto, email, estado, pagador, fecha_pago, revision, asunto)
       VALUES ($1, 'SPQA1', 'historico', 30000, 'pagadora.qa@example.com', 'pagado', 'pagadora.qa@example.com', now() - interval '3 days', 'por_revisar', 'Pago web')
       RETURNING id`, [org]));
  });
  after(async () => { await t?.cerrar(); });

  test('B01 P · el pago de Flow del correo del cliente aparece y se sugiere «¿es este?»', async () => {
    const r = await pf.candidatosDeCobro({ organizacionId: org, cobroId });
    assert.equal(r.cobro.saldo, 30000);
    const c = r.candidatos.find((x) => x.id === flowId);
    assert.ok(c, 'el pago está entre los candidatos');
    assert.equal(r.sugerido.flow?.id, flowId);
  });
  test('B02 C · Flow sin elegir un pago no se acepta', async () => {
    await assert.rejects(pf.pagarCobro({ organizacionId: org, usuario: USUARIO, cobroId, medio: 'flow' }), /lista de pagos de Flow/);
  });
  test('B03 P · ligar el pago: factura PAGADA, medio flow, quién registró y sale de la bandeja', async () => {
    const r = await pf.pagarCobro({ organizacionId: org, usuario: USUARIO, cobroId, medio: 'flow', pago: { origen: 'flow', id: flowId } });
    assert.equal(r.aplicado[0].pagada, true);
    const { rows: [cm] } = await t.q(`SELECT estado, medio_pago, pago_registrado_nombre FROM cobro_mensual WHERE id = $1`, [cobroId]);
    assert.deepEqual([cm.estado, cm.medio_pago, cm.pago_registrado_nombre], ['PAGADA', 'flow', 'QA pago-de-cobro']);
    const { rows: [p] } = await t.q(`SELECT revision FROM pago_flow WHERE id = $1`, [flowId]);
    assert.equal(p.revision, 'aprobado');
  });
  test('B04 C · el mismo pago no se liga a una segunda factura', async () => {
    const { rows: [{ id: otro }] } = await t.q(
      `INSERT INTO cobro_mensual (organizacion_id, empresa_id, periodo, monto_esperado, monto_facturado, folio, tipo_dte, estado, fecha_emision)
       VALUES ($1, $2, '2026-10-01', 25210, 25210, '999002', '33', 'PENDIENTE_PAGO', now()) RETURNING id`, [org, empresaId]);
    await assert.rejects(pf.pagarCobro({ organizacionId: org, usuario: USUARIO, cobroId: otro, medio: 'flow', pago: { origen: 'flow', id: flowId } }),
      /ya está ligado/);
  });
  test('B05 C · un monto que no calza pide confirmación', async () => {
    const { rows: [{ id: otro }] } = await t.q(
      `INSERT INTO cobro_mensual (organizacion_id, empresa_id, periodo, monto_esperado, monto_facturado, folio, tipo_dte, estado, fecha_emision)
       VALUES ($1, $2, '2026-08-01', 50000, 50000, '999003', '33', 'PENDIENTE_PAGO', now()) RETURNING id`, [org, empresaId]);
    const { rows: [{ id: f2 }] } = await t.q(
      `INSERT INTO pago_flow (organizacion_id, commerce_order, origen, monto, estado, pagador, fecha_pago, revision, asunto)
       VALUES ($1, 'SPQA2', 'historico', 20000, 'pagado', 'x@y.cl', now(), 'por_revisar', 'Pago web') RETURNING id`, [org]);
    await assert.rejects(
      pf.pagarCobro({ organizacionId: org, usuario: USUARIO, cobroId: otro, medio: 'flow', pago: { origen: 'flow', id: f2 } }),
      (e) => e.diferencia && /abono parcial/.test(e.message));
    const r = await pf.pagarCobro({ organizacionId: org, usuario: USUARIO, cobroId: otro, medio: 'flow', pago: { origen: 'flow', id: f2 }, aceptarDiferencia: true });
    assert.equal(r.aplicado[0].pagada, false, 'queda como abono');
  });
  test('B06 P · transferencia a mano: queda el medio, la nota y quién la registró', async () => {
    const { rows: [{ id: otro }] } = await t.q(
      `INSERT INTO cobro_mensual (organizacion_id, empresa_id, periodo, monto_esperado, monto_facturado, folio, tipo_dte, estado, fecha_emision)
       VALUES ($1, $2, '2026-07-01', 10000, 10000, '999004', '33', 'PENDIENTE_PAGO', now()) RETURNING id`, [org, empresaId]);
    await pf.pagarCobro({ organizacionId: org, usuario: USUARIO, cobroId: otro, medio: 'transferencia', fecha: '2026-10-20', nota: 'comprobante por WhatsApp' });
    const { rows: [cm] } = await t.q(
      `SELECT estado, medio_pago, pago_nota, pago_registrado_nombre, to_char(fecha_pago AT TIME ZONE 'America/Santiago', 'YYYY-MM-DD') AS dia
         FROM cobro_mensual WHERE id = $1`, [otro]);
    assert.deepEqual([cm.estado, cm.medio_pago, cm.pago_nota, cm.pago_registrado_nombre, cm.dia],
      ['PAGADA', 'transferencia', 'comprobante por WhatsApp', 'QA pago-de-cobro', '2026-10-20']);
  });
  test('B07 C · una factura POR_EMITIR o ANULADA no se marca pagada', async () => {
    const { rows: [{ id: pe }] } = await t.q(
      `INSERT INTO cobro_mensual (organizacion_id, empresa_id, periodo, monto_esperado, estado)
       VALUES ($1, $2, '2026-11-01', 10000, 'POR_EMITIR') RETURNING id`, [org, empresaId]);
    await assert.rejects(pf.pagarCobro({ organizacionId: org, usuario: USUARIO, cobroId: pe, medio: 'efectivo' }), /no tiene factura emitida/);
  });
  test('B08 C · un cobro de prueba no se liga a un pago real', async () => {
    const { rows: [{ id: pr }] } = await t.q(
      `INSERT INTO cobro_mensual (organizacion_id, empresa_id, periodo, monto_esperado, monto_facturado, folio, tipo_dte, estado, es_prueba, fecha_emision)
       VALUES ($1, $2, '2026-06-01', 10000, 10000, '999005', '33', 'PENDIENTE_PAGO', true, now()) RETURNING id`, [org, empresaId]);
    const { rows: [{ id: f3 }] } = await t.q(
      `INSERT INTO pago_flow (organizacion_id, commerce_order, origen, monto, estado, fecha_pago, revision, asunto)
       VALUES ($1, 'SPQA3', 'historico', 11900, 'pagado', now(), 'por_revisar', 'Pago web') RETURNING id`, [org]);
    await assert.rejects(pf.pagarCobro({ organizacionId: org, usuario: USUARIO, cobroId: pr, medio: 'flow', pago: { origen: 'flow', id: f3 } }), /prueba/);
  });
});
