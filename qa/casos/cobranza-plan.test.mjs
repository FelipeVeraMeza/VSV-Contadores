// ============================================================================
// PLAN DE COBRANZA · los 50 requerimientos · 21-12-2026
// ----------------------------------------------------------------------------
// Contra un Postgres DESECHABLE en memoria: acá se escribe de todo sin tocar
// producción. WhatsApp, correo, SII y Flow van simulados: no sale nada.
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { abrirPostgres, ORG, OTRA_ORG } from '../rentaPostgres.mjs';
import * as L from '../../src/lib/cobranzaPlan.js';
import { cobranzaPuede } from '../../src/lib/perfilCobranza.js';

const leer = (r) => readFileSync(new URL(`../../${r}`, import.meta.url), 'utf8');
let pg, P, W, C, cron, hoyChile, sumarDias;
const id = {};
const ANA = 'aaaaaaaa-0000-4000-8000-000000000001', BEA = 'aaaaaaaa-0000-4000-8000-000000000002', AJENA = 'aaaaaaaa-0000-4000-8000-000000000003';
const uAna = { usuarioId: ANA, nombre: 'Ana', organizacionId: ORG, rol: 'Administrador' };
const uBea = { usuarioId: BEA, nombre: 'Bea', organizacionId: ORG, rol: 'Administrador' };
const uno = async (q, p) => (await pg.sql(q, p))[0];
const LUNES_10 = new Date('2026-12-21T13:00:00Z');                       // 10:00 en Chile
const insertar = (tabla, f, vuelve) => { const k = Object.keys(f); return uno(`INSERT INTO ${tabla} (${k}) VALUES (${k.map((_, i) => `$${i + 1}`)}) RETURNING ${vuelve}`, Object.values(f)); };
const empresa = async (nombre, extra = {}) => (await insertar('empresa', { organizacion_id: ORG, razon_social: nombre, rut_encrypted: 'x', rut_hash: nombre, activo: true, ...extra }, 'id')).id;
let nFolio = 5000;
const cobro = (empresaId, dias, extra = {}) => insertar('cobro_mensual', {
  organizacion_id: ORG, empresa_id: empresaId, periodo: '2026-11-01', monto_esperado: 50000, monto_facturado: 50000, folio: String(++nFolio), tipo_dte: '33',
  estado: 'PENDIENTE_PAGO', fecha_emision: '2026-11-28', fecha_vencimiento: sumarDias(hoyChile(), dias), ...extra }, 'id, folio');
const gestion = (empresaId, tipo, haceHoras, extra = {}) => pg.sql(
  `INSERT INTO cobro_gestion (organizacion_id, empresa_id, cobro_id, tipo, texto, promesa_fecha, promesa_estado, created_at) VALUES ($1,$2,$3,$4,'x',$5,$6, now() - make_interval(hours => $7))`,
  [ORG, empresaId, extra.cobroId || null, tipo, extra.fecha || null, extra.fecha ? 'pendiente' : null, haceHoras]);
const falla = (fn, re, estado) => assert.rejects(fn, (e) => { assert.match(e.message, re); if (estado) assert.equal(e.estado, estado); return true; });

before(async () => {
  pg = await abrirPostgres({ esquema: './fixtures/esquema-bancos.sql', migraciones: ['./fixtures/cobranza-extra.sql'] });
  ({ hoyChile, sumarDias } = await import('../../src/lib/hoyChile.js'));
  P = await import('../../src/services/cobranza/plan.js');
  W = await import('../../src/services/cobranza/whatsapp.js');
  C = await import('../../src/controllers/cobranzaPlan.controllers.js');
  cron = await import('../../src/utils/planCobranza.js');
  for (const [i, n, o] of [[ANA, 'Ana', ORG], [BEA, 'Bea', ORG], [AJENA, 'Otra', OTRA_ORG]]) {
    await insertar('usuario', { id: i, nombre: n, activo: true, organizacion_id: o, rol: 'Administrador', rut_encrypted: 'x', rut_hash: n, email_encrypted: 'x', email_hash: n, clave: 'x' }, 'id');
  }
});
after(async () => { await pg?.cerrar(); });

describe('Reglas puras', () => {
  test('9 · tope: 2 por semana y 48 h; tres facturas en una tanda son UN contacto', () => {
    const h = (n) => new Date(LUNES_10.getTime() - n * 3600000).toISOString();
    assert.equal(L.superaTope([], undefined, LUNES_10), null);
    assert.match(L.superaTope([h(5)], undefined, LUNES_10), /hace 5 h/);
    assert.equal(L.superaTope([h(50)], undefined, LUNES_10), null);
    assert.match(L.superaTope([h(50), h(120)], undefined, LUNES_10), /2 avisos esta semana/);
    assert.equal(L.superaTope([h(50), h(50), h(50)], undefined, LUNES_10), null);
    assert.equal(L.superaTope([h(200)], undefined, LUNES_10), null, 'lo de hace más de 7 días no cuenta');
  });
  test('21 · horario: ni de noche, ni domingo, ni feriado', () => {
    assert.equal(L.fueraDeHorario(LUNES_10), null);
    assert.match(L.fueraDeHorario(new Date('2026-12-22T00:30:00Z')), /9:00 a 20:00/);   // 21:30 del lunes
    assert.match(L.fueraDeHorario(new Date('2026-12-20T15:00:00Z')), /domingo/);
    assert.match(L.fueraDeHorario(new Date('2026-12-19T20:00:00Z')), /sábados/);
    assert.equal(L.fueraDeHorario(new Date('2026-12-19T14:00:00Z')), null);
    assert.match(L.fueraDeHorario(new Date('2026-12-25T15:00:00Z'), new Set(['2026-12-25'])), /feriado/);
  });
  test('11 a 13 · mensajes: por caso, editables, y UNO solo con el total si debe varias', () => {
    assert.equal(L.plantillaQueToca(-2), 'por_vencer');
    assert.equal(L.plantillaQueToca(5), 'vencida');
    assert.equal(L.plantillaQueToca(5, 1), 'segundo');
    assert.equal(L.plantillaQueToca(25, 1), 'ultimo');
    const f = [{ folio: '1', falta: 59500, fechaVencimiento: '2026-11-05' }, { folio: '2', falta: 40500, fechaVencimiento: '2026-12-05' }];
    const m = L.armarMensaje(L.PLANTILLAS.vencida.texto, { nombre: 'Ana', empresa: 'X SPA', facturas: f, enlace: 'https://p' });
    assert.match(m, /las facturas N° 1 y 2 de X SPA por \$100\.000/);
    assert.match(m, /se encuentran pendientes/);
    assert.match(m, /Puede pagar aquí: https:\/\/p/);
    const sola = L.armarMensaje(L.PLANTILLAS.ultimo.texto, { nombre: 'Ana', empresa: 'X', facturas: f.slice(0, 1) });
    assert.match(sola, /\nLa factura N° 1 de X/);
    assert.doesNotMatch(sola, /\{|\n{3}/);
    for (const p of Object.values(L.PLANTILLAS)) {
      assert.equal(L.errorDePlantilla(p.texto), null);
      assert.doesNotMatch(L.armarMensaje(p.texto, { nombre: 'A', empresa: 'B', facturas: f }), /[{}]/);
    }
    assert.match(L.errorDePlantilla('Hola {monto} {facturas} {total}'), /no es un campo/);
    assert.match(L.errorDePlantilla('Hola'), /Tiene que incluir/);
  });
  test('24 · secuencia y 30 · cuotas', () => {
    assert.equal(L.pasoDeSecuencia('2026-12-05', '2026-12-08'), 3);
    assert.equal(L.pasoDeSecuencia('2026-12-05', '2026-12-02'), -3);
    assert.equal(L.pasoDeSecuencia('2026-12-05', '2026-12-09'), null);
    const q = L.armarCuotas(100000, 3, '2027-01-31');
    assert.deepEqual(q.map((x) => x.fecha), ['2027-01-31', '2027-02-28', '2027-03-31']);
    assert.equal(q.reduce((a, x) => a + x.monto, 0), 100000);
    assert.deepEqual(L.armarCuotas(100, 1, '2027-01-01'), []);
    assert.deepEqual(L.armarCuotas(0, 3, '2027-01-01'), []);
    const e = L.estadoDeAcuerdo(q, 33333, '2027-03-01');
    assert.deepEqual(e.cuotas.map((x) => x.estado), ['pagada', 'vencida', 'pendiente']);
    assert.equal(e.alDia, false);
    assert.equal(L.estadoDeAcuerdo(q, 100000, '2027-03-01').terminado, true);
  });
  test('19 y 22 · comprobante y «no me escriban»', () => {
    for (const t of ['Ya pagué ayer', 'adjunto comprobante', 'transferencia realizada']) assert.equal(L.pareceComprobante({ texto: t }), true, t);
    for (const t of ['¿cuánto debo?', 'pago mañana', 'hola']) assert.equal(L.pareceComprobante({ texto: t }), false, t);
    assert.equal(L.pareceComprobante({ tipo: 'imagen' }), true);
    assert.equal(L.pideNoEscribir('por favor no me escriban más'), true);
    assert.equal(L.pideNoEscribir('escríbanme mañana'), false);
  });
  test('45 y 46 · canales y clientes que empiezan a atrasarse', () => {
    const e = L.eficaciaPorCanal([
      { tipo: 'correo', cobroId: '1', fecha: '2026-12-01', pago: '2026-12-03' }, { tipo: 'correo', cobroId: '2', fecha: '2026-12-01', pago: null },
      { tipo: 'whatsapp', cobroId: '3', fecha: '2026-12-01', pago: '2026-12-02' }, { tipo: 'whatsapp', cobroId: '4', fecha: '2026-12-20', pago: null }], '2026-12-21');
    assert.deepEqual(e.map((x) => [x.tipo, x.avisos, x.pct]), [['whatsapp', 1, 100], ['correo', 2, 50]]);
    const h = (...tarde) => tarde.map((t, i) => ({ empresaId: 'a', razonSocial: 'A', estado: 'PAGADA', vence: `2026-0${i + 1}-05`, pago: t ? `2026-0${i + 1}-20` : `2026-0${i + 1}-04` }));
    assert.equal(L.empiezanAAtrasarse(h(0, 0, 0, 0, 1, 1), '2026-12-21').length, 1);
    assert.equal(L.empiezanAAtrasarse(h(1, 1, 1, 1, 1, 1), '2026-12-21').length, 0);
    assert.equal(L.empiezanAAtrasarse(h(0, 0, 0, 0, 0, 1), '2026-12-21').length, 0);
  });
  test('la configuración rara no entra, y nada automático nace encendido', () => {
    const p = L.normalizarPlan({ maxSemana: 99, horasEntre: 'x', metaPct: 0, secuencia: { activa: 'sí', dias: [3, 3, 999] }, plantillas: { vencida: 'sin campos', otra: 'x' } });
    assert.deepEqual([p.maxSemana, p.horasEntre, p.metaPct, p.secuencia.activa], [2, 48, 90, false]);
    assert.deepEqual(p.secuencia.dias, [3]);
    assert.deepEqual(p.plantillas, {});
    const d = L.PLAN_POR_DEFECTO;
    assert.equal(d.secuencia.activa || d.llamada.activa || d.reporteSemanal, false);
  });
});

describe('48 · Perfil solo Cobranza: una lista de lo permitido', () => {
  const U = '11111111-1111-4111-8111-111111111111';
  test('cobra y registra pagos', () => {
    for (const [m, r] of [['GET', '/api/cobros?periodo=2026-12'], ['GET', '/api/cobros/plan/hoy'], ['POST', `/api/conciliacion/cobros/${U}/pagar`],
      ['POST', '/api/cobros/plan/whatsapp'], ['POST', '/api/dte/enviar-recordatorios'], ['GET', '/api/companies/lista'], ['POST', '/api/auth/logout'],
      ['PUT', `/api/cobros/${U}/estado`]]) assert.equal(cobranzaPuede(m, r), true, `${m} ${r}`);
  });
  test('NO emite, no ve claves, no cambia montos, planes, permisos ni la configuración', () => {
    for (const [m, r] of [['POST', '/api/cobros/facturar-masivo'], ['POST', '/api/dte/emitir'], ['GET', '/api/credenciales'], ['GET', `/api/clientes/${U}`],
      ['PUT', `/api/cobros/${U}/monto`], ['PUT', `/api/cobros/${U}/plan`], ['PUT', `/api/cobros/${U}/emitir`], ['POST', '/api/cobros/conciliar'],
      ['POST', '/api/cobros/generar'], ['PUT', '/api/cobros/plan'], ['PUT', '/api/cobros/recordatorios-config'], ['POST', `/api/cobros/plan/casos/${U}/aprobar`],
      ['PUT', '/api/cobros/plan/responsable'], ['GET', '/api/users'], ['PUT', `/api/users/${U}`], ['GET', '/api/cobros/revision-excel'],
      ['POST', '/api/cobros/revision-excel/aplicar'], ['GET', '/api/bancos/cuentas'], ['POST', '/api/conciliacion/aprobar-bloque'],
      ['GET', '/api/authX/secreto'], ['GET', '/api/companies'], ['DELETE', `/api/cobros/${U}/abonos/${U}`]]) assert.equal(cobranzaPuede(m, r), false, `${m} ${r}`);
  });
});

describe('Sin la migración, todo sigue como hoy', () => {
  test('el tope rige igual y lo nuevo avisa qué falta', async () => {
    assert.equal(await P.hayPlan(), false);
    id.vieja = await empresa('ANTES DE MIGRAR SPA');
    const c = await cobro(id.vieja, -5);
    await gestion(id.vieja, 'correo', 5, { cobroId: c.id });
    const frena = await P.frenosDeCobranza(ORG);
    assert.match(frena({ id: c.id, empresaId: id.vieja }), /ya se le escribió/);
    await falla(() => P.abrirCaso({ org: ORG, usuario: uAna, empresaId: id.vieja, tipo: 'disputa', cobroId: c.id, motivo: 'motivo' }), /migración/, 503);
    assert.equal((await P.cobranzaDeHoy(ORG, uAna)).hayPlan, false);
    assert.deepEqual(await cron.pasadaPlanCobranza({ hoy: '2026-12-21' }), { omitida: 'falta la migración' });
  });
  test('la migración se aplica, repetida no falla, y la vuelta atrás la deshace', async () => {
    const m = leer('src/DatabaseThings/migrations/2026-12-21_plan_cobranza.sql');
    const atras = leer('src/DatabaseThings/migrations/ROLLBACK_2026-12-21_plan_cobranza.sql');
    await pg.db.exec(m); await pg.db.exec(m); await pg.db.exec(atras);
    assert.equal((await uno(`SELECT to_regclass('public.cobranza_caso') AS t`)).t, null);
    await pg.db.exec(m);
    P.olvidarPlan();
    assert.equal(await P.hayPlan(), true);
  });
});

describe('Casos, frenos y aprobaciones', () => {
  test('31 · en disputa no se le cobra ESA factura; la otra sí', async () => {
    id.disputa = await empresa('DISPUTA SPA');
    id.dA = await cobro(id.disputa, -10); id.dB = await cobro(id.disputa, -10);
    const abrir = (motivo) => P.abrirCaso({ org: ORG, usuario: uAna, empresaId: id.disputa, cobroId: id.dA.id, tipo: 'disputa', motivo });
    await falla(() => abrir('x'), /motivo/);
    await abrir('Dice que ya la pagó');
    await falla(() => abrir('otra vez'), /Ya hay un caso/, 409);
    const f = await P.frenosDeCobranza(ORG);
    assert.match(f({ id: id.dA.id, empresaId: id.disputa }), /disputa/);
    assert.equal(f({ id: id.dB.id, empresaId: id.disputa }), null);
  });
  test('32 y 34 · suspensión e incobrable: los aprueba OTRA persona', async () => {
    id.susp = await empresa('SUSPENDER SPA'); id.sC = await cobro(id.susp, -70);
    const k = await P.abrirCaso({ org: ORG, usuario: uAna, empresaId: id.susp, tipo: 'suspension', motivo: 'No responde' });
    assert.equal(k.estado, 'pedido');
    const aprobar = (usuario, org = ORG) => () => P.resolverCaso({ org, usuario, id: k.id, accion: 'aprobar' });
    await falla(aprobar(uAna), /otra persona/, 403);
    await falla(aprobar({ ...uBea, soloCobranza: true }), /administrador/, 403);
    await falla(aprobar({ usuarioId: AJENA }, OTRA_ORG), /No existe/, 404);
    assert.equal((await aprobar(uBea)()).estado, 'aprobado');
    await falla(aprobar(uBea), /ya se resolvió/, 409);
    const inc = await P.abrirCaso({ org: ORG, usuario: uAna, empresaId: id.disputa, cobroId: id.dB.id, tipo: 'incobrable', motivo: 'Cerró la empresa' });
    assert.equal((await P.frenosDeCobranza(ORG))({ id: id.dB.id, empresaId: id.disputa }), null, 'sin aprobar todavía se cobra');
    await P.resolverCaso({ org: ORG, usuario: uBea, id: inc.id, accion: 'aprobar' });
    assert.match((await P.frenosDeCobranza(ORG))({ id: id.dB.id, empresaId: id.disputa }), /incobrable/);
  });
  test('33 · el suspendido que paga aparece para reactivar', async () => {
    const para = async () => (await P.cobranzaDeHoy(ORG, uAna)).items.some((i) => i.tipo === 'reactivar' && i.empresaId === id.susp);
    assert.equal(await para(), false);
    await pg.sql(`UPDATE cobro_mensual SET estado = 'PAGADA', fecha_pago = now() WHERE id = $1`, [id.sC.id]);
    assert.equal(await para(), true);
  });
  test('30 · acuerdo: se arma por lo que debe, frena mientras esté al día y avanza SOLO con los pagos', async () => {
    id.ac = await empresa('CUOTAS SPA');
    const a = await cobro(id.ac, -40), b = await cobro(id.ac, -10); const hoy = hoyChile();
    await falla(() => P.crearAcuerdo({ org: ORG, usuario: uAna, empresaId: id.ac, cuotas: 2, primera: sumarDias(hoy, -1) }), /pasada/);
    const k = await P.crearAcuerdo({ org: ORG, usuario: uAna, empresaId: id.ac, cuotas: 2, primera: hoy });
    assert.equal(k.detalle.total, 119000);
    assert.deepEqual(k.detalle.cuotas.map((c) => c.monto), [59500, 59500]);
    assert.match((await P.frenosDeCobranza(ORG))({ id: a.id, empresaId: id.ac }), /acuerdo/);
    await pg.sql(`INSERT INTO cobro_abono (id, cobro_id, monto, fecha, created_at) VALUES (gen_random_uuid(), $1, 59500, current_date, now())`, [a.id]);
    let v = (await P.casosVivos(ORG, { empresaId: id.ac }))[0];
    assert.deepEqual(v.acuerdo.cuotas.map((c) => c.estado), ['pagada', 'pendiente']);
    // Marcada pagada sin abonos también cuenta, y una sola vez.
    await pg.sql(`UPDATE cobro_mensual SET estado = 'PAGADA' WHERE id = ANY($1)`, [[a.id, b.id]]);
    v = (await P.casosVivos(ORG, { empresaId: id.ac }))[0];
    assert.equal(v.acuerdo.terminado, true);
  });
  test('30 C · si se atrasa en una cuota, se le vuelve a cobrar', async () => {
    const e = await empresa('ATRASADO EN CUOTAS SPA'); const a = await cobro(e, -40);
    const k = await P.crearAcuerdo({ org: ORG, usuario: uAna, empresaId: e, cuotas: 2, primera: hoyChile() });
    await pg.sql(`UPDATE cobranza_caso SET detalle = jsonb_set(detalle, '{cuotas,0,fecha}', '"2020-01-01"') WHERE id = $1`, [k.id]);
    assert.equal((await P.frenosDeCobranza(ORG))({ id: a.id, empresaId: e }), null);
    assert.ok((await P.cobranzaDeHoy(ORG, uAna)).items.some((i) => i.tipo === 'cuota' && i.empresaId === e));
  });
  test('25 y 26 · la promesa vigente frena; la vencida reactiva la cobranza sola', async () => {
    const e = await empresa('PROMESA SPA'); const a = await cobro(e, -8); id.prom = e;
    await gestion(e, 'promesa', 1, { fecha: sumarDias(hoyChile(), 2) });
    assert.match((await P.frenosDeCobranza(ORG))({ id: a.id, empresaId: e }), /prometió pagar/);
    await pg.sql(`UPDATE cobro_gestion SET promesa_fecha = $2::date WHERE empresa_id = $1`, [e, sumarDias(hoyChile(), -1)]);
    assert.equal((await P.frenosDeCobranza(ORG))({ id: a.id, empresaId: e }), null);
    assert.ok((await P.cobranzaDeHoy(ORG, uAna)).items.some((i) => i.tipo === 'promesa' && i.empresaId === e && /no pagó/.test(i.detalle)));
  });
  test('28 · responsable propio de cobranza, y no de otra organización', async () => {
    await P.asignarResponsable(ORG, id.prom, BEA);
    assert.equal((await P.cobranzaDeHoy(ORG, uAna)).items.find((i) => i.empresaId === id.prom).responsableId, BEA);
    await falla(() => P.asignarResponsable(ORG, id.prom, AJENA), /equipo/, 404);
    await falla(() => P.asignarResponsable(OTRA_ORG, id.prom, null), /No existe/, 404);
  });
});

describe('WhatsApp', () => {
  let sale = [];
  const wa = {
    existeEnWhatsapp: async () => true,
    enviarTexto: async (s, c, t) => { sale.push(['texto', c.telefono, t]); },
    enviarDocumento: async (s, c, d) => { sale.push(['pdf', d.nombre]); },
  };
  let reloj = LUNES_10.getTime();
  const luego = () => new Date(reloj += 60_000);
  const mandar = (x, d = {}) => W.enviarWhatsappCobranza({ org: ORG, usuario: uAna, sesionId: id.sAna, telefono: '9 1234 5678', texto: 'Hola', ...x }, { wa, ahora: luego(), ...d });
  before(async () => {
    const sesion = (nombre, de) => insertar('whatsapp_sesion', { organizacion_id: ORG, nombre, estado: 'conectado', creado_por: de }, 'id');
    id.sAna = (await sesion('ANA', ANA)).id; id.sBea = (await sesion('BEA', BEA)).id;
    id.wa = await empresa('ESCRIBIR SPA'); id.w1 = await cobro(id.wa, -9); id.w2 = await cobro(id.wa, -39);
  });
  test('13 · uno solo por dos facturas; queda en el seguimiento de las dos y con la IA apagada', async () => {
    const r = await mandar({ cobroIds: [id.w1.id, id.w2.id] });
    assert.deepEqual(sale, [['texto', '56912345678', 'Hola']]);
    assert.equal(r.folios.length, 2);
    assert.equal((await uno(`SELECT count(*)::int n FROM cobro_gestion WHERE empresa_id = $1 AND tipo = 'whatsapp'`, [id.wa])).n, 2);
    const c = await uno(`SELECT auto_ia, empresa_id FROM whatsapp_conversacion WHERE id = $1`, [r.conversacionId]);
    assert.equal(c.auto_ia, false);
    assert.equal(c.empresa_id, id.wa);
  });
  test('9 · el tope también frena el WhatsApp; se puede forzar viéndolo', async () => {
    // La hora de la prueba es fija (lunes 10:00); lo anotado recién lleva la real.
    await pg.sql(`UPDATE cobro_gestion SET created_at = $2 WHERE empresa_id = $1`, [id.wa, new Date(LUNES_10.getTime() - 3600000)]);
    await assert.rejects(() => mandar({ cobroIds: [id.w1.id] }), (e) => e.puedeForzar === true && /ya se le escribió/.test(e.message));
    const n = sale.length;
    await mandar({ cobroIds: [id.w1.id], forzar: true });
    assert.equal(sale.length, n + 1);
  });
  test('20 y 21 · pausa entre envíos y horario: ni forzando', async () => {
    await falla(() => mandar({ cobroIds: [id.w1.id], forzar: true }, { ahora: new Date(reloj + 5000) }), /Espera \d+ segundos/, 429);
    await falla(() => mandar({ cobroIds: [id.w1.id], forzar: true }, { ahora: new Date('2026-12-20T15:00:00Z') }), /domingo/, 409);
  });
  test('el WhatsApp de otra persona no se usa; ni facturas ajenas, pagadas o de dos clientes', async () => {
    await falla(() => mandar({ sesionId: id.sBea, cobroIds: [id.w1.id] }), /no es tuyo/, 403);
    await falla(() => mandar({ org: OTRA_ORG, cobroIds: [id.w1.id] }), /no existe/, 404);
    await falla(() => mandar({ cobroIds: [id.w1.id, id.dA.id] }), /mismo cliente/);
    await falla(() => mandar({ cobroIds: [id.sC.id] }), /ya no está pendiente/, 409);
    await falla(() => mandar({ telefono: '123', cobroIds: [id.w1.id] }), /no es válido/);
  });
  test('22 · si pidió no recibir WhatsApp, no sale ni forzando', async () => {
    const e = await empresa('NO MOLESTAR SPA'); const c = await cobro(e, -9);
    await P.abrirCaso({ org: ORG, usuario: uAna, empresaId: e, tipo: 'sin_whatsapp' });
    await falla(() => mandar({ cobroIds: [c.id], forzar: true }), /no le escriban/, 409);
  });
  test('5 y 14 · el PDF sale después del mensaje y el número queda en la ficha si faltaba', async () => {
    const e = await empresa('CON PDF SPA'); const c = await cobro(e, -9);
    sale = [];
    await mandar({ cobroIds: [c.id], conPdf: true, guardarNumero: true, telefono: '987654321' }, { bajarPdf: async () => ({ contenido: Buffer.from('%PDF-1') }) });
    await new Promise((f) => setTimeout(f, 200));
    assert.deepEqual(sale.map((x) => x[0]), ['texto', 'pdf']);
    assert.match(sale[1][1], new RegExp(c.folio));
    assert.equal((await uno('SELECT whatsapp FROM empresa WHERE id = $1', [e])).whatsapp, '+56987654321');
    assert.equal(await P.guardarTelefono(ORG, e, '911111111'), false, 'no pisa el que había');
  });
  test('16 a 19 · llegó, se leyó, contestó: avisa y deja el comprobante por revisar, sin marcar nada pagado', async () => {
    const conv = await uno(`SELECT * FROM whatsapp_conversacion WHERE empresa_id = $1`, [id.wa]);
    await P.asignarResponsable(ORG, id.wa, BEA);
    await pg.sql(`INSERT INTO whatsapp_mensaje (conversacion_id, direccion, cuerpo, estado, created_at) VALUES ($1,'out','Hola','leido', now() - interval '1 hour'), ($1,'in','Ya pagué',NULL, now())`, [conv.id]);
    await pg.sql(`UPDATE whatsapp_conversacion SET no_leidos = 1 WHERE id = $1`, [conv.id]);
    const avisos = []; const sesion = { id: id.sAna, organizacion_id: ORG, creado_por: ANA };
    const recibir = (c) => W.alRecibirWhatsapp({ sesion, conv: c, texto: 'Ya pagué' }, { avisar: async (p, d) => { avisos.push([p[0], d.descripcion]); } });
    assert.equal((await recibir(conv)).comprobante, true);
    assert.deepEqual(avisos.map((a) => a[0]).sort(), [ANA, BEA]);
    assert.doesNotMatch(avisos.find((a) => a[0] === BEA)[1], /pagué/, 'el texto del chat es personal');
    const e = (await P.estadoDeWhatsapp(ORG, ANA))[id.wa];
    assert.equal(e.estado, 'leido');
    assert.equal(e.respuesta.texto, 'Ya pagué');
    assert.deepEqual(await P.estadoDeWhatsapp(ORG, BEA), {}, 'Bea no ve los chats de Ana');
    assert.equal((await uno('SELECT estado FROM cobro_mensual WHERE id = $1', [id.w1.id])).estado, 'PENDIENTE_PAGO');
    const tipos = (await P.cobranzaDeHoy(ORG, uAna)).items.filter((i) => i.empresaId === id.wa).map((i) => i.tipo);
    assert.ok(tipos.includes('respondio') && tipos.includes('comprobante'), tipos.join());
    assert.equal(await recibir({ id: conv.id, empresa_id: null }), null, 'un número que no es de un cliente no genera nada');
  });
});

describe('Control, comprobantes y lo automático', () => {
  test('29 · Hoy: cada cliente una vez para escribir o llamar, y nada de otra organización', async () => {
    const { items } = await P.cobranzaDeHoy(ORG, uAna);
    const k = items.filter((i) => ['whatsapp', 'llamar'].includes(i.tipo)).map((i) => i.empresaId);
    assert.equal(new Set(k).size, k.length);
    assert.equal((await P.cobranzaDeHoy(OTRA_ORG, { usuarioId: AJENA })).items.length, 0);
  });
  test('38 · duplicadas: mismo monto a 3 días o menos y sin nota de crédito', async () => {
    const e = await empresa('DOBLE SPA');
    const doc = (folio, dia, tipo = 33, ref = null) => pg.sql(
      `INSERT INTO documentos_emitidos (id, empresa_id, rut_cliente, tipo_dte, folio, monto_neto, monto_total, fecha_emision, folio_ref, tipo_dte_ref, cod_ref) VALUES (gen_random_uuid(),$1,'1-9',$2,$3,50000,59500, now() - make_interval(days => $4), $5, $6, $7)`, [e, tipo, folio, dia, ref, ref ? 33 : null, ref ? 1 : null]);
    await doc(801, 10); await doc(802, 9); await doc(803, 2);
    assert.deepEqual((await P.posiblesDuplicadas(ORG)).map((d) => d.folios), [['801', '802']]);
    await doc(50, 1, 61, 802);
    assert.equal((await P.posiblesDuplicadas(ORG)).length, 0);
  });
  test('44 · la meta cuadra con lo cobrado, y el control no revienta con la base vacía', async () => {
    const c = await P.controlDeCobranza(ORG);
    assert.ok(c.meta.porCobrar >= c.meta.cobrado);
    assert.equal(c.meta.objetivo, 90);
    assert.ok(Array.isArray(c.sinTelefono));
    assert.equal((await P.controlDeCobranza(OTRA_ORG)).meta.pct, null);
  });
  test('41 · comprobante: solo foto o PDF de verdad, y solo la organización lo abre', async () => {
    const pdf = Buffer.from('%PDF-1.4 x').toString('base64');
    const g = (x) => P.guardarComprobante({ org: ORG, usuario: uAna, cobroId: id.w1.id, nombre: 'pago<script>.pdf', mime: 'application/pdf', base64: pdf, ...x });
    const r = await g({});
    assert.equal(r.nombre, 'pagoscript.pdf');
    assert.equal(Buffer.from((await P.leerComprobante(ORG, r.id)).contenido).toString(), '%PDF-1.4 x');
    await falla(() => P.leerComprobante(OTRA_ORG, r.id), /No existe/, 404);
    await falla(() => g({ base64: Buffer.from('<html>').toString('base64') }), /no corresponde/);
    await falla(() => g({ mime: 'text/html' }), /foto/);
    await falla(() => g({ org: OTRA_ORG }), /No existe/, 404);
  });
  test('12 · guardar la configuración por la ruta: valida los mensajes y deja quién lo cambió', async () => {
    const llamar = async (fn, req) => {
      let s = 200, c;
      await fn({ user: uAna, body: {}, params: {}, query: {}, header: () => null, headers: {}, ...req }, { headersSent: false, status(x) { s = x; return this; }, json(d) { c = d; return this; } });
      return { s, c };
    };
    assert.equal((await llamar(C.guardarPlan, { body: { plan: { plantillas: { vencida: 'Hola {deuda}' } } } })).s, 400);
    const r = await llamar(C.guardarPlan, { body: { plan: { maxSemana: 3, plantillas: { vencida: '{nombre}: {facturas} por {total}' } } } });
    assert.equal(r.s, 200, r.c?.message);
    assert.equal((await P.leerPlan(ORG)).maxSemana, 3);
    assert.equal((await uno(`SELECT usuario_nombre FROM bitacora_sistema WHERE accion = 'plan_cobranza'`)).usuario_nombre, 'Ana');
  });
  test('24, 27 y 43 · lo automático: apagado no hace nada; encendido, una vez y nunca en feriado', async () => {
    const mandados = []; const avisos = [];
    const d = { hoy: '2026-12-21', enviar: async (x) => { mandados.push(x.folios); return { enviados: x.folios.length }; }, ocupado: () => false, avisar: async (p, x) => { avisos.push(x.titulo); } };
    const r0 = await cron.pasadaPlanCobranza(d);
    assert.equal(r0.secuencia + r0.llamadas + r0.reportes, 0, JSON.stringify(r0));
    assert.equal(mandados.length, 0);
    assert.equal(r0.reactivar, 1, 'avisa del suspendido que pagó');
    assert.equal((await cron.pasadaPlanCobranza(d)).reactivar, 0, 'una sola vez');
    const e = await empresa('SECUENCIA SPA'); const c = await cobro(e, 0, { fecha_vencimiento: '2026-12-18' });
    await cobro(await empresa('LLAMAR SPA'), -30);
    await P.guardarPlan(ORG, { secuencia: { activa: true, dias: [3] }, llamada: { activa: true, dias: 15 }, reporteSemanal: true }, uAna);
    await pg.sql(`INSERT INTO feriado VALUES ('2026-12-21','prueba')`);
    assert.deepEqual(await cron.pasadaPlanCobranza(d), { omitida: 'feriado' });
    await pg.sql('DELETE FROM feriado');
    const r = await cron.pasadaPlanCobranza(d);
    assert.ok(mandados[0].includes(c.folio));
    assert.ok(r.llamadas >= 1);
    assert.equal(r.reportes, 1);
    assert.ok(avisos.some((t) => /Cobranza de la semana/.test(t)));
    const r2 = await cron.pasadaPlanCobranza(d);
    assert.equal(r2.llamadas, 0, 'no acumula tareas');
    assert.equal(r2.reportes, 0, 'un reporte por lunes');
  });
  test('39 · un enlace por toda la deuda; al pagarlo, Bancos propone repartirlo entre esas facturas', async () => {
    const real = globalThis.fetch; const pedidos = [];
    process.env.FLOW_API_KEY = 'x'; process.env.FLOW_SECRET_KEY = 'y';
    globalThis.fetch = async (url, o = {}) => { pedidos.push([String(url), String(o.body || '')]); return new Response(JSON.stringify({ url: 'https://flow.prueba/pay', token: 'tok1', flowOrder: 77 }), { status: 200, headers: { 'content-type': 'application/json' } }); };
    try {
      const F = await import('../../src/services/flow/pagosFlow.js');
      const e = await empresa('DEBE TRES SPA', { email_corporativo: 'tres@ejemplo.cl' });
      const a = await cobro(e, -70, { periodo: '2026-10-01' }), b = await cobro(e, -40), c = await cobro(e, 5, { periodo: '2026-12-01' });
      const r = await F.enlaceDeDeuda({ organizacionId: ORG, empresaId: e, cobroIds: [a.id, b.id] });
      assert.match(r.enlace, /flow\.prueba/);
      assert.deepEqual(r.folios, [a.folio, b.folio]);
      assert.equal(Number(r.pago.monto), 119000);
      assert.equal(pedidos.length, 1);
      await assert.rejects(() => F.enlaceDeDeuda({ organizacionId: OTRA_ORG, empresaId: e }), /no tiene facturas/);
      // El cliente paga: nada queda pagado solo, y la propuesta nombra las dos.
      await pg.sql(`UPDATE pago_flow SET estado = 'pagado', revision = 'por_revisar', fecha_pago = now(), pagador = 'tres@ejemplo.cl' WHERE id = $1`, [r.pago.id]);
      const it = (await F.bandeja(ORG)).items.find((x) => x.id === r.pago.id);
      assert.deepEqual(it.propuesta.aplicaciones.map((x) => x.cobroId).sort(), [a.id, b.id].sort(), JSON.stringify(it.propuesta));
      assert.equal((await uno('SELECT count(*)::int n FROM cobro_mensual WHERE empresa_id = $1 AND estado = $2', [e, 'PENDIENTE_PAGO'])).n, 3);
      assert.ok(c.id);
    } finally { globalThis.fetch = real; process.env.FLOW_API_KEY = ''; process.env.FLOW_SECRET_KEY = ''; }
  });
  test('9 · el correo usa el mismo freno, y «enviar igual» lo salta', async () => {
    const { obtenerDestinatariosRecordatorio } = await import('../../src/components/facturacion/scripts/revisar para envios/recordatorio_pago.mjs');
    const e = await empresa('CORREO SPA', { email_corporativo: 'c@ejemplo.cl' }); const c = await cobro(e, -9);
    const pedir = (x) => obtenerDestinatariosRecordatorio({ folios: [c.folio], organizacionId: ORG, ...x });
    assert.equal((await pedir()).destinatarios.length, 1);
    await gestion(e, 'whatsapp', 3);
    const r = await pedir();
    assert.equal(r.destinatarios.length, 0);
    assert.match(r.excluidos[0].motivo, /ya se le escribió/);
    assert.equal((await pedir({ forzar: true })).destinatarios.length, 1);
    assert.equal((await pedir({ tipo: 'suspension' })).destinatarios.length, 1);
  });
});
