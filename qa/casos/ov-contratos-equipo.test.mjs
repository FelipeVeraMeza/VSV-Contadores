// ============================================================================
// OFICINA VIRTUAL · CONTRATOS QUE ARMA EL EQUIPO (RENOVACIONES) · 14-11-2026
// ----------------------------------------------------------------------------
// «Seleccionar una empresa y del contrato que ya tenemos poder editarlo… y
// cuando estemos ok hacer la información en MiGrup» (Felipe). Se prueba:
//   · la plantilla: precio pactado (en números y en letras), la cláusula de
//     acuerdos especiales y la vista previa con huecos; el contrato de siempre
//     sale idéntico;
//   · lo que manda el editor se valida igual que la landing;
//   · el circuito: borrador → editar → enviar (contrato + enlace de Flow +
//     MiGrup) → firma y pago en CUALQUIER orden → alta en el CRM y correo final
//     solo con los dos; la renovación da de baja la oficina anterior.
// Las de base van dentro de una transacción que se deshace (qa/ovArnes.mjs) y
// necesitan la migración 2026-11-14_ov_contratos_equipo.sql: sin ella se avisa
// con una línea ℹ y no corren.
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { armarContrato, textoDelContrato, SUFIJO_ACUERDOS } from '../../src/lib/ovContrato.js';
import { planDeSolicitud, PLANES_OV, finDeVigencia } from '../../src/lib/ovSolicitud.js';
import { hoyChile, sumarDias } from '../../src/lib/hoyChile.js';
import { abrirTransaccion, orgVyO, flowDeMentira, flowConfirma, rutPrueba, robotDeMentira, CANDADO_LIBRE, CREDENCIALES } from '../ovArnes.mjs';

const hoy = hoyChile();
const BASE = {
  tipoCliente: 'empresa', razonSocial: 'BEDOMAX SPA', rutEmpresa: rutPrueba(77990999), repNombre: 'Ana Pérez Soto', repRut: rutPrueba(15990333),
  repDireccion: 'Los Aromos 12', repComuna: 'Ñuñoa', repRegion: 'Metropolitana de Santiago', repCorreo: 'qa-equipo@ejemplo.invalid',
  repTelefono: '+56912345678', giro: 'Asesorías', codigoActividad: '702000', fechaContrato: '2026-11-14', inicioVigencia: '2026-11-14', finVigencia: '2029-11-13',
  operacion: 'Asesorías en gestión; trabajo desde mi casa en Ñuñoa.', folio: 'OV-2026-0099',
};

describe('La plantilla con precio pactado y acuerdos especiales', () => {
  // Contrato nuevo (16-11-2026): una sola versión para los tres plazos; el
  // precio va en la quinta (neto, IVA y total, sin palabras).
  test('Q01 P · sin precio pactado ni acuerdos: la versión del contrato nuevo, en los tres plazos', () => {
    for (const m of [12, 36, 60]) assert.equal(armarContrato({ ...BASE, meses: m }).version, 'OV-2026-11-16');
  });
  test('Q02 P · el precio pactado sale en la quinta, con su IVA y su total', () => {
    const t = textoDelContrato(armarContrato({ ...BASE, meses: 36, precioNeto: 95000 }));
    assert.match(t, /con precio neto de \$95\.000, IVA aplicable de \$18\.050 y precio total de \$113\.050/);
    assert.match(t, /Precio neto \/ IVA \/ total \$95\.000 \/ \$18\.050 \/ \$113\.050/);
  });
  test('Q03 C · un precio pactado igual al de lista no cambia nada', () => {
    assert.equal(textoDelContrato(armarContrato({ ...BASE, meses: 36, precioNeto: 105000 })), textoDelContrato(armarContrato({ ...BASE, meses: 36 })));
  });
  test('Q04 P · los acuerdos especiales van antes de la de integridad (19ª y 20ª), con versión +AE', () => {
    const c = armarContrato({ ...BASE, meses: 36, acuerdos: 'Primer acuerdo.\n\nSegundo acuerdo.' });
    assert.equal(c.version, `OV-2026-11-16${SUFIJO_ACUERDOS}`);
    const [a, f] = c.clausulas.slice(-2);
    assert.equal(a.numero, 'DÉCIMO NOVENO'); assert.equal(a.titulo, 'Acuerdos especiales'); assert.deepEqual(a.parrafos, ['Primer acuerdo.', 'Segundo acuerdo.']);
    assert.equal(f.numero, 'VIGÉSIMO'); assert.equal(f.titulo, 'Integridad, anexos, jurisdicción y firmas');
  });
  test('Q04b P · con poder y acuerdos: mandato 19ª, acuerdos 20ª, integridad 21ª', () => {
    const c = armarContrato({ ...BASE, meses: 12, conPoder: true, acuerdos: 'Un acuerdo.' });
    assert.deepEqual(c.clausulas.slice(-3).map((x) => x.numero), ['DÉCIMO NOVENO', 'VIGÉSIMO', 'VIGÉSIMO PRIMERO']);
    assert.equal(c.version, 'OV-2026-11-16-P+AE');
  });
  test('Q05 C · solo espacios en los acuerdos = sin acuerdos', () => assert.equal(armarContrato({ ...BASE, meses: 12, acuerdos: '  \n ' }).clausulas.length, 19));
  test('Q06 P · la vista previa no lanza: muestra «[razón social]» donde falta', () => {
    const c = armarContrato({ tipoCliente: 'empresa', meses: 12 }, { tolerante: true });
    assert.ok(c.faltan.includes('razonSocial')); assert.match(c.comparecencia[0], /\[razón social\]/);
  });
  test('Q07 C · sin la opción tolerante, lo incompleto sigue lanzando', () => assert.throws(() => armarContrato({ tipoCliente: 'empresa', meses: 12 }), /Faltan datos/));
  test('Q08 P · el plan de una solicitud con precio pactado trae ese neto, IVA y total', () => {
    const p = planDeSolicitud({ plan_meses: 60, monto: 130900, precio_neto: 110000 });
    assert.equal(p.neto, 110000); assert.equal(p.iva, 20900); assert.equal(p.total, 130900); assert.equal(p.pactado, true); assert.equal(p.plan, PLANES_OV[2].plan);
  });
  test('Q09 C · y sin precio pactado, el de lista', () => assert.equal(planDeSolicitud({ plan_meses: 60, monto: 142800 }).neto, 120000));
});

describe('Lo que manda el editor se valida', async () => {
  const { validarContrato } = await import('../../src/services/ov/contratosEquipo.js');
  const ENTRADA = { motivo: 'renovacion', meses: 36, inicio: hoy, datos: { ...BASE, actividades: [{ codigo: '620200' }] } };
  const errores = (e) => { try { validarContrato(e, { hoy }); return {}; } catch (x) { return x.extra?.errores || { _: x.message }; } };
  test('Q10 P · lo completo pasa, con el último día a 36 meses', () => {
    const x = validarContrato(ENTRADA, { hoy });
    assert.equal(x.meses, 36); assert.equal(x.fin, finDeVigencia(hoy, 36));
  });
  test('Q11 C · sin motivo ni plazo', () => { const e = errores({ ...ENTRADA, motivo: 'otro', meses: 24 }); assert.ok(e.motivo); assert.ok(e.meses); });
  test('Q12 C · un precio de $500 no', () => assert.ok(errores({ ...ENTRADA, precioNeto: 500 }).precioNeto));
  test('Q13 P · el precio de lista no queda como «pactado»', () => assert.equal(validarContrato({ ...ENTRADA, precioNeto: '105.000' }, { hoy }).precioNeto, null));
  // 16-12-2026 (Felipe, FERNANDO FERRUZOLA OV-2026-2837): un contrato nuevo también puede partir en el pasado, hasta un año.
  test('Q14 P · un contrato nuevo de hace 3 meses sí', () => assert.equal(validarContrato({ ...ENTRADA, motivo: 'nuevo', inicio: sumarDias(hoy, -90) }, { hoy }).inicio, sumarDias(hoy, -90)));
  test('Q15 C · los datos del cliente se revisan como en la landing (RUT malo)', () => assert.ok(errores({ ...ENTRADA, datos: { ...ENTRADA.datos, rutEmpresa: `${rutPrueba(77990999).slice(0, -1)}${rutPrueba(77990999).endsWith('1') ? '2' : '1'}` } }).rutEmpresa));
  test('Q16 C · acuerdos de más de 4000 caracteres no', () => assert.ok(errores({ ...ENTRADA, acuerdos: 'x'.repeat(4001) }).acuerdos));
  test('Q17 C · un contrato nuevo de hace más de un año no', () => assert.match(errores({ ...ENTRADA, motivo: 'nuevo', inicio: sumarDias(hoy, -400) }).inicio || '', /más de un año/));
  test('Q18 P · hoy sí', () => assert.equal(validarContrato({ ...ENTRADA, inicio: hoy }, { hoy }).inicio, hoy));
  // Renovación atrasada (10-12-2026): parte el día después del vencimiento, aunque ya pasó.
  test('Q18b P · una renovación que parte hace 36 días sí, y el fin se cuenta desde ese inicio', () => {
    const inicio = sumarDias(hoy, -36);
    const x = validarContrato({ ...ENTRADA, meses: 12, inicio }, { hoy });
    assert.equal(x.inicio, inicio); assert.equal(x.fin, finDeVigencia(inicio, 12));
  });
  test('Q18c C · una renovación de hace más de un año no', () => assert.match(errores({ ...ENTRADA, inicio: sumarDias(hoy, -400) }).inicio || '', /más de un año/));
});

// ---------------------------------------------------------------------------
// Contra la base
// ---------------------------------------------------------------------------
let tx; let q; let org; let flow; let ce; let sol; let adm; let correos;
let hayColumna = false;
const enviados = [];
const EQUIPO = { usuarioId: null, nombre: 'QA contratos' };
const PDF = Buffer.from('%PDF-1.4\n% firmado QA equipo\n%%EOF');
const RUT = rutPrueba(77990888);

// Se mira al cargar: el «skip» de cada prueba se decide al definirla.
tx = await abrirTransaccion(); q = tx.q;
hayColumna = (await q(`SELECT 1 FROM information_schema.columns WHERE table_name = 'ov_solicitud' AND column_name = 'origen'`)).rows.length > 0;
if (!hayColumna) console.log('ℹ Falta aplicar 2026-11-14_ov_contratos_equipo.sql: las pruebas contra la base de los contratos del equipo no corren.');

before(async () => {
  if (!hayColumna) return;
  org = await orgVyO(q);
  process.env.OV_ORGANIZACION_ID = org;
  delete process.env.OV_MODO_PRUEBA;
  flow = flowDeMentira(q);
  ce = await import('../../src/services/ov/contratosEquipo.js');
  sol = await import('../../src/services/ov/solicitudes.js');
  adm = await import('../../src/services/ov/admin.js');
  correos = await import('../../src/services/ov/correos.js');
  correos.envioDePrueba.fn = async (o) => { enviados.push(o); return true; };
});
after(async () => { if (correos) correos.envioDePrueba.fn = null; await tx?.cerrar(); });

const sinMigracion = () => (hayColumna ? false : 'falta la migración 2026-11-14_ov_contratos_equipo.sql');
const DEPS = () => ({ crearEnlace: flow.crearEnlace, firmar: async () => ({ omitida: true }), emitir: async () => {}, modoPrueba: false, hoy });
const fila = async (id) => (await q('SELECT * FROM ov_solicitud WHERE id = $1', [id])).rows[0];

describe('Una renovación de punta a punta (firma antes que el pago)', () => {
  let empresa; let ct;
  before(async () => {
    if (!hayColumna) return;
    const { rows: [vieja] } = await q(`SELECT id FROM plan WHERE nombre = 'OFICINA VIRTUAL' AND organizacion_id = $1`, [org]);
    const { generateHash, encrypt } = await import('../../src/utils/crypto.js');
    ({ rows: [empresa] } = await q(
      `INSERT INTO empresa (razon_social, rut_hash, rut_encrypted, organizacion_id, plan_id) VALUES ('RENUEVA QA SPA', $1, $2, $3, $4) RETURNING id`,
      [generateHash(RUT), encrypt(RUT), org, vieja.id]));
    await q(`INSERT INTO empresa_plan (empresa_id, plan_id, principal) VALUES ($1, $2, true)`, [empresa.id, vieja.id]);
  });
  const entrada = (extra = {}) => ({
    empresaId: empresa.id, motivo: 'renovacion', meses: 36, inicio: hoy, precioNeto: 95000, acuerdos: 'Se mantiene el precio del período anterior.',
    datos: { ...BASE, razonSocial: 'RENUEVA QA SPA', rutEmpresa: RUT, actividades: [{ codigo: '620200' }] }, ...extra,
  });

  test('Q20 P · buscar la empresa por nombre y por RUT; sale con su oficina virtual', { skip: sinMigracion() }, async () => {
    const porNombre = await ce.buscarEmpresas(org, 'RENUEVA QA');
    assert.equal(porNombre[0]?.id, empresa.id); assert.equal(porNombre[0].planOv, 'OFICINA VIRTUAL');
    assert.equal((await ce.buscarEmpresas(org, RUT))[0]?.id, empresa.id);
  });
  test('Q21 P · sin contrato previo, los datos salen del CRM y sugiere «renovación»', { skip: sinMigracion() }, async () => {
    const p = await ce.prepararDesdeEmpresa(org, empresa.id, { hoy });
    assert.equal(p.datos.razonSocial, 'RENUEVA QA SPA'); assert.equal(p.origenDatos, 'la ficha del CRM'); assert.equal(p.sugerido.motivo, 'renovacion');
  });
  test('Q22 P · guardar el borrador: monto con el precio pactado, versión +AE y su PDF', { skip: sinMigracion() }, async () => {
    ct = await ce.guardarContrato(org, entrada(), EQUIPO, { hoy });
    const s = await fila(ct.id);
    assert.equal(s.estado, 'borrador_generado'); assert.equal(s.origen, 'equipo'); assert.equal(s.motivo, 'renovacion');
    assert.equal(Number(s.monto), 113050); assert.equal(s.precio_neto, 95000); assert.match(s.contrato_version, /\+AE$/);
    assert.equal(s.empresa_id, empresa.id);
    assert.equal(ct.documentos.filter((d) => d.tipo === 'borrador').length, 1);
  });
  test('Q23 P · editarlo cambia el monto y deja un borrador nuevo', { skip: sinMigracion() }, async () => {
    ct = await ce.guardarContrato(org, { ...entrada({ precioNeto: 100000 }), id: ct.id }, EQUIPO, { hoy });
    assert.equal(Number((await fila(ct.id)).monto), 119000);
    assert.equal(ct.documentos.filter((d) => d.tipo === 'borrador').length, 2);
  });
  test('Q24 P · enviar: queda fijo, con enlace de Flow por el monto y correo con el contrato', { skip: sinMigracion() }, async () => {
    enviados.length = 0;
    const r = await ce.enviarContrato(org, ct.id, EQUIPO, DEPS());
    const s = await fila(ct.id);
    assert.equal(s.estado, 'aceptada'); assert.equal(s.migrup_estado, 'pendiente'); assert.ok(s.pago_flow_id); assert.equal(s.pagado_at, null);
    assert.equal(s.doc_estado, null, 'la factura espera el pago');
    assert.equal(flow.llamadas.at(-1).monto, 119000);
    assert.ok(r.urlPago); assert.deepEqual(r.avisos, []);
    const correo = enviados.find((o) => /contrato para firmar/.test(o.subject));
    assert.ok(correo, 'no salió el correo del contrato'); assert.match(correo.html, /Pagar \$119\.000/); assert.equal(correo.attachments?.length, 1);
  });
  test('Q25 C · enviado ya no se edita ni se descarta', { skip: sinMigracion() }, async () => {
    await assert.rejects(ce.guardarContrato(org, { ...entrada(), id: ct.id }, EQUIPO, { hoy }), (e) => e.status === 409);
    await assert.rejects(ce.descartarContrato(org, ct.id), (e) => e.status === 409);
  });
  test('Q26 C · firmado sin pagar: NO hay alta en el CRM ni correo final todavía', { skip: sinMigracion() }, async () => {
    enviados.length = 0;
    await adm.subirFirmado(org, ct.id, { pdf: PDF }, EQUIPO);
    const s = await fila(ct.id);
    assert.equal(s.estado, 'firmada'); assert.equal(s.alta_at, null); assert.equal(s.correo_entregado_at, null);
    assert.equal(enviados.length, 0);
  });
  test('Q27 P · llega el pago: factura pendiente, alta en el CRM y correo final', { skip: sinMigracion() }, async () => {
    enviados.length = 0;
    const s0 = await fila(ct.id);
    const pago = await flowConfirma(q, s0.pago_flow_id, 'pagado');
    const r = await sol.enTransaccion(async (c) => sol.marcarPagadoEquipo(c, (await c.query('SELECT * FROM ov_solicitud WHERE id = $1 FOR UPDATE', [ct.id])).rows[0], pago));
    assert.equal(r.recien, true); assert.equal(r.s.doc_estado, 'pendiente');
    await sol.efectosDePagoEquipo(r.s, { emitir: async () => {}, firmar: async () => ({ omitida: true }) });
    const s = await fila(ct.id);
    assert.ok(s.pagado_at); assert.ok(s.alta_at); assert.equal(s.estado, 'entregada');
    assert.ok(enviados.some((o) => /está firmado/.test(o.subject)), 'no salió el correo final');
  });
  test('Q28 P · la renovación reemplaza la oficina vieja: queda solo la de 3 años, a $100.000', { skip: sinMigracion() }, async () => {
    const { rows } = await q(
      `SELECT p.nombre, ep.precio_pactado, ep.fecha_termino IS NULL AS vigente FROM empresa_plan ep JOIN plan p ON p.id = ep.plan_id WHERE ep.empresa_id = $1 ORDER BY p.nombre`, [empresa.id]);
    const vigentes = rows.filter((r) => r.vigente);
    assert.deepEqual(vigentes.map((r) => r.nombre), ['OFICINA VIRTUAL ONLINE 3 AÑOS']);
    assert.equal(Number(vigentes[0].precio_pactado), 100000);
    assert.ok(rows.some((r) => r.nombre === 'OFICINA VIRTUAL' && !r.vigente), 'la oficina vieja no se dio de baja');
  });
  test('Q29 P · el cobro del período: PAGADO, $100.000 neto, ligado al plan nuevo', { skip: sinMigracion() }, async () => {
    const { rows: [c] } = await q(
      `SELECT cm.estado, cm.monto_esperado, p.nombre FROM cobro_mensual cm JOIN empresa_plan ep ON ep.id = cm.empresa_plan_id JOIN plan p ON p.id = ep.plan_id
        WHERE cm.empresa_id = $1`, [empresa.id]);
    assert.equal(c.estado, 'PAGADA'); assert.equal(Number(c.monto_esperado), 100000); assert.equal(c.nombre, 'OFICINA VIRTUAL ONLINE 3 AÑOS');
  });
  test('Q30 P · la factura sale por el precio pactado', { skip: sinMigracion() }, async () => {
    const { datosParaRobot } = await import('../../src/services/ov/documentoTributario.js');
    const s = await fila(ct.id);
    const d = datosParaRobot(s, sol.datosDe(s), org);
    assert.equal(JSON.stringify(d).includes('100000'), true);
  });
  test('Q31 P · la próxima vez, los datos salen de este contrato y el inicio es el día después', { skip: sinMigracion() }, async () => {
    const p = await ce.prepararDesdeEmpresa(org, empresa.id, { hoy });
    assert.match(p.origenDatos, /su contrato/); assert.equal(p.sugerido.inicio, sumarDias((await fila(ct.id)).fin_vigencia.toISOString().slice(0, 10), 1));
  });
});

describe('Pago antes que la firma, y descartar', () => {
  let empresa; let libre; let ct;
  before(async () => {
    if (!hayColumna) return;
    ({ rows: [empresa] } = await q(`INSERT INTO empresa (razon_social, organizacion_id) VALUES ('NUEVO QA SPA', $1) RETURNING id`, [org]));
    // Otra empresa (otro RUT): desde el 11-12-2026 una empresa con un contrato
    // enviado y sin firmar (el de Q41) no puede tener otro.
    ({ rows: [libre] } = await q(`INSERT INTO empresa (razon_social, organizacion_id) VALUES ('LIBRE QA SPA', $1) RETURNING id`, [org]));
  });
  test('Q40 P · contrato nuevo, pagado primero: al firmar sale todo', { skip: sinMigracion() }, async () => {
    ct = await ce.guardarContrato(org, {
      empresaId: empresa.id, motivo: 'nuevo', meses: 12, inicio: hoy,
      datos: { ...BASE, razonSocial: 'NUEVO QA SPA', rutEmpresa: rutPrueba(77990777), actividades: [{ codigo: '620200' }] },
    }, EQUIPO, { hoy });
    await ce.enviarContrato(org, ct.id, EQUIPO, DEPS());
    const s0 = await fila(ct.id);
    const pago = await flowConfirma(q, s0.pago_flow_id, 'pagado');
    const r = await sol.enTransaccion(async (c) => sol.marcarPagadoEquipo(c, (await c.query('SELECT * FROM ov_solicitud WHERE id = $1 FOR UPDATE', [ct.id])).rows[0], pago));
    await sol.efectosDePagoEquipo(r.s, { emitir: async () => {}, firmar: async () => ({ omitida: true }) });
    assert.equal((await fila(ct.id)).alta_at, null, 'sin firma no hay alta');
    enviados.length = 0;
    await adm.subirFirmado(org, ct.id, { pdf: PDF }, EQUIPO);
    const s = await fila(ct.id);
    assert.ok(s.alta_at); assert.equal(s.estado, 'entregada'); assert.ok(enviados.some((o) => /está firmado/.test(o.subject)));
  });
  test('Q41 C · un pago por otro monto no se marca', { skip: sinMigracion() }, async () => {
    const otro = await ce.guardarContrato(org, {
      empresaId: empresa.id, motivo: 'renovacion', meses: 12, inicio: hoy,
      datos: { ...BASE, razonSocial: 'NUEVO QA SPA', rutEmpresa: rutPrueba(77990777), actividades: [{ codigo: '620200' }] },
    }, EQUIPO, { hoy });
    await ce.enviarContrato(org, otro.id, EQUIPO, DEPS());
    const r = await sol.enTransaccion(async (c) => sol.marcarPagadoEquipo(c, (await c.query('SELECT * FROM ov_solicitud WHERE id = $1 FOR UPDATE', [otro.id])).rows[0], { id: (await fila(otro.id)).pago_flow_id, monto: 1000 }));
    assert.equal(r.recien, false); assert.equal((await fila(otro.id)).pagado_at, null);
  });
  test('Q42 P · un borrador sin enviar se descarta', { skip: sinMigracion() }, async () => {
    const b = await ce.guardarContrato(org, {
      empresaId: libre.id, motivo: 'nuevo', meses: 60, inicio: hoy,
      datos: { ...BASE, razonSocial: 'LIBRE QA SPA', rutEmpresa: rutPrueba(77990778), actividades: [{ codigo: '620200' }] },
    }, EQUIPO, { hoy });
    await ce.descartarContrato(org, b.id);
    assert.equal(await fila(b.id), undefined);
  });
  test('Q43 C · otra organización no ve ni toca el contrato', { skip: sinMigracion() }, async () => {
    const { rows: [otra] } = await q(`SELECT id FROM organizacion WHERE id <> $1 LIMIT 1`, [org]);
    await assert.rejects(ce.verContrato(otra.id, ct.id), (e) => e.status === 404);
    await assert.rejects(ce.enviarContrato(otra.id, ct.id, EQUIPO, DEPS()), (e) => e.status === 404);
  });
  // 16-12-2026: «el tipo paga y se hace el contrato» (Felipe). Sin pagar no sube a MiGrup.
  test('Q45 P · enviar sin pagar NO sube a MiGrup; al pagar sube, con su tarea', { skip: sinMigracion() }, async () => {
    const b = await ce.guardarContrato(org, {
      empresaId: libre.id, motivo: 'nuevo', meses: 12, inicio: hoy,
      datos: { ...BASE, razonSocial: 'LIBRE QA SPA', rutEmpresa: rutPrueba(77990778), actividades: [{ codigo: '620200' }] },
    }, EQUIPO, { hoy });
    const aMigrup = [];
    const firmar = async (id) => { aMigrup.push(id); return { ok: true }; };
    await ce.enviarContrato(org, b.id, EQUIPO, { ...DEPS(), firmar });
    await new Promise((r) => setImmediate(r));
    let s = await fila(b.id);
    assert.deepEqual(aMigrup, [], 'sin pagar no va a MiGrup');
    assert.equal(s.migrup_estado, 'pendiente'); assert.equal(s.tarea_id, null, 'sin pagar no hay tarea de MiGrup');
    const pago = await flowConfirma(q, s.pago_flow_id, 'pagado');
    const r = await sol.enTransaccion(async (c) => sol.marcarPagadoEquipo(c, (await c.query('SELECT * FROM ov_solicitud WHERE id = $1 FOR UPDATE', [b.id])).rows[0], pago));
    await sol.efectosDePagoEquipo(r.s, { emitir: async () => {}, firmar });
    await new Promise((r2) => setImmediate(r2));
    s = await fila(b.id);
    assert.deepEqual(aMigrup, [b.id], 'pagado: sube a MiGrup');
    assert.ok(s.tarea_id, 'pagado: queda la tarea de respaldo');
  });
  test('Q46 C · el robot no toma un contrato del equipo sin pagar, aunque se le pida', { skip: sinMigracion() }, async () => {
    const { rows: [e] } = await q(`INSERT INTO empresa (razon_social, organizacion_id) VALUES ('SIN PAGAR QA SPA', $1) RETURNING id`, [org]);
    const b = await ce.guardarContrato(org, {
      empresaId: e.id, motivo: 'nuevo', meses: 12, inicio: hoy,
      datos: { ...BASE, razonSocial: 'SIN PAGAR QA SPA', rutEmpresa: rutPrueba(77990779), actividades: [{ codigo: '620200' }] },
    }, EQUIPO, { hoy });
    await ce.enviarContrato(org, b.id, EQUIPO, DEPS());
    const firma = await import('../../src/services/ov/firmaMigrup.js');
    let abrio = false;
    const r = await firma.enviarAFirma(b.id, { activo: true, modoPrueba: false, enPruebaReal: false, abrirSesion: async () => { abrio = true; throw new Error('no debía abrir'); } });
    assert.equal(r.esperaPago, true); assert.equal(abrio, false);
    assert.equal((await fila(b.id)).migrup_estado, 'pendiente');
  });
  test('Q44 P · la lista del módulo trae solo los contratos del equipo', { skip: sinMigracion() }, async () => {
    const l = await ce.listarContratos(org);
    assert.ok(l.length >= 2); assert.ok(l.every((x) => x.motivo === 'nuevo' || x.motivo === 'renovacion'));
  });
});

// ---------------------------------------------------------------------------
// VENCIMIENTOS (14-11-2026): «si se me vence cualquier plan me debería indicar
// qué plan tiene y así renovar… seamos muy rigurosos» (Felipe).
// ---------------------------------------------------------------------------
describe('Vencimientos: qué plan tiene cada cliente y cuándo vence', () => {
  const emp = {};
  const mes = (n) => `(date_trunc('month', '${hoy}'::date) + make_interval(months => ${Number(n)}))::date`;
  before(async () => {
    if (!hayColumna) return;
    const plan = async (nombre) => (await q(`SELECT id FROM plan WHERE nombre = $1 AND organizacion_id = $2`, [nombre, org])).rows[0].id;
    const anual = await plan('OFICINA VIRTUAL'); const mensual = await plan('OFICINA VIRTUAL MENSUAL');
    const crear = async (clave, razon, planId, cobroHace) => {
      const { rows: [e] } = await q(`INSERT INTO empresa (razon_social, organizacion_id, plan_id) VALUES ($1, $2, $3) RETURNING id`, [razon, org, planId]);
      const { rows: [ep] } = await q(`INSERT INTO empresa_plan (empresa_id, plan_id, principal) VALUES ($1, $2, true) RETURNING id`, [e.id, planId]);
      if (cobroHace !== null) {
        await q(`INSERT INTO cobro_mensual (organizacion_id, empresa_id, empresa_plan_id, periodo, monto_esperado, estado, folio)
                 VALUES ($1, $2, $3, ${mes(-cobroHace)}, 70000, 'PAGADA', $4)`, [org, e.id, ep.id, `QA${clave}`]);
      }
      emp[clave] = e.id;
    };
    await crear('vencido', 'VENCE QA VENCIDA SPA', anual, 13);
    await crear('porVencer', 'VENCE QA PRONTO SPA', anual, 11);
    await crear('vigente', 'VENCE QA VIGENTE SPA', anual, 2);
    await crear('mensual', 'VENCE QA MENSUAL SPA', mensual, 1);
    await crear('sinFecha', 'VENCE QA SIN FECHA SPA', anual, null);
  });
  const de = async (clave) => (await ce.vencimientos(org, { hoy })).lista.find((x) => x.empresaId === emp[clave]);

  test('Q50 P · facturado hace 13 meses (anual): vencido, con el plan y el precio', { skip: sinMigracion() }, async () => {
    const x = await de('vencido');
    assert.equal(x.estado, 'vencido'); assert.ok(x.dias < 0);
    assert.equal(x.plan, 'OFICINA VIRTUAL'); assert.equal(x.precio, 70000); assert.equal(x.periodicidad, 'anual');
  });
  test('Q51 P · la fecha estimada dice de qué factura sale y no se presenta como exacta', { skip: sinMigracion() }, async () => {
    const x = await de('vencido');
    assert.equal(x.fuente.tipo, 'factura'); assert.equal(x.fuente.exacta, false); assert.match(x.fuente.texto, /factura N° QAvencido/);
  });
  test('Q52 P · facturado hace 11 meses: por vencer (dentro de 60 días)', { skip: sinMigracion() }, async () => {
    const x = await de('porVencer');
    assert.equal(x.estado, 'por_vencer'); assert.ok(x.dias >= 0 && x.dias <= 60, `${x.dias} días`);
  });
  test('Q53 P · facturado hace 2 meses: vigente', { skip: sinMigracion() }, async () => assert.equal((await de('vigente')).estado, 'vigente'));
  test('Q54 C · un plan mensual no vence', { skip: sinMigracion() }, async () => {
    const x = await de('mensual'); assert.equal(x.estado, 'mensual'); assert.equal(x.vence, null);
  });
  test('Q55 C · sin contrato ni cobros: «sin fecha», nunca una fecha inventada', { skip: sinMigracion() }, async () => {
    const x = await de('sinFecha'); assert.equal(x.estado, 'sin_fecha'); assert.equal(x.vence, null); assert.equal(x.fuente.tipo, 'sin_datos');
  });
  test('Q56 P · un contrato firmado en el sistema da la fecha EXACTA (la renovación de antes)', { skip: sinMigracion() }, async () => {
    const { rows: [e] } = await q(`SELECT id FROM empresa WHERE razon_social = 'RENUEVA QA SPA' AND organizacion_id = $1`, [org]);
    const x = (await ce.vencimientos(org, { hoy })).lista.find((y) => y.empresaId === e.id);
    assert.equal(x.fuente.tipo, 'contrato'); assert.equal(x.fuente.exacta, true); assert.equal(x.plan, 'OFICINA VIRTUAL ONLINE 3 AÑOS');
    assert.equal(x.vence, finDeVigencia(hoy, 36));
  });
  test('Q57 P · la lista empieza por lo vencido y lo que vence antes', { skip: sinMigracion() }, async () => {
    const { lista } = await ce.vencimientos(org, { hoy });
    const orden = { vencido: 0, por_vencer: 1, sin_fecha: 2, vigente: 3, mensual: 4 };
    for (let i = 1; i < lista.length; i++) assert.ok(orden[lista[i - 1].estado] <= orden[lista[i].estado], `${lista[i - 1].estado} antes de ${lista[i].estado}`);
  });
  // Desde el 10-12-2026 (a1ea0c9) la renovación atrasada sigue donde terminó la
  // anterior, para no dejar un hueco sin contrato; más de un año atrás, parte hoy.
  test('Q58 P · renovar un vencido sigue desde el día después de su vencimiento', { skip: sinMigracion() }, async () => {
    const p = await ce.prepararDesdeEmpresa(org, emp.vencido, { hoy });
    assert.equal(p.sugerido.inicio, sumarDias(p.planActual.vence, 1)); assert.ok(p.sugerido.inicio < hoy); assert.equal(p.sugerido.motivo, 'renovacion'); assert.equal(p.planActual.plan, 'OFICINA VIRTUAL');
  });
  test('Q59 P · renovar uno por vencer empieza el día después de su vencimiento, con el mismo plazo', { skip: sinMigracion() }, async () => {
    const x = await de('porVencer');
    const p = await ce.prepararDesdeEmpresa(org, emp.porVencer, { hoy });
    assert.equal(p.sugerido.inicio, sumarDias(x.vence, 1)); assert.equal(p.sugerido.meses, 12);
  });
  test('Q60 P · con una renovación sin terminar, la lista lo dice (no se duplica)', { skip: sinMigracion() }, async () => {
    const b = await ce.guardarContrato(org, {
      empresaId: emp.porVencer, motivo: 'renovacion', meses: 12, inicio: hoy,
      datos: { ...BASE, razonSocial: 'VENCE QA PRONTO SPA', rutEmpresa: rutPrueba(77990666), actividades: [{ codigo: '620200' }] },
    }, EQUIPO, { hoy });
    const x = await de('porVencer');
    assert.equal(x.renovacionEnCurso?.id, b.id);
  });
});

// ---------------------------------------------------------------------------
// LOS DATOS DEL CONTRATO QUEDAN EN LA FICHA (17-11-2026). «Debe quedar
// guardado al 100%» (Felipe), con el caso de LINFEL TRANSPORTES: la ficha
// tenía otros datos y el contrato trae correo, teléfono y representante nuevos.
// ---------------------------------------------------------------------------
describe('El alta deja la ficha con los datos del contrato', () => {
  const RUT_F = rutPrueba(77990555);
  const RUT_OTRO_REP = rutPrueba(15990555);
  const REP = rutPrueba(15990666);
  let empresa; let persona; let ct;
  before(async () => {
    if (!hayColumna) return;
    const { generateHash, encrypt } = await import('../../src/utils/crypto.js');
    ({ rows: [empresa] } = await q(
      `INSERT INTO empresa (razon_social, rut_hash, rut_encrypted, organizacion_id, giro, email_corporativo, telefono_corporativo, nombre_rep, rut_rep_hash)
       VALUES ('FICHA VIEJA QA LTDA', $1, $2, $3, 'Por definir', 'viejo@ejemplo.invalid', '+56911111111', 'Otro Representante', $4) RETURNING id`,
      [generateHash(RUT_F), encrypt(RUT_F), org, generateHash(RUT_OTRO_REP)]));
    await q(`INSERT INTO empresa_representante (empresa_id, nombre, rut_hash, email, principal, orden) VALUES ($1, 'Otro Representante', $2, 'otro@ejemplo.invalid', true, 0)`,
      [empresa.id, generateHash(RUT_OTRO_REP)]);
    ({ rows: [persona] } = await q(
      `INSERT INTO persona (nombre, apellidos, rut_hash, organizacion_id, direccion, comuna, estado, origen) VALUES ('Ana', 'Pérez Soto', $1, $2, 'Calle Antigua 1', 'Santiago', 'activo', 'web') RETURNING id`,
      [generateHash(REP), org]));
    await q(`INSERT INTO persona_correo (persona_id, correo, correo_norm, tipo, principal) VALUES ($1, 'ana.vieja@ejemplo.invalid', 'ana.vieja@ejemplo.invalid', 'personal', true)`, [persona.id]);
  });

  test('Q70 C · un contrato con OTRO RUT que el de la ficha no se guarda', { skip: sinMigracion() }, async () => {
    await assert.rejects(ce.guardarContrato(org, {
      empresaId: empresa.id, motivo: 'renovacion', meses: 12, inicio: hoy,
      datos: { ...BASE, repRut: REP, razonSocial: 'FICHA NUEVA QA SPA', rutEmpresa: rutPrueba(77990556), actividades: [{ codigo: '620200' }] },
    }, EQUIPO, { hoy }), (e) => e.status === 409 && /no es el de FICHA VIEJA QA LTDA/.test(e.message));
  });
  test('Q71 P · firmado y pagado: la empresa queda con razón social, giro, correo, teléfono y representante del contrato', { skip: sinMigracion() }, async () => {
    ct = await ce.guardarContrato(org, {
      empresaId: empresa.id, motivo: 'renovacion', meses: 12, inicio: hoy,
      datos: { ...BASE, repRut: REP, razonSocial: 'FICHA NUEVA QA SPA', rutEmpresa: RUT_F, actividades: [{ codigo: '620200' }] },
    }, EQUIPO, { hoy });
    await ce.enviarContrato(org, ct.id, EQUIPO, DEPS());
    const pago = await flowConfirma(q, (await fila(ct.id)).pago_flow_id, 'pagado');
    const r = await sol.enTransaccion(async (c) => sol.marcarPagadoEquipo(c, (await c.query('SELECT * FROM ov_solicitud WHERE id = $1 FOR UPDATE', [ct.id])).rows[0], pago));
    await sol.efectosDePagoEquipo(r.s, { emitir: async () => {}, firmar: async () => ({ omitida: true }) });
    await adm.subirFirmado(org, ct.id, { pdf: PDF }, EQUIPO);
    assert.ok((await fila(ct.id)).alta_at, 'no se dio de alta');
    const { rows: [e] } = await q(`SELECT razon_social, giro, tipo_cliente, email_corporativo, telefono_corporativo, whatsapp, nombre_rep, rut_rep_hash FROM empresa WHERE id = $1`, [empresa.id]);
    const { generateHash } = await import('../../src/utils/crypto.js');
    assert.equal(e.razon_social, 'FICHA NUEVA QA SPA'); assert.notEqual(e.giro, 'Por definir'); assert.equal(e.tipo_cliente, 'Empresa');
    assert.equal(e.email_corporativo, BASE.repCorreo); assert.equal(e.telefono_corporativo, BASE.repTelefono); assert.equal(e.whatsapp, BASE.repTelefono);
    assert.equal(e.nombre_rep, BASE.repNombre); assert.equal(e.rut_rep_hash, generateHash(REP));
  });
  test('Q72 P · quien firmó queda como representante principal; el anterior sigue en la lista', { skip: sinMigracion() }, async () => {
    const { rows } = await q(`SELECT nombre, email, telefono, principal FROM empresa_representante WHERE empresa_id = $1 ORDER BY principal DESC`, [empresa.id]);
    assert.equal(rows.length, 2);
    assert.deepEqual([rows[0].nombre, rows[0].email, rows[0].telefono, rows[0].principal], [BASE.repNombre, BASE.repCorreo, BASE.repTelefono, true]);
    assert.deepEqual([rows[1].nombre, rows[1].principal], ['Otro Representante', false]);
  });
  test('Q73 P · la persona del representante: dirección del contrato y su correo como principal (el viejo queda)', { skip: sinMigracion() }, async () => {
    const { rows: [p] } = await q(`SELECT direccion, comuna FROM persona WHERE id = $1`, [persona.id]);
    assert.deepEqual([p.direccion, p.comuna], [BASE.repDireccion, BASE.repComuna]);
    const { rows: c } = await q(`SELECT correo_norm, principal FROM persona_correo WHERE persona_id = $1 ORDER BY principal DESC`, [persona.id]);
    assert.deepEqual(c.map((x) => [x.correo_norm, x.principal]), [[BASE.repCorreo, true], ['ana.vieja@ejemplo.invalid', false]]);
    const { rows: t } = await q(`SELECT telefono, principal FROM persona_telefono WHERE persona_id = $1`, [persona.id]);
    assert.deepEqual(t.map((x) => [x.telefono, x.principal]), [[BASE.repTelefono, true]]);
  });
  test('Q74 P · lo que cambió queda anotado (antes → ahora) en el historial y en la auditoría de la ficha', { skip: sinMigracion() }, async () => {
    const { rows: ev } = await q(`SELECT detalle FROM ov_evento WHERE solicitud_id = $1 AND detalle LIKE '%ficha actualizada%'`, [ct.id]);
    assert.equal(ev.length, 1); assert.match(ev[0].detalle, /razón social: «FICHA VIEJA QA LTDA» → «FICHA NUEVA QA SPA»/); assert.match(ev[0].detalle, /correo: «viejo@ejemplo\.invalid»/);
    const { rows: au } = await q(`SELECT accion FROM empresa_auditoria WHERE empresa_id = $1`, [empresa.id]);
    assert.deepEqual(au.map((x) => x.accion), ['datos_contrato_ov']);
  });
});

describe('La vista previa es el PDF real', () => {
  test('Q75 P · con datos a medias sale el PDF, y con la marca si es de prueba', { skip: sinMigracion() }, async () => {
    const limpio = await ce.vistaPdf({ ...BASE, repTelefono: '', meses: 12 }, { hoy });
    const prueba = await ce.vistaPdf({ ...BASE, folio: 'PRUEBA-2026-0001', meses: 12 }, { hoy });
    assert.equal(limpio.subarray(0, 5).toString(), '%PDF-'); assert.equal(prueba.subarray(0, 5).toString(), '%PDF-');
    assert.notEqual(limpio.length, prueba.length);
  });
});

// ---------------------------------------------------------------------------
// PAGO POR TRANSFERENCIA (17-11-2026): «se marcaría como pagado o por pagar y
// hace todo el recorrido» (Felipe). El mismo camino que un pago de Flow, sin
// enlace de Flow, y solo un administrador lo marca.
// ---------------------------------------------------------------------------
describe('Pagado por transferencia: el mismo recorrido sin Flow', () => {
  const ADMIN = { ...EQUIPO, rol: 'Administrador' };
  const ROBOT = () => ({ robot: robotDeMentira(q).robot, credenciales: CREDENCIALES, puedeUsarCuenta: async () => true, candado: CANDADO_LIBRE });
  const RUT_T = rutPrueba(77990111);
  let empresa; let ct; let porPagar; let enlaceViejo;
  const emitidos = [];
  const deps = (extra = {}) => ({ ...DEPS(), emitir: async (id) => { emitidos.push(id); }, ...extra });
  // El primero usa la empresa de arriba; los demás, una empresa y un RUT propios
  // (la factura de Q81 deja el RUT en otra ficha y el contrato ya no calza).
  let n = 0;
  const nuevo = async (meses = 12) => {
    let emp = empresa; let rut = RUT_T;
    if (n++ > 0) {
      ({ rows: [emp] } = await q(`INSERT INTO empresa (razon_social, organizacion_id) VALUES ($1, $2) RETURNING id`, [`TRANSFIERE QA ${n} SPA`, org]));
      rut = rutPrueba(77990200 + n);
    }
    return ce.guardarContrato(org, {
      empresaId: emp.id, motivo: 'nuevo', meses, inicio: hoy,
      datos: { ...BASE, razonSocial: `TRANSFIERE QA${n > 1 ? ` ${n}` : ''} SPA`, rutEmpresa: rut, actividades: [{ codigo: '620200' }] },
    }, EQUIPO, { hoy });
  };
  const eventos = async (id, texto) => (await q(`SELECT detalle FROM ov_evento WHERE solicitud_id = $1 AND detalle LIKE $2`, [id, `%${texto}%`])).rows;
  before(async () => {
    if (!hayColumna) return;
    ({ rows: [empresa] } = await q(`INSERT INTO empresa (razon_social, organizacion_id) VALUES ('TRANSFIERE QA SPA', $1) RETURNING id`, [org]));
  });

  test('Q80 P · «Ya pagó» al enviar: sin enlace de Flow, pagado con su constancia y correo sin botón de pago', { skip: sinMigracion() }, async () => {
    ct = await nuevo();
    const antes = flow.llamadas.length;
    enviados.length = 0; emitidos.length = 0;
    const ayer = sumarDias(hoy, -1);
    const r = await ce.enviarContrato(org, ct.id, ADMIN, deps({ pago: { yaPagado: true, fecha: ayer, nota: 'BCI op. 123' } }));
    const s = await fila(ct.id);
    assert.equal(s.estado, 'aceptada'); assert.ok(s.pagado_at); assert.equal(s.pago_flow_id, null);
    assert.equal(sol.dia(s.pagado_at), ayer, 'el pago queda con la fecha de la transferencia');
    assert.equal(flow.llamadas.length, antes, 'no debía crear un enlace de Flow'); assert.equal(r.urlPago, null);
    assert.equal(s.doc_estado, 'pendiente');
    await new Promise((ok) => { setImmediate(ok); });
    assert.deepEqual(emitidos, [ct.id], 'la factura sale al tiro');
    const ev = await eventos(ct.id, sol.PAGO_MANUAL);
    assert.equal(ev.length, 1); assert.match(ev[0].detalle, /QA contratos/); assert.match(ev[0].detalle, /BCI op\. 123/);
    const correo = enviados.find((o) => /contrato para firmar/.test(o.subject));
    assert.ok(correo); assert.doesNotMatch(correo.html, /Pagar \$/); assert.match(correo.html, /Ya recibimos tu pago/);
    assert.equal(r.contrato.pagoMedio, 'transferencia'); assert.equal(r.contrato.pagadoEl, ayer);
  });
  test('Q81 P · la factura sale sin pago de Flow y queda PAGADA por transferencia, con su fecha', { skip: sinMigracion() }, async () => {
    const { emitirDocumento } = await import('../../src/services/ov/documentoTributario.js');
    const res = await emitirDocumento(ct.id, ROBOT());
    assert.equal(res.ok, true, res.motivo); assert.equal(res.pagada, true);
    const s = await fila(ct.id);
    assert.equal(s.doc_estado, 'emitido');
    const { rows: [cb] } = await q(`SELECT estado, medio_pago, fecha_pago, pago_nota FROM cobro_mensual WHERE TRIM(folio) = $1`, [s.doc_folio]);
    assert.equal(cb.estado, 'PAGADA'); assert.equal(cb.medio_pago, 'transferencia');
    assert.equal(sol.dia(cb.fecha_pago), sumarDias(hoy, -1)); assert.match(cb.pago_nota, /BCI op\. 123/);
  });
  test('Q82 P · al firmar: alta en el CRM y correo final, sin esperar a Flow', { skip: sinMigracion() }, async () => {
    enviados.length = 0;
    await adm.subirFirmado(org, ct.id, { pdf: PDF }, EQUIPO);
    const s = await fila(ct.id);
    assert.equal(s.estado, 'entregada'); assert.ok(s.alta_at);
    assert.ok(enviados.some((o) => /está firmado/.test(o.subject)), 'no salió el correo final');
  });
  test('Q83 C · modo prueba encendido: un contrato REAL no se envía (quedaba pagado sin cobrar)', { skip: sinMigracion() }, async () => {
    const b = await nuevo();
    await assert.rejects(ce.enviarContrato(org, b.id, ADMIN, deps({ modoPrueba: true })), (e) => e.status === 409 && /modo prueba/.test(e.message));
    const s0 = await fila(b.id);
    assert.equal(s0.estado, 'borrador_generado'); assert.equal(s0.pagado_at, null);
    // La red de seguridad sigue: un «pagado» sin constancia no abre el robot del SII.
    await q(`UPDATE ov_solicitud SET estado = 'aceptada', pagado_at = now(), doc_tipo = 'factura', doc_estado = 'pendiente' WHERE id = $1`, [b.id]);
    const { emitirDocumento } = await import('../../src/services/ov/documentoTributario.js');
    const robot = robotDeMentira(q);
    const res = await emitirDocumento(b.id, { ...ROBOT(), robot: robot.robot });
    assert.equal(res.ok, false); assert.equal(robot.llamadas.length, 0, 'el robot del SII no debía abrirse');
    assert.equal((await fila(b.id)).doc_estado, 'tarea_manual');
  });
  test('Q84 C · sin ser administrador no se marca pagado: ni al enviar ni después', { skip: sinMigracion() }, async () => {
    const b = await nuevo();
    await assert.rejects(ce.enviarContrato(org, b.id, EQUIPO, deps({ pago: { yaPagado: true, fecha: hoy } })), (e) => e.status === 403);
    assert.equal((await fila(b.id)).estado, 'borrador_generado', 'no debía quedar enviado');
    await ce.enviarContrato(org, b.id, EQUIPO, deps());
    await assert.rejects(ce.registrarPagoContrato(org, b.id, EQUIPO, { fecha: hoy }, deps()), (e) => e.status === 403);
    await assert.rejects(ce.registrarPagoContrato(org, b.id, { ...EQUIPO, rol: 'Consultor' }, { fecha: hoy }, deps()), (e) => e.status === 403);
    assert.equal((await fila(b.id)).pagado_at, null);
  });
  test('Q85 P · enviado «por pagar», firma y transfiere después: queda pagado, suelta el enlace y se cierra todo', { skip: sinMigracion() }, async () => {
    porPagar = await nuevo(36);
    await ce.enviarContrato(org, porPagar.id, EQUIPO, deps());
    enlaceViejo = (await fila(porPagar.id)).pago_flow_id;
    assert.ok(enlaceViejo);
    await adm.subirFirmado(org, porPagar.id, { pdf: PDF }, EQUIPO);
    assert.equal((await fila(porPagar.id)).alta_at, null, 'sin pago no hay alta');
    enviados.length = 0;
    const r = await ce.registrarPagoContrato(org, porPagar.id, ADMIN, { fecha: hoy, nota: 'Santander' }, deps());
    const s = await fila(porPagar.id);
    assert.ok(s.pagado_at); assert.equal(s.pago_flow_id, null); assert.equal(r.contrato.pagoMedio, 'transferencia');
    assert.equal(s.estado, 'entregada'); assert.ok(s.alta_at); assert.ok(enviados.some((o) => /está firmado/.test(o.subject)));
    assert.equal((await eventos(porPagar.id, 'sigue cobrable')).length, 1, 'falta el aviso de anular el enlace de Flow');
    // Sin factura todavía (el robot no corrió): el cobro del alta nace PAGADO por transferencia.
    const { rows: [cb] } = await q(
      `SELECT estado, medio_pago, nota_precio FROM cobro_mensual WHERE empresa_id = $1 AND nota_precio LIKE $2 ORDER BY created_at DESC LIMIT 1`,
      [s.empresa_id, `%${s.codigo}%`]);
    assert.ok(cb, 'no se creó el cobro del alta');
    assert.equal(cb.estado, 'PAGADA'); assert.equal(cb.medio_pago, 'transferencia'); assert.match(cb.nota_precio, /pagada por transferencia/);
  });
  test('Q86 C · si después igual paga por Flow: no se marca otra vez y queda «posible pago doble» una sola vez', { skip: sinMigracion() }, async () => {
    const pagadoAntes = (await fila(porPagar.id)).pagado_at;
    const pago = await flowConfirma(q, enlaceViejo, 'pagado');
    const marcar = () => sol.enTransaccion(async (c) => sol.marcarPagadoEquipo(c, (await c.query('SELECT * FROM ov_solicitud WHERE id = $1 FOR UPDATE', [porPagar.id])).rows[0], pago));
    const r1 = await marcar(); const r2 = await marcar();
    assert.equal(r1.recien, false); assert.equal(r1.pagoDoble, true); assert.equal(r2.pagoDoble, undefined);
    assert.equal((await eventos(porPagar.id, 'Posible pago doble')).length, 1);
    assert.deepEqual((await fila(porPagar.id)).pagado_at, pagadoAntes);
  });
  test('Q87 C · fechas y estados: ni futura, ni de hace más de 180 días, ni dos veces, ni en un borrador', { skip: sinMigracion() }, async () => {
    assert.throws(() => ce.validarPagoManual({ fecha: sumarDias(hoy, 1) }, { hoy }), /futura/);
    assert.throws(() => ce.validarPagoManual({ fecha: sumarDias(hoy, -181) }, { hoy }), /180 días/);
    assert.equal(ce.validarPagoManual({}, { hoy }).fecha, hoy, 'sin fecha = hoy');
    await assert.rejects(ce.registrarPagoContrato(org, ct.id, ADMIN, { fecha: hoy }, deps()), /ya figura pagado/);
    const b = await nuevo();
    await assert.rejects(ce.registrarPagoContrato(org, b.id, ADMIN, { fecha: hoy }, deps()), /todavía no se envía/);
  });
  test('Q88 C · si Flow ya confirmó el pago, no se registra una transferencia encima', { skip: sinMigracion() }, async () => {
    const b = await nuevo();
    await ce.enviarContrato(org, b.id, EQUIPO, deps());
    await flowConfirma(q, (await fila(b.id)).pago_flow_id, 'pagado');
    await assert.rejects(ce.registrarPagoContrato(org, b.id, ADMIN, { fecha: hoy }, deps()), /Flow ya confirmó/);
    assert.equal((await fila(b.id)).pagado_at, null);
  });
});

// ---------------------------------------------------------------------------
// CORREGIR UN CONTRATO ENVIADO Y SIN FIRMAR (04-12-2026): «que se permita editar
// el contrato si el cliente no lo firma aún» (Simple Pyme) y «debería poder del
// mismo panel anular la factura y editar el documento» (Felipe).
// ---------------------------------------------------------------------------
describe('Corregir un contrato enviado y sin firmar', () => {
  const ADMIN = { ...EQUIPO, rol: 'Administrador' };
  const CLAVES = { run: '11111111-1', clave: 'x', claveFirma: 'y' };
  let doc; let firma; let n = 0;
  const emitidos = []; const alMigrup = []; const notas = [];
  before(async () => {
    if (!hayColumna) return;
    doc = await import('../../src/services/ov/documentoTributario.js');
    firma = await import('../../src/services/ov/firmaMigrup.js');
  });
  const deps = (extra = {}) => ({ ...DEPS(), emitir: async (id) => { emitidos.push(id); }, firmar: async (id) => { alMigrup.push(id); }, revisarMigrup: async () => {}, ...extra });
  const depsNota = (extra = {}) => ({
    credenciales: () => ({ DTE_RUT: '1', DTE_DV: '9', DTE_PASS: 'x' }), puedeUsarCuenta: async () => true, sincronizar: async () => {},
    candado: { claveDeCuenta: () => 'qa', cuentaOcupada: () => null, tomarCuenta: () => true, soltarCuenta: () => {} },
    robotNota: async (d) => { notas.push(d); return { ok: true, folio: `88${notas.length}` }; }, ...extra,
  });
  const ROBOT = () => ({ robot: robotDeMentira(q).robot, credenciales: CREDENCIALES, puedeUsarCuenta: async () => true, candado: CANDADO_LIBRE });
  const tic = () => new Promise((r) => setImmediate(r));
  async function enviado({ pago = null } = {}) {
    const rut = rutPrueba(77991300 + ++n);
    const { generateHash, encrypt } = await import('../../src/utils/crypto.js');
    const { rows: [emp] } = await q(`INSERT INTO empresa (razon_social, rut_hash, rut_encrypted, organizacion_id) VALUES ($1, $2, $3, $4) RETURNING id`, [`CORRIGE QA ${n} SPA`, generateHash(rut), encrypt(rut), org]);
    const entrada = { empresaId: emp.id, motivo: 'nuevo', meses: 12, inicio: hoy, datos: { ...BASE, razonSocial: `CORRIGE QA ${n} SPA`, rutEmpresa: rut, actividades: [{ codigo: '620200' }] } };
    const ct = await ce.guardarContrato(org, entrada, EQUIPO, { hoy });
    await ce.enviarContrato(org, ct.id, ADMIN, deps(pago ? { pago: { yaPagado: true, fecha: hoy } } : {}));
    await tic();
    if (pago) await doc.emitirDocumento(ct.id, ROBOT());
    return { id: ct.id, entrada: (cambios = {}, datos = {}) => ({ ...entrada, ...cambios, id: ct.id, datos: { ...entrada.datos, ...datos } }) };
  }
  const aceptados = async (id) => (await q(`SELECT version FROM ov_documento WHERE solicitud_id = $1 AND tipo = 'aceptado' ORDER BY version`, [id])).rows.length;
  const cobro = async (folio) => (await q(`SELECT estado, medio_pago FROM cobro_mensual WHERE TRIM(folio) = $1 AND organizacion_id = $2`, [folio, org])).rows[0];

  test('Q90 P · pagado y facturado: cambia la dirección, misma factura, versión 2 y vuelve a MiGrup', { skip: sinMigracion() }, async () => {
    const k = await enviado({ pago: true });
    const a = await fila(k.id);
    assert.equal(a.doc_estado, 'emitido'); emitidos.length = 0; alMigrup.length = 0; enviados.length = 0;
    const r = await ce.corregirContrato(org, k.entrada({}, { repDireccion: 'Calle Corregida 55' }), EQUIPO, deps());
    await tic();
    const s = await fila(k.id);
    assert.equal(s.rep_direccion, 'Calle Corregida 55'); assert.equal(s.estado, 'aceptada'); assert.equal(s.migrup_estado, 'pendiente');
    assert.equal(s.doc_folio, a.doc_folio); assert.equal(s.doc_estado, 'emitido'); assert.ok(s.pagado_at);
    assert.deepEqual(emitidos, [], 'no se emite otra factura'); assert.deepEqual(alMigrup, [k.id]); assert.equal(await aceptados(k.id), 2);
    assert.ok(enviados.some((o) => /corregido/.test(o.subject) && /reemplaza al que te enviamos/.test(o.html)));
    assert.equal(r.urlPago, null);
    assert.equal((await q('SELECT estado FROM tarea WHERE id = $1', [a.tarea_id])).rows[0].estado, 'cancelada');
  });
  // 11-12-2026: ya no dice «anula primero»: pide confirmar la nota de crédito en el mismo guardado.
  test('Q91 C · facturado: el precio, el plazo y el RUT no cambian sin confirmar la nota de crédito', { skip: sinMigracion() }, async () => {
    const k = await enviado({ pago: true });
    const folio = (await fila(k.id)).doc_folio;
    for (const c of [k.entrada({ precioNeto: 90000 }), k.entrada({ meses: 36 }), k.entrada({}, { rutEmpresa: rutPrueba(77991999) })]) {
      await assert.rejects(ce.corregirContrato(org, c, EQUIPO, deps()), (e) => e.status === 409 && e.extra.anularFactura?.folio === folio && /nota de crédito/.test(e.message));
    }
    assert.equal(await aceptados(k.id), 1);
  });
  test('Q92 P · anular y corregir el precio: nota de crédito, factura nueva y queda pagada', { skip: sinMigracion() }, async () => {
    const k = await enviado({ pago: true });
    const vieja = (await fila(k.id)).doc_folio; notas.length = 0;
    const r = await doc.anularFactura(org, k.id, ADMIN, depsNota());
    assert.equal(r.folio, vieja); assert.equal(notas.length, 1); assert.equal(notas[0].referencia.folio, vieja); assert.equal(notas[0].referencia.codigo, '1');
    assert.equal((await ce.verContrato(org, k.id)).facturaAnulada, true);
    await assert.rejects(doc.anularFactura(org, k.id, ADMIN, depsNota()), (e) => e.status === 409); assert.equal(notas.length, 1);
    emitidos.length = 0;
    await ce.corregirContrato(org, k.entrada({ precioNeto: 90000 }), EQUIPO, deps()); await tic();
    assert.deepEqual(emitidos, [k.id]); assert.equal((await fila(k.id)).doc_estado, 'pendiente');
    await doc.emitirDocumento(k.id, ROBOT());
    const s = await fila(k.id);
    assert.notEqual(s.doc_folio, vieja); assert.equal(s.doc_estado, 'emitido');
    assert.equal((await cobro(s.doc_folio)).estado, 'PAGADA');
  });
  test('Q93 P · pagado por Flow: la factura nueva usa el mismo pago, y el precio no se mueve', { skip: sinMigracion() }, async () => {
    const k = await enviado();
    const pago = await flowConfirma(q, (await fila(k.id)).pago_flow_id, 'pagado');
    await sol.enTransaccion(async (c) => sol.marcarPagadoEquipo(c, (await c.query('SELECT * FROM ov_solicitud WHERE id = $1', [k.id])).rows[0], pago));
    await doc.emitirDocumento(k.id, ROBOT());
    const vieja = (await fila(k.id)).doc_folio; assert.equal((await cobro(vieja)).estado, 'PAGADA');
    await doc.anularFactura(org, k.id, ADMIN, depsNota());
    await assert.rejects(ce.corregirContrato(org, k.entrada({ precioNeto: 90000 }), EQUIPO, deps()), (e) => /por Flow/.test(e.message));
    await ce.corregirContrato(org, k.entrada({}, { repDireccion: 'Otra 9' }), EQUIPO, deps()); await tic();
    await doc.emitirDocumento(k.id, ROBOT());
    const s = await fila(k.id); const c = await cobro(s.doc_folio);
    assert.notEqual(s.doc_folio, vieja); assert.equal(c.estado, 'PAGADA'); assert.equal(c.medio_pago, 'flow');
  });
  test('Q94 C · anular: solo administrador, y si el robot queda a medias no se repite a ciegas', { skip: sinMigracion() }, async () => {
    const k = await enviado({ pago: true });
    await assert.rejects(doc.anularFactura(org, k.id, EQUIPO, depsNota()), (e) => e.status === 403);
    const cae = (enviadoAlSii) => depsNota({ robotNota: async () => { throw Object.assign(new Error('caído'), { enviadoAlSii }); } });
    await assert.rejects(doc.anularFactura(org, k.id, ADMIN, cae(false)), (e) => /sigue igual/.test(e.message));
    assert.equal((await fila(k.id)).doc_estado, 'emitido');
    await assert.rejects(doc.anularFactura(org, k.id, ADMIN, cae(true)), (e) => e.extra.revisarSii === true);
    notas.length = 0;
    await assert.rejects(doc.anularFactura(org, k.id, ADMIN, depsNota()), (e) => e.extra.revisarSii === true);
    assert.equal(notas.length, 0);
    await doc.anularFactura(org, k.id, ADMIN, depsNota({ revisadoSii: true })); assert.equal(notas.length, 1);
  });
  test('Q95 P · ya tenía nota de crédito (hecha en Facturación): se toma esa y no se emite otra', { skip: sinMigracion() }, async () => {
    const k = await enviado({ pago: true }); const s = await fila(k.id); notas.length = 0;
    await q(`INSERT INTO documentos_emitidos (empresa_id, rut_cliente, tipo_dte, folio, monto_neto, monto_iva, monto_total, fecha_emision, folio_ref, tipo_dte_ref, cod_ref)
             VALUES ($1, '1-9', 61, 987654, 1, 0, 1, now(), $2, 33, 1)`, [s.empresa_id, s.doc_folio]);
    assert.equal((await doc.anularFactura(org, k.id, ADMIN, depsNota())).nota, '987654'); assert.equal(notas.length, 0);
  });
  test('Q96 P · sin pagar: cambia el precio, sale un enlace nuevo y avisa del anterior', { skip: sinMigracion() }, async () => {
    const k = await enviado();
    const r = await ce.corregirContrato(org, k.entrada({ precioNeto: 90000 }), EQUIPO, deps());
    assert.equal(flow.llamadas.at(-1).monto, 107100); assert.ok(r.avisos.some((a) => /enlace de pago anterior/.test(a)));
    assert.equal((await fila(k.id)).doc_estado, null);
  });
  test('Q97 C · firmado ya no se corrige; otra organización tampoco', { skip: sinMigracion() }, async () => {
    const k = await enviado();
    const { rows: [otra] } = await q(`SELECT id FROM organizacion WHERE id <> $1 LIMIT 1`, [org]);
    await assert.rejects(ce.corregirContrato(otra.id, k.entrada(), EQUIPO, deps()), (e) => e.status === 404);
    await adm.subirFirmado(org, k.id, { pdf: PDF }, EQUIPO);
    await assert.rejects(ce.corregirContrato(org, k.entrada(), EQUIPO, deps()), (e) => /ya firmó/.test(e.message));
    assert.equal((await ce.verContrato(org, k.id)).corregible, false);
  });

  // MiGrup: el contrato anterior no puede quedar vivo.
  const migrup = (docs) => ({
    credenciales: () => CLAVES, puedeUsarCuenta: async () => true, candado: { cuentaOcupada: () => null, tomarCuenta: () => true, soltarCuenta: () => {} },
    abrirSesion: async () => ({ cerrar: async () => {}, cliente: { entrar: async () => {}, documentos: async () => new Map(docs.map((d) => [d.id, d])) } }),
  });
  const enFirma = async () => {
    const k = await enviado();
    await q(`UPDATE ov_solicitud SET estado = 'en_firma', migrup_estado = 'enviado', migrup_id = 'm1' WHERE id = $1`, [k.id]);
    return k;
  };
  const con = (docs) => deps({ revisarMigrup: (s, o) => firma.exigirSinContratoVivo(s, { ...o, ...migrup(docs) }) });
  test('Q98 C · en MiGrup por firmar y no se puede anular, o ya firmado por el cliente: no se reemplaza', { skip: sinMigracion() }, async () => {
    const k = await enFirma();
    await assert.rejects(ce.corregirContrato(org, k.entrada(), EQUIPO, con([{ id: 'm1', nombre: 'a.pdf', estadoId: 3 }])), (e) => e.extra.anularEnMigrup === true);
    // Ni siquiera marcando la casilla.
    await assert.rejects(ce.corregirContrato(org, { ...k.entrada(), anuladoEnMigrup: true }, EQUIPO, con([{ id: 'm1', nombre: 'a.pdf', estadoId: 3 }])), (e) => e.extra.anularEnMigrup === true);
    await assert.rejects(ce.corregirContrato(org, k.entrada(), EQUIPO, con([{ id: 'm1', nombre: 'a.pdf', estadoId: 4 }])), (e) => /ya firmó/.test(e.message));
    assert.equal((await fila(k.id)).estado, 'en_firma');
  });
  // 16-12-2026: «no deberíamos dejar pendiente que se debe cancelar manual un contrato desde MiGrup» (Felipe).
  const migrupQueAnula = (docs, { falla = false, firmaAlAnular = false } = {}) => {
    const mapa = new Map(docs.map((d) => [d.id, { ...d }]));
    const anulados = [];
    return {
      anulados,
      deps: {
        credenciales: () => CLAVES, puedeUsarCuenta: async () => true, candado: { cuentaOcupada: () => null, tomarCuenta: () => true, soltarCuenta: () => {} },
        abrirSesion: async () => ({ cerrar: async () => {}, cliente: {
          entrar: async () => {}, documentos: async () => new Map([...mapa].map(([k, v]) => [k, { ...v }])),
          anular: async (id) => {
            if (falla) throw new Error('MiGrup respondió 500');
            anulados.push(id);
            mapa.get(id).estadoId = firmaAlAnular ? 4 : 6;
          },
        } }),
      },
    };
  };
  test('Q98b P · por firmar en MiGrup: el sistema lo anula, lo comprueba y corrige', { skip: sinMigracion() }, async () => {
    const k = await enFirma();
    const m = migrupQueAnula([{ id: 'm1', nombre: 'a.pdf', estadoId: 3 }, { id: 'm9', nombre: 'OV-2099-99999.pdf', estadoId: 3 }]);
    const r = await ce.corregirContrato(org, k.entrada({}, { repDireccion: 'Anulada Sola 1' }), EQUIPO, deps({ revisarMigrup: (s, o) => firma.exigirSinContratoVivo(s, { ...o, ...m.deps }) }));
    assert.deepEqual(m.anulados, ['m1'], 'solo el de este contrato');
    const s = await fila(k.id);
    assert.equal(s.estado, 'aceptada'); assert.equal(s.migrup_id, null); assert.equal(s.rep_direccion, 'Anulada Sola 1');
    assert.ok(r.avisos.some((a) => /anulado en MiGrup/.test(a)));
    assert.equal((await q(`SELECT 1 FROM ov_evento WHERE solicitud_id = $1 AND detalle LIKE 'Anulado en MiGrup por el sistema%'`, [k.id])).rows.length, 1);
  });
  test('Q98c C · si MiGrup no lo anula (error o lo firmaron justo), no se corrige', { skip: sinMigracion() }, async () => {
    const k = await enFirma();
    for (const o of [{ falla: true }, { firmaAlAnular: true }]) {
      const m = migrupQueAnula([{ id: 'm1', nombre: 'a.pdf', estadoId: 3 }], o);
      await assert.rejects(ce.corregirContrato(org, k.entrada(), EQUIPO, deps({ revisarMigrup: (s, x) => firma.exigirSinContratoVivo(s, { ...x, ...m.deps }) })), (e) => e.extra.anularEnMigrup === true);
    }
    assert.equal((await fila(k.id)).estado, 'en_firma');
  });
  test('Q98d P · el código de otro contrato que empieza igual no es de este', () => {
    const s = { codigo: 'OV-2026-0594', migrup_id: null, razon_social: 'X', tipo_cliente: 'empresa' };
    const docs = [{ id: '1', nombre: 'OV-2026-0594.pdf' }, { id: '2', nombre: 'OV-2026-0594-2.pdf' }, { id: '3', nombre: 'OV-2026-05941.pdf' },
      { id: '4', nombre: 'OFV-X 0594.pdf' }, { id: '5', nombre: 'OFV-X 0594B.pdf' }, { id: '6', nombre: 'OFV-X 10594.pdf' }, { id: '7', nombre: 'OFV-X 05941.pdf' }];
    return import('../../src/services/ov/firmaMigrup.js').then((f) => assert.deepEqual(f.documentosDelContrato(s, docs).map((d) => d.id), ['1', '2', '4', '5']));
  });
  test('Q99 P · anulado en MiGrup: vuelve a «aceptada» sin el id viejo', { skip: sinMigracion() }, async () => {
    const k = await enFirma();
    await ce.corregirContrato(org, k.entrada({}, { repDireccion: 'Nueva 1' }), EQUIPO, con([{ id: 'm1', nombre: 'a.pdf', estadoId: 6 }]));
    const s = await fila(k.id); assert.equal(s.estado, 'aceptada'); assert.equal(s.migrup_id, null); assert.equal(s.migrup_estado, 'pendiente');
  });
  test('Q100 P · el caso de Isidora (MiGrup dio error y no está allá): pide confirmar y sigue', { skip: sinMigracion() }, async () => {
    const k = await enviado();
    await q(`UPDATE ov_solicitud SET migrup_estado = 'error' WHERE id = $1`, [k.id]);
    await assert.rejects(ce.corregirContrato(org, k.entrada(), EQUIPO, con([])), (e) => e.extra.confirmarMigrup === true);
    await ce.corregirContrato(org, { ...k.entrada(), anuladoEnMigrup: true }, EQUIPO, con([]));
    assert.equal((await fila(k.id)).migrup_estado, 'pendiente');
  });
  test('Q101 P · el corregido sube con otro nombre: no se confunde con el anulado', { skip: sinMigracion() }, async () => {
    // Pagado: sin pagar no sube a MiGrup (16-12-2026).
    const k = await enviado({ pago: true }); await ce.corregirContrato(org, k.entrada(), EQUIPO, deps());
    let nombre = null;
    await firma.enviarAFirma(k.id, {
      ...migrup([]), activo: true, modoPrueba: false, enPruebaReal: false,
      abrirSesion: async () => ({ cerrar: async () => {}, cliente: { entrar: async () => {}, contactoDe: async () => ({ contactoId: 1 }), enviarAFirma: async (x) => { nombre = x.nombre; return { id: 'm2' }; } } }),
    });
    // «OFV-» + cliente + número con la letra de la versión (16-12-2026): «OFV-CORRIGE Q 1234B.pdf».
    const s = await fila(k.id); assert.equal(nombre, firma.nombreEnMigrup(s, 2)); assert.match(nombre, /^OFV-.+ \d{4,}B\.pdf$/);
    assert.equal(s.migrup_id, 'm2'); assert.equal(s.estado, 'en_firma');
  });

  // -------------------------------------------------------------------------
  // 11-12-2026 · «se puede modificar el contrato, pero si cambia el monto se debe
  // hacer una nota de crédito y volver a realizar» (Felipe), y el caso Isidora
  // Torres: rechazar + hacer otro = segundo pago, segunda factura y devolución.
  // -------------------------------------------------------------------------
  const conNota = (extra = {}) => deps({ nota: depsNota(), ...extra });
  test('Q102 P · cambiar el precio en un paso: nota de crédito, factura nueva y el mismo contrato', { skip: sinMigracion() }, async () => {
    const k = await enviado({ pago: true });
    const vieja = (await fila(k.id)).doc_folio; notas.length = 0; emitidos.length = 0;
    // Sin administrador no se anula nada.
    await assert.rejects(ce.corregirContrato(org, { ...k.entrada({ precioNeto: 90000 }), anularFactura: true }, EQUIPO, conNota()), (e) => e.status === 403);
    assert.equal(notas.length, 0); assert.equal((await fila(k.id)).doc_folio, vieja);
    await ce.corregirContrato(org, { ...k.entrada({ precioNeto: 90000 }), anularFactura: true }, ADMIN, conNota()); await tic();
    assert.equal(notas.length, 1); assert.equal(notas[0].referencia.folio, vieja);
    assert.deepEqual(emitidos, [k.id]);
    let s = await fila(k.id);
    assert.equal(s.doc_estado, 'pendiente'); assert.equal(Number(s.monto), 107100); assert.equal(await aceptados(k.id), 2);
    await doc.emitirDocumento(k.id, ROBOT());
    s = await fila(k.id);
    assert.equal(s.doc_estado, 'emitido'); assert.notEqual(s.doc_folio, vieja);
    assert.equal((await cobro(s.doc_folio)).estado, 'PAGADA');
  });
  test('Q103 C · pagado por Flow y cambia el total: se frena ANTES de la nota de crédito', { skip: sinMigracion() }, async () => {
    const k = await enviado();
    const pago = await flowConfirma(q, (await fila(k.id)).pago_flow_id, 'pagado');
    await sol.enTransaccion(async (c) => sol.marcarPagadoEquipo(c, (await c.query('SELECT * FROM ov_solicitud WHERE id = $1', [k.id])).rows[0], pago));
    await doc.emitirDocumento(k.id, ROBOT());
    notas.length = 0;
    await assert.rejects(ce.corregirContrato(org, { ...k.entrada({ precioNeto: 90000 }), anularFactura: true }, ADMIN, conNota()), (e) => /por Flow/.test(e.message));
    assert.equal(notas.length, 0); assert.equal((await fila(k.id)).doc_estado, 'emitido');
  });
  test('Q104 C · el contrato sigue por firmar en MiGrup: se frena ANTES de la nota de crédito', { skip: sinMigracion() }, async () => {
    const k = await enviado({ pago: true });
    await q(`UPDATE ov_solicitud SET estado = 'en_firma', migrup_estado = 'enviado', migrup_id = 'm1' WHERE id = $1`, [k.id]);
    notas.length = 0;
    await assert.rejects(ce.corregirContrato(org, { ...k.entrada({ precioNeto: 90000 }), anularFactura: true }, ADMIN,
      conNota({ revisarMigrup: (s, o) => firma.exigirSinContratoVivo(s, { ...o, ...migrup([{ id: 'm1', nombre: 'a.pdf', estadoId: 3 }]) }) })), (e) => e.extra.anularEnMigrup === true);
    assert.equal(notas.length, 0); assert.equal((await fila(k.id)).doc_estado, 'emitido');
  });
  test('Q105 C · la empresa ya tiene uno enviado y sin firmar: no se hace otro, se avisa al elegirla', { skip: sinMigracion() }, async () => {
    const k = await enviado({ pago: true });
    const s = await fila(k.id);
    const p = await ce.prepararDesdeEmpresa(org, s.empresa_id, { hoy });
    assert.equal(p.contratoVivo?.codigo, s.codigo); assert.match(p.contratoVivo.mensaje, /Corregir contrato/);
    const { id: _sinId, ...nuevo } = k.entrada();
    await assert.rejects(ce.guardarContrato(org, nuevo, EQUIPO, { hoy }), (e) => e.status === 409 && e.extra.contratoVivo?.codigo === s.codigo);
  });
  test('Q106 C · un borrador viejo no sale si la empresa ya tiene otro enviado', { skip: sinMigracion() }, async () => {
    const rut = rutPrueba(77991400);
    const { generateHash, encrypt } = await import('../../src/utils/crypto.js');
    const { rows: [emp] } = await q(`INSERT INTO empresa (razon_social, rut_hash, rut_encrypted, organizacion_id) VALUES ('DOBLE QA SPA', $1, $2, $3) RETURNING id`, [generateHash(rut), encrypt(rut), org]);
    const entrada = { empresaId: emp.id, motivo: 'nuevo', meses: 12, inicio: hoy, datos: { ...BASE, razonSocial: 'DOBLE QA SPA', rutEmpresa: rut, actividades: [{ codigo: '620200' }] } };
    const a = await ce.guardarContrato(org, entrada, EQUIPO, { hoy });
    const b = await ce.guardarContrato(org, entrada, EQUIPO, { hoy });   // dos borradores: todavía no sale ninguno
    await ce.enviarContrato(org, a.id, ADMIN, deps());
    await assert.rejects(ce.enviarContrato(org, b.id, ADMIN, deps()), (e) => e.status === 409 && e.extra.contratoVivo?.codigo === a.codigo);
    assert.equal((await fila(b.id)).estado, 'borrador_generado');
  });
  test('Q106b P · corregido sin pagar: no vuelve a MiGrup ni deja tarea; sube cuando pague', { skip: sinMigracion() }, async () => {
    const k = await enviado();
    alMigrup.length = 0;
    await ce.corregirContrato(org, k.entrada({ inicio: sumarDias(hoy, -42) }), EQUIPO, deps()); await tic();
    const s = await fila(k.id);
    assert.deepEqual(alMigrup, []); assert.equal(s.tarea_id, null); assert.equal(s.migrup_estado, 'pendiente');
    assert.equal(sol.dia(s.inicio_vigencia), sumarDias(hoy, -42), 'contrato nuevo con inicio pasado (caso Fernando)');
  });
  test('Q109 P · rechazado en firma: se anula en MiGrup solo; si no se puede, queda la tarea', { skip: sinMigracion() }, async () => {
    const k = await enFirma();
    let intento = null;
    const m = migrupQueAnula([{ id: 'm1', nombre: 'a.pdf', estadoId: 3 }]);
    await adm.rechazar(org, k.id, 'El cliente ya no quiere la oficina', ADMIN, { desiste: true, anularMigrup: (sid, o) => { intento = firma.anularContratoEnMigrup(sid, o, { ...m.deps, modoPrueba: false }); return intento; } });
    await tic(); await intento;
    assert.deepEqual(m.anulados, ['m1']);
    const s = await fila(k.id);
    assert.equal((await q(`SELECT 1 FROM ov_evento WHERE solicitud_id = $1 AND detalle LIKE 'Anulado en MiGrup por el sistema%'`, [k.id])).rows.length, 1);
    assert.equal((await q(`SELECT 1 FROM tarea WHERE titulo LIKE $1`, [`%${s.codigo}: anular el documento en MiGrup%`])).rows.length, 0);
    const k2 = await enFirma();
    const malo = migrupQueAnula([{ id: 'm1', nombre: 'a.pdf', estadoId: 3 }], { falla: true });
    const r = await firma.anularContratoEnMigrup(k2.id, { motivo: 'rechazado' }, { ...malo.deps, modoPrueba: false });
    assert.equal(r.ok, false);
    const s2 = await fila(k2.id);
    assert.equal((await q(`SELECT 1 FROM tarea WHERE titulo LIKE $1`, [`%${s2.codigo}: anular el documento en MiGrup%`])).rows.length, 1);
  });
  test('Q107 C · rechazar un contrato del equipo enviado: solo si el cliente desiste', { skip: sinMigracion() }, async () => {
    const k = await enviado({ pago: true });
    const s = await fila(k.id);
    await assert.rejects(adm.rechazar(org, k.id, 'modificar objeto', ADMIN), (e) => e.status === 409 && e.extra.usarCorregir === true);
    assert.equal((await fila(k.id)).estado, 'aceptada');
    const { rows: antes } = await q(`SELECT id FROM tarea WHERE titulo LIKE $1`, [`Devolver%${s.codigo}%`]);
    assert.equal(antes.length, 0, 'sin rechazo no hay devolución');
    assert.equal((await adm.rechazar(org, k.id, 'El cliente ya no quiere la oficina', ADMIN, { desiste: true })).estado, 'rechazada');
    assert.equal((await q(`SELECT id FROM tarea WHERE titulo LIKE $1`, [`Devolver%${s.codigo}%`])).rows.length, 1);
  });
  test('Q108 P · el caso Isidora: el contrato que reemplaza a uno facturado NO factura de nuevo; una renovación sí', { skip: sinMigracion() }, async () => {
    const k = await enviado({ pago: true });
    const viejo = await fila(k.id); assert.equal(viejo.doc_estado, 'emitido');
    await adm.rechazar(org, k.id, 'modificar objeto', ADMIN, { desiste: true });
    const { id: _sinId, ...nuevo } = k.entrada({}, { giro: 'Consultoría de gestión' });
    const ct = await ce.guardarContrato(org, nuevo, EQUIPO, { hoy });
    await ce.enviarContrato(org, ct.id, ADMIN, deps({ pago: { yaPagado: true, fecha: hoy } })); await tic();
    let llamadas = 0; const r = ROBOT(); const contar = { ...r, robot: async (...a) => { llamadas += 1; return r.robot(...a); } };
    const res = await doc.emitirDocumento(ct.id, contar);
    assert.equal(res.duplicada, true); assert.equal(llamadas, 0, 'el robot del SII ni se abre');
    let s = await fila(ct.id);
    assert.equal(s.doc_estado, 'tarea_manual'); assert.equal(s.doc_folio, null); assert.match(s.doc_error, new RegExp(`${doc.POSIBLE_DUPLICADA}.*${viejo.doc_folio}`));
    assert.equal((await q(`SELECT id FROM tarea WHERE titulo LIKE $1`, [`%${s.codigo}: posible factura duplicada%`])).rows.length, 1);
    // Reintentar tampoco la saca.
    let reintento;
    await doc.reintentarFactura(org, ct.id, ADMIN, { revisadoSii: true, emitir: (sid) => { reintento = doc.emitirDocumento(sid, contar); return reintento; } });
    await tic(); assert.equal((await reintento).duplicada, true);
    assert.equal(llamadas, 0);
    // Una renovación (parte el día después del vencimiento) sí factura.
    await q(`UPDATE ov_solicitud SET inicio_vigencia = fin_vigencia + 1, fin_vigencia = fin_vigencia + 366, doc_estado = 'pendiente', doc_error = NULL WHERE id = $1`, [ct.id]);
    const r2 = await doc.emitirDocumento(ct.id, contar);
    s = await fila(ct.id);
    assert.equal(r2.ok, true); assert.equal(llamadas, 1); assert.equal(s.doc_estado, 'emitido'); assert.notEqual(s.doc_folio, viejo.doc_folio);
  });
});
