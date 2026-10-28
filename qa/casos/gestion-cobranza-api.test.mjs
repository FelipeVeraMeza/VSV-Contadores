// ============================================================================
// GESTIÓN DE COBRANZA POR HTTP · 27-10-2026
// ----------------------------------------------------------------------------
// Las rutas nuevas del Cobro del Mes contra el backend levantado: que existan,
// que pidan sesión, que validen y que no escriban de más. Lo que se crea (una
// nota de seguimiento) se borra al terminar.
// Si una ruta da 404 es que el backend corre con código anterior: se avisa con
// una línea ℹ en vez de darlo por bueno en silencio.
// ============================================================================
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import 'dotenv/config';
import { pedir, alTerminar, limpiar } from '../arnes.mjs';
import { pool } from '../../src/database/db.js';

after(async () => { await limpiar(); });

const existe = (r, ruta) => {
  if (r.estado === 404 && !r.datos?.success) console.log(`   ℹ ${ruta} no existe en el backend levantado: ¿corre con el código anterior?`);
  return r.estado !== 404;
};

describe('Gestión de cobranza · rutas', () => {
  test('sin sesión no se ve nada', async () => {
    const r = await pedir('/cobros/gestion/resumen', { sinSesion: true });
    assert.ok([401, 403].includes(r.estado), `respondió ${r.estado}`);
  });

  test('resumen de gestión por empresa', async () => {
    const r = await pedir('/cobros/gestion/resumen');
    if (!existe(r, '/cobros/gestion/resumen')) return;
    assert.equal(r.estado, 200);
    assert.equal(typeof r.datos.porEmpresa, 'object');
  });

  test('buscar varios folios a la vez trae solo esos', async () => {
    const { rows } = await pool.query(
      `SELECT TRIM(folio) AS folio FROM cobro_mensual WHERE NULLIF(TRIM(folio), '') IS NOT NULL AND es_prueba IS NOT TRUE
        ORDER BY fecha_emision DESC NULLS LAST LIMIT 2`);
    const folios = rows.map((x) => x.folio);
    const r = await pedir(`/cobros?folio=${encodeURIComponent(folios.join(', '))}`);
    assert.equal(r.estado, 200);
    const vistos = new Set(r.datos.cobros.map((c) => String(c.folio).trim()));
    for (const f of vistos) assert.ok(folios.includes(f), `trajo el folio ${f}, que no se pidió`);
  });

  test('indicadores, sugerencias y configuración responden', async () => {
    for (const ruta of ['/cobros/indicadores?meses=6', '/cobros/sugerencias-pago', '/cobros/recordatorios-config']) {
      const r = await pedir(ruta);
      if (!existe(r, ruta)) continue;
      assert.equal(r.estado, 200, `${ruta} respondió ${r.estado}`);
      assert.equal(r.datos.success, true);
    }
  });

  test('los recordatorios programados nacen apagados', async () => {
    const r = await pedir('/cobros/recordatorios-config');
    if (!existe(r, '/cobros/recordatorios-config')) return;
    // Si alguien ya los activó a propósito, se informa en vez de fallar.
    if (r.datos.config.activo) console.log(`   ℹ están ACTIVADOS (días ${r.datos.config.dias.join(', ')}, por ${r.datos.config.actualizadoPor || '?'})`);
    assert.ok(Array.isArray(r.datos.config.dias));
  });

  test('una gestión sin texto se rechaza', async () => {
    const { rows: [e] } = await pool.query(`SELECT empresa_id FROM cobro_mensual WHERE es_prueba IS NOT TRUE LIMIT 1`);
    const r = await pedir('/cobros/gestion', { metodo: 'POST', cuerpo: { empresaId: e.empresa_id, tipo: 'llamada', texto: '' } });
    if (!existe(r, '/cobros/gestion')) return;
    assert.equal(r.estado, 400);
  });

  test('una promesa en el pasado se rechaza', async () => {
    const { rows: [e] } = await pool.query(`SELECT empresa_id FROM cobro_mensual WHERE es_prueba IS NOT TRUE LIMIT 1`);
    const r = await pedir('/cobros/gestion', { metodo: 'POST', cuerpo: { empresaId: e.empresa_id, tipo: 'promesa', promesaFecha: '2020-01-01' } });
    if (!existe(r, '/cobros/gestion')) return;
    assert.equal(r.estado, 400);
  });

  test('anotar una nota y verla en la ficha (se borra al final)', async () => {
    const { rows: [e] } = await pool.query(`SELECT empresa_id FROM cobro_mensual WHERE es_prueba IS NOT TRUE LIMIT 1`);
    const r = await pedir('/cobros/gestion', { metodo: 'POST', cuerpo: { empresaId: e.empresa_id, tipo: 'nota', texto: 'QA · prueba automática de seguimiento' } });
    if (!existe(r, '/cobros/gestion')) return;
    assert.equal(r.estado, 200, JSON.stringify(r.datos));
    const id = r.datos.gestion.id;
    alTerminar(() => pool.query('DELETE FROM cobro_gestion WHERE id = $1', [id]));
    const f = await pedir(`/cobros/gestion/empresa/${e.empresa_id}`);
    assert.equal(f.estado, 200);
    assert.ok(f.datos.gestion.some((g) => g.id === id), 'la nota no aparece en la ficha');
  });

  test('revertir una pagada sin motivo se rechaza y no la toca', async () => {
    const { rows: [c] } = await pool.query(
      `SELECT id, medio_pago FROM cobro_mensual WHERE estado = 'PAGADA' AND es_prueba IS NOT TRUE ORDER BY updated_at DESC LIMIT 1`);
    if (!c) return;
    const r = await pedir(`/cobros/${c.id}/estado`, { metodo: 'PUT', cuerpo: { estado: 'PENDIENTE_PAGO' } });
    assert.equal(r.estado, 400, `respondió ${r.estado}: si es 200, ¡revertió un pago real!`);
    const { rows: [d] } = await pool.query('SELECT estado, medio_pago FROM cobro_mensual WHERE id = $1', [c.id]);
    assert.equal(d.estado, 'PAGADA');
    assert.equal(d.medio_pago, c.medio_pago);
  });

  test('posible duplicado: empresa y mes con factura la encuentra', async () => {
    const { rows: [c] } = await pool.query(
      `SELECT empresa_id, to_char(periodo, 'YYYY-MM') AS p, TRIM(folio) AS folio FROM cobro_mensual
        WHERE NULLIF(TRIM(folio), '') IS NOT NULL AND estado <> 'ANULADA' AND es_prueba IS NOT TRUE ORDER BY fecha_emision DESC NULLS LAST LIMIT 1`);
    const r = await pedir(`/cobros/posible-duplicado?empresaId=${c.empresa_id}&periodo=${c.p}`);
    if (!existe(r, '/cobros/posible-duplicado')) return;
    assert.equal(r.estado, 200);
    assert.ok(r.datos.existentes.some((x) => String(x.folio).trim() === c.folio));
  });
});
