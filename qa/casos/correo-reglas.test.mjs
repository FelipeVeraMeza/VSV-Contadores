// Automatizaciones, aprobaciones, «Me interesa» y opciones del envío · 05-12-2026
// node --test qa/casos/correo-reglas.test.mjs   (Postgres desechable, Resend simulado)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { abrirPostgres, ORG } from '../rentaPostgres.mjs';
import { REGLAS, primerNombre, sugerirCorreo, revisarCorreo, etapaRecordatorio, conMarca, proximaHora, numeroDe } from '../../src/lib/correoReglas.js';
import { htmlConstancia } from '../../src/components/comunicaciones/constancia.js';

const leer = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const ANA = '44444444-4444-4444-8444-444444444444'; const BEA = '44444444-4444-4444-8444-444444444445';
const LUNES = new Date('2026-12-07T15:00:00Z'); const DOMINGO = new Date('2026-12-06T15:00:00Z');
let pg, pool, co, auto, reglas, pub, seg, enviados = [], n = 0;
const real = globalThis.fetch;
const q = async (s, a) => (await pool.query(s, a)).rows;
const uno = async (s, a) => (await q(s, a))[0];
const llamar = async (fn, { user = ANA, ...r } = {}) => {
  const res = { c: 200, status(x) { this.c = x; return this; }, json(x) { this.j = x; return this; }, set() { return this; }, type() { return this; }, send(x) { this.j = x; return this; } };
  await fn({ user: { usuarioId: user, organizacionId: ORG, nombre: 'QA', rol: 'Administrador' }, query: {}, params: {}, body: {}, get() {}, headers: {}, ...r }, res);
  return res;
};
const empresa = async (nombre, correo, extra = {}) => {
  const f = { razon_social: nombre, email_corporativo: correo, organizacion_id: ORG, responsable_id: ANA, rut_encrypted: 'x', rut_hash: String(Math.random()), activo: true, en_cartera: true, nombre_rep: 'JUAN PEREZ', ...extra };
  const k = Object.keys(f);
  return (await uno(`INSERT INTO empresa (${k}) VALUES (${k.map((_, i) => `$${i + 1}`)}) RETURNING id`, Object.values(f))).id;
};
const prender = (clave, config = {}, desde = '2020-01-01') => pool.query(
  `INSERT INTO correo_regla (organizacion_id, clave, activa, activa_desde, config) VALUES ($1,$2,true,$3,$4) ON CONFLICT (organizacion_id, clave) DO UPDATE SET activa = true, activa_desde = $3, config = $4`, [ORG, clave, desde, JSON.stringify(config)]);
const apagar = (clave) => pool.query('UPDATE correo_regla SET activa = false WHERE clave = $1', [clave]);
const campana = async (ids, extra = {}, user) => {
  const r = await llamar(co.enviarCampana, { user, body: { empresaIds: ids, asunto: 'Hola {{empresa}}', cuerpo: '<p>Texto de prueba</p>', ...extra } });
  for (let i = 0; r.c === 200 && i < 200; i++) {
    if (!(await uno(`SELECT 1 AS x FROM correo_campana WHERE estado = 'enviando'`))) break;
    await new Promise((f) => setTimeout(f, 100));
  }
  await new Promise((f) => setTimeout(f, 150));
  return r;
};

before(async () => {
  // Sin la cartola de la renta: esquema-correo-extra ya trae movimientos_bancarios
  // y crearla dos veces botaba las 15 pruebas (desde el 10-12-2026).
  pg = await abrirPostgres({ migraciones: ['../src/DatabaseThings/migrations/2026-12-04_renta_servicio.sql'] });
  ({ pool } = await import('../../src/database/db.js'));
  for (const f of ['esquema-correo', 'esquema-correo-extra', 'esquema-ov']) await pool.query(leer(`../fixtures/${f}.sql`));
  await pool.query(leer('../../src/DatabaseThings/migrations/2026-12-04_correo_resend_pro.sql'));
  const m = leer('../../src/DatabaseThings/migrations/2026-12-05_correo_reglas.sql');
  await pool.query(m); await pool.query(m);
  for (const [id, nom] of [[ANA, 'Ana'], [BEA, 'Bea']]) await pool.query(`INSERT INTO usuario (id, nombre, activo, organizacion_id, rol, rut_encrypted, rut_hash, email_encrypted, email_hash, clave) VALUES ($1,$2::varchar,true,$3,'Administrador','x',$2::varchar,'x',$2::varchar,'x')`, [id, nom, ORG]);
  Object.assign(process.env, { RESEND_API_KEY: 'prueba', RESEND_RPS: '100' });
  globalThis.fetch = async (url, o = {}) => {
    if (!String(url).startsWith('https://api.resend.com')) throw new Error(`Red bloqueada: ${url}`);
    enviados.push(JSON.parse(o.body)); return new Response(JSON.stringify({ id: `re_${++n}` }));
  };
  co = await import('../../src/controllers/correos.controllers.js');
  auto = await import('../../src/controllers/correoReglas.controllers.js');
  reglas = await import('../../src/services/correo/reglas.js');
  pub = await import('../../src/controllers/correoPublico.controllers.js');
  seg = await import('../../src/controllers/segmentosCorreo.controllers.js');
});
after(async () => { globalThis.fetch = real; await pg?.cerrar(); });

test('reglas puras', () => {
  assert.equal(primerNombre('FERNANDA LUCIA'), 'Fernanda'); assert.equal(primerNombre('76.1'), '');
  assert.equal(sugerirCorreo('a@gmial.com'), 'a@gmail.com'); assert.equal(sugerirCorreo('a@gmail.com'), null); assert.equal(sugerirCorreo('a@miempresa.cl'), null);
  assert.equal(revisarCorreo('Tu factura', '<p>Hola</p>').length, 0);
  assert.ok(revisarCorreo('GANA DINERO URGENTE', '<a href="#">x</a>').length >= 3);
  assert.deepEqual([etapaRecordatorio(0, true), etapaRecordatorio(1, true), etapaRecordatorio(4, true), etapaRecordatorio(4, false)], [1, 2, 3, 1]);
  assert.ok(conMarca('<p>x</p>', 'factura').includes('Simple Pyme')); assert.equal(conMarca('<p>x</p>', 'interno'), '<p>x</p>');
  assert.equal(conMarca(conMarca('<p>x</p>', 'factura'), 'factura'), conMarca('<p>x</p>', 'factura'));
  assert.equal(proximaHora(10, new Date('2026-12-07T15:00:00Z')), '2026-12-08T13:00:00.000Z');
  assert.equal(numeroDe('tope_mensual', { max: 999 }), 8);
  assert.ok(!htmlConstancia({ destinatario: 'a@a.cl', asuntoFinal: '<img src=x onerror=1>' }).includes('<img'));
});
test('escribir con IA: solo viaja el tema, y un texto malo o una marca inventada no pasan', async () => {
  const { redactarCorreo, leerBorrador } = await import('../../src/services/correo/redactar.js');
  process.env.GROQ_API_KEY = 'x'; let cuerpo;
  const pedir = async (_u, o) => { cuerpo = o.body; return new Response(JSON.stringify({ choices: [{ message: { content: '<think>a {b}</think>{"asunto":"Hola {{rut}}","parrafos":["Hola {{nombre}}:","<b>uno</b> {{inventada}}"]}' } }] })); };
  const b = await redactarCorreo('ofrecer la renta', { pedir });
  assert.equal(b.asunto, 'Hola'); assert.equal(b.cuerpo, '<p>Hola {{nombre|equipo}}:</p><p>&lt;b&gt;uno&lt;/b&gt;</p>');
  assert.match(cuerpo, /ofrecer la renta/); assert.ok(!/@|\$\d/.test(cuerpo));
  assert.equal(leerBorrador('no es json'), null); assert.equal(leerBorrador('{"asunto":"x","parrafos":[]}'), null);
  await assert.rejects(redactarCorreo('a'), /un poco más/);
  await assert.rejects(redactarCorreo('ofrecer la renta', { pedir: async () => new Response('', { status: 429 }) }), /ocupada/);
});
test('todo parte apagado: con la base recién creada no sale nada', async () => {
  await empresa('NUEVA SPA', 'nueva@a.cl', { created_at: new Date(Date.now() - 864e5 * 1.2) });
  await reglas.pasadaReglas({ ahora: LUNES });
  assert.equal(enviados.length, 0);
  const { j } = await llamar(auto.verReglas);
  assert.equal(j.reglas.length, REGLAS.length); assert.ok(j.reglas.every((r) => !r.activa));
});
test('bienvenida: de lunes a viernes, una vez, y solo a clientes posteriores a activarla', async () => {
  await prender('bienvenida');
  await reglas.pasadaReglas({ ahora: DOMINGO }); assert.equal(enviados.length, 0);
  await reglas.pasadaReglas({ ahora: LUNES }); await reglas.pasadaReglas({ ahora: LUNES });
  assert.equal(enviados.length, 1); assert.match(enviados[0].html, /Hola Juan/);
  await prender('bienvenida', {}, new Date().toISOString()); await empresa('VIEJA SPA', 'vieja@a.cl', { created_at: new Date(Date.now() - 864e5 * 1.5) });
  await reglas.pasadaReglas({ ahora: LUNES }); assert.equal(enviados.length, 1);
  await apagar('bienvenida');
});
test('las ofertas se frenan con deuda, baja, preferencia, otra oferta reciente y el máximo', async () => {
  const id = await empresa('FRENO SPA', 'freno@a.cl'); const e = await uno('SELECT * FROM empresa WHERE id = $1', [id]);
  const f = (x = {}) => reglas.motivoFreno(ORG, e, { oferta: true, ...x });
  assert.equal(await f(), null);
  await pool.query(`INSERT INTO cobro_mensual (organizacion_id, empresa_id, periodo, estado, fecha_vencimiento) VALUES ($1,$2,'2026-11-01','PENDIENTE_PAGO','2020-01-01')`, [ORG, id]);
  assert.match(await f(), /vencidas/); await pool.query('DELETE FROM cobro_mensual');
  await pool.query(`INSERT INTO correo_envio (organizacion_id, empresa_id, destinatario, estado) VALUES ($1,$2,'x','enviado')`, [ORG, id]);
  assert.match(await f({ max: 1 }), /máximo/);
  await pool.query('UPDATE correo_envio SET comercial = true WHERE empresa_id = $1', [id]); assert.match(await f(), /esta semana/);
  await pool.query(`INSERT INTO correo_preferencia (organizacion_id, correo, ofertas) VALUES ($1,'freno@a.cl',false)`, [ORG]); assert.match(await f(), /no quiere/);
  await pool.query(`INSERT INTO correo_baja (organizacion_id, correo) VALUES ($1,'freno@a.cl')`, [ORG]); assert.match(await f(), /baja/);
});
test('oficina virtual: invita a las 24 h, crea la tarea al tercer día y avisa si vuelve', async () => {
  const { encrypt } = await import('../../src/utils/crypto.js');
  enviados = [];
  await pool.query(`INSERT INTO ov_solicitud (organizacion_id, numero, codigo, token_hash, token_enc, estado, correo, monto, plan_meses, origen, created_at)
    VALUES ($1,1,'OV-1','h1',$2,'pago_pendiente','ov@a.cl',53550,12,'web', now() - interval '4 days'), ($1,2,'OV-2','h2',$2,'pago_pendiente','hoy@a.cl',53550,12,'web', now())`, [ORG, encrypt('t')]);
  await prender('ov_invitar'); await prender('ov_llamar'); await prender('ov_volvio');
  await reglas.pasadaReglas({ ahora: LUNES }); await reglas.pasadaReglas({ ahora: LUNES });
  assert.deepEqual(enviados.map((x) => x.to[0]), ['ov@a.cl']);
  assert.equal((await q(`SELECT 1 FROM tarea WHERE titulo LIKE 'Contactar a ov@a.cl%'`)).length, 1);
  await reglas.avisarVueltaOv('OV-1'); await reglas.avisarVueltaOv('OV-1'); await reglas.avisarVueltaOv('OV-2');
  assert.equal((await q(`SELECT 1 FROM notificacion WHERE titulo LIKE '%volvió a ver%'`)).length, 1);
  for (const r of ['ov_invitar', 'ov_llamar', 'ov_volvio']) await apagar(r);
});
test('todas las demás reglas corren sin error de SQL', async () => {
  const errores = []; const ce = console.error; console.error = (...a) => errores.push(a.join(' '));
  await empresa('TIPEO SPA', 'x@gmial.com');
  try {
    for (const r of REGLAS.filter((x) => !['bienvenida', 'ov_invitar', 'ov_llamar', 'ov_volvio', 'flow_aprobar', 'correo_nuevo'].includes(x.clave))) await prender(r.clave);
    await reglas.pasadaReglas({ ahora: LUNES });
    await pool.query('UPDATE correo_regla SET activa = false');
    await prender('correo_nuevo'); await pool.query(`UPDATE empresa SET email_corporativo = NULL WHERE razon_social <> 'TIPEO SPA' AND email_corporativo LIKE '%@a.cl'`);
    await reglas.pasadaReglas({ ahora: LUNES });
  } finally { console.error = ce; await pool.query('UPDATE correo_regla SET activa = false'); }
  assert.deepEqual(errores, []);
  assert.match((await uno(`SELECT descripcion FROM notificacion WHERE titulo LIKE 'Revisa el correo de TIPEO%'`)).descripcion, /x@gmail\.com/);
});
test('campaña: botón, dos asuntos, un correo por persona y nada a quien no quiere ofertas', async () => {
  enviados = [];
  const ids = [await empresa('A1', 'uno@b.cl'), await empresa('A2', 'uno@b.cl'), await empresa('A3', 'dos@b.cl'), await empresa('A4', 'no@b.cl')];
  await pool.query(`INSERT INTO correo_preferencia (organizacion_id, correo, ofertas) VALUES ($1,'no@b.cl',false)`, [ORG]);
  const r = await campana(ids, { comercial: true, botonInteresa: true, asuntoB: 'Otro para {{empresa}}' });
  assert.equal(r.c, 200, JSON.stringify(r.j));
  assert.deepEqual(enviados.map((x) => x.to[0]).sort(), ['dos@b.cl', 'uno@b.cl']);
  assert.deepEqual(enviados.map((x) => x.subject).sort(), ['Hola A1', 'Otro para A3']);
  assert.match(enviados[0].html, /baja\/interes\?e=/); assert.doesNotMatch(enviados[0].html, /baja\/preferencias|\/baja\?t=|suscripción/); assert.match(enviados[0].html, /responde este correo/); assert.match(enviados[0].html, /Oficinas Tributarias/);
  assert.equal((await q(`SELECT 1 FROM correo_envio WHERE comercial AND variante IN ('A','B') AND tipo = 'campana'`)).length, 2);
});
test('«Me interesa»: abrir no hace nada, confirmar crea UNA tarea, y la firma se exige', async () => {
  const url = new URL(enviados[0].html.match(/https:[^"]*\/baja\/interes\?[^"]+/)[0].replace(/&amp;/g, '&')); const query = Object.fromEntries(url.searchParams);
  const antes = (await q('SELECT 1 FROM correo_interes')).length;
  assert.equal((await llamar(pub.verInteres, { query })).c, 200); assert.equal((await q('SELECT 1 FROM correo_interes')).length, antes);
  await llamar(pub.confirmarInteres, { query, body: { horario: 'martes' } }); await llamar(pub.confirmarInteres, { query });
  assert.equal((await q('SELECT 1 FROM correo_interes')).length, antes + 1);
  assert.equal((await q(`SELECT 1 FROM tarea WHERE titulo LIKE 'Le interesa:%' AND responsable_id = $1`, [ANA])).length, 1);
  assert.equal((await llamar(pub.confirmarInteres, { query: { ...query, f: 'x' } })).c, 400);
});
test('preferencias: guarda lo que elige, con la fecha si acepta', async () => {
  const t = co.tokenBaja('dos@b.cl', ORG);
  assert.equal((await llamar(pub.verPreferencias, { query: { t } })).c, 200);
  await llamar(pub.guardarPreferencias, { query: { t }, body: { ofertas: 'si' } });
  assert.ok((await uno(`SELECT acepta_at FROM correo_preferencia WHERE correo = 'dos@b.cl'`)).acepta_at);
  await llamar(pub.guardarPreferencias, { query: { t }, body: { ofertas: 'no' } });
  assert.equal((await uno(`SELECT ofertas FROM correo_preferencia WHERE correo = 'dos@b.cl'`)).ofertas, false);
  assert.equal((await llamar(pub.guardarPreferencias, { query: { t: 'x' }, body: { ofertas: 'si' } })).c, 400);
});
test('segunda aprobación: no sale hasta que OTRO administrador aprueba ese mismo correo', async () => {
  const id = await empresa('S1', 'susp@b.cl'); const b = { asunto: 'Servicio suspendido', cuerpo: '<p>Tu servicio fue suspendido</p>' };
  await prender('doble_aprobacion', { desde: 50 }); enviados = [];
  const r = await campana([id], b); assert.equal(r.c, 409); assert.equal(r.j.esperaAprobacion, true); await campana([id], b);
  const { j } = await llamar(auto.verAprobaciones); assert.equal(j.aprobaciones.length, 1);
  const params = { id: j.aprobaciones[0].id };
  assert.equal((await llamar(auto.decidirAprobacion, { params, body: { aprobar: true } })).c, 409);
  assert.equal((await llamar(auto.decidirAprobacion, { user: BEA, params, body: { aprobar: true } })).c, 200);
  assert.equal((await campana([id], { ...b, cuerpo: '<p>Otro texto suspendido</p>' })).c, 409); assert.equal(enviados.length, 0);
  assert.equal((await campana([id], b)).c, 200); assert.equal(enviados.length, 1);
  await apagar('doble_aprobacion');
});
test('permiso: quien no está en la lista no envía, pero sí puede probar', async () => {
  const id = await empresa('P1', 'p1@b.cl'); await prender('permiso_masivo', { personas: [ANA] });
  assert.equal((await campana([id], {}, BEA)).c, 403); assert.equal((await campana([id], { soloPrueba: true }, BEA)).c, 200);
  await apagar('permiso_masivo');
  assert.equal((await llamar(auto.cambiarRegla, { params: { clave: 'permiso_masivo' }, body: { activa: true, elegidas: [BEA] } })).c, 400);
});
test('a su mejor hora: queda programado y la campaña lo dice', async () => {
  enviados = []; await campana([await empresa('H1', 'h1@b.cl')], { mejorHora: true });
  assert.ok(new Date(enviados[0].scheduled_at) > new Date());
  assert.equal((await uno('SELECT estado FROM correo_campana ORDER BY created_at DESC LIMIT 1')).estado, 'programada');
});
test('plantillas con versiones, archivos, informe y grupos', async () => {
  const p = (cuerpo, id) => llamar(co.guardarPlantillaCorreo, { params: { id }, body: { nombre: 'T', asunto: 'Asunto', cuerpo, compartida: true } });
  const id = (await p('<p>uno</p>')).j.plantillaId; await p('<p>dos</p>', id);
  const { j } = await llamar(auto.versiones); assert.equal(j.versiones.length, 1);
  await llamar(auto.restaurarVersion, { params: { id: j.versiones[0].id } });
  assert.match((await uno('SELECT cuerpo FROM correo_plantilla WHERE id = $1', [id])).cuerpo, /uno/);
  assert.equal((await llamar(auto.guardarArchivo, { body: { nombre: 'a.pdf', dataBase64: 'data:application/pdf;base64,QUJD' } })).c, 200);
  assert.equal((await llamar(auto.guardarArchivo, { body: { nombre: 'a', dataBase64: 'hola' } })).c, 400);
  const a = (await llamar(auto.archivos)).j.archivos[0]; assert.match((await llamar(auto.archivo, { params: { id: a.id } })).j.archivo.dataBase64, /QUJD/);
  const i = await llamar(auto.informe); assert.equal(i.c, 200); assert.ok(i.j.dudosos.some((d) => d.correo === 'x@gmial.com')); assert.ok(i.j.interes.length);
  const s = await llamar(seg.segmentosCorreo); assert.equal(s.c, 200, JSON.stringify(s.j)); assert.ok(s.j.fichas.some((f) => f.campanaReciente));
});
test('la vuelta atrás funciona', async () => { await pool.query(leer('../../src/DatabaseThings/migrations/ROLLBACK_2026-12-05_correo_reglas.sql')); });
