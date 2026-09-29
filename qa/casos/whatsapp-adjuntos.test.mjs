// ============================================================================
// FOTOS, DOCUMENTOS Y AUDIOS POR WHATSAPP · 28-09-2026
// ----------------------------------------------------------------------------
// Antes todo lo que no era texto quedaba como «[mensaje no de texto]» y el
// archivo se perdía. Ahora se reconoce, se guarda en la base (con topes) y el
// panel lo muestra.
// ============================================================================
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { pool, cerrar, alTerminar, limpiar } from '../arnes.mjs';
import { mediaDe } from '../../src/services/whatsapp/media.js';
import * as repo from '../../src/services/whatsapp/whatsappRepo.js';

after(async () => { await limpiar(); await cerrar(); });

describe('Qué trae el mensaje', () => {
  test('una foto con texto', () => {
    const m = mediaDe({ message: { imageMessage: { mimetype: 'image/jpeg', caption: 'la boleta', fileLength: 120000 } } });
    assert.equal(m.tipo, 'imagen');
    assert.equal(m.texto, 'la boleta');
    assert.equal(m.guardar, true);
  });
  test('un PDF con su nombre', () => {
    const m = mediaDe({ message: { documentMessage: { mimetype: 'application/pdf', fileName: 'cartola.pdf', fileLength: 50000 } } });
    assert.equal(m.tipo, 'documento');
    assert.equal(m.nombre, 'cartola.pdf');
  });
  test('un documento con texto viene envuelto y se desenvuelve', () => {
    const m = mediaDe({ message: { documentWithCaptionMessage: { message: { documentMessage: { fileName: 'f29.pdf', caption: 'ahí va' } } } } });
    assert.equal(m.nombre, 'f29.pdf');
    assert.equal(m.texto, 'ahí va');
  });
  test('el tamaño que viene como Long de protobuf se lee bien', () => {
    const m = mediaDe({ message: { imageMessage: { fileLength: { toNumber: () => 2048 } } } });
    assert.equal(m.tamano, 2048);
  });
  test('una nota de voz se reconoce como tal', () => {
    assert.equal(mediaDe({ message: { audioMessage: { ptt: true } } }).etiqueta, 'Nota de voz');
  });
  test('los videos NO se guardan', () => {
    assert.equal(mediaDe({ message: { videoMessage: {} } }).guardar, false);
  });
  test('el texto normal no es archivo', () => {
    assert.equal(mediaDe({ message: { conversation: 'hola' } }), null);
  });
});

describe('Se guarda y se lista', () => {
  test('el mensaje sale con su archivo; sin contenido, con el motivo', async () => {
    const { rows: [s] } = await pool.query(`SELECT id FROM whatsapp_sesion LIMIT 1`);
    const { rows: [conv] } = await pool.query(
      `INSERT INTO whatsapp_conversacion (sesion_id, jid, telefono) VALUES ($1, '56900000088@s.whatsapp.net', '56900000088') RETURNING id`, [s.id]);
    alTerminar(() => pool.query(`DELETE FROM whatsapp_conversacion WHERE id = $1`, [conv.id]));

    const m1 = await repo.guardarMensaje({ conversacionId: conv.id, direccion: 'in', cuerpo: '[Foto]', tipo: 'imagen' });
    await repo.guardarAdjunto({ mensajeId: m1.id, conversacionId: conv.id, tipo: 'imagen', nombre: 'foto.jpg', mime: 'image/jpeg', contenido: Buffer.from('fake-jpeg') });
    const m2 = await repo.guardarMensaje({ conversacionId: conv.id, direccion: 'in', cuerpo: '[Video]', tipo: 'video' });
    await repo.guardarAdjunto({ mensajeId: m2.id, conversacionId: conv.id, tipo: 'video', nombre: 'video.mp4', motivo: 'Los videos no se guardan' });

    const lista = await repo.listarMensajes(conv.id);
    const foto = lista.find(x => x.id === m1.id);
    assert.equal(foto.adjunto_disponible, true);
    assert.equal(foto.adjunto_tamano, 9, 'no registró el tamaño del archivo');
    const video = lista.find(x => x.id === m2.id);
    assert.equal(video.adjunto_disponible, false);
    assert.match(video.adjunto_motivo, /videos no se guardan/);

    const bajado = await repo.obtenerAdjunto(foto.adjunto_id);
    assert.equal(bajado.conversacion_id, conv.id, 'el archivo no sabe de qué conversación es: no se podría verificar el acceso');
    assert.equal(bajado.contenido.toString(), 'fake-jpeg');
  });

  test('borrar la conversación borra sus archivos', async () => {
    const { rows: [s] } = await pool.query(`SELECT id FROM whatsapp_sesion LIMIT 1`);
    const { rows: [conv] } = await pool.query(
      `INSERT INTO whatsapp_conversacion (sesion_id, jid, telefono) VALUES ($1, '56900000089@s.whatsapp.net', '56900000089') RETURNING id`, [s.id]);
    const m = await repo.guardarMensaje({ conversacionId: conv.id, direccion: 'in', cuerpo: '[Foto]', tipo: 'imagen' });
    const id = await repo.guardarAdjunto({ mensajeId: m.id, conversacionId: conv.id, tipo: 'imagen', contenido: Buffer.from('x') });
    await pool.query(`DELETE FROM whatsapp_conversacion WHERE id = $1`, [conv.id]);
    assert.equal(await repo.obtenerAdjunto(id), null, 'quedó un archivo huérfano en la base');
  });
});

describe('El bot', () => {
  test('acusa recibo de fotos y documentos y crea la tarea; a los stickers no les contesta', async () => {
    const { readFile } = await import('node:fs/promises');
    const codigo = await readFile(new URL('../../src/services/whatsapp/whatsappBot.js', import.meta.url), 'utf8');
    assert.match(codigo, /ARCHIVO_RECIBIDO[\s\S]*pasarAPersona/, 'un archivo no deja tarea para revisarlo');
    assert.match(codigo, /media\?\.tipo === 'sticker'\) return/, 'el bot le contesta a los stickers');
    assert.match(codigo, /TOPE_ARCHIVO = 10 \* 1024 \* 1024/);
  });
});
