// ============================================================================
// EL ENLACE DE PAGO DEL CORREO DE LA FACTURA · 31-10-2026
// ----------------------------------------------------------------------------
// Pedido de Felipe: el correo de la factura sale TAL CUAL, pero el enlace de
// pago ya no es el botón genérico de Flow (el cliente escribía el monto y el
// pago llegaba sin factura): es /pagar/<código>, que lleva a Flow con el saldo
// de ESA factura y deja el pago ligado a ella (sale «exacta» en la bandeja).
// Ver src/services/flow/enlaceFactura.js.
// ============================================================================
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { codigoDeCobro, cobroDeCodigo, urlPagoDeFactura } from '../../src/services/flow/enlaceFactura.js';
import { armarCorreoFactura, ENLACE_FLOW_GENERICO } from '../../src/components/facturacion/scripts/revisar para envios/mensajes_facturador_masivo.mjs';

const ID = '3f2a9c1e-7b4d-4e8a-9c0f-1a2b3c4d5e6f';
const OTRO = '3f2a9c1e-7b4d-4e8a-9c0f-1a2b3c4d5e70';
const CLAVE = 'clave-de-prueba-de-32-caracteres!';
const FACTURA = { folio: '1650', razonSocial: 'EMPRESA DE PRUEBA SPA', rut: '76123456-7', neto: 50000, bruto: 59500, planContable: 'Contabilidad Go' };

describe('El código del enlace', () => {
  test('E01 · ida y vuelta: el código devuelve el mismo cobro', () => {
    const c = codigoDeCobro(ID, CLAVE);
    assert.equal(c.length, 38);
    assert.match(c, /^[A-Za-z0-9_-]+$/);
    assert.equal(cobroDeCodigo(c, CLAVE), ID);
  });
  test('E02 · mayúsculas en el uuid dan el mismo código', () => {
    assert.equal(codigoDeCobro(ID.toUpperCase(), CLAVE), codigoDeCobro(ID, CLAVE));
  });
  test('E03 · siempre el mismo código para la misma factura (el correo reenviado lleva el mismo enlace)', () => {
    assert.equal(codigoDeCobro(ID, CLAVE), codigoDeCobro(ID, CLAVE));
    assert.notEqual(codigoDeCobro(ID, CLAVE), codigoDeCobro(OTRO, CLAVE));
  });
  test('C04 · cambiar el id para abrir otra factura no sirve: la firma no calza', () => {
    const c = codigoDeCobro(ID, CLAVE);
    const ajeno = codigoDeCobro(OTRO, CLAVE);
    assert.equal(cobroDeCodigo(ajeno.slice(0, 22) + c.slice(22), CLAVE), null);
  });
  test('C05 · un carácter cambiado en la firma lo invalida', () => {
    const c = codigoDeCobro(ID, CLAVE);
    const ultimo = c.at(-1) === 'A' ? 'B' : 'A';
    assert.equal(cobroDeCodigo(c.slice(0, -1) + ultimo, CLAVE), null);
  });
  test('C06 · firmado con otra clave no abre nada', () => {
    assert.equal(cobroDeCodigo(codigoDeCobro(ID, 'otra-clave'), CLAVE), null);
  });
  test('C07 · basura, vacío, cortado o con caracteres raros: null sin lanzar', () => {
    for (const x of [null, undefined, '', 'abc', '../../etc/passwd', ' '.repeat(38), codigoDeCobro(ID, CLAVE).slice(0, 37), `${codigoDeCobro(ID, CLAVE)}x`, "' OR 1=1 --".padEnd(38, 'a')]) {
      assert.equal(cobroDeCodigo(x, CLAVE), null, String(x));
    }
  });
  test('C08 · sin clave no se arma ni se lee ningún enlace', () => {
    assert.equal(codigoDeCobro(ID, ''), null);
    assert.equal(cobroDeCodigo(codigoDeCobro(ID, CLAVE), ''), null);
    assert.equal(urlPagoDeFactura(ID, { secreto: '' }), null);
  });
  test('C09 · un id que no es uuid no arma enlace', () => {
    assert.equal(codigoDeCobro('1650', CLAVE), null);
    assert.equal(urlPagoDeFactura('', { secreto: CLAVE }), null);
  });
  test('E10 · la dirección va al front, no al backend (sobrevive a una mudanza del servidor)', () => {
    const url = urlPagoDeFactura(ID, { base: 'https://vsv-contadores.vercel.app/', secreto: CLAVE });
    assert.equal(url, `https://vsv-contadores.vercel.app/pagar/${codigoDeCobro(ID, CLAVE)}`);
    assert.doesNotMatch(url, /railway|\/api\//);
  });
});

describe('El correo de la factura', () => {
  const ENLACE = urlPagoDeFactura(ID, { base: 'https://vsv-contadores.vercel.app', secreto: CLAVE });

  test('F01 · con enlace: lleva /pagar/… y ya no el botón genérico', () => {
    const { textoCorreo } = armarCorreoFactura({ ...FACTURA, enlacePago: ENLACE });
    assert.ok(textoCorreo.includes(`🌐 Pago en línea:\n${ENLACE}\n`));
    assert.ok(!textoCorreo.includes('btn.php'));
  });
  test('F02 · el correo sale TAL CUAL: solo cambia la línea del enlace', () => {
    const antes = armarCorreoFactura(FACTURA);
    const ahora = armarCorreoFactura({ ...FACTURA, enlacePago: ENLACE });
    assert.equal(ahora.asunto, antes.asunto);
    const a = antes.textoCorreo.split('\n');
    const b = ahora.textoCorreo.split('\n');
    assert.equal(a.length, b.length);
    const distintas = a.map((l, i) => [l, b[i]]).filter(([x, y]) => x !== y);
    assert.deepEqual(distintas, [[ENLACE_FLOW_GENERICO, ENLACE]]);
  });
  test('F03 · sin cobro en el sistema: el correo lleva el genérico, como antes', () => {
    const { textoCorreo } = armarCorreoFactura({ ...FACTURA, enlacePago: null });
    assert.ok(textoCorreo.includes(ENLACE_FLOW_GENERICO));
  });
  test('F04 · la factura ya pagada no lleva ningún enlace', () => {
    const { textoCorreo } = armarCorreoFactura({ ...FACTURA, pagada: true, enlacePago: ENLACE });
    assert.doesNotMatch(textoCorreo, /pagar\/|flow\.cl/);
  });
  test('F05 · los datos de transferencia siguen en el correo', () => {
    const { textoCorreo } = armarCorreoFactura({ ...FACTURA, enlacePago: ENLACE });
    assert.match(textoCorreo, /N° Cuenta: 70809538/);
    assert.match(textoCorreo, /RUT: 78\.306\.207-0/);
  });
});

describe('Cableado', () => {
  const fuente = (r) => readFile(new URL(`../../${r}`, import.meta.url), 'utf8');

  test('W01 · la ruta pública existe y no pide sesión', async () => {
    const rutas = await fuente('src/routes/flow.routes.js');
    assert.match(rutas, /router\.get\('\/pagar\/:codigo', pagarFactura\)/);
  });
  test('W02 · la página /pagar/:codigo es pública (fuera de las rutas privadas)', async () => {
    const app = await fuente('src/routes/App.jsx');
    const i = app.indexOf('path="/pagar/:codigo"');
    assert.ok(i > 0);
    assert.ok(i < app.indexOf('RUTAS PRIVADAS'));
  });
  test('W03 · el correo busca el cobro de la factura antes de armarse', async () => {
    const f = await fuente('src/components/facturacion/scripts/revisar para envios/mensajes_facturador_masivo.mjs');
    assert.match(f, /cobroDelCorreo\(folioStr, datos\)/);
    assert.match(f, /urlPagoDeFactura\(cobroId\)/);
  });
  test('W04 · el facturador manual y el masivo pasan el cobro al correo', async () => {
    assert.match(await fuente('src/components/facturacion/scripts/factura_manual.mjs'), /cobroId: cobro\?\.cobroId/);
    assert.match(await fuente('src/components/facturacion/scripts/factura_masiva.mjs'), /cobroId: f\.cobroId \|\| null,\s*\n\s*tipoDte: 33/);
  });
  test('W05 · {{enlace_pago}} del correo masivo usa el mismo enlace estable', async () => {
    assert.match(await fuente('src/controllers/correos.controllers.js'), /urlPagoDeFactura\(d\.cobroImpago\)/);
  });
  test('W06 · un pago ya recibido y sin aprobar no se vuelve a cobrar', async () => {
    const f = await fuente('src/services/flow/pagosFlow.js');
    assert.match(f, /estado = 'pagado' AND revision = 'por_revisar'/);
    assert.match(f, /estado: 'en_revision'/);
  });
});
