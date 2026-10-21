// ============================================================================
// OFICINA VIRTUAL · AVISO DE RENOVACIÓN · 21-10-2026
// ----------------------------------------------------------------------------
// El contrato no se renueva solo (cláusula 7ª), pero el plan es anual y el
// Cobro del Mes lo vuelve a incluir a los 12 meses. Por eso, 60 días antes del
// último día le llega al cliente un aviso (y a Matías una tarea), y otro a los
// 15 días. Cada aviso sale una sola vez.
// Contra la base, dentro de una transacción que se deshace (qa/ovArnes.mjs).
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { abrirTransaccion, orgVyO } from '../ovArnes.mjs';
import { avisoQueToca, avisosDeRenovacion, marcaAviso } from '../../src/services/ov/renovacion.js';
import { envioDePrueba } from '../../src/services/ov/correos.js';
import { sumarDias } from '../../src/lib/hoyChile.js';
import { nuevoToken } from '../../src/services/ov/solicitudes.js';

const FIN = '2027-10-19';

describe('Qué aviso toca (puro)', () => {
  test('R01 C · más de 60 días antes: nada', () => assert.equal(avisoQueToca(FIN, sumarDias(FIN, -61)), null));
  test('R02 P · justo 60 días antes: el de 60, con tarea', () => assert.deepEqual(avisoQueToca(FIN, sumarDias(FIN, -60)), [60, true]));
  test('R03 P · 30 días antes, sin haber mandado el de 60: el de 60', () => assert.deepEqual(avisoQueToca(FIN, sumarDias(FIN, -30)), [60, true]));
  test('R04 C · 30 días antes, ya mandado el de 60: nada', () => assert.equal(avisoQueToca(FIN, sumarDias(FIN, -30), [60]), null));
  test('R05 P · 15 días antes: el de 15, sin tarea', () => assert.deepEqual(avisoQueToca(FIN, sumarDias(FIN, -15), [60]), [15, false]));
  test('R06 P · contrato que entró tarde (10 días antes, sin avisos): solo el más cercano, no dos', () => assert.deepEqual(avisoQueToca(FIN, sumarDias(FIN, -10)), [15, false]));
  test('R07 C · ya vencido: nada', () => assert.equal(avisoQueToca(FIN, sumarDias(FIN, 1)), null));
  test('R08 C · los dos ya mandados: nada', () => assert.equal(avisoQueToca(FIN, sumarDias(FIN, -5), [60, 15]), null));
  test('R09 C · sin fecha de término: nada', () => assert.equal(avisoQueToca(null, '2027-01-01'), null));
});

describe('Contra la base', () => {
  let tx; let q; let org; let id;
  const enviados = [];
  const hoy60 = sumarDias(FIN, -60);
  const crear = async (codigo, estado = 'entregada', fin = FIN) => {
    const t = nuevoToken();
    const { rows: [s] } = await q(
      `INSERT INTO ov_solicitud (organizacion_id, numero, codigo, token_hash, token_enc, estado, correo, monto, razon_social, rep_correo, inicio_vigencia, fin_vigencia)
       VALUES ($1, nextval('ov_solicitud_numero_seq'), $2, $3, $4, $5, 'qa-renueva@ejemplo.invalid', 53550, 'RENUEVA QA SPA', 'qa-rep-renueva@ejemplo.invalid', $6::date - 364, $6::date)
       RETURNING id`, [org, codigo, t.hash, t.enc, estado, fin]);
    return s.id;
  };
  const avisos = async (sid) => (await q(`SELECT detalle FROM ov_evento WHERE solicitud_id = $1 AND detalle LIKE 'Aviso de renovación%'`, [sid])).rows.map((r) => r.detalle);
  before(async () => {
    tx = await abrirTransaccion(); q = tx.q; org = await orgVyO(q);
    envioDePrueba.fn = async (m) => { enviados.push(m); return true; };
    id = await crear('OV-QA-RENUEVA');
  });
  after(async () => { envioDePrueba.fn = null; await tx?.cerrar(); });

  test('R10 P · 60 días antes: sale el correo al cliente y al correo del pago', async () => {
    const r = await avisosDeRenovacion({ hoy: hoy60 });
    assert.ok(r.enviados.some((e) => e.codigo === 'OV-QA-RENUEVA' && e.dias === 60));
    const m = enviados.find((x) => /Renueva tu oficina virtual/.test(x.subject));
    assert.ok(m); assert.match(m.to, /qa-rep-renueva@ejemplo\.invalid/); assert.match(m.to, /qa-renueva@ejemplo\.invalid/);
    assert.match(m.html, /no se renueva solo/); assert.match(m.html, /19 de octubre de 2027/);
  });
  test('R11 P · queda la tarea para Matías y la marca en el historial', async () => {
    assert.deepEqual(await avisos(id), [marcaAviso(60)]);
    const { rows } = await q(`SELECT titulo FROM tarea WHERE titulo LIKE 'Renovación de la oficina virtual OV-QA-RENUEVA%'`);
    assert.equal(rows.length, 1);
  });
  test('R12 C · el barrido siguiente (y el de mañana) no lo repite', async () => {
    const antes = enviados.length;
    await avisosDeRenovacion({ hoy: hoy60 }); await avisosDeRenovacion({ hoy: sumarDias(hoy60, 1) });
    assert.equal(enviados.length, antes);
  });
  test('R13 P · 15 días antes: el segundo aviso, sin otra tarea', async () => {
    await avisosDeRenovacion({ hoy: sumarDias(FIN, -15) });
    assert.deepEqual((await avisos(id)).sort(), [marcaAviso(15), marcaAviso(60)].sort());
    assert.ok(enviados.some((x) => /vence el 19 de octubre de 2027/.test(x.subject)));
    const { rows } = await q(`SELECT 1 FROM tarea WHERE titulo LIKE 'Renovación de la oficina virtual OV-QA-RENUEVA%'`);
    assert.equal(rows.length, 1);
  });
  test('R14 C · una solicitud de prueba no recibe avisos', async () => {
    const p = await crear('PRUEBA-QA-RENUEVA');
    await avisosDeRenovacion({ hoy: hoy60 });
    assert.deepEqual(await avisos(p), []);
  });
  test('R15 C · un contrato que no llegó a entregarse no recibe avisos', async () => {
    const p = await crear('OV-QA-NOENTREGADA', 'en_firma');
    await avisosDeRenovacion({ hoy: hoy60 });
    assert.deepEqual(await avisos(p), []);
  });
  test('R16 C · si el correo falla, no queda marcado: el próximo barrido reintenta', async () => {
    const p = await crear('OV-QA-FALLA', 'entregada', '2027-11-30');
    envioDePrueba.fn = async () => { throw new Error('Resend 500'); };
    await avisosDeRenovacion({ hoy: sumarDias('2027-11-30', -60) });
    assert.deepEqual(await avisos(p), []);
    envioDePrueba.fn = async (m) => { enviados.push(m); return true; };
    await avisosDeRenovacion({ hoy: sumarDias('2027-11-30', -59) });
    assert.deepEqual(await avisos(p), [marcaAviso(60)]);
  });
});
