// ============================================================================
// CARGA DE DOCUMENTOS DEL SII Y EL MES DEL F29 · 04-12-2026
// ----------------------------------------------------------------------------
// Sin servidor: `node --test qa/casos/sii-carga-documentos.test.mjs`. Crea una
// empresa de prueba fuera de cartera y la borra al terminar.
//   · un documento que no se puede guardar no bota a los demás
//   · volver a extraer completa el período de lo que se bajó sin él
//   · una factura del día 1 es de ese mes, no del anterior
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { pool, cerrar, sesionDe } from '../arnes.mjs';
import { cargarJSONaBD } from '../../src/components/contabilidad/scripts/subir_documentos_db.mjs';
import { fechaDocumento } from '../../src/controllers/iva.controllers.js';

let empresa = null;

const doc = (folio, extra = {}) => ({
    Categoria: 'Compra', Documento_Origen: 'Factura Electrónica (33)', Periodo: '09/2026', Folio: String(folio),
    RUT_Proveedor: '76.000.000-0', Razon_Social: 'PROVEEDOR DE PRUEBA', Fecha_Docto: '01/09/2026',
    Monto_Neto: '1.000', IVA_Recuperable: '190', Monto_Total: '1.190', ...extra,
});
const cargar = (docs) => cargarJSONaBD(empresa, docs);

before(async () => {
    const s = await sesionDe('Administrador');
    const { rows: [e] } = await pool.query(
        `INSERT INTO empresa (razon_social, organizacion_id, activo, en_cartera) VALUES ($1, $2, true, false) RETURNING id`,
        [`QA-sii-${Date.now().toString(36)} SPA`, s.organizacion_id]);
    empresa = e.id;
});
after(async () => {
    if (empresa) await pool.query('DELETE FROM empresa WHERE id = $1', [empresa]);
    await cerrar();
});

describe('Carga de documentos del SII', () => {
    test('un documento malo no bota a los demás, y se cuenta', async () => {
        const r = await cargar([doc(1), doc(2, { Razon_Social: 'X'.repeat(300) }), doc(3)]);
        assert.equal(r.compras, 2);
        assert.equal(r.errores, 1);
        const { rows } = await pool.query('SELECT folio::int FROM documentos_recibidos_empresa WHERE empresa_id = $1 ORDER BY 1', [empresa]);
        assert.deepEqual(rows.map(x => x.folio), [1, 3]);
    });

    test('compras y ventas quedan en el mes que el SII las registra', async () => {
        await cargar([doc(10, { Fecha_Docto: '28/08/2026' }), doc(11, { Categoria: 'Venta', Fecha_Docto: '28/08/2026' })]);
        for (const t of ['documentos_recibidos_empresa', 'documentos_emitidos_empresa']) {
            const { rows } = await pool.query(
                `SELECT to_char(periodo_tributario, 'YYYY-MM-DD') AS p FROM ${t} WHERE empresa_id = $1 AND folio IN (10, 11)`, [empresa]);
            assert.deepEqual(rows, [{ p: '2026-09-01' }], t);
        }
        await pool.query('DELETE FROM documentos_recibidos_empresa WHERE empresa_id = $1 AND folio = 10', [empresa]);
    });

    test('volver a extraer completa el período que faltaba', async () => {
        await pool.query('UPDATE documentos_recibidos_empresa SET periodo_tributario = NULL WHERE empresa_id = $1', [empresa]);
        const r = await cargar([doc(1), doc(3)]);
        assert.equal(r.omitidos, 2);
        const { rows: [x] } = await pool.query(
            `SELECT count(*) FILTER (WHERE periodo_tributario = '2026-09-01')::int AS n FROM documentos_recibidos_empresa WHERE empresa_id = $1`, [empresa]);
        assert.equal(x.n, 2);
    });

    test('la factura del día 1 es de ese mes', async () => {
        const { rows: [x] } = await pool.query(
            `SELECT to_char(${fechaDocumento('f')}, 'YYYY-MM-DD') AS dia, to_char(${fechaDocumento('g')}, 'YYYY-MM-DD') AS con_hora
               FROM (SELECT '2026-09-01 00:00+00'::timestamptz f, '2026-10-01 01:30+00'::timestamptz g) t`);
        assert.equal(x.dia, '2026-09-01');
        assert.equal(x.con_hora, '2026-09-30');
    });
});
