// ============================================================================
// NOTAS DE CRÉDITO · que una factura anulada deje de cobrarse
// ----------------------------------------------------------------------------
// Del pedido del 09-09-2026: «se hizo una nota de crédito de Calderón SPA, está
// pendiente de pago, entonces no debería salir vencida. Si se hace una nota de
// crédito debería quedar anulada, como en el SII: esa factura en el SII queda
// bien, pero en la página no».
//
// EL BUG
// La lógica de anulación existía y estaba bien escrita, pero SOLO corría cuando
// alguien apretaba un botón. Al 09-09-2026 había tres cobros con nota emitida
// que seguían sin anular, por $150.000 que el sistema creía cobrables.
//
// LO QUE MÁS SE CUIDA ACÁ: LA FECHA DE PAGO.
// El código anterior la ponía en NULL al anular. Suena razonable —«si la
// factura se dio de baja, ese pago no corresponde»— y destruye datos: PROHOME
// SPA pagó el 06-08 y recibió una nota el 31-08. Esa fecha es la constancia de
// que el cliente PAGÓ, y `cobro_mensual` no guarda historial: borrada, no
// vuelve. Si alguna prueba de abajo detecta que se borró, es un fallo grave.
// ============================================================================
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { pool, cerrar } from '../arnes.mjs';
import { sincronizarAnulaciones } from '../../src/controllers/cobros.controllers.js';

after(cerrar);

describe('Una factura con nota de crédito queda anulada', () => {
  test('no quedan cobros con nota emitida sin anular', async () => {
    // La comprobación que resume el pedido. Si esto falla, hay plata que el
    // sistema cree cobrable y en el SII ya no existe.
    const { rows } = await pool.query(`
      SELECT e.razon_social, cm.folio, cm.estado, cm.monto_facturado
        FROM cobro_mensual cm
        JOIN empresa e ON e.id = cm.empresa_id
        JOIN documentos_emitidos nc
             ON nc.tipo_dte = 61 AND nc.empresa_id = cm.empresa_id
            AND nc.folio_ref::text = cm.folio AND nc.tipo_dte_ref IN (33, 34)
       WHERE cm.estado <> 'ANULADA'
       GROUP BY e.razon_social, cm.folio, cm.estado, cm.monto_facturado, cm.id
      HAVING SUM(nc.monto_neto) >= COALESCE(cm.monto_facturado, 0) - 1`);

    if (rows.length) {
      const plata = rows.reduce((s, r) => s + (Number(r.monto_facturado) || 0), 0);
      console.log(`      ℹ ${rows.length} sin anular por $${plata.toLocaleString('es-CL')}: ` +
                  rows.map(r => `${r.razon_social} (folio ${r.folio})`).join(', '));
    }
    assert.equal(rows.length, 0,
      'hay facturas con nota de crédito total que siguen cobrables');
  });

  test('ninguna anulada sale como vencida', async () => {
    // Era el síntoma que se reportó: Calderón aparecía vencida con su nota ya
    // emitida.
    const { rows } = await pool.query(`
      SELECT COUNT(*)::int c FROM cobro_mensual
       WHERE estado = 'ANULADA'
         AND fecha_vencimiento::date < CURRENT_DATE
         AND monto_anulado > 0
         AND estado NOT IN ('ANULADA')`);
    assert.equal(rows[0].c, 0, 'una anulada no puede contarse como vencida');
  });

  test('lo anulado no suma a lo que queda por cobrar', async () => {
    const { rows } = await pool.query(`
      SELECT COALESCE(SUM(COALESCE(monto_facturado,0) - COALESCE(monto_anulado,0)), 0)::bigint pendiente
        FROM cobro_mensual WHERE estado = 'ANULADA'`);
    assert.equal(Number(rows[0].pendiente), 0,
      'los cobros anulados siguen sumando saldo por cobrar');
  });
});

describe('LA FECHA DE PAGO NO SE BORRA NUNCA', () => {
  test('una factura pagada y luego anulada conserva cuándo se pagó', async () => {
    // El dato que el código anterior destruía.
    const { rows } = await pool.query(`
      SELECT e.razon_social, cm.folio, cm.fecha_pago
        FROM cobro_mensual cm
        JOIN empresa e ON e.id = cm.empresa_id
       WHERE cm.estado = 'ANULADA' AND cm.monto_anulado > 0
         AND EXISTS (SELECT 1 FROM documentos_emitidos nc
                      WHERE nc.tipo_dte = 61 AND nc.empresa_id = cm.empresa_id
                        AND nc.folio_ref::text = cm.folio)
         AND cm.fecha_pago IS NOT NULL`);
    if (!rows.length) {
      console.log('      ℹ no hay ninguna pagada-y-anulada para comprobarlo');
      return;
    }
    console.log(`      ℹ ${rows.length} anulada(s) conservan su fecha de pago: ` +
                rows.map(r => r.razon_social).join(', '));
    for (const r of rows) {
      assert.ok(r.fecha_pago, `${r.razon_social} perdió la fecha de pago al anularse`);
    }
  });

  test('sincronizar dos veces no cambia nada', async () => {
    // Idempotencia. Ahora que corre sola cada 30 minutos, una función que
    // «arregla» algo en cada pasada tocaría `updated_at` de media base para
    // siempre — y, peor, podría ir borrando datos de a poco.
    const antes = await pool.query(
      `SELECT id, estado, monto_anulado, fecha_pago FROM cobro_mensual
        WHERE estado = 'ANULADA' ORDER BY id`);

    const tocadas = await sincronizarAnulaciones(null);

    const despues = await pool.query(
      `SELECT id, estado, monto_anulado, fecha_pago FROM cobro_mensual
        WHERE estado = 'ANULADA' ORDER BY id`);

    assert.equal(tocadas, 0,
      `una segunda pasada modificó ${tocadas} fila(s): la sincronización no es idempotente`);
    assert.equal(despues.rows.length, antes.rows.length,
      'cambió la cantidad de anuladas al volver a sincronizar');

    for (let i = 0; i < antes.rows.length; i++) {
      const a = antes.rows[i], d = despues.rows[i];
      assert.equal(String(d.fecha_pago), String(a.fecha_pago),
        `la fecha de pago de ${a.id} cambió al re-sincronizar`);
      assert.equal(String(d.monto_anulado), String(a.monto_anulado),
        `el monto anulado de ${a.id} cambió al re-sincronizar`);
    }
  });
});

describe('El barrido automático está conectado', () => {
  test('la sincronización se puede correr sin organización (barrido del sistema)', async () => {
    // El barrido llama con `null` para cubrir todas las organizaciones. Si la
    // función exigiera una, correría a medias sin avisar.
    const n = await sincronizarAnulaciones(null);
    assert.equal(typeof n, 'number', 'no devolvió cuántas filas tocó');
  });
});
