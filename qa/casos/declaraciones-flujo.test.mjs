// ============================================================================
// DECLARACIONES · LOS FLUJOS DE PUNTA A PUNTA · 22-10-2026
// ----------------------------------------------------------------------------
// Prueba la retroalimentación del 22-10 y las mejoras que vinieron después,
// contra la base real y llamando a los controladores tal como los llama la
// ruta (sin servidor: `node --test qa/casos/declaraciones-flujo.test.mjs`).
//
// Crea UNA empresa de prueba (fuera de cartera, para que el ciclo diario no
// la tome) con meses de F29 y de Previred, y la borra al terminar.
//
//   · meses anteriores sin cerrar (lista, vista por cliente y detalle)
//   · «Comenzar proceso»: toma la declaración y no se repite sobre una cerrada
//   · «Marcar declarado» en lote, con las reglas de la fecha de pago
//   · Previred: DNP, pago, lista de control
//   · aislamiento: otra organización no ve ni toca nada de esto
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { pool, cerrar, alTerminar, sesionDe } from '../arnes.mjs';
import * as iva from '../../src/controllers/iva.controllers.js';
import * as prv from '../../src/controllers/previred.controllers.js';
import { errorFechaPago } from '../../src/utils/declaracionesComun.js';

after(cerrar);

const MARCA = `QA-flujo-${Date.now().toString(36)}`;
const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
let ctx = null;

// Un req como el que arma requireSession, y un res que guarda la respuesta.
const reqDe = (usuario, { query = {}, params = {}, body = {} } = {}) => ({
    user: { usuarioId: usuario.usuario_id, nombre: usuario.nombre, rol: usuario.rol,
            organizacionId: usuario.organizacion_id, veSoloEmpresasAsignadas: false },
    query, params, body,
});
const llamar = async (fn, usuario, partes) => {
    const r = { code: 200, data: null };
    r.status = (c) => { r.code = c; return r; };
    r.json = (d) => { r.data = d; return r; };
    await fn(reqDe(usuario, partes), r);
    return r;
};

before(async () => {
    const s = await sesionDe('Administrador');
    if (!s) return;
    const { rows: [otra] } = await pool.query(`SELECT id FROM organizacion WHERE id IS DISTINCT FROM $1::uuid LIMIT 1`, [s.organizacion_id]);
    const { rows: [e] } = await pool.query(
        `INSERT INTO empresa (razon_social, organizacion_id, activo, en_cartera) VALUES ($1, $2, true, false) RETURNING id`,
        [`${MARCA} SPA`, s.organizacion_id]);
    const f29 = async (periodo, estado, total) => (await pool.query(
        `INSERT INTO f29_declaracion (organizacion_id, empresa_id, periodo, estado, total_pagar, vencimiento)
         VALUES ($1, $2, $3::date, $4, $5, ($3::date + interval '1 month' + interval '19 days')::date) RETURNING id`,
        [s.organizacion_id, e.id, periodo, estado, total])).rows[0].id;
    const pla = async (periodo, estado) => (await pool.query(
        `INSERT INTO previred_planilla (organizacion_id, empresa_id, periodo, estado, total_pagar, vencimiento)
         VALUES ($1, $2, $3::date, $4, 100000, ($3::date + interval '1 month' + interval '12 days')::date) RETURNING id`,
        [s.organizacion_id, e.id, periodo, estado])).rows[0].id;
    ctx = {
        yo: s,
        otro: otra ? { ...s, organizacion_id: otra.id, usuario_id: s.usuario_id } : null,
        empresa: e.id,
        f29: { jul: await f29('2026-07-01', 'notificado', 50000), ago: await f29('2026-08-01', 'declarado', 0), sep: await f29('2026-09-01', 'pendiente', 0) },
        prv: { ago: await pla('2026-08-01', 'cargada'), sep: await pla('2026-09-01', 'pendiente') },
    };
    alTerminar(async () => {
        await pool.query('DELETE FROM f29_declaracion WHERE empresa_id = $1', [e.id]);
        await pool.query('DELETE FROM previred_planilla WHERE empresa_id = $1', [e.id]);
        await pool.query(`DELETE FROM bitacora_sistema WHERE entidad_id = $1`, [String(e.id)]);
        await pool.query('DELETE FROM empresa WHERE id = $1', [e.id]);
    });
});

const listo = (t) => { if (!ctx) { t.skip('sin sesión de administrador'); return false; } return true; };

describe('Fecha de pago (regla pura)', () => {
    test('una fecha futura se rechaza', () => {
        assert.match(errorFechaPago('2999-01-01', '2026-09'), /futura/);
    });
    test('una fecha anterior al mes declarado se rechaza', () => {
        assert.match(errorFechaPago('2026-08-31', '2026-09'), /anterior/);
    });
    test('hoy y el primer día del mes valen; sin fecha no hay error', () => {
        assert.equal(errorFechaPago(hoy, '2026-09'), null);
        assert.equal(errorFechaPago('2026-09-01', '2026-09'), null);
        assert.equal(errorFechaPago(null, '2026-09'), null);
    });
});

describe('F29 · meses sin cerrar', () => {
    test('la lista del mes dice qué meses anteriores siguen abiertos', async (t) => {
        if (!listo(t)) return;
        const r = await llamar(iva.listarF29, ctx.yo, { query: { periodo: '2026-09' } });
        assert.equal(r.code, 200);
        const d = r.data.declaraciones.find(x => x.id === ctx.f29.sep);
        assert.ok(d, 'la declaración de prueba aparece');
        assert.deepEqual(d.periodos_pendientes, ['2026-07'], 'julio sigue notificado; agosto está declarado');
    });

    test('la vista por cliente trae cada mes con su estado y cuenta los abiertos', async (t) => {
        if (!listo(t)) return;
        const r = await llamar(iva.mesesF29, ctx.yo, { query: { hasta: '2026-09', meses: '6' } });
        assert.equal(r.code, 200);
        assert.equal(r.data.meses.length, 6);
        assert.equal(r.data.meses.at(-1), '2026-09');
        const f = r.data.filas.find(x => x.empresa_id === ctx.empresa);
        assert.equal(f.celdas['2026-07'].estado, 'notificado');
        assert.equal(f.celdas['2026-08'].estado, 'declarado');
        assert.equal(f.pendientes, 2, 'julio y septiembre');
        assert.equal(f.por_pagar, 50000);
    });

    test('la vista por cliente acota los meses entre 3 y 12 y valida el período', async (t) => {
        if (!listo(t)) return;
        const r = await llamar(iva.mesesF29, ctx.yo, { query: { hasta: '2026-09', meses: '99' } });
        assert.equal(r.data.meses.length, 12);
        const malo = await llamar(iva.mesesF29, ctx.yo, { query: { hasta: '2026-13' } });
        assert.equal(malo.code, 400);
    });

    test('el detalle trae el mes anterior, el siguiente y los otros meses abiertos', async (t) => {
        if (!listo(t)) return;
        const r = await llamar(iva.detalleF29, ctx.yo, { params: { id: ctx.f29.ago } });
        assert.equal(r.code, 200);
        const d = r.data.declaracion;
        assert.equal(d.vecinos.anterior.id, ctx.f29.jul);
        assert.equal(d.vecinos.siguiente.id, ctx.f29.sep);
        assert.deepEqual(d.otros_pendientes.map(x => x.periodo), ['2026-07', '2026-09']);
    });
});

describe('F29 · comenzar proceso', () => {
    test('toma la declaración pendiente y lo anota en el historial', async (t) => {
        if (!listo(t)) return;
        const r = await llamar(iva.comenzarF29, ctx.yo, { params: { id: ctx.f29.sep } });
        assert.equal(r.code, 200, r.data?.message);
        assert.equal(r.data.conDocumentos, false, 'la empresa de prueba no tiene documentos del SII');
        const { rows: [d] } = await pool.query('SELECT estado, responsable_id FROM f29_declaracion WHERE id = $1', [ctx.f29.sep]);
        assert.equal(d.responsable_id, ctx.yo.usuario_id);
        assert.equal(d.estado, 'pendiente', 'sin cifras no puede pasar a «datos listos»');
        const { rows: ev } = await pool.query(`SELECT 1 FROM f29_evento WHERE declaracion_id = $1 AND tipo = 'inicio'`, [ctx.f29.sep]);
        assert.equal(ev.length, 1);
    });

    test('sobre una declaración cerrada responde 409 y no cambia nada', async (t) => {
        if (!listo(t)) return;
        const r = await llamar(iva.comenzarF29, ctx.yo, { params: { id: ctx.f29.ago } });
        assert.equal(r.code, 409);
    });
});

describe('F29 · marcar declarado', () => {
    test('con impuesto y sin fecha de pago no se marca', async (t) => {
        if (!listo(t)) return;
        const r = await llamar(iva.estadoMasivoF29, ctx.yo, { body: { ids: [ctx.f29.jul], estado: 'declarado' } });
        assert.equal(r.data.cambiadas, 0);
        assert.match(r.data.fallas[0].motivo, /fecha de pago/);
    });

    test('una fecha futura o anterior al mes no se acepta', async (t) => {
        if (!listo(t)) return;
        const fut = await llamar(iva.estadoMasivoF29, ctx.yo, { body: { ids: [ctx.f29.jul], estado: 'declarado', fechaPago: '2999-01-01' } });
        assert.equal(fut.data.cambiadas, 0);
        assert.match(fut.data.fallas[0].motivo, /futura/);
        const ant = await llamar(iva.estadoMasivoF29, ctx.yo, { body: { ids: [ctx.f29.jul], estado: 'declarado', fechaPago: '2026-06-30' } });
        assert.equal(ant.data.cambiadas, 0);
        assert.match(ant.data.fallas[0].motivo, /anterior/);
        const { rows: [d] } = await pool.query('SELECT estado FROM f29_declaracion WHERE id = $1', [ctx.f29.jul]);
        assert.equal(d.estado, 'notificado', 'sigue igual');
    });

    test('con fecha válida pasa a declarado y marca si fue fuera de plazo', async (t) => {
        if (!listo(t)) return;
        const r = await llamar(iva.estadoMasivoF29, ctx.yo, { body: { ids: [ctx.f29.jul], estado: 'declarado', fechaPago: '2026-08-25', folio: 'QA-1' } });
        assert.equal(r.data.cambiadas, 1, JSON.stringify(r.data.fallas));
        const { rows: [d] } = await pool.query(
            `SELECT estado, to_char(fecha_pago, 'YYYY-MM-DD') AS f, folio_sii, fuera_de_plazo FROM f29_declaracion WHERE id = $1`, [ctx.f29.jul]);
        assert.equal(d.estado, 'declarado');
        assert.equal(d.f, '2026-08-25');
        assert.equal(d.folio_sii, 'QA-1');
        assert.equal(d.fuera_de_plazo, true, 'julio vencía el 20 de agosto');
    });

    test('después de declarar julio, septiembre ya no lo muestra como pendiente', async (t) => {
        if (!listo(t)) return;
        const r = await llamar(iva.listarF29, ctx.yo, { query: { periodo: '2026-09' } });
        const d = r.data.declaraciones.find(x => x.id === ctx.f29.sep);
        assert.deepEqual(d.periodos_pendientes, []);
    });
});

describe('Previred · lista de control, DNP y pago', () => {
    test('declarar sin pago (DNP) deja rastro y el mes sigue pendiente', async (t) => {
        if (!listo(t)) return;
        const r = await llamar(prv.estadoMasivoPrevired, ctx.yo, { body: { ids: [ctx.prv.ago], estado: 'dnp' } });
        assert.equal(r.data.cambiadas, 1, JSON.stringify(r.data.fallas));
        const l = await llamar(prv.listarPrevired, ctx.yo, { query: { periodo: '2026-09' } });
        const sep = l.data.planillas.find(x => x.id === ctx.prv.sep);
        assert.deepEqual(sep.periodos_pendientes, ['2026-08']);
        const lago = await llamar(prv.listarPrevired, ctx.yo, { query: { periodo: '2026-08' } });
        const ago = lago.data.planillas.find(x => x.id === ctx.prv.ago);
        assert.equal(ago.tuvo_dnp, true);
        assert.equal(typeof ago.liq_vigentes, 'number');
        assert.equal(typeof ago.liq_aprobadas, 'number');
    });

    test('marcar pagada exige una fecha válida', async (t) => {
        if (!listo(t)) return;
        const sin = await llamar(prv.estadoMasivoPrevired, ctx.yo, { body: { ids: [ctx.prv.ago], estado: 'pagada' } });
        assert.equal(sin.data.cambiadas, 0);
        const fut = await llamar(prv.estadoMasivoPrevired, ctx.yo, { body: { ids: [ctx.prv.ago], estado: 'pagada', fechaPago: '2999-01-01' } });
        assert.equal(fut.data.cambiadas, 0);
        const ok = await llamar(prv.estadoMasivoPrevired, ctx.yo, { body: { ids: [ctx.prv.ago], estado: 'pagada', fechaPago: '2026-09-20' } });
        assert.equal(ok.data.cambiadas, 1, JSON.stringify(ok.data.fallas));
        const l = await llamar(prv.listarPrevired, ctx.yo, { query: { periodo: '2026-08' } });
        const ago = l.data.planillas.find(x => x.id === ctx.prv.ago);
        assert.equal(ago.estado, 'pagada');
        assert.equal(ago.tuvo_dnp, true, 'el DNP queda en la historia aunque después pague');
    });

    test('una transición que no corresponde se rechaza (pendiente → pagada)', async (t) => {
        if (!listo(t)) return;
        const r = await llamar(prv.estadoMasivoPrevired, ctx.yo, { body: { ids: [ctx.prv.sep], estado: 'pagada', fechaPago: hoy } });
        assert.equal(r.data.cambiadas, 0);
        assert.match(r.data.fallas[0].motivo, /No se puede pasar/);
    });

    test('comenzar proceso toma la planilla aunque no haya liquidaciones', async (t) => {
        if (!listo(t)) return;
        const r = await llamar(prv.comenzarPrevired, ctx.yo, { params: { id: ctx.prv.sep } });
        assert.equal(r.code, 200, r.data?.message);
        assert.equal(r.data.cargadas, 0);
        const { rows: [p] } = await pool.query('SELECT responsable_id FROM previred_planilla WHERE id = $1', [ctx.prv.sep]);
        assert.equal(p.responsable_id, ctx.yo.usuario_id);
    });

    test('la vista por cliente de Previred cuenta los meses abiertos', async (t) => {
        if (!listo(t)) return;
        const r = await llamar(prv.mesesPrevired, ctx.yo, { query: { hasta: '2026-09' } });
        const f = r.data.filas.find(x => x.empresa_id === ctx.empresa);
        assert.equal(f.celdas['2026-08'].estado, 'pagada');
        assert.equal(f.pendientes, 1, 'solo septiembre');
    });
});

describe('Aislamiento · otra organización', () => {
    const conOtro = (t) => { if (!listo(t)) return false; if (!ctx.otro) { t.skip('un solo tenant'); return false; } return true; };

    test('no ve las declaraciones ni la vista por cliente', async (t) => {
        if (!conOtro(t)) return;
        const l = await llamar(iva.listarF29, ctx.otro, { query: { periodo: '2026-09' } });
        assert.ok(!l.data.declaraciones.some(d => d.empresa_id === ctx.empresa));
        const m = await llamar(iva.mesesF29, ctx.otro, { query: { hasta: '2026-09' } });
        assert.ok(!m.data.filas.some(f => f.empresa_id === ctx.empresa));
        const mp = await llamar(prv.mesesPrevired, ctx.otro, { query: { hasta: '2026-09' } });
        assert.ok(!mp.data.filas.some(f => f.empresa_id === ctx.empresa));
    });

    test('no puede comenzar, abrir ni cambiar el estado', async (t) => {
        if (!conOtro(t)) return;
        assert.equal((await llamar(iva.detalleF29, ctx.otro, { params: { id: ctx.f29.sep } })).code, 404);
        assert.equal((await llamar(iva.comenzarF29, ctx.otro, { params: { id: ctx.f29.sep } })).code, 404);
        assert.equal((await llamar(prv.comenzarPrevired, ctx.otro, { params: { id: ctx.prv.sep } })).code, 404);
        const m = await llamar(iva.estadoMasivoF29, ctx.otro, { body: { ids: [ctx.f29.sep], estado: 'no_declarar', motivo: 'intento ajeno' } });
        assert.equal(m.data.cambiadas, 0);
        assert.equal(m.data.fallas[0].motivo, 'No existe.');
        const mp = await llamar(prv.estadoMasivoPrevired, ctx.otro, { body: { ids: [ctx.prv.sep], estado: 'sin_trabajadores', motivo: 'intento ajeno' } });
        assert.equal(mp.data.cambiadas, 0);
        const { rows: [d] } = await pool.query('SELECT estado FROM f29_declaracion WHERE id = $1', [ctx.f29.sep]);
        assert.equal(d.estado, 'pendiente');
    });
});

describe('Límites de las acciones en lote', () => {
    test('más de 500 o ninguna se rechaza', async (t) => {
        if (!listo(t)) return;
        const vacio = await llamar(iva.estadoMasivoF29, ctx.yo, { body: { ids: [], estado: 'declarado' } });
        assert.equal(vacio.code, 400);
        const mucho = await llamar(prv.estadoMasivoPrevired, ctx.yo, { body: { ids: Array(501).fill(ctx.prv.sep), estado: 'pagada' } });
        assert.equal(mucho.code, 400);
    });

    test('un id que no es uuid no revienta: cuenta como inexistente', async (t) => {
        if (!listo(t)) return;
        const r = await llamar(iva.estadoMasivoF29, ctx.yo, { body: { ids: ['no-es-un-id'], estado: 'declarado' } });
        assert.equal(r.code, 200);
        assert.equal(r.data.fallas[0].motivo, 'No existe.');
    });
});
