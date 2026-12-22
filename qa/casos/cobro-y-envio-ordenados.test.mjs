// ============================================================================
// COBRO DEL MES Y ENVÍO DE FACTURAS: UNA SOLA VARA · 30-09-2026
// ----------------------------------------------------------------------------
// El día después de facturar septiembre las dos pantallas se contradecían:
//   · «Por emitir 5 · $0» y «Todo facturado» a la vez (los 5 eran clientes en
//     $0, que ese mes no se facturan) y «109 empresas» con 104 facturadas.
//   · «¿ya pagó?» sobre facturas emitidas la noche anterior, con plazo al 05-10.
//   · Envío de facturas: 103 «deben», «deuda a la vista» sumando en neto el mes
//     recién emitido y un botón «Cobrar a los 103 que deben» que le mandaba el
//     recordatorio a clientes que todavía tenían plazo.
//   · Horas de envío corridas 3 horas (21:40 se veía 00:40 del día siguiente).
//   · «Sincronizar con CRM» fallaba siempre y la pantalla decía «✅».
// ============================================================================
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pool, cerrar } from '../arnes.mjs';
import { resumenCobros } from '../../src/controllers/cobros.controllers.js';
import { getCorreosLogController } from '../../src/controllers/dte.controllers.js';
import { saldoDeCobro } from '../../src/lib/montosCobro.js';
import { generarCobrosDelMes } from '../../src/services/cobrosPorPlan.js';

after(cerrar);

const leer = (r) => readFile(new URL(`../../src/${r}`, import.meta.url), 'utf8');
const llamar = async (fn, req) => {
  let status = 200, cuerpo;
  await fn(req, { status: (s) => { status = s; return { json: (d) => { cuerpo = d; } }; }, json: (d) => { cuerpo = d; } });
  return { status, cuerpo };
};
const org = async () => (await pool.query(
  `SELECT organizacion_id, COUNT(*) n FROM cobro_mensual WHERE organizacion_id IS NOT NULL
    GROUP BY 1 ORDER BY 2 DESC LIMIT 1`)).rows[0].organizacion_id;
const mesActual = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Santiago' }).slice(0, 7);

describe('Cobro del Mes · tarjetas', () => {
  test('los cobros en $0 no cuentan como «por emitir» ni como empresas del mes, y van aparte', async () => {
    const o = await org();
    const per = mesActual();
    const { cuerpo: s } = await llamar(resumenCobros, { user: { organizacionId: o }, query: { periodo: per } });
    const { rows: [b] } = await pool.query(
      `SELECT COUNT(*) FILTER (WHERE estado = 'POR_EMITIR' AND monto_esperado > 0)::int AS por_emitir,
              COUNT(*) FILTER (WHERE estado = 'POR_EMITIR' AND NOT (monto_esperado > 0))::int AS en_cero,
              COUNT(*) FILTER (WHERE estado <> 'ANULADA' AND monto_esperado > 0)::int AS total
         FROM cobro_mensual WHERE organizacion_id = $1 AND periodo = $2::date`, [o, `${per}-01`]);
    assert.equal(s.porEmitir, b.por_emitir);
    assert.equal(s.enCero, b.en_cero);
    assert.equal(s.total, b.total);
    assert.equal(s.facturables + s.bloqueadosMora, s.porEmitir, 'por emitir no se explica entero');
  });

  test('lo vencido se informa con IVA y descontando abonos, igual que cada fila', async () => {
    const o = await org();
    const { cuerpo: s } = await llamar(resumenCobros, { user: { organizacionId: o }, query: {} });
    const { rows } = await pool.query(
      `SELECT cm.estado, cm.tipo_dte, cm.monto_esperado, cm.monto_facturado, cm.monto_anulado,
              COALESCE((SELECT SUM(a.monto) FROM cobro_abono a WHERE a.cobro_id = cm.id), 0) AS pagado
         FROM cobro_mensual cm
        WHERE cm.estado = 'PENDIENTE_PAGO' AND cm.fecha_vencimiento < CURRENT_DATE AND cm.organizacion_id = $1`, [o]);
    const esperado = rows.reduce((a, f) => a + saldoDeCobro({
      montoEsperado: Number(f.monto_esperado), montoFacturado: f.monto_facturado === null ? null : Number(f.monto_facturado),
      montoAnulado: Number(f.monto_anulado) || 0, tipoDte: f.tipo_dte, estado: f.estado, montoPagado: Number(f.pagado),
    }).falta, 0);
    assert.equal(s.faltaVencida, Math.round(esperado));
    if (rows.length) assert.ok(s.faltaVencida > s.montoVencido, 'con IVA debería ser mayor que la suma de netos');
  });

  test('las tarjetas dicen si el monto es neto o con IVA', async () => {
    const ui = await leer('components/facturacion/tabs/CobrosMensuales.jsx');
    assert.match(ui, /label="Honorarios del mes"[\s\S]{0,120}neto ·/);
    assert.match(ui, /cobranza\?\.falta\)\} c\/IVA/);
    assert.match(ui, /faltaVencida \?\? resumen\.montoVencido\)\} c\/IVA/);
    assert.match(await leer("components/facturacion/cobranza/FacturacionMensual.jsx"), /en \$0 · no se facturan/);
  });
});

describe('Cobro del Mes · filas', () => {
  test('«¿ya pagó?» solo sobre facturas vencidas', async () => {
    const ui = await leer('components/facturacion/tabs/CobrosMensuales.jsx');
    const usos = ui.match(/esMoraSospechosa\(c\)/g) || [];
    const conVencido = ui.match(/c\.vencido && esMoraSospechosa\(c\)/g) || [];
    assert.ok(usos.length >= 2);
    assert.equal(conVencido.length, usos.length, 'algún «¿ya pagó?» se muestra sin exigir que esté vencida');
  });

  test('en plazo se llama «Por cobrar», no «Pend. pago»', async () => {
    const ui = await leer('components/facturacion/tabs/CobrosMensuales.jsx');
    assert.doesNotMatch(ui, /label: 'Pend\. pago'/);
    assert.match(ui, /label: 'Por cobrar'/);
    assert.match(ui, /\{ id: 'PENDIENTE_PAGO', label: 'Por cobrar' \}/);
  });
});

describe('Cobro del Mes · los de $0', () => {
  test('se ven como «No se factura», sin vencimiento y fuera de «Por emitir»', async () => {
    const ui = await leer('components/facturacion/tabs/CobrosMensuales.jsx');
    assert.match(ui, /if \(noSeFactura\(c\)\)\s+return \{ label: 'No se factura'/);
    assert.match(ui, /if \(filtro === 'POR_EMITIR'\) return c\.estado === 'POR_EMITIR' && !noSeFactura\(c\)/);
    assert.match(ui, /if \(noSeFactura\(c\)\) return <span className="text-xs text-slate-500">no se factura<\/span>/);
    assert.match(ui, /\{ id: 'EN_CERO', label: 'No se facturan' \}/);
    assert.doesNotMatch(ui, /: 'Sin precio'\}/);
  });
});

describe('Sincronizar con CRM', () => {
  test('no depende de una regla única que ya no existe, y no duplica al ya facturado', async () => {
    const ctrl = await leer('controllers/cobros.controllers.js');
    assert.doesNotMatch(ctrl, /ON CONFLICT \(empresa_id, periodo\) DO/);
    // Desde el 28-10-2026 la generación es por PLAN (services/cobrosPorPlan.js):
    // «ya facturado» se pregunta por cualquier cobro DE ESE PLAN en el mes.
    // Antes era por cualquier cobro del cliente, y una factura extra lo dejaba
    // sin mensualidad (AMIL, octubre 2026; ver cobro-por-plan.test.mjs).
    assert.match(ctrl.slice(ctrl.indexOf('export const generarCobros')), /generarCobrosDelMes\(client, \{ organizacionId, mes: MES_EN_CURSO_SQL \}\)/);
    const servicio = await leer('services/cobrosPorPlan.js');
    assert.match(servicio, /NOT EXISTS \(SELECT 1 FROM cobro_mensual c WHERE c\.empresa_plan_id = ep\.id AND c\.periodo = \$\{mes\}\)/);
    // La consulta de verdad, acotada a NINGUNA empresa y deshecha al final.
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      const r = await generarCobrosDelMes(c, {
        organizacionId: await org(), empresaIds: [],
        mes: ctrl.match(/const MES_EN_CURSO_SQL = `([\s\S]*?)`;/)[1] });
      assert.deepEqual(r, { generados: 0, removidos: 0 });
    } finally { await c.query('ROLLBACK'); c.release(); }
  });

  test('si falla, la pantalla no dice «✅»', async () => {
    const ui = await leer('components/facturacion/tabs/CobrosMensuales.jsx');
    assert.match(ui, /if \(!res\.ok \|\| d\?\.success === false\)[\s\S]{0,200}No se pudo sincronizar con el CRM/);
  });
});

describe('Envío de facturas', () => {
  test('la hora del envío sale como UTC de verdad (la columna no tiene zona)', async () => {
    const o = await org();
    const { cuerpo } = await llamar(getCorreosLogController, { user: { rol: 'Administrador', organizacionId: o }, query: {} });
    const conFila = (cuerpo.correos || []).find(c => c.estado !== 'pendiente');
    if (!conFila) return;
    const { rows: [raw] } = await pool.query(
      `SELECT to_char(fecha, 'YYYY-MM-DD"T"HH24:MI:SS') t FROM correos_facturas WHERE folio = $1 ORDER BY fecha DESC LIMIT 1`, [String(conFila.folio)]);
    assert.equal(new Date(conFila.fecha).toISOString().slice(0, 19), raw.t, 'la hora del envío se corre por zona horaria');
  });

  test('cada fila trae el mes del servicio y lo necesario para saber si está vencida', async () => {
    const o = await org();
    const { cuerpo } = await llamar(getCorreosLogController, { user: { rol: 'Administrador', organizacionId: o }, query: {} });
    const conCobro = (cuerpo.correos || []).filter(c => c.estadoPago);
    assert.ok(conCobro.length > 0);
    for (const c of conCobro) {
      assert.match(String(c.periodoCobro), /^\d{4}-\d{2}$/);
      if (c.estadoPago === 'PENDIENTE_PAGO') assert.match(String(c.fechaVencimiento), /^\d{4}-\d{2}-\d{2}$/);
    }
  });

  test('el recordatorio de pago nunca sale «a todos»: por omisión, solo a las vencidas', async () => {
    // Desde el 21-12-2026 va SOLO a lo marcado: ni siquiera a las vencidas por omisión.
    const ui = await leer('components/facturacion/tabs/CobrosMensuales.jsx');
    assert.doesNotMatch(ui, /Cobrar a los \$\{/);
    assert.match(ui, /recordar: marcadosLista\.filter\(c => c\.estado === 'PENDIENTE_PAGO' && c\.folio\)/);
    assert.match(ui, /recordatorioCorreo\(aptas\.recordar\)/);
    const envio = await leer('components/facturacion/cobranza/useCorreosCobranza.jsx');
    assert.match(envio, /if \(!folios\.length\) return/);
  });

  // 21-12-2026: «el mismo botón que hace en Cobro del Mes».
  test('«Marcar pagada» abre el diálogo del Cobro del Mes con el cobro de ESA factura', async () => {
    const o = await org();
    const { cuerpo } = await llamar(getCorreosLogController, { user: { rol: 'Administrador', organizacionId: o }, query: {} });
    const conCobro = (cuerpo.correos || []).filter(c => c.estadoPago);
    assert.ok(conCobro.length > 0);
    const { rows } = await pool.query(
      'SELECT id, TRIM(folio) AS folio, organizacion_id AS org, estado FROM cobro_mensual WHERE id = ANY($1::uuid[])', [conCobro.map(c => c.cobroId)]);
    const porId = new Map(rows.map(r => [r.id, r]));
    for (const c of conCobro) {
      const cobro = porId.get(c.cobroId);
      assert.ok(cobro, `folio ${c.folio}: sin cobroId no se puede registrar el pago`);
      assert.equal(cobro.folio, String(c.folio).trim());
      assert.equal(cobro.org, o);
      assert.equal(cobro.estado, c.estadoPago);
    }
    // Una sola pantalla desde el 21-12-2026: «sin cobroId» = factura sin cobro.
    const ui = await leer('components/facturacion/tabs/CobrosMensuales.jsx');
    assert.match(ui, /x\.folio && !x\.cobroId/);
    assert.match(ui, /<RegistrarPagoCobro/);
  });

  test('columna «Servicio» y montos con IVA', async () => {
    const ui = await leer('components/facturacion/tabs/CobrosMensuales.jsx');
    assert.match(ui, /title="Mes del servicio que se cobra \(no la fecha de emisión ni de envío\)"/);
    assert.match(ui, /variosMeses && <th[^>]*>Periodo<\/th>/);
    assert.match(ui, /Pagado · falta <span[^>]*>c\/IVA</);
  });
});
