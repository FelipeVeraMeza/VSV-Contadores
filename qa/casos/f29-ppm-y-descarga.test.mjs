// ============================================================================
// F29 · TASA DE PPM Y DESCARGA ÚNICA · 17-11-2026
// ----------------------------------------------------------------------------
//   node --test qa/casos/f29-ppm-y-descarga.test.mjs
//
// Contra la base real, llamando a los controladores como los llama la ruta.
// Crea UNA empresa de prueba fuera de cartera con su F29 de octubre y la
// borra al terminar (la ficha y los eventos caen en cascada).
//
//   · sin tasa en la ficha y con ingresos → alerta de ERROR ppm_falta
//   · guardar tasas en lote: escribe la ficha, recalcula y la alerta se va
//   · tasas fuera de rango y empresas de otra organización no pasan
//   · una descarga de Contabilidad deja el F29 marcado como extraído y la
//     extracción siguiente lo reutiliza sin entrar al SII
//   · el detalle dice cuánto del mes está contabilizado
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { pool, cerrar, alTerminar, sesionDe } from '../arnes.mjs';
import * as iva from '../../src/controllers/iva.controllers.js';

after(cerrar);

const MARCA = `QA-ppm-${Date.now().toString(36)}`;
let ctx = null;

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
const decl = async () => (await pool.query(`SELECT * FROM f29_declaracion WHERE id = $1`, [ctx.f29])).rows[0];

before(async () => {
    const s = await sesionDe('Administrador');
    if (!s) return;
    const { rows: [otra] } = await pool.query(`SELECT id FROM organizacion WHERE id IS DISTINCT FROM $1::uuid LIMIT 1`, [s.organizacion_id]);
    const { rows: [e] } = await pool.query(
        `INSERT INTO empresa (razon_social, organizacion_id, activo, en_cartera) VALUES ($1, $2, true, false) RETURNING id`,
        [`${MARCA} SPA`, s.organizacion_id]);
    const { rows: [d] } = await pool.query(
        `INSERT INTO f29_declaracion (organizacion_id, empresa_id, periodo, estado, vencimiento, origen)
         VALUES ($1, $2, '2026-10-01', 'pendiente', '2026-11-20', '{"tasa_ppm":{"fuente":"sin_dato"}}'::jsonb) RETURNING id`,
        [s.organizacion_id, e.id]);
    ctx = { yo: s, otro: otra ? { ...s, organizacion_id: otra.id } : null, empresa: e.id, f29: d.id };
    alTerminar(async () => {
        await pool.query('DELETE FROM f29_declaracion WHERE empresa_id = $1', [e.id]);
        await pool.query(`DELETE FROM bitacora_sistema WHERE entidad_id = $1`, [String(e.id)]);
        await pool.query('DELETE FROM empresa WHERE id = $1', [e.id]);
    });
});

const listo = (t) => { if (!ctx) { t.skip('sin sesión de administrador'); return false; } return true; };

describe('Tasa de PPM (código 115)', () => {
    test('la lista del mes la marca «sin tasa»', async (t) => {
        if (!listo(t)) return;
        const r = await llamar(iva.tasasPpmF29, ctx.yo, { query: { periodo: '2026-10' } });
        assert.equal(r.code, 200);
        const c = r.data.clientes.find(x => x.empresaId === ctx.empresa);
        assert.ok(c, 'aparece la declaración de prueba');
        assert.equal(c.fuente, 'sin_dato');
        assert.equal(c.tasa, null);
    });

    test('con ventas y sin tasa, recalcular deja un ERROR ppm_falta', async (t) => {
        if (!listo(t)) return;
        const e = await llamar(iva.editarF29, ctx.yo, { params: { id: ctx.f29 }, body: { campos: { ventas_netas: 1_000_000 } } });
        assert.equal(e.code, 200, JSON.stringify(e.data));
        const r = await llamar(iva.recalcularF29, ctx.yo, { params: { id: ctx.f29 } });
        assert.equal(r.code, 200);
        const d = await decl();
        const a = d.alertas.find(x => x.codigo === 'ppm_falta');
        assert.ok(a, 'está la alerta');
        assert.equal(a.nivel, 'error');
        assert.equal(Number(d.ppm), 0);
    });

    test('una tasa de 80 % se rechaza y no escribe nada', async (t) => {
        if (!listo(t)) return;
        const r = await llamar(iva.guardarTasasPpmF29, ctx.yo, { body: { periodo: '2026-10', tasas: [{ empresaId: ctx.empresa, tasa: '80' }] } });
        assert.equal(r.code, 400);
        const { rows } = await pool.query(`SELECT 1 FROM empresa_ficha_tributaria WHERE empresa_id = $1`, [ctx.empresa]);
        assert.equal(rows.length, 0);
    });

    test('otra organización no puede escribir la tasa de esta empresa', async (t) => {
        if (!listo(t) || !ctx.otro) return;
        const r = await llamar(iva.guardarTasasPpmF29, ctx.otro, { body: { periodo: '2026-10', tasas: [{ empresaId: ctx.empresa, tasa: '1' }] } });
        assert.equal(r.code, 200);
        assert.deepEqual(r.data.rechazadas, [ctx.empresa]);
        assert.equal(r.data.guardadas, 0);
        const { rows } = await pool.query(`SELECT 1 FROM empresa_ficha_tributaria WHERE empresa_id = $1`, [ctx.empresa]);
        assert.equal(rows.length, 0);
    });

    test('guardar «0,25» escribe la ficha, recalcula y la alerta se va', async (t) => {
        if (!listo(t)) return;
        const r = await llamar(iva.guardarTasasPpmF29, ctx.yo, { body: { periodo: '2026-10', tasas: [{ empresaId: ctx.empresa, tasa: '0,25' }] } });
        assert.equal(r.code, 200, JSON.stringify(r.data));
        assert.equal(r.data.guardadas, 1);
        assert.equal(r.data.recalculadas, 1);
        const { rows: [f] } = await pool.query(`SELECT tasa_ppm, tasa_ppm_origen FROM empresa_ficha_tributaria WHERE empresa_id = $1`, [ctx.empresa]);
        assert.equal(Number(f.tasa_ppm), 0.25);
        assert.equal(f.tasa_ppm_origen, 'sii');
        const d = await decl();
        assert.equal(Number(d.tasa_ppm), 0.25);
        assert.equal(Number(d.ppm), 2_500);
        assert.equal(d.origen.tasa_ppm.fuente, 'ficha');
        assert.ok(!d.alertas.some(x => x.codigo.startsWith('ppm')), 'sin alertas de PPM');
        const l = await llamar(iva.tasasPpmF29, ctx.yo, { query: { periodo: '2026-10' } });
        const c = l.data.clientes.find(x => x.empresaId === ctx.empresa);
        assert.deepEqual([c.fuente, c.tasa], ['ficha', 0.25]);
    });

    test('en un mes de 30 días también se guarda (15-12-2026: «2026-11-31» botaba todo)', async (t) => {
        if (!listo(t)) return;
        // Noviembre no tiene F29 de esta empresa: solo se escribe la ficha.
        const r = await llamar(iva.guardarTasasPpmF29, ctx.yo, { body: { periodo: '2026-11', tasas: [{ empresaId: ctx.empresa, tasa: '0,125' }] } });
        assert.equal(r.code, 200, JSON.stringify(r.data));
        assert.equal(r.data.guardadas, 1);
        const { rows: [f] } = await pool.query(`SELECT tasa_ppm FROM empresa_ficha_tributaria WHERE empresa_id = $1`, [ctx.empresa]);
        assert.equal(Number(f.tasa_ppm), 0.125);
        const feb = await llamar(iva.guardarTasasPpmF29, ctx.yo, { body: { periodo: '2027-02', tasas: [{ empresaId: ctx.empresa, tasa: '0,125' }] } });
        assert.equal(feb.code, 200, 'febrero (28 días) también');
    });

    test('tras «Iniciar», la tasa que aceptó el robot queda en la ficha (manda la del SII)', async (t) => {
        if (!listo(t)) return;
        const d = await decl();
        const req = reqDe(ctx.yo);
        const ficha = async () => Number((await pool.query(`SELECT tasa_ppm FROM empresa_ficha_tributaria WHERE empresa_id = $1`, [ctx.empresa])).rows[0]?.tasa_ppm);
        // No aceptado, o sin tasa (sin ventas): no se toca la ficha.
        assert.equal(await iva.guardarTasaDelSii(d, [{ revisionPpm: { ok: false, tasaParaFicha: 1 } }], req), null);
        assert.equal(await iva.guardarTasaDelSii(d, [{ revisionPpm: { ok: true, tasaParaFicha: null } }], req), null);
        assert.equal(await iva.guardarTasaDelSii(d, [{ nombre: 'Boletas' }], req), null);
        assert.equal(await ficha(), 0.125, 'sigue la de antes');
        // Aceptado con otra tasa del SII: queda esa.
        assert.equal(await iva.guardarTasaDelSii(d, [{ nombre: 'Boletas' }, { revisionPpm: { ok: true, tasaParaFicha: 0.5 } }], req), 0.5);
        assert.equal(await ficha(), 0.5);
        const { rows } = await pool.query(`SELECT descripcion FROM bitacora_sistema WHERE entidad_id = $1 AND descripcion LIKE '%tomada del SII%'`, [String(ctx.empresa)]);
        assert.equal(rows.length, 1, 'queda en la bitácora');
    });
});

describe('Descargar del SII una sola vez', () => {
    test('un mes descargado DURANTE el mes no cuenta como completo', () => {
        assert.equal(iva.mesYaDescargado({ periodo: '2026-10', extraido_at: '2026-10-15T12:00:00-03:00' }), false);
        assert.equal(iva.mesYaDescargado({ periodo: '2026-10', extraido_at: '2026-11-03T12:00:00-03:00' }), true);
        assert.equal(iva.mesYaDescargado({ periodo: '2026-10', extraido_at: null }), false);
    });

    test('una descarga de Contabilidad deja el F29 marcado y con su evento', async (t) => {
        if (!listo(t)) return;
        const r = await iva.refrescarF29TrasDescarga(ctx.empresa, ['2026-10', '2026-09'], reqDe(ctx.yo), { compras: 3, ventas: 2 });
        assert.deepEqual(r.map(x => x.periodo), ['2026-10'], 'septiembre no tiene F29: no se toca');
        const d = await decl();
        assert.ok(d.extraido_at, 'quedó la fecha de extracción');
        assert.equal(iva.mesYaDescargado(d), true, 'hoy es después de octubre: la próxima extracción lo reutiliza');
        const { rows: [ev] } = await pool.query(
            `SELECT motivo, detalle FROM f29_evento WHERE declaracion_id = $1 AND tipo = 'extraccion' ORDER BY created_at DESC LIMIT 1`, [ctx.f29]);
        assert.equal(ev.motivo, 'Descargado desde Contabilidad');
        assert.equal(ev.detalle.origen, 'contabilidad');
        assert.equal(ev.detalle.compras, 3);
    });

    test('la lista de problemas de extracción no lo cuenta como falla', async (t) => {
        if (!listo(t)) return;
        const r = await llamar(iva.problemasExtraccionF29, ctx.yo, { query: { periodo: '2026-10' } });
        const p = r.data.problemas.find(x => x.id === ctx.f29);
        // Puede aparecer por la FICHA (la empresa de prueba no tiene clave),
        // nunca como extracción fallida.
        assert.ok(!p || p.origen === 'ficha');
    });
});

describe('Detalle del F29', () => {
    test('dice cuánto del mes está contabilizado', async (t) => {
        if (!listo(t)) return;
        const r = await llamar(iva.detalleF29, ctx.yo, { params: { id: ctx.f29 } });
        assert.equal(r.code, 200);
        assert.deepEqual(r.data.declaracion.contabilidad, {
            ventas: { documentos: 0, contabilizados: 0 }, compras: { documentos: 0, contabilizados: 0 },
        });
    });
});
