// ============================================================================
// CONTACTOS QUE LLEGAN COMO LID · 28-09-2026
// ----------------------------------------------------------------------------
// Desde Baileys 7 muchos contactos llegan como `260047401709813@lid`, un id
// interno de WhatsApp. El panel mostraba esos dígitos como el teléfono del
// cliente y el cruce con el CRM nunca lo encontraba. Un LID no es un número.
// ============================================================================
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { cerrar } from '../arnes.mjs';
import { telefonoDe } from '../../src/services/whatsapp/whatsappRepo.js';

after(cerrar);

describe('telefonoDe', () => {
  test('un JID @lid NO se toma como teléfono', () => {
    assert.equal(telefonoDe('260047401709813@lid'), null);
  });
  test('un JID de teléfono devuelve el número', () => {
    assert.equal(telefonoDe('56989121325@s.whatsapp.net'), '56989121325');
  });
  test('el sufijo de dispositivo (:12) no ensucia el número', () => {
    assert.equal(telefonoDe('56989121325:12@s.whatsapp.net'), '56989121325');
  });
  test('vacío no revienta', () => {
    assert.equal(telefonoDe(null), null);
  });
});

describe('El bot usa el número real', () => {
  test('lee remoteJidAlt antes de rendirse con el LID', async () => {
    const { readFile } = await import('node:fs/promises');
    const codigo = await readFile(new URL('../../src/services/whatsapp/whatsappBot.js', import.meta.url), 'utf8');
    assert.match(codigo, /remoteJidAlt/, 'el bot ya no busca el teléfono real del contacto @lid');
    assert.match(codigo, /obtenerOCrearConversacion\([^)]*telefono\)/,
      'el bot no le pasa el teléfono real a la conversación');
  });
});
