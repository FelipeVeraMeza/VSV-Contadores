// ============================================================================
// OFICINA VIRTUAL · FASE 5 · EL CHATBOT DE LA WEB · 20-10-2026
// ----------------------------------------------------------------------------
// RF-15: responde las preguntas mínimas, no promete lo que no se puede,
// registra las conversaciones y alerta cuando no sabe.
//   · las preguntas mínimas se contestan con texto fijo, sin la IA
//   · lo que diga la IA se descarta si trae un monto ajeno, una promesa de
//     bodega o sala, o pide claves
//   · «no sé» → «estamos verificando los datos, te contactamos», tarea,
//     campana y WhatsApp; UNA alerta por conversación, con tope por hora
//   · la alerta sale de un número y llega a OTRO (a uno mismo no suena)
// Las de base van dentro de una transacción que se deshace (qa/ovArnes.mjs).
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { abrirTransaccion, orgVyO } from '../ovArnes.mjs';
import { intencionDe, respuestaSegura, contactoEnMensaje, CONTENIDO_POR_DEFECTO, conocimientoParaIa } from '../../src/lib/ovContenido.js';
import { configuracionAlerta, alertaWhatsapp } from '../../src/services/ov/avisos.js';
import { responderChat, MAX_MENSAJES } from '../../src/services/ov/chat.js';
import * as adm from '../../src/services/ov/admin.js';

const R = CONTENIDO_POR_DEFECTO.chat;

describe('Las preguntas mínimas, sin IA', () => {
  for (const [i, [pregunta, clave]] of [
    ['¿Cuánto cuesta la oficina virtual?', 'precio'],
    ['cuanto vale al año?', 'precio'],
    ['¿Dónde queda?', 'direccion'],
    ['¿Me sirve como bodega para mis productos?', 'bodega'],
    ['¿Incluye secretaria o sala de reuniones?', 'sala'],
    ['¿Sirve para sacar la patente municipal?', 'patente'],
    ['¿Cómo se firma el contrato?', 'firma'],
    ['No me ha llegado el correo', 'correo'],
    ['¿Reciben encomiendas?', 'correspondencia'],
    ['quiero que me devuelvan la plata', 'devolucion'],
    ['¿Me pueden pedir la clave del SII?', 'claves'],
    ['¿La firma tiene costo?', 'firma'],
  ].entries()) {
    test(`H${String(i + 1).padStart(2, '0')} P · «${pregunta}» → ${clave}`, () => assert.equal(intencionDe(pregunta), clave));
  }
  test('H13 C · un saludo no es ninguna de las preguntas', () => assert.equal(intencionDe('hola, buenas tardes'), null));
  test('H14 P · la respuesta de precio trae $45.000 + IVA y $53.550', () => { assert.match(R.precio, /\$45\.000 \+ IVA/); assert.match(R.precio, /\$53\.550/); });
  test('H15 C · ninguna respuesta fija promete bodega, sala o la patente aprobada', () => {
    assert.match(R.bodega, /^No\./); assert.match(R.sala, /^No\./); assert.match(R.patente, /depende del municipio/);
  });
  test('H16 C · ninguna respuesta fija pide claves', () => {
    for (const [k, t] of Object.entries(R)) if (k !== 'claves') assert.doesNotMatch(t, /(dame|env[ií]a|escribe) (tu|la) clave/i, k);
  });
  test('H17 P · el conocimiento para la IA es solo de la oficina virtual y trae el precio del sistema', () => {
    const k = conocimientoParaIa();
    assert.match(k, /OFICINA VIRTUAL/); assert.match(k, /\$45\.000/); assert.doesNotMatch(k, /contabilidad completa|plan EMPRENDEDOR/i);
  });
});

describe('Lo que diga la IA se revisa', () => {
  test('H18 C · un precio inventado invalida la respuesta', () => assert.equal(respuestaSegura('Cuesta $39.990 al año.'), null));
  test('H19 P · los montos del sistema pasan', () => assert.ok(respuestaSegura('Son $45.000 + IVA, $53.550 en total.')));
  test('H20 C · prometer una sala de reuniones', () => assert.equal(respuestaSegura('Sí, incluye sala de reuniones dos horas al mes.'), null));
  test('H21 P · decir que NO incluye sala pasa', () => assert.ok(respuestaSegura('No incluye sala de reuniones ni secretaria.')));
  test('H22 C · garantizar la patente', () => assert.equal(respuestaSegura('Te garantizamos la patente en Providencia.'), null));
  test('H23 C · pedir la clave', () => assert.equal(respuestaSegura('Para avanzar te pedimos tu clave del SII.'), null));
  test('H24 C · la marca [[SIN_RESPUESTA]] es «no sé»', () => assert.equal(respuestaSegura('[[SIN_RESPUESTA]]'), null));
  test('H25 C · vacío es «no sé»', () => assert.equal(respuestaSegura('   '), null));
  test('H26 P · el contacto que deja el visitante: correo o celular', () => {
    assert.equal(contactoEnMensaje('mi correo es Juana@Ejemplo.cl, gracias'), 'juana@ejemplo.cl');
    assert.equal(contactoEnMensaje('mi wsp +56 9 1234 5678'), '+56912345678');
    assert.equal(contactoEnMensaje('no tengo'), null);
  });
});

describe('La alerta por WhatsApp', () => {
  const SESION = '49101f40-03e3-428b-8e3a-bc51bc262580';
  test('H27 C · sin OV_ALERTA_SESION no se intenta', () => assert.equal(configuracionAlerta({ OV_ALERTA_WHATSAPP: '+56920134015' }).ok, false));
  test('H28 C · sin número de destino no se intenta', () => assert.equal(configuracionAlerta({ OV_ALERTA_SESION: SESION }).ok, false));
  test('H29 P · con las dos variables, el número queda normalizado', () => assert.deepEqual(configuracionAlerta({ OV_ALERTA_SESION: SESION, OV_ALERTA_WHATSAPP: '+56 9 2013 4015' }), { ok: true, sesionId: SESION, destino: '56920134015' }));
  const fake = (telefonoSesion) => {
    const llamadas = { enviados: [], autoIa: [] };
    return {
      llamadas,
      repo: {
        obtenerSesion: async () => ({ id: SESION, telefono: telefonoSesion }),
        conversacionPorTelefono: async () => null,
        obtenerOCrearConversacion: async (s, jid) => ({ id: 'conv-1', jid, auto_ia: true }),
        setAutoIaConversacion: async (id, v) => llamadas.autoIa.push([id, v]),
      },
      bot: { enviarTexto: async (s, conv, texto) => llamadas.enviados.push({ s, jid: conv.jid, texto }) },
    };
  };
  const env = { OV_ALERTA_SESION: SESION, OV_ALERTA_WHATSAPP: '+56 9 2013 4015' };
  test('H30 P · sale de la sesión personal y llega al número de Simple Pyme', async () => {
    const f = fake('56963656735');
    const r = await alertaWhatsapp('prueba', { env, repo: f.repo, bot: f.bot });
    assert.equal(r.enviada, true);
    assert.equal(f.llamadas.enviados[0].jid, '56920134015@s.whatsapp.net');
  });
  test('H31 P · el chat de alertas queda SIN la IA de ventas (si Simple Pyme contesta, el bot no responde)', async () => {
    const f = fake('56963656735');
    await alertaWhatsapp('prueba', { env, repo: f.repo, bot: f.bot });
    assert.deepEqual(f.llamadas.autoIa, [['conv-1', false]]);
  });
  test('H32 C · si la sesión que envía ES el número que recibe, no se manda (a uno mismo no suena)', async () => {
    const f = fake('56920134015');
    const r = await alertaWhatsapp('prueba', { env, repo: f.repo, bot: f.bot });
    assert.equal(r.enviada, false); assert.match(r.motivo, /a uno mismo no suena/); assert.equal(f.llamadas.enviados.length, 0);
  });
  test('H33 C · WhatsApp caído: no lanza, devuelve el motivo', async () => {
    const f = fake('56963656735');
    f.bot.enviarTexto = async () => { throw new Error('Esta sesión de WhatsApp no está conectada.'); };
    const r = await alertaWhatsapp('prueba', { env, repo: f.repo, bot: f.bot });
    assert.equal(r.enviada, false); assert.match(r.motivo, /no está conectada/);
  });
});

describe('La conversación contra la base', () => {
  let tx; let q; let org;
  const alertas = [];
  const deps = (ia = async () => '[[SIN_RESPUESTA]]') => ({ orgOv: async () => org, ia, alerta: async (t) => { alertas.push(t); return { enviada: true }; } });
  const sesion = (n) => `qa-chat-sesion-${String(n).padStart(6, '0')}`;
  before(async () => { tx = await abrirTransaccion(); q = tx.q; org = await orgVyO(q); });
  after(async () => { await tx?.cerrar(); });

  test('H34 P · una pregunta de precio se responde sin IA y queda registrada', async () => {
    let usoIa = false;
    const r = await responderChat({ sesion: sesion(1), mensaje: '¿Cuánto cuesta?' }, deps(async () => { usoIa = true; return 'x'; }));
    assert.equal(r.respuesta, R.precio); assert.equal(r.sinRespuesta, false); assert.equal(usoIa, false);
    const { rows } = await q(`SELECT m.rol FROM ov_chat_mensaje m JOIN ov_chat c ON c.id = m.chat_id WHERE c.sesion = $1 ORDER BY m.created_at, m.rol`, [sesion(1)]);
    assert.equal(rows.length, 2);
  });
  test('H35 P · lo que no calza va a la IA, y una respuesta segura se usa', async () => {
    const r = await responderChat({ sesion: sesion(2), mensaje: '¿Atienden los sábados?' }, deps(async () => 'La atención es por correo; te respondemos en horario hábil.'));
    assert.equal(r.sinRespuesta, false); assert.match(r.respuesta, /horario hábil/);
  });
  test('H36 C · la IA que inventa un precio se descarta → «estamos verificando»', async () => {
    // 12-11-2026: «¿descuento por pago anual?» ya la contesta la respuesta de
    // precios (los planes de 3 y 5 años son el descuento). Esta va a la IA.
    const r = await responderChat({ sesion: sesion(3), mensaje: '¿Me hacen descuento si traigo a un amigo?' }, deps(async () => 'Sí, queda en $30.000.'));
    assert.equal(r.sinRespuesta, true); assert.equal(r.respuesta, R.sinRespuesta);
  });
  test('H37 P · «no sé»: conversación marcada, tarea y alerta', async () => {
    const antes = alertas.length;
    await responderChat({ sesion: sesion(4), mensaje: '¿Puedo usarla para una sucursal en regiones?' }, deps());
    const { rows: [c] } = await q(`SELECT * FROM ov_chat WHERE sesion = $1`, [sesion(4)]);
    assert.equal(c.sin_respuesta, true); assert.ok(c.alerta_enviada_at); assert.ok(c.tarea_id);
    assert.equal(alertas.length, antes + 1);
  });
  test('H38 C · una segunda duda en la misma conversación no manda otra alerta', async () => {
    const antes = alertas.length;
    await responderChat({ sesion: sesion(4), mensaje: '¿Y para una franquicia?' }, deps());
    assert.equal(alertas.length, antes);
  });
  test('H39 P · el contacto que deja después queda en la conversación y en la tarea', async () => {
    const r = await responderChat({ sesion: sesion(4), mensaje: 'mi correo es visitante@ejemplo.invalid' }, deps());
    assert.equal(r.respuesta, R.contactoRecibido);
    const { rows: [c] } = await q(`SELECT c.contacto, t.descripcion FROM ov_chat c JOIN tarea t ON t.id = c.tarea_id WHERE c.sesion = $1`, [sesion(4)]);
    assert.equal(c.contacto, 'visitante@ejemplo.invalid'); assert.match(c.descripcion, /visitante@ejemplo\.invalid/);
  });
  test('H40 C · la IA caída también es «no sé» (no un error para el visitante)', async () => {
    const r = await responderChat({ sesion: sesion(5), mensaje: '¿Tienen estacionamiento?' }, deps(async () => { throw new Error('Gemini 503'); }));
    assert.equal(r.sinRespuesta, true);
  });
  test('H41 C · tope de alertas por hora', async () => {
    process.env.OV_ALERTAS_POR_HORA = '3';
    try {
      const antes = alertas.length;
      for (let i = 10; i < 14; i++) await responderChat({ sesion: sesion(i), mensaje: `pregunta rara número ${i}` }, deps());
      // Ya había alertas de H37 y H40 en esta hora: con tope 3 sale a lo más una más.
      assert.ok(alertas.length - antes <= 1, `${alertas.length - antes} alertas`);
    } finally { delete process.env.OV_ALERTAS_POR_HORA; }
  });
  test('H42 C · sesión inválida', async () => assert.rejects(responderChat({ sesion: 'corta', mensaje: 'hola' }, deps()), /Sesión de chat inválida/));
  test('H43 C · mensaje vacío', async () => assert.rejects(responderChat({ sesion: sesion(6), mensaje: '   ' }, deps()), /Escribe tu pregunta/));
  test('H44 C · mensaje de más de 500 caracteres', async () => assert.rejects(responderChat({ sesion: sesion(6), mensaje: 'a'.repeat(501) }, deps()), /menos de 500/));
  test('H45 C · tope de mensajes por conversación', async () => {
    await q(`INSERT INTO ov_chat (organizacion_id, sesion, mensajes) VALUES ($1, $2, $3)`, [org, sesion(7), MAX_MENSAJES]);
    await assert.rejects(responderChat({ sesion: sesion(7), mensaje: '¿Cuánto cuesta?' }, deps()), (e) => e.status === 429);
  });
  test('H46 P · el módulo lista las conversaciones y filtra las «sin respuesta»', async () => {
    const todas = await adm.listarChats(org, {});
    const sin = await adm.listarChats(org, { sinRespuesta: true });
    assert.ok(todas.length >= 6); assert.ok(sin.length >= 3); assert.ok(sin.every((c) => c.sin_respuesta));
    assert.ok(todas.some((c) => c.primera === '¿Cuánto cuesta?'));
  });
  test('H47 P · y muestra los mensajes de una conversación, en orden', async () => {
    const { rows: [c] } = await q(`SELECT id FROM ov_chat WHERE sesion = $1`, [sesion(4)]);
    const m = await adm.mensajesDeChat(org, c.id);
    assert.equal(m[0].rol, 'cliente'); assert.ok(m.length >= 6);
  });
  test('H48 C · otra organización no ve la conversación', async () => {
    const { rows: [c] } = await q(`SELECT id FROM ov_chat WHERE sesion = $1`, [sesion(4)]);
    const { rows: [otra] } = await q(`SELECT id FROM organizacion WHERE id <> $1 LIMIT 1`, [org]);
    await assert.rejects(adm.mensajesDeChat(otra.id, c.id), (e) => e.status === 404);
  });
  test('H49 P · una respuesta editada en el módulo cambia lo que responde el chat (RF-03)', async () => {
    await adm.guardarContenido(org, { chat: { precio: 'Texto de precio editado por QA.' } }, { nombre: 'QA' });
    const r = await responderChat({ sesion: sesion(8), mensaje: '¿cuánto vale?' }, deps());
    assert.equal(r.respuesta, 'Texto de precio editado por QA.');
  });
  test('H50 P · la IP no se guarda en claro (solo su hash)', async () => {
    await responderChat({ sesion: sesion(9), mensaje: '¿Dónde queda?', ip: '200.1.2.3' }, deps());
    const { rows: [c] } = await q(`SELECT ip_hash FROM ov_chat WHERE sesion = $1`, [sesion(9)]);
    assert.match(c.ip_hash, /^[0-9a-f]{64}$/);
  });
});
