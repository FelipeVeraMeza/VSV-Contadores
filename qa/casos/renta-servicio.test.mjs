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

// ---------------------------------------------------------------------------
// LA LISTA DE PRECIOS · 10-12-2026: base de diciembre, ×1,5 por mes hasta mayo
// ---------------------------------------------------------------------------
describe('La lista de precios: sube ×1,5 cada mes hasta mayo', async () => {
  const L = await import('../../src/lib/rentaServicio.js');
  // Filas reales de la lista de Felipe (dic, ene, feb, mar, abr, may+).
  const LISTA = {
    50000: [50000, 75000, 112500, 168750, 253125, 379688],
    70000: [70000, 105000, 157500, 236250, 354375, 531563],
    80000: [80000, 120000, 180000, 270000, 405000, 607500],
    100000: [100000, 150000, 225000, 337500, 506250, 759375],
    120000: [120000, 180000, 270000, 405000, 607500, 911250],
    150000: [150000, 225000, 337500, 506250, 759375, 1139063],
  };
  const MESES = ['2026-12-15', '2027-01-15', '2027-02-15', '2027-03-15', '2027-04-15', '2027-05-15'];

  test('da exactamente los valores de la lista, mes por mes', () => {
    for (const [base, fila] of Object.entries(LISTA)) {
      assert.deepEqual(MESES.map((f) => L.precioRentaDelMes(Number(base), f, 2027)), fila, `base ${base}`);
      assert.deepEqual(L.tablaPreciosRenta(Number(base), 2027).map((x) => x.neto), fila);
    }
  });

  test('los bordes de cada mes y antes/después de la temporada', () => {
    assert.equal(L.alzasRenta('2026-03-01', 2027), 0); // meses antes: precio base
    assert.equal(L.alzasRenta('2026-12-31', 2027), 0);
    assert.equal(L.alzasRenta('2027-01-01', 2027), 1);
    assert.equal(L.alzasRenta('2027-04-30', 2027), 4);
    assert.equal(L.alzasRenta('2027-05-01', 2027), 5);
    assert.equal(L.alzasRenta('2027-11-20', 2027), 5); // mayo en adelante no sube más
    assert.equal(L.alzasRenta('2028-02-01', 2027), 5);
    // Una fecha-hora se lee en hora de Chile: 1 de enero 01:00 en Chile (04:00 UTC) ya es enero.
    assert.equal(L.alzasRenta(new Date('2027-01-01T04:00:00Z'), 2027), 1);
    assert.equal(L.alzasRenta(new Date('2027-01-01T02:00:00Z'), 2027), 0); // 31-12 23:00 en Chile
  });

  test('sin base o con una base inválida, no inventa precio', () => {
    assert.equal(L.precioRentaDelMes(null, '2026-12-10', 2027), null);
    assert.equal(L.precioRentaDelMes(0, '2026-12-10', 2027), null);
    assert.equal(L.precioRentaDelMes('abc', '2026-12-10', 2027), null);
    assert.deepEqual(L.tablaPreciosRenta(null, 2027), []);
    assert.equal(L.proximaAlzaRenta(null, '2026-12-10', 2027), null);
    assert.equal(L.segundosLinkRenta(null, '2026-12-10', 2027), null);
  });

  test('hasta cuándo vale y cuánto sube después', () => {
    assert.deepEqual(L.proximaAlzaRenta(50000, '2026-12-10', 2027),
      { hasta: '2026-12-31', hastaTexto: '31 de diciembre', desdeTexto: '1 de enero', siguiente: 75000 });
    assert.deepEqual(L.proximaAlzaRenta(50000, '2027-02-03', 2027),
      { hasta: '2027-02-28', hastaTexto: '28 de febrero', desdeTexto: '1 de marzo', siguiente: 168750 });
    assert.equal(L.proximaAlzaRenta(50000, '2026-10-01', 2027).hasta, '2026-12-31'); // antes de diciembre
    assert.equal(L.proximaAlzaRenta(50000, '2027-05-02', 2027), null); // ya no sube
  });

  test('el link vive hasta el fin del mes, mínimo un día', () => {
    const s = L.segundosLinkRenta(50000, new Date('2026-12-10T15:00:00Z'), 2027);
    assert.ok(s > 21 * 86400 && s < 22 * 86400, String(s));
    assert.equal(L.segundosLinkRenta(50000, new Date('2027-01-01T02:30:00Z'), 2027), 86400); // 31-12 23:30 en Chile
    assert.equal(L.segundosLinkRenta(50000, new Date('2027-06-01T15:00:00Z'), 2027), null); // vigencia normal
  });

  test('el sugerido: la lista manda; sin lista, el pactado o el del año anterior', () => {
    assert.equal(L.precioRentaSugerido({ precioBase: 50000, precioNeto: 99000, fecha: '2027-01-10', anioTributario: 2027 }), 75000);
    assert.equal(L.precioRentaSugerido({ precioNeto: 99000, anterior: 40000, anioTributario: 2027 }), 99000);
    assert.equal(L.precioRentaSugerido({ anterior: 40000, anioTributario: 2027 }), 40000);
    assert.equal(L.precioRentaSugerido({ anioTributario: 2027 }), null);
  });

  test('el correo y el mensaje del link avisan el alza; sin lista, igual que antes', () => {
    const alza = L.proximaAlzaRenta(50000, '2026-12-10', 2027);
    const c = L.correoLinkPago({ anio: 2027, razonSocial: 'ACME SPA', enlace: 'https://flow.qa/x', neto: 50000, alza });
    assert.match(c.cuerpo, /Este valor es hasta el 31 de diciembre; desde el 1 de enero sube a \$89\.250 \(\$75\.000 \+ IVA\)/);
    const m = L.mensajeLinkPago({ anio: 2027, razonSocial: 'ACME SPA', enlace: 'https://flow.qa/x', neto: 50000, alza });
    assert.match(m, /hasta el 31 de diciembre/);
    const sin = L.mensajeLinkPago({ anio: 2027, razonSocial: 'ACME SPA', enlace: 'https://flow.qa/x', neto: 50000 });
    assert.ok(!/hasta el/.test(sin));
    assert.ok(!/null|undefined/.test(sin));
    assert.ok(!/hasta el/.test(L.correoLinkPago({ anio: 2027, razonSocial: 'ACME SPA', enlace: 'https://flow.qa/x', neto: 50000 }).cuerpo));
  });
});

describe('El correo de la campaña (texto aprobado por Felipe, 10-12-2026)', async () => {
  const L = await import('../../src/lib/rentaServicio.js');
  const correo = (base, deLista, ahora, neto = L.precioRentaDelMes(base, ahora, 2027)) =>
    L.correoLinkPago({ anio: 2027, razonSocial: 'ACME SPA', enlace: 'https://flow.qa/x', neto, base, deLista, ahora });

  test('el descuento es frente a los $100.000 del externo; sin lista o desde $100.000, no hay', () => {
    assert.equal(L.descuentoRenta({ precioBase: 50000, deLista: true }), 50);
    assert.equal(L.descuentoRenta({ precioBase: 70000, deLista: true }), 30);
    assert.equal(L.descuentoRenta({ precioBase: 80000, deLista: true }), 20);
    assert.equal(L.descuentoRenta({ precioBase: 100000, deLista: true }), null);
    assert.equal(L.descuentoRenta({ precioBase: 150000, deLista: true }), null);
    assert.equal(L.descuentoRenta({ precioBase: 100000, deLista: false }), null);
  });

  test('diciembre: el texto aprobado, el precio con IVA y la tabla con diciembre marcado', () => {
    const c = correo(50000, true, '2026-12-10');
    assert.equal(c.asunto, 'Contrata ahora tu Operación Renta 2026: enero puede no ser el mejor mes');
    assert.match(c.cuerpo, /Diciembre es el mes en que podemos darte el mejor servicio/);
    assert.match(c.cuerpo, /Por tu plan contable tienes un 50&nbsp;% de descuento: hasta el 31 de diciembre pagas <strong>\$50\.000 \+ IVA \(\$59\.500 en total\)<\/strong>/);
    assert.match(c.cuerpo, /Diciembre \(hoy\)/);
    assert.match(c.cuerpo, /Mayo en adelante/);
    assert.match(c.cuerpo, /\$379\.688 \+ IVA/);
    assert.ok(c.cuerpo.includes('https://flow.qa/x'));
  });

  test('un externo o una lista de $120.000 no ven descuento', () => {
    assert.ok(!/descuento/.test(correo(100000, false, '2026-12-10').cuerpo));
    assert.match(correo(120000, true, '2026-12-10').cuerpo, /Hasta el 31 de diciembre pagas <strong>\$120\.000/);
  });

  test('en febrero cambia el asunto y el texto, y diciembre y enero salen tachados', () => {
    const c = correo(50000, true, '2027-02-03');
    assert.equal(c.asunto, 'Contrata ahora tu Operación Renta 2026: marzo puede no ser el mejor mes');
    assert.ok(!/Diciembre es el mes/.test(c.cuerpo));
    assert.match(c.cuerpo, /hasta el 28 de febrero pagas <strong>\$112\.500/);
    assert.match(c.cuerpo, /Febrero \(hoy\)/);
    assert.equal((c.cuerpo.match(/line-through/g) || []).length, 4); // dic y ene, dos celdas cada uno
  });

  test('desde mayo no promete «hasta el…»', () => {
    const c = correo(50000, true, '2027-06-01');
    assert.equal(c.asunto, 'Contrata ahora tu Operación Renta 2026');
    assert.ok(!/hasta el/.test(c.cuerpo));
  });

  test('con un precio distinto al de la lista sale el correo corto de siempre', () => {
    const c = correo(50000, true, '2026-12-10', 45000);
    assert.match(c.asunto, /link de pago — ACME SPA/);
    assert.ok(!/Tarifa según el mes/.test(c.cuerpo));
  });
});

// 21-12-2026: Flow anula links antes de tiempo; el precio al crear otro.
describe('netoParaRenovar y el reenvío en bloque', async () => {
  const L = await import('../../src/lib/rentaServicio.js');
  const dic = '2026-12-10'; const ene = '2027-01-15';
  test('era el de la lista: en diciembre el mismo, en enero el de enero', () => {
    assert.equal(L.netoParaRenovar({ base: 50000, precioNeto: 50000, linkEnviadoAt: dic, ahora: '2026-12-21', anioTributario: 2027 }), 50000);
    assert.equal(L.netoParaRenovar({ base: 50000, precioNeto: 50000, linkEnviadoAt: dic, ahora: ene, anioTributario: 2027 }), 75000);
  });
  test('un precio escrito a mano se respeta', () => {
    assert.equal(L.netoParaRenovar({ base: 50000, precioNeto: 40000, linkEnviadoAt: dic, ahora: ene, anioTributario: 2027 }), 40000);
    assert.equal(L.netoParaRenovar({ base: null, precioNeto: 45000, linkEnviadoAt: dic, ahora: ene, anioTributario: 2027 }), 45000);
  });
  test('sin nada: null', () => assert.equal(L.netoParaRenovar({ anioTributario: 2027 }), null));
  test('bloque: link enviado hace días → se reenvía; hace 2 horas → no', () => {
    const c = { servicio: 'link_enviado', correo: 'a@x.cl', precio_base: 50000, precio_neto: 50000, link_enviado_at: '2026-12-10T12:00:00Z' };
    assert.equal(L.motivoSinLinkBloque(c, { anioTributario: 2027, fecha: new Date('2026-12-21T15:00:00Z') }), null);
    assert.equal(L.netoBloque(c, { anioTributario: 2027, fecha: new Date('2026-12-21T15:00:00Z') }), 50000);
    assert.match(L.motivoSinLinkBloque({ ...c, link_enviado_at: '2026-12-21T13:00:00Z' }, { anioTributario: 2027, fecha: new Date('2026-12-21T15:00:00Z') }), /menos de 12 horas/);
  });
});
