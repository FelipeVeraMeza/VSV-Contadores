// ============================================================================
// SOLICITUDES DE CONTRATO DE TRABAJO · 16-12-2026
// La lógica pura (src/lib/contratosTrabajo.js) y el servicio contra un
// Postgres desechable (qa/rentaPostgres.mjs): formulario, Clave Única, alta en
// el CRM, pago contra la cartola y la planilla vieja del Google Form.
// ============================================================================
import { ORG, abrirPostgres } from '../rentaPostgres.mjs';
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../../src/lib/contratosTrabajo.js';

const HOY = '2026-12-16';
// Los abonos y pagos van con la fecha REAL: el servicio no propone un abono de
// más de 3 días antes del pedido, y con la fecha fija la suite se rompía sola.
const HOY_REAL = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
const trabajador = (x = {}) => ({
  ...L.TRABAJADOR_VACIO,
  nombres: 'Ana María', apellidoPaterno: 'Pérez', apellidoMaterno: 'Soto', rut: '12345678-5', fechaNacimiento: '1990-05-10',
  sexo: 'F', estadoCivil: 'soltero', nacionalidad: 'Chilena', direccion: 'Los Aromos 123', comuna: 'Ñuñoa',
  correo: 'ana@qa.cl', telefono: '+56911111111', salud: 'Fonasa', afp: 'Modelo',
  cargo: 'Vendedora', funciones: 'Atención de público y ventas en el local.', lugarTrabajo: 'Av. Siempre Viva 742, Santiago',
  tipoContrato: 'indefinido', fechaInicio: '2026-12-01', horasSemanales: '42', dias: ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes'],
  horario: '09:00 a 18:00', sueldo: '539.000', tipoSueldo: 'bruto', gratificacion: 'art50', mesCotizacion: '2026-12',
  ...x,
});

// ---------------------------------------------------------------------------
describe('Las reglas del formulario (sin base)', () => {
  test('un trabajador completo pasa; el precio es $11.900 por trabajador', () => {
    const v = L.validarTrabajador(trabajador(), { hoy: HOY });
    assert.deepEqual(v.errores, {});
    assert.equal(v.datos.sueldo, 539000);
    assert.equal(L.totalContratos(1), 11900);
    assert.equal(L.totalContratos(3), 35700);
  });

  test('lo que la planilla vieja dejaba pasar ahora se frena', () => {
    const v = L.validarTrabajador(trabajador({ rut: '12345678-9', sueldo: '500', horasSemanales: '44', correo: 'sin-arroba' }), { hoy: HOY });
    assert.match(v.errores.rut, /no es válido/);
    assert.match(v.errores.sueldo, /monto completo/, '«500» no son $500.000');
    assert.match(v.errores.horasSemanales, /42 horas/, 'desde el 26-04-2026 la jornada máxima es 42');
    assert.match(v.errores.correo, /21\.327/);
  });

  test('plazo fijo pide término; por obra pide la obra; Art. 22 no pide horas', () => {
    assert.ok(L.validarTrabajador(trabajador({ tipoContrato: 'plazo_fijo' }), { hoy: HOY }).errores.fechaTermino);
    assert.ok(L.validarTrabajador(trabajador({ tipoContrato: 'plazo_fijo', fechaTermino: '2026-11-01' }), { hoy: HOY }).errores.fechaTermino);
    assert.deepEqual(L.validarTrabajador(trabajador({ tipoContrato: 'plazo_fijo', fechaTermino: '2027-02-28' }), { hoy: HOY }).errores, {});
    assert.ok(L.validarTrabajador(trabajador({ tipoContrato: 'por_obra' }), { hoy: HOY }).errores.obra);
    assert.deepEqual(L.validarTrabajador(trabajador({ art22: true, horasSemanales: '', dias: [] }), { hoy: HOY }).errores, {});
  });

  test('honorarios: sin jornada, AFP ni gratificación', () => {
    const v = L.validarTrabajador(trabajador({ tipoContrato: 'honorarios', afp: '', salud: '', gratificacion: '', horasSemanales: '', dias: [], mesCotizacion: '' }), { hoy: HOY });
    assert.deepEqual(v.errores, {});
  });

  test('un menor de edad pasa con aviso; una fecha de inicio de hace dos meses avisa', () => {
    const v = L.validarTrabajador(trabajador({ fechaNacimiento: '2010-01-01', fechaInicio: '2026-10-01' }), { hoy: HOY });
    assert.deepEqual(v.errores, {});
    assert.equal(v.avisos.length, 2);
  });

  test('la Clave Única: se pide si no la tenemos; si la tenemos, solo si cambió', () => {
    const base = { rut: '76111111-6', correo: 'rrhh@qa.cl', contacto: 'Juan', rutRepresentante: '12345678-5' };
    assert.ok(L.validarEmpresa(base, { conocida: true, claveUnica: 'falta' }).errores.claveUnica);
    assert.equal(L.validarEmpresa(base, { conocida: true, claveUnica: 'tenemos' }).ok, true);
    assert.ok(L.validarEmpresa({ ...base, claveUnicaCambio: true }, { conocida: true, claveUnica: 'tenemos' }).errores.claveUnica);
    const sin = L.validarEmpresa({ ...base, claveUnica: 'OtraClave1' }, { conocida: true, claveUnica: 'tenemos' });
    assert.equal(sin.datos.claveUnica, '', 'si no dijo que cambió, la clave escrita no se usa');
    assert.ok(L.validarEmpresa(base, { conocida: false, claveUnica: 'falta' }).errores.razonSocial);
  });

  test('la planilla del Google Form: comillas, filas corridas, «RUT:» y la clave aparte', () => {
    const titulos = ['PAGADO', 'Realizado', 'Marca temporal', 'Razon social de la empresa', 'RUT De la empresa', 'Nombre del trabajador',
      'Rut del trabajador', 'Fecha de nacimiento del trabajador', 'Sexo del trabajador', 'Estado Civil  del trabajador', 'Nacionalidad',
      'Domicilio  del trabajador', 'Mail del Trabajador', 'Previsión de salud  del trabajador', 'AFP  del trabajador', 'Sueldo bruto del Trabajador',
      'Gratificación legal', 'Cargo del trabajadro', 'Dirección de donde realizará sus funciones el trabajador',
      'Tipo de contrato del trabajador (si es a plazo fijo, definir el plazo)', 'Fecha de inicio del contrato', 'Telefono del trabajador', 'Puntuación',
      'Cantidad de horas trabajadas (Maximo 44)', 'Distribución de la jornada laboral (lunes a viernes u otra)', 'Pago de quincena - indicar monto ($0 u otro)',
      'Bonos', 'Otras clausulas', 'Pago de gratificaciones - Indicar monto ($0 u Otro)', 'Desde que mes comenzará a cotizar ?',
      'RUT del representante legal de la empresa', 'Clave unica representante legal'];
    const fila1 = ['SI', 'SI', '23/5/2025 15:55:07', 'VYDCONSULTORA', '78.100.131-7', 'David Eduardo Navarro Navarro', '15609098-0', '23/2/1984', 'Masculino',
      'Soltero', 'Chilena', 'Av Francia 1137', 'd@qa.cl', 'Fonasa', '"Modelo\n"', '848.25', '128.25', 'Operador', 'Lampa', 'Semanal', '26/5/2025', '944108390', '',
      '42,5', 'Lunes a Viernes', '0', '0', '', '0', 'DICIEMBRE', '12345678-5', 'SECRETA-1'];
    const fila2 = ['', '', 'Realización de evaluaciones nutricionales y atenciones clínicas', 'Razón Social: FAY SPA', 'RUT: 78.221.287-7', 'KATALINA ARLETT VERA AHUMADA',
      '19941252-3', '31/5/1998', 'FEMENINO', 'SOLTERA', 'CHILENA', 'LOS ALELIES 360', 'K@QA.CL', 'FONASA', 'PLANVITAL', '-', '-', '-', 'VIÑA', 'HONORARIOS', '1/11/2025'];
    const r = L.leerPlanillaContratos([titulos, fila1, fila2].map((f) => f.join('\t')).join('\n'));
    assert.deepEqual(r.columnasFaltantes, []);
    const [a, b] = r.filas;
    assert.equal(a.pagado, true);
    assert.equal(a.enviadoAt, '2025-05-23 15:55:07');
    assert.equal(a.datos.afp, 'Modelo', 'la celda con salto de línea entre comillas');
    assert.equal(a.datos.horasSemanales, 42.5);
    assert.equal(a.datos.nombres, 'David Eduardo');
    assert.equal(a.datos.apellidoPaterno, 'Navarro');
    assert.equal(a.claveUnica, 'SECRETA-1');
    assert.ok(!JSON.stringify(a.original).includes('SECRETA-1'), 'la clave nunca queda en «original»');
    assert.ok(a.avisos.some((x) => /miles/.test(x)), '848.25 era en miles');
    assert.equal(b.empresa.rut, '78221287-7');
    assert.equal(b.empresa.razonSocial, 'FAY SPA');
    assert.equal(b.enviadoAt, null);
    assert.match(b.datos.funciones, /nutricionales/, 'la marca temporal traía las funciones');
    assert.equal(b.datos.tipoContrato, 'honorarios');
    assert.equal(b.pagado, null);
  });
});

// ---------------------------------------------------------------------------
describe('Solicitudes contra la base', () => {
  let pg; let S; let crypto; let C;
  const ids = {};
  const usuario = { usuarioId: '33333333-3333-4333-8333-333333333333', nombre: 'QA RRHH', rol: 'Administrador', organizacionId: ORG };
  const crearEmpresa = async (nombre, rut) => (await pg.sql(
    `INSERT INTO empresa (razon_social, rut_encrypted, rut_hash, email_corporativo, organizacion_id, activo, en_cartera)
     VALUES ($1, $2, $3, 'e@qa.cl', $4, true, true) RETURNING id`, [nombre, crypto.encrypt(rut), crypto.generateHash(rut), ORG]))[0].id;
  const empresaPedido = (rut, x = {}) => ({ rut, correo: 'rrhh@qa.cl', contacto: 'Juana Jefa', rutRepresentante: '11111111-1', ...x });
  const abono = async (glosa, monto, fecha = HOY_REAL) => (await pg.sql(
    `INSERT INTO movimientos_bancarios (id, empresa_id, banco, fecha, descripcion, documento, abono, estado)
     VALUES (gen_random_uuid(), $1, 'BCI', $2::date, $3, '1', $4, 'PENDIENTE') RETURNING id`, [ids.propia, fecha, glosa, monto]))[0].id;
  const deps = () => ({
    empresaPropia: async () => ({ id: ids.propia }),
    datosDePagadores: async () => ({ ruts: new Map(), nombres: [], aprendidos: new Map(), hashRut: (r) => r }),
    cobrosPendientes: async () => ids.deudas || [],
  });

  before(async () => {
    pg = await abrirPostgres({
      migraciones: [
        '../src/DatabaseThings/migrations/2026-12-04_renta_servicio.sql', './fixtures/renta-cartola.sql',
        './fixtures/contratos-extra.sql', '../src/DatabaseThings/migrations/2026-12-16_solicitud_contrato.sql',
      ],
    });
    S = await import('../../src/services/rrhh/solicitudesContrato.js');
    C = await import('../../src/controllers/contratosTrabajo.controllers.js');
    crypto = await import('../../src/utils/crypto.js');
    ids.propia = await crearEmpresa('FIRMA QA', '78555555-4');
    ids.cliente = await crearEmpresa('CONSTRUCTORA ROBLE SPA', '76111111-6');
  });
  after(async () => { await pg?.cerrar(); });

  test('el formulario público solo dice si la conoce y si falta la clave', async () => {
    const r = await S.empresaParaFormulario({ organizacionId: ORG, rut: '76.111.111-6' });
    assert.deepEqual(r, { conocida: true, razonSocial: 'CONSTRUCTORA ROBLE SPA', claveUnica: 'falta' });
    assert.deepEqual(await S.empresaParaFormulario({ organizacionId: ORG, rut: '76999999-K' }), { conocida: false, razonSocial: null, claveUnica: 'falta' });
    await assert.rejects(S.empresaParaFormulario({ organizacionId: ORG, rut: '76111111-0' }), /no es válido/);
  });

  test('sin la Clave Única (y sin tenerla) no se envía', async () => {
    await assert.rejects(
      S.crearSolicitudes({ organizacionId: ORG, empresa: empresaPedido('76111111-6'), trabajadores: [trabajador()], hoy: HOY }),
      (e) => e.status === 400 && /Clave Única/.test(e.errores.empresa.claveUnica));
  });

  test('dos trabajadores: dos solicitudes, $23.800; la clave queda CIFRADA en la ficha', async () => {
    const r = await S.crearSolicitudes({
      organizacionId: ORG, empresa: empresaPedido('76111111-6', { claveUnica: 'MiClave.2026' }), hoy: HOY,
      trabajadores: [trabajador(), trabajador({ nombres: 'Pedro', rut: '11111111-1', correo: 'p@qa.cl' })],
    });
    assert.equal(r.cantidad, 2);
    assert.equal(r.total, 23800);
    assert.equal(r.claveUnica, 'guardada');
    const [ec] = await pg.sql(`SELECT clave_unica_password_encrypted AS c, clave_unica_rut_encrypted AS r FROM empresa_credenciales WHERE empresa_id = $1`, [ids.cliente]);
    assert.notEqual(ec.c, 'MiClave.2026');
    assert.equal(crypto.decrypt(ec.c), 'MiClave.2026');
    assert.equal(crypto.decrypt(ec.r), '11111111-1');
    const filas = await pg.sql(`SELECT * FROM rrhh_solicitud_contrato WHERE empresa_id = $1`, [ids.cliente]);
    assert.equal(filas.length, 2);
    assert.ok(filas.every((f) => !f.clave_unica_encrypted), 'si pasó a la ficha, no queda copia en la solicitud');
    assert.ok(!JSON.stringify(filas.map((f) => f.datos)).includes('12345678'), 'el RUT del trabajador va cifrado, no en «datos»');
    assert.equal((await S.empresaParaFormulario({ organizacionId: ORG, rut: '76111111-6' })).claveUnica, 'tenemos');
  });

  test('el mismo RUT dos veces en un envío no pasa', async () => {
    await assert.rejects(
      S.crearSolicitudes({ organizacionId: ORG, empresa: empresaPedido('76111111-6'), trabajadores: [trabajador(), trabajador()], hoy: HOY }),
      (e) => /ya está en el trabajador 1/.test(e.errores.trabajadores[1].rut));
  });

  test('si dice que la clave cambió, NO pisa la de la ficha: queda por confirmar', async () => {
    const r = await S.crearSolicitudes({
      organizacionId: ORG, empresa: empresaPedido('76111111-6', { claveUnicaCambio: true, claveUnica: 'Nueva.2027' }), hoy: HOY,
      trabajadores: [trabajador({ rut: '22222222-2', correo: 'x@qa.cl' })],
    });
    assert.equal(r.claveUnica, 'por_confirmar');
    ids.cambio = r.ids[0];
    const [ec] = await pg.sql(`SELECT clave_unica_password_encrypted AS c FROM empresa_credenciales WHERE empresa_id = $1`, [ids.cliente]);
    assert.equal(crypto.decrypt(ec.c), 'MiClave.2026');
    const v = await S.verClaveUnica({ organizacionId: ORG, id: ids.cambio });
    assert.equal(v.ficha.clave, 'MiClave.2026');
    assert.equal(v.propuesta.clave, 'Nueva.2027');
    // La misma clave que ya teníamos: «igual», nada que confirmar.
    const igual = await S.crearSolicitudes({
      organizacionId: ORG, empresa: empresaPedido('76111111-6', { claveUnicaCambio: true, claveUnica: 'MiClave.2026' }), hoy: HOY,
      trabajadores: [trabajador({ rut: '33333333-3', correo: 'y@qa.cl' })],
    });
    assert.equal(igual.claveUnica, 'igual');
  });

  test('el equipo decide: usar la nueva la pone en la ficha', async () => {
    assert.equal((await S.resolverClaveUnica({ organizacionId: ORG, id: ids.cambio, accion: 'usar' })).estado, 'reemplazada');
    const [ec] = await pg.sql(`SELECT clave_unica_password_encrypted AS c FROM empresa_credenciales WHERE empresa_id = $1`, [ids.cliente]);
    assert.equal(crypto.decrypt(ec.c), 'Nueva.2027');
    await assert.rejects(S.resolverClaveUnica({ organizacionId: ORG, id: ids.cambio, accion: 'usar' }), /no tiene una Clave Única por confirmar/);
  });

  test('una empresa que no está en el CRM: queda esperando el alta, y el alta la crea con su clave', async () => {
    const r = await S.crearSolicitudes({
      organizacionId: ORG, hoy: HOY,
      empresa: empresaPedido('76222222-1', { razonSocial: 'PANADERIA NUEVA SPA', claveUnica: 'Pan.123', telefono: '+56922222222' }),
      trabajadores: [trabajador({ rut: '44444444-4', correo: 'z@qa.cl' })],
    });
    assert.equal(r.empresaConocida, false);
    const l = await S.listarSolicitudes({ organizacionId: ORG, filtro: 'nuevas' });
    assert.equal(l.solicitudes.length, 1);
    assert.equal(l.solicitudes[0].empresaNueva, true);
    assert.equal(l.resumen.nuevas, 1);
    const a = await S.darDeAltaEmpresa({ organizacionId: ORG, id: r.ids[0] });
    assert.equal(a.yaExistia, false);
    assert.equal(a.clave, 'guardada');
    const [e] = await pg.sql(`SELECT razon_social, telefono_corporativo FROM empresa WHERE id = $1`, [a.empresaId]);
    assert.deepEqual(e, { razon_social: 'PANADERIA NUEVA SPA', telefono_corporativo: '+56922222222' });
    const [ec] = await pg.sql(`SELECT clave_unica_password_encrypted AS c FROM empresa_credenciales WHERE empresa_id = $1`, [a.empresaId]);
    assert.equal(crypto.decrypt(ec.c), 'Pan.123');
    await assert.rejects(S.darDeAltaEmpresa({ organizacionId: ORG, id: r.ids[0] }), /ya está en el CRM/);
    ids.panaderia = a.empresaId;
  });

  test('el detalle trae los datos y el RUT, pero nunca la clave', async () => {
    const d = await S.detalleSolicitud({ organizacionId: ORG, id: ids.cambio });
    assert.equal(d.trabajadorRut, '22.222.222-2');
    assert.equal(d.datos.cargo, 'Vendedora');
    assert.equal(d.claveFicha.tiene, true);
    assert.ok(!JSON.stringify(d).includes('Nueva.2027') && !JSON.stringify(d).includes('MiClave'));
  });

  test('realizada y anulada (con motivo); una pagada no se anula', async () => {
    await assert.rejects(S.cambiarEstado({ organizacionId: ORG, id: ids.cambio, estado: 'anulada', motivo: '' }), /por qué/);
    assert.equal((await S.cambiarEstado({ organizacionId: ORG, id: ids.cambio, estado: 'realizada', usuario })).estado, 'realizada');
    const [s] = await pg.sql(`SELECT realizada_por, realizada_at FROM rrhh_solicitud_contrato WHERE id = $1`, [ids.cambio]);
    assert.equal(s.realizada_por, 'QA RRHH');
    assert.ok(s.realizada_at);
  });

  // Los abonos pendientes como los ve «Pagos por aprobar» de Bancos.
  const pendientesDeBancos = () => pg.sql(`SELECT id, to_char(fecha, 'YYYY-MM-DD') AS fecha, descripcion, abono::float8 AS abono
      FROM movimientos_bancarios WHERE estado = 'PENDIENTE' AND abono > 0`);

  test('BANCOS PROPONE, NADA SE PAGA SOLO: el abono de ESA empresa que calza sale propuesto; se aprueba y queda conciliado', async () => {
    // El cliente debe 4 contratos (4 × 11.900 = 47.600). Transfiere 2: paga los 2 más antiguos.
    const mov = await abono('TRANSFER DE CONSTRUCTORA ROBLE', 23800);
    const sinNombre = await abono('ABONO TRF DESDE OTRO BANCO', 11900);
    const props = await S.propuestasDeContratos({ organizacionId: ORG, abonos: await pendientesDeBancos() }, deps());
    const pr = props.get(mov);
    assert.ok(pr, 'el abono con el nombre de la empresa sale propuesto');
    assert.equal(pr.ids.length, 2);
    assert.equal(pr.total, 23800);
    assert.equal(pr.dudosa, false);
    assert.equal(props.has(sinNombre), false, 'un abono que solo calza en el monto NO se propone');
    // Proponer no paga nada.
    assert.equal((await pg.sql(`SELECT estado FROM movimientos_bancarios WHERE id = $1`, [mov]))[0].estado, 'PENDIENTE');
    assert.equal((await pg.sql(`SELECT count(*)::int n FROM rrhh_solicitud_contrato WHERE pagado_at IS NOT NULL`))[0].n, 0);
    // El visto bueno en Bancos.
    const r = await S.registrarPago({ organizacionId: ORG, ids: pr.ids, movimientoId: mov, medio: 'transferencia', via: 'manual', usuario }, deps());
    assert.equal(r.pagadas, 2);
    const [m] = await pg.sql(`SELECT estado, nota_conciliacion FROM movimientos_bancarios WHERE id = $1`, [mov]);
    assert.equal(m.estado, 'CONCILIADO');
    assert.match(m.nota_conciliacion, /^Contratos de trabajo de CONSTRUCTORA ROBLE SPA/);
    const pagadas = await pg.sql(`SELECT pago_via, medio_pago, pagado_at::text FROM rrhh_solicitud_contrato WHERE movimiento_id = $1`, [mov]);
    assert.equal(pagadas.length, 2);
    assert.ok(pagadas.every((x) => x.pago_via === 'manual' && x.medio_pago === 'transferencia' && x.pagado_at === HOY_REAL));
    ids.mov = mov; ids.sinNombre = sinNombre;
  });

  test('si el abono es justo lo que debe de su factura mensual, no se propone para contratos', async () => {
    ids.deudas = [{ empresaId: ids.cliente, saldo: 11900 }];
    const mov = await abono('TRANSFER DE CONSTRUCTORA ROBLE', 11900);
    const props = await S.propuestasDeContratos({ organizacionId: ORG, abonos: await pendientesDeBancos() }, deps());
    assert.equal(props.has(mov), false);
    ids.deudas = [];
    await pg.sql(`UPDATE movimientos_bancarios SET estado = 'IGNORADO' WHERE id = $1`, [mov]);
  });

  test('a mano: el abono tiene que calzar peso a peso; deshacer lo devuelve a Bancos', async () => {
    const deLaEmpresa = await S.listarSolicitudes({ organizacionId: ORG, filtro: 'por_pagar', empresaId: ids.cliente });
    const pendientes = deLaEmpresa.solicitudes;
    assert.equal(pendientes.length, 2);
    // Los contadores también son de la empresa elegida arriba, no de toda la oficina.
    assert.equal(deLaEmpresa.resumen.porPagar, 2);
    assert.ok((await S.listarSolicitudes({ organizacionId: ORG, filtro: 'por_pagar' })).resumen.porPagar > 2);
    await assert.rejects(
      S.registrarPago({ organizacionId: ORG, ids: pendientes.map((p) => p.id), movimientoId: ids.sinNombre, usuario }, deps()),
      /no calzan/);
    const r = await S.registrarPago({ organizacionId: ORG, ids: [pendientes[0].id], movimientoId: ids.sinNombre, usuario }, deps());
    assert.equal(r.total, 11900);
    await assert.rejects(S.cambiarEstado({ organizacionId: ORG, id: pendientes[0].id, estado: 'anulada', motivo: 'Prueba' }), /deshaz el pago/);
    // Deshacer el pago automático de dos: las dos vuelven y el abono queda PENDIENTE.
    const [unaDelAbono] = await pg.sql(`SELECT id FROM rrhh_solicitud_contrato WHERE movimiento_id = $1 LIMIT 1`, [ids.mov]);
    assert.equal((await S.deshacerPago({ organizacionId: ORG, id: unaDelAbono.id })).deshechas, 2);
    assert.equal((await pg.sql(`SELECT estado FROM movimientos_bancarios WHERE id = $1`, [ids.mov]))[0].estado, 'PENDIENTE');
    // Otro medio: pide nota.
    await assert.rejects(S.registrarPago({ organizacionId: ORG, ids: [pendientes[1].id], medio: 'otro', usuario }), /nota/);
    assert.equal((await S.registrarPago({ organizacionId: ORG, ids: [pendientes[1].id], medio: 'otro', nota: 'Efectivo en la oficina', usuario })).pagadas, 1);
  });

  test('una empresa sin dar de alta no se puede pagar', async () => {
    const r = await S.crearSolicitudes({
      organizacionId: ORG, hoy: HOY, empresa: empresaPedido('76333333-7', { razonSocial: 'SIN ALTA SPA', claveUnica: 'x.1234' }),
      trabajadores: [trabajador({ rut: '55555555-5', correo: 'w@qa.cl' })],
    });
    await assert.rejects(S.registrarPago({ organizacionId: ORG, ids: r.ids, medio: 'otro', nota: 'efectivo', usuario }), /da de alta/);
  });

  test('LA PLANILLA: la vista previa no muestra claves; importar dos veces no duplica', async () => {
    const titulos = 'PAGADO\tRealizado\tMarca temporal\tRazon social de la empresa\tRUT De la empresa\tNombre del trabajador\tRut del trabajador\tSueldo bruto del Trabajador\tRUT del representante legal de la empresa\tClave unica representante legal';
    const filas = [
      'SI\tSI\t2/7/2024 18:50:03\tConstructora Roble spa\t761111116\tAmalia Rubio Saldaña\t14319936-3\t500\t11111111-1\tClaveVieja.1',
      'SI\tNO\t3/7/2024 16:01:27\tLos Compipas Spa\t779645576\tManuel Andres Soto Prado\t16043718-9\t500000\t\t',
      '\t\t15/12/2026 19:04:29\tPANADERIA NUEVA SPA\t76.222.222-1\tHernan Chavez Valencia\t10450275K\t800000\t11111111-1\tPan.123',
    ];
    const texto = [titulos, ...filas].join('\n');
    const p = await S.previsualizarPlanilla({ organizacionId: ORG, texto });
    assert.ok(!JSON.stringify(p).includes('ClaveVieja') && !JSON.stringify(p).includes('Pan.123'));
    assert.equal(p.resumen.filas, 3);
    assert.equal(p.resumen.enCrm, 2);
    assert.equal(p.resumen.sinCrm, 1);
    assert.equal(p.filas[0].claveUnica, 'por_confirmar', 'Roble ya tiene otra clave: no se pisa');
    assert.equal(p.filas[2].claveUnica, 'igual');
    const r = await S.importarPlanilla({ organizacionId: ORG, texto, usuario });
    assert.equal(r.importadas, 3);
    assert.equal((await S.importarPlanilla({ organizacionId: ORG, texto, usuario })).importadas, 0);
    assert.equal((await S.previsualizarPlanilla({ organizacionId: ORG, texto })).resumen.yaImportadas, 3);
    const [roble] = await pg.sql(`SELECT * FROM rrhh_solicitud_contrato WHERE origen = 'planilla' AND empresa_id = $1`, [ids.cliente]);
    assert.equal(roble.estado, 'realizada');
    assert.equal(roble.medio_pago, 'planilla');
    assert.equal(String(roble.pagado_at instanceof Date ? roble.pagado_at.toISOString() : roble.pagado_at).slice(0, 10), '2024-07-02');
    assert.equal(crypto.decrypt(roble.clave_unica_encrypted), 'ClaveVieja.1');
    assert.ok(!JSON.stringify(roble.original).includes('ClaveVieja'));
    const [compipas] = await pg.sql(`SELECT empresa_id, estado, pagado_at FROM rrhh_solicitud_contrato WHERE trabajador_nombre = 'Manuel Andres Soto Prado'`);
    assert.equal(compipas.empresa_id, null);
    assert.equal(compipas.estado, 'recibida');
    assert.ok(compipas.pagado_at);
  });

  test('el controlador público: la trampa para robots y los errores por campo', async () => {
    const res = () => ({ statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } });
    const r1 = res();
    await C.enviarPublico({ body: { sitio: 'http://spam', empresa: {}, trabajadores: [] }, ip: '1.1.1.1' }, r1);
    assert.equal(r1.statusCode, 201);
    assert.equal(r1.body.cantidad, 0);
    const r2 = res();
    await C.enviarPublico({ body: { empresa: empresaPedido('76111111-6'), trabajadores: [trabajador({ sueldo: '500' })] }, ip: '1.1.1.1' }, r2);
    assert.equal(r2.statusCode, 400);
    assert.match(r2.body.errores.trabajadores[0].sueldo, /monto completo/);
    const r3 = res();
    await C.empresaPublica({ body: { rut: '76111111-6' } }, r3);
    assert.deepEqual(Object.keys(r3.body).sort(), ['claveUnica', 'conocida', 'razonSocial', 'success']);
  });
});
