// ============================================================================
// EXCEL DE REVISIÓN ANTES DE FACTURAR · 23-10-2026
// ----------------------------------------------------------------------------
// Descargar → editar → subir → ver antes/después → aplicar. Nunca emite.
// Parte 1 · la regla pura (src/lib/revisionExcel.js).
// Parte 2 · ida y vuelta con un .xlsx real contra la base, en una transacción
//           que se deshace (necesita la migración 2026-10-23 o QA_MIGRAR=1).
// P = caso a favor · C = caso en contra
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import 'dotenv/config';
import * as XLSXmod from 'xlsx';
import { compararRevision, leerAccion, leerMonto, alertasDe } from '../../src/lib/revisionExcel.js';

const XLSX = XLSXmod.utils ? XLSXmod : XLSXmod.default;
const ID1 = '11111111-1111-1111-1111-111111111111';
const ID2 = '22222222-2222-2222-2222-222222222222';
const actuales = () => new Map([
  [ID1, { id: ID1, empresa: 'A SPA', estado: 'POR_EMITIR', montoEsperado: 30000, correo: 'a@a.cl', observacion: '' }],
  [ID2, { id: ID2, empresa: 'B SPA', estado: 'PENDIENTE_PAGO', montoEsperado: 50000, correo: 'b@b.cl', observacion: '' }],
]);
const fila = (x) => ({ accion: 'facturar', netoNuevo: '', correo: 'a@a.cl', observacion: '', ...x });

describe('La regla', () => {
  test('P01 · el mismo Excel sin tocar → 0 cambios', () => {
    const r = compararRevision([fila({ id: ID1 })], actuales());
    assert.deepEqual([r.cambios.length, r.rechazos.length, r.sinCambios], [0, 0, 1]);
  });
  test('P02 · cambiar el monto se ve como antes → después', () => {
    const r = compararRevision([fila({ id: ID1, netoNuevo: '35.000' })], actuales());
    assert.deepEqual(r.cambios.map((c) => [c.campo, c.antes, c.despues]), [['monto', 30000, 35000]]);
  });
  test('P03 · «no facturar este mes» deja el cobro en $0', () => {
    const r = compararRevision([fila({ id: ID1, accion: 'No facturar' })], actuales());
    assert.deepEqual(r.cambios.map((c) => [c.campo, c.despues]), [['monto', 0]]);
  });
  test('P04 · correo y observación también se cambian', () => {
    const r = compararRevision([fila({ id: ID1, correo: 'nuevo@a.cl, otro@a.cl', observacion: 'pidió factura aparte' })], actuales());
    assert.deepEqual(r.cambios.map((c) => c.campo).sort(), ['correo', 'observacion']);
  });
  test('C05 · un ID que no es de la organización (o inventado) se rechaza', () => {
    const r = compararRevision([fila({ id: '33333333-3333-3333-3333-333333333333', empresa: 'X' })], actuales());
    assert.match(r.rechazos[0].motivo, /no corresponde a un cobro de tu organización/);
  });
  test('C06 · monto negativo o texto se rechaza', () => {
    assert.match(compararRevision([fila({ id: ID1, netoNuevo: '-5000' })], actuales()).rechazos[0].motivo, /negativo/);
    assert.match(compararRevision([fila({ id: ID1, netoNuevo: 'mucho' })], actuales()).rechazos[0].motivo, /no es un monto/);
  });
  test('C07 · un cobro ya emitido no se toca', () => {
    const r = compararRevision([fila({ id: ID2, netoNuevo: '60000', correo: 'b@b.cl' })], actuales());
    assert.equal(r.cambios.length, 0); assert.match(r.rechazos[0].motivo, /Ya no está por emitir/);
  });
  test('C08 · correo inválido, acción inventada y fila repetida se rechazan', () => {
    assert.match(compararRevision([fila({ id: ID1, correo: 'sin-arroba' })], actuales()).rechazos[0].motivo, /Correo no válido/);
    assert.match(compararRevision([fila({ id: ID1, accion: 'borrar' })], actuales()).rechazos[0].motivo, /no reconocida/);
    assert.match(compararRevision([fila({ id: ID1 }), fila({ id: ID1 })], actuales()).rechazos[0].motivo, /repetida/);
  });
  test('C09 · «cambiar monto» a $0 obliga a usar «no facturar»', () => {
    assert.match(compararRevision([fila({ id: ID1, netoNuevo: '0' })], actuales()).rechazos[0].motivo, /no facturar este mes/);
  });
  test('P10 · lectores tolerantes y alertas en palabras', () => {
    assert.equal(leerAccion('NO FACTURAR ESTE MES'), 'no facturar este mes');
    assert.equal(leerMonto('$ 45.000'), 45000);
    assert.equal(leerMonto(45000), 45000);
    const a = alertasDe({ montoEsperado: 10000, correo: '', plan: 'FREE', rut: '', moraMonto: 11900, precioPlan: 30000 });
    assert.match(a.join(' | '), /debe \$11\.900.*sin correo.*sin plan.*sin RUT.*distinto al precio del plan/);
  });
});

// ---------------------------------------------------------------------------
const { pool } = await import('../../src/database/db.js');
const { rows: [mig] } = await pool.query(
  `SELECT 1 FROM information_schema.columns WHERE table_name = 'empresa' AND column_name = 'es_prueba'`).catch(() => ({ rows: [] }));
const correr = !!mig || process.env.QA_MIGRAR === '1';
if (!correr) await pool.end().catch(() => {});

describe('Ida y vuelta con un .xlsx real (transacción que se deshace)', { skip: correr ? false : 'falta aplicar la migración 2026-10-23 (o QA_MIGRAR=1)' }, () => {
  let t; let svc; let org; let cobro; let emp;
  before(async () => {
    const { abrirTransaccion, orgVyO } = await import('../ovArnes.mjs');
    t = await abrirTransaccion();
    svc = await import('../../src/services/revisionCobros.js');
    org = await orgVyO(t.q);
    ({ rows: [{ id: emp }] } = await t.q(
      `INSERT INTO empresa (razon_social, organizacion_id, activo, en_cartera, email_corporativo) VALUES ('AAA QA REVISION SPA', $1, true, true, 'qa@rev.cl') RETURNING id`, [org]));
    ({ rows: [{ id: cobro }] } = await t.q(
      `INSERT INTO cobro_mensual (organizacion_id, empresa_id, periodo, monto_esperado, estado) VALUES ($1, $2, '2031-01-01', 30000, 'POR_EMITIR') RETURNING id`, [org, emp]));
  });
  after(async () => { await t?.cerrar(); });

  const bajarYEditar = async (cambio) => {
    const filas = await svc.cobrosParaRevision(org, { periodo: '2031-01' });
    assert.ok(filas.some((f) => f.id === cobro), 'el cobro de prueba sale en el Excel');
    const libro = XLSX.read(svc.armarExcel(filas, { periodo: '2031-01' }), { type: 'buffer' });
    assert.deepEqual(libro.SheetNames, ['Revisión', 'Alertas', 'Instrucciones']);
    const hoja = libro.Sheets['Revisión'];
    const m = XLSX.utils.sheet_to_json(hoja, { header: 1, defval: '' });
    const col = (t) => m[0].indexOf(t);
    const i = m.findIndex((r) => r[0] === cobro);
    cambio(m[i], col);
    libro.Sheets['Revisión'] = XLSX.utils.aoa_to_sheet(m);
    return XLSX.write(libro, { type: 'buffer', bookType: 'xlsx' });
  };

  test('B01 P · sin tocar nada → 0 cambios', async () => {
    const r = await svc.previsualizar(org, await bajarYEditar(() => {}));
    assert.equal(r.cambios.length, 0); assert.equal(r.rechazos.length, 0);
  });
  test('B02 P · cambio el neto en el Excel → vista previa → aplicado', async () => {
    const buf = await bajarYEditar((f, col) => { f[col('Neto nuevo')] = 35000; f[col('Observación')] = 'subió de tramo'; });
    const v = await svc.previsualizar(org, buf);
    assert.deepEqual(v.cambios.map((c) => [c.campo, c.despues]).sort(), [['monto', 35000], ['observacion', 'subió de tramo']]);
    const { rows: [antes] } = await t.q(`SELECT monto_esperado::int AS m FROM cobro_mensual WHERE id = $1`, [cobro]);
    assert.equal(antes.m, 30000, 'la vista previa no cambia nada');
    await svc.aplicarRevision(org, buf);
    const { rows: [d] } = await t.q(`SELECT monto_esperado::int AS m, nota_precio, estado FROM cobro_mensual WHERE id = $1`, [cobro]);
    assert.deepEqual([d.m, d.nota_precio, d.estado], [35000, 'subió de tramo', 'POR_EMITIR']);
  });
  test('C03 · si el cobro se emitió entre la descarga y la subida, no se toca', async () => {
    const buf = await bajarYEditar((f, col) => { f[col('Neto nuevo')] = 40000; });
    await t.q(`UPDATE cobro_mensual SET estado = 'PENDIENTE_PAGO', folio = '999777' WHERE id = $1`, [cobro]);
    const v = await svc.previsualizar(org, buf);
    assert.equal(v.cambios.length, 0); assert.match(v.rechazos[0].motivo, /Ya no está por emitir/);
  });
  test('C04 · un Excel sin la columna ID se rechaza con un mensaje claro', async () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Empresa', 'Neto'], ['X', 1]]), 'Hoja1');
    await assert.rejects(svc.previsualizar(org, XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' })), /ID \(no tocar\)/);
  });
});
