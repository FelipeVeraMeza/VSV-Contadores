// ============================================================================
// CRM · DOMICILIO DEL REPRESENTANTE LEGAL · 04-12-2026
// ----------------------------------------------------------------------------
// La ficha solo guardaba la dirección de la EMPRESA; el contrato de oficina
// virtual pide dónde vive el representante y salía en blanco.
//
// Sin ALTER sobre la tabla real (bloquearía el CRM de producción): se usa una
// copia TEMPORAL de `empresa`, que tapa a la real solo en esta transacción.
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { abrirTransaccion, orgVyO, DATOS_EMPRESA } from '../ovArnes.mjs';
import { leerDomicilioRep, domicilioRepDesdeContrato } from '../../src/utils/domicilioRep.js';
import { updateClienteCRM, getClientesCRM, crearEmpresaCRM } from '../../src/controllers/clientes.controllers.js';
import { prepararDesdeEmpresa } from '../../src/services/ov/contratosEquipo.js';

let tx; let q; let org; let id;
const llamar = (fn, req) => new Promise((ok, mal) => {
  const r = { codigo: 200, status(c) { r.codigo = c; return r; }, set() { return r; }, json(cuerpo) { ok({ codigo: r.codigo, cuerpo }); return r; } };
  Promise.resolve(fn(req, r)).catch(mal);
});
const req = (extra = {}) => ({ user: { usuarioId: null, rol: 'Administrador', nombre: 'QA', organizacionId: org }, params: { empresaId: id }, query: {}, body: {}, headers: {}, ...extra });
const ficha = async () => (await q('SELECT direccion_rep, comuna_rep, razon_social FROM empresa WHERE id = $1', [id])).rows[0];

describe('Lo que llega de la pantalla', () => {
  test('la comuna queda con su nombre oficial; una que no existe se rechaza', () => {
    assert.deepEqual(leerDomicilioRep({ repDireccion: ' Los Aromos 12 ', repComuna: 'nunoa' }), { direccion: 'Los Aromos 12', comuna: 'Ñuñoa' });
    assert.match(leerDomicilioRep({ repComuna: 'Comuna Inventada' }).error, /no existe/);
  });
  test('lo que no viene no se toca, y vacío lo borra', () => {
    assert.deepEqual(leerDomicilioRep({}), { direccion: undefined, comuna: undefined });
    assert.deepEqual(leerDomicilioRep({ repDireccion: '', repComuna: null }), { direccion: null, comuna: null });
  });
});

describe('La ficha y el contrato', () => {
  before(async () => {
    tx = await abrirTransaccion(); q = tx.q; org = await orgVyO(q);
    // Una empresa sin contratos anteriores: lo que se vea viene de la ficha.
    ({ rows: [{ id }] } = await q(
      `SELECT e.id FROM public.empresa e WHERE e.organizacion_id = $1 AND e.activo AND e.es_prueba IS NOT TRUE AND e.rut_rep_hash IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM ov_solicitud s WHERE s.empresa_id = e.id OR s.rut_empresa_hash = e.rut_hash) LIMIT 1`, [org]));
    await q('CREATE TEMP TABLE empresa (LIKE public.empresa INCLUDING DEFAULTS) ON COMMIT DROP');
    await q('INSERT INTO pg_temp.empresa SELECT * FROM public.empresa WHERE id = $1', [id]);
    await q('ALTER TABLE pg_temp.empresa ADD COLUMN IF NOT EXISTS direccion_rep varchar(255), ADD COLUMN IF NOT EXISTS comuna_rep varchar(100)');
    await q('UPDATE empresa SET direccion_rep = NULL, comuna_rep = NULL');
  });
  after(() => tx?.cerrar());

  test('se guarda desde la ficha, sin tocar la casa matriz', async () => {
    const antes = (await q('SELECT direccion, comuna FROM sucursal WHERE empresa_id = $1 AND es_casa_matriz', [id])).rows;
    const r = await llamar(updateClienteCRM, req({ body: { repDireccion: 'Los Aromos 1234', repComuna: 'ñuñoa' } }));
    assert.equal(r.codigo, 200, JSON.stringify(r.cuerpo));
    const f = await ficha();
    assert.equal(f.direccion_rep, 'Los Aromos 1234'); assert.equal(f.comuna_rep, 'Ñuñoa');
    assert.deepEqual((await q('SELECT direccion, comuna FROM sucursal WHERE empresa_id = $1 AND es_casa_matriz', [id])).rows, antes);
  });
  test('la ficha lo vuelve a mostrar', async () => {
    const r = await llamar(getClientesCRM, req({ params: {} }));
    const texto = JSON.stringify(r.cuerpo);
    assert.match(texto, /"repDireccion":"Los Aromos 1234"/); assert.match(texto, /"repComuna":"Ñuñoa"/);
  });
  test('el contrato nuevo lo trae puesto', async () => {
    const p = await prepararDesdeEmpresa(org, id);
    assert.equal(p.datos.repDireccion, 'Los Aromos 1234'); assert.equal(p.datos.repComuna, 'Ñuñoa');
  });
  test('una comuna inventada no se guarda', async () => {
    const r = await llamar(updateClienteCRM, req({ body: { repComuna: 'Comuna Inventada' } }));
    assert.equal(r.codigo, 400); assert.equal((await ficha()).comuna_rep, 'Ñuñoa');
  });
  test('guardar otro dato no lo borra', async () => {
    const r = await llamar(updateClienteCRM, req({ body: { importante: 'QA' } }));
    assert.equal(r.codigo, 200); assert.equal((await ficha()).direccion_rep, 'Los Aromos 1234');
  });
  test('un borrador no pisa lo cargado; el contrato firmado sí, y dice qué cambió', async () => {
    const { rows: [{ rut_rep_hash: h }] } = await q('SELECT rut_rep_hash FROM empresa WHERE id = $1', [id]);
    const d = { repDireccion: DATOS_EMPRESA.repDireccion, repComuna: 'Ñuñoa' };
    assert.equal(await domicilioRepDesdeContrato(tx.c, id, d, { rutHash: h }), null);
    assert.equal((await ficha()).direccion_rep, 'Los Aromos 1234');
    const r = await domicilioRepDesdeContrato(tx.c, id, d);
    assert.match(r.antes, /Los Aromos 1234, Ñuñoa/); assert.equal((await ficha()).direccion_rep, d.repDireccion);
  });
  test('un borrador llena la ficha vacía solo si es el mismo representante', async () => {
    const { rows: [{ rut_rep_hash: h }] } = await q('SELECT rut_rep_hash FROM empresa WHERE id = $1', [id]);
    await q('UPDATE empresa SET direccion_rep = NULL, comuna_rep = NULL');
    const d = { repDireccion: 'Otra 55', repComuna: 'Maipú' };
    assert.equal(await domicilioRepDesdeContrato(tx.c, id, d, { rutHash: 'otro' }), null);
    assert.ok(await domicilioRepDesdeContrato(tx.c, id, d, { rutHash: h }));
    assert.equal((await ficha()).direccion_rep, 'Otra 55');
  });
  test('el alta rechaza una comuna inventada antes de crear nada', async () => {
    const r = await llamar(crearEmpresaCRM, req({ body: { rut: '77990111-1', representantes: [{ nombre: 'Ana', comuna: 'Inventada' }] } }));
    assert.equal(r.codigo, 400); assert.match(r.cuerpo.message, /comuna del representante/i);
  });
});
