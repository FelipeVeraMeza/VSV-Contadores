// ============================================================================
// OPERACIÓN RENTA COMO SERVICIO · las reglas puras · 04-12-2026
// node --test qa/casos/renta-servicio.test.mjs
// Lo que toca la base está en renta-servicio-api.test.mjs (Postgres desechable).
// ============================================================================
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  correoBienvenida, correoInsistencia, correoLinkPago, motivoSinInsistir, INSISTENCIA,
  correoRecordatorio, datosFacturaRenta, estadoServicio, filaExcelExterna, glosaRenta, grupoServicio, leerPrecioNeto,
  mensajeLinkPago, motivoSinRecordatorio, precioSugerido, regimenParaFicha, totalConIva, validarExterna, REGIMENES, TIPOS_CONTABILIDAD,
} from '../../src/lib/rentaServicio.js';
import * as cc from '../../src/services/renta/codigoCorreccion.js';

describe('Precio: neto + IVA, igual que la factura', () => {
  test('el total es el mismo que calcula el robot (neto + round(neto × 0,19))', () => {
    assert.equal(totalConIva(80000), 95200);
    // 33.333 × 0,19 = 6.333,27 → 6.333: si se redondeara el total completo daría otro peso.
    assert.equal(totalConIva(33333), 33333 + 6333);
  });
  test('el precio se lee como lo escribe el equipo', () => {
    assert.equal(leerPrecioNeto('$80.000'), 80000);
    assert.equal(leerPrecioNeto('80000'), 80000);
    assert.equal(leerPrecioNeto(120000), 120000);
  });
  test('lo que no es un precio no pasa', () => {
    for (const v of ['', null, 'abc', '999', 0, -5, 80000.5, '80.000,50', 1e9]) assert.equal(leerPrecioNeto(v), null, String(v));
  });
  test('sugerido: el del año anterior; sin historia, vacío', () => {
    assert.equal(precioSugerido({ precioNeto: '90000' }), 90000);
    assert.equal(precioSugerido({ precio_neto: 70000 }), 70000);
    assert.equal(precioSugerido(null), null);
    assert.equal(precioSugerido({}), null);
  });
});

describe('Estado y grupo', () => {
  test('el contrato del año manda; si no hay, el «Contrato renta» del CRM cuenta como contratada', () => {
    assert.equal(estadoServicio({ estado: 'link_enviado', contratoRentaFicha: true }), 'link_enviado');
    assert.equal(estadoServicio({ estado: null, contratoRentaFicha: true }), 'contratada');
    assert.equal(estadoServicio({ estado: null, contratoRentaFicha: false }), null);
  });
  test('interna = contratada y cliente MENSUAL; externa = contratada sin plan mensual', () => {
    assert.equal(grupoServicio({ estado: 'pagada', clienteMensual: true }), 'interna');
    assert.equal(grupoServicio({ estado: 'contratada', clienteMensual: false }), 'externa');
  });
  test('una externa dada de alta (activa, sin plan mensual) sigue siendo externa', () => {
    // Con la regla vieja (en cartera y activa) esta empresa pasaba a «interna».
    assert.equal(grupoServicio({ estado: 'pagada', clienteMensual: false }), 'externa');
  });
  test('mientras no paga ni se marca, no está contratada', () => {
    for (const e of ['por_contratar', 'link_enviado', 'cancelada', null]) assert.equal(grupoServicio({ estado: e, clienteMensual: true }), 'sin_contrato');
  });
});

describe('La factura', () => {
  const d = datosFacturaRenta({
    empresaId: 'e1', organizacionId: 'o1', rut: '76.123.456-K', razonSocial: 'ALFA SPA', correo: 'a@alfa.cl', anioTributario: 2027, neto: 80000,
  });
  test('NO lleva el mes del servicio: nunca salda la mensualidad del cliente', () => {
    assert.equal(d.periodoServicio, null);
    assert.equal(d.mesPago, null);
  });
  test('factura afecta por el neto, ya pagada, a la empresa del CRM', () => {
    assert.equal(d.tipo_documento, '33');
    assert.equal(d.producto.precio, '80000');
    assert.equal(d.pagada, true);
    assert.equal(d.empresa_id, 'e1');
    assert.deepEqual([d.rutReceptor, d.dvReceptor], ['76123456', 'K']);
  });
  test('la glosa dice el año tributario y el comercial, sin tildes ni eñes', () => {
    assert.equal(glosaRenta(2027), 'OPERACION RENTA AT 2027 - EJERCICIO COMERCIAL 2026');
    assert.match(d.producto.descripcion, /^[\x20-\x7E]+$/);
  });
});

describe('Lo que recibe el cliente', () => {
  test('el mensaje del link dice el total con IVA y el neto', () => {
    const m = mensajeLinkPago({ anio: 2027, enlace: 'https://flow/x', razonSocial: 'ALFA SPA', neto: 80000 });
    assert.ok(m.includes('$95.200') && m.includes('$80.000 + IVA') && m.includes('Operación Renta 2026') && m.includes('https://flow/x'));
  });
  test('el correo escapa lo que viene de la ficha', () => {
    const { asunto, cuerpo } = correoRecordatorio({ tipo: 'formulario', anio: 2027, razonSocial: '<b>X</b> & "Y"', enlace: 'https://x/?a=1&b=2' });
    assert.ok(!cuerpo.includes('<b>X</b>') && cuerpo.includes('&lt;b&gt;X&lt;/b&gt; &amp;'));
    assert.ok(cuerpo.includes('https://x/?a=1&amp;b=2'));
    assert.ok(asunto.includes('Operación Renta 2026'));
  });
});

describe('Recordatorios: quien cumplió sale solo', () => {
  const base = { correo: 'a@x.cl', servicio: 'contratada', version: null, linkVigente: false };
  test('formulario: contratada y sin enviar → sí', () => assert.equal(motivoSinRecordatorio(base, 'formulario'), null));
  test('formulario: ya lo envió → no', () => assert.match(motivoSinRecordatorio({ ...base, version: 1 }, 'formulario'), /Ya envió/));
  test('formulario: sin la renta contratada → no', () => assert.match(motivoSinRecordatorio({ ...base, servicio: 'link_enviado' }, 'formulario'), /No tiene la renta/));
  test('sin correo en la ficha → no', () => assert.match(motivoSinRecordatorio({ ...base, correo: 'sin correo' }, 'formulario'), /correo/));
  test('pago: link vigente sin pagar → sí', () => assert.equal(motivoSinRecordatorio({ ...base, servicio: 'link_enviado', linkVigente: true }, 'pago'), null));
  test('pago: ya pagó → no', () => assert.match(motivoSinRecordatorio({ ...base, servicio: 'pagada', linkVigente: true }, 'pago'), /Ya pagó/));
  test('pago: el link venció → no (hay que generar otro)', () => assert.match(motivoSinRecordatorio({ ...base, servicio: 'link_enviado', linkVigente: false }, 'pago'), /venció/));
});

describe('Externas: el formulario largo', () => {
  const ok = {
    razonSocial: 'NUEVA SPA', correo: 'n@nueva.cl', rutRepresentante: '12345678-5', claveEmpresa: 'secreta', cantidadSocios: 1,
    socios: [{ retiros: '0' }], participaOtras: false, otrosIngresos: false, trabajadores: '0', pagaArriendo: false,
    gastosNoFacturados: '0', contabilidadSimplePyme: false, fechaInicioActividades: '2020-03-01',
    tipoContabilidad: TIPOS_CONTABILIDAD[0], tieneBalance: true, regimenTributario: REGIMENES[0], detallePendientes: 'Convenio de pago 2024',
  };
  const errores = (cambios) => Object.keys(validarExterna({ ...ok, ...cambios }, '2026-12-04').errores);
  test('completo pasa, y las claves no quedan en los datos', () => {
    const r = validarExterna(ok, '2026-12-04');
    assert.deepEqual(r.errores, {});
    assert.equal(r.claves.empresa, 'secreta');
    assert.ok(!JSON.stringify(r.datos).includes('secreta'));
    assert.deepEqual(r.datos.clavesEnviadas, ['empresa']);
  });
  test('sin ficha, el correo y el RUT del representante son obligatorios', () => {
    assert.deepEqual(errores({ correo: '', rutRepresentante: '' }).sort(), ['correo', 'rutRepresentante']);
  });
  test('lo propio de la externa se valida', () => {
    assert.deepEqual(errores({ razonSocial: '', fechaInicioActividades: '2027-01-01', tipoContabilidad: 'Otra', regimenTributario: 'x', tieneBalance: null }).sort(),
      ['fechaInicioActividades', 'razonSocial', 'regimenTributario', 'tieneBalance', 'tipoContabilidad']);
    assert.deepEqual(errores({ fechaInicioActividades: '2021-02-30' }), ['fechaInicioActividades']);
  });
  test('el Excel trae las columnas de la planilla de externas, sin el valor de las claves', () => {
    const r = validarExterna(ok, '2026-12-04');
    const f = filaExcelExterna({ anio: 2027, rut: '76.123.456-0', razonSocial: 'NUEVA SPA', version: 1, datos: r.datos, altaEstado: 'por_dar_de_alta', createdAt: '2026-12-04T15:00:00Z' });
    for (const col of ['¿Contabilidad con Simple Pyme?', 'Fecha Inicio Actividades', 'Tipo de Contabilidad', '¿Tiene Balance?', 'Régimen Tributario',
      'Detalle Pendientes, Convenios o Multas SII', 'RUT y Clave SII Socio 2', 'Total Retiros Socio 4 ($)']) assert.ok(col in f, col);
    assert.equal(f['Clave SII Empresa'], 'La envió');
    assert.equal(f['Clave SII Representante Legal'], 'Falta');
    assert.equal(f['Período / Año Tributario'], '2026 (AT 2027)');
    assert.ok(!JSON.stringify(f).includes('secreta'));
    assert.equal(f['RUT y Clave SII Socio 1'], '12345678-5 · la del representante');
  });
  test('el Excel con un socio 1 que no es el representante', () => {
    const r = validarExterna({ ...ok, repEsSocio: false, socios: [{ retiros: '0', rut: '11111111-1', clave: 'cs' }] }, '2026-12-04');
    const f = filaExcelExterna({ anio: 2027, rut: '76.123.456-0', razonSocial: 'NUEVA SPA', version: 1, datos: r.datos, altaEstado: 'por_dar_de_alta' });
    assert.equal(f['¿Rep. Legal es Socio?'], 'No');
    assert.equal(f['RUT y Clave SII Socio 1'], '11111111-1 · clave: La envió');
  });
  test('el régimen que contestó pasa a la ficha; «No sé» o basura → «Por definir»', () => {
    assert.equal(regimenParaFicha('Pro Pyme Transparente (14 D N°8)'), 'Pro Pyme Transparente (14 D N°8)');
    for (const v of ['No sé', '', null, 'inventado']) assert.equal(regimenParaFicha(v), 'Por definir', String(v));
  });
});

// 09-12-2026: corregir un envío pide un código al correo de la ficha.
describe('Código para corregir', () => {
  test('un código correcto sirve UNA vez', () => {
    cc._reiniciar();
    const { codigo } = cc.generar('k1', 0);
    assert.match(codigo, /^\d{6}$/);
    assert.equal(cc.revisar('k1', codigo, { ahora: 1 }), 'ok');                     // verificar no lo gasta
    assert.equal(cc.revisar('k1', codigo, { consumir: true, ahora: 2 }), 'ok');     // el envío sí
    assert.equal(cc.revisar('k1', codigo, { ahora: 3 }), 'vencido');
  });
  test('vence a los 30 minutos', () => {
    cc._reiniciar();
    const { codigo } = cc.generar('k2', 0);
    assert.equal(cc.revisar('k2', codigo, { ahora: cc.VIGENCIA_MS + 1 }), 'vencido');
  });
  test('cinco intentos malos lo bloquean, aunque después acierte', () => {
    cc._reiniciar();
    const { codigo } = cc.generar('k3', 0);
    const malo = codigo === '000000' ? '111111' : '000000';
    for (let i = 0; i < cc.MAX_INTENTOS - 1; i++) assert.equal(cc.revisar('k3', malo, { ahora: 1 }), 'incorrecto');
    assert.equal(cc.revisar('k3', malo, { ahora: 1 }), 'bloqueado');
    assert.equal(cc.revisar('k3', codigo, { ahora: 1 }), 'bloqueado');
  });
  test('otro código recién al minuto, y máximo cinco por hora', () => {
    cc._reiniciar();
    cc.generar('k4', 0);
    assert.ok(cc.generar('k4', 30_000).espera > 0);
    for (let i = 1; i < cc.MAX_CODIGOS_HORA; i++) assert.ok(cc.generar('k4', i * 61_000).codigo);
    assert.equal(cc.generar('k4', cc.MAX_CODIGOS_HORA * 61_000).bloqueado, true);
    assert.ok(cc.generar('k4', 3600_000 + cc.MAX_CODIGOS_HORA * 61_000).codigo, 'pasada la hora se puede de nuevo');
  });
  test('el código de una empresa no sirve para otra', () => {
    cc._reiniciar();
    const { codigo } = cc.generar(cc.claveEmpresa('A', 2027), 0);
    assert.equal(cc.revisar(cc.claveEmpresa('B', 2027), codigo, { ahora: 1 }), 'vencido');
  });
  test('el correo lleva el código en el cuerpo, NO en el asunto', () => {
    const m = cc.correoCodigo({ codigo: '482913', razonSocial: 'ALFA <SPA>', anio: 2027 });
    assert.ok(m.html.includes('482913'));
    assert.ok(!m.subject.includes('482913'));
    assert.ok(m.subject.includes('2026'));
    assert.ok(m.html.includes('ALFA &lt;SPA&gt;'));
  });
});

describe('El flujo por correo (10-12-2026)', () => {
  const DIA = 24 * 3600_000;
  const ahora = new Date('2026-12-20T12:00:00Z');
  const base = { servicio: 'pagada', version: null, correo: 'a@b.cl', bienvenidaAt: new Date(ahora - 8 * DIA), insistencias: 0 };
  test('link de pago: total con IVA, el link y el aviso de que viene el formulario', () => {
    const m = correoLinkPago({ anio: 2027, razonSocial: 'ALFA <SPA>', enlace: 'https://flow.cl/x', neto: 50000 });
    assert.match(m.asunto, /Operación Renta 2026 · link de pago/);
    assert.ok(m.cuerpo.includes('$59.500') && m.cuerpo.includes('https://flow.cl/x') && m.cuerpo.includes('ALFA &lt;SPA&gt;'));
  });
  test('bienvenida: con link de reunión, dos botones; sin él, se le avisa que lo contactamos', () => {
    const con = correoBienvenida({ anio: 2027, razonSocial: 'ALFA', enlaceFormulario: 'https://x/formulario-renta?rut=1-9', enlaceReunion: 'https://agenda/x' });
    assert.ok(con.cuerpo.includes('https://x/formulario-renta?rut=1-9') && con.cuerpo.includes('https://agenda/x'));
    assert.match(con.cuerpo, /factura te llega en un correo aparte/);
    const sin = correoBienvenida({ anio: 2027, razonSocial: 'ALFA', enlaceFormulario: 'https://x/f' });
    assert.match(sin.cuerpo, /Te vamos a escribir para coordinar una reunión/);
    assert.ok(!sin.cuerpo.includes('Agendar la reunión'));
  });
  test('insistencia: la segunda dice «de nuevo»', () => {
    assert.ok(!correoInsistencia({ anio: 2027, razonSocial: 'A', enlace: 'https://x', numero: 1 }).cuerpo.includes('de nuevo'));
    assert.ok(correoInsistencia({ anio: 2027, razonSocial: 'A', enlace: 'https://x', numero: 2 }).cuerpo.includes('de nuevo'));
  });
  test('a quién se le insiste', () => {
    assert.equal(motivoSinInsistir(base, ahora), null);
    assert.match(motivoSinInsistir({ ...base, servicio: 'link_enviado' }, ahora), /no tiene la renta contratada/i);
    assert.match(motivoSinInsistir({ ...base, version: 1 }, ahora), /Ya envió/);
    assert.match(motivoSinInsistir({ ...base, bienvenidaAt: null }, ahora), /bienvenida/);
    assert.match(motivoSinInsistir({ ...base, correo: '' }, ahora), /correo/);
    assert.match(motivoSinInsistir({ ...base, insistencias: INSISTENCIA.maximo }, ahora), /3 veces/);
    assert.match(motivoSinInsistir({ ...base, bienvenidaAt: new Date(ahora - 6 * DIA) }, ahora), /menos de una semana/);
    assert.match(motivoSinInsistir({ ...base, ultimoContactoAt: new Date(ahora - 2 * DIA) }, ahora), /menos de una semana/);
    assert.equal(motivoSinInsistir({ ...base, bienvenidaAt: new Date(ahora - 7 * DIA) }, ahora), null);
  });
});
