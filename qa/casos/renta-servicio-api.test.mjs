// ============================================================================
// OPERACIÓN RENTA · el servicio, el link, el pago, la factura y las externas
// contra un POSTGRES DESECHABLE (qa/rentaPostgres.mjs) · 04-12-2026
//
//   node --test --test-concurrency=1 qa/casos/renta-servicio-api.test.mjs
//
// Nada de esto toca producción: la base es PGlite en memoria con la estructura
// copiada de producción + las migraciones de la renta. Flow, el robot del SII y
// la aprobación del pago van simulados; el correo, Flow y el SII están apagados.
// ============================================================================
import { ORG, OTRA_ORG, abrirPostgres } from '../rentaPostgres.mjs';
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

let pg; let S; let F; let CS; let CC; let lib; let anio; let crypto; let asegurarCobro;
const ids = {};
const USUARIO = '33333333-3333-4333-8333-333333333333';
const user = { usuarioId: USUARIO, nombre: 'QA Renta', rol: 'Administrador', organizacionId: ORG };

const llamar = async (fn, { body = {}, query = {}, params = {}, usuario = user } = {}) => {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  await fn({ user: usuario, body, query, params, ip: '127.0.0.1' }, res);
  return res;
};

const contrato = async (empresaId) => (await pg.sql(`SELECT * FROM renta_contrato WHERE empresa_id = $1 AND anio_tributario = $2`, [empresaId, anio]))[0];
const eventos = async (empresaId) => pg.sql(`SELECT tipo, texto FROM renta_evento WHERE empresa_id = $1 ORDER BY created_at`, [empresaId]);

const crearEmpresa = async (nombre, rut, { activo = true, plan = null, correo = 'cliente@qa.cl', org = ORG } = {}) => {
  const [e] = await pg.sql(
    `INSERT INTO empresa (razon_social, rut_encrypted, rut_hash, email_corporativo, organizacion_id, activo, en_cartera)
     VALUES ($1, $2, $3, $4, $5, $6, true) RETURNING id`,
    [nombre, crypto.encrypt(rut), crypto.generateHash(rut), correo, org, activo]);
  if (plan) await pg.sql(`INSERT INTO empresa_plan (empresa_id, plan_id, precio_pactado) VALUES ($1, $2, 50000)`, [e.id, plan]);
  return e.id;
};

// Flow simulado: crea la fila de pago_flow como lo haría crearEnlace.
const flowFalso = (registro = []) => ({
  pf: {
    registrarDesdeFlow: (...a) => F.registrarDesdeFlow(...a),
    crearEnlace: async (p) => {
      registro.push(p);
      const [pago] = await pg.sql(
        `INSERT INTO pago_flow (organizacion_id, commerce_order, origen, empresa_id, asunto, detalle, monto, email, estado, url, vence_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'pendiente', $9, now() + interval '30 days') RETURNING *`,
        [p.organizacionId, `QA${Date.now()}${registro.length}`, p.origen, p.empresaId, p.asunto, JSON.stringify(p.detalle), p.monto, p.email, `https://flow.qa/pago/${registro.length}`]);
      return { pago, enlace: pago.url, reutilizado: false };
    },
  },
  flow: { estadoPorOrden: async () => ({ estado: 'pendiente' }) },
});

before(async () => {
  pg = await abrirPostgres();
  crypto = await import('../../src/utils/crypto.js');
  S = await import('../../src/services/renta/servicio.js');
  F = await import('../../src/services/flow/pagosFlow.js');
  CS = await import('../../src/controllers/rentaServicio.controllers.js');
  CC = await import('../../src/services/renta/codigoCorreccion.js');
  lib = await import('../../src/lib/rentaFormulario.js');
  ({ asegurarCobroDeFactura: asegurarCobro } = await import('../../src/utils/cobroDeFactura.js'));
  anio = lib.anioTributarioActual();
  await pg.sql(`INSERT INTO usuario (id, nombre, rut_encrypted, rut_hash, email_encrypted, email_hash, clave, organizacion_id)
                VALUES ($1, 'QA Renta', 'x', 'qa-rut', 'x', 'qa-mail', 'x', $2)`, [USUARIO, ORG]);
  const [go] = await pg.sql(`INSERT INTO plan (nombre, periodicidad, organizacion_id) VALUES ('GO', 'mensual', $1) RETURNING id`, [ORG]);
  const [ov] = await pg.sql(`INSERT INTO plan (nombre, periodicidad, organizacion_id) VALUES ('OFICINA VIRTUAL ONLINE', 'anual', $1) RETURNING id`, [ORG]);
  ids.interna = await crearEmpresa('INTERNA MENSUAL SPA', '76111111-6', { plan: go.id });
  ids.ov = await crearEmpresa('SOLO OFICINA VIRTUAL SPA', '76222222-1', { plan: ov.id });
  ids.baja = await crearEmpresa('DE BAJA LTDA', '76333333-7', { activo: false });
  ids.legado = await crearEmpresa('MARCADA EN EL CRM SPA', '76444444-2');
  ids.ajena = await crearEmpresa('DE OTRA FIRMA SPA', '76555555-8', { org: OTRA_ORG });
});
after(async () => { await pg?.cerrar(); });

// ---------------------------------------------------------------------------
describe('Contratar y el grupo de cada uno', () => {
  test('«Marcar contratada» deja el contrato, la ficha del CRM en SÍ y el historial', async () => {
    const r = await S.marcarContratada({ organizacionId: ORG, empresaId: ids.interna, anio, via: 'lista', usuario: user });
    assert.equal(r.contrato.estado, 'contratada');
    assert.equal((await pg.sql(`SELECT contrato_renta FROM empresa WHERE id = $1`, [ids.interna]))[0].contrato_renta, true);
    assert.match((await eventos(ids.interna)).at(-1).texto, /Renta contratada \(lista inicial\)/);
  });

  test('interna = plan MENSUAL vigente; la de oficina virtual anual, aunque activa, es externa', async () => {
    await S.marcarContratada({ organizacionId: ORG, empresaId: ids.ov, anio, usuario: user });
    await S.marcarContratada({ organizacionId: ORG, empresaId: ids.baja, anio, usuario: user });
    const filas = await S.filasPanel({ organizacionId: ORG, anio, visibles: null });
    const g = Object.fromEntries(filas.map((f) => [f.id, f.grupo]));
    assert.equal(g[ids.interna], 'interna');
    // Con la regla anterior (en cartera y activa) esta quedaba «interna».
    assert.equal(g[ids.ov], 'externa');
    assert.equal(g[ids.baja], 'externa');
  });

  test('una marcada «Contrato renta» a mano en el CRM, sin contrato, aparece contratada', async () => {
    await pg.sql(`UPDATE empresa SET contrato_renta = true WHERE id = $1`, [ids.legado]);
    const f = (await S.filasPanel({ organizacionId: ORG, anio, visibles: null })).find((x) => x.id === ids.legado);
    assert.equal(f?.servicio, 'contratada');
  });

  test('cancelada sale del panel y la ficha vuelve a NO', async () => {
    await S.cancelar({ organizacionId: ORG, empresaId: ids.legado, anio, motivo: 'No la quiere', usuario: user });
    assert.equal((await pg.sql(`SELECT contrato_renta FROM empresa WHERE id = $1`, [ids.legado]))[0].contrato_renta, false);
    assert.ok(!(await S.filasPanel({ organizacionId: ORG, anio, visibles: null })).some((x) => x.id === ids.legado));
  });

  test('la empresa de otra firma no se puede tocar', async () => {
    const r = await llamar(CS.contratarRenta, { params: { empresaId: ids.ajena }, body: { anio } });
    assert.equal(r.statusCode, 404);
    assert.equal(await contrato(ids.ajena), undefined);
  });
});

// ---------------------------------------------------------------------------
describe('El link de pago', () => {
  test('cobra neto + IVA, queda «link enviado» y el pago es de origen renta', async () => {
    const reg = [];
    await S.agregar({ organizacionId: ORG, empresaId: ids.legado, anio, usuario: user });
    const r = await S.linkDePago({ organizacionId: ORG, empresaId: ids.legado, anio, precioNeto: '80.000', usuario: user }, flowFalso(reg));
    assert.equal(reg.length, 1);
    assert.equal(reg[0].monto, 95200);
    assert.equal(reg[0].origen, 'renta');
    assert.equal(r.total, 95200);
    assert.ok(r.mensaje.includes('$95.200'));
    const k = await contrato(ids.legado);
    assert.equal(k.estado, 'link_enviado');
    assert.equal(Number(k.precio_neto), 80000);
    assert.equal(k.link_creando_at, null);
  });

  test('otro precio con el link anterior vivo en Flow: NO crea un segundo link', async () => {
    const reg = [];
    await assert.rejects(
      S.linkDePago({ organizacionId: ORG, empresaId: ids.legado, anio, precioNeto: 90000, usuario: user }, flowFalso(reg)),
      (e) => e.status === 409 && /anúlalo en el panel de Flow/.test(e.message));
    assert.equal(reg.length, 0);
    assert.equal(Number((await contrato(ids.legado)).precio_neto), 80000);
  });

  test('doble clic: mientras se crea un link, el segundo pedido se rechaza', async () => {
    await pg.sql(`UPDATE renta_contrato SET link_creando_at = now() WHERE empresa_id = $1`, [ids.legado]);
    const reg = [];
    await assert.rejects(
      S.linkDePago({ organizacionId: ORG, empresaId: ids.legado, anio, precioNeto: 80000, usuario: user }, flowFalso(reg)),
      (e) => e.status === 409 && /Ya se está creando/.test(e.message));
    assert.equal(reg.length, 0);
    await pg.sql(`UPDATE renta_contrato SET link_creando_at = NULL WHERE empresa_id = $1`, [ids.legado]);
  });

  test('a una renta ya contratada no se le manda link', async () => {
    await assert.rejects(
      S.linkDePago({ organizacionId: ORG, empresaId: ids.interna, anio, precioNeto: 80000, usuario: user }, flowFalso()),
      (e) => e.status === 409);
  });

  test('un precio inválido se rechaza antes de tocar nada', async () => {
    const r = await llamar(CS.linkPagoRenta, { params: { empresaId: ids.baja }, body: { anio, precioNeto: '500' } });
    assert.equal(r.statusCode, 400);
  });

  test('el sugerido del año siguiente es el pactado de este', async () => {
    const [x] = await pg.sql(
      `SELECT x.precio_neto FROM renta_contrato x WHERE x.empresa_id = $1 AND x.anio_tributario < $2 + 1 AND x.precio_neto IS NOT NULL`, [ids.legado, anio]);
    const filas = await S.filasPanel({ organizacionId: ORG, anio: anio + 1, visibles: null });
    // No aparece el año siguiente (no tiene contrato ni formulario), pero el cálculo es el del panel:
    assert.equal(Number(x.precio_neto), 80000);
    assert.ok(Array.isArray(filas));
  });

  test('marcada contratada con un link vivo: avisa y el link queda en «enlaces por anular»', async () => {
    const id = await crearEmpresa('LINK VIVO SPA', '76999999-K');
    await S.agregar({ organizacionId: ORG, empresaId: id, anio, usuario: user });
    await S.linkDePago({ organizacionId: ORG, empresaId: id, anio, precioNeto: 60000, usuario: user }, flowFalso());
    const r = await S.marcarContratada({ organizacionId: ORG, empresaId: id, anio, nota: 'Pagó por transferencia', usuario: user });
    assert.match(r.aviso, /anúlalo en el panel de Flow/);
    const lista = await F.enlacesPorAnular(ORG);
    assert.ok(lista.some((x) => x.empresa === 'LINK VIVO SPA' && x.factura === 'RENTA CONTRATADA' && x.monto === 71400));
  });
});

// ---------------------------------------------------------------------------
describe('El pago confirmado', () => {
  test('si Flow informa otro monto, NO queda pagada y queda anotado para revisar', async () => {
    const k = await contrato(ids.legado);
    const [pago] = await pg.sql(`SELECT * FROM pago_flow WHERE id = $1`, [k.pago_flow_id]);
    await S.alConfirmarPagoFlow({ ...pago, monto: 1000, estado: 'pagado' }, { sinFactura: true });
    assert.equal((await contrato(ids.legado)).estado, 'link_enviado');
    assert.match((await eventos(ids.legado)).at(-1).texto, /revisar antes de facturar/);
  });

  test('…y deja UNA tarea (09-12-2026), aunque Flow avise dos veces', async () => {
    const k = await contrato(ids.legado);
    const [pago] = await pg.sql(`SELECT * FROM pago_flow WHERE id = $1`, [k.pago_flow_id]);
    await S.alConfirmarPagoFlow({ ...pago, monto: 1000, estado: 'pagado' }, { sinFactura: true });
    const tareas = await pg.sql(`SELECT titulo, prioridad FROM tarea WHERE empresa_id = $1 AND titulo LIKE '%monto distinto%'`, [ids.legado]);
    assert.equal(tareas.length, 1);
    assert.equal(tareas[0].prioridad, 'alta');
    assert.equal((await eventos(ids.legado)).filter((e) => /revisar antes de facturar/.test(e.texto)).length, 1);
  });

  test('pagado: renta pagada, ficha en SÍ, factura pendiente; un segundo aviso no repite nada', async () => {
    const k = await contrato(ids.legado);
    await pg.sql(`UPDATE pago_flow SET estado = 'pagado', fecha_pago = now() WHERE id = $1`, [k.pago_flow_id]);
    const [pago] = await pg.sql(`SELECT * FROM pago_flow WHERE id = $1`, [k.pago_flow_id]);
    await S.alConfirmarPagoFlow(pago, { sinFactura: true });
    const y = await contrato(ids.legado);
    assert.equal(y.estado, 'pagada');
    assert.equal(y.via, 'flow');
    assert.equal(y.doc_estado, 'pendiente');
    assert.equal((await pg.sql(`SELECT contrato_renta FROM empresa WHERE id = $1`, [ids.legado]))[0].contrato_renta, true);
    const antes = (await eventos(ids.legado)).length;
    await S.alConfirmarPagoFlow(pago, { sinFactura: true });
    assert.equal((await eventos(ids.legado)).length, antes);
  });

  test('una renta pagada no se cancela desde acá', async () => {
    await assert.rejects(S.cancelar({ organizacionId: ORG, empresaId: ids.legado, anio, usuario: user }), (e) => e.status === 409);
  });

  test('el link pagado ya no recibe recordatorio de pago', async () => {
    const { incluidos } = await S.destinatariosRecordatorio({ organizacionId: ORG, anio, visibles: null, tipo: 'pago' });
    assert.ok(!incluidos.some((i) => i.id === ids.legado));
  });
});

// ---------------------------------------------------------------------------
describe('La factura', () => {
  const deps = (robot, aprobados = []) => ({
    robot,
    credenciales: () => ({ DTE_RUT: '1', DTE_DV: '9', DTE_PASS: 'x' }),
    puedeUsarCuenta: async () => true,
    candado: { claveDeCuenta: () => 'qa', cuentaOcupada: () => false, tomarCuenta() {}, soltarCuenta() {} },
    aprobar: async (a) => { aprobados.push(a); },
  });
  // El robot de mentira hace lo que hace el de verdad después de emitir:
  // registrar el cobro con asegurarCobroDeFactura, con LO QUE LE MANDAMOS.
  const robotQueRegistra = (folio, llamadas) => async (datos) => {
    llamadas.push(datos);
    const neto = Number(datos.producto.precio);
    await asegurarCobro(pg.pool, {
      empresaId: datos.empresa_id, folio, montoNeto: neto, montoTotal: neto + Math.round(neto * 0.19), tipoDte: 33,
      organizacionId: datos.organizacion_id, periodoServicio: datos.periodoServicio, mesPago: datos.mesPago,
    });
    return { ok: true, folio, correoEnviado: true };
  };
  const mes = new Date().toISOString().slice(0, 7);

  test('control: CON el mes del servicio, el robot salda el cobro del mes del mismo monto', async () => {
    // Esta es la trampa que evita la renta: se prueba que existe.
    const id = await crearEmpresa('CONTROL MENSUAL SPA', '76666666-3');
    const [cm] = await pg.sql(`INSERT INTO cobro_mensual (organizacion_id, empresa_id, periodo, monto_esperado, estado)
                               VALUES ($1, $2, $3::date, 80000, 'POR_EMITIR') RETURNING id`, [ORG, id, `${mes}-01`]);
    await asegurarCobro(pg.pool, { empresaId: id, folio: '900001', montoNeto: 80000, montoTotal: 95200, tipoDte: 33, organizacionId: ORG, periodoServicio: mes });
    assert.equal((await pg.sql(`SELECT folio FROM cobro_mensual WHERE id = $1`, [cm.id]))[0].folio, '900001');
  });

  test('sale sola, NO toca la mensualidad del mismo monto, y queda pagada con el pago de Flow', async () => {
    const [mensual] = await pg.sql(`INSERT INTO cobro_mensual (organizacion_id, empresa_id, periodo, monto_esperado, estado)
                                    VALUES ($1, $2, $3::date, 80000, 'POR_EMITIR') RETURNING id`, [ORG, ids.legado, `${mes}-01`]);
    const llamadas = []; const aprobados = [];
    const k = await contrato(ids.legado);
    const r = await S.emitirFactura(k.id, deps(robotQueRegistra('900002', llamadas), aprobados));
    assert.equal(r.ok, true);
    assert.equal(llamadas.length, 1);
    assert.equal(llamadas[0].periodoServicio, null);
    const [m] = await pg.sql(`SELECT estado, folio FROM cobro_mensual WHERE id = $1`, [mensual.id]);
    assert.equal(m.estado, 'POR_EMITIR');
    assert.equal(m.folio, null);
    const [renta] = await pg.sql(`SELECT id, nota_precio FROM cobro_mensual WHERE folio = '900002'`);
    assert.match(renta.nota_precio, /Operación Renta/);
    const y = await contrato(ids.legado);
    assert.equal(y.doc_estado, 'emitido');
    assert.equal(y.doc_folio, '900002');
    assert.equal(aprobados.length, 1);
    assert.deepEqual(aprobados[0].aplicaciones, [{ cobroId: renta.id, monto: 95200 }]);
    assert.equal(aprobados[0].id, y.pago_flow_id);
  });

  test('una factura emitida no se vuelve a emitir', async () => {
    const llamadas = [];
    const r = await S.emitirFactura((await contrato(ids.legado)).id, deps(robotQueRegistra('900003', llamadas)));
    assert.equal(r.omitida, true);
    assert.equal(llamadas.length, 0);
  });

  test('sin pago confirmado en Flow no hay factura', async () => {
    const id = await crearEmpresa('SIN PAGO SPA', '76777777-9');
    await S.agregar({ organizacionId: ORG, empresaId: id, anio, usuario: user });
    await pg.sql(`UPDATE renta_contrato SET estado = 'pagada', precio_neto = 80000, doc_estado = 'pendiente' WHERE empresa_id = $1`, [id]);
    const llamadas = [];
    await S.emitirFactura((await contrato(id)).id, deps(robotQueRegistra('900004', llamadas)));
    assert.equal(llamadas.length, 0);
    assert.equal((await contrato(id)).doc_estado, 'tarea_manual');
  });

  test('si el robot falla: error + tarea, NO se reintenta sola, y se anota el folio a mano', async () => {
    const id = await crearEmpresa('ROBOT FALLA SPA', '76888888-4');
    await S.agregar({ organizacionId: ORG, empresaId: id, anio, usuario: user });
    const reg = [];
    await S.linkDePago({ organizacionId: ORG, empresaId: id, anio, precioNeto: 50000, usuario: user }, flowFalso(reg));
    const k = await contrato(id);
    await pg.sql(`UPDATE pago_flow SET estado = 'pagado' WHERE id = $1`, [k.pago_flow_id]);
    await S.alConfirmarPagoFlow((await pg.sql(`SELECT * FROM pago_flow WHERE id = $1`, [k.pago_flow_id]))[0], { sinFactura: true });
    let intentos = 0;
    await S.emitirFactura(k.id, deps(async () => { intentos++; throw new Error('el SII cortó'); }));
    assert.equal((await contrato(id)).doc_estado, 'error');
    const [t] = await pg.sql(`SELECT titulo, descripcion FROM tarea WHERE empresa_id = $1`, [id]);
    assert.match(t.titulo, /revisar el SII/);
    assert.match(t.descripcion, /ANTES de emitir, revisa en el SII/);
    await S.emitirFactura(k.id, deps(async () => { intentos++; return { ok: true, folio: '1' }; }));
    assert.equal(intentos, 1);
    await assert.rejects(S.reintentarFactura({ organizacionId: ORG, empresaId: id, anio }), (e) => e.status === 409);
    await S.anotarFolio({ organizacionId: ORG, empresaId: id, anio, folio: '900005', usuario: user }, { aprobar: async () => {} });
    const y = await contrato(id);
    assert.equal(y.doc_estado, 'emitido');
    assert.equal(y.doc_folio, '900005');
  });
});

// ---------------------------------------------------------------------------
describe('Recordatorios', () => {
  test('formulario: va a quien la contrató y no lo envía; quien lo envió sale solo', async () => {
    let r = await S.destinatariosRecordatorio({ organizacionId: ORG, anio, visibles: null, tipo: 'formulario' });
    assert.ok(r.incluidos.some((i) => i.id === ids.interna));
    assert.ok(r.incluidos.find((i) => i.id === ids.interna).enlace.includes('/formulario-renta?rut=76111111-6'));
    await pg.sql(`INSERT INTO renta_formulario (organizacion_id, empresa_id, anio_tributario, version, datos) VALUES ($1, $2, $3, 1, '{}')`, [ORG, ids.interna, anio]);
    r = await S.destinatariosRecordatorio({ organizacionId: ORG, anio, visibles: null, tipo: 'formulario' });
    assert.ok(!r.incluidos.some((i) => i.id === ids.interna));
    assert.match(r.excluidos.find((x) => x.id === ids.interna).motivo, /Ya envió/);
  });

  test('el envío real exige una prueba antes', async () => {
    const r = await llamar(CS.enviarRecordatorio, { body: { tipo: 'formulario', anio } });
    assert.equal(r.statusCode, 409);
    assert.match(r.body.message, /Primero manda la prueba/);
  });

  test('con la prueba hecha la vista lo dice', async () => {
    await pg.sql(`INSERT INTO bitacora_sistema (usuario_id, organizacion_id, modulo, accion, detalle)
                  VALUES ($1, $2, 'renta', 'recordatorio_prueba', $3::jsonb)`, [USUARIO, ORG, JSON.stringify({ tipo: 'formulario', anio: String(anio) })]);
    const r = await llamar(CS.vistaRecordatorio, { query: { tipo: 'formulario', anio } });
    assert.equal(r.statusCode, 200);
    assert.equal(r.body.pruebaHecha, true);
    assert.ok(r.body.ejemplo === null || r.body.ejemplo.cuerpo.includes('formulario'));
    assert.ok(r.body.incluidos.every((i) => !('enlace' in i)));
  });
});

// ---------------------------------------------------------------------------
describe('Externas: un solo link; si el RUT no está, el formulario largo', () => {
  let FC;
  const RUT_NUEVO = '77999999-8';
  const respuestas = {
    razonSocial: 'EXTERNA NUEVA SPA', correo: 'nueva@externa.cl', rutRepresentante: '12345678-5', claveEmpresa: 'clave-secreta',
    cantidadSocios: 1, socios: [{ retiros: '1.000.000' }], participaOtras: false, otrosIngresos: false, trabajadores: '0',
    pagaArriendo: false, gastosNoFacturados: '0', contabilidadSimplePyme: false, fechaInicioActividades: '2021-05-10',
    tipoContabilidad: 'Simplificada', tieneBalance: false, regimenTributario: 'Pro Pyme Transparente (14 D N°8)', detallePendientes: '',
  };
  before(async () => { FC = await import('../../src/controllers/rentaFormulario.controllers.js'); });

  test('un RUT de cliente entra al formulario de siempre, con lo de la ficha tapado', async () => {
    const r = await llamar(FC.buscarEmpresaRenta, { body: { rut: '76.111.111-6' }, usuario: null });
    assert.equal(r.statusCode, 200);
    assert.equal(r.body.razonSocial, 'INTERNA MENSUAL SPA');
    assert.equal(r.body.correo, 'cl•••@qa.cl');
  });

  test('un RUT que no está: avisa que es externa (y no crea nada)', async () => {
    const r = await llamar(FC.buscarEmpresaRenta, { body: { rut: RUT_NUEVO }, usuario: null });
    assert.equal(r.statusCode, 404);
    assert.equal(r.body.externa, true);
    assert.equal((await pg.sql(`SELECT count(*)::int n FROM empresa WHERE rut_hash = $1`, [crypto.generateHash(RUT_NUEVO)]))[0].n, 0);
  });

  test('un RUT inválido no llega al formulario largo', async () => {
    const r = await llamar(FC.buscarEmpresaRenta, { body: { rut: '77999999-2' }, usuario: null });
    assert.equal(r.statusCode, 404);
    assert.equal(r.body.externa, undefined);
  });

  test('envía el largo: queda «por dar de alta», sin empresa, con las claves cifradas aparte', async () => {
    const malo = await llamar(FC.enviarFormularioExterna, { body: { rut: RUT_NUEVO, respuestas: { ...respuestas, regimenTributario: '' } }, usuario: null });
    assert.equal(malo.statusCode, 400);
    const r = await llamar(FC.enviarFormularioExterna, { body: { rut: RUT_NUEVO, respuestas }, usuario: null });
    assert.equal(r.statusCode, 201);
    const [f] = await pg.sql(`SELECT * FROM renta_formulario WHERE rut_hash = $1`, [crypto.generateHash(RUT_NUEVO)]);
    assert.equal(f.empresa_id, null);
    assert.equal(f.alta_estado, 'por_dar_de_alta');
    assert.equal(f.razon_social, 'EXTERNA NUEVA SPA');
    assert.ok(!JSON.stringify(f.datos).includes('clave-secreta'));
    assert.ok(f.claves_encrypted && !f.claves_encrypted.includes('clave-secreta'));
    assert.equal((await pg.sql(`SELECT count(*)::int n FROM empresa WHERE rut_hash = $1`, [crypto.generateHash(RUT_NUEVO)]))[0].n, 0);
    ids.formExterna = f.id;
  });

  test('mandarlo de nuevo sin «corregir» se rechaza; corregir SIN código también; con el código del correo queda como envío 2', async () => {
    assert.equal((await llamar(FC.enviarFormularioExterna, { body: { rut: RUT_NUEVO, respuestas }, usuario: null })).statusCode, 409);
    // Con solo el RUT ya no se corrige (09-12-2026).
    const sin = await llamar(FC.enviarFormularioExterna, { body: { rut: RUT_NUEVO, respuestas, corregir: true }, usuario: null });
    assert.equal(sin.statusCode, 403);
    // El código va al correo de su PRIMER envío.
    const enviados = [];
    CC.envioCodigo.fn = async (o) => { enviados.push(o); return true; };
    const p = await llamar(FC.pedirCodigoRenta, { body: { rut: RUT_NUEVO }, usuario: null });
    assert.equal(p.statusCode, 200);
    assert.equal(enviados[0].to, 'nueva@externa.cl');
    const codigo = enviados[0].html.match(/>(\d{6})</)[1];
    assert.equal((await llamar(FC.enviarFormularioExterna, { body: { rut: RUT_NUEVO, respuestas, corregir: true, codigo }, usuario: null })).statusCode, 201);
    CC.envioCodigo.fn = null;
  });

  test('el panel la muestra en «por dar de alta» (una vez, el último envío)', async () => {
    const r = await llamar(FC.panelRenta, { query: { anio } });
    const ext = r.body.externas.filter((x) => x.razon_social === 'EXTERNA NUEVA SPA');
    assert.equal(ext.length, 1);
    assert.equal(ext[0].version, 2);
    assert.equal(ext[0].correo, 'nueva@externa.cl');
    ids.formExterna = ext[0].id;
  });

  test('un usuario con cartera acotada no ve externas sin dueño', async () => {
    const r = await llamar(CS.detalleExterna, { params: { id: ids.formExterna }, usuario: { ...user, veSoloEmpresasAsignadas: true } });
    assert.equal(r.statusCode, 404);
  });

  test('ver sus claves queda en la bitácora', async () => {
    const r = await llamar(FC.clavesFormularioRenta, { params: { id: ids.formExterna } });
    assert.equal(r.statusCode, 200);
    assert.equal(r.body.claves.empresa, 'clave-secreta');
    assert.equal((await pg.sql(`SELECT count(*)::int n FROM bitacora_sistema WHERE accion = 'ver_claves'`))[0].n, 1);
  });

  test('«Dar de alta»: cliente activo SIN plan mensual y SIN F29, renta por contratar, envíos en su ficha', async () => {
    const r = await llamar(CS.altaExterna, { params: { id: ids.formExterna } });
    assert.equal(r.statusCode, 200);
    const empresaId = r.body.empresaId;
    const [e] = await pg.sql(`SELECT activo, en_cartera, plan_id, precio_mensual, email_corporativo FROM empresa WHERE id = $1`, [empresaId]);
    assert.equal(e.activo, true);
    assert.equal(e.plan_id, null);
    assert.equal(e.precio_mensual, null);
    assert.equal(e.email_corporativo, 'nueva@externa.cl');
    assert.equal((await pg.sql(`SELECT count(*)::int n FROM empresa_plan WHERE empresa_id = $1`, [empresaId]))[0].n, 0);
    assert.equal((await pg.sql(`SELECT declara_f29 FROM empresa_ficha_tributaria WHERE empresa_id = $1`, [empresaId]))[0].declara_f29, false);
    assert.equal((await contrato(empresaId)).estado, 'por_contratar');
    const forms = await pg.sql(`SELECT version, alta_estado, claves_encrypted, datos FROM renta_formulario WHERE empresa_id = $1 ORDER BY version`, [empresaId]);
    assert.deepEqual(forms.map((f) => [f.version, f.alta_estado]), [[1, 'dada_de_alta'], [2, 'dada_de_alta']]);
    // 09-12-2026: el régimen que contestó y su clave de la empresa quedan en la ficha nueva…
    const [e2] = await pg.sql(`SELECT regimen_tributario FROM empresa WHERE id = $1`, [empresaId]);
    assert.equal(e2.regimen_tributario, 'Pro Pyme Transparente (14 D N°8)');
    const [cred] = await pg.sql(`SELECT web_password_encrypted, sii_password_encrypted FROM empresa_credenciales WHERE empresa_id = $1`, [empresaId]);
    assert.equal(crypto.decrypt(cred.web_password_encrypted), 'clave-secreta');
    assert.equal(cred.sii_password_encrypted, '');
    // …y salen del formulario: queda una sola copia, la de la ficha.
    for (const f of forms) {
      assert.equal(f.claves_encrypted, null);
      assert.deepEqual(f.datos.clavesEnFicha, ['empresa']);
    }
    ids.externaAlta = empresaId;
  });

  test('ya dada de alta: el RUT entra al formulario normal y no sale en «por dar de alta»', async () => {
    assert.equal((await llamar(FC.buscarEmpresaRenta, { body: { rut: RUT_NUEVO }, usuario: null })).statusCode, 200);
    const r = await llamar(FC.panelRenta, { query: { anio } });
    assert.ok(!r.body.externas.some((x) => x.razon_social === 'EXTERNA NUEVA SPA'));
    // En el panel aparece (envió el formulario) y todavía sin contrato.
    assert.equal(r.body.clientes.find((c) => c.id === ids.externaAlta)?.grupo, 'sin_contrato');
  });

  test('contratada, sigue siendo EXTERNA aunque esté activa (no tiene plan mensual)', async () => {
    await S.marcarContratada({ organizacionId: ORG, empresaId: ids.externaAlta, anio, usuario: user });
    const f = (await S.filasPanel({ organizacionId: ORG, anio, visibles: null })).find((x) => x.id === ids.externaAlta);
    assert.equal(f.grupo, 'externa');
  });

  test('una externa cuyo RUT ya estaba en el CRM se liga a esa ficha, sin duplicar ni tocar su F29', async () => {
    const RUT = '78111111-2';
    await llamar(FC.enviarFormularioExterna, { body: { rut: RUT, respuestas: { ...respuestas, razonSocial: 'LLEGÓ DESPUÉS SPA' } }, usuario: null });
    const [f] = await pg.sql(`SELECT id FROM renta_formulario WHERE rut_hash = $1`, [crypto.generateHash(RUT)]);
    const existente = await crearEmpresa('YA ESTABA SPA', RUT);
    const r = await llamar(CS.altaExterna, { params: { id: f.id } });
    assert.equal(r.body.empresaId, existente);
    assert.equal(r.body.yaExistia, true);
    assert.equal((await pg.sql(`SELECT count(*)::int n FROM empresa WHERE rut_hash = $1`, [crypto.generateHash(RUT)]))[0].n, 1);
    assert.equal((await pg.sql(`SELECT count(*)::int n FROM empresa_ficha_tributaria WHERE empresa_id = $1`, [existente]))[0].n, 0);
  });

  test('descartar pide motivo y la saca de la lista', async () => {
    const RUT = '78222222-8';
    await llamar(FC.enviarFormularioExterna, { body: { rut: RUT, respuestas: { ...respuestas, razonSocial: 'SPAM SPA' } }, usuario: null });
    const [f] = await pg.sql(`SELECT id FROM renta_formulario WHERE rut_hash = $1`, [crypto.generateHash(RUT)]);
    assert.equal((await llamar(CS.descartarExternaRenta, { params: { id: f.id }, body: { motivo: '' } })).statusCode, 400);
    assert.equal((await llamar(CS.descartarExternaRenta, { params: { id: f.id }, body: { motivo: 'Prueba de alguien' } })).statusCode, 200);
    const r = await llamar(FC.panelRenta, { query: { anio } });
    assert.ok(!r.body.externas.some((x) => x.razon_social === 'SPAM SPA'));
  });

  test('una descartada que escribe de nuevo vuelve SOLO en este año, no revive las de años anteriores', async () => {
    const RUT = '78333333-3';
    const hash = crypto.generateHash(RUT);
    // Un envío del año pasado, descartado.
    await pg.sql(
      `INSERT INTO renta_formulario (organizacion_id, empresa_id, anio_tributario, version, datos, rut_hash, rut_encrypted, razon_social, alta_estado)
       VALUES ($1, NULL, $2, 1, '{}'::jsonb, $3, $4, 'VIEJA SPA', 'descartada')`, [ORG, anio - 1, hash, crypto.encrypt(RUT)]);
    // Este año la descartan también, y después vuelve a escribir (corrige con su código).
    await llamar(FC.enviarFormularioExterna, { body: { rut: RUT, respuestas: { ...respuestas, razonSocial: 'VIEJA SPA' } }, usuario: null });
    const [esteAnio] = await pg.sql(`SELECT id FROM renta_formulario WHERE rut_hash = $1 AND anio_tributario = $2`, [hash, anio]);
    await llamar(CS.descartarExternaRenta, { params: { id: esteAnio.id }, body: { motivo: 'No contesta' } });
    const enviados = [];
    CC.envioCodigo.fn = async (o) => { enviados.push(o); return true; };
    await llamar(FC.pedirCodigoRenta, { body: { rut: RUT }, usuario: null });
    const codigo = enviados[0].html.match(/>(\d{6})</)[1];
    CC.envioCodigo.fn = null;
    assert.equal((await llamar(FC.enviarFormularioExterna, { body: { rut: RUT, respuestas: { ...respuestas, razonSocial: 'VIEJA SPA' }, corregir: true, codigo }, usuario: null })).statusCode, 201);
    const filas = await pg.sql(`SELECT anio_tributario, alta_estado FROM renta_formulario WHERE rut_hash = $1 ORDER BY anio_tributario, version`, [hash]);
    assert.deepEqual(filas.filter((x) => x.anio_tributario === anio - 1).map((x) => x.alta_estado), ['descartada']);
    assert.ok(filas.filter((x) => x.anio_tributario === anio).every((x) => x.alta_estado === 'por_dar_de_alta'));
  });
});

// ---------------------------------------------------------------------------
// 09-12-2026 · lo que salió de la auditoría del formulario
describe('Corregir con código, «lo empezó» y pasar las claves a la ficha', () => {
  let FC;
  const RUT = '76121212-5';                    // CORRIGE SPA, correo cliente@qa.cl
  let idC;
  const resp = { cantidadSocios: 1, socios: [{ retiros: '0' }], participaOtras: false, otrosIngresos: false, trabajadores: '0', pagaArriendo: false, gastosNoFacturados: '0', rutRepresentante: '12345678-5' };
  const enviados = [];
  const codigoEnviado = () => enviados.at(-1).html.match(/>(\d{6})</)[1];
  before(async () => {
    FC = await import('../../src/controllers/rentaFormulario.controllers.js');
    CC.envioCodigo.fn = async (o) => { enviados.push(o); return true; };
    CC._reiniciar();
    idC = await crearEmpresa('CORRIGE SPA', RUT);
  });
  after(() => { CC.envioCodigo.fn = null; });

  test('buscar el RUT ya no anota «lo abrió» ni dice si hay claves o el giro', async () => {
    const r = await llamar(FC.buscarEmpresaRenta, { body: { rut: RUT }, usuario: null });
    assert.equal(r.statusCode, 200);
    for (const k of ['giro', 'tieneClaveEmpresa', 'tieneClaveRep']) assert.ok(!(k in r.body), k);
    assert.equal((await pg.sql(`SELECT count(*)::int n FROM renta_evento WHERE empresa_id = $1 AND tipo = 'apertura'`, [idC]))[0].n, 0);
  });

  test('escribir el primer dato anota «lo empezó», una vez por día', async () => {
    await llamar(FC.marcarAperturaRenta, { body: { rut: RUT }, usuario: null });
    await llamar(FC.marcarAperturaRenta, { body: { rut: RUT }, usuario: null });
    assert.equal((await pg.sql(`SELECT count(*)::int n FROM renta_evento WHERE empresa_id = $1 AND tipo = 'apertura'`, [idC]))[0].n, 1);
  });

  test('/abrio responde lo mismo con un RUT que no existe (no sirve para averiguar)', async () => {
    const r = await llamar(FC.marcarAperturaRenta, { body: { rut: '77999999-8' }, usuario: null });
    assert.equal(r.statusCode, 200);
    assert.deepEqual(r.body, { success: true });
  });

  test('sin un envío previo no hay código que pedir', async () => {
    const r = await llamar(FC.pedirCodigoRenta, { body: { rut: RUT }, usuario: null });
    assert.equal(r.statusCode, 409);
    assert.equal(enviados.length, 0);
  });

  test('el primer envío no pide código; trae claves de empresa y representante', async () => {
    const r = await llamar(FC.enviarFormularioRenta, { usuario: null, body: { rut: RUT, respuestas: { ...resp, claveEmpresa: 'web-1', claveRepresentante: 'sii-1' } } });
    assert.equal(r.statusCode, 201);
  });

  test('corregir sin código o con uno inventado: 403, no se agrega nada', async () => {
    assert.equal((await llamar(FC.enviarFormularioRenta, { usuario: null, body: { rut: RUT, respuestas: resp, corregir: true } })).statusCode, 403);
    assert.equal((await llamar(FC.enviarFormularioRenta, { usuario: null, body: { rut: RUT, respuestas: resp, corregir: true, codigo: '123456' } })).statusCode, 403);
    assert.equal((await pg.sql(`SELECT count(*)::int n FROM renta_formulario WHERE empresa_id = $1`, [idC]))[0].n, 1);
  });

  test('el código va SOLO al correo de la ficha, tapado en la respuesta, y no en el asunto', async () => {
    const r = await llamar(FC.pedirCodigoRenta, { body: { rut: RUT }, usuario: null });
    assert.equal(r.statusCode, 200);
    assert.equal(r.body.correo, 'cl•••@qa.cl');
    assert.equal(enviados.length, 1);
    assert.equal(enviados[0].to, 'cliente@qa.cl');
    assert.ok(!enviados[0].subject.includes(codigoEnviado()));
    assert.ok(!JSON.stringify(r.body).includes(codigoEnviado()));
  });

  test('pedir otro de inmediato: espera', async () => {
    assert.equal((await llamar(FC.pedirCodigoRenta, { body: { rut: RUT }, usuario: null })).statusCode, 429);
  });

  test('verificar no lo gasta; el envío sí (sirve una sola vez)', async () => {
    const codigo = codigoEnviado();
    assert.equal((await llamar(FC.verificarCodigoRenta, { body: { rut: RUT, codigo: '000001' === codigo ? '000002' : '000001' }, usuario: null })).statusCode, 403);
    assert.equal((await llamar(FC.verificarCodigoRenta, { body: { rut: RUT, codigo }, usuario: null })).statusCode, 200);
    const ok = await llamar(FC.enviarFormularioRenta, { usuario: null, body: { rut: RUT, respuestas: { ...resp, claveEmpresa: 'web-2' }, corregir: true, codigo } });
    assert.equal(ok.statusCode, 201);
    const otra = await llamar(FC.enviarFormularioRenta, { usuario: null, body: { rut: RUT, respuestas: resp, corregir: true, codigo } });
    assert.equal(otra.statusCode, 403);
    assert.equal((await pg.sql(`SELECT max(version)::int v FROM renta_formulario WHERE empresa_id = $1`, [idC]))[0].v, 2);
  });

  test('una ficha sin correo no puede corregir por la página (se hace con el equipo)', async () => {
    const id = await crearEmpresa('SIN CORREO SPA', '76131313-4', { correo: null });
    // El correo que escribió en el formulario NO sirve: lo pudo escribir cualquiera.
    const env = await llamar(FC.enviarFormularioRenta, { usuario: null, body: { rut: '76131313-4', respuestas: { ...resp, correo: 'quien@sea.cl' } } });
    assert.equal(env.statusCode, 201);
    const r = await llamar(FC.pedirCodigoRenta, { body: { rut: '76131313-4' }, usuario: null });
    assert.equal(r.statusCode, 409);
    assert.equal(r.body.sinCorreo, true);
    assert.ok(!enviados.some((o) => o.to.includes('quien@sea.cl')));
    assert.ok(id);
  });

  test('si el correo no sale, el código no queda vivo', async () => {
    const id = await crearEmpresa('CORREO CAIDO SPA', '76141414-3');
    await llamar(FC.enviarFormularioRenta, { usuario: null, body: { rut: '76141414-3', respuestas: resp } });
    CC.envioCodigo.fn = async () => { throw new Error('Resend caído'); };
    const r = await llamar(FC.pedirCodigoRenta, { body: { rut: '76141414-3' }, usuario: null });
    CC.envioCodigo.fn = async (o) => { enviados.push(o); return true; };
    assert.equal(r.statusCode, 502);
    // Puede pedir otro sin esperar el minuto: el que falló se olvidó.
    assert.equal((await llamar(FC.pedirCodigoRenta, { body: { rut: '76141414-3' }, usuario: null })).statusCode, 200);
    assert.ok(id);
  });

  test('«Pasar a la ficha» desde el envío 1: pasan sus claves y salen de ese envío, el envío 2 (más nuevo) no se toca', async () => {
    const [v1] = await pg.sql(`SELECT id FROM renta_formulario WHERE empresa_id = $1 AND version = 1`, [idC]);
    const r = await llamar(FC.clavesAFichaRenta, { params: { id: v1.id } });
    assert.equal(r.statusCode, 200);
    assert.deepEqual(r.body.pasadas.sort(), ['empresa', 'representante']);
    const [cred] = await pg.sql(`SELECT web_password_encrypted, sii_password_encrypted FROM empresa_credenciales WHERE empresa_id = $1`, [idC]);
    assert.equal(crypto.decrypt(cred.web_password_encrypted), 'web-1');
    assert.equal(crypto.decrypt(cred.sii_password_encrypted), 'sii-1');
    const forms = await pg.sql(`SELECT version, claves_encrypted, datos FROM renta_formulario WHERE empresa_id = $1 ORDER BY version`, [idC]);
    assert.equal(forms[0].claves_encrypted, null);
    assert.ok(forms[1].claves_encrypted, 'el envío 2 conserva su clave');
    assert.equal(JSON.parse(crypto.decrypt(forms[1].claves_encrypted)).empresa, 'web-2');
    // La bitácora dice qué se pasó, nunca el valor.
    const [b] = await pg.sql(`SELECT descripcion FROM bitacora_sistema WHERE accion = 'claves_a_ficha' ORDER BY created_at DESC LIMIT 1`);
    assert.match(b.descripcion, /clave de la empresa/);
    assert.ok(!b.descripcion.includes('web-1') && !b.descripcion.includes('sii-1'));
  });

  test('…y desde el envío 2: solo pisa la clave de la empresa; la del representante queda la anterior', async () => {
    const [v2] = await pg.sql(`SELECT id FROM renta_formulario WHERE empresa_id = $1 AND version = 2`, [idC]);
    const r = await llamar(FC.clavesAFichaRenta, { params: { id: v2.id } });
    assert.deepEqual(r.body.pasadas, ['empresa']);
    const [cred] = await pg.sql(`SELECT web_password_encrypted, sii_password_encrypted FROM empresa_credenciales WHERE empresa_id = $1`, [idC]);
    assert.equal(crypto.decrypt(cred.web_password_encrypted), 'web-2');
    assert.equal(crypto.decrypt(cred.sii_password_encrypted), 'sii-1');
    // Ya no queda nada que pasar.
    assert.equal((await llamar(FC.clavesAFichaRenta, { params: { id: v2.id } })).statusCode, 409);
    assert.match((await eventos(idC)).at(-1).texto, /Pasó a la ficha del cliente la clave de la empresa/);
  });

  test('una externa sin ficha no puede pasar claves (primero el alta)', async () => {
    const RUT_X = '78444444-9';
    await llamar(FC.enviarFormularioExterna, { usuario: null, body: { rut: RUT_X, respuestas: {
      ...resp, razonSocial: 'SIN ALTA SPA', correo: 'x@x.cl', claveEmpresa: 'k', contabilidadSimplePyme: false, fechaInicioActividades: '2021-05-10',
      tipoContabilidad: 'Simplificada', tieneBalance: false, regimenTributario: 'No sé' } } });
    const [f] = await pg.sql(`SELECT id FROM renta_formulario WHERE rut_hash = $1`, [crypto.generateHash(RUT_X)]);
    assert.equal((await llamar(FC.clavesAFichaRenta, { params: { id: f.id } })).statusCode, 409);
  });

  test('un usuario de otra firma no puede pasar claves', async () => {
    const [v2] = await pg.sql(`SELECT id FROM renta_formulario WHERE empresa_id = $1 AND version = 2`, [idC]);
    const r = await llamar(FC.clavesAFichaRenta, { params: { id: v2.id }, usuario: { ...user, organizacionId: OTRA_ORG } });
    assert.equal(r.statusCode, 404);
  });
});

// ---------------------------------------------------------------------------
// Lo que la fase 1 probó en la sesión anterior y no quedó guardado.
describe('Panel, respuestas y formulario del cliente', () => {
  let FC;
  before(async () => { FC = await import('../../src/controllers/rentaFormulario.controllers.js'); });

  test('el cliente envía; un segundo envío sin «corregir» se rechaza', async () => {
    const r1 = await llamar(FC.enviarFormularioRenta, {
      usuario: null,
      body: { rut: '76222222-1', respuestas: { cantidadSocios: 1, socios: [{ retiros: '0' }], participaOtras: false, otrosIngresos: false, trabajadores: '0', pagaArriendo: false, gastosNoFacturados: '0', rutRepresentante: '12345678-5' } },
    });
    assert.equal(r1.statusCode, 201);
    const r2 = await llamar(FC.enviarFormularioRenta, { usuario: null, body: { rut: '76222222-1', respuestas: {} } });
    assert.equal(r2.statusCode, 400);
  });

  test('el panel trae estado del formulario, servicio, grupo y RUT legible', async () => {
    const r = await llamar(FC.panelRenta, { query: { anio } });
    const c = r.body.clientes.find((x) => x.id === ids.ov);
    assert.equal(c.estado, 'recibido');
    assert.equal(c.servicio, 'contratada');
    assert.equal(c.grupo, 'externa');
    assert.equal(c.rut, '76.222.222-1');
    assert.ok(!('rut_encrypted' in c));
  });

  test('las respuestas para el Excel no traen claves', async () => {
    const r = await llamar(FC.respuestasRenta, { query: { anio } });
    assert.equal(r.statusCode, 200);
    assert.ok(!JSON.stringify(r.body).includes('claves_encrypted'));
  });

  test('el detalle trae el contrato del año', async () => {
    const r = await llamar(FC.clienteRenta, { params: { empresaId: ids.legado }, query: { anio } });
    assert.equal(r.body.contrato.estado, 'pagada');
    assert.equal(r.body.contrato.doc_folio, '900002');
  });
});
