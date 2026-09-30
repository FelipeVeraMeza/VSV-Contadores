// ============================================================================
// CRM: LO QUE SE DEBE, EL TRAMO Y EL F29 · 30-09-2026
// ----------------------------------------------------------------------------
//   · «No pagó $10.000» a quien debía $11.900 vencidos MÁS $11.900 de la factura
//     del mes: neto, y sin la del mes. «Pend. pago» en ámbar a facturas de ayer.
//   · «Precio descalzado 33»: el tramo se medía con las ventas de la ficha, que
//     no calzaban con la planilla en 29 de 33 casos. La oficina mide con la
//     FACTURACIÓN TOTAL (compras + ventas).
//   · «F29 DECLARADO» sin mes: en octubre seguiría diciendo declarado.
//   · «Agosto: sin facturar» en rojo a clientes facturados este mes.
// ============================================================================
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pool, cerrar } from '../arnes.mjs';
import { getClientesCRM } from '../../src/controllers/clientes.controllers.js';
import { saldoDeCobro } from '../../src/lib/montosCobro.js';
import { estadoF29, periodoF29QueToca } from '../../src/lib/f29Periodo.js';

after(cerrar);

const leer = (r) => readFile(new URL(`../../src/${r}`, import.meta.url), 'utf8');
const org = async () => (await pool.query(
  `SELECT organizacion_id FROM empresa WHERE organizacion_id IS NOT NULL
    GROUP BY 1 ORDER BY COUNT(*) DESC LIMIT 1`)).rows[0].organizacion_id;
let cache = null;
const clientes = async () => {
  if (cache) return cache;
  let d; const o = await org();
  await getClientesCRM({ user: { rol: 'Administrador', organizacionId: o }, query: {} },
    { json: (x) => { d = x; }, status: () => ({ json: (x) => { d = x; } }) });
  cache = d.clients;
  return cache;
};

describe('Lo que se debe, con IVA', () => {
  test('el SQL del CRM calcula igual que saldoDeCobro, vencido y en plazo por separado', async () => {
    const lista = (await clientes()).filter(c => c.activo !== false);
    const { rows } = await pool.query(
      `SELECT cm.empresa_id::text emp, cm.estado, cm.tipo_dte, cm.monto_esperado, cm.monto_facturado, cm.monto_anulado,
              (cm.fecha_vencimiento < CURRENT_DATE) vencida,
              COALESCE((SELECT SUM(a.monto) FROM cobro_abono a WHERE a.cobro_id = cm.id), 0) pagado
         FROM cobro_mensual cm WHERE cm.estado = 'PENDIENTE_PAGO'`);
    const esp = {};
    for (const r of rows) {
      const f = saldoDeCobro({ montoEsperado: Number(r.monto_esperado),
        montoFacturado: r.monto_facturado === null ? null : Number(r.monto_facturado),
        montoAnulado: Number(r.monto_anulado) || 0, tipoDte: r.tipo_dte, estado: r.estado, montoPagado: Number(r.pagado) }).falta;
      const e = (esp[r.emp] ||= { v: 0, p: 0 });
      if (r.vencida) e.v += f; else e.p += f;
    }
    let revisados = 0;
    for (const c of lista) {
      const e = esp[String(c.id)] || { v: 0, p: 0 };
      assert.equal(c.faltaVencida, Math.round(e.v), `${c.razonSocial}: vencido`);
      assert.equal(c.faltaEnPlazo, Math.round(e.p), `${c.razonSocial}: en plazo`);
      revisados++;
    }
    assert.ok(revisados > 50);
  });

  test('la etiqueta dice «Por cobrar» / «Vencida», no «Pend. pago» / «No pagó»', async () => {
    const ui = await leer('components/crm/views/CrmTableList.jsx');
    assert.doesNotMatch(ui, /label: `No pagó/);
    assert.doesNotMatch(ui, /label: `Pend\. pago/);
    assert.match(ui, /label: `Vencida \$\{fmt\(vencida\)\}\$\{enPlazo > 0 \? ` \+ \$\{fmt\(enPlazo\)\} en plazo` : ''\}`/);
    assert.match(ui, /label: `Por cobrar \$\{fmt\(enPlazo\)\}`/);
  });

  test('el mes pasado sin factura no es alarma si este mes ya se facturó', async () => {
    const ui = await leer('components/crm/views/CrmTableList.jsx');
    assert.match(ui, /client\.cobroActual && !\['POR_EMITIR', 'ANULADA'\]\.includes\(client\.cobroActual\)/);
  });
});

describe('Tramo de precio', () => {
  test('se mide con la facturación total de la ficha (la de la planilla)', async () => {
    const ctrl = await leer('controllers/clientes.controllers.js');
    assert.match(ctrl, /COALESCE\(e\.facturacion_total, e\.ventas_mensuales\) >= t\.tramo_min/);
    const drawer = await leer('components/crm/modals/ClientDetailDrawer.jsx');
    assert.match(drawer, /formData\.facturacion_total !== null && formData\.facturacion_total !== undefined/);
  });

  test('cada tramo sugerido corresponde a la facturación cargada', async () => {
    const lista = (await clientes()).filter(c => c.activo !== false && c.facturacion_total !== null && c.precioSugerido !== null);
    assert.ok(lista.length > 50, 'casi ninguna ficha tiene facturación cargada');
    const { rows: tramos } = await pool.query(
      `SELECT e.id::text id, t.precio_neto::int p FROM empresa e JOIN plan_precio_tramo t ON t.plan_id = e.plan_id AND t.activo
        WHERE e.facturacion_total >= t.tramo_min AND e.facturacion_total < t.tramo_max`);
    const porId = Object.fromEntries(tramos.map(t => [t.id, t.p]));
    for (const c of lista) assert.equal(c.precioSugerido, porId[String(c.id)], c.razonSocial);
  });
});

describe('F29 con período', () => {
  test('toca declarar el mes anterior', () => {
    assert.equal(periodoF29QueToca(new Date('2026-10-15T15:00:00Z')), '2026-09');
    assert.equal(periodoF29QueToca(new Date('2026-01-10T15:00:00Z')), '2025-12');
  });

  test('un «declarado» de un mes viejo se muestra pendiente del mes que toca', () => {
    const oct = new Date('2026-10-02T15:00:00Z');
    assert.deepEqual(estadoF29({ estado_f29: 'DECLARADO', f29Periodo: '2026-08' }, oct),
      { estado: 'PENDIENTE', periodo: '2026-09', viejo: true });
    assert.deepEqual(estadoF29({ estado_f29: 'DECLARADO', f29Periodo: '2026-09' }, oct),
      { estado: 'DECLARADO', periodo: '2026-09', viejo: false });
  });

  test('al cambiar el estado se guarda el período, y la lista lo trae', async () => {
    const ctrl = await leer('controllers/clientes.controllers.js');
    // 30-09-2026: CASE en vez de COALESCE — el mes solo se mueve si el estado
    // cambia o si la pantalla manda el período (ver crm-ficha-guardado).
    assert.match(ctrl, /if \(b\.estadoFormulario !== undefined\) \{[\s\S]{0,400}estado_f29_periodo = CASE/);
    const conPer = (await clientes()).filter(c => c.f29Periodo);
    assert.ok(conPer.length > 50);
    for (const c of conPer) assert.match(c.f29Periodo, /^\d{4}-\d{2}$/);
  });

  test('la lista y los contadores usan la misma regla', async () => {
    const lista = await leer('components/crm/views/CrmTableList.jsx');
    const crm = await leer('components/CRM.jsx');
    assert.match(lista, /const f29 = estadoF29\(client\)/);
    assert.match(crm, /f29Pendientes: clientesEnVista\.filter\(c => estadoF29\(c\)\.estado === 'PENDIENTE'\)/);
  });
});
