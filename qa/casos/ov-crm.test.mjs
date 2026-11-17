// ============================================================================
// OFICINA VIRTUAL · FASE 7 · ALTA EN EL CRM Y COBRO DEL MES · 20-10-2026
// ----------------------------------------------------------------------------
// LA TRAMPA (src/utils/planPeriodico.js): una empresa con honorario propio
// (`precio_mensual`) se cobra TODOS los meses aunque su plan sea anual. Y una
// empresa SIN plan cuenta como mensual. La venta online entra con el plan
// «OFICINA VIRTUAL ONLINE» ($45.000 anual), sin honorario propio, y con un
// cobro en el mes del contrato: el Cobro del Mes no la vuelve a cobrar en los
// 11 meses siguientes y sí en el 13 (RF-16).
//
// Contra la base real, dentro de una transacción que se deshace (qa/ovArnes.mjs).
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  abrirTransaccion, orgVyO, flowDeMentira, flowConfirma, robotDeMentira, rutLibres, rutPrueba,
  CANDADO_LIBRE, CREDENCIALES, DATOS_EMPRESA, DATOS_PERSONA, RUT_EMPRESA, RUT_REP,
} from '../ovArnes.mjs';
import * as sol from '../../src/services/ov/solicitudes.js';
import * as adm from '../../src/services/ov/admin.js';
import { emitirDocumento } from '../../src/services/ov/documentoTributario.js';
import { envioDePrueba } from '../../src/services/ov/correos.js';
import { sqlPlanTocaEnMes, SQL_PERIODICIDAD_PLAN } from '../../src/utils/planPeriodico.js';
import { hoyChile } from '../../src/lib/hoyChile.js';
import { generarCobrosDelMes } from '../../src/services/cobrosPorPlan.js';

let tx; let q; let org; let flow;
const hoy = hoyChile();
const EQUIPO = { usuarioId: null, nombre: 'QA oficina virtual' };
const PDF = Buffer.from('%PDF-1.4\n% firmado QA\n%%EOF');
const fila = async (token) => (await q('SELECT * FROM ov_solicitud WHERE token_hash = $1', [sol.hashToken(token)])).rows[0];
const hash = (r) => createHash('sha256').update(r).digest('hex');
const falla = (p, status, patron) => assert.rejects(p, (e) => { assert.equal(e.status, status, e.message); if (patron) assert.match(e.message, patron); return true; });

/** Un expediente de punta a punta hasta «entregada». */
async function entregada(correo, datos, { factura = true, hasta = 'entregada', plan = null } = {}) {
  const r = await sol.crearSolicitud({ correo, plan }, { crearEnlace: flow.crearEnlace });
  const s0 = await fila(r.token);
  await flowConfirma(q, s0.pago_flow_id, 'pagado');
  await sol.verSolicitud(r.token);
  const v = await sol.guardarDatos(r.token, datos, { hoy });
  await sol.aceptar(r.token, { sha256: v.borrador.sha256 }, { hoy, emitir: async () => {} });
  const s = await fila(r.token);
  if (factura && s.doc_tipo === 'factura') {
    await emitirDocumento(s.id, { robot: robotDeMentira(q).robot, credenciales: CREDENCIALES, puedeUsarCuenta: async () => true, candado: CANDADO_LIBRE });
  }
  if (hasta === 'aceptada') return fila(r.token);
  await adm.subirFirmado(org, s.id, { pdf: PDF }, EQUIPO);
  return fila(r.token);
}

/** Lo que dejó el alta automática (al subir el firmado), leído de la base. */
async function altaDe(id) {
  const { rows: [x] } = await q(
    `SELECT s.empresa_id AS "empresaId", s.persona_id AS "personaId", s.alta_at AS "altaAt", p.cobro_id AS "cobroId"
       FROM ov_solicitud s LEFT JOIN pago_flow p ON p.id = s.pago_flow_id WHERE s.id = $1`, [id]);
  return x;
}
/** Los planes vigentes de la empresa (empresa_plan), por nombre. */
const planesDe = async (empresaId) => (await q(
  `SELECT p.nombre FROM empresa_plan ep JOIN plan p ON p.id = ep.plan_id WHERE ep.empresa_id = $1 AND ep.fecha_termino IS NULL ORDER BY p.nombre`,
  [empresaId])).rows.map((r) => r.nombre);
const eventoCon = async (id, texto) => (await q(`SELECT 1 FROM ov_evento WHERE solicitud_id = $1 AND detalle ILIKE $2`, [id, `%${texto}%`])).rows.length > 0;

/** ¿El Cobro del Mes la cobraría en el mes `n` meses después del contrato? */
async function cobraEnMes(empresaId, n) {
  const { rows: [r] } = await q(
    `SELECT ${sqlPlanTocaEnMes(`(date_trunc('month', $2::date) + make_interval(months => $3))::date`)} AS toca,
            ${SQL_PERIODICIDAD_PLAN} AS periodicidad
       FROM empresa e LEFT JOIN plan p ON p.id = e.plan_id WHERE e.id = $1`, [empresaId, hoy, n]);
  return r.toca;
}

before(async () => {
  tx = await abrirTransaccion();
  q = tx.q;
  org = await orgVyO(q);
  process.env.OV_ORGANIZACION_ID = org;
  flow = flowDeMentira(q);
  envioDePrueba.fn = async () => true;
  assert.equal(await rutLibres(q), true, 'los RUT de prueba ya existen en el CRM');
});
after(async () => { envioDePrueba.fn = null; await tx?.cerrar(); });

describe('Alta de una empresa facturada', () => {
  let s; let alta;
  before(async () => { s = await entregada('qa-crm-empresa@ejemplo.invalid', DATOS_EMPRESA); });
  test('C01 C · sin contrato firmado no se da de alta', async () => {
    // Sin factura: con el mismo RUT, una segunda factura sería un segundo cobro de la empresa (C05).
    const a = await entregada('qa-crm-sinfirma@ejemplo.invalid', DATOS_EMPRESA, { hasta: 'aceptada', factura: false });
    await falla(adm.darDeAlta(org, a.id, EQUIPO), 409, /firmado/);
  });
  test('C02 P · al subir el firmado queda dado de alta SOLO: empresa, persona y cobro', async () => {
    alta = await altaDe(s.id);
    assert.ok(alta.altaAt, 'no se dio de alta automáticamente');
    assert.ok(alta.empresaId && alta.personaId && alta.cobroId);
    assert.equal(await eventoCon(s.id, 'Dado de alta en el CRM'), true);
  });
  test('C03 P · la empresa es la misma que creó la factura (no se duplica)', async () => {
    const { rows } = await q(`SELECT id FROM empresa WHERE rut_hash = $1 AND organizacion_id = $2`, [hash(RUT_EMPRESA), org]);
    assert.equal(rows.length, 1); assert.equal(rows[0].id, alta.empresaId);
  });
  test('C04 P · con el plan OFICINA VIRTUAL ONLINE y SIN honorario propio', async () => {
    const { rows: [e] } = await q(`SELECT e.precio_mensual, p.nombre, p.precio_base, p.periodicidad FROM empresa e JOIN plan p ON p.id = e.plan_id WHERE e.id = $1`, [alta.empresaId]);
    assert.equal(e.nombre, 'OFICINA VIRTUAL ONLINE'); assert.equal(Number(e.precio_base), 45000); assert.equal(e.periodicidad, 'anual');
    assert.equal(e.precio_mensual, null);
  });
  test('C05 P · el cobro es el de la factura (con su folio), no uno nuevo', async () => {
    const { rows: [c] } = await q(`SELECT folio FROM cobro_mensual WHERE id = $1`, [alta.cobroId]);
    assert.equal(c.folio, s.doc_folio);
    const { rows } = await q(`SELECT id FROM cobro_mensual WHERE empresa_id = $1`, [alta.empresaId]);
    assert.equal(rows.length, 1);
  });
  test('C05b P · la factura nace PAGADA y el pago de Flow queda conciliado solo, una sola vez', async () => {
    const { rows: [c] } = await q(`SELECT estado FROM cobro_mensual WHERE id = $1`, [alta.cobroId]);
    assert.equal(c.estado, 'PAGADA');
    const { rows: [p] } = await q(`SELECT revision FROM pago_flow WHERE id = $1`, [s.pago_flow_id]);
    assert.equal(p.revision, 'aprobado');
    const { rows } = await q(`SELECT cobro_id FROM conciliacion_pago WHERE pago_flow_id = $1`, [s.pago_flow_id]);
    assert.equal(rows.length, 1); assert.equal(rows[0].cobro_id, alta.cobroId);
  });
  test('C06 P · la persona del representante, con correo, teléfono y su cargo', async () => {
    const { rows: [p] } = await q(`SELECT p.*, pe.cargo FROM persona p JOIN persona_empresa pe ON pe.persona_id = p.id WHERE p.id = $1 AND pe.empresa_id = $2`, [alta.personaId, alta.empresaId]);
    assert.equal(p.rut_hash, hash(RUT_REP)); assert.equal(p.estado, 'activo'); assert.equal(p.origen, 'web'); assert.equal(p.cargo, 'Representante legal');
    assert.equal((await q(`SELECT count(*)::int AS n FROM persona_correo WHERE persona_id = $1`, [p.id])).rows[0].n, 1);
    assert.equal((await q(`SELECT count(*)::int AS n FROM persona_telefono WHERE persona_id = $1`, [p.id])).rows[0].n, 1);
  });
  test('C07 C · darla de alta dos veces: 409', async () => falla(adm.darDeAlta(org, s.id, EQUIPO), 409, /Ya está dado de alta/));
  test('C08 P · el expediente queda ligado a la empresa y la persona', async () => {
    const x = (await q('SELECT empresa_id, persona_id, alta_at FROM ov_solicitud WHERE id = $1', [s.id])).rows[0];
    assert.equal(x.empresa_id, alta.empresaId); assert.equal(x.persona_id, alta.personaId); assert.ok(x.alta_at);
  });
  for (let n = 1; n <= 11; n++) {
    test(`C${String(8 + n).padStart(2, '0')} C · el Cobro del Mes NO la cobra ${n} mes(es) después`, async () => assert.equal(await cobraEnMes(alta.empresaId, n), false));
  }
  test('C20 P · y SÍ la cobra a los 12 meses (renovación)', async () => assert.equal(await cobraEnMes(alta.empresaId, 12), true));
});

describe('Alta sin factura (boleta o sin inicio de actividades)', () => {
  let s; let alta;
  before(async () => { s = await entregada('qa-crm-boleta@ejemplo.invalid', DATOS_PERSONA('segunda')); });
  test('C21 P · se crea la empresa (persona) con el plan nuevo', async () => {
    alta = await altaDe(s.id);
    assert.ok(alta.altaAt, 'no se dio de alta automáticamente');
    const { rows: [e] } = await q(`SELECT e.tipo_cliente, e.precio_mensual, p.nombre FROM empresa e JOIN plan p ON p.id = e.plan_id WHERE e.id = $1`, [alta.empresaId]);
    assert.equal(e.tipo_cliente, 'Persona'); assert.equal(e.nombre, 'OFICINA VIRTUAL ONLINE'); assert.equal(e.precio_mensual, null);
  });
  test('C22 P · con un cobro PAGADO del mes del contrato, por $45.000 neto, sin folio', async () => {
    const { rows: [c] } = await q(`SELECT estado, monto_esperado, folio, to_char(periodo, 'YYYY-MM') AS periodo, nota_precio, medio_pago FROM cobro_mensual WHERE id = $1`, [alta.cobroId]);
    assert.equal(c.estado, 'PAGADA'); assert.equal(Number(c.monto_esperado), 45000); assert.equal(c.folio, null);
    assert.equal(c.periodo, hoy.slice(0, 7)); assert.match(c.nota_precio, /boleta pendiente/);
    // Desde el 23-10-2026 un pago por Flow queda como 'flow' (antes 'tarjeta').
    assert.equal(c.medio_pago, 'flow');
  });
  test('C23 P · el pago de Flow queda ligado a ese cobro', async () => {
    const { rows: [p] } = await q(`SELECT cobro_id FROM pago_flow WHERE id = $1`, [s.pago_flow_id]);
    assert.equal(p.cobro_id, alta.cobroId);
  });
  test('C23b P · y queda conciliado SOLO: aprobado, fuera de «Pagos por aprobar» (17-11-2026)', async () => {
    const { rows: [p] } = await q(`SELECT revision, revisado_nombre FROM pago_flow WHERE id = $1`, [s.pago_flow_id]);
    assert.equal(p.revision, 'aprobado'); assert.match(p.revisado_nombre, /Sistema/);
    const { rows } = await q(`SELECT cobro_id, via, confianza, marco_pagada, monto FROM conciliacion_pago WHERE pago_flow_id = $1`, [s.pago_flow_id]);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].cobro_id, alta.cobroId); assert.equal(rows[0].via, 'orden'); assert.equal(rows[0].marco_pagada, false);
    assert.equal(Number(rows[0].monto), 53550);
    assert.equal(await eventoCon(s.id, 'pago de Flow conciliado solo'), true);
  });
  test('C24 C · tampoco la cobra en los 11 meses siguientes', async () => {
    for (let n = 1; n <= 11; n++) assert.equal(await cobraEnMes(alta.empresaId, n), false, `mes ${n}`);
  });
  test('C25 P · la persona natural queda como «Titular»', async () => {
    const { rows: [pe] } = await q(`SELECT cargo FROM persona_empresa WHERE persona_id = $1 AND empresa_id = $2`, [alta.personaId, alta.empresaId]);
    assert.equal(pe.cargo, 'Titular');
  });
});

describe('Alta de un cliente que ya estaba en el CRM', () => {
  test('C26 P · si el Cobro del Mes ya le había creado un cobro POR_EMITIR del mes, se usa ese (sin duplicar)', async () => {
    const s = await entregada('qa-crm-poremitir@ejemplo.invalid', DATOS_PERSONA('sin_inicio'), { hasta: 'aceptada' });
    // El Cobro del Mes corrió antes de la firma: ya hay una empresa con un cobro por emitir.
    const rut = DATOS_PERSONA('sin_inicio').repRut;
    let { rows: [e] } = await q(`SELECT id FROM empresa WHERE rut_hash = $1 AND organizacion_id = $2`, [hash(rut), org]);
    if (!e) ({ rows: [e] } = await q(`INSERT INTO empresa (razon_social, rut_hash, organizacion_id) VALUES ('Juan Prueba Rojas', $1, $2) RETURNING id`, [hash(rut), org]));
    await q(`DELETE FROM cobro_mensual WHERE empresa_id = $1`, [e.id]);
    const { rows: [c] } = await q(`INSERT INTO cobro_mensual (organizacion_id, empresa_id, periodo, monto_esperado, estado) VALUES ($1, $2, date_trunc('month', $3::date)::date, 0, 'POR_EMITIR') RETURNING id`, [org, e.id, hoy]);
    await adm.subirFirmado(org, s.id, { pdf: PDF }, EQUIPO);
    const alta = await altaDe(s.id);
    assert.equal(alta.empresaId, e.id); assert.equal(alta.cobroId, c.id);
    const { rows: [x] } = await q(`SELECT estado, monto_esperado FROM cobro_mensual WHERE id = $1`, [c.id]);
    assert.equal(x.estado, 'PAGADA'); assert.equal(Number(x.monto_esperado), 45000);
  });
  // 13-11-2026: «si existe se le debe añadir lo que contrató» (Felipe). Antes
  // quedaba igual, con un aviso, y la oficina virtual no entraba a sus planes.
  test('C27 P · una empresa que ya tenía OTRO plan lo conserva y se le SUMA la oficina virtual', async () => {
    const otroRut = rutPrueba(77990333);
    const { rows: [plan] } = await q(`SELECT id FROM plan WHERE nombre = 'GO'`);
    await q(`INSERT INTO empresa (razon_social, rut_hash, organizacion_id, plan_id) VALUES ('CLIENTE ACTUAL QA SPA', $1, $2, $3)`, [hash(otroRut), org, plan.id]);
    const s = await entregada('qa-crm-otroplan@ejemplo.invalid', { ...DATOS_EMPRESA, razonSocial: 'CLIENTE ACTUAL QA SPA', rutEmpresa: otroRut }, { factura: false });
    const alta = await altaDe(s.id);
    const { rows: [e] } = await q(`SELECT plan_id FROM empresa WHERE id = $1`, [alta.empresaId]);
    assert.equal(e.plan_id, plan.id, 'el principal sigue siendo GO');
    assert.deepEqual(await planesDe(alta.empresaId), ['GO', 'OFICINA VIRTUAL ONLINE']);
    assert.equal(await eventoCon(s.id, 'se sumó a sus planes'), true);
  });
  test('C28 P · una empresa con honorario propio y sin plan registrado queda avisada', async () => {
    const otroRut = rutPrueba(77990444);
    await q(`INSERT INTO empresa (razon_social, rut_hash, organizacion_id, precio_mensual) VALUES ('CON HONORARIO QA SPA', $1, $2, 10000)`, [hash(otroRut), org]);
    const s = await entregada('qa-crm-honorario@ejemplo.invalid', { ...DATOS_EMPRESA, razonSocial: 'CON HONORARIO QA SPA', rutEmpresa: otroRut }, { factura: false });
    assert.ok((await altaDe(s.id)).altaAt);
    assert.equal(await eventoCon(s.id, 'honorario propio'), true);
  });
  test('C29 P · la persona que ya existía por RUT se reutiliza', async () => {
    const { rows } = await q(`SELECT id FROM persona WHERE rut_hash = $1 AND organizacion_id = $2`, [hash(RUT_REP), org]);
    assert.equal(rows.length, 1);
  });
  test('C30 P · el plan «OFICINA VIRTUAL» de los clientes actuales sigue en $70.000', async () => {
    const { rows: [p] } = await q(`SELECT precio_base, periodicidad FROM plan WHERE nombre = 'OFICINA VIRTUAL'`);
    assert.equal(Number(p.precio_base), 70000); assert.equal(p.periodicidad, 'anual');
  });
  test('C31 C · otra organización no puede dar de alta el expediente', async () => {
    const { rows: [s] } = await q(`SELECT id FROM ov_solicitud WHERE estado = 'entregada' LIMIT 1`);
    const { rows: [otra] } = await q(`SELECT id FROM organizacion WHERE id <> $1 LIMIT 1`, [org]);
    await falla(adm.darDeAlta(otra.id, s.id, EQUIPO), 404);
  });
});

// ---------------------------------------------------------------------------
// 13-11-2026 · LO CONTRATADO QUEDA EN SUS PLANES, CON SU PERIODICIDAD
// «Si no existe la empresa se debe crear y si existe se le debe añadir lo que
// contrató con la periodicidad determinada» (Felipe). El Cobro del Mes cobra lo
// que está en empresa_plan (cobrosPorPlan.js): sin esa fila la renovación no se
// cobraba nunca y a un cliente que ya existía no se le agregaba la oficina.
// ---------------------------------------------------------------------------
describe('Lo contratado queda en los planes de la empresa', () => {
  /** El Cobro del Mes de `n` meses después, solo para esa empresa: ¿le creó un cobro al plan? */
  async function generaEnMes(empresaId, empresaPlanId, n) {
    const mes = `(date_trunc('month', '${hoy}'::date) + make_interval(months => ${Number(n)}))::date`;
    await generarCobrosDelMes({ query: q },{ organizacionId: org, mes, empresaIds: [empresaId] });
    const { rows } = await q(`SELECT 1 FROM cobro_mensual WHERE empresa_plan_id = $1 AND periodo = ${mes}`, [empresaPlanId]);
    return rows.length > 0;
  }
  let nueva; let ep;
  before(async () => {
    const rut = rutPrueba(77990555);
    const s = await entregada('qa-crm-5anos@ejemplo.invalid', { ...DATOS_EMPRESA, razonSocial: 'CINCO AÑOS QA SPA', rutEmpresa: rut }, { factura: false, plan: '5anos' });
    nueva = await altaDe(s.id);
    ({ rows: [ep] } = await q(
      `SELECT ep.id, p.nombre, p.periodicidad FROM empresa_plan ep JOIN plan p ON p.id = ep.plan_id WHERE ep.empresa_id = $1 AND ep.fecha_termino IS NULL`,
      [nueva.empresaId]));
  });
  test('C32 P · empresa nueva: queda con el plan de 5 años registrado, quinquenal', async () => {
    assert.ok(ep, 'la empresa no quedó con planes');
    assert.equal(ep.nombre, 'OFICINA VIRTUAL ONLINE 5 AÑOS');
    assert.equal(ep.periodicidad, 'quinquenal');
  });
  test('C33 P · el cobro pagado es el de ese plan, por $120.000 neto', async () => {
    const { rows: [c] } = await q(`SELECT empresa_plan_id, estado, monto_esperado FROM cobro_mensual WHERE id = $1`, [nueva.cobroId]);
    assert.equal(c.empresa_plan_id, ep.id); assert.equal(c.estado, 'PAGADA'); assert.equal(Number(c.monto_esperado), 120000);
  });
  for (const n of [1, 12, 36, 59]) {
    test(`C34 C · el Cobro del Mes NO le cobra los 5 años de nuevo ${n} mes(es) después`, async () => assert.equal(await generaEnMes(nueva.empresaId, ep.id, n), false));
  }
  test('C35 P · y SÍ a los 60 meses (la renovación)', async () => assert.equal(await generaEnMes(nueva.empresaId, ep.id, 60), true));

  test('C36 C · el cobro de OTRO plan del mes (GO por emitir) no se usa para la oficina', async () => {
    const rut = rutPrueba(77990666);
    const { rows: [go] } = await q(`SELECT id FROM plan WHERE nombre = 'GO'`);
    const { rows: [e] } = await q(`INSERT INTO empresa (razon_social, rut_hash, organizacion_id, plan_id) VALUES ('CON GO QA SPA', $1, $2, $3) RETURNING id`, [hash(rut), org, go.id]);
    const { rows: [epGo] } = await q(`INSERT INTO empresa_plan (empresa_id, plan_id, principal) VALUES ($1, $2, true) RETURNING id`, [e.id, go.id]);
    const { rows: [cGo] } = await q(
      `INSERT INTO cobro_mensual (organizacion_id, empresa_id, empresa_plan_id, periodo, monto_esperado, estado)
       VALUES ($1, $2, $3, date_trunc('month', $4::date)::date, 30000, 'POR_EMITIR') RETURNING id`, [org, e.id, epGo.id, hoy]);
    const s = await entregada('qa-crm-congo@ejemplo.invalid', { ...DATOS_EMPRESA, razonSocial: 'CON GO QA SPA', rutEmpresa: rut }, { factura: false });
    const alta = await altaDe(s.id);
    assert.equal(alta.empresaId, e.id);
    assert.notEqual(alta.cobroId, cGo.id);
    const { rows: [x] } = await q(`SELECT estado, monto_esperado, empresa_plan_id FROM cobro_mensual WHERE id = $1`, [cGo.id]);
    assert.equal(x.estado, 'POR_EMITIR'); assert.equal(Number(x.monto_esperado), 30000); assert.equal(x.empresa_plan_id, epGo.id);
    assert.deepEqual(await planesDe(e.id), ['GO', 'OFICINA VIRTUAL ONLINE']);
  });
  test('C37 P · si ya tenía otra oficina virtual vigente, queda el aviso (se cobrarían las dos)', async () => {
    const rut = rutPrueba(77990777);
    const { rows: [vieja] } = await q(`SELECT id FROM plan WHERE nombre = 'OFICINA VIRTUAL' AND organizacion_id = $1`, [org]);
    const { rows: [e] } = await q(`INSERT INTO empresa (razon_social, rut_hash, organizacion_id, plan_id) VALUES ('OV VIEJA QA SPA', $1, $2, $3) RETURNING id`, [hash(rut), org, vieja.id]);
    await q(`INSERT INTO empresa_plan (empresa_id, plan_id, principal) VALUES ($1, $2, true)`, [e.id, vieja.id]);
    const s = await entregada('qa-crm-ovvieja@ejemplo.invalid', { ...DATOS_EMPRESA, razonSocial: 'OV VIEJA QA SPA', rutEmpresa: rut }, { factura: false, plan: '3anos' });
    assert.ok((await altaDe(s.id)).altaAt);
    assert.deepEqual(await planesDe(e.id), ['OFICINA VIRTUAL', 'OFICINA VIRTUAL ONLINE 3 AÑOS']);
    assert.equal(await eventoCon(s.id, 'dalo de baja'), true);
  });
});
