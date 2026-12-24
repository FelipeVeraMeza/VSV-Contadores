// ============================================================================
// CONTABILIDAD › DASHBOARD CON «TODAS LAS EMPRESAS» · 23-12-2026
// ----------------------------------------------------------------------------
// Pedido de Felipe: con «Todas las empresas» debe salir el panel general, con un
// botón que extraiga todas del SII, un registro de las que no se pudieron y cómo
// cambiarles la clave, y el MISMO botón «Extraer del SII» en todas las pantallas.
//
// Nada de esto toca producción ni el SII: la base es un Postgres desechable y el
// robot entra como parámetro. Las empresas que pasan por la ruta «extraer todas»
// no tienen clave a propósito: sin clave no se abre ningún navegador.
//
//   P = debe pasar · C = caso que no debe pasar · I = de punta a punta
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import express from 'express';
import { abrirPostgres, ORG, OTRA_ORG } from '../rentaPostgres.mjs';
import { correrLote, nuevoLote, sumarAlLote } from '../../src/services/extraccionTodas.js';
import { crearCupo } from '../../src/lib/enParalelo.js';
import { tipoFallaExtraccion } from '../../src/lib/declaraciones.js';
import {
    MESES_MAXIMO_TODAS, ORDEN_PROBLEMAS, SITUACION_SII, enPalabras, entraAlLote, leFalta, loQueFalto, minutosDelLote, motivoLegible, situacionSii, tipoDeFallaGuardada,
    totalesDelPanel, yaExtraidaReciente,
} from '../../src/lib/panelContable.js';
import {
    calcularMontos, claveDeComprobante, claveDeDocumento, documentoEnRango, esNota, esNotaCredito, mesSii,
} from '../../src/lib/documento.js';

process.env.ENCRYPTION_KEY = 'q'.repeat(32); // antes de cargar utils/crypto.js (dotenv no la pisa)
const leer = (r) => readFileSync(r, 'utf8').replace(/\r\n/g, '\n');
const espera = (ms) => new Promise((ok) => { setTimeout(ok, ms); });
const SIN_RECURSOS = 'Failed to launch the browser process! pthread_create: Resource temporarily unavailable (11)';

// ── 1. En qué situación está cada empresa ──────────────────────────────────
describe('La situación de cada empresa con el SII', () => {
    const base = { tieneRut: true, tieneClave: true };
    const falla = (motivo, extra = {}) => ({ ok: false, motivo, at: '2026-12-15T12:00:00Z', ...extra });
    test('P · la ficha manda: sin RUT o sin clave no hay extracción posible', () => {
        assert.equal(situacionSii({ ...base, tieneRut: false, ultima: { ok: true } }), 'datos');
        assert.equal(situacionSii({ ...base, tieneClave: false, ultima: { ok: true } }), 'sin_clave');
        assert.equal(situacionSii(base), 'sin_extraer');
        assert.equal(situacionSii({ ...base, ultima: { ok: true } }), 'al_dia');
    });
    test('P · una clave cambiada después del rechazo ya no sale como rechazada', () => {
        const ultima = falla('El SII rechazó el RUT o la clave de la empresa.', { tipo: 'clave' });
        assert.equal(situacionSii({ ...base, ultima }), 'clave');
        assert.equal(situacionSii({ ...base, ultima, claveCambiadaAt: '2026-12-14T12:00:00Z' }), 'clave');
        assert.equal(situacionSii({ ...base, ultima, claveCambiadaAt: '2026-12-16T12:00:00Z' }), 'clave_nueva');
    });
    test('C · una falla del servidor no manda a revisar una clave que está bien', () => {
        assert.equal(tipoDeFallaGuardada(SIN_RECURSOS, 'otro'), 'servidor');
        assert.equal(situacionSii({ ...base, ultima: falla(SIN_RECURSOS, { tipo: 'otro' }) }), 'servidor');
        assert.doesNotMatch(motivoLegible('Timed out after waiting 60000ms'), /Timed out/);
    });
    test('P · todo problema tiene su grupo, su texto y qué hacer', () => {
        const problemas = Object.keys(SITUACION_SII).filter((k) => SITUACION_SII[k].problema);
        assert.deepEqual([...problemas].sort(), [...ORDEN_PROBLEMAS].sort());
        for (const [k, s] of Object.entries(SITUACION_SII)) assert.ok(s.t && s.corto && (k === 'propia' ? s.accion === null : ['clave', 'extraer', 'ficha'].includes(s.accion)), k);
    });
    test('P · la empresa propia no es un problema ni se extrae, tenga o no clave', () => {
        for (const extra of [{}, { tieneClave: false }, { tieneRut: false }, { ultima: falla('x') }]) assert.equal(situacionSii({ ...base, ...extra, esPrincipal: true }), 'propia');
        assert.equal(SITUACION_SII.propia.problema, false);
        assert.deepEqual(Object.keys(SITUACION_SII).filter((k) => !entraAlLote({ situacion: k })).sort(), ['clave', 'datos', 'propia', 'sin_clave']);
    });
    test('C · la clave rechazada sigue rechazada aunque la fila cambie por otra cosa (Previred, representante)', () => {
        const ultima = falla('El SII respondió: "La Clave Tributaria ingresada no es correcta"', { tipo: 'clave' });
        const con = (huella, probada) => situacionSii({ ...base, ultima, huella, claveCambiadaAt: '2026-12-20T12:00:00Z', rechazo: { at: ultima.at, huella: probada } });
        assert.equal(con('aaa', 'aaa'), 'clave', 'misma clave, fila tocada después');
        assert.equal(con('bbb', 'aaa'), 'clave_nueva');
        assert.equal(con('bbb', null), 'clave_nueva', 'los registros antiguos no traen huella: manda la fecha');
    });
    test('C · una falla del servidor o un F29 recalculado después no vuelven buena la clave rechazada', () => {
        const rechazo = { at: '2026-12-10T12:00:00Z', huella: 'aaa' };
        assert.equal(situacionSii({ ...base, huella: 'aaa', rechazo, ultima: falla(SIN_RECURSOS) }), 'clave');
        assert.equal(situacionSii({ ...base, huella: 'aaa', rechazo, ultima: { ok: true, at: '2026-12-15T12:00:00Z' } }), 'clave');
    });
    test('C · «máximo de sesiones» no es una clave mala: no se manda a cambiar una clave que está bien', () => {
        const t = 'El SII respondió: "Usted ha superado el máximo de sesiones autenticadas en el sitio web del SII" (código 01.01.116.500.720.27)';
        assert.equal(tipoFallaExtraccion(t), 'otro');
        assert.equal(tipoDeFallaGuardada(t, 'clave'), 'otro', 'también lo ya anotado');
        assert.equal(tipoFallaExtraccion('El SII respondió: "La Clave Tributaria ingresada no es correcta"'), 'clave');
    });
    test('C · con honorarios o gastos sin revisar, la empresa no está «al día»', () => {
        const f = { docs: 5, pendientes: 0, honorariosPendientes: 2, gastosPendientes: 0, situacion: 'al_dia' };
        assert.equal(leFalta(f), true);
        const t = totalesDelPanel([f, { ...f, honorariosPendientes: 0 }, { docs: 0, situacion: 'sin_clave' }]);
        assert.deepEqual([t.empresas, t.alDia, t.conPendientes, t.sinDocumentos, t.conProblema, t.extraibles], [3, 1, 1, 1, 1, 2]);
    });
    test('P · saltar las recién extraídas exige que ya cubra esos meses y que haya salido bien', () => {
        const hoy = new Date();
        const u = { ok: true, at: hoy.toISOString(), desde: '2026-10', hasta: '2026-11' };
        assert.equal(yaExtraidaReciente({ ultima: u }, '2026-11', '2026-11'), true);
        assert.equal(yaExtraidaReciente({ ultima: u }, '2026-11', '2026-12'), false);
        assert.equal(yaExtraidaReciente({ ultima: { ...u, ok: false } }, '2026-11', '2026-11'), false);
        assert.equal(yaExtraidaReciente({ ultima: { ...u, at: new Date(hoy - 864e5 * 2).toISOString() } }, '2026-11', '2026-11'), false);
        // Un lote que empezó a las 23:30 y sigue pasada la medianoche.
        assert.equal(yaExtraidaReciente({ ultima: { ...u, at: '2026-12-24T23:30:00' } }, '2026-11', '2026-11', new Date('2026-12-25T01:00:00')), true);
    });
    test('P · la demora se dice en palabras y crece con las empresas y los meses', () => {
        assert.ok(minutosDelLote(92, 1) < minutosDelLote(92, 2) && minutosDelLote(10, 1) < minutosDelLote(92, 1));
        assert.equal(minutosDelLote(0, 1), 0);
        assert.deepEqual([enPalabras(1), enPalabras(35), enPalabras(60), enPalabras(119)], ['1 minuto', '35 minutos', '1 hora', '2 horas']);
    });
});

// ── 2. El lote ─────────────────────────────────────────────────────────────
describe('Extraer todas', () => {
    const EMP = (n) => Array.from({ length: n }, (_, i) => ({ empresaId: `e${i}`, razonSocial: `EMPRESA ${i}` }));
    const bien = { ok: true, meses: [{ periodo: '2026-11' }], compras: 2, ventas: 1, honorarios: { nuevas: 1 } };
    const correr = async (empresas, pasos, extra = {}) => {
        const estado = nuevoLote({ empresas, desde: '2026-11', hasta: '2026-11', paralelo: 4 });
        const registro = [];
        await correrLote(empresas, estado, {
            credencialesDe: async () => ({ clave: 'x' }), alTerminarEmpresa: async (e, r) => { registro.push([e.empresaId, r.ok]); },
            esperaMs: 1, pausaBajarMs: 0, ...pasos(estado), ...extra,
        });
        return { estado, registro };
    };
    test('P · nunca más de 4 a la vez, y cada empresa una sola vez', async () => {
        let van = 0; let tope = 0; const vistas = [];
        const { estado, registro } = await correr(EMP(23), () => ({ extraer: async (e) => { vistas.push(e.empresaId); van++; tope = Math.max(tope, van); await espera(3); van--; return bien; } }));
        assert.equal(tope, 4); assert.equal(new Set(vistas).size, 23); assert.equal(vistas.length, 23);
        assert.deepEqual([estado.terminadas, estado.listas, estado.conProblema, estado.compras, estado.ventas, estado.honorarios], [23, 23, 0, 46, 23, 23]);
        assert.equal(registro.length, 23);
    });
    test('C · una que falla o revienta no detiene a las demás y dice por qué', async () => {
        const { estado } = await correr(EMP(5), () => ({ extraer: async (e) => {
            if (e.empresaId === 'e1') throw new Error('Protocol error');
            if (e.empresaId === 'e2') return { ok: false, error: 'El SII rechazó el RUT o la clave de la empresa.', falla: 'clave', meses: [] };
            return bien;
        } }));
        assert.deepEqual([estado.listas, estado.conProblema], [3, 2]);
        const f = estado.filas.find((x) => x.empresaId === 'e2');
        assert.deepEqual([f.etapa, f.tipo], ['error', 'clave']); assert.match(f.motivo, /rechazó/);
        assert.ok(estado.filas.every((x) => x.motivo || x.etapa === 'listo'));
    });
    test('C · sin clave no se abre el navegador ni se anota una extracción que no hubo', async () => {
        let abiertos = 0;
        const { estado, registro } = await correr(EMP(2), () => ({ credencialesDe: async () => { throw new Error('No se puede extraer de X: falta la clave del SII de la empresa.'); }, extraer: async () => { abiertos++; return bien; } }));
        assert.deepEqual([abiertos, registro.length, estado.conProblema, estado.filas[0].tipo], [0, 0, 2, 'sin_clave']);
    });
    test('P · si el servidor no abre el navegador, baja el ritmo y reintenta; a la tercera lo dice', async () => {
        const veces = {};
        const { estado } = await correr(EMP(6), () => ({ extraer: async (e) => {
            veces[e.empresaId] = (veces[e.empresaId] || 0) + 1;
            const cae = e.empresaId === 'e0' ? true : e.empresaId === 'e1' && veces.e1 === 1;
            return cae ? { ok: false, error: SIN_RECURSOS, falla: 'servidor', meses: [] } : bien;
        } }));
        assert.deepEqual([veces.e0, veces.e1, veces.e2], [3, 2, 1]);
        assert.deepEqual([estado.listas, estado.conProblema], [5, 1]);
        assert.ok(estado.paralelo < 4); assert.equal(estado.filas[0].tipo, 'servidor');
    });
    test('C · la clave rechazada NO se reintenta: con varios intentos el SII bloquea la cuenta', async () => {
        let n = 0;
        await correr(EMP(1), () => ({ extraer: async () => { n++; return { ok: false, error: 'El SII rechazó la clave', falla: 'clave', meses: [] }; } }));
        assert.equal(n, 1);
    });
    test('P · «Detener» termina las que van y no empieza otras', async () => {
        const { estado } = await correr(EMP(20), (s) => ({ extraer: async () => { s.detener = true; await espera(2); return bien; } }));
        assert.equal(estado.listas, 4); assert.equal(estado.omitidas, 16); assert.equal(estado.terminadas, 20);
    });
    test('C · la que alguien ya está extrayendo aparte no se abre dos veces', async () => {
        let n = 0;
        const { estado } = await correr(EMP(2), () => ({ ocupada: (e) => e.empresaId === 'e0', extraer: async () => { n++; return bien; } }));
        assert.deepEqual([n, estado.omitidas, estado.listas], [1, 1, 1]);
    });
    test('C · si faltaron los honorarios, no sale como lista', async () => {
        const { estado } = await correr(EMP(1), () => ({ extraer: async () => ({ ...bien, honorarios: { nuevas: 0, error: 'el SII no respondió' } }) }));
        assert.equal(estado.conProblema, 1); assert.match(estado.filas[0].motivo, /todas las boletas de honorarios: el SII no respondió/);
        assert.deepEqual([estado.compras, estado.ventas], [2, 1], 'lo que sí entró se cuenta');
    });
    test('C · si el SII declara más documentos de los que se trajeron, la empresa NO sale como lista', async () => {
        const aviso = 'Compra 11/2026 · Factura Electrónica: el SII declara 137 documento(s) y se trajeron 100.';
        const { estado } = await correr(EMP(2), () => ({ extraer: async (e) => (e.empresaId === 'e0' ? { ...bien, avisos: [aviso], errores: 2 } : bien) }));
        assert.deepEqual([estado.listas, estado.conProblema, estado.filas[0].tipo], [1, 1, 'incompleta']);
        assert.match(estado.filas[0].motivo, /137 .* trajeron 100\. 2 documentos no se pudieron guardar/);
        assert.equal(loQueFalto(bien), null);
        // Con los honorarios, el motivo no se repite aunque venga también como aviso.
        assert.equal(loQueFalto({ ...bien, avisos: ['No se pudieron leer todas las boletas de honorarios: X'], honorarios: { error: 'X' } }).motivo.match(/honorarios/g).length, 1);
    });
    test('C · si el registro falla, el lote sigue', async () => {
        const { estado } = await correr(EMP(3), () => ({ extraer: async () => bien }), { alTerminarEmpresa: async () => { throw new Error('base caída'); } });
        assert.equal(estado.listas, 3);
    });
});

describe('Una clave colocada a mitad del lote, y el tope de 4', () => {
    const EMP = (n) => Array.from({ length: n }, (_, i) => ({ empresaId: `e${i}`, razonSocial: `EMPRESA ${i}` }));
    const bien = { ok: true, meses: [{ periodo: '2026-11' }], compras: 2, ventas: 1, honorarios: { nuevas: 0 } };
    const mala = { ok: false, error: 'El SII rechazó la clave', falla: 'clave', meses: [] };
    test('P · la que falló vuelve a la cola y termina bien; las cuentas cuadran', async () => {
        const empresas = EMP(6), veces = {};
        const estado = nuevoLote({ empresas, desde: '2026-11', hasta: '2026-11', paralelo: 2 });
        await correrLote(empresas, estado, { credencialesDe: async () => ({}), esperaMs: 1, extraer: async (e) => {
            veces[e.empresaId] = (veces[e.empresaId] || 0) + 1;
            await espera(3);
            if (e.empresaId === 'e3') assert.equal(sumarAlLote(estado, empresas, { empresaId: 'e0', razonSocial: 'EMPRESA 0' }), true);
            if (e.empresaId === 'e4') assert.equal(sumarAlLote(estado, empresas, { empresaId: 'nueva', razonSocial: 'NUEVA' }), true, 'la que no estaba entra');
            return e.empresaId === 'e0' && veces.e0 === 1 ? mala : bien;
        } });
        assert.deepEqual([veces.e0, veces.nueva, estado.total, estado.terminadas, estado.listas, estado.conProblema], [2, 1, 7, 7, 7, 0]);
        assert.equal(estado.compras, 14);
        assert.equal(estado.filas.length, 7);
    });
    test('C · no se suma si el lote terminó, si se está deteniendo o si la empresa ya va', async () => {
        const empresas = EMP(2);
        const estado = nuevoLote({ empresas, desde: '2026-11', hasta: '2026-11', paralelo: 1 });
        assert.equal(sumarAlLote(estado, empresas, empresas[0]), false, 'ya va en la cola');
        assert.equal(sumarAlLote({ ...estado, detener: true }, empresas, { empresaId: 'x' }), false);
        await correrLote(empresas, estado, { credencialesDe: async () => ({}), extraer: async () => mala });
        assert.equal(estado.activo, true, 'el controlador todavía está avisando');
        assert.equal(sumarAlLote(estado, empresas, empresas[0]), false, 'nadie la tomaría');
        assert.equal(empresas.length, 2);
    });
    test('C · una empresa suelta con el lote corriendo no abre un quinto navegador, y no espera a las 20', async () => {
        const cupo = crearCupo(4); let van = 0; let tope = 0; let terminadasAntes = null; let listas = 0;
        const abrir = async () => { van++; tope = Math.max(tope, van); await espera(4); van--; };
        const empresas = EMP(20);
        const estado = nuevoLote({ empresas, desde: '2026-11', hasta: '2026-11', paralelo: 4 });
        const lote = correrLote(empresas, estado, { cupo, credencialesDe: async () => ({}), extraer: async () => { await abrir(); listas++; return bien; } });
        await espera(2);
        const suelta = (async () => { await cupo.tomar({ primero: true }); try { terminadasAntes = listas; await abrir(); } finally { cupo.soltar(); } })();
        await Promise.all([lote, suelta]);
        assert.equal(tope, 4); assert.ok(terminadasAntes < 8, `esperó a ${terminadasAntes}`); assert.equal(cupo.enUso, 0);
    });
    test('P · un lote nuevo no hereda el ritmo que bajó el anterior', () => {
        const cupo = crearCupo(4); cupo.bajar(); cupo.bajar(); assert.equal(cupo.limite, 2);
        cupo.ajustar(4); assert.equal(cupo.limite, 4);
    });
});

// ── 3. Las sumas y las rutas, sobre un Postgres desechable ─────────────────
describe('El panel y sus rutas', () => {
    let pg; let servidor; let base; let quien; let encrypt;
    const E = {}; // nombre → id
    const ADMIN = { nombre: 'Matías', rol: 'Administrador', organizacionId: ORG, usuarioId: null };
    const pide = async (metodo, ruta, cuerpo, como = ADMIN) => {
        quien = como;
        const r = await fetch(`${base}${ruta}`, { method: metodo, headers: { 'Content-Type': 'application/json' }, body: cuerpo ? JSON.stringify(cuerpo) : undefined });
        return { s: r.status, ...(await r.json().catch(() => ({}))) };
    };
    const empresa = async (nombre, { org = ORG, rut = '76000001-1', clave = 'c', principal = false, activa = true, cartera = true } = {}) => {
        const [{ id }] = await pg.sql(`INSERT INTO empresa (organizacion_id, razon_social, rut_encrypted, es_principal, activo, en_cartera) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
            [org, nombre, rut && encrypt(rut), principal, activa, cartera]);
        if (clave) await pg.sql(`INSERT INTO empresa_credenciales (empresa_id, web_password_encrypted, updated_at) VALUES ($1, $2, now() - interval '30 days')`, [id, encrypt(clave)]);
        E[nombre] = id;
        return id;
    };
    const huellaDe = async (id) => {
        const { huellaDeClave } = await import('../../src/utils/credencialesSii.js');
        return huellaDeClave((await pg.sql('SELECT web_password_encrypted AS c FROM empresa_credenciales WHERE empresa_id = $1', [id]))[0].c);
    };
    const usuario = async (nombre, rol) => (await pg.sql(`INSERT INTO usuario (organizacion_id, nombre, rol, rut_encrypted, rut_hash, email_encrypted, email_hash, clave)
        VALUES ($1, $2, $3, 'x', $4, 'x', $4, 'x') RETURNING id`, [ORG, nombre, rol, `h-${nombre}`]))[0].id;
    // Azar repetible: si falla, la semilla está en el mensaje.
    const semilla = Number(process.env.QA_SEMILLA) || (Date.now() % 1e6);
    let s = semilla;
    const azar = () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
    const uno = (l) => l[Math.floor(azar() * l.length)];

    before(async () => {
        pg = await abrirPostgres({ esquema: './fixtures/esquema-bancos.sql', migraciones: [] });
        await pg.db.exec(`
            CREATE TABLE IF NOT EXISTS empresa_credenciales (empresa_id uuid PRIMARY KEY, sii_rut_encrypted text, sii_email_encrypted text,
                sii_password_encrypted text, web_password_encrypted text, updated_at timestamptz DEFAULT now());
            CREATE TABLE IF NOT EXISTS f29_evento (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), declaracion_id uuid, organizacion_id uuid, tipo varchar(20),
                estado_desde varchar(14), estado_hasta varchar(14), motivo text, detalle jsonb, usuario_id uuid, usuario_nombre varchar(200), created_at timestamptz DEFAULT now());`);
        ({ encrypt } = await import('../../src/utils/crypto.js'));
        const app = express();
        app.use(express.json());
        app.use((req, _res, next) => { req.user = quien; next(); });
        app.use('/api/contabilidad', (await import('../../src/routes/contabilidadPanel.routes.js')).default);
        servidor = app.listen(0, '127.0.0.1'); await new Promise((ok) => { servidor.once('listening', ok); });
        base = `http://127.0.0.1:${servidor.address().port}/api/contabilidad`;
        ADMIN.usuarioId = await usuario('Matías', 'Administrador');

        await empresa('FIRMA', { principal: true, cartera: false });
        for (const n of ['UNO', 'DOS', 'TRES']) await empresa(n);
        await empresa('SIN CLAVE', { clave: null });
        await empresa('SIN RUT', { rut: null });
        await empresa('INACTIVA', { activa: false });
        await empresa('FUERA', { cartera: false });
        await empresa('AJENA', { org: OTRA_ORG });
    });
    after(async () => { servidor?.close(); await pg?.cerrar(); });

    const RANGOS = [['2025-01-01', new Date().toLocaleDateString('sv-SE')], ['2026-11-01', '2026-11-30'], ['2026-11-05', '2026-11-20'], ['2026-10-01', '2026-11-15'], ['2026-02-01', '2026-02-28']];

    test(`I · las cifras son las mismas que las de la pantalla de cada empresa (documentos al azar, semilla ${semilla})`, async () => {
        const docs = []; let folio = 1;
        const ruts = ['76.111.111-1', '76222222-K', '77333333-k', '9.444.444-4'];
        for (let i = 0; i < 700; i++) {
            const emp = uno(['FIRMA', 'UNO', 'DOS', 'TRES', 'TRES', 'AJENA']);
            const clase = uno(['ventas', 'compras']);
            const mes = uno(['2024-12', '2026-01', '2026-02', '2026-09', '2026-10', '2026-11', '2026-12']);
            const fecha = azar() < 0.03 && emp !== 'FIRMA' ? null : `${mes}-${String(1 + Math.floor(azar() * 28)).padStart(2, '0')}T${uno(['00:00:00', '03:00:00', '15:30:00'])}Z`;
            const [a, m] = mes.split('-').map(Number);
            const sig = m === 12 ? `${a + 1}-01` : `${a}-${String(m + 1).padStart(2, '0')}`;
            const neto = Math.floor(azar() * 900000);
            const tipo = uno([33, 33, 33, 34, 39, 56, 61, 110]);
            docs.push({ emp, clase, folio: azar() < 0.2 && folio > 5 ? folio - 3 : folio++, tipo_dte: tipo, fecha,
                periodo: emp === 'FIRMA' ? null : azar() < 0.15 ? null : azar() < 0.25 ? sig : mes,
                monto_neto: neto, monto_iva: [34, 110].includes(tipo) || azar() < 0.2 ? 0 : Math.round(neto * 0.19), rut: uno(ruts) });
        }
        for (const d of docs) {
            const firma = d.emp === 'FIRMA';
            const tabla = `documentos_${d.clase === 'ventas' ? 'emitidos' : 'recibidos'}${firma ? '' : '_empresa'}`;
            const rut = d.clase === 'ventas' ? 'rut_cliente' : 'rut_proveedor';
            const dueno = firma && azar() < 0.5 ? null : E[d.emp]; // los libros de la firma tienen filas sin empresa
            const r = await pg.sql(`INSERT INTO ${tabla} (id, empresa_id, ${rut}, tipo_dte, folio, monto_neto, monto_iva, monto_total, fecha_emision${firma ? '' : ', periodo_tributario'})
                VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7, $8${firma ? '' : ', $9'}) ON CONFLICT DO NOTHING RETURNING id`,
            [dueno, d.rut, d.tipo_dte, d.folio, d.monto_neto, d.monto_iva, d.monto_neto + d.monto_iva, d.fecha, ...(firma ? [] : [d.periodo && `${d.periodo}-01`])]);
            d.guardado = r.length > 0;
            // Un tercio queda contabilizado, con el RUT escrito de otra forma; y algunos comprobantes son de OTRO documento.
            if (d.guardado && azar() < 0.4) {
                const c = { clase: d.clase === 'ventas' ? 'venta' : 'compra', tipo: azar() < 0.1 ? 33 : d.tipo_dte, folio: d.folio, rut: azar() < 0.1 ? '1-9' : d.rut.replace(/\./g, '').toUpperCase() };
                await pg.sql(`INSERT INTO comprobantes (id, empresa_id, fecha, tipo, glosa, estado, folio, tipo_dte, rut_contraparte, clase) VALUES (gen_random_uuid(), $1, '2026-11-30', 'TRASPASO', 'x', 'Contabilizado', $2, $3, $4, $5) ON CONFLICT DO NOTHING`,
                    [E[d.emp], c.folio, c.tipo, c.rut, c.clase]);
            }
        }
        for (const [desde, hasta] of RANGOS) {
            const p = await pide('GET', `/panel?desde=${desde}&hasta=${hasta}`);
            assert.equal(p.s, 200);
            const porMes = {};
            for (const nombre of ['FIRMA', 'UNO', 'DOS', 'TRES']) {
                const comp = await pg.sql('SELECT clase, tipo_dte, folio, rut_contraparte FROM comprobantes WHERE empresa_id = $1 AND folio IS NOT NULL', [E[nombre]]);
                const hechos = new Set(comp.map(claveDeComprobante));
                const e = { docsVentas: 0, docsCompras: 0, montoVentas: 0, montoCompras: 0, contabilizados: 0, pendientes: 0, montoPendiente: 0, notasPendientes: 0 };
                for (const d of docs.filter((x) => x.guardado && x.emp === nombre)) {
                    const doc = { tipo_dte: d.tipo_dte, folio: d.folio, fecha_emision: d.fecha, periodo_tributario: d.periodo, monto_neto: d.monto_neto, monto_iva: d.monto_iva, monto_total: d.monto_neto + d.monto_iva,
                        [d.clase === 'ventas' ? 'rut_cliente' : 'rut_proveedor']: d.rut };
                    if (!documentoEnRango(doc, desde, hasta)) continue;
                    const total = (esNotaCredito(d.tipo_dte) ? -1 : 1) * calcularMontos(doc).total;
                    const [n, m] = d.clase === 'ventas' ? ['docsVentas', 'montoVentas'] : ['docsCompras', 'montoCompras'];
                    e[n]++; e[m] += total;
                    const mes = porMes[mesSii(doc)] ??= { docs: 0, pendientes: 0 };
                    mes.docs++;
                    if (hechos.has(claveDeDocumento(doc, d.clase))) e.contabilizados++;
                    else { e.pendientes++; mes.pendientes++; e.montoPendiente += total; if (esNota(d.tipo_dte)) e.notasPendientes++; }
                }
                const f = p.empresas.find((x) => x.empresaId === E[nombre]);
                for (const k of Object.keys(e)) assert.equal(Math.round(f[k]), Math.round(e[k]), `${nombre} · ${k} · ${desde} a ${hasta} · semilla ${semilla}`);
            }
            assert.deepEqual(Object.fromEntries(p.meses.map((m) => [m.periodo, { docs: m.ventas + m.compras, pendientes: m.pendientes }])), porMes);
            assert.equal(p.totales.docs, p.empresas.reduce((t, f) => t + f.docs, 0));
        }
    });

    test('P · honorarios (sin las anuladas) y gastos menores por revisar', async () => {
        for (const [folio, anulada] of [[1, false], [2, false], [3, true]]) {
            await pg.sql(`INSERT INTO honorario_recibido (organizacion_id, empresa_id, fecha, folio, rut_prestador, nombre_prestador, monto_bruto, tasa_retencion, monto_retencion, monto_liquido, anulada)
                VALUES ($1, $2, '2026-11-10', $3, '1-9', 'X', 100000, 14.5, 14500, 85500, $4)`, [ORG, E.UNO, folio, anulada]);
        }
        const f = (await pide('GET', '/panel?desde=2026-11-01&hasta=2026-11-30')).empresas.find((x) => x.empresaId === E.UNO);
        assert.deepEqual([f.honorarios, f.honorariosPendientes, f.montoHonorarios], [2, 2, 200000]);
    });

    test('C · solo las empresas de la firma y vigentes; nunca una de otra organización', async () => {
        const p = await pide('GET', '/panel?desde=2026-01-01&hasta=2026-12-31');
        assert.deepEqual(p.empresas.map((e) => e.razonSocial).sort(), ['DOS', 'FIRMA', 'SIN CLAVE', 'SIN RUT', 'TRES', 'UNO']);
        const otra = await pide('GET', '/panel?desde=2026-01-01&hasta=2026-12-31', null, { ...ADMIN, organizacionId: OTRA_ORG });
        assert.deepEqual(otra.empresas.map((e) => e.razonSocial), ['AJENA']);
        assert.doesNotMatch(JSON.stringify(p), /web_password|tieneClave|"c"/, 'la clave no viaja');
    });

    test('C · quién lo ve: el cliente nunca; el consultor que no tiene sus empresas asignadas tampoco', async () => {
        for (const como of [{ ...ADMIN, rol: 'Cliente' }, { ...ADMIN, rol: 'Consultor' }]) {
            assert.equal((await pide('GET', '/panel?desde=2026-01-01&hasta=2026-12-31', null, como)).s, 403);
            assert.equal((await pide('GET', '/registro', null, como)).s, 403);
        }
        assert.equal((await pide('GET', '/panel?desde=2026-12-31&hasta=2026-01-01')).s, 400);
        assert.equal((await pide('GET', '/panel?desde=ayer&hasta=hoy')).s, 400);
        assert.equal((await pide('GET', "/registro?empresaId=1'%20OR%201=1")).s, 400);
    });

    test('P · quien ve solo sus empresas recibe solo esas, y no puede extraer', async () => {
        const id = await usuario('Vale', 'Consultor');
        await pg.sql('INSERT INTO audita (usuario_id, empresa_id) VALUES ($1, $2)', [id, E.DOS]);
        const vale = { nombre: 'Vale', rol: 'Consultor', organizacionId: ORG, usuarioId: id, veSoloEmpresasAsignadas: true };
        const p = await pide('GET', '/panel?desde=2026-01-01&hasta=2026-12-31', null, vale);
        assert.deepEqual(p.empresas.map((e) => e.razonSocial), ['DOS']);
        assert.equal((await pide('POST', '/extraer-todas', { anioDesde: 2026, mesDesde: 11 }, vale)).s, 403);
        assert.equal((await pide('POST', '/extraer-todas/detener', null, vale)).s, 403);
    });

    test('C · extraer todas: rango malo, más de 12 meses o empresas inventadas → 400 y no queda tomado el turno', async () => {
        const { estadoSincronizacion } = await import('../../src/utils/estadoSincronizacion.js');
        const malos = [
            { anioDesde: 2025, mesDesde: 1, anioHasta: 2026, mesHasta: 1 },
            { anioDesde: 2026, mesDesde: 11, anioHasta: 2026, mesHasta: 10 },
            { anioDesde: 2026, mesDesde: 11, anioHasta: 2026, mesHasta: 11, empresaIds: [] },
            { anioDesde: 2026, mesDesde: 11, anioHasta: 2026, mesHasta: 11, empresaIds: ['x'] },
            { anioDesde: 2026, mesDesde: 11, anioHasta: 2026, mesHasta: 11, empresaIds: [E.AJENA] },
        ];
        for (const cuerpo of malos) assert.equal((await pide('POST', '/extraer-todas', cuerpo)).s, 400, JSON.stringify(cuerpo));
        assert.equal(estadoSincronizacion.activo, false);
        assert.equal(MESES_MAXIMO_TODAS, 12);
    });

    test('C · si ya hay una extracción andando → 409, sin empezar otra', async () => {
        const { comenzarSincronizacion, terminarSincronizacion } = await import('../../src/utils/estadoSincronizacion.js');
        comenzarSincronizacion('Víctor');
        const r = await pide('POST', '/extraer-todas', { anioDesde: 2026, mesDesde: 11, anioHasta: 2026, mesHasta: 11, empresaIds: [E['SIN CLAVE']] });
        assert.equal(r.s, 409); assert.match(r.message, /Víctor/);
        terminarSincronizacion(true, 'listo');
        assert.equal((await pide('POST', '/extraer-todas/detener')).s, 409, 'nada que detener');
    });

    test('I · extraer todas con empresas sin clave: termina, dice cuáles, suelta el turno y deja UN aviso', async () => {
        const r = await pide('POST', '/extraer-todas', { anioDesde: 2026, mesDesde: 11, anioHasta: 2026, mesHasta: 11, empresaIds: [E['SIN CLAVE'], E['SIN RUT']] });
        assert.deepEqual([r.s, r.iniciado, r.total], [200, true, 2]);
        await espera(500);
        const { lote } = await pide('GET', '/extraer-todas');
        assert.deepEqual([lote.activo, lote.terminadas, lote.conProblema, lote.desde], [false, 2, 2, '2026-11']);
        assert.deepEqual(lote.filas.map((f) => f.tipo).sort(), ['datos', 'sin_clave']);
        const { estadoSincronizacion } = await import('../../src/utils/estadoSincronizacion.js');
        assert.equal(estadoSincronizacion.activo, false);
        const b = await pg.sql(`SELECT accion FROM bitacora_sistema WHERE accion LIKE 'extraer_todas%' ORDER BY accion`);
        assert.deepEqual(b.map((x) => x.accion), ['extraer_todas', 'extraer_todas_fin']);
        assert.equal((await pg.sql(`SELECT 1 FROM notificacion WHERE tipo = 'extraccion_todas'`)).length, 1);
        assert.equal((await pide('GET', '/extraer-todas', null, { ...ADMIN, organizacionId: OTRA_ORG })).lote, null, 'otra organización no lo ve');
    });

    test('C · la empresa propia no se extrae: ni sola, ni en el lote, ni agregada', async () => {
        await pg.sql(`INSERT INTO empresa_credenciales (empresa_id, web_password_encrypted) VALUES ($1, $2) ON CONFLICT (empresa_id) DO UPDATE SET web_password_encrypted = $2`, [E.FIRMA, encrypt('c')]);
        const mes = { anioDesde: 2026, mesDesde: 11, anioHasta: 2026, mesHasta: 11 };
        const r = await pide('POST', '/extraer-todas', { ...mes, empresaIds: [E.FIRMA] });
        assert.equal(r.s, 400); assert.match(r.message, /nuestra empresa/i);
        const { iniciarExtraccionSii } = await import('../../src/controllers/extraccionSii.controllers.js');
        let salida; const res = { status(c) { this.c = c; return this; }, json(d) { salida = { s: this.c || 200, ...d }; return this; } };
        await iniciarExtraccionSii({ user: ADMIN, body: { ...mes, empresaId: E.FIRMA } }, res);
        assert.equal(salida.s, 400); assert.match(salida.message, /Facturación › Historial/);
        const { progresoManual } = await import('../../src/utils/progresoExtraccionManual.js');
        assert.equal([...progresoManual.keys()].some((k) => k.includes(E.FIRMA)), false, 'no queda marcada como en curso');
        const f = (await pide('GET', '/panel?desde=2026-11-01&hasta=2026-11-30')).empresas.find((e) => e.esPrincipal);
        assert.equal(f.situacion, 'propia'); assert.ok(f.docs > 0, 'sus cifras siguen en el panel');
    });

    test('C · agregar a la extracción: sin lote → 409, sin permiso → 403, dato malo → 400', async () => {
        assert.equal((await pide('POST', '/extraer-todas/agregar', { empresaId: E.UNO })).s, 409);
        assert.equal((await pide('POST', '/extraer-todas/agregar', { empresaId: 'x' })).s, 400);
        assert.equal((await pide('POST', '/extraer-todas/agregar', { empresaId: E.UNO }, { ...ADMIN, rol: 'Consultor' })).s, 403);
    });

    test('I · un lote que se cortó se ofrece retomar, solo con las que faltan', async () => {
        const { leerCorte } = await import('../../src/services/contabilidadPanel.js');
        assert.equal(await leerCorte(ORG), null, 'el de recién terminó');
        const anotar = (accion, hace, detalle, id = null) => pg.sql(`INSERT INTO bitacora_sistema (organizacion_id, usuario_nombre, modulo, accion, entidad, entidad_id, detalle, created_at)
            VALUES ($1, 'Matías', 'contabilidad', $2, 'empresa', $3, $4, now() + interval '1 second' - $5::interval)`, [ORG, accion, id, JSON.stringify(detalle), hace]);
        await pg.sql(`UPDATE bitacora_sistema SET created_at = now() - interval '5 days' WHERE accion LIKE 'extraer_todas%'`);
        await anotar('extraer_todas', '2 hours', { desde: '2026-10', hasta: '2026-11', empresas: [E.UNO, E.DOS, E.TRES] });
        await anotar('extraer_sii', '90 minutes', { lote: true, desde: '2026-10', hasta: '2026-11' }, E.UNO);
        const c = await leerCorte(ORG);
        assert.deepEqual([c.desde, c.hasta, c.total, c.usuario], ['2026-10', '2026-11', 3, 'Matías']);
        assert.deepEqual([...c.faltan].sort(), [E.DOS, E.TRES].sort());
        assert.equal(await leerCorte(OTRA_ORG), null);
        await anotar('extraer_sii', '5 minutes', { lote: true }, E.DOS);
        assert.equal(await leerCorte(ORG), null, 'terminó una hace poco: sigue viva');
        await pg.sql(`UPDATE bitacora_sistema SET created_at = now() - interval '80 minutes' WHERE accion = 'extraer_sii' AND entidad_id = $1`, [E.DOS]);
        await anotar('extraer_todas_fin', '70 minutes', {});
        assert.equal(await leerCorte(ORG), null, 'terminó');
        await pg.sql(`DELETE FROM bitacora_sistema WHERE accion = 'extraer_sii' OR accion LIKE 'extraer_todas%'`); // desechable: las pruebas que siguen parten limpias
    });

    test('I · el registro: cada extracción con quién, cuándo, meses y motivo, y la situación del panel sale de ahí', async () => {
        const { registrarExtraccion } = await import('../../src/controllers/extraccionSii.controllers.js');
        const usuario = { user: ADMIN };
        const r = { desde: '2026-11', hasta: '2026-11', meses: [{ periodo: '2026-11' }], compras: 3, ventas: 1, honorarios: { nuevas: 2 } };
        await registrarExtraccion(usuario, { empresaId: E.UNO, razonSocial: 'UNO', resultado: { ...r, ok: true }, lote: true });
        await registrarExtraccion(usuario, { empresaId: E.DOS, razonSocial: 'DOS', resultado: { ...r, ok: false, meses: [], falla: 'clave', error: 'El SII rechazó el RUT o la clave de la empresa.' }, huella: (await huellaDe(E.DOS)) });
        await registrarExtraccion(usuario, { empresaId: E.TRES, razonSocial: 'TRES', resultado: { ...r, ok: true, honorarios: { nuevas: 0, error: 'el SII no respondió' } } });
        const { registro } = await pide('GET', '/registro');
        const de = (n) => registro.find((x) => x.razonSocial === n);
        assert.deepEqual([de('UNO').resultado, de('UNO').origen, de('UNO').usuario, de('UNO').compras, de('UNO').honorarios], ['ok', 'todas', 'Matías', 3, 2]);
        assert.deepEqual([de('DOS').resultado, de('DOS').tipo, de('DOS').origen], ['error', 'clave', 'contabilidad']); assert.match(de('DOS').motivo, /rechazó/);
        assert.equal(de('TRES').resultado, 'parcial'); assert.match(de('TRES').motivo, /honorarios/);
        assert.deepEqual((await pide('GET', '/registro?ver=fallas')).registro.map((x) => x.razonSocial).sort(), ['DOS', 'TRES']);
        assert.deepEqual((await pide('GET', '/registro?buscar=un')).registro.map((x) => x.razonSocial), ['UNO']);
        assert.equal((await pide('GET', '/registro', null, { ...ADMIN, organizacionId: OTRA_ORG })).registro.length, 0);
        const p = await pide('GET', '/panel?desde=2026-11-01&hasta=2026-11-30');
        const sit = Object.fromEntries(p.empresas.map((e) => [e.razonSocial, e.situacion]));
        assert.deepEqual(sit, { FIRMA: 'propia', UNO: 'al_dia', DOS: 'clave', TRES: 'incompleta', 'SIN CLAVE': 'sin_clave', 'SIN RUT': 'datos' });
    });

    test('C · la clave rechazada no entra al lote, aunque la pantalla la pida; guardar Previred no la reactiva', async () => {
        const mes = { anioDesde: 2026, mesDesde: 11, anioHasta: 2026, mesHasta: 11 };
        await pg.sql('UPDATE empresa_credenciales SET updated_at = now() WHERE empresa_id = $1', [E.DOS]); // lo que hace Previred
        const p = await pide('GET', '/panel?desde=2026-11-01&hasta=2026-11-30');
        assert.equal(p.empresas.find((e) => e.razonSocial === 'DOS').situacion, 'clave');
        assert.doesNotMatch(JSON.stringify(p), /huella/, 'la huella se queda en el servidor');
        const r = await pide('POST', '/extraer-todas', { ...mes, empresaIds: [E.DOS] });
        assert.equal(r.s, 400); assert.match(r.message, /bloquea la cuenta/);
        const junto = await pide('POST', '/extraer-todas', { ...mes, empresaIds: [E.DOS, E.FIRMA, E['SIN CLAVE']] });
        assert.deepEqual([junto.s, junto.total], [200, 1]);
        await espera(400);
        assert.deepEqual((await pide('GET', '/extraer-todas')).lote.filas.map((f) => f.razonSocial), ['SIN CLAVE']);
    });

    test('I · cambiar la clave desde Contabilidad: queda quién y dónde, nunca la clave, y la empresa pasa a «clave nueva»', async () => {
        const { guardarClaveSiiF29 } = await import('../../src/controllers/iva.controllers.js');
        let salida;
        const res = { status(c) { this.c = c; return this; }, json(d) { salida = { s: this.c || 200, ...d }; return this; } };
        await guardarClaveSiiF29({ user: ADMIN, params: { empresaId: E.DOS }, body: { clave: 'Secreta-2026', origen: 'contabilidad' }, headers: {} }, res);
        assert.equal(salida.success, true, salida.message);
        const { registro } = await pide('GET', '/registro?ver=claves');
        assert.equal(registro.length, 1);
        assert.match(registro[0].motivo, /desde Contabilidad/); assert.equal(registro[0].usuario, 'Matías');
        assert.doesNotMatch(JSON.stringify(await pg.sql('SELECT * FROM bitacora_sistema')), /Secreta/);
        const p = await pide('GET', '/panel?desde=2026-11-01&hasta=2026-11-30');
        assert.equal(p.empresas.find((e) => e.razonSocial === 'DOS').situacion, 'clave_nueva');
    });

    test('P · lo que se extrajo desde el F29 también cuenta, y no sale repetido', async () => {
        const [{ id: decl }] = await pg.sql(`INSERT INTO f29_declaracion (organizacion_id, empresa_id, periodo) VALUES ($1, $2, '2026-10-01') RETURNING id`, [ORG, E.FIRMA]);
        await pg.sql(`INSERT INTO f29_evento (declaracion_id, organizacion_id, tipo, detalle, usuario_nombre) VALUES ($1, $2, 'extraccion', '{"compras": 4}', 'Vale')`, [decl, ORG]);
        const [{ id: d2 }] = await pg.sql(`INSERT INTO f29_declaracion (organizacion_id, empresa_id, periodo) VALUES ($1, $2, '2026-11-01') RETURNING id`, [ORG, E.UNO]);
        await pg.sql(`INSERT INTO f29_evento (declaracion_id, organizacion_id, tipo, detalle, usuario_nombre) VALUES ($1, $2, 'extraccion', '{"origen": "contabilidad", "compras": 3}', 'Matías')`, [d2, ORG]);
        const [{ id: d3 }] = await pg.sql(`INSERT INTO f29_declaracion (organizacion_id, empresa_id, periodo) VALUES ($1, $2, '2026-10-01') RETURNING id`, [ORG, E.TRES]);
        await pg.sql(`INSERT INTO f29_evento (declaracion_id, organizacion_id, tipo, detalle, usuario_nombre, created_at) VALUES ($1, $2, 'extraccion', '{"compras": 9, "avisos": ["Compra 10/2026: el SII declara 12 documento(s) y se trajeron 9."]}', 'Vale', now() - interval '1 day')`, [d3, ORG]);
        const { registro } = await pide('GET', '/registro');
        const t = registro.find((x) => x.razonSocial === 'TRES' && x.origen === 'f29');
        assert.deepEqual([t.resultado, t.tipo], ['parcial', 'incompleta'], 'lo que no cuadró en el F29 también se ve'); assert.match(t.motivo, /declara 12/);
        assert.deepEqual(registro.filter((x) => x.razonSocial === 'FIRMA').map((x) => [x.origen, x.desde, x.compras]), [['f29', '2026-10', 4]]);
        assert.equal(registro.filter((x) => x.razonSocial === 'UNO').length, 1, 'la copia del F29 no se cuenta de nuevo');
    });
});

// ── 4. La pantalla ─────────────────────────────────────────────────────────
describe('La pantalla', () => {
    const CON_BOTON = ['MovimientosContables', 'HonorariosRecibidos', 'DashboardContabilidad', 'PanelTodasLasEmpresas'].map((n) => `src/components/contabilidad/${n}.jsx`);
    test('P · el MISMO botón «Extraer del SII» en Compras, Ventas, Honorarios y los dos dashboards', () => {
        for (const f of CON_BOTON) {
            const src = leer(f);
            assert.match(src, /<BotonExtraerSii/, f);
            assert.doesNotMatch(src, /<DownloadCloud[^>]*\/> *Extraer del SII/, `${f} volvió a tener su propio botón`);
            assert.match(src, /<SyncSIIModal/, f);
        }
    });
    test('P · un solo motor: el botón de una empresa y el de todas usan la misma extracción', () => {
        assert.match(leer('src/controllers/contabilidadPanel.controllers.js'), /extraerEmpresaCompleta\(/);
        assert.match(leer('src/controllers/extraccionSii.controllers.js'), /await extraerEmpresaCompleta\(/);
    });
    test('C · con «Todas» solo se abre el dashboard; las secciones que escriben asientos siguen pidiendo empresa', () => {
        const src = leer('src/components/Contabilidad.jsx');
        assert.match(src, /if \(!empresaId\) \{[\s\S]{0,200}sub !== 'dashboard'[\s\S]{0,80}<PideEmpresa/);
        const panel = leer('src/components/contabilidad/PanelTodasLasEmpresas.jsx');
        assert.doesNotMatch(panel, /accountingService|contabilizarHonorarios|\/accounting\//, 'el panel no escribe asientos');
    });
    test('P · la clave se puede escribir donde falló: una empresa, todas y «Claves y problemas», con el mismo campo', () => {
        for (const f of ['modals/SyncSIIModal', 'modals/ExtraerTodasModal', 'PanelTodasLasEmpresas']) assert.match(leer(`src/components/contabilidad/${f}.jsx`), /<CampoClaveSii/, f);
        const campo = leer('src/components/contabilidad/CampoClaveSii.jsx');
        assert.match(campo, /guardarClaveSiiApi\(sid, empresaId/); assert.match(campo, /WebkitTextSecurity: 'disc'/);
        assert.doesNotMatch(campo, /type="password"|type=\{/, 'con type=password el navegador ofrece guardar la clave del cliente');
    });
    test('C · la clave no se muestra ni se guarda en el navegador', () => {
        for (const f of [...CON_BOTON, 'src/components/declaraciones/ClavesSii.jsx', 'src/components/contabilidad/CampoClaveSii.jsx']) assert.doesNotMatch(leer(f), /localStorage[^\n]*clave/i, f);
    });
});
