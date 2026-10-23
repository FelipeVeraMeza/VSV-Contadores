// ============================================================================
// «PLAN / CONCEPTO» DE LA FACTURA MANUAL · 23-10-2026
// ----------------------------------------------------------------------------
// «Me debe indicar qué planes tengo; a una empresa nueva se le queda esa
// elección; si es antigua sale altiro su plan; si tiene GO y añade otro se
// suma; también puede ser un cambio de plan. A prueba de tontos» (Felipe).
//
// Parte 1 · la regla pura (src/lib/planDeFactura.js).
// Parte 2 · contra la base, en una transacción que se deshace
//           (src/services/planDeFactura.js). Usa el arnés de la oficina
//           virtual: necesita la migración 2026-10-23 aplicada (o QA_MIGRAR=1).
//
// P = caso a favor · C = caso en contra
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import 'dotenv/config';
import { decidirPlan, textoDecision, precioSugerido, planesQueCuentan, mesSiguiente, esPlanVacio } from '../../src/lib/planDeFactura.js';

const GO = { planId: 'go', nombre: 'GO', principal: true, precioPactado: 30000, periodicidad: 'mensual' };
const FREE = { planId: 'free', nombre: 'FREE', principal: true };

describe('La regla', () => {
  test('P01 · empresa nueva (sin planes) → el plan elegido se asigna', () => {
    assert.deepEqual(decidirPlan({ planesActuales: [], planId: 'ov' }), { ok: true, accion: 'asignar' });
  });
  test('P02 · con solo FREE cuenta como sin plan → asignar', () => {
    assert.equal(decidirPlan({ planesActuales: [FREE], planId: 'go' }).accion, 'asignar');
    assert.equal(esPlanVacio(' free '), true);
  });
  test('P03 · elige el plan que ya tiene → no cambia nada', () => {
    assert.equal(decidirPlan({ planesActuales: [GO], planId: 'go' }).accion, 'ya_tiene');
  });
  test('C04 · tiene GO y elige otro SIN decir qué pasa → no deja emitir y pregunta', () => {
    const d = decidirPlan({ planesActuales: [GO], planId: 'ov' });
    assert.equal(d.ok, false); assert.equal(d.pregunta, true);
    assert.match(d.error, /ya tiene GO/);
  });
  test('P05 · tiene GO y elige otro diciendo «adicional», «cambiar» o «puntual» → pasa', () => {
    for (const a of ['adicional', 'cambiar', 'puntual']) assert.equal(decidirPlan({ planesActuales: [GO], planId: 'ov', accion: a }).accion, a);
  });
  test('C06 · una acción inventada no pasa', () => {
    assert.equal(decidirPlan({ planesActuales: [GO], planId: 'ov', accion: 'borrar' }).ok, false);
  });
  test('C07 · sin plan y sin concepto no se emite', () => {
    assert.match(decidirPlan({ planesActuales: [GO] }).error, /Elige el plan/);
  });
  test('P08 · concepto libre (cobro puntual) pasa sin tocar la ficha', () => {
    assert.equal(decidirPlan({ planesActuales: [GO], concepto: 'Renta 2026' }).accion, 'libre');
  });
  test('P09 · el principal va primero y FREE no cuenta', () => {
    const l = planesQueCuentan([{ planId: 'ov', nombre: 'OFICINA VIRTUAL' }, FREE, GO]);
    assert.deepEqual(l.map((p) => p.planId), ['go', 'ov']);
  });
  test('P10 · precio sugerido: el pactado si ya lo tiene, si no el de lista', () => {
    assert.equal(precioSugerido({ id: 'go', precioBase: 35000 }, [GO]), 30000);
    assert.equal(precioSugerido({ id: 'ov', precioBase: 70000 }, [GO]), 70000);
  });
  test('P11 · los textos dicen qué va a pasar', () => {
    assert.match(textoDecision('adicional', { planNuevo: 'OFICINA VIRTUAL', planActual: 'GO' }), /se suma a GO/);
    assert.match(textoDecision('cambiar', { planNuevo: 'EXECUTIVE', planActual: 'GO' }), /reemplaza a GO/);
    assert.equal(mesSiguiente('2026-12'), '2027-01');
  });
});

// ---------------------------------------------------------------------------
const { pool } = await import('../../src/database/db.js');
const { rows: [mig] } = await pool.query(
  `SELECT 1 FROM information_schema.columns WHERE table_name = 'empresa' AND column_name = 'es_prueba'`).catch(() => ({ rows: [] }));
const correr = !!mig || process.env.QA_MIGRAR === '1';
if (!correr) await pool.end().catch(() => {});

describe('Contra la base (transacción que se deshace)', { skip: correr ? false : 'falta aplicar la migración 2026-10-23 (o QA_MIGRAR=1)' }, () => {
  let t; let svc; let org; let planes; let emp;
  const USUARIO = { nombre: 'QA plan-de-factura' };
  const planesVigentes = async (id) => (await t.q(
    `SELECT pl.nombre, ep.principal, ep.precio_pactado::int AS precio, to_char(ep.fecha_inicio, 'YYYY-MM-DD') AS desde
       FROM empresa_plan ep JOIN plan pl ON pl.id = ep.plan_id
      WHERE ep.empresa_id = $1 AND ep.fecha_termino IS NULL ORDER BY ep.principal DESC, pl.nombre`, [id])).rows;
  const ficha = async (id) => (await t.q(
    `SELECT pl.nombre AS plan, e.precio_mensual::int AS honorario FROM empresa e LEFT JOIN plan pl ON pl.id = e.plan_id WHERE e.id = $1`, [id])).rows[0];

  before(async () => {
    const { abrirTransaccion, orgVyO } = await import('../ovArnes.mjs');
    t = await abrirTransaccion();
    svc = await import('../../src/services/planDeFactura.js');
    org = await orgVyO(t.q);
    const { rows } = await t.q(`SELECT id, nombre FROM plan WHERE organizacion_id = $1`, [org]);
    planes = Object.fromEntries(rows.map((r) => [r.nombre, r.id]));
    ({ rows: [{ id: emp }] } = await t.q(
      `INSERT INTO empresa (razon_social, organizacion_id, activo, en_cartera) VALUES ('QA PLANES SPA', $1, true, true) RETURNING id`, [org]));
  });
  after(async () => { await t?.cerrar(); });

  test('B01 P · empresa nueva + GO → queda GO como principal, honorario $30.000 e historial', async () => {
    const r = await svc.aplicarPlanDeFactura({ organizacionId: org, empresaId: emp, planId: planes.GO, accion: 'asignar', precio: 30000, periodoServicio: '2026-10', folio: '9001', usuario: USUARIO });
    assert.equal(r.accion, 'asignar');
    assert.deepEqual(await ficha(emp), { plan: 'GO', honorario: 30000 });
    assert.deepEqual((await planesVigentes(emp)).map((p) => [p.nombre, p.principal]), [['GO', true]]);
    const { rows: h } = await t.q(`SELECT plan_nuevo_nombre, motivo FROM empresa_plan_historial WHERE empresa_id = $1`, [emp]);
    assert.equal(h.length, 1); assert.match(h[0].motivo, /factura N° 9001/);
  });
  test('C02 · elegir otro plan sin decir qué pasa → el servidor no deja emitir', async () => {
    await assert.rejects(svc.validarPlanAntesDeEmitir({ organizacionId: org, empresaId: emp, planId: planes['OFICINA VIRTUAL'] }), /ya tiene GO/);
  });
  test('B03 P · GO + Oficina Virtual «adicional» → dos planes; el anual NO suma al honorario del mes', async () => {
    await svc.aplicarPlanDeFactura({ organizacionId: org, empresaId: emp, planId: planes['OFICINA VIRTUAL'], accion: 'adicional', precio: 70000, periodoServicio: '2026-10', usuario: USUARIO });
    assert.deepEqual((await planesVigentes(emp)).map((p) => [p.nombre, p.principal]), [['GO', true], ['OFICINA VIRTUAL', false]]);
    assert.deepEqual(await ficha(emp), { plan: 'GO', honorario: 30000 });
  });
  test('B04 P · un adicional MENSUAL sí suma: GO $30.000 + EMPRENDEDOR $10.000 = $40.000', async () => {
    await svc.aplicarPlanDeFactura({ organizacionId: org, empresaId: emp, planId: planes.EMPRENDEDOR, accion: 'adicional', precio: 10000, periodoServicio: '2026-10', usuario: USUARIO });
    assert.equal((await ficha(emp)).honorario, 40000);
  });
  test('B05 P · cambiar GO → EXECUTIVE desde noviembre: GO termina, EXECUTIVE principal, honorario $50.000 + $10.000', async () => {
    await svc.aplicarPlanDeFactura({ organizacionId: org, empresaId: emp, planId: planes.EXECUTIVE, accion: 'cambiar', precio: 50000, periodoServicio: '2026-11', usuario: USUARIO });
    const v = await planesVigentes(emp);
    assert.deepEqual(v.map((p) => [p.nombre, p.principal]), [['EXECUTIVE', true], ['EMPRENDEDOR', false], ['OFICINA VIRTUAL', false]]);
    assert.equal(v[0].desde, '2026-11-01');
    assert.deepEqual(await ficha(emp), { plan: 'EXECUTIVE', honorario: 60000 });
    const { rows: [go] } = await t.q(
      `SELECT to_char(fecha_termino, 'YYYY-MM-DD') AS hasta FROM empresa_plan WHERE empresa_id = $1 AND plan_id = $2`, [emp, planes.GO]);
    assert.equal(go.hasta, '2026-10-31');
  });
  test('C06 · cambio de plan con el mes ya facturado → rige desde el mes siguiente y lo avisa', async () => {
    await t.q(
      `INSERT INTO cobro_mensual (organizacion_id, empresa_id, periodo, monto_esperado, monto_facturado, folio, estado)
       VALUES ($1, $2, '2026-12-01', 50000, 50000, '9002', 'PENDIENTE_PAGO')`, [org, emp]);
    const r = await svc.aplicarPlanDeFactura({ organizacionId: org, empresaId: emp, planId: planes['FULL EMPRENDEDOR'], accion: 'cambiar', precio: 60500, periodoServicio: '2026-12', folio: '9003', usuario: USUARIO });
    assert.match(r.aviso, /ya se facturó \(folio 9002\).*01-2027/);
    assert.equal((await planesVigentes(emp))[0].desde, '2027-01-01');
  });
  test('P07 · «solo esta factura» no toca la ficha', async () => {
    const antes = await ficha(emp);
    const r = await svc.aplicarPlanDeFactura({ organizacionId: org, empresaId: emp, planId: planes.GO, accion: 'puntual', precio: 30000, periodoServicio: '2026-12', usuario: USUARIO });
    assert.equal(r.accion, 'puntual');
    assert.deepEqual(await ficha(emp), antes);
  });
  test('C08 · un plan de otra organización no se acepta', async () => {
    await assert.rejects(svc.validarPlanAntesDeEmitir({ organizacionId: '00000000-0000-0000-0000-000000000000', empresaId: emp, planId: planes.GO }), /no existe en tu catálogo/);
  });
});
