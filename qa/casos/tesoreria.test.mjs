// ============================================================================
// TESORERÍA CON BASE DE DATOS: las mejoras de Bancos · 05-12-2026
// ----------------------------------------------------------------------------
// Todo lo que escribe corre contra un Postgres en memoria con la estructura real
// (qa/fixtures/esquema-bancos.sql). Ni producción, ni el banco, ni Flow, ni el
// correo se tocan. P = a favor · C = en contra.
// ============================================================================
import { abrirPostgres, ORG, OTRA_ORG } from '../rentaPostgres.mjs';
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const FIRMA = id(1); const PERRO = id(2); const VISION = id(3); const CLIENTE_A = id(4); const AJENA = id(5); const BAJA = id(6);
const CTA = id(50); const CTA_A = id(51); const USR = id(90);
const usuario = { id: USR, nombre: 'QA' };
const lanza = (p, re, status) => assert.rejects(p, (e) => { assert.match(e.message, re); if (status) assert.equal(e.status, status); return true; });
const hace = (d) => new Date(Date.now() - d * 864e5).toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });

let pg; let pf; let pagadores; let egresos; let cierre; let conc; let comun; let caja; let avisos; let bancos;
let n = 1000;
const mov = async ({ fecha = hace(20), descripcion, abono = 0, cargo = 0, saldo = 0, documento = '0', empresa = FIRMA, cuenta = CTA, oficina = 'OF CENTRA' }) => {
  const i = id(n++);
  await pg.sql(`INSERT INTO movimientos_bancarios (id, empresa_id, cuenta_id, banco, fecha, descripcion, documento, abono, cargo, saldo, oficina)
                VALUES ($1,$2,$3,'BCI',$4,$5,$6,$7,$8,$9,$10)`, [i, empresa, cuenta, fecha, descripcion, documento, abono, cargo, saldo, oficina]);
  return i;
};
const cobro = async (empresa, neto, folio, estado = 'PENDIENTE_PAGO') => {
  const i = id(n++);
  await pg.sql(`INSERT INTO cobro_mensual (id, organizacion_id, empresa_id, periodo, monto_esperado, monto_facturado, folio, tipo_dte, estado, fecha_emision, fecha_vencimiento)
                VALUES ($1,$2,$3,$4,$5,$5,$6,'33',$7,$8,$9)`, [i, ORG, empresa, `20${10 + (n % 80)}-11-01`, neto, folio, estado, `${hace(40)}T12:00:00Z`, hace(10)]);
  return i;
};
const uno = async (q, p) => (await pg.sql(q, p))[0];
const item = async (i) => (await pf.bandeja(ORG)).items.find((x) => x.id === i);

before(async () => {
  pg = await abrirPostgres({ esquema: './fixtures/esquema-bancos.sql', migraciones: ['../src/DatabaseThings/migrations/2026-12-05_tesoreria.sql'] });
  process.env.RUT_EMPRESA_EMISORA = '78306207-0';
  const { generateHash } = await import('../../src/utils/crypto.js');
  const { cleanRut } = await import('../../src/lib/rut.js');
  const emp = (i, org, nombre, { principal = false, rut = i, activo = true } = {}) => pg.sql(
    'INSERT INTO empresa (id, organizacion_id, razon_social, rut_encrypted, rut_hash, es_principal, activo) VALUES ($1,$2,$3,$4,$5,$6,$7)',
    [i, org, nombre, 'x', generateHash(cleanRut(rut)), principal, activo]);
  await emp(FIRMA, ORG, 'Firma QA', { principal: true, rut: '78306207-0' });
  await emp(PERRO, ORG, 'INVERSIONES MUNDO CANINO SPA');
  await emp(VISION, ORG, 'VISION ARTE CONSTRUCTORA SPA', { rut: '11446810-K' });
  await emp(CLIENTE_A, ORG, 'CLIENTE CON BANCO SPA');
  await emp(BAJA, ORG, 'RETIRADOS DEL SUR LTDA', { activo: false });
  await emp(AJENA, OTRA_ORG, 'INVERSIONES MAR AJENO SPA');
  await pg.sql(`INSERT INTO cuenta_bancaria (id, organizacion_id, empresa_id, banco, numero_cuenta, tipo)
                VALUES ($1,$2,$3,'BCI','70809538','corriente'), ($4,$2,$5,'BCI','111222333','corriente')`, [CTA, ORG, FIRMA, CTA_A, CLIENTE_A]);
  // Las columnas obligatorias de `usuario` cambian con el tiempo: se llenan todas.
  const cols = await pg.sql("SELECT column_name AS c FROM information_schema.columns WHERE table_name = 'usuario' AND is_nullable = 'NO' AND column_default IS NULL AND column_name NOT IN ('id', 'nombre', 'rol', 'organizacion_id', 'activo')");
  await pg.sql(`INSERT INTO usuario (id, organizacion_id, nombre, rol, activo${cols.map((c) => `, "${c.c}"`).join('')}) VALUES ($1, $2, 'QA', 'Administrador', true${cols.map(() => ", 'x'").join('')})`, [USR, ORG]);
  // El generador no copia los valores por defecto con funciones de extensiones.
  await pg.sql('ALTER TABLE movimientos_bancarios ALTER COLUMN id SET DEFAULT gen_random_uuid()');
  pf = await import('../../src/services/flow/pagosFlow.js');
  pagadores = await import('../../src/services/bancos/pagadores.js');
  egresos = await import('../../src/services/bancos/egresos.js');
  cierre = await import('../../src/services/bancos/cierre.js');
  conc = await import('../../src/services/bancos/conciliacionEmpresa.js');
  comun = await import('../../src/services/bancos/comun.js');
  caja = await import('../../src/services/bancos/caja.js');
  avisos = await import('../../src/services/bancos/avisos.js');
  bancos = await import('../../src/controllers/bancos.controllers.js');
});
after(() => pg?.cerrar());

describe('Reconocer al pagador', () => {
  test('P · la transferencia con nombre propone la factura de ese cliente y lo recuerda', async () => {
    const c = await cobro(PERRO, 90000, '1665');
    await cobro(VISION, 90000, '1666');                      // mismo monto, otro cliente
    const m = await mov({ descripcion: 'TRANSFER DE INVERSIONES M', abono: 107100 });
    const it = await item(m);
    assert.equal(it.propuesta.confianza, 'alta');
    assert.deepEqual(it.propuesta.aplicaciones.map((a) => a.cobroId), [c]);
    const r = await pf.aprobar({ organizacionId: ORG, usuario, origen: 'banco', id: m, aplicaciones: [{ cobroId: c, monto: 107100 }] });
    assert.equal(r.aplicado[0].pagada, true);
    assert.equal(r.glosa, undefined, 'no sale nada interno en la respuesta');
    assert.equal((await uno('SELECT empresa_id FROM pagador_conocido WHERE llave = $1', ['INVERSIONES M'])).empresa_id, PERRO);
    await pf.deshacer({ organizacionId: ORG, origen: 'banco', id: m });
    assert.equal((await uno('SELECT estado FROM cobro_mensual WHERE id = $1', [c])).estado, 'PENDIENTE_PAGO');
    await pf.descartar({ organizacionId: ORG, usuario, origen: 'banco', id: m, nota: 'fin de la prueba' });
  });
  test('P · el RUT de la glosa identifica aunque el nombre no calce', async () => {
    assert.equal((await item(await mov({ descripcion: 'Abono Terceros 11446810-K N.PAREDES MEDI', abono: 107100 }))).pagadorBanco.via, 'rut');
  });
  test('C · sin nombre todavía: espera, aunque el monto calce con una sola factura', async () => {
    await cobro(BAJA, 11111, '1700');
    const it = await item(await mov({ descripcion: 'Abono Trf Desde Otro Banco en Linea', abono: 13222, oficina: 'En línea' }));
    assert.equal(it.propuesta.aplicaciones.length, 0);
    assert.equal(it.avisosBanco[0].texto, 'Espera el nombre');
  });
  test('C · un serial del banco no se lee como folio', async () => {
    await cobro(PERRO, 50000, '1117');
    const it = await item(await mov({ descripcion: 'TRANSFER DE ALGUIEN NUEVO', documento: '1117', abono: 59500 }));
    assert.ok(!/menciona el N°/.test(it.propuesta.motivo));
  });
  test('P · avisa pago doble y cliente de baja; con aviso no entra al lote', async () => {
    await cobro(BAJA, 20000, '1701');
    const a = await mov({ descripcion: 'TRANSFER DE RETIRADOS DEL', abono: 23800 });
    await mov({ descripcion: 'TRANSFER DE RETIRADOS DEL', abono: 23800, fecha: hace(19) });
    const it = await item(a);
    const textos = it.avisosBanco.map((x) => x.texto);
    assert.ok(textos.includes('Posible pago doble') && textos.includes('Cliente de baja'), textos.join());
    assert.equal(it.anteriores.length, 1);
    assert.equal((await pf.aprobarEnBloque({ organizacionId: ORG, usuario, ids: [a] })).aprobados, 0);
  });
  test('P · Flow: dos pagos iguales seguidos no van en bloque; y solo se aprueban los ids pedidos', async () => {
    const pagoFlow = async (cobroId, pagador, monto, hora) => {
      const i = id(n++);
      await pg.sql(`INSERT INTO pago_flow (id, organizacion_id, commerce_order, origen, cobro_id, asunto, monto, estado, medio, pagador, fecha_pago, revision)
                    VALUES ($1,$2,$3,'cobro',$4,'QA',$5,'pagado','Webpay Mall',$6,$7,'por_revisar')`, [i, ORG, `QA-${i.slice(-6)}`, cobroId, monto, pagador, `${hace(5)}T${hora}:00Z`]);
      return i;
    };
    const estado = async (c) => (await uno('SELECT estado FROM cobro_mensual WHERE id = $1', [c])).estado;
    const c1 = await cobro(PERRO, 51000, '1790'); const c2 = await cobro(VISION, 52000, '1791'); const c3 = await cobro(VISION, 53000, '1792');
    const g1 = await pagoFlow(c1, 'doble@qa.cl', 60690, '13:54'); const g2 = await pagoFlow(c1, 'doble@qa.cl', 60690, '20:10');
    const visto = await pagoFlow(c2, 'uno@qa.cl', 61880, '14:00'); const oculto = await pagoFlow(c3, 'otro@qa.cl', 63070, '15:00');
    assert.equal((await item(g1)).propuesta.confianza, 'exacta');
    const r = await pf.aprobarEnBloque({ organizacionId: ORG, usuario, ids: [g1, g2, visto] });
    assert.deepEqual([r.aprobados, r.monto], [1, 61880]);
    assert.deepEqual([await estado(c1), await estado(c2), await estado(c3)], ['PENDIENTE_PAGO', 'PAGADA', 'PENDIENTE_PAGO']);
    await pf.deshacer({ organizacionId: ORG, origen: 'flow', id: visto });
    for (const i of [g1, g2, visto, oculto]) await pf.descartar({ organizacionId: ORG, usuario, origen: 'flow', id: i, nota: 'fin de la prueba' });
    await pg.sql("DELETE FROM cobro_mensual WHERE id = ANY($1::uuid[])", [[c1, c2, c3]]);
  });
  test('P · lo que sobra queda como saldo a favor; si ya se usó, no se puede deshacer', async () => {
    const c = await cobro(VISION, 10000, '1702');
    const m = await mov({ descripcion: 'TRANSFER DE VISION ARTE C', abono: 20000 });
    const r = await pf.aprobar({ organizacionId: ORG, usuario, origen: 'banco', id: m, aplicaciones: [{ cobroId: c, monto: 11900 }] });
    assert.equal(r.sobra, 8100);
    const f = await uno('SELECT id, monto::int AS monto, empresa_id FROM saldo_favor');
    assert.deepEqual([f.monto, f.empresa_id], [8100, VISION]);
    await pg.sql("UPDATE saldo_favor SET estado = 'aplicado' WHERE id = $1", [f.id]);
    await lanza(pf.deshacer({ organizacionId: ORG, origen: 'banco', id: m }), /ya se usó/, 409);
    await pg.sql("UPDATE saldo_favor SET estado = 'disponible' WHERE id = $1", [f.id]);
    await pf.deshacer({ organizacionId: ORG, origen: 'banco', id: m });
    assert.equal((await pg.sql('SELECT 1 FROM saldo_favor')).length, 0);
  });
  test('P · un pagador con dos empresas: propone el reparto si la suma es exacta', async () => {
    const a = await cobro(PERRO, 30000, '1710'); const b = await cobro(VISION, 41000, '1711');
    await pagadores.asignarPagador({ organizacionId: ORG, llave: 'M.DUENA DOS', empresaIds: [PERRO, VISION], usuario });
    const it = await item(await mov({ descripcion: 'TRANSFER DE M.DUENA DOS', abono: 35700 + 48790 }));
    assert.deepEqual(it.propuesta.aplicaciones.map((x) => x.cobroId).sort(), [a, b].sort());
  });
  test('C · no se puede asignar un pagador a una empresa de otra oficina', () =>
    lanza(pagadores.asignarPagador({ organizacionId: ORG, llave: 'X', empresaIds: [AJENA], usuario }), /no existe/, 404));
  test('P · la lista de pagadores sin cliente no incluye a Flow ni a los conocidos', async () => {
    const f = await mov({ descripcion: 'TRANSFER DE FLOW SPA', abono: 1000 });
    const l = (await pagadores.pagadoresSinCliente(ORG, FIRMA)).map((p) => p.llave);
    assert.ok(l.includes('ALGUIEN NUEVO') && !l.includes('FLOW SPA') && !l.includes('INVERSIONES M'), l.join());
    await pg.sql('DELETE FROM movimientos_bancarios WHERE id = $1', [f]);
  });
  test('P · no se le manda recordatorio a quien ya transfirió', async () => {
    const c = await cobro(CLIENTE_A, 77000, '1720');
    await mov({ descripcion: 'TRANSFER DE CLIENTE CON BA', abono: 91630 });
    assert.ok((await pf.cobrosConTransferencia(ORG)).has(c));
  });
  test('P · los depósitos de Flow se ligan solos, sin marcar facturas', async () => {
    for (const [i, monto, com, imp] of [['a', 35700, 1139, 216], ['b', 107100, 3416, 649]]) {
      await pg.sql(`INSERT INTO pago_flow (organizacion_id, commerce_order, origen, asunto, monto, estado, comision, impuesto, neto, fecha_pago, fecha_deposito, revision)
                    VALUES ($1,$2,'manual','x',$3,'pagado',$4,$5,$6,$7,$8,'por_revisar')`, [ORG, `QA${i}`, monto, com, imp, monto - com - imp, `${hace(12)}T15:00:00Z`, hace(10)]);
    }
    const m = await mov({ descripcion: 'TRANSFER DE FLOW SPA', abono: 137380, fecha: hace(10) });
    const r = await pf.ligarDepositos({ organizacionId: ORG });
    assert.deepEqual([r.depositos, r.pagos], [1, 2]);
    assert.equal((await uno('SELECT estado FROM movimientos_bancarios WHERE id = $1', [m])).estado, 'CONCILIADO');
    assert.equal((await pg.sql("SELECT 1 FROM pago_flow WHERE revision = 'aprobado'")).length, 0);
  });
});

describe('Asientos y egresos', () => {
  test('P · con el asiento automático todo cuadra, y deshacer o reclasificar no deja sobras', async () => {
    await comun.guardarConfig(ORG, usuario, { asientoAutomatico: true });
    const c = await cobro(PERRO, 12345, '1730');
    const m = await mov({ descripcion: 'TRANSFER DE INVERSIONES M', abono: 14691 });
    await pf.aprobar({ organizacionId: ORG, usuario, origen: 'banco', id: m, aplicaciones: [{ cobroId: c, monto: 14691 }] });
    const g = await mov({ descripcion: 'COMISION UNICA POR PLAN', cargo: 6140 });
    await egresos.clasificar({ organizacionId: ORG, usuario, empresaId: FIRMA, ids: [g], categoria: 'comision' });
    const a = await pg.sql('SELECT c.id, sum(d.debe)::int AS debe, sum(d.haber)::int AS haber, c.glosa FROM comprobantes c JOIN comprobantes_detalle d ON d.comprobante_id = c.id GROUP BY 1');
    assert.equal(a.length, 2);
    assert.ok(a.every((x) => x.debe === x.haber && !x.glosa.includes('#')));
    await pf.deshacer({ organizacionId: ORG, origen: 'banco', id: m });
    await egresos.clasificar({ organizacionId: ORG, usuario, empresaId: FIRMA, ids: [g], categoria: 'otro' });
    assert.deepEqual((await pg.sql('SELECT cuenta_codigo FROM comprobantes_detalle WHERE debe > 0')).map((x) => x.cuenta_codigo), ['4201-08']);
    await comun.guardarConfig(ORG, usuario, { asientoAutomatico: false });
  });
  test('P · clasificar recuerda al destinatario y separa los retiros', async () => {
    const a = await mov({ descripcion: 'Transfer a V.VOLLAIRE SIL', documento: '951389631', cargo: 100000 });
    const b = await mov({ descripcion: 'CARGO POR TRANSF DE FONDOS AUTOSERVICIO', documento: '95138963100', cargo: 250000 });
    await egresos.clasificar({ organizacionId: ORG, usuario, empresaId: FIRMA, ids: [a], categoria: 'retiro_socio' });
    const r = await egresos.listarEgresos({ organizacionId: ORG, empresaId: FIRMA });
    const x = r.egresos.find((e) => e.id === b);
    assert.deepEqual([x.destinatario, x.propuesta.categoria], ['V.VOLLAIRE SIL', 'retiro_socio']);
    assert.equal(r.resumen.retiros, 350000);
  });
  test('P · une el egreso con su factura de compra, y la factura no se usa dos veces', async () => {
    const f = id(700);
    await pg.sql(`INSERT INTO documentos_recibidos (id, empresa_id, rut_proveedor, razon_social_proveedor, tipo_dte, folio, monto_neto, monto_iva, monto_total, fecha_emision)
                  VALUES ($1,$2,'76000000-0','PROVEEDOR QA',33,55,100000,19000,119000,$3)`, [f, FIRMA, hace(25)]);
    const a = await mov({ descripcion: 'TRASPASO FONDOS OTRO BANCO EN LINEA', cargo: 119000 });
    const b = await mov({ descripcion: 'TRASPASO FONDOS OTRO BANCO EN LINEA', cargo: 119000, fecha: hace(18) });
    const d = await egresos.respaldosDe({ organizacionId: ORG, empresaId: FIRMA, id: a });
    assert.deepEqual(d.map((x) => [x.tipo, x.id]), [['compra', f]]);
    await egresos.clasificar({ organizacionId: ORG, usuario, empresaId: FIRMA, ids: [a], categoria: 'proveedor', documento: d[0] });
    await lanza(egresos.clasificar({ organizacionId: ORG, usuario, empresaId: FIRMA, ids: [b], categoria: 'proveedor', documento: d[0] }), /ya está unido/, 409);
  });
  test('C · no se clasifica un egreso de otra empresa ni con una categoría inventada', async () => {
    const a = await mov({ descripcion: 'X', cargo: 10, empresa: CLIENTE_A, cuenta: CTA_A });
    await lanza(egresos.clasificar({ organizacionId: ORG, usuario, empresaId: FIRMA, ids: [a], categoria: 'otro' }), /No existe/, 404);
    await lanza(egresos.clasificar({ organizacionId: ORG, usuario, empresaId: FIRMA, ids: [a], categoria: 'inventada' }), /categoría/);
  });
});

describe('Conciliar el banco de una empresa', () => {
  test('P · cada pago con su fecha y su asiento, y con vuelta atrás', async () => {
    const doc = (i, folio, cliente) => pg.sql(
      `INSERT INTO documentos_emitidos_empresa (id, empresa_id, rut_cliente, razon_social_cliente, tipo_dte, folio, monto_neto, monto_iva, monto_total, fecha_emision)
       VALUES ($1,$2,'77000000-1',$3,33,$4,50000,0,50000,$5)`, [i, CLIENTE_A, cliente, folio, hace(20)]);
    await doc(id(801), 10, 'PANADERIA DON PEPE'); await doc(id(802), 11, 'FERRETERIA EL CLAVO');
    const a = await mov({ descripcion: 'TRANSFER DE FERRETERIA EL', abono: 50000, fecha: hace(3), empresa: CLIENTE_A, cuenta: CTA_A });
    const b = await mov({ descripcion: 'TRANSFER DE PANADERIA DON', abono: 50000, fecha: hace(5), empresa: CLIENTE_A, cuenta: CTA_A });
    const p = await conc.propuestas(CLIENTE_A);
    assert.equal(p.abonos.find((x) => x.id === a).factura.id, id(802), 'por nombre, no por orden');
    await conc.conciliar({ empresaId: CLIENTE_A, usuario, pares: [{ movimientoId: a, documentoId: id(802) }, { movimientoId: b, documentoId: id(801) }] });
    const k = await pg.sql("SELECT to_char(fecha, 'YYYY-MM-DD') AS f FROM movimientos_caja ORDER BY fecha");
    assert.deepEqual(k.map((x) => x.f), [hace(5), hace(3)]);
    assert.equal((await conc.propuestas(CLIENTE_A)).abonos.length, 0);
    await lanza(conc.conciliar({ empresaId: CLIENTE_A, usuario, pares: [{ movimientoId: a, documentoId: id(802) }] }), /ya fue conciliado/, 409);
    await conc.deshacerConciliacion({ empresaId: CLIENTE_A, movimientoId: a });
    assert.equal((await conc.propuestas(CLIENTE_A)).abonos.length, 1);
    assert.equal((await pg.sql('SELECT 1 FROM movimientos_caja')).length, 1);
  });
  test('C · la oficina no se concilia por esta vía', async () => {
    assert.equal((await conc.propuestas(FIRMA)).principal, true);
    await lanza(conc.conciliar({ empresaId: FIRMA, usuario, pares: [{ movimientoId: id(1), documentoId: id(2) }] }), /Pagos por aprobar/);
  });
});

describe('Cierre del mes', () => {
  test('P · el mes cerrado no cambia: ni clasificar, ni subir cartola; reabierto, sí', async () => {
    const cuenta = { id: CTA_A, empresa_id: CLIENTE_A, banco: 'BCI' };
    await pg.sql('DELETE FROM movimientos_bancarios WHERE cuenta_id = $1', [CTA_A]);
    const g = await mov({ descripcion: 'X', cargo: 10, saldo: 90, fecha: '2026-08-05', empresa: CLIENTE_A, cuenta: CTA_A });
    const r = await cierre.cerrarMes({ cuenta, periodo: '2026-08', usuario });
    assert.deepEqual([r.saldoInicial, r.saldoFinal], [100, 90]);
    await lanza(egresos.clasificar({ organizacionId: ORG, usuario, empresaId: CLIENTE_A, ids: [g], categoria: 'otro' }), /08-2026 está cerrado/, 409);
    const fila = (fecha) => ({ fecha, descripcion: 'NUEVO', documento: '0', cargo: 0, abono: 5, saldo: 5 });
    assert.equal((await bancos.guardarEnCuenta(cuenta, [fila('2026-08-20'), fila('2026-09-20')])).nuevos, 1);
    await cierre.reabrirMes({ cuenta, periodo: '2026-08' });
    assert.equal((await bancos.guardarEnCuenta(cuenta, [fila('2026-08-20')])).nuevos, 1);
  });
  test('C · un pago de un mes cerrado no se aprueba, descarta ni deshace', async () => {
    await pg.sql("INSERT INTO banco_cierre (cuenta_id, periodo) VALUES ($1, '2026-06')", [CTA]);
    const m = await mov({ descripcion: 'TRANSFER DE X', abono: 1190, fecha: '2026-06-10' });
    const c = await cobro(PERRO, 1000, '1790');
    await lanza(pf.aprobar({ organizacionId: ORG, usuario, origen: 'banco', id: m, aplicaciones: [{ cobroId: c, monto: 1190 }] }), /está cerrado/, 409);
    await lanza(pf.descartar({ organizacionId: ORG, usuario, origen: 'banco', id: m, nota: 'x' }), /está cerrado/, 409);
    await lanza(pf.deshacer({ organizacionId: ORG, origen: 'banco', id: m }), /está cerrado/, 409);
  });
  test('C · no cierra un mes que no termina, que no cuadra o con abonos sin revisar', async () => {
    const cuenta = { id: CTA, empresa_id: FIRMA, banco: 'BCI' };
    await mov({ descripcion: 'HOY', abono: 1, saldo: 1, fecha: hace(0) });
    await lanza(cierre.cerrarMes({ cuenta, periodo: hace(0).slice(0, 7), usuario }), /no termina/);
    await mov({ descripcion: 'UNO', abono: 10, saldo: 10, fecha: '2026-04-01' });
    await lanza(cierre.cerrarMes({ cuenta, periodo: '2026-04', usuario }), /1 abonos sin revisar/, 409);
    await mov({ descripcion: 'DOS', cargo: 5, saldo: 900, fecha: '2026-04-02' });
    await lanza(cierre.cerrarMes({ cuenta, periodo: '2026-04', usuario, aunque: true }), /no cuadra/, 409);
    await lanza(cierre.estadoDelMes(cuenta, '2026-13'), /no es válido/);
  });
  test('P · el informe del mes es un PDF', async () => {
    const b = await cierre.informeDelMes({ cuenta: { id: CTA, empresa_id: FIRMA, banco: 'BCI' }, periodo: '2026-04', empresa: 'Firma QA' });
    assert.equal(b.subarray(0, 5).toString(), '%PDF-');
  });
});

describe('Caja y avisos', () => {
  test('P · la caja responde con saldo, proyección y cobranza; otra oficina no toca mis pagos fijos', async () => {
    await caja.guardarCompromiso({ organizacionId: ORG, usuario, nombre: 'Arriendo', monto: 300000, dia: 5 });
    const r = await caja.resumenCaja(ORG);
    assert.equal(r.compromisos.length, 1);
    assert.equal(r.proyeccion.serie.length, 31);
    assert.ok(r.cobranza.pendiente > 0);
    await lanza(caja.guardarCompromiso({ organizacionId: ORG, usuario, nombre: 'x', monto: -5, dia: 5 }), /monto/);
    await lanza(caja.quitarCompromiso({ organizacionId: OTRA_ORG, id: r.compromisos[0].id }), /No existe/, 404);
  });
  test('P · saldo bajo y resumen diario: un aviso al día, a los administradores', async () => {
    const enviados = [];
    const dep = { ligar: async () => ({ depositos: 0 }), avisar: async (p, d) => enviados.push([p, d.tipo]) };
    const cuenta = { id: CTA, empresa_id: FIRMA, organizacion_id: ORG };
    await comun.guardarConfig(ORG, usuario, { saldoMinimo: 1e9 });
    await avisos.despuesDeSincronizar(cuenta, dep);
    await avisos.despuesDeSincronizar(cuenta, dep);
    assert.deepEqual(enviados, [[[USR], 'banco_saldo_bajo']]);
    assert.equal(await avisos.resumenDiario(dep), 1);
    assert.equal(await avisos.resumenDiario(dep), 0);
    await avisos.avisarFallaRobot(cuenta, 'QA');                       // el aviso real entra en la tabla
    assert.equal((await uno("SELECT count(*)::int AS n FROM notificacion WHERE tipo = 'banco_sin_conexion'")).n, 1);
  });
});
