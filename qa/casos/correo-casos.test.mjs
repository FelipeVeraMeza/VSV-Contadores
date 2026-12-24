// Casos de correo e invitación de oficina virtual · 05-12-2026
// node --test qa/casos/correo-casos.test.mjs   (Postgres desechable, sin correos)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { abrirPostgres, ORG } from '../rentaPostgres.mjs';
import { CASOS, destinatariosDe, grupoLibre } from '../../src/lib/casosCorreo.js';

const base = { conCorreo: true, planes: ['GO'], servicios: [], impagas: 0, vencidas: 0 };
const caso = (n) => CASOS.find((c) => c.nombre === n);

test('son 51, distintos y con texto', () => {
  assert.equal(CASOS.length, 51);
  assert.equal(new Set(CASOS.map((c) => c.nombre)).size, 51);
  for (const c of CASOS) assert.ok(c.asunto && c.cuerpo.length > 60 && (c.regla || c.lista), c.nombre);
});
test('solo usan datos que existen (una marca inventada llegaría tal cual al cliente)', async () => {
  const { CAMPOS } = await import('../../src/controllers/correos.controllers.js');
  const validas = new Set(CAMPOS.map((c) => c.marca));
  for (const c of CASOS) for (const [, m] of `${c.asunto} ${c.cuerpo}`.matchAll(/\{\{\s*([a-z_]+)/g)) {
    assert.ok(c.lista ? ['nombre', 'correo'].includes(m) : validas.has(m), `${c.nombre}: {{${m}}}`);
  }
});
test('«Feliz Navidad»: a todos, no cuenta como oferta y su imagen existe', () => {
  const c = caso('Feliz Navidad');
  const fichas = [{ ...base, id: 'a', correo: 'x@x.cl' }, { ...base, id: 'b', correo: 'x@x.cl', vencidas: 2, sinOfertas: true }, { ...base, id: 'c', conCorreo: false }];
  assert.deepEqual(destinatariosDe(c, { fichas }), { ids: ['a', 'b'], frenados: 0 });
  assert.equal(c.venta, false); assert.ok(c.alt && !/["<>]/.test(c.alt));
  assert.doesNotMatch(c.cuerpo, /Hola|\{\{/);
  assert.ok(readFileSync(new URL(`../../src/assets/correos/${c.imagen}.jpg`, import.meta.url)).length < 600_000);
});
test('una oferta no va a quien ya lo tiene, debe, o recibió otra campaña hace poco', () => {
  const fichas = [
    { ...base, id: 'va' }, { ...base, id: 'tiene', planes: ['GO', 'OFICINA VIRTUAL'] }, { ...base, id: 'debe', vencidas: 1 },
    { ...base, id: 'reciente', campanaReciente: true }, { ...base, id: 'sincorreo', conCorreo: false },
  ];
  const ov = CASOS.find((c) => c.grupo === 'Ofrecer lo que no tienen' && c.nombre === 'Oficina virtual');
  assert.deepEqual(destinatariosDe(ov, { fichas }), { ids: ['va'], frenados: 2 });
  assert.deepEqual(grupoLibre({ plan: 'GO', sinServicio: 'Oficina Virtual' }, { fichas }).ids, ['va']);
  assert.deepEqual(destinatariosDe(caso('Una factura vencida'), { fichas }).ids, ['debe']);
  assert.equal(destinatariosDe(caso('Factura por vencer'), { fichas: [{ ...base, id: 'x', impagas: 2, vencidas: 1 }] }).ids.length, 0);
});

let pg, adm, pool, enviados = [];
before(async () => {
  pg = await abrirPostgres();
  ({ pool } = await import('../../src/database/db.js'));
  await pool.query(readFileSync(new URL('../fixtures/esquema-ov.sql', import.meta.url), 'utf8'));
  adm = await import('../../src/services/ov/admin.js');
});
after(() => pg?.cerrar());

async function solicitud(campos = {}) {
  const { encrypt } = await import('../../src/utils/crypto.js');
  const f = { organizacion_id: ORG, numero: Math.floor(Math.random() * 1e6), codigo: `OV-${Math.random()}`.slice(0, 18), token_hash: String(Math.random()), token_enc: encrypt('tok-123'), estado: 'pago_pendiente', correo: 'c@c.cl', monto: 53550, plan_meses: 12, ...campos };
  const k = Object.keys(f);
  return (await pool.query(`INSERT INTO ov_solicitud (${k}) VALUES (${k.map((_, i) => `$${i + 1}`)}) RETURNING id`, Object.values(f))).rows[0].id;
}
const enviar = async (o) => { enviados.push(o); };

test('invitar: sale con su enlace y precio, y no se repite el mismo día', async () => {
  const id = await solicitud();
  const r = await adm.invitarATerminar(ORG, id, { nombre: 'QA' }, enviar);
  assert.equal(r.enviadoA, 'c@c.cl');
  assert.match(enviados[0].html, /tok-123/); assert.match(enviados[0].html, /53\.550/);
  await assert.rejects(adm.invitarATerminar(ORG, id, {}, enviar), /24 horas/);
  assert.equal(enviados.length, 1);
});
test('invitar: tope de 2, nunca a quien pagó ni a otra organización, y un fallo no queda anotado', async () => {
  const id = await solicitud();
  for (let i = 0; i < 2; i++) {
    await adm.invitarATerminar(ORG, id, {}, enviar);
    await pool.query(`UPDATE ov_evento SET created_at = now() - interval '2 days' WHERE solicitud_id = $1`, [id]);
  }
  await assert.rejects(adm.invitarATerminar(ORG, id, {}, enviar), /Ya se le invitó 2 veces/);
  await assert.rejects(adm.invitarATerminar(ORG, await solicitud({ pagado_at: new Date() }), {}, enviar), /Ya pagó/);
  await assert.rejects(adm.invitarATerminar('22222222-2222-4222-8222-222222222222', await solicitud(), {}, enviar), /No existe/);
  const otro = await solicitud();
  await assert.rejects(adm.invitarATerminar(ORG, otro, {}, async () => { throw new Error('sin red'); }), /sin red/);
  await adm.invitarATerminar(ORG, otro, {}, enviar);
});
