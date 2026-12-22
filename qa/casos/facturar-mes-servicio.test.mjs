// ============================================================================
// FACTURAR POR MES DE SERVICIO · DEUDORES UNO A UNO · CONTROL DEL MES
// 29-09-2026
// ----------------------------------------------------------------------------
// Lo que se vigila:
//   · El Cobro del Mes factura el mes ELEGIDO (antes, siempre el actual, aunque
//     la pantalla mostrara otro) y nunca un mes futuro.
//   · La lista dice qué «por emitir» es de un cliente que debe.
//   · Al deudor se le factura solo si se marca «Facturar igual».
//   · El robot pregunta al cobro —no al calendario— si ya está facturado, y lo
//     vuelve a preguntar justo antes de emitir cada una.
//   · Factura única y masiva por archivo mandan el mes del servicio.
//   · El Resumen ve los correos del mes y lo olvidado de meses anteriores.
// ============================================================================
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pool, cerrar } from '../arnes.mjs';
import {
  periodoFacturable, previsualizarFacturacion, listarCobros, controlDelMes,
} from '../../src/controllers/cobros.controllers.js';

after(cerrar);

const leer = (r) => readFile(new URL(`../../src/${r}`, import.meta.url), 'utf8');
const llamar = async (fn, req) => {
  let status = 200, cuerpo;
  await fn(req, { status: (s) => { status = s; return { json: (d) => { cuerpo = d; } }; }, json: (d) => { cuerpo = d; } });
  return { status, cuerpo };
};
const org = async () => (await pool.query(`SELECT organizacion_id FROM cobro_mensual WHERE organizacion_id IS NOT NULL LIMIT 1`)).rows[0].organizacion_id;
const mes = (delta = 0) => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() + delta); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };

describe('El mes que se factura', () => {
  test('vacío = mes en curso; pasado o actual se acepta; futuro NO', () => {
    assert.equal(periodoFacturable(''), null);
    assert.equal(periodoFacturable(mes(0)), `${mes(0)}-01`);
    assert.equal(periodoFacturable(mes(-1)), `${mes(-1)}-01`);
    assert.equal(periodoFacturable(mes(1)), false);
    assert.equal(periodoFacturable('basura'), null);
  });

  test('la revisión trae los cobros del mes PEDIDO, no los de hoy', async () => {
    const o = await org();
    // Un mes pasado que SÍ tenga cobros por emitir: con uno vacío la prueba
    // pasaría sin demostrar nada.
    const { rows: [m] } = await pool.query(
      `SELECT to_char(periodo, 'YYYY-MM') p FROM cobro_mensual
        WHERE organizacion_id = $1 AND estado = 'POR_EMITIR' AND periodo < date_trunc('month', CURRENT_DATE)
        GROUP BY 1 ORDER BY COUNT(*) DESC LIMIT 1`, [o]);
    if (!m) return;   // sin pendientes antiguos no hay qué probar
    const anterior = m.p;
    const { cuerpo } = await llamar(previsualizarFacturacion, { user: { organizacionId: o }, query: { periodo: anterior } });
    assert.equal(cuerpo.success, true);
    const todos = [...cuerpo.facturar, ...cuerpo.omitidas];
    for (const it of todos) {
      assert.equal(String(new Date(it.periodo).toISOString()).slice(0, 7) <= anterior, true,
        `la revisión de ${anterior} trajo un cobro de otro mes`);
    }
    const { rows: [{ n }] } = await pool.query(
      `SELECT COUNT(*)::int n FROM cobro_mensual WHERE organizacion_id = $1 AND estado = 'POR_EMITIR' AND periodo = $2::date`,
      [o, `${anterior}-01`]);
    assert.ok(n > 0);
    // Los cobros en $0 («no se factura este mes») se cuentan aparte, no como filas.
    assert.equal(todos.length + cuerpo.enCero, n, 'la revisión no trae exactamente los por emitir del mes elegido');
  });

  test('el cobro en $0 no aparece en la revisión ni cuenta como deudor', async () => {
    // 28-10-2026: Mauricio Silva y Oftato (deben, y octubre no se les factura)
    // salían como «Monto inválido» y en el aviso de deudores. Felipe: «no debería
    // aparecer, hace ruido».
    const o = await org();
    const { cuerpo } = await llamar(previsualizarFacturacion, { user: { organizacionId: o }, query: {} });
    assert.equal(cuerpo.success, true);
    const { rows: [{ n }] } = await pool.query(
      `SELECT COUNT(*)::int n FROM cobro_mensual
        WHERE organizacion_id = $1 AND estado = 'POR_EMITIR' AND NOT (monto_esperado > 0)
          AND periodo = date_trunc('month', (now() AT TIME ZONE 'America/Santiago')::date)::date`, [o]);
    if (!n) return;   // sin cobros en $0 este mes no hay qué probar
    assert.equal(cuerpo.enCero, n);
    const filas = [...cuerpo.facturar, ...cuerpo.omitidas];
    assert.equal(filas.filter(it => !(it.monto > 0)).length, 0, 'un cobro en $0 viajó como fila de la revisión');
    assert.equal(cuerpo.morosos, cuerpo.omitidas.filter(it => it.moraCobros > 0).length);
  });

  test('un mes futuro se rechaza', async () => {
    const { status } = await llamar(previsualizarFacturacion, { user: { organizacionId: await org() }, query: { periodo: mes(1) } });
    assert.equal(status, 400);
  });

  test('la pantalla manda el mes elegido al revisar y al emitir', async () => {
    const src = await leer('components/facturacion/tabs/CobrosMensuales.jsx');
    assert.match(src, /previsualizarFacturacionApi\(user\.sessionId, periodo\)/);
    // Desde el 06-10-2026 también va el mes de pago (vence el 5 de ese mes).
    assert.match(src, /facturarMasivoApi\(user\.sessionId, finales, periodo, mesPago\)/);
  });
});

describe('Deudores', () => {
  test('la lista marca el «por emitir» de un cliente que debe, con la misma regla del botón', async () => {
    const o = await org();
    const { cuerpo } = await llamar(listarCobros, { user: { organizacionId: o }, query: { periodo: mes(0) } });
    assert.equal(cuerpo.success, true);
    const { rows } = await pool.query(
      `SELECT DISTINCT empresa_id::text FROM cobro_mensual
        WHERE organizacion_id = $1 AND estado = 'PENDIENTE_PAGO' AND fecha_vencimiento < CURRENT_DATE`, [o]);
    const morosos = new Set(rows.map(r => r.empresa_id));
    for (const c of cuerpo.cobros.filter(c => c.estado === 'POR_EMITIR')) {
      assert.equal(c.moraMonto > 0, morosos.has(c.empresaId),
        `${c.razonSocial}: la lista y la regla del botón no coinciden sobre si debe`);
    }
  });

  test('solo se factura al deudor marcado «Facturar igual», y queda en la bitácora', async () => {
    const ctrl = await leer('controllers/cobros.controllers.js');
    assert.match(ctrl, /if \(it\.facturarConDeuda === true\)/);
    assert.match(ctrl, /autorizadasConDeuda,/, 'la autorización no queda en la bitácora');
    const ui = await leer('components/facturacion/tabs/CobrosMensuales.jsx');
    assert.match(ui, /facturarConDeuda: moraCobros > 0 && autorizadasMora\.has\(_key\)/);
    assert.match(ui, /Facturar igual/);
  });
});

describe('El robot no duplica', () => {
  test('pregunta al cobro si ya está facturado y lo repite antes de cada emisión', async () => {
    const robot = await leer('components/facturacion/scripts/factura_masiva.mjs');
    assert.match(robot, /cobrosCerrados\.has\(String\(f\.cobroId\)\)/);
    assert.match(robot, /servicioFacturado\.has\(claveServicio\(f\)\)/);
    assert.match(robot, /se facturó mientras corría el lote/);
  });
});

describe('Factura única y masiva por archivo', () => {
  test('mandan el mes del servicio y el robot lo pasa al cobro', async () => {
    const modal = await leer('components/facturacion/modals/dte/FacturaElectronicaModal.jsx');
    // `\r?`: en Windows el archivo tiene finales CRLF y con `\n` a secas la
    // prueba fallaba aunque el código estuviera bien.
    assert.equal((modal.match(/periodoServicio,\r?\n/g) || []).length >= 2, true, 'falta el mes en la única o en la masiva');
    assert.match(modal, /Mes del servicio/);
    for (const r of ['factura_manual', 'exenta_manual']) {
      assert.match(await leer(`components/facturacion/scripts/${r}.mjs`), /periodoServicio: datos\.periodoServicio/);
    }
    for (const r of ['factura_masiva', 'exenta_masiva']) {
      assert.match(await leer(`components/facturacion/scripts/${r}.mjs`), /periodoServicio: f\.periodoServicio/);
    }
  });
});

describe('Control del mes (Resumen)', () => {
  test('cuenta los correos de las facturas del mes y lo olvidado de meses anteriores', async () => {
    const o = await org();
    const { cuerpo } = await llamar(controlDelMes, { user: { organizacionId: o }, query: {} });
    assert.equal(cuerpo.success, true);
    const c = cuerpo.correos;
    assert.equal(c.enviados + c.fallidos + c.sinEnviar, c.total, 'los correos no suman el total de facturas');
    const { rows: [{ n, monto }] } = await pool.query(
      `SELECT COUNT(*)::int n, COALESCE(SUM(monto_esperado),0)::bigint monto FROM cobro_mensual
        WHERE organizacion_id = $1 AND estado = 'POR_EMITIR' AND monto_esperado > 0
          AND periodo < date_trunc('month', CURRENT_DATE)::date`, [o]);
    assert.equal(cuerpo.porEmitirAnteriores.reduce((a, m) => a + m.n, 0), n);
    assert.equal(cuerpo.porEmitirAnteriores.reduce((a, m) => a + m.monto, 0), Number(monto));
  });
});

// Desde el 21-12-2026 es parte de Cobranza (ver cobranza-unificada.test.mjs).
describe('Envío de facturas vive en Facturación', () => {
  test('está en el menú de Facturación y el enlace viejo redirige', async () => {
    const menu = await leer('components/MainPage.jsx');
    assert.match(menu, /id: 'cobranza',\s+name: 'Cobranza'/);
    assert.doesNotMatch(menu, /id: 'masivo'/);
    assert.match(await leer('components/Comunicaciones.jsx'), /Navigate to="\/facturacion\?sub=cobranza"/);
    assert.match(await leer('components/Facturacion.jsx'), /activeTab === 'cobranza' && isAdmin && <CobrosMensuales \/>/);
  });
});
