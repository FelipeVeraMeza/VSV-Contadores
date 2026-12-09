// ============================================================================
// RECORDATORIO DE PAGO: FECHA LÍMITE POR FACTURA Y ENLACES DE FLOW VIVOS · 23-11-2026
// ----------------------------------------------------------------------------
// Auditoría del Cobro del Mes (23-11-2026):
//   · El 18-11 y el 20-11 salieron 59 recordatorios que pedían pagar «a más
//     tardar el 5 de octubre» (o septiembre), incluso a facturas de octubre: la
//     fecha se calculaba UNA vez, con el periodo del primer destinatario.
//   · 71 de 76 enlaces de Flow que la base daba por vigentes estaban ANULADOS en
//     Flow, también los creados «sin vencimiento». Los recordatorios los seguían
//     reutilizando; GYF COSMETIC abrió el de la factura 1709 y no pudo pagar.
//   · La pantalla anotaba «correo» en el seguimiento antes de que saliera nada.
//
// Sin red, sin base y sin correo: funciones puras y la forma del código.
// ============================================================================
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fechaLimiteDe, DIAS_PLAZO_VENCIDA, construirCorreoRecordatorio } from '../../src/components/facturacion/scripts/revisar para envios/recordatorio_pago.mjs';
import { decidirReuso } from '../../src/services/flow/pagosFlow.js';

const fuente = (r) => readFile(new URL(`../../${r}`, import.meta.url), 'utf8');
const HOY = '2026-11-23';

describe('La fecha límite va por factura', () => {
  test('L01 · factura en plazo: su vencimiento real, sin decir que venció', () => {
    assert.deepEqual(fechaLimiteDe({ vence: '2026-12-05', periodo: '2026-11' }, HOY), { texto: '5 de diciembre', vencidaEl: null });
  });
  test('L02 · factura vencida: dice cuándo venció y da un plazo nuevo desde hoy', () => {
    assert.equal(DIAS_PLAZO_VENCIDA, 5);
    assert.deepEqual(fechaLimiteDe({ vence: '2026-11-05', periodo: '2026-10' }, HOY), { texto: '28 de noviembre', vencidaEl: '5 de noviembre' });
  });
  test('L03 · EL CASO DEL 18-11: una tanda con septiembre y octubre ya NO comparte la fecha del primero', () => {
    // Orden alfabético real: SUHOUSE septiembre (1495) quedaba primero y todos recibían «5 de octubre».
    const tanda = [
      { folio: '1495', vence: '2026-10-05', periodo: '2026-09' },
      { folio: '1704', vence: '2026-11-05', periodo: '2026-10' },
      { folio: '1720', vence: '2026-12-05', periodo: '2026-11' },
    ];
    const r = tanda.map((d) => fechaLimiteDe(d, HOY));
    assert.equal(r[0].vencidaEl, '5 de octubre');
    assert.equal(r[1].vencidaEl, '5 de noviembre');
    assert.equal(r[2].vencidaEl, null);
    assert.equal(r[2].texto, '5 de diciembre');
    // Ninguna pide pagar «a más tardar» en una fecha que ya pasó.
    for (const x of r) assert.notEqual(x.texto, '5 de octubre');
  });
  test('L04 · vence hoy: todavía está en plazo', () => {
    assert.deepEqual(fechaLimiteDe({ vence: HOY }, HOY), { texto: '23 de noviembre', vencidaEl: null });
  });
  test('L05 · el plazo que cruza de año lleva el año', () => {
    assert.deepEqual(fechaLimiteDe({ vence: '2026-12-05' }, '2026-12-29'), { texto: '3 de enero de 2027', vencidaEl: '5 de diciembre' });
  });
  test('L06 · sin vencimiento registrado: el 5 del mes siguiente al periodo', () => {
    assert.deepEqual(fechaLimiteDe({ vence: null, periodo: '2026-11' }, HOY), { texto: '5 de diciembre', vencidaEl: null });
    assert.deepEqual(fechaLimiteDe({ vence: null, periodo: '2026-12' }, HOY), { texto: '5 de enero de 2027', vencidaEl: null });
  });
  test('L07 · una fecha fijada a mano manda sobre todo', () => {
    assert.deepEqual(fechaLimiteDe({ vence: '2026-10-05' }, HOY, { forzada: '30 de noviembre' }), { texto: '30 de noviembre', vencidaEl: null });
  });
});

describe('El texto del correo', () => {
  test('C01 · la vencida muestra su vencimiento real y NADA más (decidido 08-12-2026)', () => {
    const { texto } = construirCorreoRecordatorio('GYF COSMETIC SPA', { folio: '1709', monto: 130900, periodo: '2026-10', fechaLimite: '28 de noviembre', vencidaEl: '5 de noviembre', vence: '2026-11-05', anio: '2026' });
    assert.match(texto, /- Fecha de vencimiento: 5 de noviembre de 2026\n/);
    assert.doesNotMatch(texto, /Plazo para regularizar|28 de noviembre|venció/);
  });
  test('C02 · la que está en plazo: solo su fecha de vencimiento, sin plazo extra', () => {
    const { texto } = construirCorreoRecordatorio('X', { folio: '1', fechaLimite: '5 de diciembre', vence: '2026-12-05', anio: '2026' });
    assert.match(texto, /- Fecha de vencimiento: 5 de diciembre de 2026\n/);
    assert.doesNotMatch(texto, /Plazo para regularizar|venció/);
  });
  test('C04 · EL FORMATO APROBADO EL 08-12: ustedes, etiquetas, enlace con nombre y firma del equipo', () => {
    const { asunto, texto, html } = construirCorreoRecordatorio('ASESORÍA FINANCIERA E INMOBILIARIA SUHOUSE SpA', {
      folio: '1721', monto: 267750, periodo: '2026-11', fechaLimite: '5 de diciembre', vence: '2026-12-05', anio: '2026', enlacePago: 'https://www.flow.cl/app/web/pay.php?token=ABC',
    });
    assert.equal(asunto, 'Recordatorio de pago – Factura N° 1721 (noviembre de 2026)');
    for (const l of ['Estimados, ASESORÍA FINANCIERA E INMOBILIARIA SUHOUSE SpA:',
      'Junto con saludar, les escribimos para recordarles que se encuentra pendiente de pago la siguiente factura correspondiente a nuestros servicios contables:',
      '- Factura: N° 1721', '- Servicio: Contabilidad – Noviembre 2026', '- Monto pendiente: $267.750 (IVA incluido)',
      '- Razón social: VOLLAIRE & OLIVOS SIMPLE PYME LTDA.', '- Banco: BCI', '- Tipo de cuenta: Cuenta corriente', '- RUT: 78.306.207-0',
      '- N° de cuenta: 70809538', '- Correo: MATIAS.OLIVOS@VSVCONSULTORES.COM', '2. Pago con débito o crédito',
      'Si el pago ya fue efectuado, pueden hacer caso omiso de este aviso y agradecemos compartirnos el comprobante.',
      'Quedamos atentos ante cualquier consulta.', 'Equipo Simple Pyme\nAdministración y Finanzas']) assert.ok(texto.includes(l), `falta: ${l}`);
    // Lo que estaba mal: «le» en singular, sin tildes y el comprobante pedido dos veces.
    assert.doesNotMatch(texto, /\ble recordamos|ignore|Numero|DEBITO|CREDITO|LINK DE PAGO/);
    assert.equal(texto.match(/comprobante/g).length, 2);
    // El enlace va con nombre, no como URL suelta; el & del nombre va escapado.
    assert.match(html, /<a href="https:\/\/www\.flow\.cl\/app\/web\/pay\.php\?token=ABC"[^>]*>Realizar pago en línea<\/a>/);
    assert.ok(html.includes('VOLLAIRE &amp; OLIVOS'));
    assert.ok(html.includes('<strong>Detalle de facturación</strong>'));
  });
  test('C06 · EL CASO DEL 08-12: al iniciar, el avance ya no muestra la tanda anterior («Enviados: 1» con 58 marcadas)', async () => {
    const r = await fuente('src/controllers/dte.controllers.js');
    const ctrl = r.slice(r.indexOf('export const enviarRecordatoriosController'), r.indexOf('export const getProgresoRecordatoriosController'));
    const limpia = ctrl.search(/Object\.assign\(estadoRecordatorio,\s*\{\s*activo: true,[^}]*finalizado: false/);
    assert.ok(limpia > 0, 'el controlador debe dejar el estado «en curso» y sin terminar');
    assert.ok(limpia < ctrl.indexOf('res.json({ ok: true'), 'y hacerlo ANTES de responder');
  });
  test('C05 · SIEMPRE EL MISMO CORREO: el envío no cambia el texto según cuántos avisos lleva', async () => {
    const r = await fuente('src/components/facturacion/scripts/revisar para envios/recordatorio_pago.mjs');
    assert.doesNotMatch(r, /etapaRecordatorio|TEXTO_ETAPA|Segundo aviso|necesitamos su respuesta|dificultad/);
  });
  test('C03 · el envío usa la fecha de CADA destinatario, no una de la tanda', async () => {
    const r = await fuente('src/components/facturacion/scripts/revisar para envios/recordatorio_pago.mjs');
    const envio = r.slice(r.indexOf('export async function enviarRecordatoriosPago'));
    assert.match(envio, /const limite = fechaLimiteDe\(dest, hoy, \{ forzada: fechaLimite \}\);/);
    assert.match(envio, /fechaLimite: limite\.texto, vencidaEl: limite\.vencidaEl/);
    assert.doesNotMatch(envio, /fechaLimitePorDefecto\(destinatarios\[0\]/);
  });
});

describe('El enlace de Flow solo se reutiliza si Flow dice que sigue vivo', () => {
  test('F01 · pendiente se reutiliza; anulado o rechazado se reemplaza; pagado no se reemplaza', () => {
    assert.equal(decidirReuso('pendiente'), 'reusar');
    assert.equal(decidirReuso('anulado'), 'reemplazar');
    assert.equal(decidirReuso('rechazado'), 'reemplazar');
    assert.equal(decidirReuso('pagado'), 'ya_pagado');
  });
  test('F02 · crearEnlace le pregunta a Flow ANTES de devolver uno reutilizado y anota el muerto', async () => {
    const f = await fuente('src/services/flow/pagosFlow.js');
    const cuerpo = f.slice(f.indexOf('export async function crearEnlace'), f.indexOf('export async function enlaceDeCobro'));
    const pregunta = cuerpo.indexOf('await estado(vigente.commerce_order)');
    const reusa = cuerpo.indexOf("reutilizado: true");
    assert.ok(pregunta > 0 && reusa > pregunta, 'primero pregunta a Flow, después reutiliza');
    assert.match(cuerpo, /await registrarDesdeFlow\(\{ \.\.\.f, commerceOrder: vigente\.commerce_order/);
    // El «ya pagado» no se lanza dentro de la transacción (desharía el registro del pago).
    assert.match(cuerpo, /if \(decision === 'ya_pagado'\) return \{ yaPagado: true \}/);
    assert.match(cuerpo, /if \(r\?\.yaPagado\) throw new YaPagadoPorFlow\(\)/);
  });
  test('F03 · si Flow dice que ya la pagó, el recordatorio NO se manda', async () => {
    assert.match(await fuente('src/services/flow/pagosFlow.js'), /if \(e\?\.yaPagado\) return \{ enlace: null, yaPagado: true \}/);
    const r = await fuente('src/components/facturacion/scripts/revisar para envios/recordatorio_pago.mjs');
    assert.match(r, /if \(flowDeEsta\?\.yaPagado\) \{[\s\S]*?continue;\s*\}/);
  });
});

describe('El seguimiento anota lo que de verdad salió', () => {
  test('G01 · el servidor anota la gestión DESPUÉS de enviar, por cada correo', async () => {
    const r = await fuente('src/components/facturacion/scripts/revisar para envios/recordatorio_pago.mjs');
    const envio = r.slice(r.indexOf('export async function enviarRecordatoriosPago'));
    const sale = envio.indexOf('await enviarConReintentos(mailOptions)');
    // Con o sin el tipo (recordatorio / suspension, 09-12-2026).
    const anota = envio.indexOf('await anotarGestionEnviada(dest, usuario');
    assert.ok(sale > 0 && anota > sale);
    // «false» = no salió nada: ya no se cuenta como enviado.
    assert.match(envio, /if \(await enviarConReintentos\(mailOptions\) === false\) throw/);
  });
  test('G02 · la pantalla ya no anota «correo» al apretar el botón', async () => {
    const p = await fuente('src/components/facturacion/tabs/CobrosMensuales.jsx');
    const boton = p.slice(p.indexOf('const recordatorioCorreo = async'), p.indexOf('const pagarMarcadas = async'));
    assert.doesNotMatch(boton, /anotarGestion\(/);
    const ficha = await fuente('src/components/facturacion/cobranza/FichaCobranza.jsx');
    const correo = ficha.slice(ficha.indexOf('const correo = async'), ficha.indexOf('const aplicarSaldo = async'));
    assert.doesNotMatch(correo, /anotar\(\{ tipo: 'correo'/);
  });
  test('G03 · el automático no duplica la gestión', async () => {
    assert.doesNotMatch(await fuente('src/utils/recordatoriosProgramados.js'), /INSERT INTO cobro_gestion/);
  });
  test('G04 · la confirmación avisa de los «¿ya pagó?» y de los contactados hace poco', async () => {
    const p = await fuente('src/components/facturacion/tabs/CobrosMensuales.jsx');
    const boton = p.slice(p.indexOf('const recordatorioCorreo = async'), p.indexOf('const pagarMarcadas = async'));
    assert.match(boton, /esMoraSospechosa\(c\)/);
    assert.match(boton, /últimos 7 días/);
  });
});

describe('Datos que faltaban', () => {
  test('D01 · el destinatario trae su empresa (Enviados y la ficha la necesitan)', async () => {
    const r = await fuente('src/components/facturacion/scripts/revisar para envios/recordatorio_pago.mjs');
    assert.match(r, /c\.empresa_id\s+AS "empresaId"/);
    assert.match(r, /to_char\(c\.fecha_vencimiento, 'YYYY-MM-DD'\) AS "vence"/);
  });
  test('D02 · la franja «desentonan» suma con IVA, como el resto de Vencidas', async () => {
    const p = await fuente('src/components/facturacion/tabs/CobrosMensuales.jsx');
    assert.match(p, /const monto = sosp\.reduce\(\(s, c\) => s \+ \(Number\(c\.falta\) \|\| 0\), 0\);/);
    assert.doesNotMatch(p, /sosp\.reduce\(\(s, c\) => s \+ Number\(c\.montoFacturado/);
  });
});
