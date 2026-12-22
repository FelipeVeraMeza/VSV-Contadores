// ============================================================================
// FORMULARIO DE OPERACIÓN RENTA · 04-12-2026
// ----------------------------------------------------------------------------
// Las reglas puras (src/lib/rentaFormulario.js): qué año toca, qué se tapa en la
// página pública y qué respuestas se aceptan. No usa la base.
// ============================================================================
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  AYUDA_RENTA, ESTADO_RENTA, anioDeLaRenta, ayudaRenta, detalleIngresos, anioTributarioActual, estadoRenta, grupoRenta, filaExcelRenta, leerMonto, mensajeRenta, socioUno, taparCorreo, taparRut, validarRenta,
} from '../../src/lib/rentaFormulario.js';

const FICHA = { tieneCorreo: true, tieneRutRep: true };
const BASE = {
  cantidadSocios: 1, socios: [{ retiros: '0' }], participaOtras: false, otrosIngresos: false,
  trabajadores: '0', pagaArriendo: false, gastosNoFacturados: '0',
};
const errores = (cambios, ficha = FICHA) => Object.keys(validarRenta({ ...BASE, ...cambios }, ficha).errores).sort();

describe('Año tributario', () => {
  test('en diciembre de 2026 ya toca la renta 2027', () => assert.equal(anioTributarioActual('2026-12-04'), 2027));
  test('en abril de 2027 sigue siendo la 2027', () => assert.equal(anioTributarioActual('2027-04-30'), 2027));
  test('en pantalla es la Renta 2026 (los datos de 2026)', () => assert.equal(anioDeLaRenta(anioTributarioActual('2026-12-04')), 2026));
});

describe('Lo que ve cualquiera que sepa el RUT', () => {
  test('el correo va tapado', () => assert.equal(taparCorreo('contacto@alfa.cl'), 'co•••@alfa.cl'));
  test('el RUT va tapado', () => assert.equal(taparRut('12345678-5'), '12.•••.•••-5'));
  test('varios correos en la ficha: se tapa cada uno', () => assert.equal(taparCorreo('ayala@gmail.com; salcedo840@hotmail.com'), 'ay•••@gmail.com, sa•••@hotmail.com'));
  test('lo que no es correo no se muestra', () => assert.equal(taparCorreo('salcedo840'), null));
  test('sin dato no inventa', () => { assert.equal(taparCorreo(null), null); assert.equal(taparRut(''), null); });
});

describe('Montos', () => {
  test('con y sin puntos', () => { assert.equal(leerMonto('1.250.000'), 1250000); assert.equal(leerMonto('$ 5000'), 5000); assert.equal(leerMonto(0), 0); });
  test('rechaza lo que no es un monto en pesos', () => {
    for (const v of ['', null, '-5', '1,5', '1.5', 'abc', {}]) assert.equal(leerMonto(v), null, String(v));
  });
});

describe('Respuestas', () => {
  test('lo mínimo, con lo demás ya en la ficha, pasa', () => assert.deepEqual(errores({}), []));
  test('si la ficha no los tiene, pide correo y RUT del representante', () => assert.deepEqual(errores({}, {}), ['correo', 'rutRepresentante']));
  test('«no respondió» no es lo mismo que «No»', () => assert.deepEqual(errores({ pagaArriendo: null }), ['pagaArriendo']));
  test('con arriendo pide monto, ROL y propietario', () => assert.deepEqual(errores({ pagaArriendo: true }), ['arriendo', 'rolPropiedad', 'rutPropietario']));
  test('varios arriendos: Sí sin ninguno no pasa', () => assert.deepEqual(errores({ pagaArriendo: true, arriendos: [] }), ['arriendos']));
  test('varios arriendos: cada uno pide monto, ROL y propietario', () => assert.deepEqual(
    errores({ pagaArriendo: true, arriendos: [{ monto: '1.000', rol: '1-1', rutPropietario: '12345678-5' }, {}] }), ['arriendo2', 'rolPropiedad2', 'rutPropietario2']));
  test('varios arriendos: se guardan, con el total y lo de cada uno para el Excel', () => {
    const { errores: e, datos } = validarRenta({ ...BASE, pagaArriendo: true, arriendos: [
      { monto: '3.600.000', rol: '1234-56', rutPropietario: '12.345.678-5' }, { monto: '1.200.000', rol: '99-1', rutPropietario: '11111111-1' },
    ] }, FICHA);
    assert.deepEqual(e, {});
    assert.equal(datos.arriendo, 4800000);
    assert.equal(datos.rolPropiedad, '1234-56; 99-1');
    assert.equal(datos.rutPropietario, '12345678-5; 11111111-1');
    assert.equal(datos.arriendos.length, 2);
  });
  test('varios arriendos: con No no se guarda ninguno', () => {
    const { datos } = validarRenta({ ...BASE, pagaArriendo: false, arriendos: [{ monto: '5', rol: 'x' }] }, FICHA);
    assert.equal(datos.arriendo, 0); assert.deepEqual(datos.arriendos, []);
  });
  test('ayuda: arriendo2 y rolPropiedad3 encuentran su texto', () => {
    assert.equal(ayudaRenta('arriendo2'), AYUDA_RENTA.arriendo); assert.equal(ayudaRenta('rolPropiedad3'), AYUDA_RENTA.rolPropiedad);
  });
  test('con trabajadores pide las remuneraciones', () => assert.deepEqual(errores({ trabajadores: '2' }), ['remuneraciones']));
  test('honorarios: con la pregunta en pantalla hay que responderla', () => assert.deepEqual(errores({ pagaHonorarios: null }), ['pagaHonorarios']));
  test('honorarios: solo Sí o No, sin monto', () => {
    const r = validarRenta({ ...BASE, pagaHonorarios: true }, FICHA);
    assert.deepEqual(r.errores, {}); assert.equal(r.datos.pagaHonorarios, true); assert.equal('honorarios' in r.datos, false);
  });
  test('honorarios: el formulario anterior (sin la pregunta) se acepta y queda sin dato', () => {
    const r = validarRenta(BASE, FICHA);
    assert.deepEqual(r.errores, {}); assert.equal(r.datos.pagaHonorarios, null);
  });
  test('ingresos por socio: cada socio tiene que responder', () => assert.deepEqual(errores({ formato: 2, cantidadSocios: 2, socios: [{ retiros: '0' }, { retiros: '0', rut: '12345678-5' }] }), ['otrosIngresosSocio1', 'otrosIngresosSocio2']));
  test('ingresos por socio: Sí sin ingresos no pasa', () => assert.deepEqual(errores({ formato: 2, socios: [{ retiros: '0', otrosIngresos: true, ingresos: [] }] }), ['ingresosSocio1']));
  test('ingresos por socio: cada ingreso lleva tipo y monto', () => assert.deepEqual(errores({ formato: 2, socios: [{ retiros: '0', otrosIngresos: true, ingresos: [{ tipo: '', monto: '' }] }] }), ['montoIngreso1_1', 'tipoIngreso1_1']));
  test('ingresos por socio: el tipo tiene que ser de la lista', () => assert.deepEqual(errores({ formato: 2, socios: [{ retiros: '0', otrosIngresos: true, ingresos: [{ tipo: 'Lotería', monto: '5' }] }] }), ['tipoIngreso1_1']));
  test('ingresos por socio: se guardan y el detalle se arma solo', () => {
    const { errores: e, datos } = validarRenta({ ...BASE, formato: 2, cantidadSocios: 2, socios: [
      { retiros: '0', otrosIngresos: true, ingresos: [{ tipo: 'Sueldo', monto: '9.600.000' }, { tipo: 'Arriendos', monto: '2.400.000' }] },
      { retiros: '0', rut: '12345678-5', otrosIngresos: false },
    ] }, FICHA);
    assert.deepEqual(e, {});
    assert.equal(datos.otrosIngresos, true);
    assert.deepEqual(datos.socios[0].ingresos, [{ tipo: 'Sueldo', monto: 9600000 }, { tipo: 'Arriendos', monto: 2400000 }]);
    assert.equal(datos.detalleOtrosIngresos, 'Socio 1: Sueldo $9.600.000, Arriendos $2.400.000');
  });
  test('ingresos por socio: todos No → sin otros ingresos', () => {
    const { datos } = validarRenta({ ...BASE, formato: 2, socios: [{ retiros: '0', otrosIngresos: false }] }, FICHA);
    assert.equal(datos.otrosIngresos, false); assert.equal(datos.detalleOtrosIngresos, '');
  });
  test('ingresos por socio: el detalle nombra al socio por su RUT', () => assert.equal(
    detalleIngresos([{ otrosIngresos: false }, { rut: '12345678-5', otrosIngresos: true, ingresos: [{ tipo: 'Pensión', monto: 3000000 }] }]),
    'Socio 2 (12345678-5): Pensión $3.000.000'));
  test('formato anterior: sigue pidiendo el texto libre', () => assert.deepEqual(errores({ otrosIngresos: true }), ['detalleOtrosIngresos']));
  test('ayuda: los campos de ingresos por socio encuentran su texto', () => {
    assert.equal(ayudaRenta('otrosIngresosSocio2-si'), AYUDA_RENTA.otrosIngresosSocio);
    assert.equal(ayudaRenta('montoIngreso2_3'), AYUDA_RENTA.montoIngreso); assert.equal(ayudaRenta('tipoIngreso1_1'), AYUDA_RENTA.tipoIngreso);
  });
  test('ayuda: retiros2 y repEsSocio-si encuentran su texto', () => {
    assert.equal(ayudaRenta('retiros2'), AYUDA_RENTA.retiros); assert.equal(ayudaRenta('repEsSocio-si'), AYUDA_RENTA.repEsSocio);
    assert.equal(ayudaRenta('noExiste'), null);
  });
  test('ayuda: cada texto dice qué es y qué poner', () => {
    for (const [k, h] of Object.entries(AYUDA_RENTA)) assert.ok(h.que && h.poner, k);
  });
  test('cada socio lleva su RUT y sus retiros', () => assert.deepEqual(errores({ cantidadSocios: 2 }), ['retiros2', 'rutSocio2']));
  test('las claves salen aparte, nunca en los datos', () => {
    const r = validarRenta({ ...BASE, claveEmpresa: 'secreta' }, FICHA);
    assert.deepEqual(r.claves, { empresa: 'secreta' });
    assert.ok(!JSON.stringify(r.datos).includes('secreta'));
  });
  test('basura no lo hace reventar', () => { for (const v of [null, 'x', [], { socios: 'x', cantidadSocios: 1e9 }]) assert.ok(Object.keys(validarRenta(v).errores).length); });
});

// 09-12-2026: el representante legal no siempre es socio (un gerente).
describe('Representante legal que no es socio', () => {
  test('sin decir nada (envíos anteriores) se entiende que es el socio 1: no pide RUT del socio 1', () => {
    assert.deepEqual(errores({}), []);
    assert.equal(validarRenta(BASE, FICHA).datos.repEsSocio, true);
  });
  test('si NO es socio, el socio 1 lleva su RUT', () => assert.deepEqual(errores({ repEsSocio: false }), ['rutSocio1']));
  test('…y su clave sale aparte como socio1', () => {
    const r = validarRenta({ ...BASE, repEsSocio: false, socios: [{ retiros: '0', rut: '11111111-1', clave: 'clave-socio' }] }, FICHA);
    assert.deepEqual(r.errores, {});
    assert.equal(r.datos.socios[0].rut, '11111111-1');
    assert.equal(r.datos.repEsSocio, false);
    assert.deepEqual(r.claves, { socio1: 'clave-socio' });
    assert.ok(!JSON.stringify(r.datos).includes('clave-socio'));
  });
  test('si es socio, lo que venga en el socio 1 no se guarda (su RUT es el del representante)', () => {
    const r = validarRenta({ ...BASE, socios: [{ retiros: '0', rut: '11111111-1', clave: 'x' }] }, FICHA);
    assert.equal(r.datos.socios[0].rut, undefined);
    assert.deepEqual(r.claves, {});
  });
  test('socioUno: el representante, o el socio 1 escrito aparte', () => {
    assert.deepEqual(socioUno({ rutRepresentante: '12345678-5', socios: [{}] }), { rut: '12345678-5', esRepresentante: true });
    assert.deepEqual(socioUno({ repEsSocio: false, rutRepresentante: '12345678-5', socios: [{ rut: '11111111-1' }] }), { rut: '11111111-1', esRepresentante: false });
  });
});

describe('Excel y mensaje', () => {
  const r = {
    anio: 2027, rut: '76.123.456-0', razonSocial: 'ALFA SPA', version: 2, createdAt: '2026-12-04T15:00:00Z',
    tieneClaveEmpresa: true, tieneClaveRep: false, revisadoAt: null,
    datos: { correo: 'a@alfa.cl', cantidadSocios: 2, rutRepresentante: '12345678-5', clavesEnviadas: ['socio2'],
      socios: [{ retiros: 100 }, { rut: '11111111-1', retiros: 0 }], participaOtras: false, otrosIngresos: true,
      detalleOtrosIngresos: 'Ana, sueldo', trabajadores: 0, remuneraciones: 0, arriendo: 0, gastosNoFacturados: 5 },
  };
  const f = filaExcelRenta(r);
  test('las columnas de la planilla de siempre', () => {
    assert.equal(f['RUT Empresa'], '76.123.456-0');
    assert.equal(f['Total Retiros Socio 1 ($)'], 100);
    assert.equal(f['Total Retiros Socio 3 ($)'], '');
    assert.equal(f['¿Socios tienen otros ingresos?'], 'Sí');
  });
  test('las claves dicen si están, nunca el valor', () => {
    assert.equal(f['Clave SII Empresa'], 'En la ficha');
    assert.equal(f['Clave SII Representante Legal'], 'Falta');
    assert.equal(f['Clave SII Socio 2'], 'La envió');
  });
  test('el socio 1: el representante, o su propio RUT si el representante no es socio', () => {
    assert.equal(f['¿Rep. Legal es Socio?'], 'Sí');
    assert.equal(f['RUT Socio 1'], '12345678-5');
    assert.equal(f['Clave SII Socio 1'], 'La del representante');
    const g = filaExcelRenta({ ...r, datos: { ...r.datos, repEsSocio: false, clavesEnviadas: ['socio1'], socios: [{ rut: '22222222-2', retiros: 1 }, r.datos.socios[1]] } });
    assert.equal(g['¿Rep. Legal es Socio?'], 'No');
    assert.equal(g['RUT Socio 1'], '22222222-2');
    assert.equal(g['Clave SII Socio 1'], 'La envió');
  });
  test('el mensaje lleva el link y el año de los datos', () => {
    const m = mensajeRenta({ anio: 2027, enlace: 'https://x/formulario-renta', razonSocial: 'ALFA SPA' });
    assert.ok(m.includes('https://x/formulario-renta') && m.includes('Operación Renta 2026') && m.includes('diciembre de 2026') && m.includes('ALFA SPA'));
    assert.ok(!m.includes('2027'), 'al cliente se le habla de la Renta 2026, no del año tributario');
    // Sin clave en el link, le dice que se la van a pedir; con clave, no hace falta.
    assert.match(m, /clave de acceso/);
    const conClave = mensajeRenta({ anio: 2027, enlace: 'https://x/formulario-renta?rut=76111111-6&clave=ABCD2345', razonSocial: 'ALFA SPA' });
    assert.ok(!/clave de acceso/.test(conClave));
  });
});

describe('Internas y externas', () => {
  test('con renta y cliente mensual: interna', () => assert.equal(grupoRenta({ contratoRenta: true, enCartera: true, activo: true }), 'interna'));
  test('con renta pero de baja o fuera de cartera: externa', () => {
    assert.equal(grupoRenta({ contratoRenta: true, enCartera: false, activo: true }), 'externa');
    assert.equal(grupoRenta({ contratoRenta: true, enCartera: true, activo: false }), 'externa');
  });
  test('sin «Contrato renta» en la ficha: sin contrato', () => assert.equal(grupoRenta({ contratoRenta: false, enCartera: true, activo: true }), 'sin_contrato'));
});

describe('Estado en el panel', () => {
  test('«abierto» se muestra como «Lo empezó» (escribió algo; buscar el RUT no cuenta)', () => assert.equal(ESTADO_RENTA.abierto.label, 'Lo empezó'));
  test('sin abrir → lo empezó → recibido → revisado', () => {
    assert.equal(estadoRenta({ aperturas: 0 }), 'sin_abrir');
    assert.equal(estadoRenta({ aperturas: 1 }), 'abierto');
    assert.equal(estadoRenta({ aperturas: 1, version: 1 }), 'recibido');
    assert.equal(estadoRenta({ version: 1, revisadoAt: 'x' }), 'revisado');
  });
});

// DATOS BANCARIOS DE LA EMPRESA · 21-12-2026: ahí llega la devolución de la renta.
describe('Datos bancarios para transferencia', async () => {
  const L = await import('../../src/lib/rentaFormulario.js');
  test('obligatorios en el formulario nuevo', () => {
    assert.deepEqual(errores({ banco: '', tipoCuenta: '', numeroCuenta: '' }), ['banco', 'numeroCuenta', 'tipoCuenta']);
    assert.deepEqual(errores({ banco: 'Banco Falso', tipoCuenta: 'Cuenta corriente', numeroCuenta: '12-ab' }), ['banco', 'numeroCuenta']);
  });
  test('se guardan limpios (sin puntos ni guiones) y van al Excel', () => {
    const { errores: e, datos } = validarRenta({ ...BASE, banco: 'BancoEstado', tipoCuenta: 'Cuenta vista / CuentaRUT', numeroCuenta: ' 1.234.567-8 ' }, FICHA);
    assert.deepEqual(e, {});
    assert.deepEqual(datos.datosBancarios, { banco: 'BancoEstado', tipoCuenta: 'Cuenta vista / CuentaRUT', numeroCuenta: '12345678' });
    assert.ok(L.BANCOS.includes('BancoEstado') && L.TIPOS_CUENTA.length === 3);
  });
  test('la cuenta sola se valida igual que en el formulario entero', () => {
    assert.deepEqual(L.validarCuenta({ banco: 'BancoEstado', tipoCuenta: 'Cuenta corriente', numeroCuenta: '12.345-6' }),
      { errores: {}, datosBancarios: { banco: 'BancoEstado', tipoCuenta: 'Cuenta corriente', numeroCuenta: '123456' } });
    for (const v of [null, 'x', [], {}]) assert.deepEqual(Object.keys(L.validarCuenta(v).errores).sort(), ['banco', 'numeroCuenta', 'tipoCuenta']);
  });
  test('una externa también la debe poner', async () => {
    const { validarExterna } = await import('../../src/lib/rentaServicio.js');
    const e = validarExterna({ ...BASE, banco: '', tipoCuenta: '', numeroCuenta: '' }, '2026-12-21').errores;
    assert.ok(e.banco && e.tipoCuenta && e.numeroCuenta);
  });
  test('el mensaje a quien solo le falta la cuenta lleva el link y no pide todo de nuevo', () => {
    const m = L.mensajeCuentaRenta({ anio: 2027, enlace: 'https://x/formulario-renta?rut=1-9&clave=ABCD2345', razonSocial: 'ALFA SPA' });
    assert.match(m, /Renta 2026 de ALFA SPA/); assert.match(m, /clave=ABCD2345/); assert.match(m, /No tienes que llenar el formulario de nuevo/);
  });
  test('un envío de la página anterior (sin la pregunta) se acepta como antes', () => {
    const { errores: e, datos } = validarRenta(BASE, FICHA);
    assert.deepEqual(e, {});
    assert.equal('datosBancarios' in datos, false);
  });
});
