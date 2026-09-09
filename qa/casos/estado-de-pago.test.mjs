// ============================================================================
// ESTADO DE PAGO · la regla de suspensión y sus dos excepciones
// ----------------------------------------------------------------------------
// El 07-09-2026 Matías reportó: "se modificó el plan pero sigue saliendo como
// servicio suspendido" y "no se le puede cambiar el estado de pago". Las dos
// cosas eran ciertas y ninguna era un bug del plan:
//
//   · el estado NO es editable a propósito — se deduce del ciclo de cobro;
//   · la regla "sin factura el mes pasado = suspendido" marcaba en rojo a
//     empresas creadas ESTE mes, que nunca pudieron tener factura el mes
//     pasado. Nacían suspendidas y no había forma de sacarlas de ahí.
//
// Ese día las 6 empresas suspendidas del CRM eran 6 falsos positivos y cero
// suspensiones reales. Estas pruebas fijan las dos excepciones y —más
// importante— que la regla original siga viva para el caso que sí importa:
// el cliente que de verdad dejó de facturarse.
// ============================================================================
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { pedir, pool, cerrar } from '../arnes.mjs';
import { estadoDePago, esClienteNuevo, facturaEmitida } from '../../src/controllers/clientes.controllers.js';

after(cerrar);

const hoy = new Date();
const dia = (y, m, d) => new Date(y, m, d).toISOString();
const ESTE_MES   = dia(hoy.getFullYear(), hoy.getMonth(), 3);
const MES_PASADO = dia(hoy.getFullYear(), hoy.getMonth() - 1, 15);
const HACE_MESES = dia(hoy.getFullYear(), hoy.getMonth() - 8, 10);

// Un cliente base sano: se le facturó el mes pasado y no debe nada.
const base = { activo: true, created_at: HACE_MESES, cobro_mes_pasado: 'PAGADA',
               cobro_actual: 'POR_EMITIR', deuda_vencida: 0, tiene_cobro_vencido: false };

describe('facturaEmitida · qué cuenta como factura de verdad', () => {
  test('POR_EMITIR no cuenta: se genera solo, para todos los facturables', () => {
    assert.equal(facturaEmitida('POR_EMITIR'), false);
  });
  test('ANULADA no cuenta: se dio de baja con nota de crédito', () => {
    assert.equal(facturaEmitida('ANULADA'), false);
  });
  test('sin cobro no cuenta', () => {
    assert.equal(facturaEmitida(null), false);
    assert.equal(facturaEmitida(undefined), false);
  });
  for (const estado of ['PENDIENTE_PAGO', 'PAGADA', 'PENDIENTE_RECIBO']) {
    test(`${estado} sí cuenta`, () => assert.equal(facturaEmitida(estado), true));
  }
});

describe('esClienteNuevo · llegó demasiado tarde para tener factura el mes pasado', () => {
  test('alta este mes → nuevo', () => assert.equal(esClienteNuevo({ created_at: ESTE_MES }), true));
  test('alta el mes pasado → nuevo (su primer mes completo es este)', () =>
    assert.equal(esClienteNuevo({ created_at: MES_PASADO }), true));
  test('alta hace 8 meses → no es nuevo', () => assert.equal(esClienteNuevo({ created_at: HACE_MESES }), false));
  test('sin fecha de alta no revienta ni miente', () => {
    assert.equal(esClienteNuevo({}), false);
    assert.equal(esClienteNuevo({ created_at: null }), false);
    assert.equal(esClienteNuevo({ created_at: 'no es una fecha' }), false);
    assert.equal(esClienteNuevo(null), false);
  });
});

describe('estadoDePago · la regla de suspensión', () => {
  test('dado de baja manda por sobre todo lo demás', () => {
    assert.equal(estadoDePago({ ...base, activo: false, deuda_vencida: 999999 }), 'DE BAJA');
  });

  // --- el caso que la regla sí debe seguir cazando ---
  test('cliente viejo, sin factura el mes pasado y sin factura este mes → SUSPENDIDO', () => {
    assert.equal(estadoDePago({ ...base, cobro_mes_pasado: null, cobro_actual: 'POR_EMITIR' }),
      'SERVICIO SUSPENDIDO');
  });
  test('sin cobro de ningún tipo → SUSPENDIDO', () => {
    assert.equal(estadoDePago({ ...base, cobro_mes_pasado: null, cobro_actual: null }),
      'SERVICIO SUSPENDIDO');
  });
  test('un cobro ANULADO este mes no lo salva: esa factura se dio de baja', () => {
    assert.equal(estadoDePago({ ...base, cobro_mes_pasado: null, cobro_actual: 'ANULADA' }),
      'SERVICIO SUSPENDIDO');
  });

  // --- excepción 1: el cliente nuevo ---
  test('empresa creada este mes NO nace suspendida (el caso de Matías)', () => {
    assert.equal(estadoDePago({ ...base, created_at: ESTE_MES, cobro_mes_pasado: null,
                                cobro_actual: 'POR_EMITIR' }), 'AL DIA');
  });
  test('empresa creada el mes pasado tampoco', () => {
    assert.equal(estadoDePago({ ...base, created_at: MES_PASADO, cobro_mes_pasado: null,
                                cobro_actual: null }), 'AL DIA');
  });

  // --- excepción 2: ya se le está facturando ahora ---
  test('cliente viejo sin factura el mes pasado, pero YA facturado este mes → no está suspendido', () => {
    assert.equal(estadoDePago({ ...base, cobro_mes_pasado: null, cobro_actual: 'PENDIENTE_PAGO' }),
      'AL DIA');
  });
  test('lo mismo si la del mes ya está pagada', () => {
    assert.equal(estadoDePago({ ...base, cobro_mes_pasado: null, cobro_actual: 'PAGADA' }), 'AL DIA');
  });

  // --- las excepciones no pueden tapar la mora ---
  test('un cliente nuevo CON deuda vencida sale NO PAGADO, no AL DIA', () => {
    assert.equal(estadoDePago({ ...base, created_at: ESTE_MES, cobro_mes_pasado: null,
                                cobro_actual: 'PENDIENTE_PAGO', deuda_vencida: 50000 }), 'NO PAGADO');
  });
  test('la mora se detecta también por la bandera de cobro vencido', () => {
    assert.equal(estadoDePago({ ...base, tiene_cobro_vencido: true }), 'NO PAGADO');
  });
  test('cliente normal al día', () => assert.equal(estadoDePago(base), 'AL DIA'));
});

// ============================================================================
// Contra la base real: que en producción no queden falsos suspendidos.
// ============================================================================
const PAS = `date_trunc('month', CURRENT_DATE - INTERVAL '1 month')::date`;
const ACT = `date_trunc('month', CURRENT_DATE)::date`;
const cobroDe = (per) => `(SELECT cm.estado FROM cobro_mensual cm
                            WHERE cm.empresa_id = e.id AND cm.periodo = ${per} LIMIT 1)`;

describe('En la base de verdad', () => {
  test('ninguna empresa con factura emitida este mes queda como suspendida', async () => {
    const { rows } = await pool.query(
      `SELECT e.razon_social, e.created_at, ${cobroDe(PAS)} AS cobro_mes_pasado,
              ${cobroDe(ACT)} AS cobro_actual
         FROM empresa e
        WHERE e.activo IS NOT FALSE AND e.en_cartera IS NOT FALSE
          AND ${cobroDe(PAS)} IS NULL
          AND ${cobroDe(ACT)} IN ('PENDIENTE_PAGO','PAGADA','PENDIENTE_RECIBO')`);
    for (const r of rows) {
      assert.notEqual(estadoDePago({ ...r, activo: true, deuda_vencida: 0 }), 'SERVICIO SUSPENDIDO',
        `${r.razon_social} tiene factura de este mes y aun así saldría suspendida`);
    }
  });

  test('ninguna empresa nacida en este ciclo queda como suspendida', async () => {
    const { rows } = await pool.query(
      `SELECT e.razon_social, e.created_at, ${cobroDe(PAS)} AS cobro_mes_pasado,
              ${cobroDe(ACT)} AS cobro_actual
         FROM empresa e
        WHERE e.activo IS NOT FALSE AND e.en_cartera IS NOT FALSE
          AND e.created_at >= ${PAS}`);
    for (const r of rows) {
      assert.notEqual(estadoDePago({ ...r, activo: true, deuda_vencida: 0 }), 'SERVICIO SUSPENDIDO',
        `${r.razon_social} se creó el ${new Date(r.created_at).toLocaleDateString('es-CL')} y saldría suspendida`);
    }
  });
});

// ============================================================================
// Contra la API: lo que de verdad ve el CRM en pantalla.
// ============================================================================
describe('Lo que devuelve /clientes/crm', () => {
  test('nadie sale suspendido teniendo factura emitida este mes o siendo nuevo', async () => {
    const r = await pedir('/clientes/crm');
    if (r.estado === 401) return;                       // sin sesión viva: no es fallo del código
    assert.equal(r.ok, true, `la lista respondió ${r.estado}`);
    const clientes = r.datos?.clients || [];
    assert.ok(clientes.length > 0, 'la lista vino vacía: la prueba no probaría nada');

    const malos = clientes.filter(c =>
      c.pagoServicio === 'SERVICIO SUSPENDIDO' &&
      (facturaEmitida(c.cobroActual) || c.facturadoMesPasado));
    assert.deepEqual(malos.map(c => c.razonSocial || c.razon_social), [],
      'hay clientes marcados suspendidos a los que sí se les facturó');
  });

  test('la ficha y la lista no se contradicen sobre el mes pasado', async () => {
    const r = await pedir('/clientes/crm');
    if (r.estado === 401) return;
    for (const c of (r.datos?.clients || [])) {
      assert.equal(c.facturadoMesPasado, facturaEmitida(c.cobroMesPasado),
        `${c.razonSocial || c.razon_social}: facturadoMesPasado no cuadra con cobroMesPasado=${c.cobroMesPasado}`);
    }
  });
});
