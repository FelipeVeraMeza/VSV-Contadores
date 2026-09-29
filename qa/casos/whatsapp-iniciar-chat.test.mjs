// ============================================================================
// ESCRIBIRLE PRIMERO A UN CLIENTE DESDE EL CRM · 28-09-2026
// ----------------------------------------------------------------------------
// El panel solo podía contestar. Ahora busca al contacto en el CRM, abre el
// chat y manda el primer mensaje. Lo delicado:
//   · UNA persona = UNA conversación, aunque WhatsApp la identifique primero
//     por teléfono (lo que abre el CRM) y después por @lid (lo que contesta).
//   · La agenda de una organización no se ve desde otra.
// ============================================================================
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { pool, cerrar, alTerminar, limpiar } from '../arnes.mjs';
import * as repo from '../../src/services/whatsapp/whatsappRepo.js';

after(async () => { await limpiar(); await cerrar(); });

describe('El número', () => {
  test('se normaliza a 56XXXXXXXXX o se rechaza', () => {
    assert.equal(repo.numeroChileno('9 4958 1234'), '56949581234');
    assert.equal(repo.numeroChileno('+56 9 5155 8595'), '56951558595');
    assert.equal(repo.numeroChileno('Sin registro'), null);
    assert.equal(repo.numeroChileno('123'), null);
  });
});

describe('Una persona, una conversación', () => {
  test('la respuesta que llega como @lid sigue en el chat que abrió el CRM', async () => {
    const { rows: [s] } = await pool.query(`SELECT id FROM whatsapp_sesion LIMIT 1`);
    const tel = '56900000077';
    const { rows: [abierta] } = await pool.query(
      `INSERT INTO whatsapp_conversacion (sesion_id, jid, telefono) VALUES ($1, $2, $3) RETURNING id`,
      [s.id, `${tel}@s.whatsapp.net`, tel]);
    alTerminar(() => pool.query(`DELETE FROM whatsapp_conversacion WHERE sesion_id = $1 AND (id = $2 OR jid = '900000000000077@lid')`, [s.id, abierta.id]));

    const conv = await repo.obtenerOCrearConversacion(s.id, '900000000000077@lid', 'QA Cliente', tel);
    assert.equal(conv.id, abierta.id, 'la respuesta abrió una segunda conversación en vez de seguir en la primera');
    assert.equal(conv.nombre_contacto, 'QA Cliente', 'no tomó el nombre que trajo la respuesta');
    const { rows: [{ n }] } = await pool.query(
      `SELECT COUNT(*)::int n FROM whatsapp_conversacion WHERE sesion_id = $1 AND jid = '900000000000077@lid'`, [s.id]);
    assert.equal(n, 0);
  });

  test('un @lid sin teléfono conocido sigue abriendo su propia conversación', async () => {
    const { rows: [s] } = await pool.query(`SELECT id FROM whatsapp_sesion LIMIT 1`);
    const conv = await repo.obtenerOCrearConversacion(s.id, '900000000000078@lid', null, null);
    alTerminar(() => pool.query(`DELETE FROM whatsapp_conversacion WHERE id = $1`, [conv.id]));
    assert.equal(conv.jid, '900000000000078@lid');
  });
});

describe('La agenda', () => {
  test('encuentra clientes por nombre y solo con teléfonos válidos', async () => {
    const { rows: [o] } = await pool.query(`SELECT organizacion_id FROM whatsapp_sesion LIMIT 1`);
    const r = await repo.buscarContactos(o.organizacion_id, '');
    assert.ok(r.length > 0, 'la agenda vino vacía');
    for (const c of r) assert.match(c.telefono, /^56\d{9}$/, `teléfono inválido en la agenda: ${c.telefono}`);
    assert.equal(new Set(r.map(c => c.telefono)).size, r.length, 'el mismo número aparece dos veces');
  });

  test('otra organización no ve esta agenda', async () => {
    const r = await repo.buscarContactos('00000000-0000-0000-0000-000000000000', '');
    assert.equal(r.length, 0, 'la búsqueda cruzó organizaciones');
  });
});

describe('Plantillas', () => {
  test('se crean, se editan y al borrarlas dejan de aparecer', async () => {
    const { rows: [o] } = await pool.query(`SELECT organizacion_id FROM whatsapp_sesion LIMIT 1`);
    const org = o.organizacion_id;
    const nueva = await repo.guardarPlantilla(org, { nombre: 'QA plantilla', contenido: 'Hola {nombre}' });
    alTerminar(() => pool.query(`DELETE FROM whatsapp_plantilla WHERE id = $1`, [nueva.id]));
    const editada = await repo.guardarPlantilla(org, { id: nueva.id, nombre: 'QA plantilla', contenido: 'Hola {nombre} de {empresa}' });
    assert.equal(editada.contenido, 'Hola {nombre} de {empresa}');
    assert.ok((await repo.listarPlantillas(org)).some(p => p.id === nueva.id));
    assert.equal(await repo.borrarPlantilla(org, nueva.id), true);
    assert.ok(!(await repo.listarPlantillas(org)).some(p => p.id === nueva.id), 'la plantilla borrada sigue apareciendo');
  });

  test('no se puede editar la plantilla de otra organización', async () => {
    const { rows: [o] } = await pool.query(`SELECT organizacion_id FROM whatsapp_sesion LIMIT 1`);
    const p = await repo.guardarPlantilla(o.organizacion_id, { nombre: 'QA ajena', contenido: 'x' });
    alTerminar(() => pool.query(`DELETE FROM whatsapp_plantilla WHERE id = $1`, [p.id]));
    const r = await repo.guardarPlantilla('00000000-0000-0000-0000-000000000000', { id: p.id, nombre: 'hackeada', contenido: 'y' });
    assert.equal(r, null);
  });
});
