// ============================================================================
// CAMBIO DE PLAN · que el cobro del mes se mueva con él
// ----------------------------------------------------------------------------
// Matías, 07-09-2026: "METALURGICA CASTINOX SPA se modificó el plan pero lo
// mismo que los anteriores". Le había asignado plan GO ($30.000) y el cobro de
// septiembre seguía en $0.
//
// La causa: `generarCobros` inserta el cobro del mes con ON CONFLICT DO NOTHING
// y `cambiarPlan` solo tocaba `empresa.plan_id`. Nadie volvía a mirar el cobro
// ya creado, así que cambiar el plan no cambiaba un peso de lo que se iba a
// facturar — y eso es plata que se deja de cobrar en silencio.
//
// Estas pruebas fijan las TRES condiciones del recálculo, que son lo delicado:
// se corrige el cobro pendiente, no se toca una factura ya emitida, y no se
// pisa un monto que alguien escribió a mano.
// ============================================================================
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { pedir, pool, cerrar, alTerminar, sesionDe } from '../arnes.mjs';

after(cerrar);

const MARCA = `QA-plan-${Date.now().toString(36)}`;
const PERIODO = `date_trunc('month', CURRENT_DATE)::date`;

// Dos planes con precios distintos de la organización de la sesión. Sin ellos
// no hay nada que probar: la prueba se salta en vez de fallar por datos.
const planes = async (orgId) => {
  const { rows } = await pool.query(
    `SELECT id, nombre, precio_base FROM plan
      WHERE organizacion_id = $1 AND precio_base IS NOT NULL
      ORDER BY precio_base ASC`, [orgId]);
  const barato = rows[0];
  const caro = rows.find(p => Number(p.precio_base) > Number(barato?.precio_base || 0));
  return (barato && caro) ? { barato, caro } : null;
};

// Empresa de prueba: fuera de cartera a propósito, para que la generación
// mensual de cobros no la tome y no ensucie el "Cobro del Mes" real.
const crearEmpresa = async (orgId, planId) => {
  const { rows } = await pool.query(
    `INSERT INTO empresa (razon_social, plan_id, organizacion_id, activo, en_cartera, precio_mensual)
     VALUES ($1, $2, $3, true, false, NULL) RETURNING id`,
    [`${MARCA} SPA`, planId, orgId]);
  return rows[0].id;
};

const crearCobro = async (orgId, empresaId, monto, estado) => {
  await pool.query(
    `INSERT INTO cobro_mensual (organizacion_id, empresa_id, periodo, monto_esperado, estado, fecha_vencimiento)
     VALUES ($1, $2, ${PERIODO}, $3, $4, (${PERIODO} + INTERVAL '1 month' + INTERVAL '4 days')::date)`,
    [orgId, empresaId, monto, estado]);
};

const montoDelMes = async (empresaId) => {
  const { rows } = await pool.query(
    `SELECT monto_esperado, estado FROM cobro_mensual
      WHERE empresa_id = $1 AND periodo = ${PERIODO}`, [empresaId]);
  return rows[0] || null;
};

const limpiar = (empresaId) => alTerminar(async () => {
  await pool.query('DELETE FROM cobro_mensual WHERE empresa_id = $1', [empresaId]);
  await pool.query('DELETE FROM bitacora_gestion WHERE empresa_id = $1', [empresaId]);
  await pool.query('DELETE FROM empresa_plan_historial WHERE empresa_id = $1', [empresaId]);
  await pool.query('DELETE FROM empresa WHERE id = $1', [empresaId]);
});

describe('Al cambiar el plan, el cobro del mes se recalcula', () => {
  test('un cobro POR_EMITIR en $0 toma el precio del plan nuevo (el caso CASTINOX)', async () => {
    const sesion = await sesionDe('Administrador');
    if (!sesion) return;
    const p = await planes(sesion.organizacion_id);
    if (!p) return;

    const empresaId = await crearEmpresa(sesion.organizacion_id, p.barato.id);
    limpiar(empresaId);
    await crearCobro(sesion.organizacion_id, empresaId, 0, 'POR_EMITIR');

    const r = await pedir(`/clientes/crm/${empresaId}/plan`, {
      metodo: 'PUT', cuerpo: { planId: p.caro.id, motivo: MARCA }, sesion });
    assert.equal(r.ok, true, `el cambio de plan respondió ${r.estado}`);

    const cobro = await montoDelMes(empresaId);
    assert.equal(Number(cobro.monto_esperado), Number(p.caro.precio_base),
      `el cobro quedó en $${cobro.monto_esperado} y el plan ${p.caro.nombre} vale $${p.caro.precio_base}`);
  });

  test('un cobro que valía el precio del plan viejo se actualiza al nuevo', async () => {
    const sesion = await sesionDe('Administrador');
    if (!sesion) return;
    const p = await planes(sesion.organizacion_id);
    if (!p) return;

    const empresaId = await crearEmpresa(sesion.organizacion_id, p.barato.id);
    limpiar(empresaId);
    await crearCobro(sesion.organizacion_id, empresaId, p.barato.precio_base, 'POR_EMITIR');

    const r = await pedir(`/clientes/crm/${empresaId}/plan`, {
      metodo: 'PUT', cuerpo: { planId: p.caro.id }, sesion });
    assert.equal(r.ok, true);

    const cobro = await montoDelMes(empresaId);
    assert.equal(Number(cobro.monto_esperado), Number(p.caro.precio_base));
  });

  test('una factura YA EMITIDA no se reescribe: es un documento real', async () => {
    const sesion = await sesionDe('Administrador');
    if (!sesion) return;
    const p = await planes(sesion.organizacion_id);
    if (!p) return;

    const empresaId = await crearEmpresa(sesion.organizacion_id, p.barato.id);
    limpiar(empresaId);
    await crearCobro(sesion.organizacion_id, empresaId, p.barato.precio_base, 'PENDIENTE_PAGO');

    const r = await pedir(`/clientes/crm/${empresaId}/plan`, {
      metodo: 'PUT', cuerpo: { planId: p.caro.id }, sesion });
    assert.equal(r.ok, true);

    const cobro = await montoDelMes(empresaId);
    assert.equal(Number(cobro.monto_esperado), Number(p.barato.precio_base),
      'se reescribió el monto de una factura ya emitida');
  });

  test('un monto editado a mano se respeta', async () => {
    const sesion = await sesionDe('Administrador');
    if (!sesion) return;
    const p = await planes(sesion.organizacion_id);
    if (!p) return;

    const A_MANO = 777777;   // no es 0 ni el precio de ningún plan
    const empresaId = await crearEmpresa(sesion.organizacion_id, p.barato.id);
    limpiar(empresaId);
    await crearCobro(sesion.organizacion_id, empresaId, A_MANO, 'POR_EMITIR');

    const r = await pedir(`/clientes/crm/${empresaId}/plan`, {
      metodo: 'PUT', cuerpo: { planId: p.caro.id }, sesion });
    assert.equal(r.ok, true);

    const cobro = await montoDelMes(empresaId);
    assert.equal(Number(cobro.monto_esperado), A_MANO,
      'se pisó un monto que alguien había escrito a mano');
  });

  test('el cambio queda en la bitácora del cliente, con el monto nuevo', async () => {
    const sesion = await sesionDe('Administrador');
    if (!sesion) return;
    const p = await planes(sesion.organizacion_id);
    if (!p) return;

    const empresaId = await crearEmpresa(sesion.organizacion_id, p.barato.id);
    limpiar(empresaId);
    await crearCobro(sesion.organizacion_id, empresaId, 0, 'POR_EMITIR');

    await pedir(`/clientes/crm/${empresaId}/plan`, {
      metodo: 'PUT', cuerpo: { planId: p.caro.id }, sesion });

    const { rows } = await pool.query(
      `SELECT texto FROM bitacora_gestion WHERE empresa_id = $1 AND tipo_mensaje = 'cambio_plan'`,
      [empresaId]);
    assert.equal(rows.length, 1, 'el cambio de plan no dejó rastro en la bitácora');
    assert.match(rows[0].texto, /cobro de este mes queda en/,
      `la bitácora no dice el monto nuevo: "${rows[0].texto}"`);
  });
});

// ============================================================================
// AISLAMIENTO · el plan de otro dueño no puede entrar acá.
// ----------------------------------------------------------------------------
// `cambiarPlan` validaba que el plan existiera, pero no de quién era. Mientras
// solo escribía un nombre en la ficha era feo; desde que recalcula el cobro
// pasó a ser el PRECIO de otra organización entrando a una factura nuestra.
// ============================================================================
describe('Aislamiento entre organizaciones', () => {
  test('no se puede asignar un plan de otra organización, y el cobro no se mueve', async () => {
    const sesion = await sesionDe('Administrador');
    if (!sesion) return;
    const p = await planes(sesion.organizacion_id);
    if (!p) return;

    // Otra organización cualquiera, distinta de la de la sesión.
    const { rows: otras } = await pool.query(
      `SELECT id FROM organizacion WHERE id IS DISTINCT FROM $1::uuid LIMIT 1`,
      [sesion.organizacion_id]);
    if (!otras.length) return;                 // un solo tenant: nada que probar

    const { rows: ajeno } = await pool.query(
      `INSERT INTO plan (nombre, precio_base, organizacion_id)
       VALUES ($1, 999999, $2) RETURNING id`, [`${MARCA}-AJENO`, otras[0].id]);
    alTerminar(async () => { await pool.query('DELETE FROM plan WHERE id = $1', [ajeno[0].id]); });

    const empresaId = await crearEmpresa(sesion.organizacion_id, p.barato.id);
    limpiar(empresaId);
    await crearCobro(sesion.organizacion_id, empresaId, 0, 'POR_EMITIR');

    const r = await pedir(`/clientes/crm/${empresaId}/plan`, {
      metodo: 'PUT', cuerpo: { planId: ajeno[0].id }, sesion });
    assert.equal(r.ok, false, 'aceptó un plan de otra organización');
    assert.equal(r.estado, 404, `respondió ${r.estado}; se espera 404 para no delatar que ese plan existe`);

    const cobro = await montoDelMes(empresaId);
    assert.equal(Number(cobro.monto_esperado), 0,
      'el precio de otra organización se metió en el cobro');

    const { rows: emp } = await pool.query('SELECT plan_id FROM empresa WHERE id = $1', [empresaId]);
    assert.equal(emp[0].plan_id, p.barato.id, 'el plan de la empresa quedó cambiado igual');
  });
});

describe('En producción no quedan cobros del mes en $0', () => {
  test('ninguna empresa facturable tiene el cobro del mes en cero', async () => {
    const { rows } = await pool.query(
      `SELECT e.razon_social, cm.monto_esperado, p.nombre AS plan, p.precio_base
         FROM cobro_mensual cm
         JOIN empresa e ON e.id = cm.empresa_id
         LEFT JOIN plan p ON p.id = e.plan_id
        WHERE cm.periodo = ${PERIODO}
          AND cm.estado = 'POR_EMITIR'
          AND cm.monto_esperado = 0
          AND e.activo IS NOT FALSE AND e.en_cartera IS NOT FALSE
          AND COALESCE(e.precio_mensual, p.precio_base, 0) > 0`);
    assert.deepEqual(rows.map(r => `${r.razon_social} (plan ${r.plan} = $${r.precio_base})`), [],
      'hay cobros del mes en $0 cuyo plan sí tiene precio: no se van a facturar');
  });
});
