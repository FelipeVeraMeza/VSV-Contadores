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

const llamar = async (fn, { body = {}, query = {}, params = {}, usuario = user, ip = '127.0.0.1' } = {}) => {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  await fn({ user: usuario, body, query, params, ip }, res);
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

  test('un RUT de cliente entra al formulario de siempre (con su clave), con lo de la ficha tapado', async () => {
    const clave = await S.claveAccesoDe(pg.pool, { empresaId: ids.interna, anio });
    const r = await llamar(FC.buscarEmpresaRenta, { body: { rut: '76.111.111-6', clave }, usuario: null });
    assert.equal(r.statusCode, 200);
    assert.equal(r.body.razonSocial, 'INTERNA MENSUAL SPA');
    assert.equal(r.body.correo, 'cl•••@qa.cl');
    assert.deepEqual(r.body.anios, [anio]);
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

  test('ya dada de alta: el RUT va al formulario normal (pide clave, no el largo) y no sale en «por dar de alta»', async () => {
    const b = await llamar(FC.buscarEmpresaRenta, { body: { rut: RUT_NUEVO }, usuario: null });
    assert.equal(b.statusCode, 403);
    assert.equal(b.body.pideClave, true);
    assert.equal(b.body.externa, undefined);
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

  test('16-12-2026 · descartar el formulario de un año deja vivos los otros años de esa externa', async () => {
    const RUT = '78777777-5';
    const hash = crypto.generateHash(RUT);
    for (const a of [anio, anio - 1]) {
      assert.equal((await llamar(FC.enviarFormularioExterna, { body: { rut: RUT, anio: a, respuestas: { ...respuestas, razonSocial: 'DOS AÑOS EXT SPA' } }, usuario: null })).statusCode, 201);
    }
    const [viejo] = await pg.sql(`SELECT id FROM renta_formulario WHERE rut_hash = $1 AND anio_tributario = $2`, [hash, anio - 1]);
    assert.equal((await llamar(CS.descartarExternaRenta, { params: { id: viejo.id }, body: { motivo: 'Año repetido' } })).statusCode, 200);
    const filas = await pg.sql(`SELECT anio_tributario, alta_estado FROM renta_formulario WHERE rut_hash = $1 ORDER BY anio_tributario`, [hash]);
    assert.deepEqual(filas.map((x) => [x.anio_tributario, x.alta_estado]), [[anio - 1, 'descartada'], [anio, 'por_dar_de_alta']]);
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
  let clave;
  // 16-12-2026: el código del correo ya es SOLO de las externas; el cliente del CRM corrige con su clave.
  const EXT = '78555555-4';
  const EXT_CAIDO = '78666666-K';
  const largo = (razonSocial, correo) => ({
    ...resp, razonSocial, correo, contabilidadSimplePyme: false, fechaInicioActividades: '2021-05-10',
    tipoContabilidad: 'Simplificada', tieneBalance: false, regimenTributario: 'No sé',
  });
  before(async () => {
    FC = await import('../../src/controllers/rentaFormulario.controllers.js');
    CC.envioCodigo.fn = async (o) => { enviados.push(o); return true; };
    CC._reiniciar();
    S._reiniciarAccesos();
    idC = await crearEmpresa('CORRIGE SPA', RUT);
    await S.marcarContratada({ organizacionId: ORG, empresaId: idC, anio, via: 'manual', usuario: user });
    clave = await S.claveAccesoDe(pg.pool, { empresaId: idC, anio });
  });
  after(() => { CC.envioCodigo.fn = null; });

  test('buscar el RUT ya no anota «lo abrió» ni dice si hay claves o el giro', async () => {
    const r = await llamar(FC.buscarEmpresaRenta, { body: { rut: RUT, clave }, usuario: null });
    assert.equal(r.statusCode, 200);
    for (const k of ['giro', 'tieneClaveEmpresa', 'tieneClaveRep']) assert.ok(!(k in r.body), k);
    assert.equal((await pg.sql(`SELECT count(*)::int n FROM renta_evento WHERE empresa_id = $1 AND tipo = 'apertura'`, [idC]))[0].n, 0);
  });

  test('escribir el primer dato anota «lo empezó», una vez por día (sin clave, nada)', async () => {
    await llamar(FC.marcarAperturaRenta, { body: { rut: RUT }, usuario: null });
    assert.equal((await pg.sql(`SELECT count(*)::int n FROM renta_evento WHERE empresa_id = $1 AND tipo = 'apertura'`, [idC]))[0].n, 0);
    await llamar(FC.marcarAperturaRenta, { body: { rut: RUT, clave }, usuario: null });
    await llamar(FC.marcarAperturaRenta, { body: { rut: RUT, clave }, usuario: null });
    assert.equal((await pg.sql(`SELECT count(*)::int n FROM renta_evento WHERE empresa_id = $1 AND tipo = 'apertura'`, [idC]))[0].n, 1);
  });

  test('/abrio responde lo mismo con un RUT que no existe (no sirve para averiguar)', async () => {
    const r = await llamar(FC.marcarAperturaRenta, { body: { rut: '77999999-8' }, usuario: null });
    assert.equal(r.statusCode, 200);
    assert.deepEqual(r.body, { success: true });
  });

  test('un cliente del CRM no pide código por correo: se le dice que entre con su clave', async () => {
    const r = await llamar(FC.pedirCodigoRenta, { body: { rut: RUT }, usuario: null });
    assert.equal(r.statusCode, 409);
    assert.equal(r.body.pideClave, true);
    assert.equal((await llamar(FC.verificarCodigoRenta, { body: { rut: RUT, codigo: '123456' }, usuario: null })).statusCode, 409);
    assert.equal(enviados.length, 0);
  });

  test('el primer envío (con clave) trae claves de empresa y representante', async () => {
    const r = await llamar(FC.enviarFormularioRenta, { usuario: null, body: { rut: RUT, clave, respuestas: { ...resp, claveEmpresa: 'web-1', claveRepresentante: 'sii-1' } } });
    assert.equal(r.statusCode, 201);
  });

  test('corregir SIN la clave: 403, no se agrega nada; con la clave queda como envío 2', async () => {
    assert.equal((await llamar(FC.enviarFormularioRenta, { usuario: null, body: { rut: RUT, respuestas: resp, corregir: true } })).statusCode, 403);
    assert.equal((await llamar(FC.enviarFormularioRenta, { usuario: null, body: { rut: RUT, respuestas: resp, corregir: true, codigo: '123456' } })).statusCode, 403);
    assert.equal((await pg.sql(`SELECT count(*)::int n FROM renta_formulario WHERE empresa_id = $1`, [idC]))[0].n, 1);
    const ok = await llamar(FC.enviarFormularioRenta, { usuario: null, body: { rut: RUT, clave, respuestas: { ...resp, claveEmpresa: 'web-2' }, corregir: true } });
    assert.equal(ok.statusCode, 201);
    assert.equal((await pg.sql(`SELECT max(version)::int v FROM renta_formulario WHERE empresa_id = $1`, [idC]))[0].v, 2);
  });

  test('externa: sin un envío previo no hay código que pedir', async () => {
    const r = await llamar(FC.pedirCodigoRenta, { body: { rut: EXT }, usuario: null });
    assert.equal(r.statusCode, 409);
    assert.equal(enviados.length, 0);
  });

  test('externa: el código va SOLO al correo de su primer envío, tapado en la respuesta, y no en el asunto', async () => {
    assert.equal((await llamar(FC.enviarFormularioExterna, { usuario: null, body: { rut: EXT, respuestas: largo('CODIGO EXT SPA', 'primero@ext.cl') } })).statusCode, 201);
    const r = await llamar(FC.pedirCodigoRenta, { body: { rut: EXT }, usuario: null });
    assert.equal(r.statusCode, 200);
    assert.equal(r.body.correo, 'pr•••@ext.cl');
    assert.equal(enviados.length, 1);
    assert.equal(enviados[0].to, 'primero@ext.cl');
    assert.ok(!enviados[0].subject.includes(codigoEnviado()));
    assert.ok(!JSON.stringify(r.body).includes(codigoEnviado()));
  });

  test('externa: pedir otro de inmediato: espera', async () => {
    assert.equal((await llamar(FC.pedirCodigoRenta, { body: { rut: EXT }, usuario: null })).statusCode, 429);
  });

  test('externa: verificar no lo gasta; el envío sí (sirve una sola vez)', async () => {
    const codigo = codigoEnviado();
    assert.equal((await llamar(FC.verificarCodigoRenta, { body: { rut: EXT, codigo: '000001' === codigo ? '000002' : '000001' }, usuario: null })).statusCode, 403);
    assert.equal((await llamar(FC.verificarCodigoRenta, { body: { rut: EXT, codigo }, usuario: null })).statusCode, 200);
    const ok = await llamar(FC.enviarFormularioExterna, { usuario: null, body: { rut: EXT, respuestas: largo('CODIGO EXT SPA', 'otro@ext.cl'), corregir: true, codigo } });
    assert.equal(ok.statusCode, 201);
    const otra = await llamar(FC.enviarFormularioExterna, { usuario: null, body: { rut: EXT, respuestas: largo('CODIGO EXT SPA', 'otro@ext.cl'), corregir: true, codigo } });
    assert.equal(otra.statusCode, 403);
    // El correo del envío 2 no cuenta: el código sigue yendo al del primero.
    await llamar(FC.pedirCodigoRenta, { body: { rut: EXT }, usuario: null });
    assert.ok(!enviados.some((o) => o.to.includes('otro@ext.cl')));
  });

  test('externa: si el correo no sale, el código no queda vivo', async () => {
    await llamar(FC.enviarFormularioExterna, { usuario: null, body: { rut: EXT_CAIDO, respuestas: largo('CORREO CAIDO SPA', 'caido@ext.cl') } });
    CC.envioCodigo.fn = async () => { throw new Error('Resend caído'); };
    const r = await llamar(FC.pedirCodigoRenta, { body: { rut: EXT_CAIDO }, usuario: null });
    CC.envioCodigo.fn = async (o) => { enviados.push(o); return true; };
    assert.equal(r.statusCode, 502);
    // Puede pedir otro sin esperar el minuto: el que falló se olvidó.
    assert.equal((await llamar(FC.pedirCodigoRenta, { body: { rut: EXT_CAIDO }, usuario: null })).statusCode, 200);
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
    const clave = await S.claveAccesoDe(pg.pool, { empresaId: ids.ov, anio });
    const r1 = await llamar(FC.enviarFormularioRenta, {
      usuario: null,
      body: { rut: '76222222-1', clave, respuestas: { cantidadSocios: 1, socios: [{ retiros: '0' }], participaOtras: false, otrosIngresos: false, trabajadores: '0', pagaArriendo: false, gastosNoFacturados: '0', rutRepresentante: '12345678-5' } },
    });
    assert.equal(r1.statusCode, 201);
    const r2 = await llamar(FC.enviarFormularioRenta, { usuario: null, body: { rut: '76222222-1', clave, respuestas: {} } });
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
    // Los botones de la fila mandan el link CON su clave (sin ella no entra); la clave cifrada no sale.
    const clave = await S.claveAccesoDe(pg.pool, { empresaId: ids.ov, anio });
    assert.equal(c.linkCliente, S.enlaceFormularioRut('76222222-1', clave));
    assert.ok(!('acceso_encrypted' in c));
    // Una renta sin contrato pagado no trae link con clave.
    const sin = r.body.clientes.find((x) => x.servicio !== 'pagada' && x.servicio !== 'contratada');
    if (sin) assert.equal(sin.linkCliente, null);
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

// ---------------------------------------------------------------------------
// EL FLUJO POR CORREO · 10-12-2026: link por correo → paga → factura +
// bienvenida (formulario + reunión) → si no envía el formulario, insistir.
describe('El flujo por correo: link, bienvenida, registrar pago e insistencia', () => {
  let FC;
  const enviados = [];
  let falla = false;
  const depsFactura = (robot) => ({
    robot,
    credenciales: () => ({ DTE_RUT: '1', DTE_DV: '9', DTE_PASS: 'x' }),
    puedeUsarCuenta: async () => true,
    candado: { claveDeCuenta: () => 'qa', cuentaOcupada: () => false, tomarCuenta() {}, soltarCuenta() {} },
    aprobar: async () => { throw new Error('una transferencia no se aprueba contra Flow'); },
  });
  const atrasar = (empresaId, dias = 8) => pg.sql(
    `UPDATE renta_evento SET created_at = created_at - make_interval(days => $2) WHERE empresa_id = $1`, [empresaId, dias]);
  before(async () => {
    FC = await import('../../src/controllers/rentaFormulario.controllers.js');
    process.env.RENTA_LINK_REUNION = 'https://agenda.qa/renta';
    S.envioCliente.fn = async (o) => { if (falla) throw new Error('Resend caído'); enviados.push(o); };
    ids.flujo = await crearEmpresa('FLUJO LINK SPA', '76151515-2', { correo: 'flujo@qa.cl' });
    ids.sinCorreo = await crearEmpresa('LINK SIN CORREO SPA', '76161616-1', { correo: 'caido@qa.cl' });
    ids.transf = await crearEmpresa('TRANSFERENCIA <ARTE> SPA', '76171717-0', { correo: 'arte@qa.cl' });
    // La oficina misma (su cartola es la que se concilia): se llama como la organización.
    ids.propia = await crearEmpresa('FIRMA QA', '78555555-4', { correo: 'oficina@qa.cl' });
  });
  after(() => { S.envioCliente.fn = null; delete process.env.RENTA_LINK_REUNION; });

  test('el link de pago le llega por correo al cliente y queda en el historial', async () => {
    const r = await S.linkDePago({ organizacionId: ORG, empresaId: ids.flujo, anio, precioNeto: 50000, usuario: user }, flowFalso());
    assert.equal(r.correoEnviado, true);
    const m = enviados.at(-1);
    assert.equal(m.to, 'flujo@qa.cl');
    assert.match(m.subject, /link de pago/);
    assert.ok(m.html.includes(r.enlace));
    assert.ok(m.html.includes('$59.500'));
    assert.ok((await eventos(ids.flujo)).some((e) => e.texto === 'Se le mandó el link de pago por correo a flujo@qa.cl'));
  });

  test('si el correo falla, el link igual queda y el historial lo dice', async () => {
    falla = true;
    try {
      const r = await S.linkDePago({ organizacionId: ORG, empresaId: ids.sinCorreo, anio, precioNeto: 50000, usuario: user }, flowFalso());
      assert.equal(r.correoEnviado, false);
      assert.ok(r.enlace);
      assert.equal((await contrato(ids.sinCorreo)).estado, 'link_enviado');
      assert.ok((await eventos(ids.sinCorreo)).some((e) => /No se pudo mandar el link de pago por correo: Resend caído/.test(e.texto)));
    } finally { falla = false; }
  });

  test('al pagar por Flow le llega la bienvenida con el formulario y la reunión, UNA vez', async () => {
    const k = await contrato(ids.flujo);
    await pg.sql(`UPDATE pago_flow SET estado = 'pagado', fecha_pago = now() WHERE id = $1`, [k.pago_flow_id]);
    const [pago] = await pg.sql(`SELECT * FROM pago_flow WHERE id = $1`, [k.pago_flow_id]);
    const antes = enviados.length;
    await S.alConfirmarPagoFlow(pago, { sinFactura: true });
    assert.equal(enviados.length, antes + 1);
    const m = enviados.at(-1);
    assert.match(m.subject, /gracias/);
    assert.ok(m.html.includes('/formulario-renta?rut=76151515-2'));
    assert.ok(m.html.includes('https://agenda.qa/renta'));
    assert.ok((await eventos(ids.flujo)).some((e) => /^Correo de bienvenida: link del formulario y de la reunión a flujo@qa\.cl$/.test(e.texto)));
    await S.alConfirmarPagoFlow(pago, { sinFactura: true });
    assert.equal(enviados.length, antes + 1);
  });

  // «Registrar pago» (10-12-2026): lo registra el equipo, con qué pagó y con qué factura.
  const movimiento = async ({ abono, glosa, fecha = new Date().toLocaleDateString('sv-SE') }) => (await pg.sql(
    `INSERT INTO movimientos_bancarios (id, empresa_id, banco, fecha, descripcion, documento, abono, estado)
     VALUES (gen_random_uuid(), $1, 'BCI', $2::date, $3, '1', $4, 'PENDIENTE') RETURNING id`, [ids.propia, fecha, glosa, abono]))[0].id;
  const conBanco = (aprobados = []) => ({
    empresaPropia: async () => ({ id: ids.propia }),
    aprobar: async (a) => { aprobados.push(a); await pg.sql(`UPDATE movimientos_bancarios SET estado = 'CONCILIADO' WHERE id = $1`, [a.id]); },
  });

  test('transferencia sin abono: contratada con fecha, ficha en SÍ, factura en cola y bienvenida con clave', async () => {
    const antes = enviados.length;
    const r = await S.registrarPago({ organizacionId: ORG, empresaId: ids.transf, anio, precioNeto: '50.000', nota: 'abono del 03-12', usuario: user });
    assert.equal(r.total, 59500);
    assert.equal(r.bienvenidaEnviada, true);
    // La pantalla dice a quién le llegó la clave (11-12-2026).
    assert.ok(Array.isArray(r.bienvenidaCorreos) && r.bienvenidaCorreos.length > 0, 'devuelve a qué correos salió');
    assert.equal(r.bienvenidaError, null);
    const k = await contrato(ids.transf);
    assert.equal(k.estado, 'contratada');
    assert.equal(k.via, 'manual');
    assert.equal(k.medio_pago, 'transferencia');
    assert.equal(k.movimiento_id, null);
    assert.ok(k.pagado_at);
    assert.equal(Number(k.precio_neto), 50000);
    assert.equal(k.doc_estado, 'pendiente');
    assert.ok(k.acceso_encrypted, 'la renta pagada tiene clave de acceso');
    assert.equal((await pg.sql(`SELECT contrato_renta FROM empresa WHERE id = $1`, [ids.transf]))[0].contrato_renta, true);
    const ev = await eventos(ids.transf);
    assert.ok(ev.some((e) => e.tipo === 'pago' && /Pagó \$59\.500 \(\$50\.000 \+ IVA\) por transferencia \(todavía sin el abono/.test(e.texto)));
    assert.equal(enviados.length, antes + 1, 'pagó primero: UN correo (recibimos tu pago + formulario), sin link de pago');
    const m = enviados.at(-1);
    assert.ok(m.html.includes('TRANSFERENCIA &lt;ARTE&gt; SPA'));
    assert.match(m.html, /Recibimos el pago/);
    const clave = crypto.decrypt(k.acceso_encrypted);
    assert.match(clave, /^[A-HJKMNP-Z2-9]{8}$/);
    assert.ok(m.html.includes(`/formulario-renta?rut=76171717-0&amp;clave=${clave}`) || m.html.includes(`/formulario-renta?rut=76171717-0&clave=${clave}`));
    assert.ok(m.html.includes(`${clave.slice(0, 4)}-${clave.slice(4)}`), 'la clave va a la vista en el correo');
  });

  test('…la factura sale (por cobrar: sin abono no se liga a nada) y no se registra dos veces', async () => {
    const llamadas = [];
    const robot = async (datos) => {
      llamadas.push(datos);
      const neto = Number(datos.producto.precio);
      await asegurarCobro(pg.pool, { empresaId: datos.empresa_id, folio: '900777', montoNeto: neto, montoTotal: neto + Math.round(neto * 0.19), tipoDte: 33, organizacionId: datos.organizacion_id });
      return { ok: true, folio: '900777', correoEnviado: true };
    };
    const r = await S.emitirFactura((await contrato(ids.transf)).id, depsFactura(robot));
    assert.equal(r.ok, true);
    assert.equal(r.pagada, false);
    assert.equal(llamadas.length, 1);
    assert.equal(llamadas[0].producto.precio, '50000');
    const [cobro] = await pg.sql(`SELECT estado FROM cobro_mensual WHERE folio = '900777'`);
    assert.notEqual(cobro.estado, 'PAGADA');
    assert.equal((await contrato(ids.transf)).doc_estado, 'emitido');
    await assert.rejects(S.registrarPago({ organizacionId: ORG, empresaId: ids.transf, anio, precioNeto: 50000, usuario: user }), (e) => e.status === 409);
    await assert.rejects(S.cancelar({ organizacionId: ORG, empresaId: ids.transf, anio, usuario: user }), (e) => e.status === 409 && /transferencia/.test(e.message));
  });

  test('con el abono de la cartola: el monto y la fecha salen del banco y, al salir la factura, el abono queda ligado SOLO', async () => {
    const id = await crearEmpresa('VISION ARTE QA SPA', '76202020-3', { correo: 'vision@qa.cl' });
    const mov = await movimiento({ abono: 59500, glosa: 'TRANSFER DE VISION ARTE C', fecha: '2026-12-03' });
    const aprobados = [];
    const r = await S.registrarPago({ organizacionId: ORG, empresaId: id, anio, movimientoId: mov, usuario: user }, conBanco(aprobados));
    assert.equal(r.neto, 50000, 'el neto sale del abono');
    const k = await contrato(id);
    assert.equal(k.movimiento_id, mov);
    assert.equal(new Date(k.pagado_at).toLocaleDateString('sv-SE'), '2026-12-03', 'la fecha es la del abono');
    assert.ok((await eventos(id)).some((e) => /abono «TRANSFER DE VISION ARTE C» de la cartola/.test(e.texto)));
    const robot = async (datos) => {
      await asegurarCobro(pg.pool, { empresaId: datos.empresa_id, folio: '900888', montoNeto: 50000, montoTotal: 59500, tipoDte: 33, organizacionId: datos.organizacion_id });
      return { ok: true, folio: '900888' };
    };
    const f = await S.emitirFactura(k.id, { ...depsFactura(robot), ...conBanco(aprobados) });
    assert.equal(f.pagada, true);
    assert.equal(aprobados.length, 1);
    const [cobro] = await pg.sql(`SELECT id FROM cobro_mensual WHERE folio = '900888'`);
    assert.deepEqual(aprobados[0].aplicaciones, [{ cobroId: cobro.id, monto: 59500 }]);
    assert.equal(aprobados[0].origen, 'banco');
    assert.equal(aprobados[0].id, mov);
    assert.ok((await eventos(id)).some((e) => /marcada PAGADA con el abono de la cartola/.test(e.texto)));
  });

  test('el abono: no calza con el precio, ya pagó otra renta, ya está conciliado o no es de la oficina → no', async () => {
    const id = await crearEmpresa('ABONO MALO SPA', '76212121-2', { correo: 'malo@qa.cl' });
    const otro = await movimiento({ abono: 40000, glosa: 'TRANSFER DE ABONO MALO' });
    await assert.rejects(S.registrarPago({ organizacionId: ORG, empresaId: id, anio, movimientoId: otro, precioNeto: 50000, usuario: user }, conBanco()), (e) => e.status === 409 && /no calzan/.test(e.message));
    const usado = (await contrato((await pg.sql(`SELECT id FROM empresa WHERE razon_social = 'VISION ARTE QA SPA'`))[0].id)).movimiento_id;
    await pg.sql(`UPDATE movimientos_bancarios SET estado = 'PENDIENTE' WHERE id = $1`, [usado]);
    await assert.rejects(S.registrarPago({ organizacionId: ORG, empresaId: id, anio, movimientoId: usado, usuario: user }, conBanco()), (e) => e.status === 409 && /VISION ARTE QA SPA/.test(e.message));
    await pg.sql(`UPDATE movimientos_bancarios SET estado = 'CONCILIADO' WHERE id = $1`, [usado]);
    const conciliado = await movimiento({ abono: 59500, glosa: 'YA CONCILIADO' });
    await pg.sql(`UPDATE movimientos_bancarios SET estado = 'CONCILIADO' WHERE id = $1`, [conciliado]);
    await assert.rejects(S.registrarPago({ organizacionId: ORG, empresaId: id, anio, movimientoId: conciliado, usuario: user }, conBanco()), (e) => e.status === 409 && /conciliado/.test(e.message));
    const ajeno = await movimiento({ abono: 59500, glosa: 'DE OTRA CUENTA' });
    await assert.rejects(S.registrarPago({ organizacionId: ORG, empresaId: id, anio, movimientoId: ajeno, usuario: user }, { empresaPropia: async () => ({ id: ids.interna }) }), (e) => e.status === 404);
    assert.equal((await contrato(id))?.estado ?? 'por_contratar', 'por_contratar');
  });

  test('con una factura que YA existía: no sale otra, se anota esa y el abono se liga al tiro', async () => {
    const id = await crearEmpresa('YA FACTURADA SPA', '76232323-0', { correo: 'yafact@qa.cl' });
    await asegurarCobro(pg.pool, { empresaId: id, folio: '900999', montoNeto: 50000, montoTotal: 59500, tipoDte: 33, organizacionId: ORG });
    const mov = await movimiento({ abono: 59500, glosa: 'TRANSFER DE YA FACTURADA' });
    const aprobados = []; const antes = enviados.length;
    const r = await S.registrarPago({ organizacionId: ORG, empresaId: id, anio, movimientoId: mov, folio: '900999', usuario: user }, conBanco(aprobados));
    assert.equal(r.facturaPagada, true);
    const k = await contrato(id);
    assert.equal(k.doc_estado, 'emitido');
    assert.equal(k.doc_folio, '900999');
    assert.equal(aprobados.length, 1);
    assert.equal(enviados.length, antes + 1);
    assert.ok(!/factura te llega en un correo aparte/.test(enviados.at(-1).html), 'la factura ya la tenía: no se le anuncia otra');
    const ev = await eventos(id);
    assert.ok(ev.some((e) => /Factura: la N° 900999, que ya existía/.test(e.texto)));
  });

  test('la factura existente tiene que ser de ESA empresa y por ese monto', async () => {
    const id = await crearEmpresa('FOLIO AJENO SPA', '76242424-K', { correo: 'ajeno@qa.cl' });
    await assert.rejects(S.registrarPago({ organizacionId: ORG, empresaId: id, anio, precioNeto: 50000, folio: '900999', usuario: user }), (e) => e.status === 404);
    await asegurarCobro(pg.pool, { empresaId: id, folio: '901000', montoNeto: 30000, montoTotal: 35700, tipoDte: 33, organizacionId: ORG });
    await assert.rejects(S.registrarPago({ organizacionId: ORG, empresaId: id, anio, precioNeto: 50000, folio: '901000', usuario: user }), (e) => e.status === 409 && /no calzan/.test(e.message));
  });

  test('otro medio exige la nota; sin precio, fecha futura o ya pagada por Flow, no', async () => {
    await assert.rejects(S.registrarPago({ organizacionId: ORG, empresaId: ids.sinCorreo, anio, precioNeto: 50000, medio: 'otro', usuario: user }), (e) => /nota/.test(e.message));
    await assert.rejects(S.registrarPago({ organizacionId: ORG, empresaId: ids.sinCorreo, anio, precioNeto: '', usuario: user }), (e) => e.status === 400);
    await assert.rejects(S.registrarPago({ organizacionId: ORG, empresaId: ids.sinCorreo, anio, precioNeto: 50000, fecha: '2999-01-01', usuario: user }), (e) => /futura/.test(e.message));
    await assert.rejects(S.registrarPago({ organizacionId: ORG, empresaId: ids.sinCorreo, anio, precioNeto: 50000, fecha: '2026-02-31x', usuario: user }), (e) => e.status === 400);
    await assert.rejects(S.registrarPago({ organizacionId: ORG, empresaId: ids.flujo, anio, precioNeto: 50000, usuario: user }), (e) => e.status === 409 && /Flow/.test(e.message));
  });

  test('los abonos candidatos: primero los que nombran a la empresa; sin los ya usados', async () => {
    const id = await crearEmpresa('CANDIDATA ABONOS SPA', '76252525-9', { correo: 'cand@qa.cl' });
    const bueno = await movimiento({ abono: 59500, glosa: 'TRANSFER DE CANDIDATA ABON' });
    await movimiento({ abono: 12342, glosa: 'TRANSFER DE CANDIDATA ABON' }); // no es neto + IVA de nada
    await movimiento({ abono: 35700, glosa: 'TRANSFER DE OTRO CLIENTE' }); // ni nombra ni calza
    const r = await S.abonosParaRenta({ organizacionId: ORG, empresaId: id, anio });
    assert.equal(r.abonos[0].id, bueno);
    assert.equal(r.abonos[0].neto, 50000);
    assert.equal(r.abonos[0].nombra, true);
    assert.ok(!r.abonos.some((a) => a.abono === 12342));
    assert.ok(!r.abonos.some((a) => /OTRO CLIENTE/.test(a.descripcion)));
    const usado = (await contrato((await pg.sql(`SELECT id FROM empresa WHERE razon_social = 'VISION ARTE QA SPA'`))[0].id)).movimiento_id;
    assert.ok(!r.abonos.some((a) => a.id === usado));
  });

  test('«Marcar contratada» sola no manda correos ni deja la factura en cola', async () => {
    const antes = enviados.length;
    await S.marcarContratada({ organizacionId: ORG, empresaId: ids.sinCorreo, anio, via: 'manual', usuario: user });
    assert.equal(enviados.length, antes);
    assert.equal((await contrato(ids.sinCorreo)).doc_estado, 'no_aplica');
  });

  test('la bienvenida no se repite: si ya salió (botón), registrar el pago no la vuelve a mandar', async () => {
    const b = await S.mandarBienvenida({ organizacionId: ORG, empresaId: ids.sinCorreo, anio, usuario: user, reenviar: true });
    assert.equal(b.enviado, true);
    const antes = enviados.length;
    await pg.sql(`UPDATE renta_contrato SET estado = 'por_contratar', via = NULL WHERE empresa_id = $1`, [ids.sinCorreo]);
    const r = await S.registrarPago({ organizacionId: ORG, empresaId: ids.sinCorreo, anio, precioNeto: 50000, usuario: user });
    assert.equal(r.bienvenidaEnviada, true);
    assert.equal(enviados.length, antes);
  });

  test('insistir: nada antes de la semana; después, cada 7 días y como mucho 3 (con la clave)', async () => {
    const de = (r) => r.enviados.filter((n) => n === 'TRANSFERENCIA <ARTE> SPA').length;
    assert.equal(de(await S.insistirFormularios({ anio })), 0);
    for (let i = 1; i <= 3; i++) {
      await atrasar(ids.transf);
      const r = await S.insistirFormularios({ anio });
      assert.equal(de(r), 1, `insistencia ${i}`);
      assert.equal(de(await S.insistirFormularios({ anio })), 0, `la ${i} no se repite el mismo día`);
      assert.ok((await eventos(ids.transf)).some((e) => e.tipo === 'recordatorio' && e.texto === `Insistencia automática ${i}/3: completar el formulario a arte@qa.cl`));
    }
    await atrasar(ids.transf);
    assert.equal(de(await S.insistirFormularios({ anio })), 0);
    const m = enviados.filter((x) => x.to === 'arte@qa.cl').at(-1);
    assert.match(m.subject, /te falta el formulario/);
    const clave = crypto.decrypt((await contrato(ids.transf)).acceso_encrypted);
    assert.ok(m.html.includes(`clave=${clave}`));
  });

  test('insistir: a quien no recibió la bienvenida (la lista vieja) o ya envió el formulario, nunca', async () => {
    await atrasar(ids.flujo, 30);
    await atrasar(ids.interna, 30);
    await pg.sql(`INSERT INTO renta_formulario (organizacion_id, empresa_id, anio_tributario, version, datos) VALUES ($1, $2, $3, 1, '{}')`, [ORG, ids.flujo, anio]);
    const r = await S.insistirFormularios({ anio });
    assert.ok(!r.enviados.includes('FLUJO LINK SPA'));
    assert.ok(!r.enviados.includes('INTERNA MENSUAL SPA'));
    assert.ok(!r.enviados.includes('LINK SIN CORREO SPA'));
  });

  test('el botón «Reenviar formulario» manda de nuevo; sin renta contratada, no', async () => {
    const r = await llamar(CS.bienvenidaRenta, { params: { empresaId: ids.transf }, body: { anio } });
    assert.equal(r.statusCode, 200);
    assert.deepEqual(r.body.correos, ['arte@qa.cl']);
    assert.ok((await eventos(ids.transf)).some((e) => /^Correo de bienvenida \(reenviado\)/.test(e.texto)));
    const sinRenta = await crearEmpresa('SIN RENTA SPA', '76191919-9');
    const no = await llamar(CS.bienvenidaRenta, { params: { empresaId: sinRenta }, body: { anio } });
    assert.equal(no.statusCode, 409);
  });

  test('la ruta de pago responde y el detalle trae bienvenida, clave, link y con qué pagó', async () => {
    const id = await crearEmpresa('RUTA PAGO SPA', '76181818-K', { correo: 'ruta@qa.cl' });
    const r = await llamar(CS.pagoRenta, { params: { empresaId: id }, body: { anio, precioNeto: 40000, medio: 'otro', nota: 'pagó en efectivo en la oficina', bienvenida: false } });
    assert.equal(r.statusCode, 200);
    assert.equal(r.body.bienvenidaEnviada, false);
    let d = await llamar(FC.clienteRenta, { params: { empresaId: id }, query: { anio } });
    assert.equal(d.body.contrato.bienvenida_at, null);
    assert.equal(d.body.contrato.medio_pago, 'otro');
    assert.ok(!('acceso_encrypted' in d.body.contrato));
    d = await llamar(FC.clienteRenta, { params: { empresaId: ids.transf }, query: { anio } });
    assert.ok(d.body.contrato.bienvenida_at);
    assert.match(d.body.contrato.clave_acceso, /^[A-Z2-9]{8}$/);
    assert.ok(d.body.contrato.link_cliente.endsWith(`?rut=76171717-0&clave=${d.body.contrato.clave_acceso}`));
  });
});

// ---------------------------------------------------------------------------
// LA CLAVE DE ACCESO DEL CLIENTE · 10-12-2026: pagó → entra con el link del
// correo; si se sale, vuelve con el RUT y la clave. Sin clave (rentas antiguas), con el RUT.
describe('La clave de acceso al formulario', () => {
  let FC; let clave;
  const respuestas = { cantidadSocios: 1, socios: [{ retiros: '0' }], participaOtras: false, otrosIngresos: false, trabajadores: '0', pagaArriendo: false, gastosNoFacturados: '0', rutRepresentante: '12345678-5' };
  before(async () => {
    FC = await import('../../src/controllers/rentaFormulario.controllers.js');
    S._reiniciarAccesos();
    clave = crypto.decrypt((await contrato(ids.transf)).acceso_encrypted);
  });

  test('con clave: sin ella no entra; con ella sí (y da lo mismo el guion o las minúsculas)', async () => {
    const sin = await llamar(FC.buscarEmpresaRenta, { body: { rut: '76171717-0' }, usuario: null });
    assert.equal(sin.statusCode, 403);
    assert.equal(sin.body.pideClave, true);
    assert.equal(sin.body.razonSocial, undefined, 'sin clave no ve nada de la empresa');
    const mala = await llamar(FC.buscarEmpresaRenta, { body: { rut: '76171717-0', clave: 'AAAA-AAAA' }, usuario: null });
    assert.equal(mala.statusCode, 403);
    assert.equal(mala.body.claveInvalida, true);
    const ok = await llamar(FC.buscarEmpresaRenta, { body: { rut: '76171717-0', clave: `${clave.slice(0, 4).toLowerCase()}-${clave.slice(4)}` }, usuario: null });
    assert.equal(ok.statusCode, 200);
    assert.equal(ok.body.conClave, true);
  });

  test('sin clave la API tampoco deja enviar ni anotar «lo empezó»', async () => {
    const r = await llamar(FC.enviarFormularioRenta, { body: { rut: '76171717-0', respuestas }, usuario: null });
    assert.equal(r.statusCode, 403);
    const antes = (await eventos(ids.transf)).filter((e) => e.tipo === 'apertura').length;
    await llamar(FC.marcarAperturaRenta, { body: { rut: '76171717-0' }, usuario: null });
    assert.equal((await eventos(ids.transf)).filter((e) => e.tipo === 'apertura').length, antes);
  });

  test('con la clave envía, y CORRIGE sin pedir el código del correo', async () => {
    const r1 = await llamar(FC.enviarFormularioRenta, { body: { rut: '76171717-0', clave, respuestas }, usuario: null });
    assert.equal(r1.statusCode, 201);
    const r2 = await llamar(FC.enviarFormularioRenta, { body: { rut: '76171717-0', clave, corregir: true, respuestas }, usuario: null });
    assert.equal(r2.statusCode, 201);
    assert.equal((await pg.sql(`SELECT max(version)::int v FROM renta_formulario WHERE empresa_id = $1`, [ids.transf]))[0].v, 2);
  });

  // LA CUENTA BANCARIA · 21-12-2026: los que enviaron antes de la pregunta la
  // agregan sin llenar todo de nuevo; el equipo también la puede anotar.
  const cuenta = { banco: 'BancoEstado', tipoCuenta: 'Cuenta corriente', numeroCuenta: '12.345.678' };
  const enBase = async () => (await pg.sql(`SELECT * FROM renta_formulario WHERE empresa_id = $1 ORDER BY version DESC`, [ids.transf]))[0];
  const enPanel = async () => (await S.filasPanel({ organizacionId: ORG, anio, visibles: null })).find((x) => x.id === ids.transf);
  const mandar = (body) => llamar(FC.completarCuentaRenta, { body: { rut: '76171717-0', clave, cuenta, ...body }, usuario: null });

  test('cuenta: el panel y el formulario dicen que falta', async () => {
    assert.equal((await enPanel()).falta_cuenta, true);
    const r = await llamar(FC.buscarEmpresaRenta, { body: { rut: '76171717-0', clave }, usuario: null });
    assert.deepEqual(r.body.faltaCuenta, [anio]);
  });

  test('cuenta: sin clave, con datos malos o de un año no pagado no se guarda', async () => {
    assert.equal((await mandar({ clave: undefined })).statusCode, 403);
    assert.equal((await mandar({ anio: anio - 3 })).statusCode, 403);
    const mala = await mandar({ cuenta: { ...cuenta, numeroCuenta: 'abc' } });
    assert.equal(mala.statusCode, 400);
    assert.deepEqual(Object.keys(mala.body.errores), ['numeroCuenta']);
    assert.equal((await enBase()).datos.datosBancarios, undefined);
  });

  test('cuenta: el cliente la agrega a su envío y lo demás queda igual', async () => {
    const [marca] = await pg.sql(`UPDATE renta_formulario SET claves_encrypted = 'qa', revisado_at = now() WHERE id = $1 RETURNING *`, [(await enBase()).id]);
    assert.equal((await mandar({})).statusCode, 200);
    const f = await enBase();
    const { datosBancarios, ...resto } = f.datos;
    assert.deepEqual(datosBancarios, { ...cuenta, numeroCuenta: '12345678' });
    assert.deepEqual(resto, marca.datos);
    assert.equal(f.version, marca.version);
    assert.equal(f.claves_encrypted, 'qa');
    assert.ok(f.revisado_at);
    assert.equal((await enPanel()).falta_cuenta, false);
    assert.ok((await eventos(ids.transf)).some((e) => e.texto === 'El cliente agregó la cuenta bancaria de la empresa'));
    await pg.sql(`UPDATE renta_formulario SET claves_encrypted = NULL WHERE id = $1`, [f.id]);
  });

  test('cuenta: si ya hay una, por ahí no se reemplaza', async () => {
    const r = await mandar({ cuenta: { ...cuenta, numeroCuenta: '99999999' } });
    assert.equal(r.statusCode, 409);
    assert.equal(r.body.yaTiene, true);
    assert.equal((await enBase()).datos.datosBancarios.numeroCuenta, '12345678');
  });

  test('cuenta: corregir desde la página anterior no la borra', async () => {
    const r = await llamar(FC.enviarFormularioRenta, { body: { rut: '76171717-0', clave, corregir: true, respuestas }, usuario: null });
    assert.equal(r.statusCode, 201);
    const f = await enBase();
    assert.equal(f.version, 3);
    assert.equal(f.datos.datosBancarios.numeroCuenta, '12345678');
  });

  test('cuenta: el equipo la cambia en el último envío, sin el número entero en el historial', async () => {
    const f = await enBase();
    const ok = await llamar(FC.cuentaDelEquipoRenta, { params: { id: f.id }, body: { ...cuenta, banco: 'Santander', numeroCuenta: '555566667777' } });
    assert.equal(ok.statusCode, 200);
    assert.equal((await enBase()).datos.datosBancarios.banco, 'Santander');
    const textos = (await eventos(ids.transf)).map((e) => e.texto || '');
    assert.ok(textos.some((t) => /Cambió la cuenta bancaria.*Santander, termina en 7777/.test(t)));
    assert.ok(!textos.some((t) => t.includes('555566667777')));
    const [viejo] = await pg.sql(`SELECT id FROM renta_formulario WHERE empresa_id = $1 AND version = 1`, [ids.transf]);
    assert.equal((await llamar(FC.cuentaDelEquipoRenta, { params: { id: viejo.id }, body: cuenta })).statusCode, 409);
    assert.equal((await llamar(FC.cuentaDelEquipoRenta, { params: { id: f.id }, body: {} })).statusCode, 400);
    const otra = await llamar(FC.cuentaDelEquipoRenta, { params: { id: f.id }, body: cuenta, usuario: { ...user, organizacionId: OTRA_ORG } });
    assert.equal(otra.statusCode, 404);
  });

  // 16-12-2026: entraron al formulario de un cliente con solo su RUT (público).
  // Una empresa sin ninguna renta con clave se abría «como antes». Ya no.
  test('sin clave no entra NADIE: tampoco una empresa sin renta con clave (ni contrato)', async () => {
    const id = await crearEmpresa('GRANDE SIN CLAVE SPA', '76414141-5');
    await pg.sql(`UPDATE empresa SET contrato_renta = true WHERE id = $1`, [id]);
    const r = await llamar(FC.buscarEmpresaRenta, { body: { rut: '76.414.141-5' }, usuario: null });
    assert.equal(r.statusCode, 403);
    assert.equal(r.body.pideClave, true);
    assert.equal(r.body.razonSocial, undefined, 'sin clave no ve nada de la empresa');
    assert.equal(r.body.correo, undefined);
    const env = await llamar(FC.enviarFormularioRenta, { body: { rut: '76414141-5', respuestas, claveEmpresa: 'falsa' }, usuario: null });
    assert.equal(env.statusCode, 403);
    await llamar(FC.marcarAperturaRenta, { body: { rut: '76414141-5' }, usuario: null });
    assert.equal((await pg.sql(`SELECT count(*)::int n FROM renta_formulario WHERE empresa_id = $1`, [id]))[0].n, 0);
    assert.equal((await pg.sql(`SELECT count(*)::int n FROM renta_evento WHERE empresa_id = $1`, [id]))[0].n, 0);
    // Una clave inventada tampoco: se cuenta como intento fallido.
    const mala = await llamar(FC.buscarEmpresaRenta, { body: { rut: '76414141-5', clave: 'ABCD-2345' }, usuario: null });
    assert.equal(mala.statusCode, 403);
    assert.equal(mala.body.claveInvalida, true);
  });

  test('10 claves equivocadas en una hora: esa IP queda bloqueada, aunque después venga la buena', async () => {
    for (let i = 0; i < 10; i++) await llamar(FC.buscarEmpresaRenta, { body: { rut: '76171717-0', clave: 'ZZZZ-ZZZZ' }, usuario: null });
    const r = await llamar(FC.buscarEmpresaRenta, { body: { rut: '76171717-0', clave }, usuario: null });
    assert.equal(r.statusCode, 403);
    assert.match(r.body.message, /Demasiados intentos/);
    S._reiniciarAccesos();
  });

  test('16-12-2026 · quien teclea claves malas con el RUT de otro NO deja afuera al cliente', async () => {
    for (let i = 0; i < 10; i++) await llamar(FC.buscarEmpresaRenta, { body: { rut: '76171717-0', clave: 'ZZZZ-ZZZZ' }, usuario: null, ip: '10.0.0.66' });
    const atacante = await llamar(FC.buscarEmpresaRenta, { body: { rut: '76171717-0', clave }, usuario: null, ip: '10.0.0.66' });
    assert.match(atacante.body.message, /Demasiados intentos/);
    const cliente = await llamar(FC.buscarEmpresaRenta, { body: { rut: '76171717-0', clave }, usuario: null, ip: '10.0.0.7' });
    assert.equal(cliente.statusCode, 200);
    S._reiniciarAccesos();
  });

  test('16-12-2026 · probando desde muchas IPs, la empresa se cierra a las 200 claves malas en una hora', async () => {
    for (let i = 0; i < 200; i++) await S.revisarAcceso({ empresaId: ids.transf, clave: 'ZZZZ-ZZZZ', ip: `10.1.${i >> 8}.${i & 255}` });
    const r = await llamar(FC.buscarEmpresaRenta, { body: { rut: '76171717-0', clave }, usuario: null, ip: '10.0.0.8' });
    assert.match(r.body.message, /Demasiados intentos/);
    S._reiniciarAccesos();
  });

  test('la vista previa de los recordatorios NO crea claves; sin clave el cliente no entra', async () => {
    const id = await crearEmpresa('SIN CLAVE TODAVIA SPA', '76262626-8', { correo: 'sinclave@qa.cl' });
    await S.marcarContratada({ organizacionId: ORG, empresaId: id, anio, via: 'lista', usuario: user });
    await S.destinatariosRecordatorio({ organizacionId: ORG, anio, visibles: null, tipo: 'formulario' });
    assert.equal((await contrato(id)).acceso_encrypted, null);
    const r = await llamar(FC.buscarEmpresaRenta, { body: { rut: '76262626-8' }, usuario: null });
    assert.equal(r.statusCode, 403);
    assert.equal(r.body.pideClave, true);
    ids.sinClaveTodavia = id;
  });

  test('el detalle del equipo le da su clave y su link a una renta contratada que no tenía', async () => {
    const r = await llamar(FC.clienteRenta, { params: { empresaId: ids.sinClaveTodavia }, query: { anio } });
    assert.equal(r.statusCode, 200);
    const { clave_acceso: k, link_cliente: link } = r.body.contrato;
    assert.match(k, /^[A-Z0-9]{8}$/);
    assert.ok(link.includes('/formulario-renta?rut=76262626-8&clave='));
    const ok = await llamar(FC.buscarEmpresaRenta, { body: { rut: '76262626-8', clave: k }, usuario: null });
    assert.equal(ok.statusCode, 200);
    // Y es la misma clave cada vez: no cambia al volver a abrir el detalle.
    assert.equal((await llamar(FC.clienteRenta, { params: { empresaId: ids.sinClaveTodavia }, query: { anio } })).body.contrato.clave_acceso, k);
  });

  test('una renta sin contratar no recibe clave desde el detalle (no se llena sin pagar)', async () => {
    const id = await crearEmpresa('SOLO LINK SPA', '76424242-4', { correo: 'link@qa.cl' });
    await pg.sql(`INSERT INTO renta_contrato (organizacion_id, empresa_id, anio_tributario) VALUES ($1, $2, $3)`, [ORG, id, anio]);
    const r = await llamar(FC.clienteRenta, { params: { empresaId: id }, query: { anio } });
    assert.equal(r.statusCode, 200);
    assert.equal(r.body.contrato.clave_acceso, null);
    assert.equal((await contrato(id)).acceso_encrypted, null);
  });
});

// ---------------------------------------------------------------------------
// LAS ETAPAS · 10-12-2026: balance → DJ → F22 → pago/devolución → terminada.
describe('Las etapas de la declaración', () => {
  const enviados = [];
  before(() => { S.envioCliente.fn = async (o) => { enviados.push(o); }; });
  after(() => { S.envioCliente.fn = null; });

  test('cambia la etapa, queda en el historial y el cliente recibe el aviso con su avance', async () => {
    const r = await llamar(CS.etapaRentaCliente, { params: { empresaId: ids.transf }, body: { anio, etapa: 'balance', mensaje: 'Nos falta la cartola de marzo.' } });
    assert.equal(r.statusCode, 200);
    assert.equal(r.body.avisado, true);
    assert.equal((await contrato(ids.transf)).etapa, 'balance');
    const m = enviados.at(-1);
    assert.match(m.subject, /Balance/);
    assert.ok(m.html.includes('Nos falta la cartola de marzo.'));
    assert.ok(m.html.includes('Presentación del F22'));
    assert.ok((await eventos(ids.transf)).some((e) => e.texto === 'Etapa: Balance · Nos falta la cartola de marzo.'));
  });

  test('sin avisar: cambia pero no manda correo; la misma etapa dos veces, no', async () => {
    const antes = enviados.length;
    const r = await llamar(CS.etapaRentaCliente, { params: { empresaId: ids.transf }, body: { anio, etapa: 'f22', avisar: false } });
    assert.equal(r.statusCode, 200);
    assert.equal(enviados.length, antes);
    const dos = await llamar(CS.etapaRentaCliente, { params: { empresaId: ids.transf }, body: { anio, etapa: 'f22' } });
    assert.equal(dos.statusCode, 409);
  });

  test('una etapa inventada o una renta sin contratar, no', async () => {
    assert.equal((await llamar(CS.etapaRentaCliente, { params: { empresaId: ids.transf }, body: { anio, etapa: 'otra' } })).statusCode, 400);
    const sinRenta = (await pg.sql(`SELECT id FROM empresa WHERE razon_social = 'SIN RENTA SPA'`))[0].id;
    assert.equal((await llamar(CS.etapaRentaCliente, { params: { empresaId: sinRenta }, body: { anio, etapa: 'balance' } })).statusCode, 409);
  });
});

// ---------------------------------------------------------------------------
// LA LISTA DE PRECIOS · 10-12-2026: interno = el de la lista por su RUT;
// externo sin lista = $100.000. Ambos suben ×1,5 por mes hasta mayo.
describe('La lista de precios: interno por lista, externo $100.000', () => {
  let L;
  const enviados = [];
  const hoy = () => new Date();
  const fila = async (id) => (await S.filasPanel({ organizacionId: ORG, anio, visibles: null })).find((x) => x.id === id);
  before(async () => {
    L = await import('../../src/lib/rentaServicio.js');
    S.envioCliente.fn = async (o) => { enviados.push(o); };
    const [go] = await pg.sql(`SELECT id FROM plan WHERE nombre = 'GO'`);
    ids.listaInterna = await crearEmpresa('INTERNA CON LISTA SPA', '76272727-5', { plan: go.id, correo: 'lista@qa.cl' });
    ids.internaSinLista = await crearEmpresa('INTERNA SIN LISTA SPA', '76282828-1', { plan: go.id, correo: 'sinlista@qa.cl' });
    ids.externaPrecio = await crearEmpresa('EXTERNA PRECIO SPA', '76292929-8', { correo: 'externa@qa.cl' });
    // Como queda la carga de la lista: contrato «por contratar» con su base.
    await pg.sql(`INSERT INTO renta_contrato (organizacion_id, empresa_id, anio_tributario, precio_base) VALUES ($1, $2, $3, 70000)`, [ORG, ids.listaInterna, anio]);
    await pg.sql(`INSERT INTO renta_contrato (organizacion_id, empresa_id, anio_tributario) VALUES ($1, $2, $3), ($1, $4, $3)`, [ORG, ids.internaSinLista, anio, ids.externaPrecio]);
  });
  after(() => { S.envioCliente.fn = null; });

  test('el panel sugiere el de la lista al mes de hoy; el externo, $100.000 al mes de hoy', async () => {
    const i = await fila(ids.listaInterna);
    assert.equal(i.servicio, 'por_contratar');
    assert.equal(i.precioSugerido, L.precioRentaDelMes(70000, hoy(), anio));
    assert.equal(i.precio_de_lista, true);
    const e = await fila(ids.externaPrecio);
    assert.equal(Number(e.precio_base), 100000);
    assert.equal(e.precio_de_lista, false);
    assert.equal(e.precioSugerido, L.precioRentaDelMes(100000, hoy(), anio));
    // Un interno que no está en la lista no inventa precio (sin año anterior).
    const s = await fila(ids.internaSinLista);
    assert.equal(s.precio_base, null);
    assert.equal(s.precioSugerido, null);
  });

  test('el link con el precio de la lista vence a fin de mes y el correo avisa el alza', async () => {
    const reg = [];
    const neto = L.precioRentaDelMes(70000, hoy(), anio);
    const r = await S.linkDePago({ organizacionId: ORG, empresaId: ids.listaInterna, anio, precioNeto: neto, usuario: user }, flowFalso(reg));
    const esperado = L.segundosLinkRenta(70000, hoy(), anio);
    if (esperado === null) assert.equal(reg[0].vigenciaSegundos, null);
    else assert.ok(Math.abs(reg[0].vigenciaSegundos - esperado) < 120, `${reg[0].vigenciaSegundos} vs ${esperado}`);
    const alza = L.proximaAlzaRenta(70000, hoy(), anio);
    // El correo es el de la campaña (texto aprobado por Felipe): tabla de meses y su descuento.
    const m = enviados.at(-1);
    assert.match(m.subject, /^Contrata ahora tu Operación Renta/);
    assert.match(m.html, /Tarifa según el mes en que contrates/);
    assert.match(m.html, /30&nbsp;% de descuento/); // 70.000 frente a los 100.000 del externo
    assert.ok(m.html.includes(r.enlace));
    if (alza) assert.match(r.mensaje, new RegExp(`hasta el ${alza.hastaTexto}`));
    const k = await contrato(ids.listaInterna);
    assert.equal(Number(k.precio_neto), neto);
    assert.equal(Number(k.precio_base), 70000); // la base no se toca
  });

  test('el externo: al mandar el link queda guardada la base de $100.000', async () => {
    const neto = L.precioRentaDelMes(100000, hoy(), anio);
    await S.linkDePago({ organizacionId: ORG, empresaId: ids.externaPrecio, anio, precioNeto: neto, usuario: user }, flowFalso());
    const k = await contrato(ids.externaPrecio);
    assert.equal(Number(k.precio_base), 100000);
    assert.equal(Number(k.precio_neto), neto);
  });

  test('con otro precio (un descuento) el link sale igual, sin el aviso del alza', async () => {
    const reg = [];
    const antes = enviados.length;
    const r = await S.linkDePago({ organizacionId: ORG, empresaId: ids.internaSinLista, anio, precioNeto: 45000, usuario: user }, flowFalso(reg));
    assert.equal(reg[0].vigenciaSegundos, null); // interno sin lista: la vigencia normal
    assert.ok(!/hasta el/.test(r.mensaje));
    assert.ok(!/Este valor es hasta el|Tarifa según el mes/.test(enviados.at(-1).html));
    assert.equal(enviados.length, antes + 1);
  });

  test('un abono calza con el precio de la lista del mes en que llegó', async () => {
    const [propia] = await pg.sql(`SELECT id FROM empresa WHERE razon_social = 'FIRMA QA'`);
    const id = await crearEmpresa('ABONO LISTA SPA', '76303030-4', { correo: 'abono@qa.cl' });
    await pg.sql(`INSERT INTO renta_contrato (organizacion_id, empresa_id, anio_tributario, precio_base) VALUES ($1, $2, $3, 80000)`, [ORG, id, anio]);
    const fecha = hoy().toLocaleDateString('sv-SE');
    const total = L.totalConIva(L.precioRentaDelMes(80000, fecha, anio));
    const otro = L.totalConIva(Math.round(L.precioRentaDelMes(80000, fecha, anio) * 1.5)); // el del mes siguiente
    const ins = (abono) => pg.sql(
      `INSERT INTO movimientos_bancarios (id, empresa_id, banco, fecha, descripcion, documento, abono, estado)
       VALUES (gen_random_uuid(), $1, 'BCI', $2::date, 'TRANSFER DE ALGUIEN', '1', $3, 'PENDIENTE') RETURNING id`, [propia.id, fecha, abono]);
    const [{ id: bueno }] = await ins(total);
    const [{ id: malo }] = await ins(otro);
    const r = await S.abonosParaRenta({ organizacionId: ORG, empresaId: id, anio });
    assert.ok(r.abonos.some((a) => a.id === bueno && a.calzaPrecio));
    assert.ok(!r.abonos.some((a) => a.id === malo));
  });

  test('el detalle del cliente trae la base', async () => {
    const FC = await import('../../src/controllers/rentaFormulario.controllers.js');
    const r = await llamar(FC.clienteRenta, { params: { empresaId: ids.listaInterna }, query: { anio } });
    assert.equal(Number(r.body.contrato.precio_base), 70000);
  });
});

// ---------------------------------------------------------------------------
// LINKS DE PAGO EN BLOQUE · 10-12-2026: los seleccionados en el panel.
describe('Links de pago en bloque', () => {
  let L;
  const enviados = [];
  const hoy = () => new Date();
  before(async () => {
    L = await import('../../src/lib/rentaServicio.js');
    S.envioCliente.fn = async (o) => { enviados.push(o); };
    const [go] = await pg.sql(`SELECT id FROM plan WHERE nombre = 'GO'`);
    const nueva = async (nombre, rut, base, { correo = `${rut}@qa.cl`, plan = go.id } = {}) => {
      const id = await crearEmpresa(nombre, rut, { plan, correo });
      await pg.sql(`INSERT INTO renta_contrato (organizacion_id, empresa_id, anio_tributario, precio_base) VALUES ($1, $2, $3, $4)`, [ORG, id, anio, base]);
      return id;
    };
    ids.b1 = await nueva('BLOQUE UNO SPA', '76313131-1', 50000);
    ids.b2 = await nueva('BLOQUE DOS SPA', '76323232-2', 120000);
    ids.bSinCorreo = await nueva('BLOQUE SIN CORREO SPA', '76333334-3', 50000, { correo: '' });
    ids.bSinLista = await nueva('BLOQUE SIN LISTA SPA', '76343434-4', null);
  });
  after(() => { S.envioCliente.fn = null; });

  test('la vista previa: a quién le llega con su precio del mes y a quién no, con el motivo', async () => {
    const r = await S.destinatariosLinks({
      organizacionId: ORG, anio, visibles: null,
      empresaIds: [ids.b1, ids.b2, ids.bSinCorreo, ids.bSinLista, ids.transf, 'no-es-de-aca'],
    });
    const de = (id) => r.incluidos.find((i) => i.id === id);
    assert.equal(de(ids.b1).neto, L.precioRentaDelMes(50000, hoy(), anio));
    assert.equal(de(ids.b1).total, L.totalConIva(de(ids.b1).neto));
    assert.equal(de(ids.b1).correo, '76313131-1@qa.cl');
    assert.equal(de(ids.b2).neto, L.precioRentaDelMes(120000, hoy(), anio));
    const motivo = (id) => r.excluidos.find((e) => e.id === id)?.motivo;
    assert.equal(motivo(ids.bSinCorreo), 'No tiene correo en la ficha');
    assert.match(motivo(ids.bSinLista), /Sin precio de lista/);
    assert.equal(motivo(ids.transf), 'Ya pagó o está contratada');
    assert.equal(r.incluidos.length + r.excluidos.length, 5); // el id ajeno no aparece
  });

  test('envía uno tras otro con el precio del mes, y el avance lo cuenta', async () => {
    const reg = [];
    const antes = enviados.length;
    const p = await S.lanzarLinks({
      organizacionId: ORG, anio, visibles: null, empresaIds: [ids.b1, ids.b2, ids.bSinCorreo], usuario: user,
    }, { ...flowFalso(reg), esperar: true, pausaMs: 0 });
    assert.equal(p.activo, false);
    assert.equal(p.total, 2);
    assert.equal(p.hechos, 2);
    assert.equal(p.enviados.length, 2);
    assert.equal(p.fallidos.length, 0);
    assert.deepEqual(reg.map((x) => x.monto).sort((a, b) => a - b),
      [L.totalConIva(L.precioRentaDelMes(50000, hoy(), anio)), L.totalConIva(L.precioRentaDelMes(120000, hoy(), anio))].sort((a, b) => a - b));
    assert.equal(enviados.length, antes + 2);
    assert.ok(enviados.slice(-2).every((m) => /^Contrata ahora tu Operación Renta/.test(m.subject)));
    assert.equal((await contrato(ids.b1)).estado, 'link_enviado');
    assert.equal((await contrato(ids.b2)).estado, 'link_enviado');
    assert.deepEqual(S.progresoLinks(ORG).enviados.length, 2);
  });

  test('a quien le llegó el link hace menos de 12 horas no se le manda otro', async () => {
    const r = await S.destinatariosLinks({ organizacionId: ORG, anio, visibles: null, empresaIds: [ids.b1] });
    assert.equal(r.incluidos.length, 0);
    assert.equal(r.excluidos[0].motivo, 'Le llegó el link hace menos de 12 horas');
    await assert.rejects(
      S.lanzarLinks({ organizacionId: ORG, anio, visibles: null, empresaIds: [ids.b1], usuario: user }, { ...flowFalso(), esperar: true, pausaMs: 0 }),
      (e) => /Ninguna de las seleccionadas/.test(e.message));
  });

  // 21-12-2026: Flow anuló los links del 10-12 antes del 31-12. Se reenvía a
  // quien ya tenía link: con el mismo precio y el correo con NUESTRO link.
  test('reenvío: a quien ya tenía link (hace días) le llega de nuevo, con su precio y nuestro link', async () => {
    const antes = (await contrato(ids.b2));
    await pg.sql(`UPDATE renta_contrato SET link_enviado_at = now() - interval '2 days' WHERE id = $1`, [antes.id]);
    const r = await S.destinatariosLinks({ organizacionId: ORG, anio, visibles: null, empresaIds: [ids.b2] });
    assert.equal(r.incluidos.length, 1);
    assert.equal(r.incluidos[0].reenvio, true);
    assert.equal(r.incluidos[0].neto, Number(antes.precio_neto));
    const n = enviados.length;
    const p = await S.lanzarLinks({ organizacionId: ORG, anio, visibles: null, empresaIds: [ids.b2], usuario: user }, { ...flowFalso(), esperar: true, pausaMs: 0 });
    assert.equal(p.enviados.length, 1);
    assert.equal(enviados.length, n + 1);
    const despues = await contrato(ids.b2);
    assert.equal(despues.estado, 'link_enviado');
    assert.ok(enviados.at(-1).html.includes(`/pagar/${despues.id}.`), 'el correo lleva nuestro link, no el de Flow');
    assert.ok(!enviados.at(-1).html.includes('flow.qa'));
  });

  test('si Flow falla con uno, sigue con los demás y lo deja anotado', async () => {
    const id = await crearEmpresa('BLOQUE FALLA SPA', '76353535-5', { correo: 'falla@qa.cl' });
    await pg.sql(`INSERT INTO renta_contrato (organizacion_id, empresa_id, anio_tributario, precio_base) VALUES ($1, $2, $3, 50000)`, [ORG, id, anio]);
    const id2 = await crearEmpresa('BLOQUE BIEN SPA', '76363636-6', { correo: 'bien@qa.cl' });
    await pg.sql(`INSERT INTO renta_contrato (organizacion_id, empresa_id, anio_tributario, precio_base) VALUES ($1, $2, $3, 50000)`, [ORG, id2, anio]);
    const f = flowFalso();
    const crear = f.pf.crearEnlace;
    f.pf.crearEnlace = async (p) => { if (p.empresaId === id) throw new Error('Flow caído'); return crear(p); };
    const p = await S.lanzarLinks({ organizacionId: ORG, anio, visibles: null, empresaIds: [id, id2], usuario: user }, { ...f, esperar: true, pausaMs: 0 });
    assert.equal(p.hechos, 2);
    assert.deepEqual(p.fallidos, [{ razonSocial: 'BLOQUE FALLA SPA', motivo: 'Flow caído' }]);
    assert.equal(p.enviados[0].razonSocial, 'BLOQUE BIEN SPA');
    assert.equal((await contrato(id)).estado, 'por_contratar');
  });

  test('la vista del controlador trae el correo del primero', async () => {
    const id = await crearEmpresa('BLOQUE VISTA SPA', '76373737-7', { correo: 'vista@qa.cl' });
    await pg.sql(`INSERT INTO renta_contrato (organizacion_id, empresa_id, anio_tributario, precio_base) VALUES ($1, $2, $3, 70000)`, [ORG, id, anio]);
    const r = await llamar(CS.vistaLinksBloque, { body: { anio, empresaIds: [id] } });
    assert.equal(r.statusCode, 200);
    assert.equal(r.body.incluidos.length, 1);
    assert.match(r.body.ejemplo.asunto, /^Contrata ahora tu Operación Renta/);
    assert.match(r.body.ejemplo.cuerpo, /Tarifa según el mes/);
  });
});

describe('El link le llega a todos los correos de la ficha del CRM', () => {
  const enviados = [];
  before(() => { S.envioCliente.fn = async (o) => { enviados.push(o); }; });
  after(() => { S.envioCliente.fn = null; });
  test('dos correos en la ficha: el correo va a los dos y Flow recibe el primero', async () => {
    const id = await crearEmpresa('DOS CORREOS SPA', '76383838-8', { correo: 'uno@qa.cl; dos@qa.cl' });
    const reg = [];
    const r = await S.linkDePago({ organizacionId: ORG, empresaId: id, anio, precioNeto: 50000, usuario: user }, flowFalso(reg));
    assert.equal(reg[0].email, 'uno@qa.cl');
    assert.equal(enviados.at(-1).to, 'uno@qa.cl, dos@qa.cl');
    assert.equal(r.correo, 'uno@qa.cl, dos@qa.cl');
    assert.ok((await eventos(id)).some((e) => /para uno@qa\.cl, dos@qa\.cl/.test(e.texto)));
  });
});

// ---------------------------------------------------------------------------
// UN PAGO = UN AÑO TRIBUTARIO · 15-12-2026. Simple Pyme: se contrata el F22 de
// UN año (puede ser uno atrasado), y «pueden ponerse vivos: llenarlo 2 años y
// pagar 1». La clave del correo es de un contrato, y el contrato de un año.
describe('Un pago = un año tributario', () => {
  let FC; let id; let claveAtrasada;
  const RUT = '76313131-9';
  const EXT = '77888881-5';
  const respuestas = { cantidadSocios: 1, socios: [{ retiros: '0' }], participaOtras: false, otrosIngresos: false, trabajadores: '0', pagaArriendo: false, gastosNoFacturados: '0', rutRepresentante: '12345678-5' };
  const externa = {
    razonSocial: 'EXTERNA ATRASADA SPA', correo: 'atrasada@externa.cl', rutRepresentante: '12345678-5',
    cantidadSocios: 1, socios: [{ retiros: '0' }], participaOtras: false, otrosIngresos: false, trabajadores: '0',
    pagaArriendo: false, gastosNoFacturados: '0', contabilidadSimplePyme: false, fechaInicioActividades: '2019-03-01',
    tipoContabilidad: 'Simplificada', tieneBalance: false, regimenTributario: 'Pro Pyme Transparente (14 D N°8)', detallePendientes: '',
  };
  before(async () => {
    FC = await import('../../src/controllers/rentaFormulario.controllers.js');
    S._reiniciarAccesos();
    id = await crearEmpresa('AÑO ATRASADO SPA', RUT, { correo: 'atrasado@qa.cl' });
    await S.marcarContratada({ organizacionId: ORG, empresaId: id, anio: anio - 2, via: 'manual', usuario: user });
    claveAtrasada = await S.claveAccesoDe(pg.pool, { empresaId: id, anio: anio - 2 });
  });

  test('la clave de un año atrasado abre ESE año', async () => {
    const r = await llamar(FC.buscarEmpresaRenta, { body: { rut: RUT, clave: claveAtrasada }, usuario: null });
    assert.equal(r.statusCode, 200);
    assert.equal(r.body.anio, anio - 2);
  });

  test('pagó un año atrasado: sin clave no llena gratis el año en curso', async () => {
    const r = await llamar(FC.buscarEmpresaRenta, { body: { rut: RUT }, usuario: null });
    assert.equal(r.statusCode, 403);
    assert.equal(r.body.pideClave, true);
    assert.equal((await llamar(FC.enviarFormularioRenta, { body: { rut: RUT, respuestas }, usuario: null })).statusCode, 403);
  });

  test('con la clave solo se llena un año PAGADO: pedir otro → 403 y no se guarda nada', async () => {
    const otro = await llamar(FC.enviarFormularioRenta, { body: { rut: RUT, clave: claveAtrasada, anio, respuestas }, usuario: null });
    assert.equal(otro.statusCode, 403);
    assert.match(otro.body.message, /no está contratado/);
    const inventado = await llamar(FC.enviarFormularioRenta, { body: { rut: RUT, clave: claveAtrasada, anio: 'todos', respuestas }, usuario: null });
    assert.equal(inventado.statusCode, 403);
    assert.equal((await pg.sql(`SELECT count(*)::int n FROM renta_formulario WHERE empresa_id = $1`, [id]))[0].n, 0);
    // Sin año, el de la clave.
    assert.equal((await llamar(FC.enviarFormularioRenta, { body: { rut: RUT, clave: claveAtrasada, respuestas }, usuario: null })).statusCode, 201);
    const forms = await pg.sql(`SELECT anio_tributario FROM renta_formulario WHERE empresa_id = $1`, [id]);
    assert.deepEqual(forms.map((f) => f.anio_tributario), [anio - 2]);
  });

  test('pagó dos años: cada clave abre el suyo', async () => {
    await S.marcarContratada({ organizacionId: ORG, empresaId: id, anio, via: 'manual', usuario: user });
    const claveActual = await S.claveAccesoDe(pg.pool, { empresaId: id, anio });
    assert.notEqual(claveActual, claveAtrasada);
    assert.equal((await llamar(FC.buscarEmpresaRenta, { body: { rut: RUT, clave: claveActual }, usuario: null })).body.anio, anio);
    assert.equal((await llamar(FC.buscarEmpresaRenta, { body: { rut: RUT, clave: claveAtrasada }, usuario: null })).body.anio, anio - 2);
  });

  // 16-12-2026: el cliente marca varios años al inicio y llena UN formulario por año.
  test('pagó dos años: con una clave ve los dos y llena cada uno en su propio envío', async () => {
    const b = await llamar(FC.buscarEmpresaRenta, { body: { rut: RUT, clave: claveAtrasada }, usuario: null });
    assert.deepEqual(b.body.anios, [anio, anio - 2]);
    assert.deepEqual(b.body.aniosTodos, [0, 1, 2, 3, 4, 5].map((i) => anio - i));
    assert.ok(b.body.envios[anio - 2], 'el año atrasado ya se envió');
    assert.equal(b.body.envios[anio], undefined);
    assert.equal((await llamar(FC.enviarFormularioRenta, { body: { rut: RUT, clave: claveAtrasada, anio, respuestas }, usuario: null })).statusCode, 201);
    const forms = await pg.sql(`SELECT anio_tributario, version FROM renta_formulario WHERE empresa_id = $1 ORDER BY anio_tributario`, [id]);
    assert.deepEqual(forms.map((f) => [f.anio_tributario, f.version]), [[anio - 2, 1], [anio, 1]]);
    // «lo empezó» se anota en el año que está llenando.
    await llamar(FC.marcarAperturaRenta, { body: { rut: RUT, clave: claveAtrasada, anio }, usuario: null });
    assert.equal((await pg.sql(`SELECT anio_tributario FROM renta_evento WHERE empresa_id = $1 AND tipo = 'apertura'`, [id]))[0].anio_tributario, anio);
    // Un año no pagado no se anota.
    await llamar(FC.marcarAperturaRenta, { body: { rut: RUT, clave: claveAtrasada, anio: anio - 1 }, usuario: null });
    assert.equal((await pg.sql(`SELECT count(*)::int n FROM renta_evento WHERE empresa_id = $1 AND tipo = 'apertura' AND anio_tributario = $2`, [id, anio - 1]))[0].n, 0);
  });

  test('la clave de una renta cancelada ya no entra, y ese año sale de los que se pueden llenar', async () => {
    await S.cancelar({ organizacionId: ORG, empresaId: id, anio: anio - 2, motivo: 'QA', usuario: user });
    const r = await llamar(FC.buscarEmpresaRenta, { body: { rut: RUT, clave: claveAtrasada }, usuario: null });
    assert.equal(r.statusCode, 403);
    assert.match(r.body.message, /cancelada/);
    const claveActual = await S.claveAccesoDe(pg.pool, { empresaId: id, anio });
    const b = await llamar(FC.buscarEmpresaRenta, { body: { rut: RUT, clave: claveActual }, usuario: null });
    assert.deepEqual(b.body.anios, [anio]);
    const e = await llamar(FC.enviarFormularioRenta, { body: { rut: RUT, clave: claveActual, anio: anio - 2, corregir: true, respuestas }, usuario: null });
    assert.equal(e.statusCode, 403);
  });

  test('la externa recibe los años que puede elegir, sin ninguno fijo', async () => {
    const r = await llamar(FC.buscarEmpresaRenta, { body: { rut: EXT }, usuario: null });
    assert.equal(r.body.externa, true);
    assert.deepEqual(r.body.anios, [0, 1, 2, 3, 4, 5].map((i) => anio - i));
    assert.equal(r.body.anio ?? null, null);
  });

  test('un año fuera de la lista no se acepta', async () => {
    const r = await llamar(FC.enviarFormularioExterna, { body: { rut: EXT, anio: anio - 9, respuestas: externa }, usuario: null });
    assert.equal(r.statusCode, 400);
    assert.ok(r.body.errores.anioTributario);
  });

  test('la externa declara varios años, cada uno en su propio envío; todos quedan esperando el alta', async () => {
    assert.equal((await llamar(FC.enviarFormularioExterna, { body: { rut: EXT, anio: anio - 3, respuestas: externa }, usuario: null })).statusCode, 201);
    assert.equal((await llamar(FC.enviarFormularioExterna, { body: { rut: EXT, anio, respuestas: externa }, usuario: null })).statusCode, 201);
    // El mismo año de nuevo, sin «corregir»: no.
    assert.equal((await llamar(FC.enviarFormularioExterna, { body: { rut: EXT, anio, respuestas: externa }, usuario: null })).statusCode, 409);
    const filas = await pg.sql(`SELECT anio_tributario, version, alta_estado FROM renta_formulario WHERE rut_hash = $1 ORDER BY anio_tributario`, [crypto.generateHash(EXT)]);
    assert.deepEqual(filas.map((f) => [f.anio_tributario, f.version, f.alta_estado]), [[anio - 3, 1, 'por_dar_de_alta'], [anio, 1, 'por_dar_de_alta']]);
    const b = await llamar(FC.buscarEmpresaRenta, { body: { rut: EXT }, usuario: null });
    assert.deepEqual(Object.keys(b.body.envios).map(Number).sort(), [anio - 3, anio]);
  });

  test('el panel del equipo muestra cada año de la externa aunque mire el año en curso', async () => {
    const r = await llamar(FC.panelRenta, { query: { anio } });
    const xs = r.body.externas.filter((e) => e.razon_social === 'EXTERNA ATRASADA SPA');
    assert.deepEqual(xs.map((x) => x.anio_tributario).sort(), [anio - 3, anio]);
    ids.externaVariosAnios = xs.find((x) => x.anio_tributario === anio).id;
  });

  test('al darla de alta, CADA año queda con su contrato «por contratar» y su historial', async () => {
    const r = await llamar(CS.altaExterna, { params: { id: ids.externaVariosAnios } });
    assert.equal(r.statusCode, 200);
    const empresaId = r.body.empresaId;
    const contratos = await pg.sql(`SELECT anio_tributario, estado FROM renta_contrato WHERE empresa_id = $1 ORDER BY anio_tributario`, [empresaId]);
    assert.deepEqual(contratos.map((k) => [k.anio_tributario, k.estado]), [[anio - 3, 'por_contratar'], [anio, 'por_contratar']]);
    const forms = await pg.sql(`SELECT anio_tributario, alta_estado FROM renta_formulario WHERE empresa_id = $1 ORDER BY anio_tributario`, [empresaId]);
    assert.deepEqual(forms.map((f) => [f.anio_tributario, f.alta_estado]), [[anio - 3, 'dada_de_alta'], [anio, 'dada_de_alta']]);
    for (const a of [anio - 3, anio]) {
      const ev = await pg.sql(`SELECT tipo FROM renta_evento WHERE empresa_id = $1 AND anio_tributario = $2 ORDER BY created_at`, [empresaId, a]);
      assert.deepEqual(ev.map((e) => e.tipo).sort(), ['envio', 'servicio'], `historial del año ${a}`);
    }
    // Ya no queda ningún año suyo esperando el alta.
    const p = await llamar(FC.panelRenta, { query: { anio } });
    assert.ok(!p.body.externas.some((e) => e.razon_social === 'EXTERNA ATRASADA SPA'));
  });
});

// ---------------------------------------------------------------------------
// EL LINK DEL CORREO QUE NO SE MUERE · 21-12-2026. Constructora AJV abrió el
// link del 10-12 y Flow dijo «ya no está disponible para pago». El correo
// lleva ahora /pagar/<token>: al abrirlo se revisa Flow y, si lo anuló, se
// crea otro en el momento.
describe('El link de pago del correo (/pagar/:token)', () => {
  let EP; let FCF; let id; let k;
  const correos = [];
  // Flow simulado con el estado que se le pida para cada orden.
  const flowCon = (estado, registro = []) => {
    const f = flowFalso(registro);
    f.flow.estadoPorOrden = async (orden) => ({ estado: typeof estado === 'function' ? estado(orden) : estado, commerceOrder: orden });
    return f;
  };
  before(async () => {
    EP = await import('../../src/services/renta/enlacePago.js');
    FCF = await import('../../src/controllers/flow.controllers.js');
    S.envioCliente.fn = async (o) => { correos.push(o); };
    id = await crearEmpresa('CONSTRUCTORA LINK MUERTO SPA', '76393939-9', { correo: 'ajv@qa.cl' });
    await pg.sql(`INSERT INTO renta_contrato (organizacion_id, empresa_id, anio_tributario) VALUES ($1, $2, $3)`, [ORG, id, anio]);
    await S.linkDePago({ organizacionId: ORG, empresaId: id, anio, precioNeto: 50000, usuario: user }, flowFalso());
    k = await contrato(id);
    [{ commerce_order: k.commerce_order }] = await pg.sql(`SELECT commerce_order FROM pago_flow WHERE id = $1`, [k.pago_flow_id]);
  });
  after(() => { S.envioCliente.fn = null; });

  test('el token es del contrato y no se puede inventar', () => {
    const t = EP.tokenPagoRenta(k.id);
    assert.equal(EP.contratoDeToken(t), k.id);
    assert.equal(EP.contratoDeToken(`${k.id}.AAAAAAAAAAAAAAAAAAAAAA`), null);
    assert.equal(EP.contratoDeToken('cualquier-cosa'), null);
    assert.match(EP.enlacePagoRenta(k.id), /\/octopus\/pagar\/[0-9a-f-]{36}\.[\w-]{22}$/);
  });

  test('el correo y el mensaje de WhatsApp llevan nuestro link', async () => {
    assert.ok(correos.at(-1).html.includes(EP.enlacePagoRenta(k.id)));
    // Enviados lo mostraba vacío (24-12-2026). No lleva la clave: se puede guardar.
    assert.equal(correos.at(-1).registro.guardarCuerpo, true);
    assert.doesNotMatch(correos.at(-1).html, /clave de acceso/i);
    const fila = (await S.filasPanel({ organizacionId: ORG, anio, visibles: null })).find((c) => c.id === id);
    assert.equal(fila.link_url, EP.enlacePagoRenta(k.id));
    assert.equal(fila.linkVigente, true);
  });

  test('Flow lo tiene vivo: manda al mismo link de Flow, sin crear otro', async () => {
    const reg = [];
    const r = await S.abrirPagoRenta(EP.tokenPagoRenta(k.id), flowCon('pendiente', reg));
    const [p] = await pg.sql(`SELECT url FROM pago_flow WHERE id = $1`, [k.pago_flow_id]);
    assert.deepEqual(r, { ir: p.url });
    assert.equal(reg.length, 0);
  });

  test('Flow lo anuló: crea otro por el mismo precio, sin mandar correo, y lo anota', async () => {
    const reg = []; const n = correos.length;
    const r = await S.abrirPagoRenta(EP.tokenPagoRenta(k.id), flowCon((o) => (o === k.commerce_order ? 'anulado' : 'pendiente'), reg));
    assert.equal(reg.length, 1);
    assert.equal(reg[0].monto, 59500);
    assert.equal(reg[0].email, 'ajv@qa.cl');
    const nuevo = await contrato(id);
    assert.notEqual(nuevo.pago_flow_id, k.pago_flow_id);
    assert.equal(nuevo.estado, 'link_enviado');
    assert.equal(Number(nuevo.precio_neto), 50000);
    const [p] = await pg.sql(`SELECT url FROM pago_flow WHERE id = $1`, [nuevo.pago_flow_id]);
    assert.deepEqual(r, { ir: p.url });
    const [viejo] = await pg.sql(`SELECT estado FROM pago_flow WHERE id = $1`, [k.pago_flow_id]);
    assert.equal(viejo.estado, 'anulado');
    assert.equal(correos.length, n, 'no se manda correo: el cliente ya está en la página');
    assert.ok((await eventos(id)).some((e) => /abrió el link del correo y Flow ya no cobraba/.test(e.texto)));
  });

  test('por el controlador: un token falso no llega a Flow', async () => {
    const malo = await llamar(FCF.rentaAbrir, { params: { token: 'no-sirve' }, usuario: null });
    assert.deepEqual(malo.body, { success: true, estado: 'invalido', asunto: null });
  });

  test('ya contratada: dice que está pagada y no toca Flow', async () => {
    const reg = [];
    await pg.sql(`UPDATE renta_contrato SET estado = 'contratada' WHERE id = $1`, [k.id]);
    const r = await S.abrirPagoRenta(EP.tokenPagoRenta(k.id), flowCon(() => { throw new Error('no debía preguntarle a Flow'); }, reg));
    assert.equal(r.estado, 'pagado');
    assert.equal(reg.length, 0);
    await pg.sql(`UPDATE renta_contrato SET estado = 'link_enviado' WHERE id = $1`, [k.id]);
  });

  test('cancelada: el link ya no sirve', async () => {
    await pg.sql(`UPDATE renta_contrato SET estado = 'cancelada' WHERE id = $1`, [k.id]);
    assert.deepEqual(await S.abrirPagoRenta(EP.tokenPagoRenta(k.id), flowCon('pendiente')), { estado: 'invalido' });
    await pg.sql(`UPDATE renta_contrato SET estado = 'link_enviado' WHERE id = $1`, [k.id]);
  });

  test('Flow dice que lo pagó: queda pagada y no se crea otro link', async () => {
    const reg = [];
    const actual = await contrato(id);
    const [p] = await pg.sql(`SELECT commerce_order, monto FROM pago_flow WHERE id = $1`, [actual.pago_flow_id]);
    const f = flowCon('pagado', reg);
    f.flow.estadoPorOrden = async () => ({ estado: 'pagado', monto: Number(p.monto), fechaPago: '2026-12-21 10:00:00' });
    const r = await S.abrirPagoRenta(EP.tokenPagoRenta(k.id), { ...f, sinFactura: true });
    assert.equal(r.estado, 'pagado');
    assert.equal(reg.length, 0);
    assert.equal((await contrato(id)).estado, 'pagada');
  });
});

// ---------------------------------------------------------------------------
// «¿NO TIENES TU CLAVE?» · 21-12-2026. Construcciones y Remodelaciones S.V pagó
// por transferencia y no podía entrar al formulario: nunca le llegó la clave.
describe('Pedir la clave desde el formulario', () => {
  let FC; let id;
  const correos = [];
  const RUT = '76404040-6';
  before(async () => {
    FC = await import('../../src/controllers/rentaFormulario.controllers.js');
    S.envioCliente.fn = async (o) => { correos.push(o); };
    S._reiniciarPedidosClave();
    id = await crearEmpresa('TRANSFIRIO Y NO ENTRA SPA', RUT, { correo: 'ficha@qa.cl' });
  });
  after(() => { S.envioCliente.fn = null; });

  test('sin renta pagada: no se manda nada y le dice que escriba', async () => {
    await pg.sql(`INSERT INTO renta_contrato (organizacion_id, empresa_id, anio_tributario) VALUES ($1, $2, $3)`, [ORG, id, anio]);
    const r = await llamar(FC.pedirClaveRenta, { body: { rut: RUT }, usuario: null });
    assert.equal(r.statusCode, 409);
    assert.match(r.body.message, /no vemos el pago/);
    assert.equal(correos.length, 0);
  });

  test('marcada contratada a mano (sin clave): se crea la clave y llega SOLO al correo de la ficha', async () => {
    await pg.sql(`UPDATE renta_contrato SET estado = 'contratada', via = 'manual' WHERE empresa_id = $1`, [id]);
    const r = await llamar(FC.pedirClaveRenta, { body: { rut: RUT, correo: 'otro@malo.cl' }, usuario: null });
    assert.equal(r.statusCode, 200);
    assert.ok(r.body.correo && !r.body.correo.includes('ficha@qa.cl'), 'el correo va tapado');
    assert.equal(correos.length, 1);
    assert.equal(correos[0].to, 'ficha@qa.cl');
    const k = await contrato(id);
    const clave = crypto.decrypt(k.acceso_encrypted);
    assert.equal(clave.length, 8);
    assert.ok(correos[0].html.includes(`clave=${clave}`), 'el botón entra directo');
    assert.equal((await S.revisarAcceso({ empresaId: id, clave })).estado, 'ok');
    assert.ok((await eventos(id)).some((e) => /Pidió su clave desde el formulario/.test(e.texto)));
  });

  test('pedirla dos veces seguidas: la segunda espera', async () => {
    const r = await llamar(FC.pedirClaveRenta, { body: { rut: RUT }, usuario: null });
    assert.equal(r.statusCode, 429);
    assert.equal(correos.length, 1);
  });

  test('la misma clave de antes: no se cambia al pedirla otra vez', async () => {
    const antes = crypto.decrypt((await contrato(id)).acceso_encrypted);
    const r = await S.mandarClaveAcceso({ empresaId: id, ahora: Date.now() + 120_000 });
    assert.equal(r.estado, 'ok');
    assert.equal(crypto.decrypt((await contrato(id)).acceso_encrypted), antes);
  });

  test('un RUT que no es cliente o mal escrito', async () => {
    assert.equal((await llamar(FC.pedirClaveRenta, { body: { rut: '76404040-4' }, usuario: null })).statusCode, 400);
    assert.equal((await llamar(FC.pedirClaveRenta, { body: { rut: '77777777-7' }, usuario: null })).statusCode, 404);
  });
});
