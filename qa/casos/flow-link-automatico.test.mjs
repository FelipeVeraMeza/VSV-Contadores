// ============================================================================
// PAGO POR LINK DE FLOW, APROBADO SOLO · 21-12-2026
// ----------------------------------------------------------------------------
// Felipe: «la conciliación de Flow automática, pero solo y siempre y cuando el
// cliente pague por el link». Reglas puras (src/lib/pagoPorEnlace.js) y el
// servicio contra la base real DENTRO de una transacción que se deshace al final
// (qa/ovArnes.mjs). Cada pasada se acota a los pagos de la prueba (`ids`): los
// pagos reales nunca quedan tomados mientras corre.
// Ver docs/bancos-flow-60-requerimientos.md (los números L y S son de ahí).
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { decidirPagoPorLink, facturasDelLink, esPagoPorLink, textoAutomatico } from '../../src/lib/pagoPorEnlace.js';

const leer = (r) => readFileSync(new URL(`../../${r}`, import.meta.url), 'utf8');
const F = (o) => ({ id: 'f1', folio: '100', estado: 'PENDIENTE_PAGO', saldo: 35700, esPrueba: false, fechaPago: null, conPagoLigado: false, ...o });
const P = (o) => ({ id: 'p1', origen: 'cobro', estado: 'pagado', revision: 'por_revisar', monto: 35700, fecha: '2026-12-10', cobroId: 'f1', ...o });
const mapa = (...fs) => new Map(fs.map((f) => [f.id, f]));

describe('Reglas: qué se aprueba solo', () => {
  test('L01 link de una factura por su saldo exacto: se aprueba', () => {
    const d = decidirPagoPorLink(P(), mapa(F()));
    assert.equal(d.accion, 'aprobar');
    assert.deepEqual(d.aplicaciones, [{ cobroId: 'f1', monto: 35700 }]);
  });
  test('L02 $1 de diferencia (redondeo del IVA) también; $2 ya no', () => {
    assert.equal(decidirPagoPorLink(P({ monto: 35699 }), mapa(F())).accion, 'aprobar');
    assert.equal(decidirPagoPorLink(P({ monto: 35701 }), mapa(F())).accion, 'aprobar');
    assert.equal(decidirPagoPorLink(P({ monto: 35698 }), mapa(F())).accion, 'revisar');
  });
  test('L03 paga menos (abono parcial) o más (sobra): queda para revisar con el motivo', () => {
    const menos = decidirPagoPorLink(P({ monto: 20000 }), mapa(F()));
    assert.equal(menos.accion, 'revisar'); assert.match(menos.motivo, /abono parcial/);
    const mas = decidirPagoPorLink(P({ monto: 50000 }), mapa(F()));
    assert.equal(mas.accion, 'revisar'); assert.match(mas.motivo, /sobran \$14\.300/);
  });
  test('L04 nunca solo: botón de la web, tarjeta inscrita, WhatsApp, venta manual, oficina virtual, renta', () => {
    for (const origen of ['historico', 'tarjeta', 'whatsapp', 'manual', 'oficina_virtual', 'renta']) {
      assert.equal(decidirPagoPorLink(P({ origen }), mapa(F())).accion, 'no_aplica', origen);
    }
    assert.equal(esPagoPorLink(P({ cobroId: null })), false, 'link sin factura');
  });
  test('L05 solo lo pagado y sin revisar', () => {
    assert.equal(decidirPagoPorLink(P({ estado: 'pendiente' }), mapa(F())).accion, 'no_aplica');
    assert.equal(decidirPagoPorLink(P({ estado: 'anulado' }), mapa(F())).accion, 'no_aplica');
    assert.equal(decidirPagoPorLink(P({ revision: 'aprobado' }), mapa(F())).accion, 'no_aplica');
    assert.equal(decidirPagoPorLink(P({ revision: 'descartado' }), mapa(F())).accion, 'no_aplica');
  });
  test('L06 factura anulada (nota de crédito): no; dice devolver o dejar a favor', () => {
    const d = decidirPagoPorLink(P(), mapa(F({ estado: 'ANULADA' })));
    assert.equal(d.accion, 'revisar'); assert.match(d.motivo, /devuelve el pago o déjalo como saldo a favor/);
  });
  test('L07 cobro de prueba o factura que ya no existe: no', () => {
    assert.equal(decidirPagoPorLink(P(), mapa(F({ esPrueba: true }))).accion, 'revisar');
    assert.match(decidirPagoPorLink(P(), new Map()).motivo, /ya no existe/);
    assert.equal(decidirPagoPorLink(P(), mapa(F({ estado: 'POR_EMITIR' }))).accion, 'revisar');
  });
  test('L08 ya pagada a mano el mismo día o después del pago por link: se liga sin cambiarla', () => {
    for (const fechaPago of ['2026-12-09', '2026-12-10', '2026-12-14', '2026-12-25']) {
      const d = decidirPagoPorLink(P(), mapa(F({ estado: 'PAGADA', saldo: 0, fechaPago })));
      assert.equal(d.accion, 'ligar', fechaPago);
    }
  });
  test('L09 ya pagada ANTES del pago por link (más de 1 día): posible pago doble, no se liga solo', () => {
    const d = decidirPagoPorLink(P(), mapa(F({ estado: 'PAGADA', saldo: 0, fechaPago: '2026-12-01' })));
    assert.equal(d.accion, 'revisar'); assert.match(d.motivo, /posible pago doble/);
    assert.equal(decidirPagoPorLink(P(), mapa(F({ estado: 'PAGADA', saldo: 0, fechaPago: '2027-01-30' }))).accion, 'revisar', 'marcada mucho después');
  });
  test('L10 ya pagada y con otro pago ligado: posible pago doble', () => {
    const d = decidirPagoPorLink(P(), mapa(F({ estado: 'PAGADA', saldo: 0, fechaPago: '2026-12-10', conPagoLigado: true })));
    assert.equal(d.accion, 'revisar'); assert.match(d.motivo, /posible pago doble/);
  });
  test('L11 un link por varias facturas: se aprueba si el monto es la suma de los saldos', () => {
    const p = P({ cobroId: null, detalle: { cobros: ['f1', 'f2'] }, monto: 71400 });
    const d = decidirPagoPorLink(p, mapa(F(), F({ id: 'f2', folio: '101' })));
    assert.equal(d.accion, 'aprobar');
    assert.deepEqual(d.aplicaciones.map((a) => a.monto), [35700, 35700]);
    assert.deepEqual(facturasDelLink(p), ['f1', 'f2']);
  });
  test('L12 varias facturas con una ya pagada, o suma distinta: no', () => {
    const p = P({ cobroId: null, detalle: { cobros: ['f1', 'f2'] }, monto: 71400 });
    assert.equal(decidirPagoPorLink(p, mapa(F(), F({ id: 'f2', estado: 'PAGADA', saldo: 0 }))).accion, 'revisar');
    assert.equal(decidirPagoPorLink({ ...p, monto: 60000 }, mapa(F(), F({ id: 'f2' }))).accion, 'revisar');
  });
  test('L13 lo que dice la bandeja', () => {
    assert.match(textoAutomatico(decidirPagoPorLink(P({ monto: 1000 }), mapa(F()))), /^No se aprobó solo: /);
    assert.match(textoAutomatico(decidirPagoPorLink(P(), mapa(F())), { activo: false }), /apagada/);
    assert.equal(textoAutomatico(decidirPagoPorLink(P({ origen: 'historico' }), mapa(F()))), null);
  });
});

describe('Conexiones (lectura del código)', () => {
  test('S09 el aviso de Flow, la vuelta del cliente y «Traer pagos» pasan por la aprobación automática', () => {
    const c = leer('src/controllers/flow.controllers.js');
    assert.match(c, /pago\?\.origen === 'cobro'[\s\S]{0,400}aplicarPagosPorLink\(\{ organizacionId: pago\.organizacion_id, ids: \[pago\.id\]/);
    assert.match(c, /pf\.sincronizar\(\{ organizacionId: org\(req\), desde, hasta \}\)[\s\S]{0,300}aplicarPagosPorLink/);
    assert.equal((c.match(/avisarSiRevirtio\(/g) || []).length, 2, 'aviso de pago revertido en el aviso y en la vuelta');
  });
  test('S10 la pasada de 30 minutos solo hace el paso nuevo con la sincronización real', async () => {
    const { pasadaFlow } = await import('../../src/utils/sincronizacionFlow.js');
    let llamado = 0;
    const deps = { configurado: () => true, organizacion: async () => 'org-falsa', hoy: () => '2026-12-21', bitacora: () => async () => {}, sincronizar: async () => ({ leidos: 0, nuevos: 0, pagados: 0 }) };
    await pasadaFlow(deps);
    assert.equal(llamado, 0);
    const r = await pasadaFlow({ ...deps, despues: async () => { llamado++; return { automaticos: 2 }; } });
    assert.equal(llamado, 1); assert.equal(r.automaticos, 2);
    assert.match(leer('src/utils/sincronizacionFlow.js'), /despues = sincronizar === pf\.sincronizar \? despuesDeTraer : null/);
  });
});

// ---------------------------------------------------------------------------
// Con la base, en una transacción que se deshace
// ---------------------------------------------------------------------------
const ORG = 'e5815fad-7ecb-4903-a28c-0c2188583e24';
const marca = `QA-LINK-${Date.now().toString(36)}`;
const correoEmpresa = `qa-link-${Date.now().toString(36)}@ejemplo.invalid`;
let pool; let pf; let auto; let salud; let tx; let empresaId;

const nuevoCobro = async ({ neto = 30000, estado = 'PENDIENTE_PAGO', fechaPago = null, medio = null } = {}) => {
  const folio = String(880000 + Math.floor(Math.random() * 99999));
  const { rows: [c] } = await pool.query(
    `INSERT INTO cobro_mensual (organizacion_id, empresa_id, periodo, monto_esperado, monto_facturado, folio, tipo_dte,
                                estado, fecha_emision, fecha_vencimiento, fecha_pago, medio_pago)
     VALUES ($1, $2, '2026-11-01', $3, $3, $4, '33', $5, '2026-12-01', '2026-12-05', $6::timestamptz, $7) RETURNING id`,
    [ORG, empresaId, neto, folio, estado, fechaPago, medio]);
  return { id: c.id, folio };
};
const nuevoPago = async ({ monto = 35700, cobroId = null, origen = 'cobro', estado = 'pagado', detalle = null, pagador = correoEmpresa, dia = '2026-12-10' } = {}) => {
  const { rows: [p] } = await pool.query(
    `INSERT INTO pago_flow (organizacion_id, commerce_order, origen, cobro_id, asunto, monto, estado, medio, pagador, email, fecha_pago, detalle)
     VALUES ($1, $2, $3, $4, 'QA link', $5, $6, 'Webpay Mall', $7, $7, ($8 || ' 12:00-03')::timestamptz, $9::jsonb) RETURNING id`,
    [ORG, `${marca}-${randomUUID().slice(0, 8)}`, origen, cobroId, monto, estado, pagador, dia, detalle ? JSON.stringify(detalle) : null]);
  return p.id;
};
const cobro = async (id) => (await pool.query('SELECT estado, medio_pago, pago_registrado_nombre FROM cobro_mensual WHERE id = $1', [id])).rows[0];
const pago = async (id) => (await pool.query('SELECT revision, revisado_nombre, nota_revision FROM pago_flow WHERE id = $1', [id])).rows[0];
const conc = async (id) => (await pool.query('SELECT via, confianza, aprobado_nombre, marco_pagada FROM conciliacion_pago WHERE pago_flow_id = $1', [id])).rows;
const aplicar = (ids, deps) => auto.aplicarPagosPorLink({ organizacionId: ORG, ids, origen: 'prueba' }, { bitacora: async () => {}, ...deps });

describe('Servicio contra la base (se deshace al final)', () => {
  before(async () => {
    ({ pool } = await import('../../src/database/db.js'));
    const { abrirTransaccion } = await import('../ovArnes.mjs');
    tx = await abrirTransaccion();
    pf = await import('../../src/services/flow/pagosFlow.js');
    auto = await import('../../src/services/flow/pagoPorEnlace.js');
    salud = await import('../../src/services/bancos/salud.js');
    const { rows: [e] } = await pool.query(
      'INSERT INTO empresa (razon_social, organizacion_id, email_corporativo) VALUES ($1, $2, $3) RETURNING id', [`EMPRESA ${marca}`, ORG, correoEmpresa]);
    empresaId = e.id;
  });
  after(async () => { await tx?.cerrar(); });

  test('S01 pago por link exacto: factura PAGADA, firmada «Sistema · pago por link de Flow», vía orden', async () => {
    const c = await nuevoCobro();
    const id = await nuevoPago({ cobroId: c.id });
    const r = await aplicar([id]);
    assert.equal(r.aprobados.length, 1, JSON.stringify(r));
    const f = await cobro(c.id);
    assert.equal(f.estado, 'PAGADA'); assert.equal(f.medio_pago, 'flow'); assert.equal(f.pago_registrado_nombre, auto.FIRMA);
    const p = await pago(id);
    assert.equal(p.revision, 'aprobado'); assert.equal(p.revisado_nombre, auto.FIRMA);
    assert.deepEqual((await conc(id)).map((x) => [x.via, x.confianza, x.aprobado_nombre, x.marco_pagada]), [['orden', 'exacta', auto.FIRMA, true]]);
    const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
    assert.ok((await auto.automaticosDelDia(ORG, hoy)).n >= 1);
    const rec = await auto.automaticosRecientes(ORG);
    assert.ok(rec.lista.some((x) => x.id === id && x.folios === c.folio && x.vigente));
  });

  test('S02 dos veces: la segunda no hace nada', async () => {
    const c = await nuevoCobro();
    const id = await nuevoPago({ cobroId: c.id });
    await aplicar([id]);
    const r = await aplicar([id]);
    assert.equal(r.revisados, 0); assert.equal(r.aprobados.length, 0);
    assert.equal((await conc(id)).length, 1);
  });

  test('S03 abono parcial: queda «por revisar» con el motivo, la factura sigue pendiente', async () => {
    const c = await nuevoCobro();
    const id = await nuevoPago({ cobroId: c.id, monto: 20000 });
    const r = await aplicar([id]);
    assert.equal(r.aprobados.length, 0); assert.match(r.quedan[0].motivo, /abono parcial/);
    assert.equal((await cobro(c.id)).estado, 'PENDIENTE_PAGO'); assert.equal((await pago(id)).revision, 'por_revisar');
  });

  test('S04 con el interruptor apagado no aprueba nada', async () => {
    const c = await nuevoCobro();
    const id = await nuevoPago({ cobroId: c.id });
    const r = await aplicar([id], { leerConfig: async () => ({ flowAutoEnlace: false }) });
    assert.equal(r.activo, false); assert.equal((await cobro(c.id)).estado, 'PENDIENTE_PAGO');
  });

  test('S05 deshacer uno aprobado solo: vuelve a pendiente y la pasada ya no lo aprueba de nuevo', async () => {
    const c = await nuevoCobro();
    const id = await nuevoPago({ cobroId: c.id });
    await aplicar([id]);
    await pf.deshacer({ organizacionId: ORG, origen: 'flow', id });
    assert.equal((await cobro(c.id)).estado, 'PENDIENTE_PAGO');
    assert.equal((await pago(id)).nota_revision, pf.NOTA_DESHECHO);
    const r = await aplicar([id]);
    assert.equal(r.revisados, 0, 'se aprobó solo otra vez');
    assert.equal((await cobro(c.id)).estado, 'PENDIENTE_PAGO');
  });

  test('S06 factura anotada pagada a mano el día después del pago por link: se liga sin cambiarla', async () => {
    const c = await nuevoCobro({ estado: 'PAGADA', fechaPago: '2026-12-11 12:00-03', medio: 'transferencia' });
    const id = await nuevoPago({ cobroId: c.id });
    const r = await aplicar([id]);
    assert.equal(r.ligados.length, 1, JSON.stringify(r));
    assert.equal((await cobro(c.id)).medio_pago, 'transferencia', 'la factura no se cambia');
    assert.deepEqual((await conc(id)).map((x) => [x.confianza, x.marco_pagada]), [['registrado', false]]);
  });

  test('S07 un pago del botón de la web por el mismo monto NO se aprueba solo', async () => {
    await nuevoCobro();
    const id = await nuevoPago({ origen: 'historico' });
    const r = await aplicar([id]);
    assert.equal(r.revisados, 0); assert.equal((await pago(id)).revision, 'por_revisar');
  });

  test('S08 link de varias facturas: las dos quedan pagadas', async () => {
    const a = await nuevoCobro(); const b = await nuevoCobro({ neto: 10000 });
    const id = await nuevoPago({ monto: 35700 + 11900, detalle: { cobros: [a.id, b.id], folios: [a.folio, b.folio] } });
    const r = await aplicar([id]);
    assert.equal(r.aprobados.length, 1, JSON.stringify(r));
    assert.equal((await cobro(a.id)).estado, 'PAGADA'); assert.equal((await cobro(b.id)).estado, 'PAGADA');
  });

  test('S11 la bandeja dice por qué no se aprobó solo y no ofrece la factura reservada a otro pago', async () => {
    const c = await nuevoCobro();
    const link = await nuevoPago({ cobroId: c.id, monto: 1000 });   // no calza: queda en la bandeja
    const web = await nuevoPago({ origen: 'historico', monto: 35700, dia: '2026-12-12' });
    const { items } = await pf.bandeja(ORG);
    const l = items.find((x) => x.id === link);
    assert.equal(l.automatico.accion, 'revisar'); assert.match(l.automatico.texto, /^No se aprobó solo: /);
    const w = items.find((x) => x.id === web);
    assert.ok(!w.propuesta.aplicaciones.some((a) => a.cobroId === c.id), 'la factura pagada por link se propuso para otro pago');
  });

  test('S11b dos pagos por link a la misma factura (pago doble): los dos siguen viendo su factura', async () => {
    const c = await nuevoCobro();
    const p1 = await nuevoPago({ cobroId: c.id, monto: 1000 });
    const p2 = await nuevoPago({ cobroId: c.id, monto: 1000 });
    const { items } = await pf.bandeja(ORG);
    for (const id of [p1, p2]) {
      const it = items.find((x) => x.id === id);
      assert.ok(it.propuesta.aplicaciones.some((a) => a.cobroId === c.id), `el pago ${id} perdió su factura`);
    }
  });

  test('S12 Flow revierte un pago ya aprobado: lo marca y avisa; la revisión lo lista', async () => {
    const c = await nuevoCobro();
    const id = await nuevoPago({ cobroId: c.id });
    await aplicar([id]);
    const { rows: [o] } = await pool.query('SELECT commerce_order FROM pago_flow WHERE id = $1', [id]);
    const r = await pf.registrarDesdeFlow({ commerceOrder: o.commerce_order, estado: 'anulado', monto: 35700 }, { organizacionId: ORG });
    assert.equal(r.revertido, true);
    const avisos = [];
    assert.equal(await auto.avisarReversion(r.pago, { avisar: async (q, d) => avisos.push(d), administradores: async () => ['x'] }), true);
    assert.match(avisos[0].titulo, /revirtió/); assert.match(avisos[0].descripcion, new RegExp(c.folio));
    const s = await salud.saludConciliacion(ORG);
    assert.ok(s.grupos.find((g) => g.clave === 'revertidos').lista.some((x) => x.id === id));
  });

  test('S13 revisión: pagada «por Flow» sin pago, y pago aplicado a una factura anulada', async () => {
    const sin = await nuevoCobro({ estado: 'PAGADA', fechaPago: new Date().toISOString(), medio: 'flow' });
    const c = await nuevoCobro();
    const id = await nuevoPago({ cobroId: c.id });
    await aplicar([id]);
    await pool.query("UPDATE cobro_mensual SET estado = 'ANULADA' WHERE id = $1", [c.id]);
    const s = await salud.saludConciliacion(ORG);
    assert.ok(s.grupos.find((g) => g.clave === 'sinRespaldo').lista.some((x) => x.id === sin.id));
    assert.ok(s.grupos.find((g) => g.clave === 'reabiertas').lista.some((x) => x.id === c.id));
    assert.equal(typeof s.contadores.porRevisarViejos.flow.n, 'number');
  });

  test('S14 el correo con que se pagó por Flow queda aprendido para la próxima', async () => {
    const c = await nuevoCobro();
    const nuevo = `otro-${marca.toLowerCase()}@ejemplo.invalid`;
    const id = await nuevoPago({ origen: 'historico', pagador: nuevo });
    await pf.aprobar({ organizacionId: ORG, usuario: { id: null, nombre: 'QA' }, origen: 'flow', id, aplicaciones: [{ cobroId: c.id, monto: 35700 }], via: 'manual' });
    const correos = await pf.correosPorEmpresa(ORG);
    assert.ok(correos.get(nuevo)?.has(empresaId), 'no aprendió el correo');
  });

  test('S15 el interruptor: sin la columna no se puede apagar (lo dice); con ella, se guarda', async () => {
    const { guardarConfig, hayInterruptorFlow, leerConfig } = await import('../../src/services/bancos/comun.js');
    if (!await hayInterruptorFlow()) {
      await assert.rejects(guardarConfig(ORG, { nombre: 'QA' }, { flowAutoEnlace: false }), /falta aplicar la migración 2026-12-21_flow_link_automatico/);
      assert.equal((await leerConfig(ORG)).flowAutoEnlace, true, 'sin la columna sigue prendido');
    } else {
      await guardarConfig(ORG, { nombre: 'QA' }, { flowAutoEnlace: false });
      assert.equal((await leerConfig(ORG)).flowAutoEnlace, false);
      await guardarConfig(ORG, { nombre: 'QA' }, { flowAutoEnlace: true });
      assert.equal((await leerConfig(ORG)).flowAutoEnlace, true);
    }
    await assert.rejects(guardarConfig(ORG, { nombre: 'QA' }, { flowAutoEnlace: 'no' }), /sí o no/);
  });

  test('S16 conciliación del mes: lista para cerrar, avance, Flow del mes y cortes', async () => {
    const { estadoDelMes } = await import('../../src/services/bancos/cierre.js');
    const { rows: [cuenta] } = await pool.query(
      'SELECT cb.* FROM cuenta_bancaria cb JOIN empresa e ON e.id = cb.empresa_id WHERE e.es_principal AND e.organizacion_id = $1 LIMIT 1', [ORG]);
    if (!cuenta) return;
    const m = await estadoDelMes(cuenta, '2026-12');
    assert.ok(Array.isArray(m.lista) && m.lista.length >= 4);
    assert.equal(m.listo, m.lista.every((x) => x.ok));
    assert.ok(m.avance.entradas.total >= m.avance.entradas.explicadas);
    assert.ok(m.avance.salidas.total >= m.avance.salidas.conCategoria);
    assert.equal(typeof m.flow.pagos, 'number');
    assert.ok(Array.isArray(m.cortes));
  });
});
