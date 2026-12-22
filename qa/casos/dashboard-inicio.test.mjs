// ============================================================================
// EL INICIO HECHO DE NUEVO · 21-12-2026
// ----------------------------------------------------------------------------
// Buscador, atajos, «Para hoy» y los permisos: que cada botón lleve a una
// pantalla que existe y que esa persona puede abrir.
// P = a favor · C = en contra.
// ============================================================================
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ACCIONES, MAX_ATAJOS, accionesDe, atajosDe, buscarAcciones, buscarEmpresas, folioEscrito, sinPospuestos } from '../../src/lib/atajos.js';
import { limpiarNavegador } from '../../src/lib/limpiarNavegador.js';
import { accionDeRuta, atajoSugerido, conReciente, limpiarPreferencias, CLAVE_USO, ZONAS } from '../../src/lib/inicioPersona.js';
import { correr, fechasDeRenta, proximaDelMes } from '../../src/lib/fechasOficina.js';
import { armarPendientes, soloSusModulos } from '../../src/services/dashboardHoy.js';

after(async () => { const { pool } = await import('../../src/database/db.js'); await pool.end(); });
const leer = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');
const menu = leer('src/components/MainPage.jsx');
const TODO = { puedeVerFacturacion: true, puedeVerCrm: true, puedeVerContabilidad: true, puedeVerRrhh: true, puedeVerOperacionRenta: true, puedeVerAdmin: true };

describe('Los atajos', () => {
    test('P · cada acción lleva a una pantalla y a una sección que existen', () => {
        const rrhh = leer('src/config/rrhhNav.js');
        for (const a of ACCIONES) {
            const [camino, q] = a.ruta.split('#')[0].split('?');
            assert.ok(camino === '/bancos' || menu.includes(`path: '${camino}'`), `${a.id}: no existe ${camino}`);
            const sub = new URLSearchParams(q).get('sub');
            if (sub) assert.match(camino === '/rrhh' ? rrhh : menu, new RegExp(`id: '${sub}'`), `${a.id}: no existe la sección ${sub}`);
        }
        assert.equal(new Set(ACCIONES.map((a) => a.id)).size, ACCIONES.length, 'hay un id repetido');
        const iconos = leer('src/components/dashboard/iconos.js');
        for (const a of ACCIONES) assert.match(iconos, new RegExp(`\\b${a.icono}:`), `${a.id}: sin ícono`);
    });
    test('C · a nadie se le ofrece un módulo que no tiene; sin configurar, todo', () => {
        const sinPlata = accionesDe({ modulos: { ...TODO, puedeVerFacturacion: false } }).map((a) => a.id);
        for (const id of ['factura', 'cobranza', 'vencidas', 'pagos', 'documentos']) assert.ok(!sinPlata.includes(id), id);
        assert.equal(accionesDe({}).length, ACCIONES.length);
        assert.ok(atajosDe({ modulos: { ...TODO, puedeVerFacturacion: false } }, ['factura', 'cliente']).every((a) => a.id !== 'factura'));
    });
    test('P · hay 8 de partida, se respeta lo elegido y su orden, y se puede quedar sin ninguno', () => {
        assert.equal(atajosDe({ modulos: TODO }).length, MAX_ATAJOS);
        assert.deepEqual(atajosDe({ modulos: TODO }, ['renta', 'f29']).map((a) => a.id), ['renta', 'f29']);
        assert.deepEqual(atajosDe({ modulos: TODO }, []), []);
    });
    test('C · basura guardada en el navegador no rompe la pantalla', () => {
        assert.equal(atajosDe({ modulos: TODO }, 'hola').length, MAX_ATAJOS);
        assert.deepEqual(atajosDe({ modulos: TODO }, ['f29', 'f29', 'no-existe', null]).map((a) => a.id), ['f29']);
        assert.equal(atajosDe({ modulos: TODO }, ['no-existe']).length, MAX_ATAJOS, 'si no queda ninguno válido, los de siempre');
        assert.equal(atajosDe({ modulos: TODO }, ACCIONES.map((a) => a.id)).length, MAX_ATAJOS);
    });
    test('P · salir de la cuenta borra todo menos los atajos', () => {
        const m = new Map([['user', 'x'], ['selectedCompany', 'y'], ['inicio.1', '{"atajos":["f29"]}']]);
        const falso = { getItem: (k) => m.get(k), setItem: (k, v) => { m.set(k, v); falso[k] = v; }, clear: () => { m.clear(); for (const k of Object.keys(falso)) if (typeof falso[k] === 'string') delete falso[k]; } };
        for (const [k, v] of m) falso[k] = v;
        limpiarNavegador(falso);
        assert.deepEqual([...m.keys()], ['inicio.1']);
    });
});

describe('El buscador', () => {
    const empresas = [{ id: '1', razonSocial: 'ALFA CONSTRUCCIONES SPA', rut: '76.171.717-0' }, { id: '2', razonSocial: 'ÓPTICA ALFARO LTDA', rut: '77222333-K' }, { id: '3', razonSocial: 'BETA SPA', rut: null }];
    test('P · por nombre sin tildes, por varias palabras y por RUT con o sin puntos', () => {
        assert.deepEqual(buscarEmpresas(empresas, 'alfa').map((e) => e.id), ['1', '2']);
        assert.deepEqual(buscarEmpresas(empresas, 'optica').map((e) => e.id), ['2']);
        assert.deepEqual(buscarEmpresas(empresas, 'spa constru').map((e) => e.id), ['1']);
        assert.deepEqual(buscarEmpresas(empresas, '76171717').map((e) => e.id), ['1']);
        assert.deepEqual(buscarEmpresas(empresas, '77.222.333-k').map((e) => e.id), ['2']);
    });
    test('C · una letra, un vacío o algo que no existe no trae nada', () => {
        for (const q of ['', 'a', '   ', 'zzzz']) assert.deepEqual(buscarEmpresas(empresas, q), [], q);
        assert.deepEqual(buscarAcciones(ACCIONES, ''), []);
    });
    test('P · las acciones se encuentran como habla la gente', () => {
        const primera = (q) => buscarAcciones(ACCIONES, q)[0]?.id;
        assert.equal(primera('wsp'), 'whatsapp'); assert.equal(primera('operacion renta'), 'renta'); assert.equal(primera('morosos'), 'vencidas');
        assert.equal(primera('sueldos'), 'previred'); assert.equal(primera('nueva tarea'), 'tarea'); assert.equal(primera('Correo'), 'correo');
    });
    test('P · un número es una factura; un RUT no', () => {
        for (const [t, f] of [['1797', '1797'], ['factura 1797', '1797'], ['N° 1797', '1797'], ['76171717', null], ['76.171.717-0', null], ['12', null], ['alfa 1797', null]]) assert.equal(folioEscrito(t), f, t);
    });
});

describe('Para hoy', () => {
    const p = armarPendientes({ waCaido: 1, pagosPorAprobar: 1, montoPorAprobar: 1000, rentaPorRevisar: 2, rentaSinCuenta: 1, misTareas: 1 });
    test('P · la renta también avisa, y cada pendiente dice de qué módulo es', () => {
        const t = Object.fromEntries(p.map((x) => [x.clave, x]));
        assert.equal(t.renta.texto, '2 formularios de renta por revisar'); assert.equal(t.renta_cuenta.texto, '1 renta sin cuenta bancaria');
        for (const x of p) assert.ok(x.modulo, x.clave);
    });
    test('C · sin el módulo de facturación no se ve nada de plata', () => {
        const suyos = soloSusModulos(p, { puede_ver_facturacion: false, puede_ver_crm: true, puede_ver_operacion_renta: true });
        assert.ok(suyos.length && suyos.every((x) => x.modulo !== 'facturacion'));
        assert.equal(soloSusModulos(p, null).length, p.length, 'sin configurar ve todo');
    });
    test('P · dejar para mañana vale solo ese día', () => {
        const po = { dia: '2026-12-21', claves: ['pagos'] };
        assert.equal(sinPospuestos(p, po, '2026-12-21').ver.length, p.length - 1);
        assert.equal(sinPospuestos(p, po, '2026-12-22').ver.length, p.length);
        assert.equal(sinPospuestos(p, 'basura', '2026-12-21').ver.length, p.length);
    });
});

describe('El servidor', () => {
    const rutas = leer('src/routes/dashboard.routes.js');
    test('C · lo de la oficina y el buscador de facturas piden sesión, equipo y cartera completa', () => {
        for (const r of ['/hoy', '/factura', '/buscar']) {
            const linea = rutas.split('\n').find((l) => l.includes(`'${r}'`));
            for (const candado of ['requireSession', 'requireAdmin', 'requireCarteraCompleta']) assert.ok(linea.includes(candado), `${r}: falta ${candado}`);
        }
        assert.match(rutas.split('\n').find((l) => l.includes("'/factura'")), /requireModulo\('facturacion'\)/);
        assert.match(rutas.split('\n').find((l) => l.includes("'/buscar'")), /requireModulo\('crm'\)/);
        for (const r of ['/pdf', '/preferencias', '/uso']) for (const l of rutas.split('\n').filter((x) => x.includes(`'${r}'`))) assert.match(l, /requireSession, requireAdmin/, l);
    });
    let pool;
    const pedir = async (fn, { query = {}, user }) => { let r; await fn({ query, user }, { json: (x) => { r = x; return x; }, status: () => ({ json: (x) => { r = x; } }) }); return r; };
    test('P/C · contra la base: la oficina ve lo suyo; otra organización, nada; sin módulo, sin montos', async () => {
        ({ pool } = await import('../../src/database/db.js'));
        const { getOficinaHoy, buscarFactura } = await import('../../src/controllers/dashboard.controllers.js');
        const { rows: [e] } = await pool.query('SELECT organizacion_id AS org FROM empresa WHERE es_principal LIMIT 1');
        if (!e) return;
        const { rows: [f] } = await pool.query(`SELECT TRIM(folio) AS folio FROM cobro_mensual WHERE organizacion_id = $1 AND folio ~ '^[0-9]+$' AND es_prueba IS NOT TRUE ORDER BY created_at DESC LIMIT 1`, [e.org]);
        const yo = { organizacionId: e.org, usuarioId: null }; const ajeno = { organizacionId: '00000000-0000-4000-8000-000000000000', usuarioId: null };
        const d = await pedir(getOficinaHoy, { user: yo });
        assert.ok(Array.isArray(d.pendientes) && d.cobranza && d.vencimientos.length >= 3);
        assert.equal(typeof d.cobranza.en7.monto, 'number'); assert.ok(d.cobranza.deudores.every((x) => x.empresaId));
        const recortado = await pedir(getOficinaHoy, { user: { ...yo, modulos: { puede_ver_facturacion: false, puede_ver_contabilidad: false, puede_ver_operacion_renta: false } } });
        assert.deepEqual([recortado.cobranza, recortado.banco, recortado.meta], [null, null, null]);
        assert.ok(recortado.pendientes.every((x) => x.modulo !== 'facturacion'));
        assert.deepEqual(recortado.vencimientos.map((v) => v.clave), ['previred']);
        const otro = await pedir(getOficinaHoy, { user: ajeno });
        assert.equal(otro.cobranza.porCobrar, 0); assert.deepEqual(otro.pendientes, []);
        if (f) {
            assert.ok((await pedir(buscarFactura, { query: { folio: f.folio }, user: yo })).facturas.length);
            assert.deepEqual((await pedir(buscarFactura, { query: { folio: f.folio }, user: ajeno })).facturas, []);
        }
        assert.deepEqual((await pedir(buscarFactura, { query: { folio: "1' OR '1'='1" }, user: yo })).facturas, []);
    });
});

// ── LOS 15 QUE FALTABAN · 22-12-2026 ────────────────────────────────────────
const U = (n) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
describe('Lo que el inicio recuerda', () => {
    test('P · los últimos clientes: el recién abierto primero, sin repetir y no más de 6', () => {
        let r = []; for (const n of [1, 2, 3, 1, 4, 5, 6, 7]) r = conReciente(r, U(n));
        assert.deepEqual(r, [7, 6, 5, 4, 1, 3].map(U));
        assert.deepEqual(conReciente(r, 'no-es-un-id'), r); assert.deepEqual(conReciente('basura', U(1)), [U(1)]);
    });
    test('C · solo se guarda lo conocido y con forma válida', () => {
        assert.deepEqual(limpiarPreferencias({ atajos: ['f29', '<script>', 5], recientes: [U(1), 'x'], ocultarMontos: true, rol: 'Administrador', pospuestos: { dia: 'ayer', claves: ['a'] } }), { atajos: ['f29'], recientes: [U(1)] });
        assert.deepEqual(limpiarPreferencias({ atajos: null }), { atajos: null }, 'null = los de siempre');
        for (const x of [null, 'hola', [1], undefined]) assert.deepEqual(limpiarPreferencias(x), {});
        assert.equal(limpiarPreferencias({ atajos: ACCIONES.map((a) => a.id) }).atajos.length, MAX_ATAJOS);
    });
    test('P · cada sección abierta se reconoce, con el filtro más preciso', () => {
        assert.equal(accionDeRuta('/facturacion', '?sub=cobranza&filtro=VENCIDOS&q=x'), 'vencidas'); assert.equal(accionDeRuta('/facturacion', '?sub=cobranza'), 'cobranza');
        assert.equal(accionDeRuta('/bancos'), 'pagos'); assert.equal(accionDeRuta('/dashboard'), null); assert.equal(accionDeRuta('/facturacion', '?sub=otra'), null);
        for (const a of ACCIONES) assert.match(`abrir:${a.id}`, CLAVE_USO); for (const z of Object.keys(ZONAS)) assert.match(`inicio:${z}`, CLAVE_USO);
        for (const malo of ['abrir:', 'otro:x', "abrir:x'; DROP", 'inicio:' + 'a'.repeat(31)]) assert.doesNotMatch(malo, CLAVE_USO);
    });
    test('P/C · propone solo lo que abre seguido, no tiene y no rechazó', () => {
        const todas = accionesDe({}); const puestos = atajosDe({}); const uso = (o) => Object.entries(o).map(([k, veces]) => ({ clave: `abrir:${k}`, veces }));
        assert.equal(atajoSugerido(todas, puestos, uso({ compras: 4 })), null, 'pocas veces');
        const s = atajoSugerido(todas, puestos, uso({ compras: 20, factura: 9, vencidas: 9, pagos: 9, cliente: 9, tarea: 9, whatsapp: 1, f29: 9, renta: 9 }));
        assert.deepEqual([s.accion.id, s.enVezDe.id], ['compras', 'whatsapp']);
        assert.equal(atajoSugerido(todas, puestos, uso({ compras: 20 }), ['compras']), null, 'ya dijo que no');
        assert.equal(atajoSugerido(todas, puestos.slice(0, 3), uso({ compras: 6 })).enVezDe, null, 'hay espacio');
        assert.equal(atajoSugerido(todas, puestos, uso(Object.fromEntries([...puestos.map((a) => [a.id, 50]), ['compras', 20]]))), null, 'los suyos se usan más');
        assert.equal(atajoSugerido(accionesDe({ modulos: { ...TODO, puedeVerContabilidad: false } }), puestos, uso({ compras: 20 })), null, 'sin permiso');
    });
});

describe('Las fechas', () => {
    const fer = new Set(['2026-12-25', '2027-01-01']);
    test('P · se corren al día hábil y dicen por qué', () => {
        assert.deepEqual(correr('2026-12-20', fer), { fecha: '2026-12-21', corrida: 'el 20 es domingo' });
        assert.deepEqual(correr('2026-12-25', fer), { fecha: '2026-12-28', corrida: 'el 25 es feriado' });
        assert.deepEqual(correr('2027-01-20', fer), { fecha: '2027-01-20', corrida: null });
    });
    test('C · el 21, con el 20 domingo, el F29 todavía vence hoy; el 22 pasa a enero', () => {
        assert.equal(proximaDelMes(20, '2026-12-21', fer).fecha, '2026-12-21'); assert.equal(proximaDelMes(20, '2026-12-22', fer).fecha, '2027-01-20');
        assert.equal(proximaDelMes(28, '2026-12-22', fer).fecha, '2026-12-28');
    });
    test('P · la renta: cuándo sube el precio y cuándo se declara; pasado el plazo, nada', () => {
        assert.deepEqual(fechasDeRenta('2026-12-22', 2027).map((x) => x.fecha), ['2027-01-01', '2027-04-30']);
        assert.deepEqual(fechasDeRenta('2027-02-10', 2027).map((x) => x.fecha), ['2027-03-01', '2027-04-30']);
        assert.deepEqual(fechasDeRenta('2027-05-10', 2027), []);
    });
});

describe('F29 y claves en «Para hoy»', () => {
    const uno = (n) => armarPendientes(n)[0];
    test('P/C · avisa desde 7 días antes; con 3 o menos, o vencido, es urgente', () => {
        assert.deepEqual(armarPendientes({ f29Preparar: 9, f29Dias: 8 }), []); assert.deepEqual(armarPendientes({ f29Preparar: 9, f29Dias: null }), []);
        assert.equal(uno({ f29Preparar: 9, f29Dias: 7 }).urgente, false); assert.equal(uno({ f29Preparar: 9, f29Dias: 3 }).urgente, true);
        assert.equal(uno({ f29Preparar: 9, f29Dias: -1 }).detalle, 'El plazo venció ayer.'); assert.equal(uno({ f29Preparar: 9, f29Dias: 1 }).detalle, 'El plazo vence mañana.');
        assert.equal(uno({ sinClaveSii: 1 }).texto, '1 cliente sin clave del SII');
    });
    test('P · lo urgente queda arriba y los filtros existen en «IVA y F29»', () => {
        const p = armarPendientes({ correosFallidos: 2, f29Preparar: 1, f29Dias: 0, f29Vencidos: 1 });
        assert.deepEqual(p.map((x) => x.clave), ['f29', 'f29_vencidos', 'correos']);
        const iva = leer('src/components/declaraciones/IvaMensual.jsx');
        for (const x of p) { const f = new URLSearchParams(x.ruta.split('?')[1]).get('filtro'); if (x.ruta.startsWith('/declaraciones')) assert.match(iva, new RegExp(`id: '${f}'`)); }
    });
});

describe('El PDF y la base de cada persona', () => {
    test('P · el resumen sale en PDF, con y sin datos', async () => {
        const { resumenPdf } = await import('../../src/services/dashboardPdf.js');
        const serie = Array.from({ length: 12 }, (_, i) => ({ mes: `2026-${String(i + 1).padStart(2, '0')}`, ingresos: 9e6, gastos: 1e6, resultado: 8e6 }));
        for (const datos of [{ ingresosMes: 1000, gastosMes: 3000, dteEmitidos: 2, serie, proveedores: [{ nombre: 'P'.repeat(120), documentos: 1, monto: 5 }] }, {}]) {
            const b = await resumenPdf({ nombre: 'ALFA & HIJOS ÑUÑOA', mes: '2026-11', datos });
            assert.equal(b.subarray(0, 5).toString(), '%PDF-'); assert.equal((b.toString('latin1').match(/\/Type \/Page\b/g) || []).length, 1, 'cabe en una hoja');
        }
    });
    test('P/C · contra la base, sin dejar nada: guarda por partes, cuenta el uso y no cruza personas', async () => {
        const { pool } = await import('../../src/database/db.js');
        const S = await import('../../src/services/inicioPersona.js');
        const { rows: us } = await pool.query(`SELECT id FROM usuario ORDER BY created_at LIMIT 2`);
        if (us.length < 2) return;
        // Todo dentro de una transacción que se deshace: las consultas del servicio van por ese cliente.
        const c = await pool.connect(); const original = pool.query;
        try {
            await c.query('BEGIN'); pool.query = (...a) => c.query(...a);
            for (const u of us) await c.query('DELETE FROM inicio_preferencia WHERE usuario_id = $1', [u.id]);
            for (const u of us) await c.query('DELETE FROM inicio_uso WHERE usuario_id = $1', [u.id]);
            assert.equal(await S.guardarInicio(us[0].id, { atajos: ['f29'] }), true); await S.guardarInicio(us[0].id, { recientes: [U(1)] });
            assert.equal(await S.guardarInicio(us[0].id, { cualquiera: 1 }), false);
            await S.anotarUso(us[0].id, 'abrir:f29'); await S.anotarUso(us[0].id, 'abrir:f29'); assert.equal(await S.anotarUso(us[0].id, "x'; DROP"), false);
            const mio = await S.leerInicio(us[0].id); const otro = await S.leerInicio(us[1].id);
            assert.deepEqual(mio.preferencias, { atajos: ['f29'], recientes: [U(1)] }); assert.deepEqual(mio.uso, [{ clave: 'abrir:f29', veces: 2 }]);
            assert.deepEqual([otro.preferencias, otro.uso], [null, []]);
        } finally { pool.query = original; await c.query('ROLLBACK'); c.release(); }
    });
    test('P/C · contra la base: otro mes cuadra con la serie; basura o futuro es el mes en curso; personas de otra organización, no', async () => {
        const { pool } = await import('../../src/database/db.js');
        const D = await import('../../src/controllers/dashboard.controllers.js');
        const { rows: [e] } = await pool.query('SELECT organizacion_id AS org FROM empresa WHERE es_principal LIMIT 1');
        if (!e) return;
        const llamar = async (fn, query, org) => { let r; await fn({ query, user: { organizacionId: org, usuarioId: null, rol: 'Administrador' } }, { json: (x) => { r = x; }, status: (s) => ({ json: (x) => { r = { ...x, _s: s }; } }) }); return r; };
        const ahora = await llamar(D.getDashboardData, { empresaId: 'oficina', parte: 'libros' }, e.org);
        const previo = ahora.serie.at(-2);
        const antes = await llamar(D.getDashboardData, { empresaId: 'oficina', parte: 'libros', mes: previo.mes }, e.org);
        assert.deepEqual([antes.mes, antes.ingresosMes, antes.gastosMes, antes.mismosDias.ingresos], [previo.mes, previo.ingresos, previo.gastos, ahora.serie.at(-3).ingresos]);
        for (const mes of ["2026-11'; DROP TABLE x", '2099-01', '2026-13']) assert.equal((await llamar(D.getDashboardData, { empresaId: 'oficina', parte: 'libros', mes }, e.org)).mes, ahora.mes, mes);
        const { rows: [r] } = await pool.query(`SELECT nombre_rep FROM empresa WHERE organizacion_id = $1 AND length(split_part(nombre_rep, ' ', 1)) > 3 AND es_prueba IS NOT TRUE LIMIT 1`, [e.org]);
        if (r) {
            assert.ok((await llamar(D.buscarPersonas, { q: r.nombre_rep }, e.org)).personas.length, 'encuentra al representante');
            assert.deepEqual((await llamar(D.buscarPersonas, { q: r.nombre_rep }, '00000000-0000-4000-8000-000000000000')).personas, []);
        }
        assert.deepEqual((await llamar(D.buscarPersonas, { q: '%%%' }, e.org)).personas, [], 'los comodines son texto');
    });
});
