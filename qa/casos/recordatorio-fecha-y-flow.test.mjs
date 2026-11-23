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
  test('C01 · la vencida dice que venció y pide la fecha nueva', () => {
    const { texto } = construirCorreoRecordatorio('GYF COSMETIC SPA', { folio: '1709', monto: 130900, periodo: '2026-10', fechaLimite: '28 de noviembre', vencidaEl: '5 de noviembre' });
    assert.match(texto, /Esta factura venció el 5 de noviembre\. Le solicitamos regularizar el pago a más tardar el 28 de noviembre\./);
  });
  test('C02 · la que está en plazo sale igual que antes', () => {
    const { texto } = construirCorreoRecordatorio('X', { folio: '1', fechaLimite: '5 de diciembre' });
    assert.doesNotMatch(texto, /venció/);
    assert.match(texto, /a más tardar el 5 de diciembre\./);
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
    const anota = envio.indexOf('await anotarGestionEnviada(dest, usuario)');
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
