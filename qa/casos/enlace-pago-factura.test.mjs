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
import { armarCorreoFactura, ENLACE_FLOW_GENERICO, ponerEnlacePago } from '../../src/components/facturacion/scripts/revisar para envios/mensajes_facturador_masivo.mjs';
import { construirCorreoRecordatorio } from '../../src/components/facturacion/scripts/revisar para envios/recordatorio_pago.mjs';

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
  test('W03 · TODO correo de factura pasa por ponerEnlacePago (manual, masivo, lote, reenvíos, robot por folios)', async () => {
    const f = await fuente('src/components/facturacion/scripts/revisar para envios/mensajes_facturador_masivo.mjs');
    const cuerpo = f.slice(f.indexOf('async function enviarCorreo('), f.indexOf('export async function enviarCorreoFacturaEnSesion'));
    assert.match(cuerpo, /await ponerEnlacePago\(datosFactura\);\s*\n\s*const \{ asunto, textoCorreo \} = armarCorreoFactura/);
    // y nadie arma el correo de factura por fuera de enviarCorreo
    assert.equal((f.match(/armarCorreoFactura\(/g) || []).length, 2); // la definición y la llamada
    // los que mandan el correo de factura: todos por enviarCorreoFacturaEnSesion o enviarCorreo
    assert.equal((f.match(/await enviarCorreo\(/g) || []).length, 2);
  });
  test('W04 · el facturador manual y el masivo pasan el cobro al correo', async () => {
    assert.match(await fuente('src/components/facturacion/scripts/factura_manual.mjs'), /cobroId: cobro\?\.cobroId/);
    assert.match(await fuente('src/components/facturacion/scripts/factura_masiva.mjs'), /cobroId: f\.cobroId \|\| null,\s*\n\s*tipoDte: 33/);
  });
  test('W05 · {{enlace_pago}} del correo masivo usa el mismo enlace estable', async () => {
    assert.match(await fuente('src/controllers/correos.controllers.js'), /urlPagoDeFactura\(d\.cobroImpago\)/);
  });
  test('W07 · el lote del Cobro del Mes emite con la misma función del masivo (y su correo)', async () => {
    const c = await fuente('src/controllers/cobros.controllers.js');
    assert.match(c, /import \{ emitirLotePuppeteer[^}]*\} from '\.\.\/components\/facturacion\/scripts\/factura_masiva\.mjs'/);
    const m = await fuente('src/components/facturacion/scripts/factura_masiva.mjs');
    const lote = m.slice(m.indexOf('export async function emitirLotePuppeteer'));
    assert.match(lote, /enviarCorreoFacturaEnSesion\(page, item\.folio, item\.datos\)/);
  });
  test('W08 · el recordatorio (botón y automático de los días 5/10/20) lleva el enlace de su factura', async () => {
    const r = await fuente('src/components/facturacion/scripts/revisar para envios/recordatorio_pago.mjs');
    assert.match(r, /c\.id\s+AS "cobroId"/);
    assert.match(r, /enlacePago: urlPagoDeFactura\(dest\.cobroId\)/);
    assert.match(await fuente('src/utils/recordatoriosProgramados.js'), /enviarRecordatoriosPago/);
  });
  test('W09 · el botón del Cobro del Mes copia el enlace estable', async () => {
    assert.match(await fuente('src/controllers/flow.controllers.js'), /enlace: estable \|\| r\.enlace/);
  });
  test('W10 · una plantilla con el botón genérico pegado a mano sale con el enlace de la factura', async () => {
    const c = await fuente('src/controllers/correos.controllers.js');
    assert.match(c, /const conGenerico = Boolean\(d\.cobroImpago\) && d\.cuerpoFinal\.includes\(ENLACE_FLOW\)/);
    assert.match(c, /if \(conGenerico && url !== ENLACE_FLOW\) d\.cuerpoFinal = d\.cuerpoFinal\.split\(ENLACE_FLOW\)\.join\(url\)/);
  });
  test('W06 · un pago ya recibido y sin aprobar no se vuelve a cobrar', async () => {
    const f = await fuente('src/services/flow/pagosFlow.js');
    assert.match(f, /estado = 'pagado' AND revision = 'por_revisar'/);
    assert.match(f, /estado: 'en_revision'/);
  });
});

describe('El recordatorio de pago', () => {
  const ENLACE = urlPagoDeFactura(ID, { base: 'https://vsv-contadores.vercel.app', secreto: CLAVE });
  const DEST = { fechaLimite: '5 de noviembre', folio: '1650', monto: 59500, periodo: '2026-10' };

  test('R01 · lleva el enlace de su factura y no el genérico', () => {
    const { texto, html } = construirCorreoRecordatorio('EMPRESA DE PRUEBA SPA', { ...DEST, enlacePago: ENLACE });
    assert.ok(texto.includes(ENLACE));
    assert.ok(html.includes(ENLACE));
    assert.ok(!texto.includes('btn.php'));
  });
  test('R02 · el recordatorio sale TAL CUAL: solo cambia la línea del enlace', () => {
    const a = construirCorreoRecordatorio('EMPRESA DE PRUEBA SPA', DEST);
    const b = construirCorreoRecordatorio('EMPRESA DE PRUEBA SPA', { ...DEST, enlacePago: ENLACE });
    assert.equal(a.asunto, b.asunto);
    const la = a.texto.split('\n'); const lb = b.texto.split('\n');
    assert.deepEqual(la.map((l, i) => [l, lb[i]]).filter(([x, y]) => x !== y), [[ENLACE_FLOW_GENERICO, ENLACE]]);
  });
  test('R03 · sin enlace (sin clave): el genérico, como antes', () => {
    assert.ok(construirCorreoRecordatorio('X', DEST).texto.includes(ENLACE_FLOW_GENERICO));
  });
});

describe('ponerEnlacePago', () => {
  test('P01 · la factura pagada no busca ni pone enlace', async () => {
    const d = await ponerEnlacePago({ folio: '1650', pagada: true });
    assert.equal(d.enlacePago, undefined);
  });
  test('P02 · si ya trae enlace, no lo cambia', async () => {
    const d = await ponerEnlacePago({ folio: '1650', enlacePago: 'https://x/pagar/abc' });
    assert.equal(d.enlacePago, 'https://x/pagar/abc');
  });
  test('P03 · con el cobroId del robot y sin base de datos, arma el enlace igual', { timeout: 20000 }, async () => {
    const antes = process.env.ENLACE_PAGO_SECRET;
    process.env.ENLACE_PAGO_SECRET = CLAVE;
    try {
      const d = await ponerEnlacePago({ folio: '1650', cobroId: ID, rut: '76123456-7' });
      // Si hay base y el folio existe, manda el folio; si no, el cobroId del robot.
      assert.match(d.enlacePago, /\/pagar\/[A-Za-z0-9_-]{38}$/);
    } finally {
      if (antes === undefined) delete process.env.ENLACE_PAGO_SECRET; else process.env.ENLACE_PAGO_SECRET = antes;
    }
  });
});
