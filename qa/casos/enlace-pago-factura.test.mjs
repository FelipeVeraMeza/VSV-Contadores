// ============================================================================
// EL ENLACE DE FLOW EN LOS CORREOS QUE COBRAN · 31-10-2026
// ----------------------------------------------------------------------------
// Pedido de Felipe: el correo de la factura (y el recordatorio) sale TAL CUAL,
// pero en vez del botón genérico de Flow (el cliente escribía el monto y el
// pago llegaba sin factura) lleva un cobro creado con la API de Flow por el
// saldo de ESA factura, sin vencimiento. El pago nace ligado a la factura y
// sale «exacta» en «Pagos por aprobar».
// ============================================================================
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { armarCorreoFactura, ENLACE_FLOW_GENERICO, ponerEnlacePago } from '../../src/components/facturacion/scripts/revisar para envios/mensajes_facturador_masivo.mjs';
import { construirCorreoRecordatorio } from '../../src/components/facturacion/scripts/revisar para envios/recordatorio_pago.mjs';

const ID = '3f2a9c1e-7b4d-4e8a-9c0f-1a2b3c4d5e6f';
const FLOW = 'https://www.flow.cl/app/web/pay.php?token=TOKENDEPRUEBA123';
// Folio que NO existe en la base (30-11-2026): con '1650' —una factura real
// desde el 22-10— cobroDelCorreo encontraba el cobro real por folio y P01
// fallaba, aunque la prueba dice «sin red ni base».
const FACTURA = { folio: '9999650', razonSocial: 'EMPRESA DE PRUEBA SPA', rut: '76123456-7', neto: 50000, bruto: 59500, planContable: 'Contabilidad Go' };
const fuente = (r) => readFile(new URL(`../../${r}`, import.meta.url), 'utf8');

describe('El correo de la factura', () => {
  test('F01 · con enlace: lleva el de Flow de la factura y ya no el botón genérico', () => {
    const { textoCorreo } = armarCorreoFactura({ ...FACTURA, enlacePago: FLOW });
    assert.ok(textoCorreo.includes(`🌐 Pago en línea:\n${FLOW}\n`));
    assert.ok(!textoCorreo.includes('btn.php'));
  });
  test('F02 · el correo sale TAL CUAL: solo cambia la línea del enlace', () => {
    const antes = armarCorreoFactura(FACTURA);
    const ahora = armarCorreoFactura({ ...FACTURA, enlacePago: FLOW });
    assert.equal(ahora.asunto, antes.asunto);
    const a = antes.textoCorreo.split('\n');
    const b = ahora.textoCorreo.split('\n');
    assert.equal(a.length, b.length);
    assert.deepEqual(a.map((l, i) => [l, b[i]]).filter(([x, y]) => x !== y), [[ENLACE_FLOW_GENERICO, FLOW]]);
  });
  test('F03 · sin enlace (sin cobro o Flow caído): el genérico, como antes', () => {
    assert.ok(armarCorreoFactura({ ...FACTURA, enlacePago: null }).textoCorreo.includes(ENLACE_FLOW_GENERICO));
  });
  test('F04 · la factura ya pagada no lleva ningún enlace', () => {
    assert.doesNotMatch(armarCorreoFactura({ ...FACTURA, pagada: true, enlacePago: FLOW }).textoCorreo, /flow\.cl/);
  });
  test('F05 · los datos de transferencia siguen en el correo', () => {
    const { textoCorreo } = armarCorreoFactura({ ...FACTURA, enlacePago: FLOW });
    assert.match(textoCorreo, /N° Cuenta: 70809538/);
    assert.match(textoCorreo, /RUT: 78\.306\.207-0/);
  });
});

describe('ponerEnlacePago (sin red ni base: Flow simulado)', () => {
  test('P01 · pide a Flow el cobro de ESA factura, con el correo del destinatario', async () => {
    const pedidos = [];
    const crear = async (x) => { pedidos.push(x); return { enlace: FLOW, monto: 59500, reutilizado: false }; };
    const d = await ponerEnlacePago({ ...FACTURA, cobroId: ID }, 'cliente@empresa.cl', { crear });
    assert.equal(d.enlacePago, FLOW);
    assert.equal(pedidos.length, 1);
    assert.equal(pedidos[0].cobroId, ID);
    assert.equal(pedidos[0].correos, 'cliente@empresa.cl');
  });
  test('P02 · la factura pagada no llama a Flow', async () => {
    let llamadas = 0;
    const d = await ponerEnlacePago({ ...FACTURA, pagada: true, cobroId: ID }, 'a@b.cl', { crear: async () => { llamadas++; return null; } });
    assert.equal(llamadas, 0);
    assert.equal(d.enlacePago, undefined);
  });
  test('P03 · Flow no da enlace: queda null y el correo sale con el genérico', async () => {
    const d = await ponerEnlacePago({ ...FACTURA, cobroId: ID }, 'a@b.cl', { crear: async () => null });
    assert.equal(d.enlacePago, null);
    assert.ok(armarCorreoFactura(d).textoCorreo.includes(ENLACE_FLOW_GENERICO));
  });
  test('P04 · si ya trae enlace, no se crea otro', async () => {
    let llamadas = 0;
    const d = await ponerEnlacePago({ ...FACTURA, enlacePago: FLOW }, 'a@b.cl', { crear: async () => { llamadas++; } });
    assert.equal(llamadas, 0);
    assert.equal(d.enlacePago, FLOW);
  });
});

describe('El recordatorio de pago', () => {
  const DEST = { fechaLimite: '5 de noviembre', folio: '1650', monto: 59500, periodo: '2026-10' };
  test('R01 · lleva el enlace de Flow de su factura y no el genérico', () => {
    const { texto, html } = construirCorreoRecordatorio('EMPRESA DE PRUEBA SPA', { ...DEST, enlacePago: FLOW });
    assert.ok(texto.includes(FLOW));
    assert.ok(html.includes(FLOW));
    assert.ok(!texto.includes('btn.php'));
  });
  test('R02 · el recordatorio sale TAL CUAL: solo cambia la línea del enlace', () => {
    const a = construirCorreoRecordatorio('EMPRESA DE PRUEBA SPA', DEST);
    const b = construirCorreoRecordatorio('EMPRESA DE PRUEBA SPA', { ...DEST, enlacePago: FLOW });
    assert.equal(a.asunto, b.asunto);
    const la = a.texto.split('\n'); const lb = b.texto.split('\n');
    assert.deepEqual(la.map((l, i) => [l, lb[i]]).filter(([x, y]) => x !== y), [[ENLACE_FLOW_GENERICO, FLOW]]);
  });
  test('R03 · sin enlace: el genérico, como antes', () => {
    assert.ok(construirCorreoRecordatorio('X', DEST).texto.includes(ENLACE_FLOW_GENERICO));
  });
});

describe('Flow sin vencimiento', () => {
  test('V01 · el cobro del correo se crea sin timeout (Flow lo deja vigente para siempre)', async () => {
    const f = await fuente('src/services/flow/pagosFlow.js');
    assert.match(f, /const vigencia = sinVencimiento \? null :/);
    assert.match(f, /enlaceDeCobro\(\{ organizacionId: c\.organizacion_id, cobroId, email, sinVencimiento: true \}\)/);
    // flowApi no manda parámetros nulos: sin `timeout`.
    assert.match(await fuente('src/services/flow/flowApi.js'), /filter\(\(\[, v\]\) => v !== undefined && v !== null && v !== ''\)/);
  });
  test('V02 · se reutiliza el cobro vigente de la misma factura y monto, pero no uno de 15 días', async () => {
    const f = await fuente('src/services/flow/pagosFlow.js');
    assert.match(f, /\(vence_at IS NULL OR vence_at > now\(\) \+ interval '1 hour'\)/);
    assert.match(f, /\(\$6::boolean IS NOT TRUE OR vence_at IS NULL\)/);
  });
  test('V03 · pagó por Flow y falta aprobar: no se le crea otro enlace ni se le recuerda', async () => {
    assert.match(await fuente('src/services/flow/pagosFlow.js'), /if \(c\.pagado_sin_aprobar\) return null/);
    assert.match(await fuente('src/components/facturacion/scripts/revisar para envios/recordatorio_pago.mjs'), /ya pagó por Flow; falta aprobarlo/);
  });
  test('V04 · enlaceParaCorreo nunca lanza (el correo no se cae si Flow se cae)', async () => {
    const f = await fuente('src/services/flow/pagosFlow.js');
    const cuerpo = f.slice(f.indexOf('export async function enlaceParaCorreo'), f.indexOf('// La bandeja «Pagos por aprobar»'));
    assert.match(cuerpo, /\} catch \(e\) \{[\s\S]*return null/);
  });
});

describe('Todos los caminos', () => {
  test('W01 · TODO correo de factura pasa por ponerEnlacePago (manual, masivo, lote, reenvíos, robot por folios)', async () => {
    const f = await fuente('src/components/facturacion/scripts/revisar para envios/mensajes_facturador_masivo.mjs');
    const cuerpo = f.slice(f.indexOf('async function enviarCorreo('), f.indexOf('export async function enviarCorreoFacturaEnSesion'));
    assert.match(cuerpo, /await ponerEnlacePago\(datosFactura, datosExtraidos\.correo\);\s*\n\s*const \{ asunto, textoCorreo \} = armarCorreoFactura/);
    assert.equal((f.match(/armarCorreoFactura\(/g) || []).length, 2); // la definición y la llamada
    assert.equal((f.match(/await enviarCorreo\(/g) || []).length, 2); // en sesión y robot por folios
  });
  test('W02 · el facturador manual y el masivo pasan el cobro al correo', async () => {
    assert.match(await fuente('src/components/facturacion/scripts/factura_manual.mjs'), /cobroId: cobro\?\.cobroId/);
    assert.match(await fuente('src/components/facturacion/scripts/factura_masiva.mjs'), /cobroId: f\.cobroId \|\| null,\s*\n\s*tipoDte: 33/);
  });
  test('W03 · el lote del Cobro del Mes emite con la misma función del masivo (y su correo)', async () => {
    assert.match(await fuente('src/controllers/cobros.controllers.js'), /import \{ emitirLotePuppeteer[^}]*\} from '\.\.\/components\/facturacion\/scripts\/factura_masiva\.mjs'/);
    const m = await fuente('src/components/facturacion/scripts/factura_masiva.mjs');
    assert.match(m.slice(m.indexOf('export async function emitirLotePuppeteer')), /enviarCorreoFacturaEnSesion\(page, item\.folio, item\.datos\)/);
  });
  test('W04 · el recordatorio (botón y automático de los días 5/10/20) pide el enlace de su factura', async () => {
    const r = await fuente('src/components/facturacion/scripts/revisar para envios/recordatorio_pago.mjs');
    assert.match(r, /c\.id\s+AS "cobroId"/);
    assert.match(r, /enlaceParaCorreo\(\{ cobroId: dest\.cobroId, correos: dest\.correo \}\)/);
    assert.match(await fuente('src/utils/recordatoriosProgramados.js'), /enviarRecordatoriosPago/);
  });
  test('W05 · {{enlace_pago}} y el genérico pegado en una plantilla: enlace de Flow sin vencimiento', async () => {
    const c = await fuente('src/controllers/correos.controllers.js');
    assert.match(c, /email: d\.correos\[0\],\s*\n\s*sinVencimiento: true/);
    assert.match(c, /const conGenerico = Boolean\(d\.cobroImpago\) && d\.cuerpoFinal\.includes\(ENLACE_FLOW\)/);
  });
  // 21-12-2026: la Operación Renta SÍ tiene página intermedia (/pagar/:token,
  // PagarRenta.jsx): Flow anula los links antes del vencimiento y la página
  // crea otro. Las FACTURAS siguen con el de Flow directo (pedido de Felipe).
  test('W06 · la factura no usa página intermedia: el enlace es el de Flow directo (la única es la de la renta)', async () => {
    const app = await fuente('src/routes/App.jsx');
    assert.deepEqual(app.match(/path="[^"]*\/pagar\/[^"]*"/g), ['path="/pagar/:token"']);
    assert.match(app, /path="\/pagar\/:token" element={<PagarRenta \/>}/);
    assert.deepEqual((await fuente('src/routes/flow.routes.js')).match(/router\.\w+\('[^']*pagar[^']*'/g), null);
    assert.doesNotMatch(await fuente('src/services/flow/pagosFlow.js'), /\/pagar\//);
  });
});
