// ============================================================================
// FICHA DE COBRANZA · HISTORIAL COMPLETO DE CADA FACTURA · 30-11-2026
// ----------------------------------------------------------------------------
// Tarea «FACTURADOR · Historial al desplegar una factura»: al abrir un cliente
// en Cobro del Mes (sin ir a otra pantalla) se ve, por factura: emisión,
// vencimiento, cuándo se pagó, cuánto se pagó y cuánto queda, y todos sus meses.
// ============================================================================
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const ficha = readFileSync(new URL('../../src/components/facturacion/cobranza/FichaCobranza.jsx', import.meta.url), 'utf8');

describe('La pantalla muestra el historial completo', () => {
    test('P · columnas de emisión, vencimiento, pagado y lo que queda', () => {
        for (const t of ['Emitida', 'Vence', 'Pagado', 'Queda', 'c.fechaEmision', 'c.fechaVencimiento', 'c.pagado', 'c.falta'])
            assert.ok(ficha.includes(t), t);
    });
    test('P · muestra todos los meses del cliente, no solo el actual', () => {
        assert.match(ficha, /datos\.cobros\.map/);
    });
});

let pool = null;
try { ({ pool } = await import('../../src/database/db.js')); await pool.query('SELECT 1'); } catch { pool = null; }
describe('El servidor entrega esos datos', { skip: !pool && 'sin base de datos' }, async () => {
    const { fichaEmpresa } = await import('../../src/controllers/cobranza.controllers.js');
    after(async () => { await pool.end(); });
    await test('P · un cliente con varios meses trae fecha de emisión, vencimiento, pagado y falta', async () => {
        const { rows: [e] } = await pool.query(
            `SELECT cm.empresa_id, cm.organizacion_id FROM cobro_mensual cm
              WHERE cm.estado = 'PAGADA' AND cm.fecha_emision IS NOT NULL
              GROUP BY 1, 2 HAVING count(*) >= 3 LIMIT 1`);
        let o;
        await fichaEmpresa({ user: { rol: 'Administrador', organizacionId: e.organizacion_id }, params: { empresaId: e.empresa_id }, query: {} },
            { json: (d) => { o = d; }, status() { return this; } });
        assert.ok(o.cobros.length >= 3, 'trae varios meses');
        const pagada = o.cobros.find((c) => c.estado === 'PAGADA');
        assert.ok(pagada.fechaEmision && pagada.fechaVencimiento, 'emisión y vencimiento');
        assert.ok(pagada.pagado > 0 && pagada.falta === 0, 'pagado y lo que queda');
    });
});
