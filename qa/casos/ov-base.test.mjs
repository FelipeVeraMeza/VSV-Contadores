// ============================================================================
// OFICINA VIRTUAL · FASE 1 · LA BASE · 20-10-2026
// ----------------------------------------------------------------------------
// Las reglas puras del módulo, sin base ni servidor:
//   · las 346 comunas y su región
//   · la validación del formulario (paso 3) y el domicilio que no puede ser la
//     oficina virtual (Matías, 20-10-2026, 18:35)
//   · la vigencia (inicio + 12 meses − 1 día) y las fechas en palabras
//   · la tabla de estados: cada transición permitida pasa, cada otra se rechaza
//   · qué documento tributario corresponde
//   · el contrato: sin la cláusula de patente, sin textos de relleno, con la
//     cláusula 3ª corregida, y un PDF determinista
//
// P = caso a favor (debe pasar) · C = caso en contra (debe rechazarse)
// ============================================================================
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import pdfParse from 'pdf-parse/lib/pdf-parse.js';
import { COMUNAS, REGIONES, buscarComuna, sugerirComunas, regionOficial } from '../../src/lib/comunasChile.js';
import {
  validarDatos, esDireccionOficinaVirtual, normalizarTelefono, validarCorreo, finDeVigencia, fechaEnPalabras,
  ESTADOS, TRANSICIONES, puedeTransicionar, puedePedirDevolucion, pasoDelCliente, documentoTributario,
  limpiarUtm, canalDeUtm, PRECIO_NETO, PRECIO_TOTAL, EQUIVALENTE_MENSUAL, validarDevolucion, esPdf,
} from '../../src/lib/ovSolicitud.js';
import { armarContrato, textoDelContrato, VERSION_CONTRATO, formatearTelefono } from '../../src/lib/ovContrato.js';
import { generarContratoPdf } from '../../src/services/ov/contratoPdf.js';
import { ACTIVIDADES, RUBROS, actividadPorCodigo, buscarActividades } from '../../src/lib/actividadesSii.js';

const EMPRESA = {
  tipoCliente: 'empresa', razonSocial: 'COMERCIAL EJEMPLO SPA', rutEmpresa: '76.123.456-0', repNombre: 'Juana Pérez Soto',
  repRut: '11.111.111-1', repDireccion: 'Avenida Los Aromos 1234', repComuna: 'nunoa', repCorreo: 'Juana@Ejemplo.cl',
  repTelefono: '9 1234 5678', giro: 'Consultoría', codigoActividad: '620200', situacion: 'nueva',
  operacion: 'Consultoría informática; trabajo desde mi casa en Ñuñoa.',
};
const PERSONA = { ...EMPRESA, tipoCliente: 'persona', categoriaSii: 'segunda', razonSocial: 'IGNORADA', rutEmpresa: '', repNombre: 'Juan Pérez Rojas', repRut: '22222222-2' };
const errores = (d) => validarDatos(d).errores;
const contrato = (d) => {
  const v = validarDatos(d).datos;
  return armarContrato({ ...v, folio: 'OV-2026-0001', fechaContrato: '2026-10-20', inicioVigencia: '2026-10-20', finVigencia: finDeVigencia('2026-10-20') });
};

describe('Comunas y regiones', () => {
  test('B01 P · son 346 comunas', () => assert.equal(COMUNAS.length, 346));
  test('B02 P · son 16 regiones', () => assert.equal(REGIONES.length, 16));
  test('B03 P · ninguna comuna repetida', () => assert.equal(new Set(COMUNAS.map((c) => c.comuna)).size, 346));
  test('B04 P · Providencia → Metropolitana', () => assert.equal(buscarComuna('Providencia').region, 'Metropolitana'));
  test('B05 P · Valparaíso → Valparaíso', () => assert.equal(buscarComuna('Valparaíso').region, 'Valparaíso'));
  test('B06 P · Puerto Montt → Los Lagos', () => assert.equal(buscarComuna('Puerto Montt').region, 'Los Lagos'));
  test('B07 P · sin tildes ni mayúsculas: «NUNOA» → Ñuñoa', () => assert.equal(buscarComuna('NUNOA').comuna, 'Ñuñoa'));
  test('B08 P · alias: «Calera» → La Calera', () => assert.equal(buscarComuna('Calera').comuna, 'La Calera'));
  test('B09 P · «Los Lagos» la comuna es de Los Ríos', () => assert.equal(buscarComuna('Los Lagos').region, 'Los Ríos'));
  test('B10 C · una comuna inventada no existe', () => assert.equal(buscarComuna('Springfield'), null));
  test('B11 C · vacío no es comuna', () => assert.equal(buscarComuna('   '), null));
  test('B12 P · el autocompletado sugiere primero las que empiezan igual', () => assert.equal(sugerirComunas('provi')[0].comuna, 'Providencia'));
  test('B13 P · región oficial para el contrato', () => assert.equal(regionOficial('Metropolitana'), 'Región Metropolitana de Santiago'));
  test("B14 P · O'Higgins (comuna de Aysén) se encuentra sin apóstrofo", () => assert.equal(buscarComuna('ohiggins').region, 'Aysén'));
});

describe('Formulario del paso 3', () => {
  test('B15 P · los datos completos de una empresa pasan', () => assert.equal(validarDatos(EMPRESA).ok, true));
  test('B16 P · la región se deduce de la comuna', () => assert.equal(validarDatos(EMPRESA).datos.repRegion, 'Metropolitana'));
  test('B17 P · el RUT se guarda limpio (sin puntos)', () => assert.equal(validarDatos(EMPRESA).datos.rutEmpresa, '76123456-0'));
  test('B18 P · RUT con K minúscula', () => assert.equal(validarDatos({ ...EMPRESA, repRut: '10.000.013-k' }).ok, true));
  test('B19 C · RUT con dígito verificador malo', () => assert.ok(errores({ ...EMPRESA, rutEmpresa: '76.123.456-1' }).rutEmpresa));
  test('B20 C · correo sin arroba', () => assert.ok(errores({ ...EMPRESA, repCorreo: 'juana.ejemplo.cl' }).repCorreo));
  test('B21 P · el correo queda en minúsculas', () => assert.equal(validarDatos(EMPRESA).datos.repCorreo, 'juana@ejemplo.cl'));
  test('B22 C · teléfono de 6 dígitos', () => assert.ok(errores({ ...EMPRESA, repTelefono: '123456' }).repTelefono));
  test('B23 P · teléfono sin +56 se completa', () => assert.equal(normalizarTelefono('9 1234 5678'), '+56912345678'));
  test('B24 C · teléfono de 13 dígitos', () => assert.equal(normalizarTelefono('+56 9 1234 5678 99'), null));
  test('B25 C · un código que no está en la lista del SII', () => assert.match(errores({ ...EMPRESA, codigoActividad: '999999' }).actividades, /no está en la lista del SII/));
  test('B26 C · sin giro', () => assert.match(errores({ ...EMPRESA, codigoActividad: '', actividades: [] }).actividades, /al menos un giro/));
  test('B27 C · traslado sin domicilio actual', () => assert.ok(errores({ ...EMPRESA, situacion: 'traslado' }).domicilioActual));
  test('B28 P · traslado con domicilio actual pasa', () => assert.equal(validarDatos({ ...EMPRESA, situacion: 'traslado', domicilioActual: 'Calle 1, Santiago' }).ok, true));
  test('B29 C · sin decir empresa o persona', () => assert.ok(errores({ ...EMPRESA, tipoCliente: undefined }).tipoCliente));
  test('B30 C · persona natural sin categoría del SII', () => assert.ok(errores({ ...PERSONA, categoriaSii: undefined }).categoriaSii));
  test('B31 P · persona natural: la razón social es su nombre y el RUT el suyo', () => {
    const d = validarDatos(PERSONA).datos;
    assert.equal(d.razonSocial, 'Juan Pérez Rojas');
    assert.equal(d.rutEmpresa, '22222222-2');
  });
  test('B31b C · una empresa con el MISMO RUT del representante se rechaza (es una persona natural)', () =>
    assert.match(errores({ ...EMPRESA, rutEmpresa: '20.724.432-5', repRut: '20724432-5' }).rutEmpresa, /persona natural/));
  test('B31c P · la persona natural sí usa su propio RUT', () => assert.equal(validarDatos({ ...PERSONA, repRut: '20.724.432-5' }).ok, true));
  test('B32 C · nombre de una sola palabra', () => assert.ok(errores({ ...EMPRESA, repNombre: 'Juana' }).repNombre));
  test('B33 C · comuna que no está en la lista', () => assert.ok(errores({ ...EMPRESA, repComuna: 'Ciudad Gótica' }).repComuna));
});

describe('El domicilio del representante no es la oficina virtual', () => {
  for (const [i, d] of [
    'Padre Mariano 103', 'P. Mariano 103 of 201', 'PADRE MARIANO N°103, oficina 201', 'padre mariano #103',
    'Pdre. Mariano 103', 'Padre Mariano Nº 103 Of. 201, Providencia', 'PADRE  MARIANO   103',
  ].entries()) {
    test(`B${34 + i} C · «${d}» se rechaza`, () => assert.equal(esDireccionOficinaVirtual(d), true));
  }
  test('B41 C · «Mariano 103» con comuna Providencia se rechaza', () => assert.equal(esDireccionOficinaVirtual('Mariano 103', 'Providencia'), true));
  test('B42 P · «Padre Mariano 1030» es otra dirección', () => assert.equal(esDireccionOficinaVirtual('Padre Mariano 1030'), false));
  test('B43 P · «Padre Mariano 13» es otra dirección', () => assert.equal(esDireccionOficinaVirtual('Padre Mariano 13'), false));
  test('B44 P · «Mariano 103» en Ñuñoa es otra dirección', () => assert.equal(esDireccionOficinaVirtual('Mariano 103', 'Ñuñoa'), false));
  test('B45 C · el formulario la rechaza con un mensaje claro', () => assert.match(errores({ ...EMPRESA, repDireccion: 'Padre Mariano 103' }).repDireccion, /donde vive el representante/));
});

describe('Precio, vigencia y fechas', () => {
  test('B46 P · $45.000 + IVA = $53.550', () => { assert.equal(PRECIO_NETO, 45000); assert.equal(PRECIO_TOTAL, 53550); });
  test('B47 P · equivale a $3.750 al mes (referencia)', () => assert.equal(EQUIVALENTE_MENSUAL, 3750));
  test('B48 P · 20-10-2026 → último día 19-10-2027', () => assert.equal(finDeVigencia('2026-10-20'), '2027-10-19'));
  test('B49 P · 31-01-2026 → 30-01-2027', () => assert.equal(finDeVigencia('2026-01-31'), '2027-01-30'));
  test('B50 P · 29-02-2028 → 28-02-2029', () => assert.equal(finDeVigencia('2028-02-29'), '2029-02-28'));
  test('B51 P · 01-01-2027 → 31-12-2027', () => assert.equal(finDeVigencia('2027-01-01'), '2027-12-31'));
  test('B52 C · fecha mal escrita no da vigencia', () => assert.equal(finDeVigencia('20-10-2026'), null));
  test('B53 P · «20 de octubre de 2026»', () => assert.equal(fechaEnPalabras('2026-10-20'), '20 de octubre de 2026'));
  test('B54 P · «1 de enero de 2027» (sin cero a la izquierda)', () => assert.equal(fechaEnPalabras('2027-01-01'), '1 de enero de 2027'));
  test('B54b P · una columna date de pg (Date a medianoche local) también sale en palabras: el correo decía «aceptaste el .»', () => {
    assert.equal(fechaEnPalabras(new Date(2026, 9, 22)), '22 de octubre de 2026');
  });
  test('B54c C · sin fecha no inventa una', () => assert.equal(fechaEnPalabras(null), ''));
});

describe('Estados', () => {
  // Recorre la tabla completa: lo que está, pasa; lo que no, se rechaza.
  test('B55 P · cada transición de la tabla se permite', () => {
    for (const [de, destinos] of Object.entries(TRANSICIONES)) for (const a of destinos) assert.equal(puedeTransicionar(de, a), true, `${de}→${a}`);
  });
  test('B56 C · cada transición fuera de la tabla se rechaza', () => {
    let rechazadas = 0;
    for (const de of ESTADOS) for (const a of ESTADOS) {
      if (TRANSICIONES[de].includes(a)) continue;
      assert.equal(puedeTransicionar(de, a), false, `${de}→${a}`); rechazadas++;
    }
    assert.ok(rechazadas > 150);
  });
  test('B57 C · no se salta del pago a la aceptación', () => assert.equal(puedeTransicionar('pagada', 'aceptada'), false));
  test('B58 C · no se entrega sin firmar', () => assert.equal(puedeTransicionar('en_firma', 'entregada'), false));
  test('B59 C · una firmada no se puede rechazar', () => assert.equal(puedeTransicionar('firmada', 'rechazada'), false));
  test('B60 C · estado inventado', () => assert.equal(puedeTransicionar('inventado', 'pagada'), false));
  test('B61 P · devolución entre pagada y en firma', () => { for (const e of ['pagada', 'datos_completos', 'borrador_generado', 'aceptada', 'en_firma']) assert.equal(puedePedirDevolucion(e), true, e); });
  test('B62 C · sin devolución antes de pagar ni después de firmar', () => { for (const e of ['pago_pendiente', 'firmada', 'entregada', 'devuelta']) assert.equal(puedePedirDevolucion(e), false, e); });
  test('B63 P · el paso del cliente según el estado', () => {
    assert.equal(pasoDelCliente('pago_rechazado'), 'pago'); assert.equal(pasoDelCliente('pagada'), 'datos');
    assert.equal(pasoDelCliente('borrador_generado'), 'contrato'); assert.equal(pasoDelCliente('en_firma'), 'firma');
    assert.equal(pasoDelCliente('entregada'), 'entregado');
  });
});

describe('Documento tributario', () => {
  test('B64 P · empresa → factura', () => assert.equal(documentoTributario({ tipoCliente: 'empresa' }), 'factura'));
  test('B65 P · persona de 1ª categoría → factura', () => assert.equal(documentoTributario({ tipoCliente: 'persona', categoriaSii: 'primera' }), 'factura'));
  test('B66 P · persona de 2ª categoría → boleta', () => assert.equal(documentoTributario({ tipoCliente: 'persona', categoriaSii: 'segunda' }), 'boleta'));
  test('B67 P · persona sin inicio → nada', () => assert.equal(documentoTributario({ tipoCliente: 'persona', categoriaSii: 'sin_inicio' }), 'ninguno'));
  test('B68 C · empresa con categoría de persona igual es factura (manda el tipo)', () => assert.equal(documentoTributario({ tipoCliente: 'empresa', categoriaSii: 'segunda' }), 'factura'));
});

describe('Origen (UTM), devolución y PDF', () => {
  test('B69 P · se guardan solo las claves conocidas', () => assert.deepEqual(Object.keys(limpiarUtm({ utm_source: 'meta', otra: 'x', gclid: 'g' })), ['utm_source', 'gclid']));
  test('B70 C · un valor largo se corta', () => assert.equal(limpiarUtm({ utm_campaign: 'x'.repeat(900) }).utm_campaign.length, 200));
  test('B71 P · gclid → Google; fbclid → Meta; sin nada → Directo', () => {
    assert.equal(canalDeUtm({ gclid: 'a' }), 'Google'); assert.equal(canalDeUtm({ fbclid: 'a' }), 'Meta'); assert.equal(canalDeUtm({}), 'Directo');
  });
  test('B72 C · cuenta bancaria sin RUT válido del titular', () => assert.ok(validarDevolucion({ banco: 'BCI', tipoCuenta: 'corriente', numero: '12345678', titular: 'Juana', rutTitular: '1-1' }).errores.rutTitular));
  test('B73 P · cuenta bancaria completa', () => assert.equal(validarDevolucion({ banco: 'BCI', tipoCuenta: 'vista', numero: '12345678', titular: 'Juana Pérez', rutTitular: '11.111.111-1' }).ok, true));
  test('B74 C · un archivo que no empieza con %PDF- no es PDF', () => assert.equal(esPdf(Buffer.from('MZ\x90\x00\x03')), false));
  test('B75 P · correo válido', () => assert.equal(validarCorreo(' A@B.CL '), 'a@b.cl'));
});

describe('El contrato', () => {
  const textoEmp = textoDelContrato(contrato(EMPRESA));
  const textoPer = textoDelContrato(contrato(PERSONA));
  // CONTRATO NUEVO (16-11-2026): «Simple_Pyme_Contrato_Domicilio» y «…_Con_Poder»
  // de Matías. qa/casos/ov-contratos-equipo y la comparación palabra por palabra
  // con los PDF están en scratchpad/comparar-plantilla (ver ov-contrato-nuevo).
  const poder = (d) => { const v = validarDatos(d).datos; return armarContrato({ ...v, conPoder: true, folio: 'OV-2026-0001', fechaContrato: '2026-10-20', inicioVigencia: '2026-10-20', finVigencia: finDeVigencia('2026-10-20') }); };
  test('B76 C · el de domicilio NO lleva el mandato; el con poder sí, con su título', () => {
    assert.doesNotMatch(textoEmp, /Mandato especial|PODER ESPECIAL/);
    const t = textoDelContrato(poder(EMPRESA));
    assert.match(t, /Y PODER ESPECIAL PARA TRÁMITES MUNICIPALES Y NOTARIALES/);
    assert.match(t, /DÉCIMO NOVENO\. Mandato especial para gestiones municipales y notariales/);
    assert.match(t, /VÍCTOR IGNACIO VOLLAIRE SILVA, C\.I\. N° 16\.717\.867-7/);
  });
  test('B77 P · domicilio: la 19ª es la de integridad; con poder pasa a 20ª', () => {
    assert.match(textoEmp, /DÉCIMO NOVENO\. Integridad, anexos, jurisdicción y firmas/);
    assert.match(textoDelContrato(poder(EMPRESA)), /VIGÉSIMO\. Integridad, anexos, jurisdicción y firmas/);
  });
  test('B78 C · ningún {{CAMPO}} ni hueco sin llenar', () => {
    for (const t of [textoEmp, textoPer, textoDelContrato(poder(EMPRESA))]) { assert.doesNotMatch(t, /\{\{|\}\}/); assert.doesNotMatch(t, /\[[a-záéíóú ]+\]/); }
  });
  test('B79 P · quinta: plan, 12 meses, $45.000 + IVA $8.550 = $53.550', () => {
    assert.match(textoEmp, /el plan OFICINA VIRTUAL ONLINE, de 12 meses, con precio neto de \$45\.000, IVA aplicable de \$8\.550 y precio total de \$53\.550/);
  });
  test('B80 P · folio contractual y fecha de firma', () => assert.match(textoEmp, /Folio contractual: OV-2026-0001 \| Fecha de firma: 20 de octubre de 2026/));
  test('B81 P · el domicilio real de contacto es el del representante', () => assert.match(textoEmp, /con domicilio real de contacto en Avenida Los Aromos 1234, comuna de Ñuñoa, Región Metropolitana de Santiago/));
  test('B82 P · fechas en palabras: inicio y término', () => {
    assert.match(textoEmp, /La vigencia comenzará el 20 de octubre de 2026 y finalizará el 19 de octubre de 2027/);
    assert.match(textoEmp, /En Providencia, Región Metropolitana, a 20 de octubre de 2026, comparecen/);
  });
  test('B83 P · empresa: «representada, si corresponde, por»', () => assert.match(textoEmp, /representada, si corresponde, por Juana Pérez Soto, cédula de identidad N° 11\.111\.111-1/));
  test('B84 P · persona natural: sin «representada», firma solo con su nombre y su C.I.', () => {
    const c = contrato(PERSONA);
    assert.doesNotMatch(c.comparecencia[0], /representada, si corresponde/);
    assert.match(c.comparecencia[0], /y, por la otra, Juan Pérez Rojas, RUT N° 22\.222\.222-2, con domicilio real/);
    assert.deepEqual(c.firmas[1], ['Juan Pérez Rojas', 'C.I. 22.222.222-2']);
  });
  test('B85 P · persona natural: la 13ª y el mandato con su nombre, sin «representada»', () => {
    assert.match(textoPer, /exclusivamente a Juan Pérez Rojas, RUT 22\.222\.222-2/);
    const t = textoDelContrato(poder(PERSONA));
    assert.match(t, /En este acto, Juan Pérez Rojas, RUT 22\.222\.222-2, confiere mandato especial/);
  });
  test('B86 P · encabezado: la segunda línea es la razón social del cliente', () => assert.deepEqual(contrato(EMPRESA).encabezado, ['VOLLAIRE & OLIVOS SIMPLE PYME LTDA', 'COMERCIAL EJEMPLO SPA']));
  test('B87 P · versiones: domicilio OV-2026-11-16, con poder OV-2026-11-16-P', () => {
    assert.equal(contrato(EMPRESA).version, 'OV-2026-11-16'); assert.equal(poder(EMPRESA).version, 'OV-2026-11-16-P');
  });
  test('B88 P · 19 cláusulas (con poder, 20)', () => { assert.equal(contrato(EMPRESA).clausulas.length, 19); assert.equal(poder(EMPRESA).clausulas.length, 20); });
  test('B88b P · ANEXO A: la actividad y el lugar real del cliente', () => {
    const fila = contrato(EMPRESA).anexo.filas.find(([k]) => k === 'Actividad principal / operación');
    assert.equal(fila[1], 'Consultoría informática; trabajo desde mi casa en Ñuñoa.');
  });
  test('B88c C · sin la actividad no se arma', () => assert.throws(() => armarContrato({ ...validarDatos(EMPRESA).datos, operacion: '', folio: 'X', fechaContrato: '2026-10-20', inicioVigencia: '2026-10-20', finVigencia: '2027-10-19' }), /operacion/));
  test('B89 C · faltan datos: no se arma', () => assert.throws(() => armarContrato({ tipoCliente: 'empresa' }), /Faltan datos/));
  test('B90 P · teléfono con el formato del contrato', () => assert.equal(formatearTelefono('+56912345678'), '+56 9 1234 5678'));

  const datosPdf = { ...validarDatos(EMPRESA).datos, folio: 'OV-2026-0001', fechaContrato: '2026-10-20', inicioVigencia: '2026-10-20', finVigencia: '2027-10-19' };
  test('B91 P · el PDF es determinista: mismos datos, mismo sha256', async () => {
    const a = await generarContratoPdf(datosPdf); const b = await generarContratoPdf(datosPdf);
    assert.equal(a.sha256, b.sha256);
    assert.ok(esPdf(a.pdf));
  });
  test('B92 C · otro dato, otro sha256', async () => {
    // Otro giro de la lista del SII (el giro escrito a mano ya no cuenta: manda la lista).
    const a = await generarContratoPdf(datosPdf); const b = await generarContratoPdf({ ...datosPdf, actividades: [actividadPorCodigo('702000')] });
    assert.notEqual(a.sha256, b.sha256);
  });
  test('B93 P · el PDF trae los datos, la vigencia y el pie con el total de páginas', async () => {
    const { pdf } = await generarContratoPdf(datosPdf);
    const t = (await pdfParse(pdf)).text.replace(/\s+/g, ' ');
    assert.match(t, /COMERCIAL EJEMPLO SPA/);
    assert.match(t, /19 de octubre de 2027/);
    assert.match(t, /Página 1 de \d/);
    assert.doesNotMatch(t, /PODER ESPECIAL/);
    assert.match(t, /ANEXO A\. GIROS DECLARADOS Y DATOS DEL PLAN/);
    assert.match(t, /Folio contractual: OV-2026-0001/);
  });
  test('B93b P · el con poder trae el mandato en el PDF', async () => {
    const t = (await pdfParse((await generarContratoPdf({ ...datosPdf, conPoder: true })).pdf)).text.replace(/\s+/g, ' ');
    assert.match(t, /PODER ESPECIAL PARA TRÁMITES MUNICIPALES Y NOTARIALES/);
    assert.match(t, /Mandato especial para gestiones municipales y notariales/);
  });
  test('B94 P · el PDF pesa menos de 150 KB (el logo va una sola vez)', async () => {
    const { pdf } = await generarContratoPdf(datosPdf);
    assert.ok(pdf.length < 150 * 1024, `${pdf.length} bytes`);
  });
});

describe('Giros de la lista del SII (Matías, 22-10-2026)', () => {
  test('G01 P · la lista trae los 674 códigos del SII en 21 rubros', () => { assert.equal(ACTIVIDADES.length, 674); assert.equal(RUBROS.length, 21); });
  test('G02 P · ningún código repetido y todos de 6 dígitos', () => {
    assert.equal(new Set(ACTIVIDADES.map((a) => a.codigo)).size, 674);
    assert.ok(ACTIVIDADES.every((a) => /^\d{6}$/.test(a.codigo)));
  });
  test('G03 P · el código pone la glosa oficial', () => assert.match(actividadPorCodigo('620200').glosa, /^ACTIVIDADES DE CONSULTORÍA DE INFORMÁTICA/));
  test('G04 P · el código sin el cero inicial también se encuentra', () => assert.equal(actividadPorCodigo('11101').codigo, '011101'));
  for (const [i, [busqueda, codigo]] of [
    ['consultoría informática', '620200'], ['CONSULTORIA INFORMATICA', '620200'], ['venta por internet', '479100'],
    ['contador', '692000'], ['abogado', '691001'], ['peluquería', '960200'], ['marketing digital', '731001'],
    ['restaurant', '561000'], ['6202', '620200'],
  ].entries()) {
    test(`G${String(5 + i).padStart(2, '0')} P · «${busqueda}» encuentra ${codigo}`, () => assert.ok(buscarActividades(busqueda, 12).some((a) => a.codigo === codigo), buscarActividades(busqueda, 5).map((a) => a.codigo).join(',')));
  }
  test('G14 C · algo que no existe no encuentra nada', () => assert.deepEqual(buscarActividades('xyzwq'), []));
  test('G15 C · una sola letra no busca', () => assert.deepEqual(buscarActividades('a'), []));
  test('G16 P · varios giros: todos quedan, en orden, el primero es el principal', () => {
    const d = validarDatos({ ...EMPRESA, codigoActividad: undefined, actividades: ['702000', '620200'] }).datos;
    assert.deepEqual(d.actividades.map((a) => a.codigo), ['702000', '620200']);
    assert.equal(d.codigoActividad, '702000');
    assert.match(d.giro, /CONSULTORÍA DE GESTIÓN; ACTIVIDADES DE CONSULTORÍA DE INFORMÁTICA/);
  });
  test('G17 P · un giro repetido se cuenta una vez', () => assert.equal(validarDatos({ ...EMPRESA, actividades: ['620200', '620200'] }).datos.actividades.length, 1));
  test('G18 C · la glosa que mande el cliente se ignora: manda la del SII', () => {
    const d = validarDatos({ ...EMPRESA, actividades: [{ codigo: '620200', glosa: 'LO QUE YO QUIERA' }] }).datos;
    assert.doesNotMatch(d.giro, /LO QUE YO QUIERA/);
  });
  test('G19 C · más de 10 giros', () => {
    const muchos = ACTIVIDADES.slice(0, 11).map((a) => a.codigo);
    assert.match(errores({ ...EMPRESA, actividades: muchos }).actividades, /hasta 10/);
  });
  test('G20 C · un código inventado entre varios buenos', () => assert.match(errores({ ...EMPRESA, actividades: ['620200', '123456'] }).actividades, /123456/));
  test('G21 P · el ANEXO A lista los dos giros, cada uno con su código', () => {
    const d = validarDatos({ ...EMPRESA, actividades: ['702000', '620200'] }).datos;
    const texto = textoDelContrato(armarContrato({ ...d, folio: 'OV-2026-0001', fechaContrato: '2026-10-20', inicioVigencia: '2026-10-20', finVigencia: '2027-10-19' }));
    assert.match(texto, /Giros y códigos SII 702000 · ACTIVIDADES DE CONSULTORÍA DE GESTIÓN; 620200 · ACTIVIDADES DE CONSULTORÍA DE INFORMÁTICA/);
  });
  test('G22 P · con un solo giro, uno solo con su código', () => {
    const texto = textoDelContrato(contrato(EMPRESA));
    assert.match(texto, /Giros y códigos SII 620200 · /);
  });
});
