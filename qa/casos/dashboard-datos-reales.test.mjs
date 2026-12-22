// ============================================================================
// DASHBOARD · SOLO DATOS DE VERDAD · 01-12-2026
// ----------------------------------------------------------------------------
// Tarea «DECIDIR · Qué sobra y qué falta en el dashboard». El 23-11 la pantalla
// mostraba serie, gastos, actividad, vencimientos y cobranza INVENTADOS (con
// deudores ficticios) y las cifras de arriba caían a números de ejemplo si el
// mes venía en cero.
//   · Sobra: todo número inventado y los botones que solo decían «en desarrollo».
//   · Falta: que cada sección lea del servidor, o que no se muestre.
// P = a favor · C = en contra.
// ============================================================================
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// El inicio se hizo de nuevo el 21-12-2026: la pantalla y sus piezas.
const ui = ['Dashboard', 'dashboard/CifrasEmpresa', 'dashboard/Plata', 'dashboard/ParaHoy', 'dashboard/MiDia', 'dashboard/Atajos', 'dashboard/BuscadorInicio', 'dashboard/piezas']
    .map((f) => readFileSync(new URL(`../../src/components/${f}.jsx`, import.meta.url), 'utf8')).join('\n');
const srv = readFileSync(new URL('../../src/controllers/dashboard.controllers.js', import.meta.url), 'utf8');

describe('La pantalla', () => {
    test('C · no queda ningún dato de ejemplo ni la etiqueta «Ejemplo»', () => {
        assert.doesNotMatch(ui, /DEMO_[A-Z]/);
        assert.doesNotMatch(ui, /TagEjemplo|>\s*Ejemplo\s*</);
        // Sin comentarios: el encabezado del archivo cuenta la historia.
        const codigo = ui.replace(/^\s*\/\/.*$/gm, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '');
        assert.doesNotMatch(codigo, /datos de ejemplo/i);
    });
    test('C · las cifras de arriba no caen a números inventados', () => {
        assert.doesNotMatch(ui, /hayReales \?/);
    });
    test('C · no hay botones que solo avisan «en desarrollo»', () => {
        assert.doesNotMatch(ui, /showNotImplementedToast|no está implementada/);
    });
    test('P · cada sección lee su campo del servidor', () => {
        for (const campo of ['serie', 'proveedores', 'actividad']) assert.match(ui, new RegExp(`dashboardData\\?\\.${campo}`), campo);
        for (const campo of ['cobranza', 'vencimientos', 'pendientes']) assert.match(ui, new RegExp(`d\\?\\.${campo}`), campo);
    });
    test('P · sin datos se dice, no se rellena', () => {
        assert.match(ui, /Sin compras registradas en el mes/);
        assert.match(ui, /Sin movimientos registrados todavía/);
        assert.match(ui, /\{vencimientos && \(/);
        assert.match(ui, /\{cobranza && \(/);
    });
});

describe('El servidor', () => {
    test('P · entrega serie, proveedores, actividad, cobranza y vencimientos', () => {
        assert.match(srv, /export async function datosExtra/);
        assert.match(srv, /return \{ serie, proveedores, actividad, cobranza, vencimientos, oficinas, hoy, meta, mismosDias \}/);
    });
    test('C · cobranza y vencimientos son solo de la firma', () => {
        assert.match(srv, /if \(!firma\) return \{ serie, proveedores, actividad, cobranza: null, vencimientos: null, oficinas: null, mismosDias \}/);
    });
    test('C · la actividad no muestra lo que crean las pruebas automáticas', () => {
        assert.match(srv, /!~ '\(\^\|\[\^A-Za-z\]\)QA\[- \]'/);
    });
});

describe('Para hoy · 21-12-2026', () => {
    test('P · solo lo que pide hacer algo, lo urgente primero y con su enlace', async () => {
        const { armarPendientes } = await import('../../src/services/dashboardHoy.js');
        assert.deepEqual(armarPendientes({}), []);
        assert.deepEqual(armarPendientes({ vencidas: 0, misTareas: 0, waCaido: 0, bancoError: null }), []);
        const p = armarPendientes({ dia: 27, waCaido: 1, bancoError: 'No respondió', pagosPorAprobar: 1, montoPorAprobar: 59500, comprobantes: 2, vencidas: 3, montoVencido: 178500, porEmitir: 9, porEmitirAtrasadas: 1, mesAtrasado: '2026-10', misTareas: 1, correosFallidos: 3, oficinasVencidas: 2, porAprobar: 1 });
        const urgentes = p.map((x) => Boolean(x.urgente));
        assert.deepEqual(urgentes, [...urgentes].sort((a, b) => b - a), 'algo urgente quedó debajo de algo que no lo es');
        for (const x of p) assert.match(x.ruta, /^\//, x.clave);
        const t = Object.fromEntries(p.map((x) => [x.clave, x.texto]));
        assert.equal(t.pagos, '1 pago por aprobar'); assert.equal(t.vencidas, '3 facturas vencidas'); assert.equal(t.comprobantes, '2 clientes dicen que ya pagaron');
        assert.equal(t.correos, '3 facturas no le llegaron al cliente'); assert.equal(t.tareas, '1 tarea tuya vencida'); assert.equal(t.oficinas, '2 oficinas virtuales vencidas');
        assert.match(p.find((x) => x.clave === 'atrasadas').ruta, /periodo=2026-10/);
    });
    test('C · antes del 26 lo del mes por emitir no es un pendiente', async () => {
        const { armarPendientes } = await import('../../src/services/dashboardHoy.js');
        assert.deepEqual(armarPendientes({ dia: 21, porEmitir: 90 }), []);
        assert.equal(armarPendientes({ dia: 26, porEmitir: 90 }).length, 1);
    });
    test('P · compara contra los mismos días del mes anterior, y un error no se muestra como $0', () => {
        assert.match(ui, /dashboardData\?\.mismosDias/);
        assert.doesNotMatch(ui, /serie\[serie\.length - 2\]/);
        assert.match(ui, /No se pudieron leer las cifras/);
        assert.match(ui, /isAdmin \? 'oficina' : null/);
    });
});

describe('Contra la base', () => {
    let pool;
    after(async () => { await pool?.end?.(); });
    test('P · la serie trae 12 meses seguidos que terminan en el mes de Chile', async () => {
        ({ pool } = await import('../../src/database/db.js'));
        const { datosExtra } = await import('../../src/controllers/dashboard.controllers.js');
        const { rows: [e] } = await pool.query(
            `SELECT id, organizacion_id FROM empresa WHERE es_principal LIMIT 1`);
        if (!e) return;
        // Los mismos argumentos que arma el controlador para la firma.
        const r = await datosExtra({
            firma: true, org: e.organizacion_id, empresaId: e.id,
            tablaVentas: 'documentos_emitidos',
            filtroVentas: 'd.empresa_id IN (SELECT id FROM empresa WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid)',
            valVentas: e.organizacion_id, tablaCompras: 'documentos_recibidos',
        });
        assert.equal(r.serie.length, 12);
        assert.ok(r.cobranza && typeof r.cobranza.porCobrar === 'number', 'la firma trae cobranza');
        for (const c of ['lote', 'previred', 'f29']) assert.ok(r.vencimientos?.some((v) => v.clave === c), c);
        assert.deepEqual(r.vencimientos.map((v) => v.fecha), r.vencimientos.map((v) => v.fecha).sort(), 'las fechas van en orden');
        // Para hoy y la meta: el número de vencidas es el mismo de Cobranza.
        const { rows: [v] } = await pool.query(`SELECT count(*)::int n FROM cobro_mensual WHERE organizacion_id = $1 AND es_prueba IS NOT TRUE AND estado = 'PENDIENTE_PAGO'
            AND fecha_vencimiento < (now() AT TIME ZONE 'America/Santiago')::date`, [e.organizacion_id]);
        const venc = r.hoy.pendientes.find((x) => x.clave === 'vencidas');
        assert.equal(Number(venc?.texto.split(' ')[0] || 0), v.n);
        assert.ok(r.meta.cobrado <= r.meta.porCobrar);
        assert.ok(r.mismosDias.ingresos <= r.serie.at(-2).ingresos, 'los mismos días no pueden superar el mes completo');
        console.log(`      ℹ para hoy: ${r.hoy.pendientes.map((x) => x.texto).join(' · ')} | meta ${r.meta.pct} % | mismos días ${r.mismosDias.ingresos} de ${r.serie.at(-2).ingresos}`);

        // Oficinas virtuales: el mismo número que «Contratos → Por renovar».
        const { vencimientos } = await import('../../src/services/ov/contratosEquipo.js');
        const ov = await vencimientos(e.organizacion_id);
        assert.ok(r.oficinas, 'la firma trae el indicador de oficinas virtuales');
        assert.equal(r.oficinas.total, ov.resumen.total);
        assert.equal(r.oficinas.vencidas, ov.resumen.vencidos);
        assert.equal(r.oficinas.porVencer, ov.resumen.porVencer);
        assert.equal(r.oficinas.vigentes + r.oficinas.porVencer + r.oficinas.vencidas + r.oficinas.sinFecha, r.oficinas.total,
            'las cuatro cajas suman el total');
        console.log(`      ℹ oficinas virtuales: ${r.oficinas.total} · vigentes ${r.oficinas.vigentes} · por vencer ${r.oficinas.porVencer} · vencidas ${r.oficinas.vencidas} · sin fecha ${r.oficinas.sinFecha}`);
        const mesChile = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Santiago' }).slice(0, 7);
        assert.equal(r.serie.at(-1).mes, mesChile);
    });
});
