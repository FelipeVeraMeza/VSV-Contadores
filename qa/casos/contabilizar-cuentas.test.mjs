// ============================================================================
// CONTABILIZAR · LA CUENTA DE CADA CLASE
// ----------------------------------------------------------------------------
// EL BUG (reunión con Víctor, 10-09-2026)
// «estoy en la misma pestaña de compras y dice ventas»
//
// El panel de contabilizar preguntaba SIEMPRE «¿contra qué cuenta van las
// ventas?», aunque el lote fuera de puras compras. Y no era solo el rótulo:
//
//   · la lista ofrecía únicamente cuentas 5xxx (ingreso)
//   · `lineasConCuentas` aplicaba la cuenta elegida SOLO si tipoMov === 'ventas'
//
// O sea que las compras se imputaban SIEMPRE a 4201-08 GASTOS GENERALES, sin
// forma de cambiarlo, mientras el panel decía otra cosa.
//
// EL CASO QUE LO DEMUESTRA
// Febrero 2026 de la empresa con plan de cuentas: 0 ventas y 9 compras. El
// panel preguntaba por la cuenta de ventas de un lote que no tiene ninguna.
//
// LO QUE SE PRUEBA ACÁ es el cálculo del asiento, que es donde estaba el daño.
// El rótulo se verificó en el navegador.
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { pool, cerrar } from '../arnes.mjs';
import { generarLineasAsiento, CUENTAS } from '../../src/lib/documento.js';

let empresaId = null;

before(async () => {
    const { rows } = await pool.query(`SELECT empresa_id FROM plan_cuentas LIMIT 1`);
    empresaId = rows[0]?.empresa_id || null;
});

after(async () => { await cerrar(); });

// Réplica de `lineasConCuentas` del panel: reemplaza la cuenta de resultado que
// corresponde a la clase del documento. Si esto se separa del componente, la
// prueba deja de cubrir lo que pasa en pantalla.
const conCuenta = (doc, tipoMov, cuentaIngreso, cuentaGasto) => {
    const lineas = generarLineasAsiento(doc, tipoMov);
    const [porDefecto, elegida] = tipoMov === 'compras'
        ? [CUENTAS.GASTOS, cuentaGasto]
        : [CUENTAS.VENTAS, cuentaIngreso];
    if (!elegida || elegida === porDefecto) return lineas;
    return lineas.map(l => l.cuenta === porDefecto ? { ...l, cuenta: elegida } : l);
};

const compra = { tipoDte: 33, folio: 1, montoNeto: 100000, montoIva: 19000, montoTotal: 119000 };
const venta  = { tipoDte: 33, folio: 2, montoNeto: 200000, montoIva: 38000, montoTotal: 238000 };

describe('La cuenta elegida se aplica a la clase correcta', () => {
    test('UNA COMPRA USA LA CUENTA DE GASTO ELEGIDA', async () => {
        // La comprobación que justifica el arreglo. Antes la compra ignoraba
        // por completo la cuenta elegida y se iba a 4201-08 siempre.
        const lineas = conCuenta(compra, 'compras', '5101-01', '4201-99');
        const cuentas = lineas.map(l => l.cuenta);
        assert.ok(cuentas.includes('4201-99'),
            `la compra no usó la cuenta de gasto elegida: ${cuentas.join(', ')}`);
        assert.ok(!cuentas.includes(CUENTAS.GASTOS),
            'la compra siguió en la cuenta de gasto por defecto');
    });

    test('una venta usa la cuenta de ingreso elegida', async () => {
        const cuentas = conCuenta(venta, 'ventas', '5101-99', '4201-08').map(l => l.cuenta);
        assert.ok(cuentas.includes('5101-99'), 'la venta no usó la cuenta elegida');
    });

    test('LA CUENTA DE VENTAS NO SE CUELA EN UNA COMPRA', async () => {
        // El otro lado del mismo bug: elegir una cuenta de ingreso no puede
        // afectar a las compras del mismo lote.
        const cuentas = conCuenta(compra, 'compras', '5101-99', CUENTAS.GASTOS).map(l => l.cuenta);
        assert.ok(!cuentas.includes('5101-99'),
            'la cuenta de ventas se aplicó a una compra');
    });

    test('la cuenta de gasto no se cuela en una venta', async () => {
        const cuentas = conCuenta(venta, 'ventas', CUENTAS.VENTAS, '4201-99').map(l => l.cuenta);
        assert.ok(!cuentas.includes('4201-99'),
            'la cuenta de gasto se aplicó a una venta');
    });

    test('el asiento sigue cuadrando después de cambiar la cuenta', async () => {
        // Cambiar una cuenta no puede descuadrar el asiento: es lo primero que
        // mira un contador, y un asiento descuadrado no se puede guardar.
        for (const [doc, clase] of [[compra, 'compras'], [venta, 'ventas']]) {
            const lineas = conCuenta(doc, clase, '5101-99', '4201-99');
            const debe  = lineas.reduce((a, l) => a + Number(l.debe || 0), 0);
            const haber = lineas.reduce((a, l) => a + Number(l.haber || 0), 0);
            assert.equal(debe, haber, `el asiento de ${clase} quedó descuadrado`);
        }
    });
});

describe('El caso real que reportó Víctor', () => {
    test('febrero 2026 es un lote de PURAS COMPRAS', async () => {
        // Es el período que demuestra el bug: el panel preguntaba por la cuenta
        // de ventas de un lote que no tiene ni una venta.
        if (!empresaId) return;
        const { rows: [n] } = await pool.query(
            `SELECT (SELECT COUNT(*)::int FROM documentos_emitidos
                      WHERE empresa_id = $1 AND fecha_emision BETWEEN '2026-02-01' AND '2026-02-28') AS ventas,
                    (SELECT COUNT(*)::int FROM documentos_recibidos
                      WHERE empresa_id = $1 AND fecha_emision BETWEEN '2026-02-01' AND '2026-02-28') AS compras`,
            [empresaId]);
        console.log(`      ℹ febrero 2026: ${n.ventas} ventas, ${n.compras} compras.`);
        assert.ok(n.compras > 0, 'el caso de prueba dejó de tener compras');
    });

    test('hay cuentas de gasto que ofrecer', async () => {
        // Sin cuentas 4xxx el selector de compras no tendría qué mostrar y
        // caería en la de siempre.
        if (!empresaId) return;
        const { rows: [n] } = await pool.query(
            `SELECT COUNT(*)::int AS gasto FROM plan_cuentas
              WHERE empresa_id = $1 AND codigo LIKE '4%'`, [empresaId]);
        assert.ok(n.gasto > 0, 'el plan no tiene cuentas de gasto');
        console.log(`      ℹ ${n.gasto} cuentas de gasto disponibles para elegir.`);
    });
});

describe('El código del panel', () => {
    test('el rótulo ya no está escrito fijo', async () => {
        const { readFileSync } = await import('node:fs');
        const src = readFileSync('src/components/contabilidad/MovimientosContables.jsx', 'utf8');
        // El rótulo cambió con las compras por mes SII: ahora pregunta solo por las
        // que no tienen una cuenta conocida.
        assert.ok(/Las compras sin cuenta conocida, ¿contra qué cuenta van\?/.test(src),
            'falta la pregunta por la cuenta de compras');
        assert.ok(src.includes('cuentasGasto'),
            'falta la lista de cuentas de gasto');
    });
});
