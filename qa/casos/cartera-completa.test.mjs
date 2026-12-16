// ============================================================================
// PORTERO DE LOS MÓDULOS DE LA FIRMA · 16-12-2026
// Cobro del Mes, cobranza, conciliación y la casilla de correos son de la
// oficina completa: quien ve solo sus empresas asignadas no entra.
// ============================================================================
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { requireCarteraCompleta } from '../../src/utils/scope.js';

const pasar = (user) => {
  let siguio = false;
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  requireCarteraCompleta({ user }, res, () => { siguio = true; });
  return { siguio, res };
};

test('la oficina (Administrador sin recorte) entra', () => {
  assert.equal(pasar({ rol: 'Administrador', veSoloEmpresasAsignadas: false }).siguio, true);
});

test('un Administrador con cartera acotada no entra', () => {
  const { siguio, res } = pasar({ rol: 'Administrador', veSoloEmpresasAsignadas: true });
  assert.equal(siguio, false);
  assert.equal(res.statusCode, 403);
});

test('una cuenta Cliente no entra', () => {
  assert.equal(pasar({ rol: 'Cliente' }).siguio, false);
});

test('el portero está puesto en cobros, conciliación, correos y solicitudes de contrato', async () => {
  const { readFile } = await import('node:fs/promises');
  const server = await readFile(new URL('../../src/server.js', import.meta.url), 'utf8');
  for (const ruta of ['/api/cobros', '/api/conciliacion', '/api/correos', '/api/contratos-trabajo']) {
    const linea = server.split('\n').find((l) => l.includes(`app.use('${ruta}'`));
    assert.ok(linea?.includes('requireCarteraCompleta'), `${ruta} sin portero`);
  }
});
