// ============================================================================
// OFICINA VIRTUAL · FASE 3 · LO QUE VE EL CLIENTE · 20-10-2026
// ----------------------------------------------------------------------------
// La parte pura de las pantallas públicas (node:test no lee JSX):
//   · el dominio simple-pyme.cl lleva a la landing; el del CRM, no
//   · CORS: solo se agrega el dominio público, por https
//   · el contrato que se LEE en la página (los celulares no muestran PDF) es
//     palabra por palabra el mismo del PDF que se acepta
//   · lo que el servidor le muestra al cliente no trae ni el id ni el token
//   · la landing no anuncia fecha límite ni promete lo que no se puede (RF-02)
// La revisión visual (Puppeteer, 1366 y 390 px, API interceptada) va aparte.
// ============================================================================
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { esDominioOficinaVirtual, esRutaPublicaOv } from '../../src/lib/ovDominio.js';
import { origenesOficinaVirtual } from '../../src/config/security.js';
import { armarContrato, textoDelContrato } from '../../src/lib/ovContrato.js';
import { cleanRut } from '../../src/lib/rut.js';
import { validarDatos, ESTADOS, ETIQUETA_ESTADO, pasoDelCliente, PASOS_VISIBLES, finDeVigencia } from '../../src/lib/ovSolicitud.js';
import { CONTENIDO_POR_DEFECTO } from '../../src/lib/ovContenido.js';
import { vistaPublica } from '../../src/services/ov/solicitudes.js';

describe('Dominio y rutas', () => {
  test('P01 P · simple-pyme.cl es el dominio de la venta', () => assert.equal(esDominioOficinaVirtual('simple-pyme.cl'), true));
  test('P02 P · con www también', () => assert.equal(esDominioOficinaVirtual('www.simple-pyme.cl'), true));
  test('P03 C · el dominio del CRM no', () => assert.equal(esDominioOficinaVirtual('vsv-contadores.vercel.app'), false));
  test('P04 C · un dominio que lo imita no', () => assert.equal(esDominioOficinaVirtual('simple-pyme.cl.evil.com'), false));
  test('P05 P · /oficina-virtual y sus pasos son públicas', () => {
    for (const r of ['/oficina-virtual', '/oficina-virtual/contratar', '/oficina-virtual/solicitud/abc']) assert.equal(esRutaPublicaOv(r), true, r);
  });
  test('P06 C · el módulo interno no es público', () => assert.equal(esRutaPublicaOv('/oficina-virtual-admin'), false));
  test('P07 P · CORS agrega el dominio con y sin www', () => assert.deepEqual(origenesOficinaVirtual('https://simple-pyme.cl'), ['https://simple-pyme.cl', 'https://www.simple-pyme.cl']));
  test('P08 C · CORS no agrega un dominio sin https', () => assert.deepEqual(origenesOficinaVirtual('http://simple-pyme.cl'), []));
  test('P09 C · CORS no agrega basura', () => assert.deepEqual(origenesOficinaVirtual('no es una url'), []));
});

describe('El contrato que se lee en la página es el del PDF', () => {
  const comoServidor = (entrada) => {
    const d = validarDatos(entrada).datos;
    return { ...d, folio: 'OV-2026-0001', fechaContrato: '2026-10-20', inicioVigencia: '2026-10-20', finVigencia: finDeVigencia('2026-10-20') };
  };
  // La pantalla recibe los RUT con puntos (vistaPublica) y los limpia (LecturaContrato.jsx).
  const comoPantalla = (d) => ({ ...d, rutEmpresa: cleanRut(d.rutEmpresa.replace(/(\d)(?=(\d{3})+-)/g, '$1.')), repRut: cleanRut(d.repRut.replace(/(\d)(?=(\d{3})+-)/g, '$1.')) });
  const EMPRESA = { tipoCliente: 'empresa', razonSocial: 'ALFA SPA', rutEmpresa: '76.123.456-0', repNombre: 'Ana Soto Díaz', repRut: '11.111.111-1', repDireccion: 'Los Aromos 12', repComuna: 'Ñuñoa', repCorreo: 'a@b.cl', repTelefono: '912345678', giro: 'Consultoría', codigoActividad: '620200', situacion: 'nueva', operacion: 'Consultoría; trabajo desde mi casa en Ñuñoa.' };
  const PERSONA = { ...EMPRESA, tipoCliente: 'persona', categoriaSii: 'primera', repNombre: 'Juan Pérez Rojas', repRut: '22.222.222-2' };
  for (const [i, [nombre, entrada]] of [['empresa', EMPRESA], ['persona natural', PERSONA]].entries()) {
    test(`P${10 + i} P · ${nombre}: mismo texto, palabra por palabra`, () => {
      const s = comoServidor(entrada);
      assert.equal(textoDelContrato(armarContrato(comoPantalla(s))), textoDelContrato(armarContrato(s)));
    });
  }
});

describe('Lo que el servidor le muestra al cliente', () => {
  const fila = {
    id: 'secreto-id', token_hash: 'h', token_enc: 'e', codigo: 'OV-2026-0001', estado: 'borrador_generado', correo: 'a@b.cl', monto: '53550',
    tipo_cliente: null, fecha_contrato: '2026-10-20', inicio_vigencia: '2026-10-20', fin_vigencia: '2027-10-19', contrato_version: 'OV-2026-10-20',
  };
  const v = vistaPublica(fila, { borrador: { sha256: 'x', version: 2, contrato_version: 'OV-2026-10-20', fecha_contrato: '2026-10-20' } });
  test('P12 C · no trae el id', () => assert.equal(v.id, undefined));
  test('P13 C · no trae el token ni su hash', () => { assert.equal(v.tokenHash, undefined); assert.equal(v.tokenEnc, undefined); assert.ok(!JSON.stringify(v).includes('secreto-id')); });
  test('P14 P · trae el paso que corresponde', () => assert.equal(v.paso, 'contrato'));
  test('P15 P · trae el borrador vigente para aceptar (su sha256)', () => assert.deepEqual([v.borrador.sha256, v.borrador.version], ['x', 2]));
  test('P16 P · el monto como número', () => assert.equal(v.monto, 53550));
  test('P17 P · sin datos todavía, «datos» es null (no inventa nada)', () => assert.equal(v.datos, null));
  test('P18 P · puede pedir la devolución en el borrador', () => assert.equal(v.puedeDevolucion, true));
  test('P19 P · el enlace de pago solo en el paso de pago', () => assert.equal(v.urlPago, null));
});

describe('Estados en pantalla', () => {
  test('P20 P · cada estado tiene su nombre para mostrar', () => { for (const e of ESTADOS) assert.ok(ETIQUETA_ESTADO[e], e); });
  test('P21 P · cada estado lleva a un paso conocido', () => {
    const pasos = new Set([...PASOS_VISIBLES.map((p) => p.id), 'entregado', 'devolucion', 'rechazada']);
    for (const e of ESTADOS) assert.ok(pasos.has(pasoDelCliente(e)), e);
  });
  test('P22 P · los pasos visibles son Pago → Datos → Contrato → Firma', () => assert.deepEqual(PASOS_VISIBLES.map((p) => p.nombre), ['Pago', 'Datos', 'Contrato', 'Firma']));
  test('P23 C · un estado desconocido vuelve al pago (no rompe la página)', () => assert.equal(pasoDelCliente('raro'), 'pago'));
});

describe('La landing (RF-02)', () => {
  const todo = JSON.stringify(CONTENIDO_POR_DEFECTO);
  test('P24 C · no anuncia una fecha límite de promoción', () => { assert.doesNotMatch(todo, /31-12-2026|31 de diciembre|hasta el \d/i); assert.doesNotMatch(todo, /\bpromo\b|\bpromoci[oó]n\b|por tiempo limitado/i); });
  test('P25 P · trae las 3 prestaciones', () => assert.equal(CONTENIDO_POR_DEFECTO.prestaciones.length, 3));
  test('P26 P · la patente es para SOLICITARLA, sin prometer la aprobación', () => {
    const p = CONTENIDO_POR_DEFECTO.prestaciones[2];
    assert.match(p.titulo, /solicitar la patente/); assert.match(p.texto, /depende del municipio/);
  });
  test('P27 P · trae exclusiones y preguntas frecuentes', () => { assert.ok(CONTENIDO_POR_DEFECTO.exclusiones.length >= 4); assert.ok(CONTENIDO_POR_DEFECTO.preguntas.length >= 6); });
  test('P28 C · no nombra a la competencia', () => assert.doesNotMatch(todo, /oficinavirtual\.cl/i));
  test('P29 C · no promete bodega, sala ni secretaria', () => assert.doesNotMatch(todo, /(?<!no )(incluye|con) (bodega|sala de reuniones|secretaria)/i));
  test('P30 C · no inventa datos que no se tienen (metro, oficina del SII)', () => { assert.equal(CONTENIDO_POR_DEFECTO.metro, ''); assert.equal(CONTENIDO_POR_DEFECTO.oficinaSii, ''); });
});
