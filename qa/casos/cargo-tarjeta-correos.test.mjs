// ============================================================================
// LA TARJETA EN LOS CORREOS DE COBRANZA · 23-12-2026
// ----------------------------------------------------------------------------
// Punto 92: con el cobro automático apagado, la factura, el recordatorio y el
// aviso de suspensión salen IDÉNTICOS a como salían antes. Se comparan letra por
// letra con una foto sacada antes del cambio (qa/generar-foto-correos-cobranza.mjs).
// Puntos 01, 22 y 37: con el cobro prendido, qué se agrega y dónde. El pago de
// siempre no cambia nunca: registrar la tarjeta no paga la factura (23-12-2026).
// Sin base, sin red y sin correo.
// ============================================================================
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fotoCorreos } from '../fotoCorreosCobranza.mjs';
import { TEXTO_AUTORIZACION, textoCargoProgramado, frenoPorTarjeta, puedeOfrecerse } from '../../src/lib/cargoTarjeta.js';

const FOTO = JSON.parse(await readFile(new URL('../fixtures/correos-cobranza-sin-tarjeta.json', import.meta.url), 'utf8'));
const { ponerEnlacePago, armarCorreoFactura, htmlCorreoFactura, ENLACE_FLOW_GENERICO } = await import('../../src/components/facturacion/scripts/revisar para envios/mensajes_facturador_masivo.mjs');
const ENLACE = 'https://simple-pyme.cl/octopus/tarjeta/ABC123';
const OFRECER = { inscrita: false, enlace: ENLACE };
const INSCRITA = { inscrita: true, ultimos: '4242', dia: '2027-01-03', miTarjeta: 'https://simple-pyme.cl/octopus/mi-tarjeta/XYZ' };
const FACTURA = { folio: '1721', razonSocial: 'CLIENTE QA SPA', neto: '60500', planContable: 'Plan Pyme', cobroId: '11111111-1111-4111-8111-111111111111' };

describe('92 · Apagado: idénticos a los de antes', () => {
  test('factura, recordatorio y suspensión, letra por letra', async () => {
    assert.deepEqual(JSON.parse(JSON.stringify(await fotoCorreos())), FOTO);
  });
  test('también si la tarjeta viene en null (lo que responde tarjetaParaCorreo apagado)', async () => {
    assert.deepEqual(JSON.parse(JSON.stringify(await fotoCorreos({ tarjeta: null }))), FOTO);
  });
  test('el HTML de la factura es el de siempre', () => {
    assert.equal(htmlCorreoFactura('Hola\nchao', {}), `<div style="font-family: Arial, sans-serif; color: #333; line-height: 1.5;">
                    Hola<br>chao
                    <br><br>
                    <img src="cid:firma_mati" style="width: 200px; height: auto;">
                   </div>`);
  });
  test('apagado se sigue creando el enlace de Flow de la factura', async () => {
    let creados = 0;
    const d = await ponerEnlacePago({ ...FACTURA, folio: null }, 'a@b.cl', { tarjeta: async () => null, crear: async () => { creados++; return { enlace: 'https://flow/x', monto: 1 }; } });
    assert.equal(creados, 1); assert.equal(d.enlacePago, 'https://flow/x');
  });
});

describe('01 · Registrar la tarjeta, para quien no la tiene', () => {
  test('la factura mantiene su pago en línea y agrega el enlace con lo que autoriza debajo', () => {
    const { textoCorreo } = armarCorreoFactura({ ...FACTURA, enlacePago: 'https://www.flow.cl/x', tarjeta: OFRECER });
    assert.ok(textoCorreo.includes('🌐 Pago en línea:\nhttps://www.flow.cl/x'));
    assert.ok(textoCorreo.includes(`💳 Registrar una tarjeta para sus próximos pagos:\n${ENLACE}\n${TEXTO_AUTORIZACION}`));
    const html = htmlCorreoFactura(textoCorreo, { tarjeta: OFRECER });
    assert.match(html, new RegExp(`<a href="${ENLACE}"[^>]*>Registrar una tarjeta para sus próximos pagos</a>`));
    assert.equal(html.split(TEXTO_AUTORIZACION).length, 2, 'el aviso, una vez');
  });
  test('el enlace de pago de la factura se crea igual', async () => {
    let creados = 0;
    const d = await ponerEnlacePago({ ...FACTURA, folio: null }, 'a@b.cl', { tarjeta: async () => OFRECER, crear: async () => { creados++; return { enlace: 'https://flow/x', monto: 1 }; } });
    assert.equal(creados, 1); assert.equal(d.enlacePago, 'https://flow/x'); assert.equal(d.tarjeta, OFRECER);
  });
  test('recordatorio y suspensión: el botón de pago es el de siempre y el enlace va debajo', async () => {
    const f = await fotoCorreos({ tarjeta: OFRECER });
    for (const x of [f.recordatorio, f.suspension]) {
      assert.match(x.html, /<a href="https:\/\/www\.flow\.cl[^>]*>Realizar pago en línea<\/a>/);
      assert.match(x.html, new RegExp(`<a href="${ENLACE}"[^>]*>Registrar una tarjeta para sus próximos pagos</a>`));
      assert.ok(x.html.includes(TEXTO_AUTORIZACION)); assert.ok(x.texto.includes(`Registrar una tarjeta para sus próximos pagos:\n${ENLACE}\n${TEXTO_AUTORIZACION}`));
    }
  });
  test('una factura ya pagada no lleva nada de la tarjeta', async () => {
    assert.deepEqual(JSON.parse(JSON.stringify((await fotoCorreos({ tarjeta: OFRECER })).facturaPagada)), FOTO.facturaPagada);
  });
});

describe('37 y 22 · El aviso del cargo para quien ya la tiene', () => {
  test('dice el día, los 4 números y que da igual el feriado; el enlace para pagar antes sigue', () => {
    const { textoCorreo } = armarCorreoFactura({ ...FACTURA, tarjeta: INSCRITA });
    assert.ok(textoCorreo.includes('Si no la pagan antes, el 3 de enero se cargará a la tarjeta terminada en 4242, aunque sea feriado o fin de semana.'));
    assert.ok(textoCorreo.includes(ENLACE_FLOW_GENERICO)); assert.ok(textoCorreo.includes(INSCRITA.miTarjeta));
    assert.ok(!textoCorreo.includes(TEXTO_AUTORIZACION));
  });
  test('sin cargo por venir no se promete ninguno', () => {
    const { textoCorreo } = armarCorreoFactura({ ...FACTURA, tarjeta: { ...INSCRITA, dia: null } });
    assert.doesNotMatch(textoCorreo, /se cargará/); assert.ok(textoCorreo.includes(INSCRITA.miTarjeta));
  });
});

describe('Las reglas detrás', () => {
  const base = (x = {}) => ({ estado: 'PENDIENTE_PAGO', folio: '1', saldo: 71995, referencia: 71995, vence: '2026-12-05', periodo: '2026-11',
    tarjeta: { estado: 'inscrita', ultimos: '4242' }, solicitud: { id: 'p', monto: 71995, dia: '2026-12-03' }, intentos: [], ...x });
  test('con el cobro pedido no se le recuerda; sin pedido, como a cualquiera', () => {
    assert.equal(frenoPorTarjeta(base(), '2026-12-01'), 'se carga a su tarjeta ···4242 el 03-12-2026');
    assert.equal(frenoPorTarjeta(base({ solicitud: null }), '2026-12-01'), null);
  });
  test('C · un pedido que no va a pasar no frena la cobranza', () => {
    for (const x of [{ saldo: 260000 }, { saldo: 50000 }, { pagoSinLigar: { monto: 1 } }]) assert.equal(frenoPorTarjeta(base(x), '2026-12-01'), null, JSON.stringify(x));
  });
  test('un cargo sin confirmar frena el recordatorio: quizá ya se cobró', () => {
    assert.match(frenoPorTarjeta(base({ intentos: [{ intento: 1, estado: 'dudoso', dia: '2026-12-03' }] }), '2026-12-04'), /sin confirmar/);
  });
  test('ofrecer: solo si el cargo puede pasar', () => {
    const sin = (x) => base({ tarjeta: { estado: null }, ...x });
    assert.equal(puedeOfrecerse(sin()), true);
    for (const x of [{ saldo: 250001 }, { saldo: 349 }, { puntual: true }, { estado: 'PAGADA' }, { folio: '' }, { tarjeta: { estado: 'inscrita' } }]) assert.equal(puedeOfrecerse(sin(x)), false, JSON.stringify(x));
  });
  test('el texto del cargo sin los 4 números no deja un hueco', () => {
    assert.equal(textoCargoProgramado({ dia: '2027-01-03' }), 'Si no la pagan antes, el 3 de enero se cargará a la tarjeta registrada, aunque sea feriado o fin de semana.');
  });
});
