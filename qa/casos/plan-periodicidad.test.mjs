// ============================================================================
// PLANES QUE NO SON MENSUALES · Oficina Virtual anual · 07-10-2026
// ----------------------------------------------------------------------------
// EL REPORTE
//   El plan OFICINA VIRTUAL figuraba a $10.000 sin periodicidad. Se vende a
//   $70.000 + IVA por 12 meses (manual de ventas v3.0, cap. 7). JESÚSTEAMA y
//   SYMMES pagaron sus $70.000 en septiembre y el Cobro del Mes de octubre les
//   iba a facturar otros $10.000.
//
// LA REGLA (src/lib/periodicidades.js · planTocaEnMes, y su SQL en
// src/utils/planPeriodico.js): un plan de cada N meses se cobra en el mes en
// que no hay cobros no anulados en los N−1 meses anteriores. Con honorario
// propio, se cobra el honorario todos los meses.
//
// P = caso a favor (debe cobrar) · C = caso en contra (no debe cobrar)
// ============================================================================
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { pool, cerrar } from '../arnes.mjs';
import {
    planTocaEnMes, mesesDePeriodicidad, precioConPeriodicidad, sumaAlMes, VALORES_PERIODICIDAD,
} from '../../src/lib/periodicidades.js';
import { sqlPlanTocaEnMes, SQL_PERIODICIDAD_PLAN } from '../../src/utils/planPeriodico.js';

after(async () => { await cerrar(); });

const toca = (periodicidad, mes, cobrosPrevios = [], precioPropio = null) =>
    planTocaEnMes({ periodicidad, mes, cobrosPrevios, precioPropio });

describe('I · la regla, 50 casos', () => {
    // ── Anual (Oficina Virtual) ─────────────────────────────────────────────
    test('I01 P · anual sin cobros previos se cobra (primera vez)', () => assert.equal(toca('anual', '2026-10'), true));
    test('I02 C · anual pagado en septiembre no se cobra en octubre', () => assert.equal(toca('anual', '2026-10', ['2026-09']), false));
    test('I03 C · anual pagado en septiembre no se cobra en agosto del año siguiente', () => assert.equal(toca('anual', '2027-08', ['2026-09']), false));
    test('I04 P · anual pagado en septiembre se renueva en septiembre del año siguiente', () => assert.equal(toca('anual', '2027-09', ['2026-09']), true));
    test('I05 P · anual atrasado: pagado hace 14 meses se cobra', () => assert.equal(toca('anual', '2027-11', ['2026-09']), true));
    test('I06 C · anual: un cobro de hace 11 meses todavía cubre', () => assert.equal(toca('anual', '2027-08', ['2026-09']), false));
    test('I07 C · anual: el último cobro manda aunque haya otros viejos', () => assert.equal(toca('anual', '2027-03', ['2025-01', '2026-06']), false));
    test('I08 P · anual: cruza el cambio de año (diciembre → diciembre)', () => assert.equal(toca('anual', '2027-12', ['2026-12']), true));
    test('I09 C · anual: cruza el cambio de año (diciembre → enero)', () => assert.equal(toca('anual', '2027-01', ['2026-12']), false));
    test('I10 P · anual: un cobro FUTURO no cuenta como pagado antes', () => assert.equal(toca('anual', '2026-10', ['2026-11']), true));
    test('I11 P · anual: un cobro del mismo mes no lo bloquea (lo ve la regla de «ya tiene cobro»)', () => assert.equal(toca('anual', '2026-10', ['2026-10']), true));

    // ── Mensual ─────────────────────────────────────────────────────────────
    test('I12 P · mensual siempre se cobra', () => assert.equal(toca('mensual', '2026-10', ['2026-09']), true));
    test('I13 P · sin periodicidad = mensual', () => assert.equal(toca(undefined, '2026-10', ['2026-09']), true));
    test('I14 P · periodicidad null = mensual', () => assert.equal(toca(null, '2026-10', ['2026-09']), true));
    test('I15 P · periodicidad desconocida = mensual (no deja de cobrar por un dato raro)', () => assert.equal(toca('quincenal', '2026-10', ['2026-09']), true));
    test('I16 P · mensual sin cobros previos', () => assert.equal(toca('mensual', '2026-10'), true));

    // ── Honorario propio ────────────────────────────────────────────────────
    test('I17 P · honorario propio con plan anual: paga su honorario cada mes (CAREGIVER)', () => assert.equal(toca('anual', '2026-10', ['2026-09'], 10000), true));
    test('I18 P · honorario propio 0 también es «propio» (lo decidió alguien)', () => assert.equal(toca('anual', '2026-10', ['2026-09'], 0), true));
    test('I19 C · honorario vacío ("") no es propio', () => assert.equal(toca('anual', '2026-10', ['2026-09'], ''), false));
    test('I20 C · honorario undefined no es propio', () => assert.equal(toca('anual', '2026-10', ['2026-09'], undefined), false));

    // ── Otras periodicidades ────────────────────────────────────────────────
    test('I21 C · trimestral: un mes después no', () => assert.equal(toca('trimestral', '2026-10', ['2026-09']), false));
    test('I22 C · trimestral: dos meses después no', () => assert.equal(toca('trimestral', '2026-11', ['2026-09']), false));
    test('I23 P · trimestral: tres meses después sí', () => assert.equal(toca('trimestral', '2026-12', ['2026-09']), true));
    test('I24 C · bimensual: al mes siguiente no', () => assert.equal(toca('bimensual', '2026-10', ['2026-09']), false));
    test('I25 P · bimensual: dos meses después sí', () => assert.equal(toca('bimensual', '2026-11', ['2026-09']), true));
    test('I26 C · semestral: a los cinco meses no', () => assert.equal(toca('semestral', '2027-02', ['2026-09']), false));
    test('I27 P · semestral: a los seis meses sí', () => assert.equal(toca('semestral', '2027-03', ['2026-09']), true));
    test('I28 C · cuatrimestral: a los tres meses no', () => assert.equal(toca('cuatrimestral', '2026-12', ['2026-09']), false));
    test('I29 P · cuatrimestral: a los cuatro meses sí', () => assert.equal(toca('cuatrimestral', '2027-01', ['2026-09']), true));

    // ── Una sola vez ────────────────────────────────────────────────────────
    test('I30 P · una sola vez, nunca cobrado: se cobra', () => assert.equal(toca('una_vez', '2026-10'), true));
    test('I31 C · una sola vez, ya cobrado hace años: no se vuelve a cobrar', () => assert.equal(toca('una_vez', '2030-10', ['2026-01']), false));
    test('I32 C · una sola vez, cobrado el mes pasado: no', () => assert.equal(toca('una_vez', '2026-10', ['2026-09']), false));
    test('I33 P · una sola vez: un cobro futuro no cuenta', () => assert.equal(toca('una_vez', '2026-10', ['2026-12']), true));

    // ── Entradas raras ──────────────────────────────────────────────────────
    test('I34 C · mes ilegible: no se cobra a ciegas', () => assert.equal(toca('anual', 'octubre'), false));
    test('I35 C · mes vacío: no se cobra a ciegas', () => assert.equal(toca('anual', ''), false));
    test('I36 P · cobros previos ilegibles se ignoran', () => assert.equal(toca('anual', '2026-10', ['basura', null]), true));
    test('I37 C · el mes acepta fecha completa (YYYY-MM-DD)', () => assert.equal(toca('anual', '2026-10-15', ['2026-09-01']), false));
    test('I38 P · mensual con mes ilegible igual se cobra (es el comportamiento de siempre)', () => assert.equal(toca('mensual', 'x'), true));

    // ── Meses por periodicidad ──────────────────────────────────────────────
    test('I39 · anual = 12 meses', () => assert.equal(mesesDePeriodicidad('anual'), 12));
    test('I40 · una_vez = infinito', () => assert.equal(mesesDePeriodicidad('una_vez'), Infinity));
    test('I41 · desconocida = 1', () => assert.equal(mesesDePeriodicidad('xyz'), 1));
    test('I42 · todas las periodicidades de la lista tienen meses', () => {
        for (const v of VALORES_PERIODICIDAD) assert.ok(mesesDePeriodicidad(v) >= 1, v);
    });

    // ── Texto del precio ────────────────────────────────────────────────────
    test('I43 · OV se lee «$70.000 anual»', () => assert.equal(precioConPeriodicidad(70000, 'anual'), '$70.000 anual'));
    test('I44 · mensual se lee solo con el monto', () => assert.equal(precioConPeriodicidad(30000, 'mensual'), '$30.000'));
    test('I45 · sin periodicidad = mensual', () => assert.equal(precioConPeriodicidad(30000), '$30.000'));
    test('I46 · una sola vez', () => assert.equal(precioConPeriodicidad(100000, 'una_vez'), '$100.000 una sola vez'));
    test('I47 · precio ilegible = $0, no NaN', () => assert.equal(precioConPeriodicidad('abc', 'anual'), '$0 anual'));
    test('I48 · solo mensual suma al mes', () => {
        assert.equal(sumaAlMes('mensual'), true);
        assert.equal(sumaAlMes(undefined), true);
        assert.equal(sumaAlMes('anual'), false);
        assert.equal(sumaAlMes('una_vez'), false);
    });

    // ── El SQL ──────────────────────────────────────────────────────────────
    test('I49 · el SQL no usa p.periodicidad directo (sirve antes y después de la migración)', () => {
        const sql = sqlPlanTocaEnMes('$1::date');
        assert.doesNotMatch(sql, /\bp\.periodicidad\b/);
        assert.match(SQL_PERIODICIDAD_PLAN, /to_jsonb\(p\)/);
    });
    test('I50 · el SQL no lleva backticks ni deja de excluir anuladas', () => {
        const sql = sqlPlanTocaEnMes('$1::date');
        assert.equal(sql.includes('`'), false);
        assert.match(sql, /ANULADA/);
        assert.match(sql, /e\.precio_mensual IS NOT NULL/);
    });
});

// ─────────────────────────────────────────────────────────────────────────────
// Contra la base, en SOLO LECTURA. La periodicidad se simula en una subconsulta
// (`p`) para no depender de que la migración esté aplicada: así se prueba la
// regla SQL con los cobros reales de la cartera.
// ─────────────────────────────────────────────────────────────────────────────
const OV = 'cbeee6e2-150b-4d40-b7a7-5483fc05fe27';

const conLectura = async (fn) => {
    const c = await pool.connect();
    try { await c.query('BEGIN READ ONLY'); return await fn(c); }
    finally { await c.query('ROLLBACK'); c.release(); }
};

/** Empresas con su resultado SQL para `mes`, con la periodicidad que diga `perDe(planId)`. */
const evaluar = (c, mes, periodicidadOV = 'anual', resto = 'mensual') => c.query(
    `SELECT e.id, e.razon_social, e.precio_mensual,
            ${sqlPlanTocaEnMes('$1::date')} AS toca,
            p.periodicidad,
            COALESCE((SELECT array_agg(to_char(u.periodo, 'YYYY-MM')) FROM cobro_mensual u
                       WHERE u.empresa_id = e.id AND u.estado::text <> 'ANULADA'), '{}') AS cobros
       FROM empresa e
       LEFT JOIN (SELECT pl.id, pl.precio_base,
                         CASE WHEN pl.id = $2 THEN $3 ELSE $4 END AS periodicidad
                    FROM plan pl) p ON p.id = e.plan_id`,
    [`${mes}-01`, OV, periodicidadOV, resto]);

describe('I · el SQL contra la cartera real (solo lectura)', () => {
    test('JESÚSTEAMA y SYMMES no se facturan en octubre: pagaron el año en septiembre', async () => {
        const { rows } = await conLectura(c => evaluar(c, '2026-10'));
        for (const nombre of ['JESÚSTEAMA', 'SYMMES']) {
            const r = rows.find(x => x.razon_social.toUpperCase().includes(nombre));
            assert.ok(r, `no encontré ${nombre}`);
            assert.equal(r.toca, false, `${nombre} se facturaría en octubre`);
        }
    });

    test('y sí se renuevan en septiembre de 2027', async () => {
        const { rows } = await conLectura(c => evaluar(c, '2027-09'));
        for (const nombre of ['JESÚSTEAMA', 'SYMMES']) {
            const r = rows.find(x => x.razon_social.toUpperCase().includes(nombre));
            assert.equal(r.toca, true, `${nombre} no se renovaría`);
        }
    });

    test('CAREGIVER (OV con $10.000 pactados al mes) se sigue facturando cada mes', async () => {
        const { rows } = await conLectura(c => evaluar(c, '2026-10'));
        const r = rows.find(x => x.razon_social.toUpperCase().includes('CAREGIVER'));
        assert.ok(r);
        assert.equal(r.toca, true);
    });

    test('el SQL y la función de la pantalla dicen lo mismo para TODA la cartera', async () => {
        // Se prueba con la OV anual y con todos los demás planes trimestrales,
        // para que la comparación ejerza la regla en todas las empresas.
        for (const mes of ['2026-10', '2026-12', '2027-09']) {
            const { rows } = await conLectura(c => evaluar(c, mes, 'anual', 'trimestral'));
            const distintos = rows.filter(r => r.toca !== planTocaEnMes({
                periodicidad: r.periodicidad || 'mensual',
                precioPropio: r.precio_mensual,
                cobrosPrevios: r.cobros,
                mes,
            }));
            assert.deepEqual(distintos.map(r => r.razon_social), [], `difieren en ${mes}`);
        }
    });

    test('con la periodicidad real de la base, nadie con plan mensual deja de cobrarse', async () => {
        // Antes de la migración, to_jsonb(p) no trae periodicidad: todo se lee
        // mensual, como hasta hoy. Después, solo la OV es anual.
        const { rows } = await conLectura(c => c.query(
            `SELECT e.razon_social, ${SQL_PERIODICIDAD_PLAN} AS per, ${sqlPlanTocaEnMes('$1::date')} AS toca
               FROM empresa e LEFT JOIN plan p ON p.id = e.plan_id`, ['2026-10-01']));
        const mensualesQueNo = rows.filter(r => r.per === 'mensual' && !r.toca);
        assert.deepEqual(mensualesQueNo, []);
    });

    test('las consultas del Cobro del Mes con la regla se preparan sin error', async () => {
        await conLectura(async (c) => {
            await c.query(`PREPARE qa_generar_alta AS
                SELECT e.id FROM empresa e LEFT JOIN plan p ON p.id = e.plan_id
                 WHERE ${sqlPlanTocaEnMes(`date_trunc('month', (now() AT TIME ZONE 'America/Santiago')::date)::date`)}`);
            await c.query('DEALLOCATE qa_generar_alta');
        });
    });
});
