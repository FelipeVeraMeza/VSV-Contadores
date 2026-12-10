// ============================================================================
// EL ASISTENTE DEL FORMULARIO DE RENTA · 10-12-2026
// ----------------------------------------------------------------------------
// Las reglas (src/lib/rentaChat.js) y el controlador con el modelo y la
// bitácora reemplazados: no llama a la IA ni toca ninguna base.
// ============================================================================
import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { AYUDA_RENTA } from '../../src/lib/rentaFormulario.js';
import {
  CHAT_LIMITES, INSTRUCCIONES_CHAT_RENTA, WHATSAPP_RENTA, conocimientoChatRenta, derivaAWhatsapp, enlaceWhatsappRenta, historialChat,
  preguntaConContexto, taparClaves,
} from '../../src/lib/rentaChat.js';
import { chatRenta, modeloChat } from '../../src/controllers/rentaChat.controllers.js';

describe('Lo que sabe el asistente', () => {
  const c = conocimientoChatRenta(2027);
  test('nombra el año de los datos y cuándo se declara', () => assert.match(c, /Operación Renta 2026.*enero a diciembre de 2026.*abril de 2027/s));
  test('trae cada pregunta del formulario con su nombre en pantalla (no la llave interna)', () => {
    for (const k of Object.keys(AYUDA_RENTA)) assert.ok(!c.includes(`- ${k}:`), `sin etiqueta: ${k}`);
    assert.ok(c.includes('Total de retiros del socio en el año'));
  });
  test('la oficina virtual no es arriendo', () => assert.match(c, /oficina virtual.*no.*arriendo/is));
  test('sabe el WhatsApp para derivar', () => { assert.ok(c.includes(WHATSAPP_RENTA.legible)); assert.ok(INSTRUCCIONES_CHAT_RENTA.includes(WHATSAPP_RENTA.legible)); });
  test('el enlace de WhatsApp lleva el número y un saludo', () => assert.match(enlaceWhatsappRenta(), /^https:\/\/wa\.me\/56920134015\?text=Hola/));
});

describe('Claves: nunca llegan al modelo', () => {
  for (const t of ['mi clave es Hola1234', 'clave SII: abc12345', 'la contraseña=pepito99', 'código 482913', 'mi clave de acceso es K7M2QX9P']) {
    test(`tapa «${t}»`, () => { assert.ok(taparClaves(t).includes('[no se muestra]'), taparClaves(t)); });
  }
  test('no toca una pregunta normal', () => assert.equal(taparClaves('¿Qué es la clave de acceso?'), '¿Qué es la clave de acceso?'));
  test('el historial también va tapado, recortado y solo con los últimos turnos', () => {
    const h = historialChat([
      ...Array.from({ length: 12 }, (_, i) => ({ de: i % 2 ? 'asistente' : 'cliente', texto: `turno ${i}` })),
      { de: 'cliente', texto: 'mi clave es Secreta99' }, { de: 'otro', texto: 'raro' }, null,
    ]);
    assert.equal(h.length, CHAT_LIMITES.turnos);
    assert.equal(h.at(-1).role, 'user');
    assert.ok(h.at(-1).parts[0].text.includes('[no se muestra]'));
  });
});

describe('Contexto y derivación', () => {
  test('sabe en qué pregunta está la persona', () => assert.match(preguntaConContexto('¿qué pongo aquí?', 'arriendo2'), /«Total pagado en el año \(de cada propiedad arrendada\)»/));
  test('sin campo (o uno desconocido) va la pregunta tal cual', () => { assert.equal(preguntaConContexto('hola'), 'hola'); assert.equal(preguntaConContexto('hola', 'chat-renta-texto'), 'hola'); });
  test('detecta cuando manda al WhatsApp', () => { assert.ok(derivaAWhatsapp(`escríbenos al ${WHATSAPP_RENTA.legible}`)); assert.ok(!derivaAWhatsapp('Pon el total del año.')); });
});

describe('El controlador (modelo y bitácora reemplazados)', () => {
  let llamadas;
  let anotados;
  const res = () => { const r = { code: 200, body: null }; r.status = (c) => { r.code = c; return r; }; r.json = (b) => { r.body = b; return r; }; return r; };
  beforeEach(() => {
    llamadas = []; anotados = [];
    modeloChat.anotar = async (e) => { anotados.push(e); };
    modeloChat.fn = async (o) => { llamadas.push(o); return '**Retiros**: lo que el socio sacó. Si dudas, escríbenos por WhatsApp al +56 9 2013 4015.'; };
  });

  test('sin pregunta: 400', async () => { const r = res(); await chatRenta({ body: { mensaje: '  ' } }, r); assert.equal(r.code, 400); assert.equal(llamadas.length, 0); });
  test('responde, sin markdown, avisando que deriva al WhatsApp', async () => {
    const r = res();
    await chatRenta({ body: { mensaje: '¿qué pongo aquí?', campo: 'retiros1', historial: [{ de: 'cliente', texto: 'hola' }] } }, r);
    assert.equal(r.code, 200);
    assert.equal(r.body.respuesta.includes('*'), false);
    assert.equal(r.body.whatsapp, true);
    assert.match(llamadas[0].mensaje, /retiros del socio/);
    assert.equal(llamadas[0].historial.length, 1);
    assert.equal(llamadas[0].instrucciones, INSTRUCCIONES_CHAT_RENTA);
  });
  test('la clave escrita en el chat no llega al modelo ni a la bitácora', async () => {
    const r = res();
    await chatRenta({ body: { mensaje: 'mi clave SII es Pepito123, ¿va aquí?' } }, r);
    assert.ok(!llamadas[0].mensaje.includes('Pepito123'));
    assert.ok(!JSON.stringify(anotados).includes('Pepito123'));
  });
  test('cada pregunta queda en la bitácora para mejorar las respuestas', async () => {
    await chatRenta({ body: { mensaje: '¿Qué es el ROL?', campo: 'rolPropiedad1' } }, res());
    assert.equal(anotados[0].accion, 'chat_formulario');
    assert.equal(anotados[0].descripcion, '¿Qué es el ROL?');
    assert.equal(anotados[0].detalle.campo, 'rolPropiedad1');
  });
  test('si el modelo falla: 502 y el WhatsApp, nunca un error en blanco', async () => {
    modeloChat.fn = async () => { throw new Error('503 high demand'); };
    const r = res();
    await chatRenta({ body: { mensaje: 'hola' } }, r);
    assert.equal(r.code, 502);
    assert.equal(r.body.whatsapp, true);
    assert.ok(r.body.respuesta.includes(WHATSAPP_RENTA.legible));
    assert.equal(anotados[0].resultado, 'error');
  });
  test('la pregunta se corta en el máximo', async () => {
    await chatRenta({ body: { mensaje: 'x'.repeat(2000) } }, res());
    assert.ok(llamadas[0].mensaje.length <= CHAT_LIMITES.mensaje);
  });
});
