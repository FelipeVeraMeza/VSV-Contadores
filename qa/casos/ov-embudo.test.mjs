// ============================================================================
// OFICINA VIRTUAL · EMBUDO CON DETALLE · 20-11-2026
// ----------------------------------------------------------------------------
// Con la campaña de Meta en vivo el embudo mostraba 4 «iniciadas» que eran
// pruebas de Matías, «an» (Audience Network) como una campaña aparte y nada
// entre la visita y la solicitud. Acá:
//   · la fuente de Meta por ubicación (fb, ig, an, msg, th) y sin falsos
//     positivos («digital» tiene «ig» adentro y no es Meta);
//   · el tráfico del equipo no cuenta (sesión en Octopus, Administrador de
//     eventos, Vercel/localhost, o «No contar» a mano);
//   · el paso «Clic en contratar».
// Contra la base: todo dentro de una transacción que se deshace (qa/ovArnes.mjs).
// Necesita la migración 2026-11-20_ov_embudo_detalle.sql.
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { abrirTransaccion, orgVyO, flowDeMentira } from '../ovArnes.mjs';
import * as sol from '../../src/services/ov/solicitudes.js';
import * as adm from '../../src/services/ov/admin.js';
import { envioDePrueba } from '../../src/services/ov/correos.js';
import { canalDeUtm, ubicacionMeta, esVisitaInterna } from '../../src/lib/ovSolicitud.js';
import { hoyChile } from '../../src/lib/hoyChile.js';

const LANDING = 'https://simple-pyme.cl/octopus/oficina-virtual';

describe('De dónde viene (puro)', () => {
  test('E01 P · utm_source=an es Meta, en Audience Network', () => {
    const utm = { utm_source: 'an', utm_medium: 'paid', landing_url: LANDING };
    assert.equal(canalDeUtm(utm), 'Meta');
    assert.equal(ubicacionMeta(utm), 'Audience Network');
  });
  test('E02 P · fb, ig, msg y th son Meta con su ubicación', () => {
    assert.deepEqual(['fb', 'ig', 'msg', 'th'].map((s) => [canalDeUtm({ utm_source: s }), ubicacionMeta({ utm_source: s })]),
      [['Meta', 'Facebook'], ['Meta', 'Instagram'], ['Meta', 'Messenger'], ['Meta', 'Threads']]);
  });
  test('E03 C · «digital» o «configuracion» no son Meta (antes: «ig» y «fb» en cualquier parte)', () => {
    assert.equal(canalDeUtm({ utm_source: 'digital' }), 'digital');
    assert.equal(canalDeUtm({ utm_source: 'newsletter-fbx' }), 'newsletter-fbx');
  });
  test('E04 P · sin utm_source, la ubicación sale del referrer', () => {
    assert.equal(ubicacionMeta({ fbclid: 'x', referrer: 'https://instagram.com/' }), 'Instagram');
    assert.equal(ubicacionMeta({ fbclid: 'x', referrer: 'https://l.facebook.com/' }), 'Facebook');
    assert.equal(ubicacionMeta({ fbclid: 'x' }), 'Sin dato');
  });
  test('E05 P · es del equipo: sesión en Octopus, Administrador de eventos, Vercel, localhost', () => {
    assert.equal(esVisitaInterna({ landing_url: LANDING }, true), true);
    assert.equal(esVisitaInterna({ landing_url: LANDING, referrer: 'https://eventsmanager.facebook.com/' }), true);
    assert.equal(esVisitaInterna({ landing_url: 'https://vsv-contadores.vercel.app/oficina-virtual' }), true);
    assert.equal(esVisitaInterna({ landing_url: 'http://localhost:5173/oficina-virtual' }), true);
  });
  test('E06 C · un cliente que llega del anuncio NO es del equipo', () => {
    assert.equal(esVisitaInterna({ landing_url: `${LANDING}?fbclid=abc`, referrer: 'https://l.facebook.com/', utm_source: 'fb' }), false);
    assert.equal(esVisitaInterna({ landing_url: LANDING }, 'true'), false, 'solo el booleano true marca');
    assert.equal(esVisitaInterna({ landing_url: 'https://simple-pyme.cl.vercel.app.evil.com/x' }), false);
  });
  test('E07 P · armarEmbudo cuenta «Clic en contratar» y separa Meta por ubicación', () => {
    const e = adm.armarEmbudo([
      { utm: { utm_source: 'ig', fbclid: 'a' }, semana: 's', contratar_at: 1 },
      { utm: { utm_source: 'an', fbclid: 'b' }, semana: 's' },
      { utm: { utm_source: 'an' }, semana: 's' },
      { utm: {}, semana: 's', contratar_at: 1 },
    ], [{ utm: { utm_source: 'ig', fbclid: 'a' }, semana: 's', estado: 'pago_pendiente' }]);
    assert.equal(e.total.visitas, 4); assert.equal(e.total.contratar, 2); assert.equal(e.total.iniciadas, 1);
    assert.deepEqual(e.porCanal.map((c) => [c.canal, c.visitas]), [['Meta', 3], ['Directo', 1]]);
    const u = Object.fromEntries(e.porUbicacion.map((x) => [x.ubicacion, x]));
    assert.equal(u['Audience Network'].visitas, 2); assert.equal(u.Instagram.contratar, 1); assert.equal(u.Instagram.iniciadas, 1);
  });
});

describe('Contra la base', () => {
  let tx; let q; let org; let flow;
  const hoy = hoyChile();
  const ahora = () => adm.embudo(org, { desde: hoy, hasta: hoy });
  const sesion = () => `qaembudo${randomUUID().replace(/-/g, '').slice(0, 20)}`;
  const visita = (s) => q('SELECT * FROM ov_visita WHERE sesion = $1', [s]).then((r) => r.rows[0]);
  before(async () => {
    tx = await abrirTransaccion(); q = tx.q; org = await orgVyO(q);
    process.env.OV_ORGANIZACION_ID = org;
    flow = flowDeMentira(q);
    envioDePrueba.fn = async () => true;
    assert.ok(await sol.tieneColumnasEmbudo(), 'falta aplicar la migración 2026-11-20_ov_embudo_detalle.sql');
  });
  after(async () => { envioDePrueba.fn = null; await tx?.cerrar(); });

  test('E10 P · el paso «Contratar» queda en la misma visita, una sola vez', async () => {
    const s = sesion(); const antes = await ahora();
    await sol.registrarVisita({ sesion: s, utm: { utm_source: 'ig', fbclid: 'q1', landing_url: LANDING } });
    assert.equal((await visita(s)).contratar_at, null);
    await sol.registrarVisita({ sesion: s, utm: {}, paso: 'contratar' });
    const primera = (await visita(s)).contratar_at;
    assert.ok(primera, 'no quedó el paso');
    await sol.registrarVisita({ sesion: s, utm: {}, paso: 'contratar' });
    assert.equal((await visita(s)).contratar_at.getTime(), primera.getTime(), 'el segundo clic no mueve la hora');
    const despues = await ahora();
    assert.equal(despues.total.visitas - antes.total.visitas, 1, 'sigue siendo UNA visita');
    assert.equal(despues.total.contratar - antes.total.contratar, 1);
    assert.equal((await q('SELECT count(*)::int n FROM ov_visita WHERE sesion = $1', [s])).rows[0].n, 1);
  });
  test('E11 P · entrar directo a «Contratar» crea la visita con su origen', async () => {
    const s = sesion();
    await sol.registrarVisita({ sesion: s, utm: { utm_source: 'fb', landing_url: LANDING }, paso: 'contratar' });
    const v = await visita(s);
    assert.ok(v.contratar_at); assert.equal(v.utm.utm_source, 'fb'); assert.equal(v.interna, false);
  });
  test('E12 C · un paso inventado no se acepta', async () => {
    await assert.rejects(sol.registrarVisita({ sesion: sesion(), utm: {}, paso: 'pagar' }), (e) => e.status === 400);
  });
  test('E13 P · visita del equipo: no cuenta y sale en «excluidas»', async () => {
    const antes = await ahora();
    await sol.registrarVisita({ sesion: sesion(), utm: { landing_url: LANDING }, equipo: true });
    await sol.registrarVisita({ sesion: sesion(), utm: { landing_url: LANDING, referrer: 'https://eventsmanager.facebook.com/' } });
    const despues = await ahora();
    assert.equal(despues.total.visitas, antes.total.visitas);
    assert.equal(despues.excluidas.visitas - antes.excluidas.visitas, 2);
  });
  test('E14 C · la marca de equipo no se borra si la misma sesión vuelve sin ella', async () => {
    const s = sesion();
    await sol.registrarVisita({ sesion: s, utm: {}, equipo: true });
    await sol.registrarVisita({ sesion: s, utm: {}, paso: 'contratar' });
    assert.equal((await visita(s)).interna, true);
  });
  test('E15 P · solicitud creada desde un navegador del equipo: no cuenta', async () => {
    const antes = await ahora();
    const r = await sol.crearSolicitud({ correo: 'qa-embudo-equipo@ejemplo.invalid', utm: { landing_url: LANDING }, equipo: true },
      { crearEnlace: flow.crearEnlace, modoPrueba: false, correoEnlace: async () => {} });
    const s = (await q('SELECT interna FROM ov_solicitud WHERE token_hash = $1', [sol.hashToken(r.token)])).rows[0];
    assert.equal(s.interna, true);
    const despues = await ahora();
    assert.equal(despues.total.iniciadas, antes.total.iniciadas);
    assert.equal(despues.excluidas.solicitudes - antes.excluidas.solicitudes, 1);
  });
  test('E16 P · «No contar» y «Contar» a mano, con su anotación', async () => {
    const r = await sol.crearSolicitud({ correo: 'qa-embudo-cliente@ejemplo.invalid', utm: { utm_source: 'ig', fbclid: 'q9', landing_url: LANDING } },
      { crearEnlace: flow.crearEnlace, modoPrueba: false, correoEnlace: async () => {} });
    const { id } = (await q('SELECT id FROM ov_solicitud WHERE token_hash = $1', [sol.hashToken(r.token)])).rows[0];
    const base = await ahora();
    assert.ok(base.solicitudes.some((s) => s.id === id && !s.interna));
    await adm.marcarInterna(org, id, true, { nombre: 'QA embudo' });
    const sin = await ahora();
    assert.equal(base.total.iniciadas - sin.total.iniciadas, 1);
    assert.ok(sin.solicitudes.some((s) => s.id === id && s.interna), 'sigue en la lista, marcada');
    await adm.marcarInterna(org, id, false, { nombre: 'QA embudo' });
    assert.equal((await ahora()).total.iniciadas, base.total.iniciadas);
    const ev = (await q(`SELECT detalle, actor FROM ov_evento WHERE solicitud_id = $1 AND detalle ~ 'embudo' ORDER BY created_at`, [id])).rows;
    assert.deepEqual(ev.map((e) => e.actor), ['QA embudo', 'QA embudo']);
  });
  test('E17 C · no se puede marcar una solicitud de otra organización', async () => {
    const { id } = (await q(`SELECT id FROM ov_solicitud WHERE organizacion_id = $1 AND origen = 'web' LIMIT 1`, [org])).rows[0];
    await assert.rejects(adm.marcarInterna(randomUUID(), id, true), (e) => e.status === 404);
    await assert.rejects(adm.marcarInterna(org, 'no-es-uuid', true), (e) => e.status === 400);
  });
  test('E18 P · las últimas visitas traen ubicación y si apretó «Contratar»', async () => {
    const s = sesion();
    await sol.registrarVisita({ sesion: s, utm: { utm_source: 'an', fbclid: 'q2', landing_url: LANDING } });
    await sol.registrarVisita({ sesion: s, utm: {}, paso: 'contratar' });
    // Antes de esta migración ninguna visita tiene el paso: la única así es esta.
    const u = (await ahora()).ultimasVisitas.filter((v) => v.ubicacion === 'Audience Network' && v.contratar);
    assert.ok(u.length >= 1); assert.equal(u[0].canal, 'Meta');
  });
});
