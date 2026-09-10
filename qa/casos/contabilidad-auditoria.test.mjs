// ============================================================================
// CONTABILIDAD · QUE LOS NÚMEROS SALGAN DE LA BASE
// ----------------------------------------------------------------------------
// LA AUDITORÍA (10-09-2026)
// Tres endpoints del módulo contable devolvían datos escritos a mano:
//
//   /accounting/metrics         activos $15.500.000, pasivos $8.200.000,
//                               48 asientos, «Sincronizado»
//   /accounting/journal-entries dos asientos inventados: «Apertura de Caja
//                               Mensual» y «Pago Proveedores Servicios»
//   /accounting/reconcile-ia    esperaba 1,5 s y reportaba «15 conciliados,
//                               98% de precisión» sin leer la cartola
//
// Todo eso con la tabla `comprobantes` en CERO filas. Los números no podían
// ser ciertos ni por casualidad.
//
// EL PEOR DE LOS TRES ES LA CONCILIACIÓN, y no por la cifra: MIENTE SOBRE UNA
// ACCIÓN. Quien la usara daría por conciliada una cartola que nadie revisó, y
// la conciliación es justamente el control que detecta pagos que faltan o
// cobros duplicados. Además era imposible que funcionara: `movimientos_bancarios`
// no tiene columna donde marcar que algo quedó conciliado.
//
// LA REGLA QUE FIJA ESTA PRUEBA
// En contabilidad, cero es una respuesta legítima. Inventar no.
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { pedir, pool, cerrar } from '../arnes.mjs';
import { readFileSync } from 'node:fs';

let empresaId = null;

before(async () => {
    // La empresa que tiene plan de cuentas: es la única con contabilidad real.
    const { rows } = await pool.query(
        `SELECT empresa_id FROM plan_cuentas WHERE empresa_id IS NOT NULL LIMIT 1`);
    empresaId = rows[0]?.empresa_id || null;
});

after(async () => { await cerrar(); });

describe('Las métricas salen del libro mayor', () => {
    test('LOS TOTALES COINCIDEN CON LOS ASIENTOS REALES', async () => {
        // La comprobación que justifica el cambio: antes decía $15.500.000 de
        // activos con la tabla de comprobantes vacía.
        if (!empresaId) return;
        const r = await pedir(`/accounting/metrics?empresaId=${empresaId}`, { empresaId });
        assert.ok(r.estado < 400, `respondió ${r.estado}`);

        const { rows: [real] } = await pool.query(
            `SELECT COUNT(DISTINCT c.id)::int AS asientos
               FROM comprobantes c WHERE c.empresa_id = $1::uuid`, [empresaId]);

        assert.equal(r.datos.asientosTotal, real.asientos,
            'el panel no cuenta los asientos que hay en la base');
        if (real.asientos === 0) {
            assert.equal(r.datos.totalActivos, 0, 'sin asientos, el activo debe ser 0');
            assert.equal(r.datos.totalPasivos, 0, 'sin asientos, el pasivo debe ser 0');
            assert.equal(r.datos.sinDatos, true, 'no avisa de que no hay datos');
        }
    });

    test('el patrimonio es activos menos pasivos, no un número suelto', async () => {
        if (!empresaId) return;
        const r = await pedir(`/accounting/metrics?empresaId=${empresaId}`, { empresaId });
        assert.equal(r.datos.patrimonio, r.datos.totalActivos - r.datos.totalPasivos,
            'el patrimonio no cuadra con el activo y el pasivo que muestra');
    });

    test('NO VUELVEN LAS CIFRAS DE LA MAQUETA', async () => {
        if (!empresaId) return;
        const r = await pedir(`/accounting/metrics?empresaId=${empresaId}`, { empresaId });
        for (const falso of [15500000, 8200000, 7300000]) {
            assert.notEqual(r.datos.totalActivos, falso);
            assert.notEqual(r.datos.totalPasivos, falso);
            assert.notEqual(r.datos.patrimonio, falso);
        }
        assert.notEqual(r.datos.variacion, '+12.5%', 'volvió la variación inventada');
    });
});

describe('El libro diario lee la base', () => {
    test('NO DEVUELVE LOS DOS ASIENTOS INVENTADOS', async () => {
        // LA PRUEBA MÁS IMPORTANTE DEL ARCHIVO. Un libro diario es el registro
        // legal de los movimientos: ahí aparecían dos que nunca ocurrieron.
        if (!empresaId) return;
        const r = await pedir(`/accounting/journal-entries?empresaId=${empresaId}`, { empresaId });
        const texto = JSON.stringify(r.datos || {});
        for (const falso of ['as-001', 'as-002', 'Apertura de Caja Mensual',
                             'Pago Proveedores Servicios']) {
            assert.ok(!texto.includes(falso), `todavía devuelve «${falso}»`);
        }
    });

    test('el total coincide con los comprobantes de la empresa', async () => {
        if (!empresaId) return;
        const r = await pedir(`/accounting/journal-entries?empresaId=${empresaId}`, { empresaId });
        const { rows: [real] } = await pool.query(
            `SELECT COUNT(*)::int AS n FROM comprobantes WHERE empresa_id = $1::uuid`, [empresaId]);
        assert.equal(r.datos.total, real.n,
            'el libro diario no muestra el mismo total que hay guardado');
    });

    test('la búsqueda ya no se ignora', async () => {
        // Antes `search` se recibía y se descartaba: buscar cualquier cosa
        // devolvía los mismos dos asientos inventados.
        if (!empresaId) return;
        const r = await pedir(
            `/accounting/journal-entries?empresaId=${empresaId}&search=zzz-no-existe-zzz`,
            { empresaId });
        assert.equal(r.datos.total, 0, 'una búsqueda imposible devolvió resultados');
    });
});

describe('La conciliación bancaria no simula trabajo', () => {
    test('NO DICE QUE CONCILIÓ SIN HABER MIRADO NADA', async () => {
        if (!empresaId) return;
        const r = await pedir('/accounting/reconcile-ia', {
            metodo: 'POST', cuerpo: { empresaId, cartolaId: 'x' }, empresaId });
        assert.equal(r.estado, 501, `respondió ${r.estado}`);
        const texto = JSON.stringify(r.datos || {});
        assert.ok(!texto.includes('98%'), 'sigue informando una precisión inventada');
        assert.ok(!texto.includes('exitosamente'), 'sigue diciendo que procesó la cartola');
    });

    test('los movimientos bancarios siguen ahí, intactos', async () => {
        // El arreglo apaga la conciliación, no borra datos: hay 555 movimientos
        // esperando a que se construya de verdad.
        const { rows: [n] } = await pool.query(
            `SELECT COUNT(*)::int AS total FROM movimientos_bancarios`);
        assert.ok(n.total > 0, 'se perdieron los movimientos bancarios');
        console.log(`      ℹ ${n.total} movimientos bancarios esperando conciliación real.`);
    });
});

describe('El código no vuelve a inventar', () => {
    const sinComentarios = (src) => src
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^\s*\/\/.*$/gm, '');
    const src = (() => {
        try { return sinComentarios(readFileSync('src/controllers/accounting.controllers.js', 'utf8')); }
        catch { return ''; }
    })();

    test('no quedan cifras de balance escritas a mano', () => {
        for (const falso of ['15500000', '8200000', '7300000', '"+12.5%"']) {
            assert.ok(!src.includes(falso), `volvió ${falso} al código`);
        }
    });

    test('no quedan asientos de ejemplo', () => {
        for (const falso of ['as-001', 'as-002', 'Apertura de Caja']) {
            assert.ok(!src.includes(falso), `volvió «${falso}» al código`);
        }
    });

    test('la conciliación no vuelve a simular una espera', () => {
        // El setTimeout de 1,5 s existía solo para que pareciera que trabajaba.
        assert.ok(!/setTimeout\([\s\S]{0,400}matchedCount/.test(src),
            'volvió la espera falsa de la conciliación');
        assert.ok(!src.includes('accuracy'), 'volvió la precisión inventada');
    });
});

describe('El estado real del módulo', () => {
    test('radiografía de contabilidad', async () => {
        // Informa, no falla. Es el cuadro que hay que mirar antes de decidir
        // qué construir.
        const { rows: [n] } = await pool.query(
            `SELECT (SELECT COUNT(*)::int FROM comprobantes)            AS asientos,
                    (SELECT COUNT(*)::int FROM comprobantes_detalle)    AS lineas,
                    (SELECT COUNT(*)::int FROM plan_cuentas)            AS cuentas,
                    (SELECT COUNT(DISTINCT empresa_id)::int FROM plan_cuentas)        AS con_plan,
                    (SELECT COUNT(DISTINCT empresa_id)::int FROM documentos_emitidos) AS con_ventas,
                    (SELECT COUNT(*)::int FROM documentos_emitidos)     AS ventas,
                    (SELECT COUNT(*)::int FROM documentos_recibidos)    AS compras,
                    (SELECT COUNT(*)::int FROM movimientos_bancarios)   AS banco`);
        console.log(`      ℹ asientos: ${n.asientos} · líneas: ${n.lineas} · cuentas: ${n.cuentas}`);
        console.log(`      ℹ empresas con plan de cuentas: ${n.con_plan} · con ventas: ${n.con_ventas}`);
        console.log(`      ℹ documentos esperando contabilizar: ${n.ventas} ventas, ${n.compras} compras`);
        console.log(`      ℹ movimientos bancarios: ${n.banco}`);
    });
});
