// ============================================================================
// COBRO AUTOMÁTICO AL EMITIR
// ----------------------------------------------------------------------------
// Esta función se va a conectar a los cuatro caminos que emiten facturas al
// SII. Un fallo acá crea cobros duplicados —se le cobra dos veces al cliente—
// o pisa el cobro del plan mensual.
//
// Se prueba contra la base REAL, dentro de transacciones que se revierten: así
// se ejerce la restricción de verdad sin dejar nada escrito.
// ============================================================================
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { pool, cerrar } from '../arnes.mjs';
import { asegurarCobroDeFactura } from '../../src/utils/cobroDeFactura.js';

after(cerrar);

// Cada caso corre en su propia transacción y se revierte. Sin esto la suite
// dejaría cobros de prueba en producción.
async function enTransaccion(fn) {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    return await fn(c);
  } finally {
    await c.query('ROLLBACK');
    c.release();
  }
}

async function unaEmpresa(c) {
  const { rows } = await c.query(
    `SELECT id, organizacion_id FROM empresa WHERE activo AND es_principal = false LIMIT 1`);
  return rows[0];
}

const folioNuevo = () => String(900000 + Math.floor(Math.random() * 99999));

describe('Caso normal', () => {
  test('crea el cobro de una factura sin cobro previo', async () => {
    await enTransaccion(async (c) => {
      const e = await unaEmpresa(c);
      const folio = folioNuevo();
      const r = await asegurarCobroDeFactura(c, {
        empresaId: e.id, folio, montoTotal: 47600, tipoDte: 33,
        fechaEmision: '2026-09-15', organizacionId: e.organizacion_id,
      });
      assert.equal(r.creado, true, `no se creó: ${r.motivo}`);

      const { rows } = await c.query(
        'SELECT estado, monto_esperado, fecha_vencimiento FROM cobro_mensual WHERE id = $1',
        [r.cobroId]);
      assert.equal(rows[0].estado, 'PENDIENTE_PAGO', 'no nació como pendiente de pago');
      assert.equal(Number(rows[0].monto_esperado), 47600);
      // Vence el 5 del mes siguiente, igual que el ciclo mensual.
      assert.equal(rows[0].fecha_vencimiento.toISOString().slice(0, 10), '2026-10-05');
    });
  });

  test('el cobro creado aparece como deuda pendiente', async () => {
    await enTransaccion(async (c) => {
      const e = await unaEmpresa(c);
      const folio = folioNuevo();
      await asegurarCobroDeFactura(c, {
        empresaId: e.id, folio, montoTotal: 59500,
        fechaEmision: '2026-09-10', organizacionId: e.organizacion_id,
      });
      const { rows } = await c.query(
        `SELECT COUNT(*)::int AS n FROM cobro_mensual
          WHERE TRIM(folio) = $1 AND estado = 'PENDIENTE_PAGO'`, [folio]);
      assert.equal(rows[0].n, 1, 'la factura no quedó como deuda perseguible');
    });
  });
});

describe('Idempotencia · los procesos masivos reintentan', () => {
  test('llamarla dos veces con el mismo folio no duplica', async () => {
    await enTransaccion(async (c) => {
      const e = await unaEmpresa(c);
      const folio = folioNuevo();
      const datos = { empresaId: e.id, folio, montoTotal: 35700,
                      fechaEmision: '2026-09-20', organizacionId: e.organizacion_id };

      const primera = await asegurarCobroDeFactura(c, datos);
      const segunda = await asegurarCobroDeFactura(c, datos);

      assert.equal(primera.creado, true);
      assert.equal(segunda.creado, false, 'creó un segundo cobro para el mismo folio');

      const { rows } = await c.query(
        'SELECT COUNT(*)::int AS n FROM cobro_mensual WHERE TRIM(folio) = $1', [folio]);
      assert.equal(rows[0].n, 1, `quedaron ${rows[0].n} cobros con el mismo folio`);
    });
  });

  test('no toca un cobro que ya existía con ese folio', async () => {
    await enTransaccion(async (c) => {
      // El caso normal del ciclo mensual: el cobro nace primero y emitirCobro
      // le pone el folio. La función no debe crear nada ni modificarlo.
      const { rows: [existente] } = await c.query(
        `SELECT id, empresa_id, folio, monto_esperado FROM cobro_mensual
          WHERE folio IS NOT NULL AND TRIM(folio) <> '' LIMIT 1`);
      if (!existente) return;

      const r = await asegurarCobroDeFactura(c, {
        empresaId: existente.empresa_id, folio: existente.folio, montoTotal: 999999,
      });
      assert.equal(r.creado, false, 'creó un cobro duplicado');

      const { rows: [despues] } = await c.query(
        'SELECT monto_esperado FROM cobro_mensual WHERE id = $1', [existente.id]);
      assert.equal(Number(despues.monto_esperado), Number(existente.monto_esperado),
        'modificó el monto del cobro que ya existía');
    });
  });
});

describe('Factura EXTRA · el caso que motivó todo', () => {
  test('convive con el cobro del plan del mismo mes', async () => {
    await enTransaccion(async (c) => {
      const e = await unaEmpresa(c);
      const periodo = '2026-11-01';
      // Solo cuentan los folios de esta prueba: la empresa elegida puede tener
      // cobros reales del mismo mes (el 01-12-2026 la primera ya tenía uno).
      const delPlan = folioNuevo();

      // El cobro del plan, como lo crea el ciclo mensual.
      await c.query(
        `INSERT INTO cobro_mensual (organizacion_id, empresa_id, periodo, monto_esperado,
                                    folio, estado, fecha_vencimiento)
         VALUES ($1, $2, $3, 70000, $4, 'PENDIENTE_PAGO', '2026-12-05')`,
        [e.organizacion_id, e.id, periodo, delPlan]);

      // Ahora un trabajo extra del mismo mes: PARTY CARS tuvo tres así.
      const extra = folioNuevo();
      const r = await asegurarCobroDeFactura(c, {
        empresaId: e.id, folio: extra, montoTotal: 178500,
        fechaEmision: '2026-11-20', organizacionId: e.organizacion_id,
      });
      assert.equal(r.creado, true,
        `la factura extra no obtuvo cobro: ${r.motivo}`);

      const { rows } = await c.query(
        `SELECT COUNT(*)::int AS n, SUM(monto_esperado)::bigint AS total
           FROM cobro_mensual WHERE empresa_id = $1 AND periodo = $2 AND folio = ANY($3)`, [e.id, periodo, [delPlan, extra]]);
      assert.equal(rows[0].n, 2, 'no quedaron los dos cobros del mes');
      assert.equal(Number(rows[0].total), 248500, 'el total del mes no suma plan + extra');
    });
  });

  test('tres facturas del mismo mes conviven', async () => {
    await enTransaccion(async (c) => {
      const e = await unaEmpresa(c);
      const folios = [];
      for (const monto of [70000, 178500, 59500]) {
        const folio = folioNuevo(); folios.push(folio);
        const r = await asegurarCobroDeFactura(c, {
          empresaId: e.id, folio, montoTotal: monto,
          fechaEmision: '2026-12-10', organizacionId: e.organizacion_id,
        });
        assert.equal(r.creado, true, `no se creó el cobro de $${monto}: ${r.motivo}`);
      }
      const { rows } = await c.query(
        `SELECT COUNT(*)::int AS n FROM cobro_mensual
          WHERE empresa_id = $1 AND periodo = '2026-12-01' AND folio = ANY($2)`, [e.id, folios]);
      assert.equal(rows[0].n, 3, `quedaron ${rows[0].n} de 3 cobros`);
    });
  });
});

describe('Entradas inválidas · no revientan', () => {
  const CASOS = [
    ['sin empresa',        { folio: '123', montoTotal: 1000 }],
    ['sin folio',          { empresaId: 'x', montoTotal: 1000 }],
    ['ambos vacíos',       {}],
    ['folio vacío',        { empresaId: 'x', folio: '   ', montoTotal: 1000 }],
    ['fecha inválida',     { empresaId: 'x', folio: '123', fechaEmision: 'no-es-fecha' }],
    ['monto nulo',         { empresaId: 'x', folio: '123', montoTotal: null }],
  ];

  for (const [nombre, datos] of CASOS) {
    test(nombre, async () => {
      await enTransaccion(async (c) => {
        // Lo importante: NUNCA lanzar. La factura ya está en el SII y tumbar el
        // proceso de facturación a mitad es peor que no crear el cobro.
        const r = await asegurarCobroDeFactura(c, datos);
        assert.equal(typeof r.creado, 'boolean', 'no devolvió un resultado válido');
        assert.equal(r.creado, false);
        assert.ok(r.motivo, 'no explica por qué no se creó');
      });
    });
  }

  test('una empresa inexistente no rompe el proceso', async () => {
    await enTransaccion(async (c) => {
      const r = await asegurarCobroDeFactura(c, {
        empresaId: '00000000-0000-0000-0000-000000000000',
        folio: folioNuevo(), montoTotal: 1000, fechaEmision: '2026-09-01',
      });
      assert.equal(r.creado, false, 'creó un cobro para una empresa que no existe');
      assert.ok(r.motivo && r.motivo.length > 0);
    });
  });
});

describe('La restricción de la base sigue protegiendo', () => {
  test('el ciclo mensual no puede generar dos cobros sin folio', async () => {
    await enTransaccion(async (c) => {
      const e = await unaEmpresa(c);
      const periodo = '2027-01-01';
      await c.query(
        `INSERT INTO cobro_mensual (organizacion_id, empresa_id, periodo, monto_esperado, estado)
         VALUES ($1, $2, $3, 30000, 'POR_EMITIR')`, [e.organizacion_id, e.id, periodo]);

      // El segundo POR_EMITIR del mismo mes tiene que rebotar: es el duplicado
      // que el índice parcial evita.
      await assert.rejects(
        () => c.query(
          `INSERT INTO cobro_mensual (organizacion_id, empresa_id, periodo, monto_esperado, estado)
           VALUES ($1, $2, $3, 30000, 'POR_EMITIR')`, [e.organizacion_id, e.id, periodo]),
        /duplicate key|unique/i,
        'la base permitió dos cobros sin emitir del mismo mes');
    });
  });
});

// ============================================================================
// EL MONTO DEL COBRO ES EL NETO  ·  17-09-2026
// ----------------------------------------------------------------------------
// `cobro_mensual` guarda NETO en todas partes: `monto_esperado` nace del precio
// del plan, que es neto, y `vincularFolios` escribe `de.monto_neto`. La factura
// manual, en cambio, terminó guardando el TOTAL con IVA.
//
// Medido sobre los cobros que tienen su DTE al lado: 951 con neto, 4 con el
// total. Los 4 son los folios 1483-1486, los mismos que quedaron sin
// organización. A JESÚSTEAMA se le veía una deuda de $83.300 cuando lo pactado
// eran $70.000.
//
// Mezclar las dos convenciones en una columna es peor que elegir la equivocada:
// ninguna suma del mes vuelve a cuadrar, y el error se ve plausible.
// ============================================================================
describe('El cobro guarda el neto, no el total con IVA', () => {
  test('CON AMBOS MONTOS, GUARDA EL NETO', async () => {
    await enTransaccion(async (c) => {
      const e = await unaEmpresa(c);
      const r = await asegurarCobroDeFactura(c, {
        empresaId: e.id, folio: folioNuevo(), tipoDte: 33,
        montoNeto: 70000, montoTotal: 83300,      // 70.000 × 1,19
        fechaEmision: '2026-09-15', organizacionId: e.organizacion_id,
      });
      assert.equal(r.creado, true, `no se creó: ${r.motivo}`);

      const { rows } = await c.query(
        'SELECT monto_esperado, monto_facturado FROM cobro_mensual WHERE id = $1', [r.cobroId]);
      assert.equal(Number(rows[0].monto_esperado), 70000,
        'guardó el total con IVA: al cliente se le va a cobrar $83.300 por un servicio de $70.000');
      assert.equal(Number(rows[0].monto_facturado), 70000,
        'el facturado quedó con IVA y no va a calzar con el esperado del plan');
    });
  });

  test('sin neto, el total sigue sirviendo de respaldo', async () => {
    // Los llamadores antiguos mandaban solo `montoTotal`. Cambiar la
    // preferencia no puede dejar un cobro en $0.
    await enTransaccion(async (c) => {
      const e = await unaEmpresa(c);
      const r = await asegurarCobroDeFactura(c, {
        empresaId: e.id, folio: folioNuevo(), montoTotal: 47600,
        tipoDte: 33, organizacionId: e.organizacion_id,
      });
      const { rows } = await c.query(
        'SELECT monto_esperado FROM cobro_mensual WHERE id = $1', [r.cobroId]);
      assert.equal(Number(rows[0].monto_esperado), 47600, 'se perdió el monto');
    });
  });

  test('una exenta no cambia: neto y total son el mismo número', async () => {
    await enTransaccion(async (c) => {
      const e = await unaEmpresa(c);
      const r = await asegurarCobroDeFactura(c, {
        empresaId: e.id, folio: folioNuevo(), tipoDte: 34,
        montoNeto: 50000, montoTotal: 50000, organizacionId: e.organizacion_id,
      });
      const { rows } = await c.query(
        'SELECT monto_esperado FROM cobro_mensual WHERE id = $1', [r.cobroId]);
      assert.equal(Number(rows[0].monto_esperado), 50000);
    });
  });
});

// ============================================================================
// LA SEGUNDA PUERTA QUE NUNCA ABRIÓ  ·  17-09-2026
// ----------------------------------------------------------------------------
// `factura_manual.mjs` registraba el cobro dos veces: esta función y un INSERT
// propio con `ON CONFLICT (empresa_id, periodo) DO UPDATE`.
//
// Ese INSERT no funcionó NUNCA desde la migración del 04-09: los índices de
// `cobro_mensual` son PARCIALES —uno para las filas con folio, otro para las
// que no— y un ON CONFLICT sin la misma cláusula WHERE no coincide con ninguno.
// Postgres lo rechaza con 42P10.
//
// Consecuencia: cada factura manual caía al catch y escribía «la factura se
// emitió, pero NO quedó en la cobranza», que era falso —el cobro existía— y
// mandaba a arreglar a mano algo que ya estaba bien.
// ============================================================================
describe('El facturador manual tiene una sola puerta a la cobranza', () => {
  test('LA BASE RECHAZA UN ON CONFLICT (empresa_id, periodo) A SECAS', async () => {
    // Es la evidencia de por qué se borró ese INSERT, no una prueba de Postgres:
    // si mañana alguien crea un índice único total sobre (empresa_id, periodo),
    // esta prueba cae y hay que revisar si vuelven los cobros duplicados por mes.
    await enTransaccion(async (c) => {
      const e = await unaEmpresa(c);
      await assert.rejects(
        () => c.query(
          `INSERT INTO cobro_mensual
              (organizacion_id, empresa_id, periodo, monto_esperado, monto_facturado,
               folio, tipo_dte, estado)
           VALUES ($1, $2, date_trunc('month', NOW())::date, $3, $3, $4, '33', 'PENDIENTE_PAGO')
           ON CONFLICT (empresa_id, periodo) DO UPDATE SET folio = EXCLUDED.folio`,
          [e.organizacion_id, e.id, 10000, folioNuevo()]),
        /no unique or exclusion constraint/i,
        'la base ahora sí acepta ese ON CONFLICT: revisar si volvieron los cobros duplicados');
    });
  });

  test('NO VUELVE A HABER UN INSERT MUERTO EN EL ROBOT MANUAL', async () => {
    // Guarda de código, y es a propósito: el defecto no se veía en ninguna
    // prueba de datos porque el cobro igual quedaba creado por la otra puerta.
    // Lo único observable era una línea falsa en el registro.
    const { readFile } = await import('node:fs/promises');
    const ruta = new URL('../../src/components/facturacion/scripts/factura_manual.mjs', import.meta.url);
    const codigo = await readFile(ruta, 'utf8');
    // Se miran solo las líneas de SQL, no los comentarios que explican el caso.
    const lineasVivas = codigo.split('\n').filter(l => !l.trim().startsWith('//'));
    const sospechosas = lineasVivas.filter(l => /ON CONFLICT\s*\(\s*empresa_id\s*,\s*periodo\s*\)/i.test(l));
    assert.equal(sospechosas.length, 0,
      `volvió un ON CONFLICT (empresa_id, periodo) que la base rechaza con 42P10: ${sospechosas.join(' | ')}`);
  });
});

// ============================================================================
// EL ROBOT MASIVO LE PONE EL FOLIO AL COBRO DEL MES · 28-09-2026
// ----------------------------------------------------------------------------
// El robot factura cobros que YA existen (POR_EMITIR, sin folio). La función
// buscaba por folio, no los encontraba y creaba un segundo cobro al lado;
// `vincularFolios` después veía el folio «ya usado» y no tocaba el del mes.
// Resultado en la simulación del 28-09 (antes de emitir el lote de septiembre):
// dos cobros por cliente, el del mes en POR_EMITIR para siempre.
// ============================================================================
describe('El lote masivo usa el cobro del mes, no crea otro', () => {
  // Un cobro POR_EMITIR de prueba, dentro de la transacción. Se usa un período
  // lejano para no chocar con el cobro real del mes de la empresa.
  async function cobroPorEmitir(c, e, periodo = '2031-01-01') {
    const { rows: [cm] } = await c.query(
      `INSERT INTO cobro_mensual (organizacion_id, empresa_id, periodo, monto_esperado, estado, fecha_vencimiento)
       VALUES ($1, $2, $3, 30000, 'POR_EMITIR', ($3::date + interval '1 month 4 days'))
       RETURNING id`, [e.organizacion_id, e.id, periodo]);
    return cm.id;
  }

  test('con cobroId, el folio queda en ESE cobro y no nace otro', async () => {
    await enTransaccion(async (c) => {
      const e = await unaEmpresa(c);
      const cobroId = await cobroPorEmitir(c, e);
      const folio = folioNuevo();
      const r = await asegurarCobroDeFactura(c, {
        empresaId: e.id, folio, tipoDte: 33, montoTotal: 35700, montoNeto: 30000,
        fechaEmision: '2031-01-28', cobroId,
      });
      assert.equal(r.vinculado, true, `no adoptó el cobro del mes: ${r.motivo}`);
      assert.equal(r.cobroId, cobroId);

      const { rows } = await c.query(
        `SELECT id, estado, TRIM(folio) AS folio, monto_facturado FROM cobro_mensual
          WHERE empresa_id = $1 AND periodo = '2031-01-01'`, [e.id]);
      assert.equal(rows.length, 1, `quedaron ${rows.length} cobros en el mes: el del plan y uno duplicado`);
      assert.equal(rows[0].estado, 'PENDIENTE_PAGO');
      assert.equal(rows[0].folio, folio);
      assert.equal(Number(rows[0].monto_facturado), 30000, 'el cobro guarda NETO');
    });
  });

  test('no le pisa el folio a un cobro que ya estaba facturado', async () => {
    await enTransaccion(async (c) => {
      const e = await unaEmpresa(c);
      const cobroId = await cobroPorEmitir(c, e);
      const folioViejo = folioNuevo();
      await c.query(`UPDATE cobro_mensual SET folio = $2, estado = 'PENDIENTE_PAGO' WHERE id = $1`,
        [cobroId, folioViejo]);
      const folio = folioNuevo();
      const r = await asegurarCobroDeFactura(c, {
        empresaId: e.id, folio, tipoDte: 33, montoTotal: 35700, montoNeto: 30000,
        fechaEmision: '2031-01-28', cobroId,
      });
      assert.notEqual(r.vinculado, true, 'adoptó un cobro que ya tenía factura');
      const { rows: [viejo] } = await c.query(`SELECT TRIM(folio) AS folio FROM cobro_mensual WHERE id = $1`, [cobroId]);
      assert.equal(viejo.folio, folioViejo, 'se sobrescribió el folio de un cobro ya facturado');
    });
  });

  test('no adopta el cobro de OTRA empresa aunque le pasen su id', async () => {
    await enTransaccion(async (c) => {
      const { rows: [a, b] } = await c.query(
        `SELECT id, organizacion_id FROM empresa WHERE activo AND es_principal = false LIMIT 2`);
      const cobroDeB = await cobroPorEmitir(c, b);
      const r = await asegurarCobroDeFactura(c, {
        empresaId: a.id, folio: folioNuevo(), tipoDte: 33, montoTotal: 35700, montoNeto: 30000,
        fechaEmision: '2031-01-28', cobroId: cobroDeB,
      });
      assert.notEqual(r.vinculado, true, 'le puso la factura de una empresa al cobro de otra');
      const { rows: [cb] } = await c.query(`SELECT estado FROM cobro_mensual WHERE id = $1`, [cobroDeB]);
      assert.equal(cb.estado, 'POR_EMITIR');
    });
  });

  test('el controlador le entrega el cobroId al robot', async () => {
    const { construirFacturaRobot } = await import('../../src/controllers/cobros.controllers.js');
    const f = construirFacturaRobot({
      cobroId: 'abc', empresaId: 'e1', rut: '77984639-3', razonSocial: 'X', plan: 'GO', monto: 30000,
    }, 'septiembre de 2026');
    assert.equal(f.cobroId, 'abc', 'la factura del robot no lleva el id de su cobro');
  });
});

// ============================================================================
// EL MES DEL SERVICIO · 29-09-2026
// ----------------------------------------------------------------------------
// «Estamos en octubre y facturo el servicio de septiembre.» La factura tiene que
// quedar en el cobro de SEPTIEMBRE, saldar el que estaba por emitir si es el
// honorario del mes, y no nacer vencida.
// ============================================================================
describe('Facturar un mes pasado', () => {
  // Cobro POR_EMITIR de «septiembre 2031» para una empresa de prueba.
  async function cobroDelMes(c, e, { monto = 30000, periodo = '2031-09-01', vence = '2031-10-05' } = {}) {
    const { rows: [cm] } = await c.query(
      `INSERT INTO cobro_mensual (organizacion_id, empresa_id, periodo, monto_esperado, estado, fecha_vencimiento)
       VALUES ($1, $2, $3, $4, 'POR_EMITIR', $5) RETURNING id`,
      [e.organizacion_id, e.id, periodo, monto, vence]);
    return cm.id;
  }

  test('en octubre, la factura de septiembre SALDA el cobro de septiembre', async () => {
    await enTransaccion(async (c) => {
      const e = await unaEmpresa(c);
      const cobroId = await cobroDelMes(c, e);
      const folio = folioNuevo();
      const r = await asegurarCobroDeFactura(c, {
        empresaId: e.id, folio, tipoDte: 33, montoNeto: 30000, montoTotal: 35700,
        fechaEmision: '2031-10-10T12:00:00', periodoServicio: '2031-09',
      });
      assert.equal(r.vinculado, true, `no saldó el cobro de septiembre: ${r.motivo}`);
      assert.equal(r.cobroId, cobroId);
      const { rows: [cm] } = await c.query(
        `SELECT estado, TRIM(folio) folio, to_char(servicio_desde,'YYYY-MM') servicio,
                fecha_vencimiento::text vence FROM cobro_mensual WHERE id = $1`, [cobroId]);
      assert.equal(cm.estado, 'PENDIENTE_PAGO');
      assert.equal(cm.folio, folio);
      assert.equal(cm.servicio, '2031-09');
      // DECISIÓN DE FELIPE · 06-10-2026 (folio 1607): vence el día 5 del MES DE
      // PAGO. Sin mes de pago elegido, el cobro de septiembre conserva su
      // 05-10 aunque se emita el 10-10. Hasta el 06-10 se corría al 05-11; el
      // aviso de «nace vencida» pasó a la pantalla (SelectorMesPago).
      assert.equal(cm.vence, '2031-10-05', 'el cobro de septiembre tiene que vencer el 5 de octubre');
      const { rows: [{ n }] } = await c.query(
        `SELECT COUNT(*)::int n FROM cobro_mensual WHERE empresa_id = $1 AND periodo >= '2031-09-01'`, [e.id]);
      assert.equal(n, 1, 'quedó un cobro de octubre además del de septiembre');
    });
  });

  test('si el monto NO calza es otro trabajo: cobro aparte, en el mes del servicio', async () => {
    await enTransaccion(async (c) => {
      const e = await unaEmpresa(c);
      const cobroId = await cobroDelMes(c, e, { monto: 30000 });
      const r = await asegurarCobroDeFactura(c, {
        empresaId: e.id, folio: folioNuevo(), tipoDte: 33, montoNeto: 150000,
        fechaEmision: '2031-10-10T12:00:00', periodoServicio: '2031-09',
      });
      assert.equal(r.creado, true);
      const { rows: [nuevo] } = await c.query(
        `SELECT to_char(periodo,'YYYY-MM') periodo, to_char(servicio_desde,'YYYY-MM') servicio,
                fecha_vencimiento::text vence FROM cobro_mensual WHERE id = $1`, [r.cobroId]);
      assert.equal(nuevo.periodo, '2031-09', 'el cobro quedó en el mes de emisión, no en el del servicio');
      assert.equal(nuevo.servicio, '2031-09');
      // Servicio de septiembre → vence el 5 de octubre (decisión del 06-10-2026).
      assert.equal(nuevo.vence, '2031-10-05');
      const { rows: [mes] } = await c.query(`SELECT estado FROM cobro_mensual WHERE id = $1`, [cobroId]);
      assert.equal(mes.estado, 'POR_EMITIR', 'un trabajo adicional le pisó el honorario del mes');
    });
  });

  test('sin mes de servicio todo sigue como antes: el cobro va al mes de emisión', async () => {
    await enTransaccion(async (c) => {
      const e = await unaEmpresa(c);
      const r = await asegurarCobroDeFactura(c, {
        empresaId: e.id, folio: folioNuevo(), tipoDte: 33, montoNeto: 30000,
        fechaEmision: '2031-10-10T12:00:00',
      });
      const { rows: [cm] } = await c.query(
        `SELECT to_char(periodo,'YYYY-MM') periodo, servicio_desde FROM cobro_mensual WHERE id = $1`, [r.cobroId]);
      assert.equal(cm.periodo, '2031-10');
      assert.equal(cm.servicio_desde, null);
    });
  });

  test('un mes de servicio mal escrito se ignora, no rompe la factura', async () => {
    const { mesDeServicio } = await import('../../src/utils/cobroDeFactura.js');
    assert.equal(mesDeServicio('2026-09'), '2026-09-01');
    assert.equal(mesDeServicio('2026-09-15'), '2026-09-01');
    assert.equal(mesDeServicio('2026-13'), null);
    assert.equal(mesDeServicio('septiembre'), null);
    assert.equal(mesDeServicio(null), null);
  });
});

// ============================================================================
// EL MES DE PAGO · 06-10-2026
// ----------------------------------------------------------------------------
// Felipe, con el folio 1607: «debería haber dicho 5 de octubre; hay que definir
// el mes de pago, 5 de octubre, 5 de noviembre, en la manual y en la masiva».
// ============================================================================
describe('El mes de pago elegido al facturar', () => {
  async function cobroDelMes(c, e, { monto = 30000, periodo = '2031-09-01', vence = '2031-10-05' } = {}) {
    const { rows: [cm] } = await c.query(
      `INSERT INTO cobro_mensual (organizacion_id, empresa_id, periodo, monto_esperado, estado, fecha_vencimiento)
       VALUES ($1, $2, $3, $4, 'POR_EMITIR', $5) RETURNING id`,
      [e.organizacion_id, e.id, periodo, monto, vence]);
    return cm.id;
  }
  const venceDe = async (c, id) => (await c.query(
    `SELECT fecha_vencimiento::text v FROM cobro_mensual WHERE id = $1`, [id])).rows[0].v;

  test('elegido noviembre: vence el 5 de noviembre (factura nueva)', async () => {
    await enTransaccion(async (c) => {
      const e = await unaEmpresa(c);
      const r = await asegurarCobroDeFactura(c, {
        empresaId: e.id, folio: folioNuevo(), tipoDte: 33, montoNeto: 50000,
        fechaEmision: '2031-10-06T21:11:00', periodoServicio: '2031-09', mesPago: '2031-11',
      });
      assert.equal(await venceDe(c, r.cobroId), '2031-11-05');
    });
  });

  test('elegido octubre aunque se emita el 6: vence el 5 de octubre (nace vencida, a propósito)', async () => {
    await enTransaccion(async (c) => {
      const e = await unaEmpresa(c);
      const r = await asegurarCobroDeFactura(c, {
        empresaId: e.id, folio: folioNuevo(), tipoDte: 33, montoNeto: 50000,
        fechaEmision: '2031-10-06T21:11:00', periodoServicio: '2031-09', mesPago: '2031-10',
      });
      assert.equal(await venceDe(c, r.cobroId), '2031-10-05');
    });
  });

  test('al saldar un cobro del mes, el mes de pago elegido manda sobre el que tenía', async () => {
    await enTransaccion(async (c) => {
      const e = await unaEmpresa(c);
      const cobroId = await cobroDelMes(c, e);
      const r = await asegurarCobroDeFactura(c, {
        empresaId: e.id, folio: folioNuevo(), tipoDte: 33, montoNeto: 30000,
        fechaEmision: '2031-10-02T10:00:00', periodoServicio: '2031-09', mesPago: '2031-12', cobroId,
      });
      assert.equal(r.vinculado, true);
      assert.equal(await venceDe(c, cobroId), '2031-12-05');
    });
  });

  test('servicio de diciembre: vence el 5 de enero del año siguiente', async () => {
    await enTransaccion(async (c) => {
      const e = await unaEmpresa(c);
      const r = await asegurarCobroDeFactura(c, {
        empresaId: e.id, folio: folioNuevo(), tipoDte: 33, montoNeto: 50000,
        fechaEmision: '2032-01-03T10:00:00', periodoServicio: '2031-12',
      });
      assert.equal(await venceDe(c, r.cobroId), '2032-01-05');
    });
  });

  test('un mes de pago mal formado se ignora y se usa la regla por defecto', async () => {
    await enTransaccion(async (c) => {
      const e = await unaEmpresa(c);
      const r = await asegurarCobroDeFactura(c, {
        empresaId: e.id, folio: folioNuevo(), tipoDte: 33, montoNeto: 50000,
        fechaEmision: '2031-10-06T10:00:00', periodoServicio: '2031-09', mesPago: '2031-13',
      });
      assert.equal(await venceDe(c, r.cobroId), '2031-10-05');
    });
  });
});
