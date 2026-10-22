// ============================================================================
// «EL CLIENTE YA PAGÓ» AL EMITIR LA FACTURA · 22-10-2026
// ----------------------------------------------------------------------------
// En el formulario de factura única, la casilla deja la factura PAGADA apenas
// el robot devuelve el folio: estado, fecha y medio de pago, y la línea en la
// bitácora con quién lo dijo. Se valida ANTES de emitir (un dato mal escrito no
// deja una factura emitida con el pago sin anotar) y solo toca el cobro de ESE
// folio, si estaba pendiente.
// Contra la base, dentro de una transacción que se deshace (qa/ovArnes.mjs).
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { abrirTransaccion, orgVyO } from '../ovArnes.mjs';
import { leerPagoPrevio, marcarPagadaAlEmitir, MEDIOS_PAGO } from '../../src/controllers/dte.controllers.js';

const HOY = '2026-10-22';

describe('Lo que manda la pantalla (se valida antes de emitir)', () => {
  test('Y01 P · sin la casilla: nada que hacer', () => assert.equal(leerPagoPrevio(null, HOY), null));
  test('Y02 P · transferencia de hoy', () => assert.deepEqual(leerPagoPrevio({ medio: 'transferencia', fecha: HOY }, HOY), { medio: 'transferencia', fecha: HOY }));
  test('Y03 P · el medio en mayúsculas se acepta', () => assert.equal(leerPagoPrevio({ medio: 'Efectivo', fecha: HOY }, HOY).medio, 'efectivo'));
  test('Y04 P · los medios son los que acepta la base (CHECK de cobro_mensual)', () => assert.deepEqual(MEDIOS_PAGO, ['transferencia', 'efectivo', 'cheque', 'tarjeta', 'otro']));
  test('Y05 C · un medio inventado', () => assert.throws(() => leerPagoPrevio({ medio: 'bitcoin', fecha: HOY }, HOY), /Elige con qué pagó/));
  test('Y06 C · sin fecha', () => assert.throws(() => leerPagoPrevio({ medio: 'efectivo' }, HOY), /fecha del pago no es válida/));
  test('Y07 C · fecha mal escrita', () => assert.throws(() => leerPagoPrevio({ medio: 'efectivo', fecha: '22-10-2026' }, HOY), /no es válida/));
  test('Y08 C · fecha futura', () => assert.throws(() => leerPagoPrevio({ medio: 'efectivo', fecha: '2026-10-23' }, HOY), /no puede ser futura/));
  test('Y09 P · una fecha pasada (pagó por adelantado)', () => assert.equal(leerPagoPrevio({ medio: 'cheque', fecha: '2026-09-30' }, HOY).fecha, '2026-09-30'));
});

describe('Contra la base', () => {
  let tx; let q; let org; let empresa;
  const req = { user: { usuarioId: null, nombre: 'QA factura pagada', organizacionId: null } };
  const cobro = async (folio, estado = 'PENDIENTE_PAGO', o = org) => (await q(
    `INSERT INTO cobro_mensual (organizacion_id, empresa_id, periodo, monto_esperado, monto_facturado, folio, tipo_dte, estado)
     VALUES ($1, $2, '2026-10-01', 70000, 83300, $3, '33', $4) RETURNING id`, [o, empresa, folio, estado])).rows[0].id;
  before(async () => {
    tx = await abrirTransaccion(); q = tx.q; org = await orgVyO(q);
    req.user.organizacionId = org;
    ({ rows: [{ id: empresa }] } = await q(`INSERT INTO empresa (razon_social, organizacion_id) VALUES ('YA PAGADA QA SPA', $1) RETURNING id`, [org]));
  });
  after(async () => { await tx?.cerrar(); });

  test('Y10 P · la factura queda PAGADA con su fecha y medio', async () => {
    const id = await cobro('QA-99001');
    const r = await marcarPagadaAlEmitir(req, { folio: 'QA-99001', organizacionId: org, pago: { medio: 'transferencia', fecha: '2026-10-20' } });
    assert.equal(r.pagada, true);
    const { rows: [c] } = await q(`SELECT estado, medio_pago, to_char(fecha_pago AT TIME ZONE 'America/Santiago', 'YYYY-MM-DD') AS dia FROM cobro_mensual WHERE id = $1`, [id]);
    assert.deepEqual([c.estado, c.medio_pago, c.dia], ['PAGADA', 'transferencia', '2026-10-20']);
  });
  test('Y11 P · queda en la bitácora quién lo dijo, qué folio y cuánto', async () => {
    const { rows: [b] } = await q(`SELECT usuario_nombre, descripcion FROM bitacora_sistema WHERE descripcion LIKE '%factura QA-99001%' ORDER BY created_at DESC LIMIT 1`);
    assert.equal(b.usuario_nombre, 'QA factura pagada');
    assert.match(b.descripcion, /PAGADA al emitir/); assert.match(b.descripcion, /\$83\.300/); assert.match(b.descripcion, /transferencia, pagado el 20-10-2026/);
  });
  test('Y12 C · un folio que no está en la cobranza: no marca nada y lo avisa', async () => {
    const r = await marcarPagadaAlEmitir(req, { folio: 'QA-NOEXISTE', organizacionId: org, pago: { medio: 'efectivo', fecha: HOY } });
    assert.equal(r.pagada, false); assert.match(r.motivo, /márcala pagada en Cobro del Mes/);
  });
  test('Y13 C · un cobro ANULADO no se resucita como pagado', async () => {
    const id = await cobro('QA-99002', 'ANULADA');
    const r = await marcarPagadaAlEmitir(req, { folio: 'QA-99002', organizacionId: org, pago: { medio: 'efectivo', fecha: HOY } });
    assert.equal(r.pagada, false);
    assert.equal((await q(`SELECT estado FROM cobro_mensual WHERE id = $1`, [id])).rows[0].estado, 'ANULADA');
  });
  test('Y14 C · el mismo folio en otra organización no se toca', async () => {
    const { rows: [otra] } = await q(`SELECT id FROM organizacion WHERE id <> $1 LIMIT 1`, [org]);
    const id = await cobro('QA-99003', 'PENDIENTE_PAGO', otra.id);
    const r = await marcarPagadaAlEmitir(req, { folio: 'QA-99003', organizacionId: org, pago: { medio: 'efectivo', fecha: HOY } });
    assert.equal(r.pagada, false);
    assert.equal((await q(`SELECT estado FROM cobro_mensual WHERE id = $1`, [id])).rows[0].estado, 'PENDIENTE_PAGO');
  });
  test('Y15 P · el folio con espacios (como lo deja a veces el SII) igual se encuentra', async () => {
    await cobro(' QA-99004 ');
    const r = await marcarPagadaAlEmitir(req, { folio: 'QA-99004', organizacionId: org, pago: { medio: 'tarjeta', fecha: HOY } });
    assert.equal(r.pagada, true);
  });
  test('Y16 C · marcar dos veces no deja dos líneas ni cambia la fecha', async () => {
    const r = await marcarPagadaAlEmitir(req, { folio: 'QA-99001', organizacionId: org, pago: { medio: 'efectivo', fecha: HOY } });
    assert.equal(r.pagada, false);
    const { rows: [c] } = await q(`SELECT medio_pago FROM cobro_mensual WHERE TRIM(folio) = 'QA-99001'`);
    assert.equal(c.medio_pago, 'transferencia');
  });
});
