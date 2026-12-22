// ============================================================================
// PLAN DE COBRANZA POR HTTP · 21-12-2026
// ----------------------------------------------------------------------------
// Las rutas nuevas contra el backend levantado: que existan, que pidan sesión y
// rol, y que rechacen lo que no corresponde. No escribe nada ni envía nada.
// ============================================================================
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { API, sesionDe, cerrar } from '../arnes.mjs';

after(cerrar);
const U = '11111111-1111-4111-8111-111111111111';
const pedir = async (metodo, ruta, { rol = 'Administrador', body } = {}) => {
  const s = rol ? await sesionDe(rol).catch(() => null) : null;
  if (rol && !s) return null;
  const r = await fetch(`${API}/cobros/plan${ruta}`, { method: metodo, headers: { 'content-type': 'application/json', ...(s ? { 'x-session-id': s.sessionId || s.session_id || s } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { estado: r.status, datos: await r.json().catch(() => ({})) };
};

describe('Plan de cobranza · rutas', () => {
  test('sin sesión no entra nadie', async () => {
    for (const r of ['', '/hoy', '/control', '/whatsapp', `/ficha/${U}`]) assert.equal((await pedir('GET', r, { rol: null })).estado, 401, r);
  });
  test('un Consultor o un Cliente tampoco', async () => {
    for (const rol of ['Consultor', 'Cliente']) {
      const r = await pedir('GET', '/hoy', { rol });
      if (!r) { console.log(`      ℹ no hay sesión de ${rol}: no medible`); continue; }
      assert.equal(r.estado, 403, rol);
    }
  });
  test('el administrador lee hoy, control, la configuración y sus WhatsApp', async () => {
    const [plan, hoy, control, wa] = await Promise.all(['', '/hoy', '/control', '/whatsapp'].map((r) => pedir('GET', r)));
    for (const r of [plan, hoy, control, wa]) assert.equal(r.estado, 200, JSON.stringify(r.datos).slice(0, 200));
    assert.equal(plan.datos.plantillas.length, 4);
    assert.ok(Array.isArray(hoy.datos.items));
    assert.equal(typeof control.datos.meta.objetivo, 'number');
    assert.equal(typeof wa.datos.porEmpresa, 'object');
  });
  test('lo mal pedido se rechaza con un mensaje, nunca con un 500', async () => {
    for (const [m, r, body] of [['POST', '/whatsapp', {}], ['POST', '/whatsapp', { sesionId: U, telefono: '1', texto: 'x', cobroIds: [U] }], ['POST', '/casos', { empresaId: 'x' }], ['POST', '/casos', { empresaId: U, tipo: 'acuerdo' }],
      ['POST', '/comprobantes', { cobroId: 'x' }], ['POST', '/telefono', { empresaId: U, telefono: '123' }], ['GET', '/ficha/no-es-uuid'], ['PUT', '', { plan: { plantillas: { vencida: 'Hola {mal}' } } }]]) {
      const x = await pedir(m, r, { body });
      assert.ok(x.estado >= 400 && x.estado < 500 || x.estado === 503, `${m} ${r} → ${x.estado} ${JSON.stringify(x.datos)}`);
      assert.ok(x.datos.message, `${m} ${r} sin mensaje`);
    }
  });
});
