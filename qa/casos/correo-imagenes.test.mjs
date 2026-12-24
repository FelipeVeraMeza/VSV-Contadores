// ============================================================================
// IMÁGENES DENTRO DEL CORREO MASIVO · 24-12-2026
// ----------------------------------------------------------------------------
// Con el saludo de Navidad se vio que el editor mostraba la imagen y el cliente
// recibía el correo en blanco, o el código de la imagen escrito como texto.
// node --test qa/casos/correo-imagenes.test.mjs  (Postgres desechable, Resend simulado)
// ============================================================================
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { abrirPostgres, ORG } from '../rentaPostgres.mjs';
import { separarImagenes, ponerImagenes, imagenesParaEnviar, problemaImagenes, bytesDeData } from '../../src/lib/correoImagenes.js';
import { sanitizarHtmlCorreo, esHtmlCorreo } from '../../src/utils/htmlCorreo.js';
import { revisarCorreo } from '../../src/lib/correoReglas.js';
import { htmlATexto } from '../../src/lib/correoResend.js';

const leer = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const ANA = '44444444-4444-4444-8444-444444444444';
const b64 = (n, letra = 'A') => letra.repeat(Math.ceil(n / 3) * 4);
const PNG = `data:image/png;base64,${b64(150_000)}`;       // sobre los 102 KB en que corta Gmail
const JPG = `data:image/jpeg;base64,${b64(3000, 'B')}`;
const img = (src, extra = '') => `<img src="${src}"${extra}>`;

let pg, pool, co, ban, enviados = [], n = 0;
const real = globalThis.fetch;
const uno = async (s, a) => (await pool.query(s, a)).rows[0];
const llamar = async (fn, r = {}) => {
  const res = { c: 200, status(x) { this.c = x; return this; }, json(x) { this.j = x; return this; } };
  await fn({ user: { usuarioId: ANA, organizacionId: ORG, nombre: 'QA', rol: 'Administrador' }, query: {}, params: {}, body: {}, get() {}, headers: {}, ...r }, res);
  return res;
};
const empresa = async (nombre, correo) => (await uno(
  `INSERT INTO empresa (razon_social, email_corporativo, organizacion_id, responsable_id, rut_encrypted, rut_hash, activo, en_cartera) VALUES ($1::varchar,$2,$3,$4,'x',$1::varchar,true,true) RETURNING id`,
  [nombre, correo, ORG, ANA])).id;
const mandar = async (body) => {
  enviados = [];
  const r = await llamar(co.enviarCampana, { body });
  for (let i = 0; r.c === 200 && i < 200 && co.estadoCampana.activo; i++) await new Promise((f) => setTimeout(f, 50));
  return r;
};
const temporales = () => (existsSync('tmp') ? readdirSync('tmp').filter((f) => f.startsWith('imagen_')) : []);

before(async () => {
  pg = await abrirPostgres({ migraciones: ['../src/DatabaseThings/migrations/2026-12-04_renta_servicio.sql'] });
  ({ pool } = await import('../../src/database/db.js'));
  for (const f of ['esquema-correo', 'esquema-correo-extra', 'esquema-ov']) await pool.query(leer(`../fixtures/${f}.sql`));
  for (const m of ['2026-12-04_correo_resend_pro', '2026-12-05_correo_reglas']) await pool.query(leer(`../../src/DatabaseThings/migrations/${m}.sql`));
  await pool.query(`INSERT INTO usuario (id, nombre, activo, organizacion_id, rol, rut_encrypted, rut_hash, email_encrypted, email_hash, clave) VALUES ($1,'Ana',true,$2,'Administrador','x','a','x','a','x')`, [ANA, ORG]);
  Object.assign(process.env, { RESEND_API_KEY: 'prueba', RESEND_RPS: '100' });
  globalThis.fetch = async (url, o = {}) => {
    if (!String(url).startsWith('https://api.resend.com')) throw new Error(`Red bloqueada: ${url}`);
    enviados.push(JSON.parse(o.body)); return new Response(JSON.stringify({ id: `re_${++n}` }));
  };
  co = await import('../../src/controllers/correos.controllers.js');
  ban = await import('../../src/controllers/bandeja.controllers.js');
});
after(async () => { globalThis.fetch = real; await pg?.cerrar(); });

test('separar y poner: la misma imagen dos veces es una sola, y vuelve igual', () => {
  const html = `<p>a</p>${img(PNG)}${img(JPG)}${img(PNG)}`;
  const { cuerpo, imagenes } = separarImagenes(html);
  assert.deepEqual(imagenes.map((i) => i.cid), ['imagen_1', 'imagen_2']);
  assert.ok(!cuerpo.includes('base64')); assert.equal((cuerpo.match(/cid:imagen_1"/g) || []).length, 2);
  assert.equal(ponerImagenes(cuerpo, imagenes), html);
  assert.equal(bytesDeData(PNG), 150_000);
});
test('topes: cantidad, peso de las imágenes y peso junto a los adjuntos', () => {
  assert.equal(problemaImagenes([{ data: PNG }]), null);
  assert.match(problemaImagenes(Array(11).fill({ data: JPG })), /máximo es 10/);
  assert.match(problemaImagenes([{ data: `data:image/png;base64,${b64(3.2e6)}` }]), /3 MB/);
  assert.match(problemaImagenes([{ data: PNG }], 7 * 1024 * 1024), /7 MB/);
});
test('el saneo solo deja pasar imágenes incrustadas, y solo donde se piden', () => {
  assert.equal(sanitizarHtmlCorreo(`<p>a</p>${img(PNG)}`), '<p>a</p>');
  const con = (h, imagenes = 'todas') => sanitizarHtmlCorreo(h, { imagenes });
  assert.equal(con(img(JPG, ' onerror="alert(1)" class="x" width="9000" alt="Hola"')), `<img src="${JPG}" alt="Hola" width="600">`);
  for (const malo of ['https://x.cl/a.png', 'data:image/svg+xml;base64,AAAA', 'javascript:alert(1)', 'data:text/html;base64,AAAA', 'x']) assert.equal(con(img(malo)), '', malo);
  assert.equal(con(img(JPG), 'cid'), ''); assert.match(con(img('cid:imagen_1'), 'cid'), /cid:imagen_1/); assert.equal(con(img('cid:firma_vsv'), 'cid'), '');
  assert.ok(esHtmlCorreo(img(JPG)));
});
test('para Outlook lleva width; sin descripción usa el asunto, escapado', () => {
  const h = imagenesParaEnviar('<img src="cid:imagen_1" alt="" width="600"><img src="cid:imagen_2" alt="Logo">', 'Hola "A&B"');
  assert.match(h, /alt="Hola &quot;A&amp;B&quot;" width="600" style="[^"]*max-width:600px/);
  assert.match(h, /cid:imagen_2" alt="Logo" style/);
  assert.match(htmlATexto(h), /Logo/);
});
test('los avisos: el peso de la imagen ya no cuenta, y avisa si no hay texto', () => {
  assert.deepEqual(revisarCorreo('Feliz Navidad', `<p>Gracias por confiar en nosotros este año.</p>${img(PNG)}`), []);
  assert.deepEqual(revisarCorreo('Feliz Navidad', img(PNG)).map((a) => a.slice(0, 20)), ['Es solo una imagen. ']);
});

test('envío real: cada cliente recibe la imagen en línea, y se guarda una sola vez', async () => {
  const ids = [await empresa('UNO SPA', 'uno@x.cl'), await empresa('DOS SPA', 'dos@x.cl')];
  const cuerpo = `<p>Hola {{empresa}}</p>${img(PNG, ' alt="" width="600"')}`;
  const pre = await llamar(co.previewCampana, { body: { empresaIds: ids, asunto: 'Feliz Navidad, {{empresa}}', cuerpo } });
  assert.equal(pre.j.total, 2); assert.ok(JSON.stringify(pre.j).length < 10_000, 'la previa no repite la imagen por cliente');
  assert.match(pre.j.destinatarios[0].cuerpo, /cid:imagen_1/);

  const r = await mandar({ empresaIds: ids, asunto: 'Feliz Navidad, {{empresa}}', cuerpo });
  assert.equal(r.c, 200, r.j?.message); assert.equal(enviados.length, 2);
  for (const e of enviados) {
    assert.match(e.html, /<img src="cid:imagen_1" alt="Feliz Navidad, (UNO|DOS) SPA" width="600"/);
    assert.ok(!e.html.includes('base64') && e.html.length < 102_000, 'Gmail no lo corta');
    assert.deepEqual(e.attachments.map((a) => [a.filename, a.content_id]), [['imagen_1.png', 'imagen_1']]);
    assert.equal(e.attachments[0].content, PNG.split(',')[1]);
  }
  assert.deepEqual(temporales(), [], 'los archivos temporales se borran');

  const camp = await uno('SELECT id, cuerpo FROM correo_campana ORDER BY created_at DESC LIMIT 1');
  assert.ok(camp.cuerpo.includes(PNG));
  const env = await uno('SELECT id, cuerpo_final FROM correo_envio WHERE campana_id = $1 LIMIT 1', [camp.id]);
  assert.ok(env.cuerpo_final.length < 500);
  // En «Enviados» se ve tal como salió, por cliente y por campaña.
  const det = await llamar(ban.detalleEnviado, { params: { id: env.id } });
  assert.ok(det.j.envio.cuerpo_final.includes(PNG)); assert.equal('cuerpo_campana' in det.j.envio, false);
  const cam = await llamar(co.detalleCampana, { params: { id: camp.id } });
  assert.deepEqual(cam.j.imagenes, [{ cid: 'imagen_1', data: PNG }]);
});
test('Enviados: un automático sin nombre anotado muestra el de su empresa', async () => {
  const id = await empresa('ENTRE PLANCHAS SPA', 'ep@x.cl');
  const e = await uno(`INSERT INTO correo_envio (organizacion_id, empresa_id, destinatario, asunto_final, estado, enviado_at) VALUES ($1,$2,'ep@x.cl','Renta','enviado',now()) RETURNING id`, [ORG, id]);
  const det = await llamar(ban.detalleEnviado, { params: { id: e.id } });
  assert.equal(det.j.envio.razon_social, 'ENTRE PLANCHAS SPA');
  const lista = await llamar(ban.listarEnviados, { query: { q: 'planchas' } });
  assert.deepEqual(lista.j.enviados.map((x) => [x.id, x.razon_social]), [[e.id, 'ENTRE PLANCHAS SPA']]);
});
test('solo la imagen, sin texto: llega como imagen y nunca como código', async () => {
  const id = await empresa('TRES SPA', 'tres@x.cl');
  const cuerpo = img(JPG, ' alt="" width="600"');
  assert.equal((await llamar(co.previewCampana, { body: { empresaIds: [id], asunto: 'Feliz Navidad', cuerpo: separarImagenes(cuerpo).cuerpo } })).j.total, 1);
  const r = await mandar({ empresaIds: [id], asunto: 'Feliz Navidad', cuerpo, soloPrueba: true, correoPrueba: 'yo@x.cl' });
  assert.equal(r.c, 200, r.j?.message);
  assert.deepEqual(enviados[0].to, ['yo@x.cl']);
  assert.match(enviados[0].html, /<img src="cid:imagen_1"/); assert.ok(!/&lt;img|base64/.test(enviados[0].html));
  assert.equal(enviados[0].attachments.length, 1);
});
test('el cliente no puede darse de baja solo: ni al pie ni con el botón de Gmail', async () => {
  const id = await empresa('PIE SPA', 'pie@x.cl');
  const cuerpo = `${img(JPG, ' width="600"')}<p>Felices fiestas</p>`;
  await mandar({ empresaIds: [id], asunto: 'Saludo sin pie', cuerpo });
  assert.equal(enviados.length, 1);
  assert.doesNotMatch(JSON.stringify(enviados[0]), /suscripción|Recibes este correo|\/baja|List-Unsubscribe|responde este correo/i);
  // La ley pide una dirección en la publicidad: se responde, y lo ve el equipo.
  await mandar({ empresaIds: [id], asunto: 'Oferta', cuerpo, comercial: true });
  assert.equal(enviados.length, 1);
  assert.match(enviados[0].html, /Si no te interesan estas ofertas, responde este correo/);
  assert.doesNotMatch(JSON.stringify(enviados[0]), /\/baja|List-Unsubscribe/i);
});

test('lo que no se puede enviar se dice, no se manda en blanco', async () => {
  const id = await empresa('CUATRO SPA', 'cuatro@x.cl');
  const base = { empresaIds: [id], asunto: 'Hola' };
  assert.match((await mandar({ ...base, cuerpo: `<p>${img('https://x.cl/a.png')}</p>` })).j.message, /Falta el asunto o el texto/);
  assert.match((await mandar({ ...base, cuerpo: `<p>a</p>${img('cid:imagen_1')}` })).j.message, /llegó incompleta/);
  assert.match((await mandar({ ...base, cuerpo: `<p>a</p>${img(`data:image/png;base64,${b64(3.2e6)}`)}` })).j.message, /3 MB/);
  assert.equal(enviados.length, 0);
});
test('una plantilla guarda su imagen', async () => {
  const cuerpo = `<p>Felices fiestas</p>${img(PNG, ' width="600"')}`;
  const r = await llamar(co.guardarPlantillaCorreo, { body: { nombre: 'Navidad', asunto: 'Feliz Navidad', cuerpo } });
  assert.equal(r.c, 200, r.j?.message);
  assert.ok((await uno('SELECT cuerpo FROM correo_plantilla WHERE id = $1', [r.j.plantillaId])).cuerpo.includes(PNG));
});
test('las respuestas y los correos sin imágenes siguen igual', async () => {
  const r = await llamar(ban.responderCorreoRecibido, { params: { id: ANA }, body: { cuerpo: img(JPG) } });
  assert.equal(r.j.message, 'Falta el texto de la respuesta.');
  const id = await empresa('CINCO SPA', 'cinco@x.cl');
  await mandar({ empresaIds: [id], asunto: 'Hola', cuerpo: 'Texto plano\n\nde siempre' });
  assert.equal(enviados[0].attachments, undefined); assert.match(enviados[0].html, /<p style="margin:0 0 14px">Texto plano<\/p>/);
});
