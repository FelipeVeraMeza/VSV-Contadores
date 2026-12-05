// ============================================================================
// CORREO CON RESEND PRO · 04-12-2026
// node --test qa/casos/correo-resend.test.mjs
// Postgres desechable y Resend simulado: no sale ningún correo.
// ============================================================================
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { abrirPostgres, ORG } from '../rentaPostgres.mjs';
import {
  verificarFirmaWebhook, firmarComoResend, htmlATexto, etiquetasResend, encabezadosBaja, urlBajaApiDesde,
  direccionRespuesta, envioDesdeDireccion, esRespuestaAutomatica, estadoEntregaNuevo, validarProgramado, esEnlaceDePago,
} from '../../src/lib/correoResend.js';

const SECRETO = 'whsec_' + Buffer.from('secreto-de-prueba').toString('base64');
const EMP = '33333333-3333-4333-8333-333333333333';
const USR = '44444444-4444-4444-8444-444444444444';
const COB = '55555555-5555-4555-8555-555555555555';
const leer = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
let pg, enviarCorreo, webhookResend, registro, enviados = [], falla = null, n = 0;
const fetchReal = globalThis.fetch;

const q = async (sql, args) => { const { pool } = await import('../../src/database/db.js'); return (await pool.query(sql, args)).rows; };
const fila = async (id) => (await q('SELECT * FROM correo_envio WHERE id = $1', [id]))[0];

before(async () => {
  pg = await abrirPostgres();
  const mig = leer('../../src/DatabaseThings/migrations/2026-12-04_correo_resend_pro.sql');
  const { pool } = await import('../../src/database/db.js');
  await pool.query(leer('../fixtures/esquema-correo.sql'));
  await pool.query(mig);
  await pool.query(mig);   // se puede correr dos veces
  await pool.query(`INSERT INTO usuario (id, nombre, activo, organizacion_id, rut_encrypted, rut_hash, email_encrypted, email_hash, clave)
    VALUES ($1,'Ana QA',true,$2,'x','x','x','x','x')`, [USR, ORG]);
  await pool.query(`INSERT INTO empresa (id, razon_social, organizacion_id, responsable_id, rut_encrypted, rut_hash) VALUES ($1,'ALFA SPA',$2,$3,'x','x')`, [EMP, ORG, USR]);
  await pool.query(`INSERT INTO cobro_mensual (id, organizacion_id, empresa_id, periodo, folio) VALUES ($1,$2,$3,'2026-11-01','1700')`, [COB, ORG, EMP]);
  process.env.RESEND_API_KEY = 'clave-de-prueba';
  process.env.RESEND_WEBHOOK_SECRET = SECRETO;
  process.env.CORREO_RESPUESTAS_DOMINIO = 'respuestas.prueba.cl';
  process.env.CORREO_RESPUESTAS_SECRETO = 'abc';
  globalThis.fetch = async (url, op = {}) => {
    if (!String(url).startsWith('https://api.resend.com')) throw new Error(`Red bloqueada en la prueba: ${url}`);
    const r = (status, j) => new Response(JSON.stringify(j), { status });
    if (falla) return r(falla, { message: 'simulado' });
    if (String(url).includes('/receiving/')) return r(200, { text: 'Ya pagué', html: '<p>Ya pagué</p><script>x</script>', headers: {} });
    const p = JSON.parse(op.body || '{}');
    enviados.push({ ...p, clave: op.headers['Idempotency-Key'] });
    return r(200, { id: `re_${++n}` });
  };
  ({ enviarCorreo } = await import('../../src/utils/mailer.js'));
  ({ webhookResend } = await import('../../src/controllers/resendWebhook.controllers.js'));
  registro = await import('../../src/utils/registroEnvio.js');
});
after(async () => { globalThis.fetch = fetchReal; await pg?.cerrar(); });

// Un aviso de Resend tal como llega: cuerpo crudo y firmado.
async function avisar(type, data, { id = `msg_${++n}`, firma, creado = new Date() } = {}) {
  const cuerpo = JSON.stringify({ type, created_at: creado.toISOString(), data });
  const ts = String(Math.floor(Date.now() / 1000));
  const h = { 'svix-id': id, 'svix-timestamp': ts, 'svix-signature': firma || firmarComoResend({ secreto: SECRETO, id, timestamp: ts, cuerpo }) };
  const res = { status(c) { this.codigo = c; return this; }, json(j) { this.cuerpo = j; return this; } };
  await webhookResend({ get: (k) => h[k], body: Buffer.from(cuerpo) }, res);
  return res;
}
const mandar = async (extra = {}) => {
  const o = { to: 'a@alfa.cl', subject: 'Factura', html: '<p>Hola</p>', from: '"Ana" <ana@firma.cl>', registro: { tipo: 'factura', cobroId: COB, folio: 1700, guardarCuerpo: true }, ...extra };
  await enviarCorreo(o);
  return o;
};

test('firma: solo pasa lo firmado, reciente y sin cambios', () => {
  const b = { secreto: SECRETO, id: 'm1', timestamp: '1000', cuerpo: '{"a":1}' };
  const firmas = firmarComoResend(b);
  assert.equal(verificarFirmaWebhook({ ...b, firmas, ahoraSeg: 1000 }), true);
  assert.equal(verificarFirmaWebhook({ ...b, firmas, cuerpo: '{"a":2}', ahoraSeg: 1000 }), false);
  assert.equal(verificarFirmaWebhook({ ...b, firmas, ahoraSeg: 5000 }), false);
  assert.equal(verificarFirmaWebhook({ ...b, firmas, secreto: '', ahoraSeg: 1000 }), false);
});
test('reglas: texto, etiquetas, baja, dirección de respuesta, automáticas, hora', () => {
  assert.equal(htmlATexto('<p>Pagar <a href="https://x.cl">aquí</a></p>'), 'Pagar aquí (https://x.cl)');
  assert.deepEqual(etiquetasResend({ tipo: 'Cotización ñ', vacio: '' }), [{ name: 'tipo', value: 'Cotizacion_n' }]);
  assert.deepEqual(encabezadosBaja(null), {});
  assert.equal(urlBajaApiDesde('https://s.cl/octopus/baja?t=abc', 'https://api.cl/api/'), 'https://api.cl/api/baja?t=abc');
  const d = direccionRespuesta(EMP, 'r.cl', 'k');
  assert.equal(envioDesdeDireccion([`"X" <${d}>`], 'k'), EMP);
  assert.equal(envioDesdeDireccion([d], 'otra'), null);
  assert.equal(esRespuestaAutomatica({ asunto: 'Fuera de oficina' }), true);
  assert.equal(esRespuestaAutomatica({ asunto: 'Re: Factura' }), false);
  assert.equal(estadoEntregaNuevo('entregado', 'enviado'), 'entregado');
  assert.equal(validarProgramado(new Date(Date.now() - 1000)).ok, false);
  assert.equal(validarProgramado('').fecha, null);
  assert.equal(esEnlaceDePago('https://www.flow.cl/app/web/pay.php?token=1'), true);
  assert.equal(esEnlaceDePago('https://otro.cl/?u=flow.cl.malo'), false);
});
test('todo correo queda anotado con su id de Resend, su empresa y su respuesta amarrada', async () => {
  const o = await mandar();
  const f = await fila(o.envioId);
  assert.equal(f.proveedor_id, o.proveedorId);
  assert.equal(f.empresa_id, EMP); assert.equal(f.organizacion_id, ORG); assert.equal(f.estado, 'enviado');
  const p = enviados.at(-1);
  assert.equal(p.text, 'Hola'); assert.equal(p.clave, `envio-${f.id}`);
  assert.deepEqual(p.reply_to[0], 'ana@firma.cl');
  assert.equal(envioDesdeDireccion(p.reply_to, 'abc'), f.id);
});
test('lo interno no guarda el contenido ni lleva dirección de seguimiento', async () => {
  const o = { to: 'e@e.cl', subject: 'Restablece tu clave', html: '<a href="https://x/?token=SECRETO">x</a>', tipo: 'interno' };
  await enviarCorreo(o);
  const f = await fila(o.envioId);
  assert.equal(f.tipo, 'interno'); assert.equal(f.cuerpo_final, null);
  assert.equal(enviados.at(-1).reply_to, undefined);
});
test('quien anota por su cuenta no duplica la fila y conserva el id', async () => {
  const id = crypto.randomUUID();
  const antes = (await q('SELECT count(*)::int n FROM correo_envio'))[0].n;
  const o = { to: 'a@alfa.cl', subject: 'Rec', html: '<p>x</p>', registro: false, seguimientoId: id, tipo: 'recordatorio' };
  await enviarCorreo(o);
  await registro.anotarEnvio(null, { id, proveedorId: o.proveedorId, tipo: 'recordatorio', organizacionId: ORG, empresaId: EMP, destinatario: 'a@alfa.cl' });
  assert.equal((await q('SELECT count(*)::int n FROM correo_envio'))[0].n, antes + 1);
  assert.equal((await fila(id)).proveedor_id, o.proveedorId);
  assert.equal(envioDesdeDireccion(enviados.at(-1).reply_to, 'abc'), id);
});
test('entregado, abierto y clic de pago; el repetido no suma dos veces', async () => {
  const o = await mandar(); const d = { email_id: o.proveedorId, to: ['a@alfa.cl'] };
  assert.equal((await avisar('email.opened', d, { id: 'fijo' })).codigo, 200);
  assert.equal((await avisar('email.opened', d, { id: 'fijo' })).cuerpo.resultado, 'repetido');
  await avisar('email.delivered', d);
  await avisar('email.sent', d);
  await avisar('email.clicked', { ...d, click: { link: 'https://www.flow.cl/app/web/pay.php?token=1' } });
  await avisar('email.clicked', { ...d, click: { link: 'https://www.flow.cl/app/web/pay.php?token=1' } });
  const f = await fila(o.envioId);
  assert.equal(f.estado_entrega, 'entregado'); assert.equal(f.aperturas, 1); assert.equal(f.clics, 2); assert.ok(f.clic_pago_at);
  assert.equal((await q(`SELECT count(*)::int n FROM cobro_gestion WHERE cobro_id=$1 AND texto LIKE 'Se abrió%'`, [COB]))[0].n, 1);
});
test('rebote duro: queda rebotado, la dirección marcada y el responsable avisado', async () => {
  const o = await mandar({ to: 'malo@alfa.cl' });
  await avisar('email.bounced', { email_id: o.proveedorId, to: ['malo@alfa.cl'], bounce: { type: 'Permanent', message: 'no existe' } });
  const f = await fila(o.envioId);
  assert.equal(f.estado, 'rebotado'); assert.equal(f.rebote_tipo, 'duro');
  assert.equal((await q(`SELECT count(*)::int n FROM correo_invalido WHERE correo='malo@alfa.cl'`))[0].n, 1);
  assert.equal((await q(`SELECT usuario_id FROM notificacion WHERE tipo='correo_rebotado'`))[0]?.usuario_id, USR);
});
test('spam: se da de baja solo', async () => {
  const o = await mandar({ to: 'spam@alfa.cl' });
  await avisar('email.complained', { email_id: o.proveedorId, to: ['spam@alfa.cl'] });
  assert.equal((await q(`SELECT origen FROM correo_baja WHERE correo='spam@alfa.cl'`))[0]?.origen, 'spam');
});
test('el aviso que llega antes que la fila pide reintento; el viejo sin fila se acepta', async () => {
  assert.equal((await avisar('email.delivered', { email_id: 're_nadie' })).codigo, 503);
  assert.equal((await avisar('email.delivered', { email_id: 're_nadie' }, { creado: new Date(Date.now() - 600000) })).codigo, 200);
});
test('firma falsa: 401 y no cambia nada', async () => {
  const o = await mandar();
  assert.equal((await avisar('email.bounced', { email_id: o.proveedorId, to: ['a@alfa.cl'] }, { firma: 'v1,AAAA' })).codigo, 401);
  assert.equal((await fila(o.envioId)).estado, 'enviado');
});
test('respuesta del cliente: entra a la bandeja, saneada y en la ficha del cobro', async () => {
  const o = await mandar();
  const para = enviados.at(-1).reply_to[1];
  const r = await avisar('email.received', { email_id: 'in_1', from: 'Cliente <a@alfa.cl>', to: [para], subject: 'Re: Factura', attachments: [] });
  assert.equal(r.codigo, 200, JSON.stringify(r.cuerpo));
  const [c] = await q(`SELECT * FROM correo_recibido WHERE proveedor_id='in_1'`);
  assert.equal(c.empresa_id, EMP); assert.equal(c.envio_id, o.envioId); assert.ok(!/script/.test(c.cuerpo_html));
  assert.equal((await q(`SELECT count(*)::int n FROM notificacion WHERE tipo='correo_respuesta'`))[0].n, 1);
  assert.equal((await avisar('email.received', { email_id: 'in_2', from: 'x@x.cl', to: ['otro@respuestas.prueba.cl'] })).cuerpo.resultado, 'ignorado');
});
test('programado: queda programado, y si Resend falla NO sale por otra vía', async () => {
  const cuando = new Date(Date.now() + 3600000).toISOString();
  const o = await mandar({ programadoPara: cuando });
  assert.equal((await fila(o.envioId)).estado, 'programado'); assert.equal(enviados.at(-1).scheduled_at, cuando);
  await avisar('email.sent', { email_id: o.proveedorId });
  assert.equal((await fila(o.envioId)).estado, 'enviado');
  falla = 422;
  await assert.rejects(mandar({ programadoPara: cuando }), /programar/);
  falla = null;
  assert.equal((await q(`SELECT count(*)::int n FROM correo_envio WHERE estado='fallido'`))[0].n, 1);
});
test('cuota del mes sin tope diario', async () => {
  const { cuotaDelDia } = await import('../../src/controllers/correos.controllers.js');
  const c = await cuotaDelDia(ORG);
  assert.equal(c.periodo, 'mes'); assert.equal(c.limite, 50000); assert.ok(c.enviados > 0); assert.equal(c.quedan, c.limite - c.enviados);
});
test('la vuelta atrás funciona', async () => {
  const { pool } = await import('../../src/database/db.js');
  await pool.query(leer('../../src/DatabaseThings/migrations/ROLLBACK_2026-12-04_correo_resend_pro.sql'));
});
