// ============================================================================
// CAMBIAR EL PLAN CONSERVANDO EL TRAMO · 28-09-2026
// ----------------------------------------------------------------------------
// El precio de cada plan depende del tramo de facturación del cliente (lámina
// «Valores Contabilidad» = tabla plan_precio_tramo). Al cambiar de plan desde
// el Cobro del Mes, el cliente se queda en su tramo: GO $40.000 (tramo 2) pasa
// a EXECUTIVE $70.000 (tramo 2), no a $50.000.
// ============================================================================
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { pool, cerrar } from '../arnes.mjs';
import { precioPorTramo } from '../../src/controllers/cobros.controllers.js';

after(cerrar);

const GO   = [30000, 40000, 50000, 70000, 70000].map((precio, i) => ({ orden: i + 1, precio }));
const EXEC = [50000, 70000, 100000, 200000, 350000].map((precio, i) => ({ orden: i + 1, precio }));
const FULL = [60500, 85000, 120000, 240000, 350000].map((precio, i) => ({ orden: i + 1, precio }));

describe('precioPorTramo', () => {
  test('GO $40.000 → EXECUTIVE queda en el tramo 2: $70.000', () => {
    assert.deepEqual(precioPorTramo({ tramosViejo: GO, tramosNuevo: EXEC, montoActual: 40000 }),
      { precio: 70000, tramo: 2, inferido: true });
  });
  test('EXECUTIVE $100.000 → FULL EMPRENDEDOR tramo 3: $120.000', () => {
    assert.deepEqual(precioPorTramo({ tramosViejo: EXEC, tramosNuevo: FULL, montoActual: 100000 }),
      { precio: 120000, tramo: 3, inferido: true });
  });
  test('GO $70.000 es ambiguo (tramo 4 o 5): toma el primero que calza, el 4', () => {
    assert.equal(precioPorTramo({ tramosViejo: GO, tramosNuevo: EXEC, montoActual: 70000 }).tramo, 4);
  });
  test('un precio negociado que no calza cae al tramo 1 y lo AVISA', () => {
    assert.deepEqual(precioPorTramo({ tramosViejo: GO, tramosNuevo: EXEC, montoActual: 25210 }),
      { precio: 50000, tramo: 1, inferido: false });
  });
  test('un plan sin tramos (EMPRENDEDOR, OFICINA VIRTUAL) usa su precio base', () => {
    assert.deepEqual(precioPorTramo({ tramosViejo: GO, tramosNuevo: [], montoActual: 30000, precioBaseNuevo: 10000 }),
      { precio: 10000, tramo: null, inferido: false });
  });
});

describe('La tabla de la base es la de la lámina', () => {
  test('GO, EXECUTIVE y FULL EMPRENDEDOR tienen los precios de «Valores Contabilidad»', async () => {
    const { rows } = await pool.query(
      `SELECT p.nombre, array_agg(t.precio_neto::int ORDER BY t.tramo_orden) AS precios
         FROM plan_precio_tramo t JOIN plan p ON p.id = t.plan_id
        WHERE t.activo AND p.nombre IN ('GO', 'EXECUTIVE', 'FULL EMPRENDEDOR')
        GROUP BY p.nombre`);
    const por = Object.fromEntries(rows.map(r => [r.nombre, r.precios]));
    assert.deepEqual(por.GO, GO.map(t => t.precio));
    assert.deepEqual(por.EXECUTIVE, EXEC.map(t => t.precio));
    assert.deepEqual(por['FULL EMPRENDEDOR'], FULL.map(t => t.precio));
  });
  test('existe el historial donde queda cada cambio de plan', async () => {
    const { rows } = await pool.query(`SELECT to_regclass('public.empresa_plan_historial') AS t`);
    assert.ok(rows[0].t, 'falta la tabla empresa_plan_historial');
  });
});
