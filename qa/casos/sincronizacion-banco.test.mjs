// ============================================================================
// CARTOLA BCI: CLAVE DEL .env Y DESCARGA CADA 3 HORAS · 04-12-2026
// ----------------------------------------------------------------------------
// Felipe: «extraer toda la info, cada 1 de cada mes y con un botón; las claves
// están en el env». La cartola de la oficina llegaba al 29-05-2026 porque la
// cuenta no tenía la clave guardada y nadie corría el robot.
//
// Todo con dependencias falsas: ni el banco ni la base se tocan.
// P = a favor · C = en contra.
// ============================================================================
import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import cron from 'node-cron';
import { credencialesBancoDelEnv, usaClaveDelEnv } from '../../src/utils/credencialesBanco.js';
import {
    pasadaBanco, motivoDeSalto, olvidarFallas, automaticoEncendido, diaChile, HORARIO,
} from '../../src/utils/sincronizacionBanco.js';
import { fusionarCartola, EN_LINEA } from '../../src/lib/cartola.js';
import { leerMovimientosEnCurso } from '../../src/components/bancos/scripts/bci_scraper.mjs';

const ORG = 'e5815fad-7ecb-4903-a28c-0c2188583e24';
const OTRA = '11111111-2222-3333-4444-555555555555';
const ENV = { BANCO_RUT: '12345678', BANCO_DV: 'k', BANCO_PASS: 'secreta' };
const cuentaOficina = { id: 'c1', banco: 'BCI', organizacion_id: ORG, empresa_id: 'e1', es_principal: true };
const deps = { env: ENV, organizacion: async () => ORG, cuentaDeLaOficina: async () => 'c1' };

describe('Credenciales del .env', () => {
    test('P · arma RUT-DV con la clave', () => {
        assert.deepEqual(credencialesBancoDelEnv(ENV), { usuario: '12345678-K', clave: 'secreta' });
    });
    test('C · si falta algo, no hay credenciales', () => {
        assert.equal(credencialesBancoDelEnv({ BANCO_RUT: '1', BANCO_DV: '9' }), null);
        assert.equal(credencialesBancoDelEnv({}), null);
    });
});

describe('A quién se le presta la clave del .env', () => {
    test('P · la cuenta BCI de la empresa principal de la organización del sistema', async () => {
        assert.equal(await usaClaveDelEnv(cuentaOficina, deps), true);
    });
    test('C · otra organización no la recibe aunque sea su principal', async () => {
        assert.equal(await usaClaveDelEnv({ ...cuentaOficina, organizacion_id: OTRA }, deps), false);
    });
    test('C · una empresa cliente (no principal) no la recibe', async () => {
        assert.equal(await usaClaveDelEnv({ ...cuentaOficina, es_principal: false }, deps), false);
    });
    test('C · otro banco no la recibe', async () => {
        assert.equal(await usaClaveDelEnv({ ...cuentaOficina, banco: 'SANTANDER' }, deps), false);
    });
    test('C · con conexión guardada manda la guardada', async () => {
        assert.equal(await usaClaveDelEnv({ ...cuentaOficina, usuario_encrypted: 'x', clave_encrypted: 'y' }, deps), false);
    });
    test('C · sin saber la organización del sistema, no se presta', async () => {
        assert.equal(await usaClaveDelEnv(cuentaOficina, { ...deps, organizacion: async () => null }), false);
    });
    test('C · sin claves en el .env, no', async () => {
        assert.equal(await usaClaveDelEnv(cuentaOficina, { ...deps, env: {} }), false);
    });
    test('C · otra cuenta BCI de la misma empresa principal (ej. la de QA) no la recibe', async () => {
        assert.equal(await usaClaveDelEnv({ ...cuentaOficina, id: 'c-qa' }, deps), false);
    });
    test('P · BANCO_CUENTA_ID elige la cuenta', async () => {
        const env = { ...ENV, BANCO_CUENTA_ID: 'c-qa' };
        assert.equal(await usaClaveDelEnv({ ...cuentaOficina, id: 'c-qa' }, { ...deps, env }), true);
        assert.equal(await usaClaveDelEnv(cuentaOficina, { ...deps, env }), false);
    });
    test('P · si no viene es_principal, lo consulta', async () => {
        const { es_principal, ...sin } = cuentaOficina;
        assert.equal(await usaClaveDelEnv(sin, { ...deps, esPrincipal: async (id) => id === 'e1' }), true);
        assert.equal(await usaClaveDelEnv(sin, { ...deps, esPrincipal: async () => false }), false);
    });
});

describe('El horario', () => {
    test('P · cada 3 horas de 08 a 23, y de noche se detiene', () => {
        assert.equal(HORARIO, '0 8,11,14,17,20,23 * * *');
        assert.ok(cron.validate(HORARIO));
    });
    test('P · en producción se prende solo; en el computador, solo con BANCO_AUTO=1', () => {
        assert.equal(automaticoEncendido({ NODE_ENV: 'production' }), true);
        assert.equal(automaticoEncendido({ RAILWAY_ENVIRONMENT_NAME: 'production' }), true);
        assert.equal(automaticoEncendido({ RAILWAY_ENVIRONMENT_NAME: 'production', BANCO_AUTO: '0' }), false);
        assert.equal(automaticoEncendido({}), false);
        assert.equal(automaticoEncendido({ BANCO_AUTO: '1' }), true);
        assert.equal(automaticoEncendido({ NODE_ENV: 'production', BANCO_AUTO: '0' }), false);
    });
    test('P · el día se mide en hora de Chile', () => {
        // 1 de diciembre 02:00 UTC = 30 de noviembre 23:00 en Chile (verano, -3).
        assert.equal(diaChile('2026-12-01T02:00:00Z'), '2026-11-30');
        assert.equal(diaChile('2026-12-01T10:00:00Z'), '2026-12-01');
    });
});

describe('Cuándo NO entra al banco', () => {
    const ahora = new Date('2026-12-04T14:00:00Z');
    const cuenta = (ultimo_resultado, ultima_sincronizacion = '2026-12-04T11:00:00Z') => ({ id: 'x', ultimo_resultado, ultima_sincronizacion });
    test('P · tres horas después de la anterior, entra', () => assert.equal(motivoDeSalto(cuenta('Automático: 4 nuevo(s)'), ahora), null));
    test('P · cuenta nunca descargada, entra', () => assert.equal(motivoDeSalto({ id: 'x' }, ahora), null));
    test('C · actualizada a mano hace 20 minutos, se salta', () => {
        assert.match(motivoDeSalto(cuenta('Robot: 2 nuevo(s)', '2026-12-04T13:40:00Z'), ahora), /recién/);
    });
    test('P · un Excel recién subido no frena al robot', () => {
        assert.equal(motivoDeSalto(cuenta('Cartola Excel: 2 nuevo(s)', '2026-12-04T13:40:00Z'), ahora), null);
    });
    test('C · con la clave rechazada no insiste nunca (se bloquearía)', () => {
        assert.match(motivoDeSalto(cuenta('Error: El banco rechazó el ingreso. Revisa…', '2026-11-20T11:00:00Z'), ahora), /clave/);
    });
    test('P · una falla suelta se reintenta; con dos seguidas espera al día siguiente', () => {
        const c = cuenta('Error: El robot no pudo completar la descarga…');
        assert.equal(motivoDeSalto(c, ahora, 1), null);
        assert.match(motivoDeSalto(c, ahora, 2), /mañana/);
        assert.equal(motivoDeSalto(c, new Date('2026-12-05T11:00:00Z'), 2), null);
    });
});

describe('El mes en curso («Movimientos desde Última Cartola»)', () => {
    const fila = (f, g, doc, cargo, abono) => `<tr class="cebra"><td align="center">${f} &nbsp;</td><td align="left">${g}</td>
        <td align="center"><div name="div_${doc}" id="div_${doc}"></div><script>imprimeSerial('${doc}', '${f}', '${g}', '1')</script></td>
        <td align="right">${cargo}</td><!--abono--><td align="right">${abono}</td><!--abono--></tr>`;
    const html = (filas, contable) => `<table><tr><td>Saldo Contable</td><td>$${contable}</td></tr>
        <tr><td>Fecha Última Cartola</td><td>30/11/2026</td></tr><tr><td>Folio Última Cartola</td><td>00022</td></tr>
        <tr><td>Saldo Última Cartola</td><td>$412.059</td></tr></table>
        <table><tr><td>Fecha</td><td>Descripción</td><td>Serial Documento</td><td>Cargo ($)</td><td>Abono ($)</td></tr>${filas}</table>`;
    const pagina = html(fila('01/12/2026', 'TRANSFER DE FLOW SPA', '000049334949', '', '34.344')
        + fila('01/12/2026', 'CARGO POR TRANSF DE FONDOS AUTOSERVICIO', '092903480900', '-400.000', ''), '46.403');

    test('P · lee cargo, abono, documento y calcula el saldo', () => {
        const r = leerMovimientosEnCurso(pagina);
        assert.equal(r.cierre, '2026-11-30');
        assert.equal(r.cuadra, true);
        assert.deepEqual(r.movimientos.map((m) => [m.fecha, m.documento, m.cargo, m.abono, m.saldo]),
            [['01-12-2026', '49334949', 0, 34344, 446403], ['01-12-2026', '92903480900', 400000, 0, 46403]]);
    });
    test('C · el código 1117 del banco no queda como documento (parecería un folio)', () => {
        const r = leerMovimientosEnCurso(html(fila('04/12/2026', 'Abono Trf Desde Otro Banco en Linea', '000000001117', '', '11.900'), '423.959'));
        assert.equal(r.movimientos[0].documento, '0');
    });
    test('C · si no termina en el saldo del banco, lo dice', () => assert.equal(leerMovimientosEnCurso(html(fila('01/12/2026', 'X', '1', '', '5'), '9')).cuadra, false));
    test('P · recién cerrada la cartola: cero movimientos no es un error', () => assert.deepEqual(leerMovimientosEnCurso(html('', '412.059')).movimientos, []));
    test('C · otra pantalla del banco devuelve null', () => assert.equal(leerMovimientosEnCurso('<table><tr><td>Error 500</td></tr></table>'), null));
});

describe('Leer varias veces al día no duplica', () => {
    const m = (fecha, descripcion, documento, abono, saldo, extra = {}) => ({ fecha, descripcion, documento, cargo: 0, abono, saldo, oficina: EN_LINEA, ...extra });
    const cierre = '2026-11-30';
    const hoy = [m('2026-12-04', 'Abono Trf Desde Otro Banco en Linea', '1117', 11900, 100), m('2026-12-04', 'Abono Trf Desde Otro Banco en Linea', '1117', 35700, 200)];
    const guardados = hoy.map((x, i) => ({ ...x, id: `g${i}`, estado: i ? 'PENDIENTE' : 'CONCILIADO' }));

    test('P · la misma lectura otra vez: nada nuevo, nada que cambiar', () => {
        const r = fusionarCartola(guardados, hoy, { cierre });
        assert.deepEqual([r.nuevos.length, r.cambios.length, r.duplicados, r.sobrantes.length], [0, 0, 2, 0]);
    });
    test('P · al día siguiente llega el nombre, en otro orden: misma fila, mismo id', () => {
        const r = fusionarCartola(guardados, [
            m('2026-12-04', 'TRANSFER DE B', '2200000002', 35700, 135), m('2026-12-04', 'TRANSFER DE A', '2200000001', 11900, 147)], { cierre });
        assert.equal(r.nuevos.length, 0);
        assert.deepEqual(r.cambios.map((c) => [c.id, c.descripcion]).sort(), [['g0', 'TRANSFER DE A'], ['g1', 'TRANSFER DE B']]);
    });
    test('P · dos transferencias iguales del mismo día son dos movimientos', () => {
        const dos = [m('2026-12-01', 'TRANSFER DE ESTUDIO', '2197419266', 178500, 1), m('2026-12-01', 'TRANSFER DE ESTUDIO', '2197420562', 178500, 2)];
        assert.equal(fusionarCartola([], dos, { cierre }).nuevos.length, 2);
        assert.equal(fusionarCartola([{ ...dos[0], id: 'a' }], dos, { cierre }).nuevos.length, 1);
    });
    test('P · al cerrar la cartola las «En línea» quedan definitivas, sin repetirse', () => {
        const r = fusionarCartola(guardados, hoy.map((x, i) => ({ ...x, saldo: x.saldo + 7, oficina: 'OF CENTRA', descripcion: `TRANSFER DE ${i}`, documento: `220000000${i}` })));
        assert.deepEqual([r.nuevos.length, r.cambios.length], [0, 2]);
        assert.ok(r.cambios.every((c) => c.oficina === 'OF CENTRA'));
    });
    test('P · si el banco la corre al lunes, se mueve la fecha y no se duplica', () => {
        const r = fusionarCartola([guardados[0]], [m('2026-12-07', 'TRANSFER DE A', '2200000001', 11900, 100)], { cierre });
        assert.deepEqual([r.nuevos.length, r.cambios[0].id, r.cambios[0].fecha], [0, 'g0', '2026-12-07']);
    });
    test('C · una cartola definitiva ya guardada no la toca la lectura en línea', () => {
        const oficial = { ...hoy[0], id: 'o', oficina: 'OF CENTRA', descripcion: 'TRANSFER DE A' };
        const r = fusionarCartola([oficial], [hoy[0]], { cierre });
        assert.deepEqual([r.nuevos.length, r.cambios.length], [0, 0]);
    });
    test('C · lo de antes del cierre no se mezcla con lo nuevo', () => {
        const viejo = m('2026-11-30', 'TRANSFER DE A', '1117', 11900, 100, { id: 'v' });
        assert.equal(fusionarCartola([viejo], [m('2026-12-01', 'TRANSFER DE A', '2200000001', 11900, 100)], { cierre }).nuevos.length, 1);
    });
    test('C · lo que el banco deja de mostrar se avisa, no se borra', () => {
        const r = fusionarCartola(guardados, [hoy[0]], { cierre });
        assert.deepEqual(r.sobrantes.map((x) => x.id), ['g1']);
    });
});

describe('La pasada', () => {
    beforeEach(() => olvidarFallas());
    const base = (extra = {}) => {
        const llamadas = [];
        return {
            llamadas,
            deps: {
                ahora: () => new Date('2026-12-01T10:00:00Z'),
                cuentas: async () => [
                    { id: 'bci-oficina', banco: 'BCI' },
                    { id: 'santander', banco: 'SANTANDER' },
                    { id: 'bci-sin-clave', banco: 'BCI' },
                    { id: 'bci-ya', banco: 'BCI', ultima_sincronizacion: '2026-12-01T09:30:00Z', ultimo_resultado: 'Robot: 2 nuevo(s)' },
                ],
                credenciales: async (c) => (c.id === 'bci-sin-clave' ? null : { usuario: '1-9', clave: 'x' }),
                sincronizar: async (c) => { llamadas.push(c.id); return { nuevos: 5, duplicados: 1 }; },
                ...extra,
            },
        };
    };
    test('P · descarga solo las BCI con clave; la recién actualizada se salta', async () => {
        const { deps, llamadas } = base();
        const r = await pasadaBanco(deps);
        assert.deepEqual(llamadas, ['bci-oficina']);
        assert.equal(r.nuevos, 5);
        assert.equal(r.saltadas, 1);
    });
    test('P · si una cuenta falla, sigue con las demás y nunca lanza', async () => {
        const { deps, llamadas } = base({
            cuentas: async () => [{ id: 'a', banco: 'BCI' }, { id: 'b', banco: 'BCI' }],
            sincronizar: async (c) => { llamadas.push(c.id); if (c.id === 'a') throw new Error('banco caído'); return { nuevos: 1 }; },
        });
        const r = await pasadaBanco(deps);
        assert.deepEqual(llamadas, ['a', 'b']);
        assert.equal(r.errores.length, 1);
        assert.equal(r.nuevos, 1);
    });
    test('C · si la base falla, devuelve el error sin lanzar', async () => {
        const { deps } = base({ cuentas: async () => { throw new Error('sin base'); } });
        const r = await pasadaBanco(deps);
        assert.equal(r.error, 'sin base');
    });
});

describe('Reintento y pasos del robot · 21-12-2026', () => {
    test('P · una falla del portal se reintenta; C · la clave rechazada, nunca', async () => {
        const { mereceReintento } = await import('../../src/utils/sincronizacionBanco.js');
        assert.equal(mereceReintento({ errores: [{ error: 'El banco no respondió al leer los movimientos del mes. Intenta de nuevo en unos minutos.' }] }), true);
        assert.equal(mereceReintento({ errores: [{ error: 'El banco rechazó el ingreso. Revisa el RUT y la clave guardados.' }] }), false);
        assert.equal(mereceReintento({ errores: [{ error: 'Ya hay una sincronización bancaria en curso. Espera a que termine.' }] }), false);
        for (const r of [{ errores: [] }, { omitida: 'x' }, { error: 'base caída' }, undefined]) assert.equal(mereceReintento(r), false);
    });
    test('C · la suma de los límites por paso cabe en el tope del proceso: alcanza a cerrar la sesión', async () => {
        const { readFileSync } = await import('node:fs');
        const robot = readFileSync(new URL('../../src/components/bancos/scripts/index.mjs', import.meta.url), 'utf8');
        const seg = [...robot.matchAll(/paso\('[^']+', (\d+)/g)].map((m) => Number(m[1]));
        assert.ok(seg.length >= 8, 'faltan pasos con límite');
        assert.ok(seg.reduce((a, b) => a + b, 0) <= 10 * 60, `suman ${seg.reduce((a, b) => a + b, 0)} s`);
        const ctrl = readFileSync(new URL('../../src/controllers/bancos.controllers.js', import.meta.url), 'utf8');
        const base = Number(ctrl.match(/const minutos = (\d+) \+/)[1]);
        const normal = seg.reduce((a, b) => a + b, 0);
        assert.ok((base + 1) * 60 >= normal - 150, 'el proceso se cortaría antes de cerrar');
    });
});
