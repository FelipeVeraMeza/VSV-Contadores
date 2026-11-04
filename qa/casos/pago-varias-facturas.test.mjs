// ============================================================================
// UN PAGO PARA VARIAS FACTURAS, DESDE EL COBRO DEL MES · 04-11-2026
// ----------------------------------------------------------------------------
// Caso real: KEOA GROUP paga $35.700 por sus tres facturas de $11.900. «Marcar
// pagada» solo ligaba el pago a UNA: aplicaba $11.900, dejaba $23.800 como
// saldo a favor y el pago salía de la lista, sin poder ligarlo a las otras dos.
//
// Parte 1 · lógica pura (src/lib/pagoDeCobro.js y src/lib/bandejaPagos.js).
// Parte 2 · contra la base, dentro de UNA transacción que se deshace.
//
// P = caso a favor · C = caso en contra
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import 'dotenv/config';
import * as pago from '../../src/lib/pagoDeCobro.js';
import * as bandeja from '../../src/lib/bandejaPagos.js';

const F = (id, periodo, saldo, extra = {}) => ({ id, empresaId: 'e1', folio: id, periodo, emision: `${periodo}-28`, saldo, ...extra });
const KEOA = [F('jul', '2026-07', 11900), F('sep', '2026-09', 11900), F('oct', '2026-10', 11900)];

describe('Qué facturas cubre un pago', () => {
  test('P01 · KEOA: $35.700 cubre sus tres facturas, partiendo desde cualquiera', () => {
    for (const desde of ['jul', 'sep', 'oct']) {
      const r = pago.facturasQueCubre(35700, KEOA, desde, '2026-11-03');
      assert.deepEqual(r, { ids: ['jul', 'sep', 'oct'], exacto: true }, desde);
    }
  });
  test('P02 · si cubre dos de tres, toma la abierta y la más antigua', () => {
    assert.deepEqual(pago.facturasQueCubre(23800, KEOA, 'oct', '2026-11-03').ids, ['jul', 'oct']);
  });
  test('P03 · el monto es el de la factura → solo esa', () => {
    assert.deepEqual(pago.facturasQueCubre(11900, KEOA, 'sep', '2026-11-03'), { ids: ['sep'], exacto: true });
  });
  test('C04 · ninguna combinación calza → no adivina: solo la abierta', () => {
    assert.deepEqual(pago.facturasQueCubre(20000, KEOA, 'jul', '2026-11-03'), { ids: ['jul'], exacto: false });
  });
  test('C05 · no suma una factura emitida después del pago', () => {
    assert.deepEqual(pago.facturasQueCubre(23800, KEOA, 'jul', '2026-08-15'), { ids: ['jul'], exacto: false });
  });
  test('P06 · tolera $1 de redondeo del IVA', () => {
    assert.equal(pago.facturasQueCubre(35699, KEOA, 'jul', '2026-11-03').exacto, true);
  });
  test('C07 · la factura abierta no está en la lista → no revienta', () => {
    assert.deepEqual(pago.facturasQueCubre(35700, KEOA, 'otra', '2026-11-03'), { ids: ['otra'], exacto: false });
  });
});

describe('Repartir un pago', () => {
  test('P08 · calza exacto: a cada una su saldo, de la más antigua en adelante', () => {
    const r = pago.repartirPago(35700, [KEOA[2], KEOA[0], KEOA[1]]);
    assert.deepEqual(r.aplicaciones.map((a) => [a.cobroId, a.monto]), [['jul', 11900], ['sep', 11900], ['oct', 11900]]);
    assert.deepEqual([r.sobra, r.falta, r.sinPlata], [0, 0, []]);
  });
  test('P09 · alcanza a medias: la más nueva queda con abono parcial', () => {
    const r = pago.repartirPago(20000, KEOA.slice(0, 2));
    assert.deepEqual(r.aplicaciones.map((a) => a.monto), [11900, 8100]);
    assert.equal(r.falta, 3800);
  });
  test('P10 · sobra plata: se dice cuánto', () => assert.equal(pago.repartirPago(30000, KEOA.slice(0, 2)).sobra, 6200));
  test('C11 · una factura a la que no le llega nada se informa', () => {
    assert.deepEqual(pago.repartirPago(11900, KEOA.slice(0, 2)).sinPlata, ['sep']);
  });
  test('C12 · el redondeo de $1 no cuenta como diferencia', () => {
    const r = pago.repartirPago(35699, KEOA);
    assert.deepEqual([r.sobra, r.falta, r.sinPlata], [0, 0, []]);
  });
});

describe('Elegir facturas en el detalle de la bandeja', () => {
  const lista = KEOA.map((f) => ({ ...f, propuesta: true }));
  test('P13 · quitar una de la propuesta y volver a marcarla deja las tres', () => {
    const sin = bandeja.alternarFactura(['jul', 'sep', 'oct'], 'sep', lista, 35700);
    assert.deepEqual(sin, ['jul', 'oct']);
    assert.deepEqual(bandeja.alternarFactura(sin, 'sep', lista, 35700).sort(), ['jul', 'oct', 'sep']);
  });
  test('P14 · el pago ya está cubierto: tocar otra la cambia, no la suma', () => {
    assert.deepEqual(bandeja.alternarFactura(['jul'], 'sep', lista, 11900), ['sep']);
  });
  test('C15 · no se suman facturas de dos empresas', () => {
    const otra = { ...F('x', '2026-10', 11900), empresaId: 'e2' };
    assert.deepEqual(bandeja.alternarFactura(['jul'], 'x', [...lista, otra], 35700), ['x']);
  });
  test('C16 · no se mezclan pendientes con una ya pagada', () => {
    const pagada = { ...F('p', '2026-06', 0), monto: 11900, pagada: true };
    assert.deepEqual(bandeja.alternarFactura(['jul'], 'p', [...lista, pagada], 35700), ['p']);
    assert.deepEqual(bandeja.alternarFactura(['p'], 'jul', [...lista, pagada], 35700), ['jul']);
  });
  test('P17 · tocar la única elegida la deja sin ninguna', () => {
    assert.deepEqual(bandeja.alternarFactura(['jul'], 'jul', lista, 11900), []);
  });
});

// ---------------------------------------------------------------------------
// Parte 2 · contra la base
// ---------------------------------------------------------------------------
describe('Contra la base (transacción que se deshace)', () => {
  let t; let pf; let org; let empresaId; let otraEmpresa; let n = 0;
  const USUARIO = { id: null, nombre: 'QA varias facturas' };

  const cobro = async (empresa, periodo, neto = 10000, estado = 'PENDIENTE_PAGO') => {
    const { rows: [{ id }] } = await t.q(
      `INSERT INTO cobro_mensual (organizacion_id, empresa_id, periodo, monto_esperado, monto_facturado, folio, tipo_dte, estado, fecha_emision)
       VALUES ($1, $2, $3, $4, $4, $5, '33', $6, ($3::date + 27)) RETURNING id`,
      [org, empresa, `${periodo}-01`, neto, String(998000 + (++n)), estado]);
    return id;
  };
  const pagoFlow = async (monto, correo = 'keoa.qa@example.com') => {
    const { rows: [{ id }] } = await t.q(
      `INSERT INTO pago_flow (organizacion_id, commerce_order, origen, monto, email, estado, pagador, fecha_pago, revision, asunto)
       VALUES ($1, $2, 'historico', $3, $4, 'pagado', $4, now(), 'por_revisar', '1 unidad de SERVICIOS') RETURNING id`,
      [org, `QAVARIAS${++n}`, monto, correo]);
    return id;
  };
  const empresaNueva = async (nombre, correo) => {
    const { rows: [{ id }] } = await t.q(
      `INSERT INTO empresa (razon_social, organizacion_id, activo, en_cartera, email_corporativo) VALUES ($1, $2, true, true, $3) RETURNING id`,
      [nombre, org, correo]);
    return id;
  };
  const estados = async (ids) => {
    const { rows } = await t.q(`SELECT id, estado FROM cobro_mensual WHERE id = ANY($1::uuid[])`, [ids]);
    return ids.map((id) => rows.find((r) => r.id === id).estado);
  };

  before(async () => {
    const { abrirTransaccion, orgVyO } = await import('../ovArnes.mjs');
    t = await abrirTransaccion();
    pf = await import('../../src/services/flow/pagosFlow.js');
    org = await orgVyO(t.q);
    empresaId = await empresaNueva('QA KEOA SPA', 'keoa.qa@example.com');
    otraEmpresa = await empresaNueva('QA OTRA SPA', 'otra.qa@example.com');
  });
  after(async () => { await t?.cerrar(); });

  test('B01 P · el diálogo recibe las facturas de la empresa y entiende que el pago las suma', async () => {
    const [a, b, c] = [await cobro(empresaId, '2026-07'), await cobro(empresaId, '2026-09'), await cobro(empresaId, '2026-10')];
    const p = await pagoFlow(35700);
    const r = await pf.candidatosDeCobro({ organizacionId: org, cobroId: b });
    assert.deepEqual(r.facturasEmpresa.map((f) => f.id), [a, b, c]);
    assert.deepEqual(r.facturasEmpresa.map((f) => f.saldo), [11900, 11900, 11900]);
    assert.equal(r.sugerido.flow?.id, p);
    const razones = r.sugerido.flow.razones.join(' ');
    assert.match(razones, /suma exacto 3 facturas/i);
    assert.doesNotMatch(razones, /Sobran/);
    await pf.descartar({ organizacionId: org, usuario: USUARIO, origen: 'flow', id: p, nota: 'limpieza QA' });
    await t.q(`UPDATE cobro_mensual SET estado = 'ANULADA' WHERE id = ANY($1::uuid[])`, [[a, b, c]]);
  });

  test('B02 P · KEOA: las tres quedan pagadas con un solo pago y sin saldo a favor', async () => {
    const [a, b, c] = [await cobro(empresaId, '2026-07'), await cobro(empresaId, '2026-09'), await cobro(empresaId, '2026-10')];
    const p = await pagoFlow(35700);
    const r = await pf.pagarCobro({
      organizacionId: org, usuario: USUARIO, cobroId: b, medio: 'flow', pago: { origen: 'flow', id: p }, otrasFacturas: [a, c],
    });
    assert.equal(r.aplicado.length, 3);
    assert.deepEqual(await estados([a, b, c]), ['PAGADA', 'PAGADA', 'PAGADA']);
    const { rows: lig } = await t.q(`SELECT cobro_id, monto FROM conciliacion_pago WHERE pago_flow_id = $1`, [p]);
    assert.equal(lig.length, 3);
    assert.equal(lig.reduce((s, x) => s + Number(x.monto), 0), 35700);
    const { rows: [pf1] } = await t.q(`SELECT revision, nota_revision FROM pago_flow WHERE id = $1`, [p]);
    assert.equal(pf1.revision, 'aprobado');
    assert.doesNotMatch(pf1.nota_revision || '', /Saldo a favor/);

    // B03 · deshacer devuelve las tres a pendiente y el pago a la bandeja.
    await pf.deshacer({ organizacionId: org, origen: 'flow', id: p });
    assert.deepEqual(await estados([a, b, c]), ['PENDIENTE_PAGO', 'PENDIENTE_PAGO', 'PENDIENTE_PAGO']);
    await pf.descartar({ organizacionId: org, usuario: USUARIO, origen: 'flow', id: p, nota: 'limpieza QA' });
    await t.q(`UPDATE cobro_mensual SET estado = 'ANULADA' WHERE id = ANY($1::uuid[])`, [[a, b, c]]);
  });

  test('B04 C · sin elegir las otras, un pago mayor sigue pidiendo confirmación', async () => {
    const a = await cobro(empresaId, '2026-07');
    const p = await pagoFlow(35700);
    await assert.rejects(pf.pagarCobro({ organizacionId: org, usuario: USUARIO, cobroId: a, medio: 'flow', pago: { origen: 'flow', id: p } }),
      (e) => e.diferencia && /sobran \$23\.800/.test(e.message));
    assert.deepEqual(await estados([a]), ['PENDIENTE_PAGO']);
  });

  test('B05 C · no se reparte entre facturas de otra empresa', async () => {
    const a = await cobro(empresaId, '2026-08');
    const x = await cobro(otraEmpresa, '2026-08');
    const p = await pagoFlow(23800);
    await assert.rejects(pf.pagarCobro({ organizacionId: org, usuario: USUARIO, cobroId: a, medio: 'flow', pago: { origen: 'flow', id: p }, otrasFacturas: [x] }),
      /misma empresa/);
    assert.deepEqual(await estados([a, x]), ['PENDIENTE_PAGO', 'PENDIENTE_PAGO']);
  });

  test('B06 C · no se acepta una factura ya pagada entre las otras', async () => {
    const a = await cobro(empresaId, '2026-06');
    const y = await cobro(empresaId, '2026-05', 10000, 'PAGADA');
    const p = await pagoFlow(23800);
    await assert.rejects(pf.pagarCobro({ organizacionId: org, usuario: USUARIO, cobroId: a, medio: 'flow', pago: { origen: 'flow', id: p }, otrasFacturas: [y] }),
      /no está pendiente/);
  });

  test('B07 C · un id inválido se rechaza sin llegar a la base', async () => {
    const a = await cobro(empresaId, '2026-04');
    const p = await pagoFlow(23800);
    await assert.rejects(pf.pagarCobro({ organizacionId: org, usuario: USUARIO, cobroId: a, medio: 'flow', pago: { origen: 'flow', id: p }, otrasFacturas: ['1; DROP TABLE x'] }),
      /no es válida/);
  });

  test('B08 C · si a una factura no le llega plata, no se aplica nada', async () => {
    const [a, b] = [await cobro(otraEmpresa, '2026-03'), await cobro(otraEmpresa, '2026-04')];
    const p = await pagoFlow(11900, 'otra.qa@example.com');
    await assert.rejects(pf.pagarCobro({ organizacionId: org, usuario: USUARIO, cobroId: a, medio: 'flow', pago: { origen: 'flow', id: p }, otrasFacturas: [b], aceptarDiferencia: true }),
      /no alcanza/);
    assert.deepEqual(await estados([a, b]), ['PENDIENTE_PAGO', 'PENDIENTE_PAGO']);
  });

  test('B09 P · alcanza a medias: confirma, la antigua queda pagada y la nueva con abono', async () => {
    const [a, b] = [await cobro(otraEmpresa, '2026-01'), await cobro(otraEmpresa, '2026-02')];
    const p = await pagoFlow(20000, 'otra.qa@example.com');
    const args = { organizacionId: org, usuario: USUARIO, cobroId: b, medio: 'flow', pago: { origen: 'flow', id: p }, otrasFacturas: [a] };
    await assert.rejects(pf.pagarCobro(args), (e) => e.diferencia && /las 2 facturas deben \$23\.800/.test(e.message));
    await pf.pagarCobro({ ...args, aceptarDiferencia: true });
    assert.deepEqual(await estados([a, b]), ['PAGADA', 'PENDIENTE_PAGO']);
    const { rows: [ab] } = await t.q(`SELECT monto FROM cobro_abono WHERE cobro_id = $1`, [b]);
    assert.equal(Number(ab.monto), 8100);
  });

  test('B10 P · la bitácora deja una línea por factura', async () => {
    const { pagarCobro } = await import('../../src/controllers/flow.controllers.js');
    const emp = await empresaNueva('QA BITACORA SPA', 'bitacora.qa@example.com');
    const [a, b] = [await cobro(emp, '2026-07'), await cobro(emp, '2026-08')];
    const p = await pagoFlow(23800, 'bitacora.qa@example.com');
    let salida = null;
    const res = { status() { return this; }, json(x) { salida = x; return this; } };
    await pagarCobro({
      params: { cobroId: a }, user: { organizacionId: org, nombre: 'QA varias facturas' },
      body: { medio: 'flow', pago: { origen: 'flow', id: p }, otrasFacturas: [b] },
    }, res);
    assert.equal(salida?.success, true, salida?.message);
    const { rows } = await t.q(
      `SELECT entidad_id FROM bitacora_sistema WHERE modulo = 'cobros' AND accion = 'registrar_pago' AND entidad_id = ANY($1::text[])`, [[a, b]]);
    assert.equal(rows.length, 2);
  });

  test('B11 C · una factura sola sigue igual: el pago exacto la marca pagada', async () => {
    const emp = await empresaNueva('QA SOLA SPA', 'sola.qa@example.com');
    const a = await cobro(emp, '2026-07');
    const p = await pagoFlow(11900, 'sola.qa@example.com');
    const r = await pf.pagarCobro({ organizacionId: org, usuario: USUARIO, cobroId: a, medio: 'flow', pago: { origen: 'flow', id: p } });
    assert.equal(r.aplicado.length, 1);
    assert.deepEqual(await estados([a]), ['PAGADA']);
  });
});
