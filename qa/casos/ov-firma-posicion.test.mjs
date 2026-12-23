// ============================================================================
// OFICINA VIRTUAL · DÓNDE VAN LAS FIRMAS EN MIGRUP · 04-11-2026
// ----------------------------------------------------------------------------
// Sin base ni red. Lee contratos REALES generados con generarContratoPdf: la
// línea de firma sube o baja según el largo del contrato, por eso no hay
// coordenadas fijas. Los números de referencia salen de lo medido el 28-10 en
// PRUEBA-2026-0594: Matías X≈120, cliente X≈382, Y = base del nombre + 15.
// ============================================================================
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { generarContratoPdf } from '../../src/services/ov/contratoPdf.js';
import { validarDatos, nombrePropio } from '../../src/lib/ovSolicitud.js';
import { actividadPorCodigo } from '../../src/lib/actividadesSii.js';
import {
  ALTO_SELLO, ANCHO_SELLO, posicionFirmas, nombreDocumento, separarNombre, rutParaMigrup,
} from '../../src/lib/ovFirmasMigrup.js';
import { leerUltimaPagina } from '../../src/services/migrup/leerPdf.js';
import { DATOS_EMPRESA, DATOS_PERSONA, RUT_REP } from '../ovArnes.mjs';

const REPRESENTANTE = 'MATÍAS IGNACIO OLIVOS BUSTAMANTE';
const fechas = { folio: 'OV-2026-0001', fechaContrato: '2026-11-04', inicioVigencia: '2026-11-04', finVigencia: '2027-11-03' };
const datos = (base) => {
  const v = validarDatos(base);
  assert.ok(v.ok, JSON.stringify(v.errores));
  return { ...v.datos, ...fechas };
};
const leer = async (d) => leerUltimaPagina((await generarContratoPdf(d)).pdf);
const medir = (pagina, nombreCliente) => posicionFirmas({ ...pagina, representante: REPRESENTANTE, cliente: nombreCliente });

describe('posicionFirmas con contratos reales', () => {
  test('M01 empresa: cada recuadro en su columna y sobre su línea', async () => {
    const d = datos(DATOS_EMPRESA);
    const p = await leer(d);
    const r = medir(p, d.repNombre);
    assert.equal(r.pagina, p.paginas);
    // 05-11-2026: con el ancho real del recuadro (137 pt) el centro cae en el de
    // la línea: Matías X≈107, cliente X≈369 (antes 120/382, corridos a la derecha).
    assert.ok(Math.abs(r.simplePyme.x - 107) < 6, `X de Matías: ${r.simplePyme.x}`);
    assert.ok(Math.abs(r.cliente.x - 369) < 6, `X del cliente: ${r.cliente.x}`);
    const centroLinea = (x) => x + ANCHO_SELLO / 2;
    assert.ok(Math.abs(centroLinea(r.simplePyme.x) - (64 + 222 / 2)) < 3, 'Matías centrado en su línea');
    assert.ok(Math.abs(centroLinea(r.cliente.x) - (64 + 262 + 222 / 2)) < 3, 'cliente centrado en su línea');
    assert.equal(r.simplePyme.y, r.cliente.y);
    assert.equal(r.simplePyme.y, Math.round(r.baseNombre + 15));
  });
  test('M02 persona natural: una columna derecha más corta, misma altura', async () => {
    const d = datos(DATOS_PERSONA('segunda'));
    const r = medir(await leer(d), d.repNombre);
    assert.equal(r.simplePyme.y, r.cliente.y);
    assert.ok(r.cliente.x > 306, 'el cliente va a la derecha');
  });
  test('M03 cabe el sello sobre la línea: no pisa el texto de arriba (D4)', async () => {
    for (const base of [DATOS_EMPRESA, DATOS_PERSONA('segunda')]) {
      const d = datos(base);
      const r = medir(await leer(d), d.repNombre);
      assert.ok(r.holgura >= 0, `el sello de ${ALTO_SELLO} pt pisa el texto por ${-r.holgura} pt`);
    }
  });
  test('M04 contratos de distinto largo: siempre en la última página y dentro de ella', async () => {
    const varios = [1, 2, 4, 8].map((n) => {
      const actividades = ['620200', '702000', '691100', '692000', '631100', '702000', '731001', '749009']
        .slice(0, n).map(actividadPorCodigo).filter(Boolean);
      return { ...datos(DATOS_EMPRESA), actividades, repDireccion: 'Avenida muy larga '.repeat(n) };
    });
    const paginas = new Set();
    for (const d of varios) {
      const p = await leer(d);
      const r = medir(p, d.repNombre);
      paginas.add(p.paginas);
      assert.equal(r.pagina, p.paginas);
      assert.ok(r.cliente.y > 40 && r.cliente.y + ALTO_SELLO < p.alto - 60, `fuera de la página: ${r.cliente.y}`);
      assert.ok(r.holgura >= 0, `pisa el texto por ${-r.holgura} pt (${p.paginas} páginas)`);
    }
    assert.ok(paginas.size >= 1);
  });
  test('M05 un nombre largo que se parte en dos líneas se reconoce igual', async () => {
    const repNombre = 'Juana Antonia de las Mercedes Prueba Fernández de la Fuente Soto';
    const d = datos({ ...DATOS_EMPRESA, repNombre });
    const r = medir(await leer(d), d.repNombre);
    assert.equal(r.simplePyme.y, r.cliente.y);
  });
  test('M06 un nombre con tildes y minúsculas calza igual', async () => {
    const d = datos({ ...DATOS_EMPRESA, repNombre: 'María José Ñáñez Ríos' });
    const r = medir(await leer(d), 'MARIA JOSE NANEZ RIOS');
    assert.ok(r.cliente.x > 306);
  });
  test('M07 si falta el nombre de Simple Pyme: error, no adivina', async () => {
    const d = datos(DATOS_EMPRESA);
    const p = await leer(d);
    assert.throws(() => posicionFirmas({ ...p, representante: 'OTRA PERSONA', cliente: d.repNombre }), /no aparece/i);
  });
  test('M08 si el cliente no está en la fila de firmas: error, no adivina', async () => {
    const d = datos(DATOS_EMPRESA);
    const p = await leer(d);
    assert.throws(() => medir(p, 'PEDRO PICAPIEDRA'), /no aparece/i);
  });
  test('M09 un PDF sin firmas: error', async () => {
    assert.throws(() => posicionFirmas({ paginas: 1, alto: 792, ancho: 612, items: [{ str: 'Hola', x: 10, y: 10, ancho: 10 }], representante: REPRESENTANTE, cliente: 'X' }), /no aparece/i);
  });
  test('M10 leerUltimaPagina rechaza lo que no es PDF', async () => {
    await assert.rejects(leerUltimaPagina(Buffer.from('no soy un pdf')));
  });
  test('M11 el nombre del cliente en otra línea que no es la de firmas no engaña', () => {
    const items = [
      { str: 'MATÍAS IGNACIO OLIVOS BUSTAMANTE', x: 100, y: 500, ancho: 150 },
      { str: 'JUANA SOTO', x: 400, y: 700, ancho: 60 },
    ];
    assert.throws(() => posicionFirmas({ paginas: 6, alto: 792, ancho: 612, items, representante: REPRESENTANTE, cliente: 'Juana Soto' }), /no aparece/i);
  });
});

describe('Datos para MiGrup', () => {
  test('M20 el nombre del documento nunca pasa de 20 caracteres (límite de MiGrup)', () => {
    assert.equal(nombreDocumento('OV-2026-0594'), 'OV-2026-0594.pdf');
    assert.equal(nombreDocumento('PRUEBA-2026-0594'), 'PRUEBA-2026-0594.pdf');
    const largo = nombreDocumento('PRUEBA-2026-123456789');
    assert.ok(largo.length <= 20, largo);
    assert.match(largo, /123456789\.pdf$/);
  });
  test('M21 nombres y apellidos', () => {
    assert.deepEqual(separarNombre('Juana Prueba Soto'), { nombres: 'JUANA', paterno: 'PRUEBA', materno: 'SOTO' });
    assert.deepEqual(separarNombre('Juana Antonia Prueba Soto'), { nombres: 'JUANA ANTONIA', paterno: 'PRUEBA', materno: 'SOTO' });
    assert.deepEqual(separarNombre('  Juana   Soto '), { nombres: 'JUANA', paterno: 'SOTO', materno: '' });
  });
  test('M22 apellidos con partícula quedan enteros', () => {
    assert.deepEqual(separarNombre('Ana María de la Fuente Soto'), { nombres: 'ANA MARÍA', paterno: 'DE LA FUENTE', materno: 'SOTO' });
    assert.deepEqual(separarNombre('Pedro Del Río'), { nombres: 'PEDRO', paterno: 'DEL RÍO', materno: '' });
  });
  test('M23 un nombre sin apellido no se puede enviar: error', () => {
    assert.throws(() => separarNombre('Juana'), /apellido/i);
    assert.throws(() => separarNombre(''), /apellido/i);
  });
  test('M24 el RUT va sin puntos ni dígito verificador, y el dígito aparte', () => {
    const [cuerpo, dv] = RUT_REP.split('-');
    assert.deepEqual(rutParaMigrup(RUT_REP), { rut: cuerpo, digitoVerificador: dv });
    const conPuntos = `${cuerpo.slice(0, 2)}.${cuerpo.slice(2, 5)}.${cuerpo.slice(5)}-${dv}`;
    assert.deepEqual(rutParaMigrup(conPuntos), { rut: cuerpo, digitoVerificador: dv });
  });
  test('M25 un RUT inválido: error', () => {
    assert.throws(() => rutParaMigrup('12345678-0'), /RUT/);
    assert.throws(() => rutParaMigrup(''), /RUT/);
  });
});

describe('El nombre del representante (05-11-2026)', () => {
  test('M20 todo en minúsculas o todo en mayúsculas: mayúscula inicial, partículas en minúscula', () => {
    assert.equal(nombrePropio('felipe vera'), 'Felipe Vera');
    assert.equal(nombrePropio('FELIPE VERA MEZA'), 'Felipe Vera Meza');
    assert.equal(nombrePropio('maría josé de la fuente'), 'María José de la Fuente');
    assert.equal(nombrePropio('JUAN PABLO DEL RÍO'), 'Juan Pablo del Río');
    assert.equal(nombrePropio("ana-maría o'higgins"), "Ana-María O'Higgins");
  });
  test('M21 mezclado: se respeta como lo escribió el cliente', () => {
    assert.equal(nombrePropio('Felipe McKay'), 'Felipe McKay');
    assert.equal(nombrePropio('José ÑUÑEZ'), 'José ÑUÑEZ');
  });
  test('M22 el formulario lo aplica: el contrato sale con «Felipe Vera»', () => {
    const v = validarDatos({ ...DATOS_EMPRESA, repNombre: 'felipe vera' });
    assert.ok(v.ok, JSON.stringify(v.errores));
    assert.equal(v.datos.repNombre, 'Felipe Vera');
    const p = validarDatos({ ...DATOS_PERSONA('segunda'), repNombre: 'JUAN PRUEBA ROJAS' });
    assert.equal(p.datos.razonSocial, 'Juan Prueba Rojas', 'persona natural: la razón social es su nombre');
  });
});

// 02-12-2026 · pedido del equipo: «que el documento tenga la razón social de
// nuestro cliente; cuando necesito descargarlo me cuesta encontrarlo en MiGrup».
describe('Nombre del contrato con el cliente', async () => {
  const { nombreDocumentoMigrup, nombreArchivoContrato, nombreDelCliente, nombreDelClienteFila, disposicionPdf } = await import('../../src/lib/ovNombreArchivo.js');
  test('M40 en MiGrup lleva el cliente y el número, en 20 caracteres', () => {
    const casos = {
      'TRANSPORTES MPC SPA': 'TRANSP MPC 0594.pdf',
      'MR. PASTA SPA': 'MR PASTA 0594.pdf',
      'COMERCIALIZADORA INSUMOSUR LIMITADA': 'INSUMOSUR 0594.pdf',
      'INVERSIONES PEÑALOLÉN Y CIA LTDA': 'PENALOLEN 0594.pdf',
      'R&R SERVICIOS S.P.A.': 'R Y R SERV 0594.pdf',
      'ASOCIACIÓN SEMBRANDO UN SUEÑO': 'SEMBRANDO 0594.pdf',
    };
    for (const [cliente, esperado] of Object.entries(casos)) {
      const n = nombreDocumento('OV-2026-0594', cliente);
      assert.equal(n, esperado, cliente);
      assert.ok(n.length <= 20, n);
      assert.match(n, /^[A-Z0-9 ]+\.pdf$/, 'sin tildes ni signos: MiGrup busca por nombre exacto');
    }
  });
  test('M41 persona natural: apellido + inicial', () => {
    assert.equal(nombreDocumento('OV-2026-0594', 'MARIA TERESA CASTRO NUÑEZ', { persona: true }), 'CASTRO M 0594.pdf');
  });
  test('M42 una prueba lleva P y sin cliente queda como antes', () => {
    assert.equal(nombreDocumento('PRUEBA-2026-0594', 'TRANSPORTES MPC SPA'), 'TRANSP MPC P0594.pdf');
    assert.equal(nombreDocumento('OV-2026-0594', ''), 'OV-2026-0594.pdf');
    assert.equal(nombreDocumentoMigrup('OV-2026-0594'), 'OV-2026-0594.pdf');
  });
  test('M43 dos contratos del mismo cliente no se llaman igual (el robot busca por nombre exacto)', () => {
    assert.notEqual(nombreDocumento('OV-2026-0594', 'TRANSPORTES MPC SPA'), nombreDocumento('OV-2026-0601', 'TRANSPORTES MPC SPA'));
  });
  test('M44 descargas y adjuntos: cliente primero, código y etapa', () => {
    assert.equal(nombreArchivoContrato({ codigo: 'OV-2026-0594', cliente: 'TRANSPORTES MPC SPA', etapa: 'firmado' }),
      'TRANSPORTES MPC SPA - Contrato oficina virtual OV-2026-0594 (firmado).pdf');
    assert.equal(nombreArchivoContrato({ codigo: 'OV-2026-0594' }), 'Contrato oficina virtual OV-2026-0594.pdf');
    assert.equal(nombreArchivoContrato({ codigo: 'OV-1', cliente: 'A/B: "C"' }), 'A B C - Contrato oficina virtual OV-1.pdf');
  });
  test('M45 quién es el cliente: razón social, o el nombre si es persona', () => {
    assert.equal(nombreDelCliente({ tipoCliente: 'empresa', razonSocial: 'X SPA', repNombre: 'Ana' }), 'X SPA');
    assert.equal(nombreDelCliente({ tipoCliente: 'persona', razonSocial: 'IGNORADA', repNombre: 'Ana Soto' }), 'Ana Soto');
    assert.equal(nombreDelClienteFila({ tipo_cliente: 'empresa', razon_social: 'X SPA' }), 'X SPA');
  });
  test('M46 la cabecera lleva las tildes en UTF-8 y un respaldo sin tildes', () => {
    const h = disposicionPdf('PEÑALOLÉN - Contrato.pdf');
    assert.match(h, /^inline; filename="PENALOLEN - Contrato\.pdf"; filename\*=UTF-8''PE%C3%91ALOL%C3%89N/);
  });
});

// «OFV-» + RAZÓN SOCIAL COMPLETA (22-12-2026, Felipe): en MiGrup se ve de quién es.
test('N10 «OFV-» + razón social completa + número', async () => {
  const { nombreOfvMigrup, esNombreOfvDe, LARGO_MAX_OFV } = await import('../../src/lib/ovNombreArchivo.js');
  const casos = {
    'FERNANDO FERRUZOLA CONSTRUCCIONES SPA': 'OFV-FERNANDO FERRUZOLA CONSTRUCCIONES SPA 2837.pdf',
    'INGENIERÍA Y CONSTRUCCIÓN ANDES SpA': 'OFV-INGENIERÍA Y CONSTRUCCIÓN ANDES SPA 2837.pdf',
    'MR. PASTA SPA': 'OFV-MR. PASTA SPA 2837.pdf',
    'R&R PEÑALOLÉN S.P.A.': 'OFV-R&R PEÑALOLÉN S.P.A. 2837.pdf',
    'Bim computacion servicios integrales limitada': 'OFV-BIM COMPUTACION SERVICIOS INTEGRALES LIMITADA 2837.pdf',
    'A/B: "C"\n*?<>|': 'OFV-A B C 2837.pdf',
  };
  for (const [cliente, esperado] of Object.entries(casos)) {
    const n = nombreOfvMigrup('OV-2026-2837', cliente);
    assert.equal(n, esperado);
    assert.ok(esNombreOfvDe('OV-2026-2837', n));
    assert.ok(!esNombreOfvDe('OV-2026-0837', n) && !esNombreOfvDe('OV-2026-28370', n));
  }
  // La más larga de la oficina (69 letras) entra entera, también corregida.
  const larga = 'SERVICIOS PROFESIONALES DE ASESORÍA COMERCIAL PRUEBA PRUEBAS E.I.R.L.';
  assert.equal(nombreOfvMigrup('OV-2026-2648', larga, { version: 2 }), `OFV-${larga} 2648B.pdf`);
  // Solo una mucho más larga se corta, por palabra entera y sin perder el número.
  const n = nombreOfvMigrup('OV-2026-2837', 'PALABRA '.repeat(20));
  assert.ok(n.length <= LARGO_MAX_OFV); assert.match(n, /^OFV-(PALABRA )+2837\.pdf$/);
  assert.ok(nombreOfvMigrup('OV-2026-2837', 'X'.repeat(200)).length <= LARGO_MAX_OFV);
  // Corregido: una letra por versión, y sigue siendo del mismo contrato.
  const v2 = nombreOfvMigrup('OV-2026-2837', 'TRANSPORTES MPC SPA', { version: 2 });
  assert.equal(v2, 'OFV-TRANSPORTES MPC SPA 2837B.pdf'); assert.ok(esNombreOfvDe('OV-2026-2837', v2));
  // Persona natural: su nombre completo. Sin cliente: solo el número. Prueba: «P».
  assert.equal(nombreOfvMigrup('OV-2026-2837', 'Maria Teresa Castro Nuñez'), 'OFV-MARIA TERESA CASTRO NUÑEZ 2837.pdf');
  assert.equal(nombreOfvMigrup('OV-2026-2837', ''), 'OFV-2837.pdf');
  assert.match(nombreOfvMigrup('PRUEBA-2026-0601', 'TRANSPORTES MPC SPA'), / P0601\.pdf$/);
  // Una renovación del mismo cliente no se llama igual.
  assert.notEqual(nombreOfvMigrup('OV-2026-2837', 'MR. PASTA SPA'), nombreOfvMigrup('OV-2027-9120', 'MR. PASTA SPA'));
  // Los abreviados que ya están en MiGrup se siguen reconociendo.
  for (const viejo of ['OFV-FERNAND 2837.pdf', 'OFV-Y 2837.pdf', 'OFV-PROFES 2837B.pdf']) assert.ok(esNombreOfvDe('OV-2026-2837', viejo), viejo);
});
