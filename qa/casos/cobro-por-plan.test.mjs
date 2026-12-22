// ============================================================================
// COBRO POR PLAN CONTRATADO · 28-10-2026
// ----------------------------------------------------------------------------
// «Si a un cliente no se le dio de baja el plan, se le debe facturar igual. Hoy
// se da de baja el cliente completo, pero debería darse de baja el plan que
// tiene contratado» (Felipe).
//
// El caso que lo motivó: en octubre de 2026 AMIL tenía dos facturas extra a
// comienzos de mes e Inversiones AYE su oficina virtual anual. «Sincronizar
// con CRM» no les creó la mensualidad porque ya tenían ALGÚN cobro en el mes,
// y nada lo avisaba.
//
// La primera parte prueba la regla (services/cobrosPorPlan.js) directo contra
// la base, con empresas de prueba y en un mes lejano (2031) para no cruzarse
// con el Cobro del Mes real. La segunda, los botones de la ficha por HTTP.
// ============================================================================
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { pedir, pool, cerrar, alTerminar, sesionDe } from '../arnes.mjs';
import { cobrosSinCrear, generarCobrosDelMes, darDeBajaPlan } from '../../src/services/cobrosPorPlan.js';

after(cerrar);

const MARCA = `QA-cpp-${Date.now().toString(36)}`;
const MES = (aaaamm) => `'${aaaamm}-01'::date`;
const MES_EN_CURSO = `date_trunc('month', (now() AT TIME ZONE 'America/Santiago')::date)::date`;

const planDe = async (orgId, nombre) => (await pool.query(
    `SELECT id, precio_base FROM plan WHERE organizacion_id = $1 AND nombre = $2`, [orgId, nombre])).rows[0];

// Empresa facturable (activa y en cartera) para que la regla la tome. La
// generación de cada prueba va acotada a ELLA (empresaIds), así que no toca a
// ningún cliente real.
const crearEmpresa = async (orgId, sufijo) => {
    const { rows: [e] } = await pool.query(
        `INSERT INTO empresa (razon_social, organizacion_id, activo, en_cartera)
         VALUES ($1, $2, true, true) RETURNING id`, [`${MARCA} ${sufijo}`, orgId]);
    alTerminar(async () => {
        await pool.query('DELETE FROM cobro_mensual WHERE empresa_id = $1', [e.id]);
        await pool.query('DELETE FROM bitacora_gestion WHERE empresa_id = $1', [e.id]);
        await pool.query('DELETE FROM empresa_plan_historial WHERE empresa_id = $1', [e.id]);
        await pool.query('DELETE FROM empresa_plan WHERE empresa_id = $1', [e.id]);
        await pool.query('DELETE FROM empresa WHERE id = $1', [e.id]);
    });
    return e.id;
};
const contratar = async (empresaId, planId, precio, { principal = true, desde = '2026-01-01' } = {}) => (await pool.query(
    `INSERT INTO empresa_plan (empresa_id, plan_id, precio_pactado, principal, fecha_inicio)
     VALUES ($1, $2, $3, $4, $5::date) RETURNING id`, [empresaId, planId, precio, principal, desde])).rows[0].id;
const cobrosDe = async (empresaId, mesSql) => (await pool.query(
    `SELECT cm.id, cm.empresa_plan_id, cm.estado, ROUND(cm.monto_esperado)::int AS monto, TRIM(cm.folio) AS folio,
            to_char(cm.servicio_desde, 'YYYY-MM') AS desde, to_char(cm.servicio_hasta, 'YYYY-MM') AS hasta
       FROM cobro_mensual cm WHERE cm.empresa_id = $1 AND cm.periodo = ${mesSql} ORDER BY cm.monto_esperado`, [empresaId])).rows;
const generar = (orgId, empresaId, mesSql) => generarCobrosDelMes(pool, { organizacionId: orgId, mes: mesSql, empresaIds: [empresaId] });

describe('Cobro por plan: cada plan vigente genera su cobro', () => {
    test('una factura puntual en el mes NO deja al cliente sin su mensualidad (caso AMIL)', async () => {
        const s = await sesionDe('Administrador'); if (!s) return;
        const go = await planDe(s.organizacion_id, 'GO'); if (!go) return;
        const emp = await crearEmpresa(s.organizacion_id, 'puntual');
        const ep = await contratar(emp, go.id, 30000);
        // Factura extra emitida a comienzos de mes, sin plan. PAGADA y no
        // PENDIENTE_PAGO a propósito: el registro de correos se ubica en «el
        // último mes con deuda» y una deuda de prueba en 2031 lo movía mientras
        // la suite corría (cobro-y-envio-ordenados fallaba en paralelo).
        await pool.query(
            `INSERT INTO cobro_mensual (organizacion_id, empresa_id, periodo, monto_esperado, monto_facturado, estado, folio, fecha_vencimiento)
             VALUES ($1, $2, ${MES('2031-03')}, 65000, 65000, 'PAGADA', $3, '2031-04-05')`,
            [s.organizacion_id, emp, `${MARCA}-1`]);

        const r = await generar(s.organizacion_id, emp, MES('2031-03'));
        assert.equal(r.generados, 1, 'debió crear la mensualidad aunque ya hubiera una factura en el mes');
        const mensualidad = (await cobrosDe(emp, MES('2031-03'))).find(c => c.estado === 'POR_EMITIR');
        assert.equal(mensualidad?.empresa_plan_id, ep, 'la mensualidad queda ligada a su plan');
        assert.equal(mensualidad?.monto, 30000);
    });

    test('dos planes = dos cobros; el anual dice el año que cubre', async () => {
        const s = await sesionDe('Administrador'); if (!s) return;
        const go = await planDe(s.organizacion_id, 'GO');
        const ov = await planDe(s.organizacion_id, 'OFICINA VIRTUAL');
        if (!go || !ov) return;
        const emp = await crearEmpresa(s.organizacion_id, 'dos-planes');
        await contratar(emp, go.id, 30000);
        await contratar(emp, ov.id, 70000, { principal: false });

        // Lo que la pantalla promete («Falta preparar 2») es lo que el botón crea (22-12-2026).
        const contar = () => cobrosSinCrear(pool, { organizacionId: s.organizacion_id, mes: MES('2031-05'), empresaIds: [emp] });
        assert.deepEqual(await contar(), { n: 2, monto: 100000, conFactura: 0 });
        const r = await generar(s.organizacion_id, emp, MES('2031-05'));
        assert.equal(r.generados, 2);
        assert.equal((await contar()).n, 0, 'después de crearlos no falta ninguno');
        const [mensual, anual] = await cobrosDe(emp, MES('2031-05'));
        assert.equal(mensual.monto, 30000);
        assert.equal(mensual.desde, null, 'la mensualidad no lleva rango');
        assert.equal(anual.monto, 70000);
        assert.deepEqual([anual.desde, anual.hasta], ['2031-05', '2032-04'], 'la oficina virtual cubre doce meses');
    });

    test('el plan anual no se vuelve a cobrar antes de un año; el mensual sí, todos los meses', async () => {
        const s = await sesionDe('Administrador'); if (!s) return;
        const go = await planDe(s.organizacion_id, 'GO');
        const ov = await planDe(s.organizacion_id, 'OFICINA VIRTUAL');
        if (!go || !ov) return;
        const emp = await crearEmpresa(s.organizacion_id, 'anual');
        await contratar(emp, go.id, 30000);
        const epOv = await contratar(emp, ov.id, 70000, { principal: false });
        // La oficina virtual se facturó en junio de 2031.
        await pool.query(
            `INSERT INTO cobro_mensual (organizacion_id, empresa_id, empresa_plan_id, periodo, monto_esperado, estado, folio, fecha_vencimiento)
             VALUES ($1, $2, $3, ${MES('2031-06')}, 70000, 'PAGADA', $4, '2031-07-05')`,
            [s.organizacion_id, emp, epOv, `${MARCA}-ov`]);

        await generar(s.organizacion_id, emp, MES('2031-11'));
        assert.deepEqual((await cobrosDe(emp, MES('2031-11'))).map(c => c.monto), [30000], 'en noviembre solo la mensualidad');
        await generar(s.organizacion_id, emp, MES('2032-06'));
        assert.deepEqual((await cobrosDe(emp, MES('2032-06'))).map(c => c.monto), [30000, 70000], 'al año, vuelve la oficina virtual');
    });

    test('un plan FREE o en $0 no genera cobro, y el que había se depura', async () => {
        const s = await sesionDe('Administrador'); if (!s) return;
        const free = await planDe(s.organizacion_id, 'FREE'); if (!free) return;
        const emp = await crearEmpresa(s.organizacion_id, 'free');
        const ep = await contratar(emp, free.id, 0);
        await pool.query(
            `INSERT INTO cobro_mensual (organizacion_id, empresa_id, empresa_plan_id, periodo, monto_esperado, estado, fecha_vencimiento)
             VALUES ($1, $2, $3, ${MES('2031-07')}, 0, 'POR_EMITIR', '2031-08-05')`, [s.organizacion_id, emp, ep]);

        const r = await generar(s.organizacion_id, emp, MES('2031-07'));
        assert.equal(r.generados, 0);
        assert.equal(r.removidos, 1, 'el cobro en $0 se quita de la revisión');
        const { rows: [e] } = await pool.query('SELECT activo FROM empresa WHERE id = $1', [emp]);
        assert.equal(e.activo, true, 'el cliente FREE sigue activo');
    });

    test('generar dos veces no duplica', async () => {
        const s = await sesionDe('Administrador'); if (!s) return;
        const go = await planDe(s.organizacion_id, 'GO'); if (!go) return;
        const emp = await crearEmpresa(s.organizacion_id, 'idempotente');
        await contratar(emp, go.id, 30000);
        await generar(s.organizacion_id, emp, MES('2031-08'));
        const otra = await generar(s.organizacion_id, emp, MES('2031-08'));
        assert.equal(otra.generados, 0);
        assert.equal((await cobrosDe(emp, MES('2031-08'))).length, 1);
    });

    test('un plan cerrado no genera, y su cobro por emitir se depura', async () => {
        const s = await sesionDe('Administrador'); if (!s) return;
        const go = await planDe(s.organizacion_id, 'GO'); if (!go) return;
        const emp = await crearEmpresa(s.organizacion_id, 'cerrado');
        const ep = await contratar(emp, go.id, 30000);
        await generar(s.organizacion_id, emp, MES('2031-09'));
        await pool.query(`UPDATE empresa_plan SET fecha_termino = '2031-09-15' WHERE id = $1`, [ep]);
        const r = await generar(s.organizacion_id, emp, MES('2031-09'));
        assert.equal(r.removidos, 1);
        assert.equal((await cobrosDe(emp, MES('2031-09'))).length, 0);
    });
});

describe('Dar de baja un plan, no el cliente', () => {
    test('se da de baja la oficina virtual y la mensualidad sigue; con el último plan, el cliente pasa a De baja', async () => {
        const s = await sesionDe('Administrador'); if (!s) return;
        const go = await planDe(s.organizacion_id, 'GO');
        const ov = await planDe(s.organizacion_id, 'OFICINA VIRTUAL');
        if (!go || !ov) return;
        const emp = await crearEmpresa(s.organizacion_id, 'baja');
        const epGo = await contratar(emp, go.id, 30000);
        const epOv = await contratar(emp, ov.id, 70000, { principal: false });
        await generar(s.organizacion_id, emp, MES_EN_CURSO);
        assert.equal((await cobrosDe(emp, MES_EN_CURSO)).length, 2);

        const r1 = await darDeBajaPlan(pool, { empresaPlanId: epOv, organizacionId: s.organizacion_id });
        assert.equal(r1.clienteDeBaja, false);
        assert.deepEqual((await cobrosDe(emp, MES_EN_CURSO)).map(c => c.empresa_plan_id), [epGo], 'solo queda el cobro del GO');
        assert.equal((await pool.query('SELECT activo FROM empresa WHERE id = $1', [emp])).rows[0].activo, true);

        const r2 = await darDeBajaPlan(pool, { empresaPlanId: epGo, organizacionId: s.organizacion_id });
        assert.equal(r2.clienteDeBaja, true, 'era su último plan');
        assert.equal((await pool.query('SELECT activo FROM empresa WHERE id = $1', [emp])).rows[0].activo, false);
        assert.equal((await cobrosDe(emp, MES_EN_CURSO)).length, 0);
    });

    test('un plan de otra organización no se puede dar de baja', async () => {
        const s = await sesionDe('Administrador'); if (!s) return;
        const go = await planDe(s.organizacion_id, 'GO'); if (!go) return;
        const emp = await crearEmpresa(s.organizacion_id, 'ajena');
        const ep = await contratar(emp, go.id, 30000);
        const r = await darDeBajaPlan(pool, { empresaPlanId: ep, organizacionId: '00000000-0000-0000-0000-000000000000' });
        assert.equal(r, null);
        assert.equal((await pool.query('SELECT fecha_termino FROM empresa_plan WHERE id = $1', [ep])).rows[0].fecha_termino, null);
    });
});

// ── Por HTTP: los botones de la ficha ───────────────────────────────────────
// Necesitan el backend con este código. Si la ruta no existe todavía, se avisa
// con ℹ en vez de saltarse en silencio.
describe('Ficha del CRM: agregar, cambiar precio y dar de baja un plan', () => {
    test('agregar → cambiar precio → dar de baja, y el cobro del mes los sigue', async (t) => {
        const s = await sesionDe('Administrador'); if (!s) return;
        const go = await planDe(s.organizacion_id, 'GO');
        const ov = await planDe(s.organizacion_id, 'OFICINA VIRTUAL');
        if (!go || !ov) return;
        const emp = await crearEmpresa(s.organizacion_id, 'http');
        await contratar(emp, go.id, 30000);

        const add = await pedir(`/clientes/crm/${emp}/planes`, { metodo: 'POST', cuerpo: { planId: ov.id, precioPactado: 70000 }, sesion: s });
        if (add.estado === 404 && !add.datos?.message) { t.diagnostic('ℹ la ruta de planes no existe en este backend: reinícialo con el código nuevo'); return; }
        assert.equal(add.estado, 200, JSON.stringify(add.datos));
        const epOv = add.datos.id;

        const dup = await pedir(`/clientes/crm/${emp}/planes`, { metodo: 'POST', cuerpo: { planId: ov.id }, sesion: s });
        assert.equal(dup.estado, 400, 'no se contrata dos veces el mismo plan');

        await generar(s.organizacion_id, emp, MES_EN_CURSO);
        const precio = await pedir(`/clientes/crm/planes/${epOv}`, { metodo: 'PATCH', cuerpo: { precioPactado: 65000 }, sesion: s });
        assert.equal(precio.estado, 200, JSON.stringify(precio.datos));
        const ovMes = (await cobrosDe(emp, MES_EN_CURSO)).find(c => c.empresa_plan_id === epOv);
        assert.equal(ovMes?.monto, 65000, 'el cobro por emitir sigue al precio nuevo');

        const baja = await pedir(`/clientes/crm/planes/${epOv}/baja`, { metodo: 'POST', cuerpo: { motivo: 'QA' }, sesion: s });
        assert.equal(baja.estado, 200, JSON.stringify(baja.datos));
        assert.equal(baja.datos.clienteDeBaja, false);
        assert.equal((await cobrosDe(emp, MES_EN_CURSO)).some(c => c.empresa_plan_id === epOv), false);

        const otraVez = await pedir(`/clientes/crm/planes/${epOv}/baja`, { metodo: 'POST', sesion: s });
        assert.equal(otraVez.estado, 404, 'un plan ya dado de baja no se vuelve a dar de baja');
    });

    test('dar de baja al cliente desde la ficha cierra todos sus planes, y reactivarlo los reabre', async (t) => {
        const s = await sesionDe('Administrador'); if (!s) return;
        const go = await planDe(s.organizacion_id, 'GO'); if (!go) return;
        const emp = await crearEmpresa(s.organizacion_id, 'ficha');
        await pool.query(`UPDATE empresa SET plan_id = $2, precio_mensual = 30000 WHERE id = $1`, [emp, go.id]);
        await contratar(emp, go.id, 30000);

        const baja = await pedir(`/clientes/crm/${emp}`, { metodo: 'PUT', cuerpo: { activo: false }, sesion: s });
        if (baja.estado === 404) { t.diagnostic('ℹ ruta de edición no disponible'); return; }
        assert.equal(baja.estado, 200, JSON.stringify(baja.datos));
        const vigentes = async () => Number((await pool.query(
            `SELECT count(*) FROM empresa_plan WHERE empresa_id = $1 AND fecha_termino IS NULL`, [emp])).rows[0].count);
        assert.equal(await vigentes(), 0, 'de baja = sin planes vigentes');

        const vuelve = await pedir(`/clientes/crm/${emp}`, { metodo: 'PUT', cuerpo: { activo: true }, sesion: s });
        assert.equal(vuelve.estado, 200, JSON.stringify(vuelve.datos));
        assert.equal(await vigentes(), 1, 'al reactivarlo vuelve con su plan');
        const { rows: [ep] } = await pool.query(
            `SELECT ROUND(precio_pactado)::int AS precio FROM empresa_plan WHERE empresa_id = $1 AND fecha_termino IS NULL`, [emp]);
        assert.equal(ep.precio, 30000, 'y con el precio que tenía');
    });
});
