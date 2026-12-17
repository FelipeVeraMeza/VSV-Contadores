// Seguimiento de la oficina virtual por correo y WhatsApp · 17-12-2026
// node --test --test-force-exit qa/casos/ov-seguimiento.test.mjs   (sin base, sin correo, sin WhatsApp)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  toqueQueCorresponde, horaDeEscribir, textoWhatsappSeguimiento, asuntoSeguimiento, enlaceWhatsapp,
  esMensajeDeLaLanding, MENSAJE_BOTON_WHATSAPP, contextoLeadOv, MAX_TOQUES,
} from '../../src/lib/ovSeguimiento.js';
import { pasadaSeguimiento, leadOficinaVirtual } from '../../src/services/ov/seguimiento.js';

const H = 3600 * 1000;
const T0 = new Date('2026-12-15T14:00:00Z');
const mas = (h) => new Date(T0.getTime() + h * H);

test('S01 · el primer mensaje sale a las 2 horas, no antes', () => {
  assert.equal(toqueQueCorresponde({ creada: T0, toques: [], ahora: mas(1.9) }), null);
  assert.equal(toqueQueCorresponde({ creada: T0, toques: [], ahora: mas(2) }), 1);
});

test('S02 · después, cada 2 días, y nunca más de 3', () => {
  assert.equal(toqueQueCorresponde({ creada: T0, toques: [mas(2)], ahora: mas(49) }), null);
  assert.equal(toqueQueCorresponde({ creada: T0, toques: [mas(2)], ahora: mas(50) }), 2);
  assert.equal(toqueQueCorresponde({ creada: T0, toques: [mas(2), mas(50)], ahora: mas(98) }), 3);
  assert.equal(toqueQueCorresponde({ creada: T0, toques: [mas(2), mas(50), mas(98)], ahora: mas(300) }), null);
  assert.equal(MAX_TOQUES, 3);
});

test('S03 · pasados 14 días ya no se le escribe', () => {
  assert.equal(toqueQueCorresponde({ creada: T0, toques: [], ahora: mas(14 * 24 + 1) }), null);
});

test('S04 · horario: de 9 a 20 en Chile, nunca el domingo', () => {
  assert.equal(horaDeEscribir(new Date('2026-12-17T13:30:00Z')), true);   // jueves 10:30 Chile
  assert.equal(horaDeEscribir(new Date('2026-12-17T10:00:00Z')), false);  // jueves 07:00
  assert.equal(horaDeEscribir(new Date('2026-12-17T23:30:00Z')), false);  // jueves 20:30
  assert.equal(horaDeEscribir(new Date('2026-12-20T15:00:00Z')), false);  // domingo
});

test('S05 · el WhatsApp pregunta qué pasó y lleva su enlace', () => {
  const t = textoWhatsappSeguimiento({ n: 1, nombre: 'JUAN PÉREZ', total: '$53.550', plazo: '12 meses', enlace: 'https://x/sol/abc' });
  assert.match(t, /Hola Juan/);
  assert.match(t, /problema con el pago/);
  assert.match(t, /https:\/\/x\/sol\/abc/);
  assert.match(textoWhatsappSeguimiento({ n: 3, enlace: 'e' }), /última vez/);
  assert.notEqual(asuntoSeguimiento(1), asuntoSeguimiento(3));
});

test('S06 · el botón de la página: wa.me con el mensaje que reconoce el bot', () => {
  const u = enlaceWhatsapp('+56 9 6365 6735');
  assert.ok(u.startsWith('https://wa.me/56963656735?text='));
  assert.equal(decodeURIComponent(u.split('text=')[1]), MENSAJE_BOTON_WHATSAPP);
  assert.equal(enlaceWhatsapp('963656735').split('?')[0], 'https://wa.me/56963656735');
  assert.equal(enlaceWhatsapp(''), null);
  assert.equal(esMensajeDeLaLanding(MENSAJE_BOTON_WHATSAPP), true);
  assert.equal(esMensajeDeLaLanding('hola mati, ¿vamos el domingo?'), false);
});

test('S07 · a la IA: el precio de la página y el enlace, sin cobro aparte', () => {
  const c = contextoLeadOv({ solicitud: { codigo: 'OV-2026-2864', plan: 'anual', neto: '$45.000', total: '$53.550', plazo: '12 meses', enlace: 'https://x/sol/t' }, enlaceContratar: 'https://x/contratar' });
  assert.match(c, /\$45\.000 \+ IVA/);
  assert.match(c, /https:\/\/x\/sol\/t/);
  assert.match(c, /\[\[PAGO\]\] no/);
  assert.match(contextoLeadOv({ enlaceContratar: 'https://x/contratar' }), /https:\/\/x\/contratar/);
});

// --- La pasada, con todo simulado -------------------------------------------
function escenario({ toques = [], telefono = '+56911112222', respondio = false } = {}) {
  const enviados = { correos: [], whatsapps: [], completados: [], liberados: [] };
  const fila = { id: 's1', codigo: 'OV-2026-2864', correo: 'a@b.cl', rep_telefono: telefono, rep_nombre: 'ana', monto: '53550', plan_meses: 12, created_at: T0, toques };
  const db = {
    query: async (sql) => {
      if (/FROM ov_solicitud s/.test(sql)) return { rows: [fila] };
      if (/whatsapp_mensaje m JOIN/.test(sql)) return { rows: respondio ? [{ 1: 1 }] : [] };
      return { rows: [] };
    },
  };
  const deps = {
    db, sinHorario: true, sesionId: 'ses', numeroVentas: '56963656735', tokenDe: () => 'tok',
    reservar: async () => 'ev1',
    completar: async (id, d) => enviados.completados.push(d),
    liberar: async (id) => enviados.liberados.push(id),
    correo: async (s, t, o) => { enviados.correos.push({ to: s.correo, ...o }); },
    whatsapp: async (x) => { enviados.whatsapps.push(x); return { enviado: true }; },
  };
  return { deps, enviados };
}

test('S10 · a las 2 horas: correo y WhatsApp, y queda anotado', async () => {
  const { deps, enviados } = escenario();
  const r = await pasadaSeguimiento({ org: 'o', ahora: mas(3) }, deps);
  assert.equal(r.enviadas, 1);
  assert.equal(enviados.correos[0].n, 1);
  assert.match(enviados.correos[0].whatsapp, /^https:\/\/wa\.me\/56963656735/);
  assert.match(enviados.whatsapps[0].texto, /problema con el pago/);
  assert.match(enviados.completados[0], /Seguimiento automático 1 de 3: correo a a@b\.cl · WhatsApp a \+56911112222/);
});

test('S11 · sin WhatsApp igual va el correo', async () => {
  const { deps, enviados } = escenario({ telefono: null });
  await pasadaSeguimiento({ org: 'o', ahora: mas(3) }, deps);
  assert.equal(enviados.correos.length, 1);
  assert.equal(enviados.whatsapps.length, 0);
  assert.match(enviados.completados[0], /sin WhatsApp/);
});

test('S12 · si respondió por WhatsApp, no se insiste', async () => {
  const { deps, enviados } = escenario({ toques: [mas(2)], respondio: true });
  const r = await pasadaSeguimiento({ org: 'o', ahora: mas(60) }, deps);
  assert.equal(r.respondieron, 1);
  assert.equal(enviados.correos.length + enviados.whatsapps.length, 0);
});

test('S13 · si no salió nada, se libera para la próxima pasada', async () => {
  const { deps, enviados } = escenario();
  deps.correo = async () => { throw new Error('Resend caído'); };
  deps.whatsapp = async () => ({ enviado: false, motivo: 'sesión desconectada' });
  const r = await pasadaSeguimiento({ org: 'o', ahora: mas(3) }, deps);
  assert.equal(r.enviadas, 0);
  assert.deepEqual(enviados.liberados, ['ev1']);
});

test('S14 · otra pasada que ya lo reservó: no se manda dos veces', async () => {
  const { deps, enviados } = escenario();
  deps.reservar = async () => null;
  await pasadaSeguimiento({ org: 'o', ahora: mas(3) }, deps);
  assert.equal(enviados.correos.length, 0);
});

test('S15 · fuera de horario no hace nada', async () => {
  const { deps } = escenario();
  delete deps.sinHorario;
  const r = await pasadaSeguimiento({ org: 'o', ahora: new Date('2026-12-20T15:00:00Z') }, deps);
  assert.equal(r.omitida, 'fuera de horario');
});

// --- ¿Viene de la oficina virtual? (el bot) ---------------------------------
test('S20 · el mensaje del botón lo marca como interesado aunque no haya solicitud', async () => {
  const db = { query: async () => ({ rows: [] }) };
  const r = await leadOficinaVirtual({ sesion: { organizacion_id: 'o' }, conv: { id: 'c' }, telefono: '56900000000', texto: MENSAJE_BOTON_WHATSAPP }, db);
  assert.ok(r);
  assert.match(r.contexto, /botón de WhatsApp/);
  assert.match(r.enlace, /\/oficina-virtual\/contratar$/);
});

test('S21 · un chat cualquiera (la familia) no es interesado: la IA no contesta', async () => {
  const db = { query: async () => ({ rows: [] }) };
  const r = await leadOficinaVirtual({ sesion: { organizacion_id: 'o' }, conv: { id: 'c' }, telefono: '56911112222', texto: 'hola, ¿almorzamos?' }, db);
  assert.equal(r, null);
});
