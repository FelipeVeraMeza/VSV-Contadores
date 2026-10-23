// ============================================================================
// HUMO · LOS CONTROLADORES QUE SE TOCARON EL 23-10-2026 RESPONDEN SIN ERROR
// ----------------------------------------------------------------------------
// `node --check` no ve los errores dentro del SQL. Esto llama a cada
// controlador modificado con un req/res de mentira, contra la base real, en
// UNA transacción que se deshace (qa/ovArnes.mjs): si una consulta tiene un
// error de SQL, el controlador responde 500 y la prueba lo dice.
// Necesita la migración 2026-10-23 aplicada (o QA_MIGRAR=1, corrida corta).
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import 'dotenv/config';

const { pool } = await import('../../src/database/db.js');
const { rows: [mig] } = await pool.query(
  `SELECT 1 FROM information_schema.columns WHERE table_name = 'empresa' AND column_name = 'es_prueba'`).catch(() => ({ rows: [] }));
const correr = !!mig || process.env.QA_MIGRAR === '1';
if (!correr) await pool.end().catch(() => {});

const llamar = async (fn, req) => {
  let estado = 200; let cuerpo = null; const headers = {};
  const res = {
    status(s) { estado = s; return this; },
    json(b) { cuerpo = b; return this; },
    send(b) { cuerpo = b; return this; },
    setHeader(k, v) { headers[k] = v; },
    headersSent: false,
  };
  await fn(req, res);
  return { estado, cuerpo, headers };
};

describe('Controladores del 23-10 contra la base', { skip: correr ? false : 'falta la migración 2026-10-23 (o QA_MIGRAR=1)' }, () => {
  let t; let org; let user; let empresa; let cobro;
  before(async () => {
    const { abrirTransaccion, orgVyO } = await import('../ovArnes.mjs');
    t = await abrirTransaccion();
    org = await orgVyO(t.q);
    const { rows: [u] } = await t.q(`SELECT id, nombre FROM usuario WHERE organizacion_id = $1 AND activo AND rol::text = 'Administrador' LIMIT 1`, [org]);
    user = { usuarioId: u.id, nombre: u.nombre, organizacionId: org, rol: 'Administrador' };
    ({ rows: [{ id: empresa }] } = await t.q(
      `INSERT INTO empresa (razon_social, organizacion_id, activo, en_cartera) VALUES ('QA HUMO SPA', $1, true, true) RETURNING id`, [org]));
    ({ rows: [{ id: cobro }] } = await t.q(
      `INSERT INTO cobro_mensual (organizacion_id, empresa_id, periodo, monto_esperado, monto_facturado, folio, tipo_dte, estado, fecha_emision, fecha_vencimiento)
       VALUES ($1, $2, date_trunc('month', now())::date, 30000, 30000, '999888', '33', 'PENDIENTE_PAGO', now(), current_date + 10) RETURNING id`, [org, empresa]));
  });
  after(async () => { await t?.cerrar(); });

  test('listarCobros trae medio de pago, quién registró y orden de Flow; sin cobros de prueba', async () => {
    const c = await import('../../src/controllers/cobros.controllers.js');
    await t.q(`INSERT INTO cobro_mensual (organizacion_id, empresa_id, periodo, monto_esperado, estado, es_prueba) VALUES ($1, $2, date_trunc('month', now())::date, 45000, 'PAGADA', true)`, [org, empresa]);
    const r = await llamar(c.listarCobros, { user, query: {} });
    assert.equal(r.estado, 200, JSON.stringify(r.cuerpo));
    const mios = r.cuerpo.cobros.filter((x) => x.empresaId === empresa);
    assert.equal(mios.length, 1, 'el cobro de prueba no aparece');
    assert.ok('medioPago' in mios[0] && 'flowOrden' in mios[0] && 'pagoRegistradoPor' in mios[0]);
  });
  test('resumenCobros responde (no cuenta pruebas)', async () => {
    const c = await import('../../src/controllers/cobros.controllers.js');
    const r = await llamar(c.resumenCobros, { user, query: {} });
    assert.equal(r.estado, 200, JSON.stringify(r.cuerpo));
  });
  test('«PAGADA» a secas por el camino viejo se rechaza', async () => {
    const c = await import('../../src/controllers/cobros.controllers.js');
    const r = await llamar(c.cambiarEstadoCobro, { user, params: { id: cobro }, body: { estado: 'PAGADA' } });
    assert.equal(r.estado, 400); assert.match(r.cuerpo.message, /Marcar pagada/);
  });
  test('pago en bloque del CRM: sin medio no; con medio sí, y queda guardado', async () => {
    const c = await import('../../src/controllers/cobros.controllers.js');
    const malo = await llamar(c.registrarPagoCliente, { user, params: { empresaId: empresa }, query: {}, body: {} });
    assert.equal(malo.estado, 400);
    const bueno = await llamar(c.registrarPagoCliente, { user, params: { empresaId: empresa }, query: {}, body: { medioPago: 'transferencia' } });
    assert.equal(bueno.estado, 200, JSON.stringify(bueno.cuerpo));
    const { rows: [x] } = await t.q(`SELECT estado, medio_pago, pago_registrado_nombre FROM cobro_mensual WHERE id = $1`, [cobro]);
    assert.deepEqual([x.estado, x.medio_pago, x.pago_registrado_nombre], ['PAGADA', 'transferencia', user.nombre]);
  });
  test('Excel de revisión: se descarga un .xlsx', async () => {
    const c = await import('../../src/controllers/cobros.controllers.js');
    const r = await llamar(c.descargarRevisionExcel, { user, query: {} });
    assert.equal(r.estado, 200);
    assert.match(r.headers['Content-Type'], /spreadsheetml/);
    assert.equal(String(Buffer.from(r.cuerpo).slice(0, 2)), 'PK');
  });
  test('registro de envíos de facturas trae medio, plan y responsable', async () => {
    const d = await import('../../src/controllers/dte.controllers.js');
    const r = await llamar(d.getCorreosLogController, { user, query: {} });
    assert.equal(r.estado, 200);
    assert.equal(r.cuerpo.error, undefined, r.cuerpo.error);
  });
  test('detalle de un folio responde (planes y cómo se pagó)', async () => {
    const d = await import('../../src/controllers/dteConsulta.controllers.js');
    const { rows: [doc] } = await t.q(`SELECT id FROM documentos_emitidos ORDER BY fecha_emision DESC LIMIT 1`);
    if (!doc) return;
    const r = await llamar(d.detalleDocumentoController, { user, params: { id: doc.id }, query: { libro: 'VENTAS' } });
    assert.ok([200, 404].includes(r.estado), JSON.stringify(r.cuerpo));
  });
  test('WhatsApp: «por confirmar» y revisar existentes responden', async () => {
    const w = await import('../../src/controllers/whatsapp.controllers.js');
    const r = await llamar(w.prospectosPorConfirmar, { user });
    assert.equal(r.estado, 200, JSON.stringify(r.cuerpo));
    const repo = await import('../../src/services/whatsapp/whatsappRepo.js');
    await repo.prospectosWhatsappSinGestion(org);
  });
  test('modo prueba: estado y conteo de datos de prueba', async () => {
    const o = await import('../../src/controllers/ov.controllers.js');
    const r = await llamar(o.prueba, { user });
    assert.equal(r.estado, 200, JSON.stringify(r.cuerpo));
    assert.ok('solicitudes' in r.cuerpo.datos);
  });
});
