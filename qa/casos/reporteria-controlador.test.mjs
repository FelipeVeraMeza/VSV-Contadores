// ============================================================================
// REPORTERÍA · controladores contra la base real (28-10-2026)
// ----------------------------------------------------------------------------
// Se llaman los controladores de reporteria.controllers.js con una petición
// simulada, sin pasar por HTTP: así se prueba el portero, las validaciones y el
// ciclo de cada auxiliar aunque el backend no esté levantado (las rutas por
// HTTP las cubre reporteria-http.test.mjs).
//
// Lo que se escribe va en una EMPRESA TEMPORAL marcada es_prueba, que se borra
// al final: en cascada se van sus honorarios, activos, kardex y retiros.
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { pool } from '../../src/database/db.js';
import * as C from '../../src/controllers/reporteria.controllers.js';
import { eliminarComprobante } from '../../src/controllers/accounting.controllers.js';

let ORG, EMP, FIRMA;
const USUARIO = () => ({ organizacionId: ORG, usuarioId: null, rol: 'Administrador', nombre: 'QA reportería' });

/** Llama a un controlador y devuelve { estado, datos }. */
const llamar = async (fn, { query = {}, body, params = {}, user = USUARIO() } = {}) => {
    let estado = 200, datos = null;
    const res = { status(s) { estado = s; return this; }, json(d) { datos = d; return this; } };
    await fn({ query, body, params, user }, res);
    return { estado, datos };
};
const q = (extra = {}) => ({ empresaId: EMP, desde: '2026-01-01', hasta: '2026-10-28', ...extra });

before(async () => {
    const { rows: [f] } = await pool.query('SELECT id, organizacion_id FROM empresa WHERE es_principal LIMIT 1');
    ORG = f.organizacion_id; FIRMA = f.id;
    const { rows: [e] } = await pool.query(
        `INSERT INTO empresa (id, razon_social, organizacion_id, es_prueba, en_cartera, activo)
         VALUES (gen_random_uuid(), 'QA REPORTERIA (TEMPORAL)', $1, true, false, false) RETURNING id`, [ORG]);
    EMP = e.id;
});

after(async () => {
    await pool.query('DELETE FROM empresa WHERE id = $1 AND es_prueba', [EMP]);
    const { rows: [quedan] } = await pool.query(
        `SELECT (SELECT count(*) FROM honorario_recibido WHERE empresa_id = $1)
              + (SELECT count(*) FROM activo_fijo WHERE empresa_id = $1)
              + (SELECT count(*) FROM inventario_producto WHERE empresa_id = $1)
              + (SELECT count(*) FROM retiro_socio WHERE empresa_id = $1) AS n`, [EMP]);
    assert.equal(Number(quedan.n), 0, 'la limpieza dejó filas');
    await pool.end();
});

describe('Reportería · portero', () => {
    test('P01 sin empresa → 400', async () => {
        const r = await llamar(C.dashboard, { query: {} });
        assert.equal(r.estado, 400);
    });
    test('P02 empresa de otra organización → 403', async () => {
        const r = await llamar(C.cuentasPorCobrarPagar, { query: q(), params: { lado: 'cobrar' }, user: { ...USUARIO(), organizacionId: randomUUID() } });
        assert.equal(r.estado, 403);
    });
    test('P03 la firma tampoco se ve desde otra organización', async () => {
        const r = await llamar(C.libroDocumentos, { query: q({ empresaId: FIRMA }), params: { libro: 'ventas' }, user: { ...USUARIO(), organizacionId: randomUUID() } });
        assert.equal(r.estado, 403);
    });
    test('P04 quien ve solo lo asignado no ve una empresa que no tiene', async () => {
        const r = await llamar(C.libroHonorarios, { query: q(), user: { ...USUARIO(), veSoloEmpresasAsignadas: true, usuarioId: randomUUID() } });
        assert.equal(r.estado, 403);
    });
    test('P05 fecha inválida → 400, no 500', async () => {
        const r = await llamar(C.libroRetiros, { query: q({ hasta: '2026-13-45' }) });
        assert.equal(r.estado, 400);
    });
    test('P06 desde posterior a hasta → 400', async () => {
        const r = await llamar(C.libroRetiros, { query: q({ desde: '2026-12-01', hasta: '2026-01-01' }) });
        assert.equal(r.estado, 400);
    });
    test('P07 libro desconocido → 404', async () => {
        const r = await llamar(C.libroDocumentos, { query: q(), params: { libro: 'otro' } });
        assert.equal(r.estado, 404);
    });
    test('P08 no se escribe en otra empresa pasando el id del registro', async () => {
        const r = await llamar(C.eliminarRetiro, { query: q(), params: { id: randomUUID() } });
        assert.equal(r.estado, 404);
    });
});

describe('Reportería · firma con datos reales', () => {
    test('F01 el auxiliar de clientes de la firma cuadra contra SQL propio', async () => {
        const r = await llamar(C.cuentasPorCobrarPagar, { query: q({ empresaId: FIRMA, todas: '1' }), params: { lado: 'cobrar' } });
        assert.equal(r.estado, 200);
        // Contraste independiente: facturas (no boletas) del libro de la firma hasta el corte.
        const { rows: [s] } = await pool.query(
            `SELECT count(*)::int n FROM documentos_emitidos d LEFT JOIN empresa e ON e.id = d.empresa_id
              WHERE (d.empresa_id IS NULL OR e.organizacion_id = $1) AND d.tipo_dte NOT IN (39,41,48,52)
                AND d.fecha_emision::date <= '2026-10-28'`, [ORG]);
        assert.equal(r.datos.partidas.length, s.n);
        const suma = r.datos.porRut.reduce((a, f) => a + f.saldo, 0);
        assert.equal(Math.round(suma), Math.round(r.datos.totales.saldo));
        assert.equal(r.datos.cuadre.saldoAuxiliar, Math.round(r.datos.totales.saldo));
    });
    test('F02 una factura PAGADA en el Cobro del Mes no aparece abierta', async () => {
        const { rows: [c] } = await pool.query(
            `SELECT folio FROM cobro_mensual WHERE organizacion_id = $1 AND estado = 'PAGADA' AND COALESCE(TRIM(folio),'') <> ''
               AND NOT COALESCE(es_prueba,false) AND fecha_pago::date <= '2026-10-28' LIMIT 1`, [ORG]);
        const r = await llamar(C.cuentasPorCobrarPagar, { query: q({ empresaId: FIRMA }), params: { lado: 'cobrar' } });
        assert.ok(!r.datos.partidas.some((p) => p.tipoDte === 33 && p.folio === c.folio.replace(/\D/g, '')));
    });
    test('F03 el libro de ventas resta las NC (vista_ingresos_mensuales)', async () => {
        const r = await llamar(C.libroDocumentos, { query: q({ empresaId: FIRMA, desde: '2026-01-01', hasta: '2026-06-30' }), params: { libro: 'ventas' } });
        const { rows: [s] } = await pool.query(
            `SELECT COALESCE(SUM(CASE WHEN d.tipo_dte = 61 THEN -d.monto_neto ELSE d.monto_neto END),0)::bigint neto
               FROM documentos_emitidos d LEFT JOIN empresa e ON e.id = d.empresa_id
              WHERE (d.empresa_id IS NULL OR e.organizacion_id = $1)
                AND d.fecha_emision::date BETWEEN '2026-01-01' AND '2026-06-30'`, [ORG]);
        assert.equal(r.datos.totales.afecto + r.datos.totales.exento, Number(s.neto));
    });
    test('F04 el dashboard responde con los ocho cuadres', async () => {
        const r = await llamar(C.dashboard, { query: q({ empresaId: FIRMA }) });
        assert.equal(r.estado, 200);
        assert.equal(r.datos.cuadres.length, 8);
        assert.equal(r.datos.kpis.porCobrar, (await llamar(C.cuentasPorCobrarPagar, { query: q({ empresaId: FIRMA }), params: { lado: 'cobrar' } })).datos.totales.saldo);
    });
});

describe('Reportería · ciclo de los auxiliares nuevos (empresa temporal)', () => {
    test('H01 honorario: retención con la tasa del año y queda por pagar', async () => {
        const c = await llamar(C.crearHonorario, { query: q(), body: { fecha: '2026-10-10', folio: 15, rutPrestador: '11.111.111-1', nombrePrestador: 'Prestador QA', montoBruto: 1000000 } });
        assert.equal(c.estado, 201, JSON.stringify(c.datos));
        assert.equal(c.datos.retencion, 152500);
        const l = await llamar(C.libroHonorarios, { query: q() });
        assert.equal(l.datos.totales.porPagar, 847500);
        assert.equal(l.datos.cuadre.cuadra, true);          // el asiento lo deja igual al Mayor
        assert.equal(l.datos.cuadre.saldoMayor, 847500);
        const p = await llamar(C.editarHonorario, { query: q(), params: { id: c.datos.id }, body: { fechaPago: '2026-10-20' } });
        assert.equal(p.estado, 200);
        const pagada = await llamar(C.libroHonorarios, { query: q() });
        assert.equal(pagada.datos.totales.porPagar, 0);
        assert.equal(pagada.datos.cuadre.saldoMayor, 0);    // el pago saldó 2105-04
    });
    test('H05 los asientos quedan cuadrados, con su cuenta y sin «#» en la glosa', async () => {
        const { rows } = await pool.query(
            `SELECT c.glosa, c.clase, c.tipo, c.fecha::text AS fecha,
                    (SELECT SUM(debe) - SUM(haber) FROM comprobantes_detalle d WHERE d.comprobante_id = c.id)::int AS dif,
                    (SELECT string_agg(d.cuenta_codigo, ',' ORDER BY d.cuenta_codigo) FROM comprobantes_detalle d WHERE d.comprobante_id = c.id) AS cuentas
               FROM comprobantes c WHERE c.empresa_id = $1 ORDER BY c.numero_comprobante`, [EMP]);
        assert.equal(rows.length, 2);
        assert.ok(rows.every((r) => r.dif === 0 && r.clase === 'auxiliar'));
        // Con «#15» Recaudaciones daría por contabilizada a la factura 15 (ver GestionCaja).
        assert.ok(rows.every((r) => !r.glosa.includes('#')), rows.map((r) => r.glosa).join(' | '));
        assert.equal(rows[0].cuentas, '2105-04,2108-04,4201-02');
        assert.equal(rows[0].tipo, 'TRASPASO');
        assert.equal(rows[1].cuentas, '1101-02,2105-04');   // sin medio: transferencia → Banco
        assert.equal(rows[1].tipo, 'EGRESO');
        assert.equal(rows[1].fecha.slice(0, 10), '2026-10-20');
    });
    test('H06 el medio efectivo paga desde Caja, y cambiar el pago rehace el asiento', async () => {
        const c = await llamar(C.crearHonorario, { query: q(), body: { fecha: '2026-10-12', folio: 18, rutPrestador: '11111111-1', nombrePrestador: 'Prestador QA', montoBruto: 100000, fechaPago: '2026-10-13', medioPago: 'efectivo' } });
        assert.equal(c.estado, 201, JSON.stringify(c.datos));
        const cuentasDePago = async () => (await pool.query(
            `SELECT d.cuenta_codigo FROM honorario_recibido h JOIN comprobantes_detalle d ON d.comprobante_id = h.comprobante_pago_id
              WHERE h.id = $1 AND d.haber > 0`, [c.datos.id])).rows.map((r) => r.cuenta_codigo);
        assert.deepEqual(await cuentasDePago(), ['1101-01']);
        const antes = (await pool.query('SELECT count(*)::int n FROM comprobantes WHERE empresa_id = $1', [EMP])).rows[0].n;
        await llamar(C.editarHonorario, { query: q(), params: { id: c.datos.id }, body: { fechaPago: '2026-10-14', medioPago: 'transferencia' } });
        assert.deepEqual(await cuentasDePago(), ['1101-02']);
        assert.equal((await pool.query('SELECT count(*)::int n FROM comprobantes WHERE empresa_id = $1', [EMP])).rows[0].n, antes);
        // Pagada no se anula; quitado el pago, sí.
        assert.equal((await llamar(C.editarHonorario, { query: q(), params: { id: c.datos.id }, body: { anulada: true } })).estado, 409);
        assert.equal((await llamar(C.editarHonorario, { query: q(), params: { id: c.datos.id }, body: { fechaPago: null } })).estado, 200);
        assert.equal((await llamar(C.editarHonorario, { query: q(), params: { id: c.datos.id }, body: { anulada: true } })).estado, 200);
        const { rows: [h] } = await pool.query('SELECT comprobante_id, comprobante_pago_id, medio_pago FROM honorario_recibido WHERE id = $1', [c.datos.id]);
        assert.deepEqual([h.comprobante_id, h.comprobante_pago_id, h.medio_pago], [null, null, null]);
        assert.equal((await pool.query('SELECT count(*)::int n FROM comprobantes WHERE empresa_id = $1', [EMP])).rows[0].n, antes - 2);
    });
    test('H07 un registro que falla no deja asiento (todo o nada)', async () => {
        const antes = (await pool.query('SELECT count(*)::int n FROM comprobantes WHERE empresa_id = $1', [EMP])).rows[0].n;
        const r = await llamar(C.crearHonorario, { query: q(), body: { fecha: '2026-10-10', folio: 15, rutPrestador: '11111111-1', nombrePrestador: 'Repetida', montoBruto: 5000 } });
        assert.equal(r.estado, 409);
        assert.equal((await pool.query('SELECT count(*)::int n FROM comprobantes WHERE empresa_id = $1', [EMP])).rows[0].n, antes);
    });
    test('H08 restituir una boleta anulada le devuelve su asiento', async () => {
        const c = await llamar(C.crearHonorario, { query: q(), body: { fecha: '2026-10-15', folio: 19, rutPrestador: '11111111-1', nombrePrestador: 'Prestador QA', montoBruto: 100000 } });
        await llamar(C.editarHonorario, { query: q(), params: { id: c.datos.id }, body: { anulada: true } });
        assert.equal((await llamar(C.libroHonorarios, { query: q() })).datos.cuadre.cuadra, true);
        await llamar(C.editarHonorario, { query: q(), params: { id: c.datos.id }, body: { anulada: false } });
        const l = await llamar(C.libroHonorarios, { query: q() });
        assert.equal(l.datos.cuadre.cuadra, true);
        assert.ok(l.datos.boletas.find((b) => b.id === c.datos.id).numeroAsiento > 0);
        await llamar(C.editarHonorario, { query: q(), params: { id: c.datos.id }, body: { anulada: true } });
    });
    test('H09 un asiento aprobado no se deshace; y desde Centralización no se borra', async () => {
        const c = await llamar(C.crearHonorario, { query: q(), body: { fecha: '2026-10-16', folio: 20, rutPrestador: '11111111-1', nombrePrestador: 'Prestador QA', montoBruto: 100000 } });
        const { rows: [{ comprobante_id: compId }] } = await pool.query('SELECT comprobante_id FROM honorario_recibido WHERE id = $1', [c.datos.id]);
        const borrar = await llamar(eliminarComprobante, { params: { id: compId } });
        assert.equal(borrar.estado, 409);
        assert.ok((await pool.query('SELECT 1 FROM comprobantes WHERE id = $1', [compId])).rows.length);
        await pool.query(`UPDATE comprobantes SET estado = 'Aprobado' WHERE id = $1`, [compId]);
        const anular = await llamar(C.editarHonorario, { query: q(), params: { id: c.datos.id }, body: { anulada: true } });
        assert.equal(anular.estado, 409);
        assert.match(anular.datos.error, /aprobado/i);
        const { rows: [h] } = await pool.query('SELECT anulada, comprobante_id FROM honorario_recibido WHERE id = $1', [c.datos.id]);
        assert.equal(h.anulada, false);
        assert.equal(h.comprobante_id, compId);
        // Se devuelve a Contabilizado para que la anulación final deje todo como estaba.
        await pool.query(`UPDATE comprobantes SET estado = 'Contabilizado' WHERE id = $1`, [compId]);
        assert.equal((await llamar(C.editarHonorario, { query: q(), params: { id: c.datos.id }, body: { anulada: true } })).estado, 200);
    });
    test('H02 la misma boleta dos veces → 409', async () => {
        const r = await llamar(C.crearHonorario, { query: q(), body: { fecha: '2026-10-10', folio: 15, rutPrestador: '11111111-1', nombrePrestador: 'Prestador QA', montoBruto: 5 } });
        assert.equal(r.estado, 409);
    });
    test('H03 RUT con dígito verificador malo → 400', async () => {
        const r = await llamar(C.crearHonorario, { query: q(), body: { fecha: '2026-10-10', folio: 16, rutPrestador: '11111111-2', nombrePrestador: 'X', montoBruto: 5 } });
        assert.equal(r.estado, 400);
    });
    test('H04 anulada no suma', async () => {
        const c = await llamar(C.crearHonorario, { query: q(), body: { fecha: '2026-10-11', folio: 17, rutPrestador: '11111111-1', nombrePrestador: 'Prestador QA', montoBruto: 200000 } });
        await llamar(C.editarHonorario, { query: q(), params: { id: c.datos.id }, body: { anulada: true } });
        assert.equal((await llamar(C.libroHonorarios, { query: q() })).datos.totales.bruto, 1000000);
    });
    test('A01 activo: depreciación al corte y baja', async () => {
        const c = await llamar(C.crearActivo, { query: q(), body: { codigo: 'qa-1', descripcion: 'Notebook QA', cuentaCodigo: '1209-01', fechaAdquisicion: '2026-01-15', valorAdquisicion: 1200001, vidaUtilAnios: 10, metodo: 'normal', valorResidual: 1 } });
        assert.equal(c.estado, 201, JSON.stringify(c.datos));
        let l = await llamar(C.libroActivos, { query: q() });
        assert.equal(l.datos.totales.depAcumulada, 100000);
        assert.equal(l.datos.totales.valorLibro, 1100001);
        await llamar(C.darDeBajaActivo, { query: q(), params: { id: c.datos.id }, body: { fechaBaja: '2026-03-31', motivoBaja: 'Robo' } });
        l = await llamar(C.libroActivos, { query: q() });
        assert.equal(l.datos.totales.bienes, 0);
        assert.equal(l.datos.activos[0].depAcumulada, 30000);
    });
    test('A02 cuenta que no es de activo fijo → 400', async () => {
        const r = await llamar(C.crearActivo, { query: q(), body: { codigo: 'qa-2', descripcion: 'X', cuentaCodigo: '4201-01', fechaAdquisicion: '2026-01-15', valorAdquisicion: 1000, vidaUtilAnios: 3 } });
        assert.equal(r.estado, 400);
    });
    test('K01 inventario: kardex a costo promedio', async () => {
        const p = await llamar(C.crearProducto, { query: q(), body: { codigo: 'qa-p1', descripcion: 'Harina QA', unidad: 'KG' } });
        assert.equal(p.estado, 201);
        const mov = (body) => llamar(C.crearMovimientoInventario, { query: q(), params: { id: p.datos.id }, body });
        assert.equal((await mov({ fecha: '2026-10-01', tipo: 'entrada', cantidad: 10, costoUnitario: 100 })).estado, 201);
        assert.equal((await mov({ fecha: '2026-10-02', tipo: 'entrada', cantidad: 10, costoUnitario: 200 })).estado, 201);
        assert.equal((await mov({ fecha: '2026-10-03', tipo: 'salida', cantidad: 5 })).estado, 201);
        assert.equal((await mov({ fecha: '2026-10-03', tipo: 'entrada', cantidad: 1 })).estado, 400);   // entrada sin costo
        const l = await llamar(C.libroInventario, { query: q() });
        assert.equal(l.datos.totales.valor, 2250);
        assert.equal(l.datos.productos[0].costoVentaPeriodo, 750);
    });
    test('R01 retiros: por socio y cuadre por ejercicio', async () => {
        const c = await llamar(C.crearRetiro, { query: q(), body: { fecha: '2026-05-10', rutSocio: '11.111.111-1', nombreSocio: 'Socio QA', monto: 500000 } });
        assert.equal(c.estado, 201);
        await llamar(C.crearRetiro, { query: q(), body: { fecha: '2025-12-10', rutSocio: '11111111-1', nombreSocio: 'Socio QA', monto: 100000 } });
        const l = await llamar(C.libroRetiros, { query: q() });
        assert.equal(l.datos.totales.ejercicio, 500000);
        assert.equal(l.datos.porSocio[0].historico, 600000);
        assert.equal(l.datos.cuadre.saldoAuxiliar, 500000);
        assert.equal(l.datos.cuadre.cuadra, true);          // el asiento lo deja igual al Mayor del ejercicio
        const reg = l.datos.retiros.find((x) => x.id === c.datos.id);
        assert.equal(reg.numeroAsiento, c.datos.numeroAsiento);
        const { rows: [d] } = await pool.query(
            `SELECT string_agg(cuenta_codigo, ',' ORDER BY cuenta_codigo) AS cuentas FROM comprobantes_detalle cd
               JOIN retiro_socio r ON r.comprobante_id = cd.comprobante_id WHERE r.id = $1`, [c.datos.id]);
        assert.equal(d.cuentas, '1101-02,1111-01');
        assert.equal((await llamar(C.eliminarRetiro, { query: q(), params: { id: c.datos.id } })).estado, 200);
        const despues = await llamar(C.libroRetiros, { query: q() });
        assert.equal(despues.datos.cuadre.saldoMayor, 0);   // al borrar el retiro se va su asiento
        assert.equal(despues.datos.cuadre.cuadra, true);
    });
    test('R02 un retiro de reinversión en efectivo usa 1111-02 y Caja', async () => {
        const c = await llamar(C.crearRetiro, { query: q(), body: { fecha: '2026-06-10', rutSocio: '11111111-1', nombreSocio: 'Socio QA', monto: 70000, tipo: 'reinversion', medioPago: 'efectivo' } });
        const { rows: [d] } = await pool.query(
            `SELECT string_agg(cuenta_codigo, ',' ORDER BY cuenta_codigo) AS cuentas FROM comprobantes_detalle cd
               JOIN retiro_socio r ON r.comprobante_id = cd.comprobante_id WHERE r.id = $1`, [c.datos.id]);
        assert.equal(d.cuentas, '1101-01,1111-02');
        await llamar(C.eliminarRetiro, { query: q(), params: { id: c.datos.id } });
    });
});
