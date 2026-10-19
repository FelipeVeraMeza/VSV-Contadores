// ============================================================================
// PAGOS DE FLOW, TODOS LOS DÍAS SOLOS · 19-10-2026
// ----------------------------------------------------------------------------
// Felipe: «Traer pagos de Flow debe ser diario en automático». 38 de los 40
// pagos de la bandeja venían del botón de la web, que no avisa al sistema: si
// nadie apretaba «Traer pagos de Flow», no aparecían y el cliente seguía
// figurando moroso. Ahora src/utils/sincronizacionFlow.js los trae a las 07:00
// y al arrancar, con la MISMA función del botón, sin aprobar nada.
//
// Todo con dependencias falsas: ni Flow ni la base se tocan.
// M = casos de esta mejora. P = a favor · C = en contra.
// ============================================================================
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import cron from 'node-cron';
import {
    pasadaFlow, rangoAutomatico, estadoSincronizacionFlow, DIAS_ATRAS, HORARIO,
} from '../../src/utils/sincronizacionFlow.js';
import { textoAutomatico } from '../../src/lib/bandejaPagos.js';

const leer = (ruta) => readFileSync(new URL(`../../${ruta}`, import.meta.url), 'utf8');
const ORG = 'e5815fad-7ecb-4903-a28c-0c2188583e24';

// Dependencias falsas: registran lo que se les pidió.
const falso = (extra = {}) => {
    const llamadas = { sincronizar: [], bitacora: [] };
    const deps = {
        configurado: () => true,
        organizacion: async () => ORG,
        hoy: () => '2026-10-19',
        ahora: () => new Date('2026-10-19T10:00:00Z'),
        sincronizar: async (a) => { llamadas.sincronizar.push(a); return { dias: 7, leidos: 5, nuevos: 2, pagados: 1 }; },
        bitacora: (org) => async (ev) => { llamadas.bitacora.push({ org, ev }); },
        ...extra,
    };
    return { deps, llamadas };
};

describe('M · el rango: los últimos 7 días, hasta hoy', () => {
    const casos = [
        ['2026-10-19', '2026-10-13'], ['2026-10-01', '2026-09-25'], ['2026-03-03', '2026-02-25'],
        ['2028-03-03', '2028-02-26'], ['2027-01-02', '2026-12-27'], ['2026-12-31', '2026-12-25'],
        ['2026-07-05', '2026-06-29'], ['2026-05-07', '2026-05-01'],
    ];
    casos.forEach(([hoy, desde], i) => {
        test(`M${String(i + 1).padStart(2, '0')} P · ${hoy} → desde ${desde}`, () => assert.deepEqual(rangoAutomatico(hoy), { desde, hasta: hoy }));
    });
    test('M09 P · son 7 días contando hoy', () => assert.equal(DIAS_ATRAS, 7));
    test('M10 P · cabe en el tope de 92 días de la sincronización', () => {
        const { desde, hasta } = rangoAutomatico('2026-10-19');
        const dias = Math.round((new Date(`${hasta}T12:00:00Z`) - new Date(`${desde}T12:00:00Z`)) / 864e5) + 1;
        assert.ok(dias <= 92 && dias === 7);
    });
    test('M11 C · 1 día → solo hoy', () => assert.deepEqual(rangoAutomatico('2026-10-19', 1), { desde: '2026-10-19', hasta: '2026-10-19' }));
});

describe('M · una pasada', () => {
    test('M12 P · trae de Flow con la organización de la cuenta y el rango de 7 días', async () => {
        const { deps, llamadas } = falso();
        await pasadaFlow(deps);
        assert.deepEqual(llamadas.sincronizar, [{ organizacionId: ORG, desde: '2026-10-13', hasta: '2026-10-19' }]);
    });
    test('M13 P · devuelve lo que trajo', async () => {
        const { deps } = falso();
        assert.deepEqual(await pasadaFlow(deps), { dias: 7, leidos: 5, nuevos: 2, pagados: 1 });
    });
    test('M14 P · con pagos nuevos deja huella en la bitácora, a nombre del sistema', async () => {
        const { deps, llamadas } = falso();
        await pasadaFlow(deps);
        assert.equal(llamadas.bitacora.length, 1);
        assert.equal(llamadas.bitacora[0].org, ORG);
        assert.equal(llamadas.bitacora[0].ev.accion, 'flow_sincronizar');
        assert.match(llamadas.bitacora[0].ev.descripcion, /^Automático/);
    });
    test('M15 P · con un pago recién pagado (sin nuevos) también deja huella', async () => {
        const { deps, llamadas } = falso({ sincronizar: async () => ({ dias: 7, leidos: 3, nuevos: 0, pagados: 1 }) });
        await pasadaFlow(deps);
        assert.equal(llamadas.bitacora.length, 1);
    });
    test('M16 C · sin nada nuevo NO llena la bitácora todos los días', async () => {
        const { deps, llamadas } = falso({ sincronizar: async () => ({ dias: 7, leidos: 9, nuevos: 0, pagados: 0 }) });
        await pasadaFlow(deps);
        assert.equal(llamadas.bitacora.length, 0);
    });
    test('M17 C · Flow sin configurar → no llama a nada', async () => {
        const { deps, llamadas } = falso({ configurado: () => false });
        const r = await pasadaFlow(deps);
        assert.match(r.omitida, /no está configurado/);
        assert.equal(llamadas.sincronizar.length, 0);
    });
    test('M18 C · sin organización → no trae nada (quedarían sin dueño) y lo deja anotado', async () => {
        const { deps, llamadas } = falso({ organizacion: async () => null });
        const r = await pasadaFlow(deps);
        assert.equal(r.omitida, 'Sin organización');
        assert.equal(llamadas.sincronizar.length, 0);
        assert.match(estadoSincronizacionFlow().ultima.error, /FLOW_ORGANIZACION_ID/);
    });
    test('M19 C · Flow falla → no lanza, devuelve el error y lo anota', async () => {
        const { deps } = falso({ sincronizar: async () => { throw new Error('Flow respondió 500'); } });
        const r = await pasadaFlow(deps);
        assert.equal(r.error, 'Flow respondió 500');
        assert.equal(estadoSincronizacionFlow().ultima.error, 'Flow respondió 500');
    });
    test('M20 C · la base falla al buscar la organización → no lanza', async () => {
        const { deps } = falso({ organizacion: async () => { throw new Error('sin conexión'); } });
        assert.equal((await pasadaFlow(deps)).error, 'sin conexión');
    });
    test('M21 C · la bitácora falla → no lanza y la pasada cuenta como hecha (los pagos ya se guardaron)', async () => {
        const { deps } = falso({ bitacora: () => async () => { throw new Error('bitácora caída'); } });
        const r = await pasadaFlow(deps);
        assert.equal(r.nuevos, 2);
        assert.equal(estadoSincronizacionFlow().ultima.error, null);
    });
    test('M22 C · dos pasadas a la vez → la segunda no corre', async () => {
        let soltar;
        const lenta = new Promise((ok) => { soltar = ok; });
        const { deps, llamadas } = falso({ sincronizar: async (a) => { llamadas.sincronizar.push(a); await lenta; return { dias: 7, leidos: 0, nuevos: 0, pagados: 0 }; } });
        const primera = pasadaFlow(deps);
        const segunda = await pasadaFlow(deps);
        assert.match(segunda.omitida, /en curso/);
        soltar();
        await primera;
        assert.equal(llamadas.sincronizar.length, 1);
    });
    test('M23 P · terminada una pasada (aunque falle), la siguiente sí corre', async () => {
        await pasadaFlow(falso({ sincronizar: async () => { throw new Error('x'); } }).deps);
        const { deps, llamadas } = falso();
        await pasadaFlow(deps);
        assert.equal(llamadas.sincronizar.length, 1);
    });
    test('M24 P · el estado guarda cuándo, el rango y lo traído', async () => {
        await pasadaFlow(falso().deps);
        const u = estadoSincronizacionFlow().ultima;
        assert.equal(u.at, '2026-10-19T10:00:00.000Z');
        assert.equal(u.desde, '2026-10-13');
        assert.equal(u.nuevos, 2);
        assert.equal(u.error, null);
    });
    test('M25 P · un éxito borra el error de la vez anterior', async () => {
        await pasadaFlow(falso({ sincronizar: async () => { throw new Error('x'); } }).deps);
        await pasadaFlow(falso().deps);
        assert.equal(estadoSincronizacionFlow().ultima.error, null);
    });
    test('M26 P · el estado dice la hora y los días', () => {
        const e = estadoSincronizacionFlow();
        assert.equal(e.horario, '07:00');
        assert.equal(e.dias, 7);
    });
    test('M27 C · el estado es una copia: modificarlo afuera no cambia el de adentro', () => {
        const e = estadoSincronizacionFlow();
        e.activa = 'trampa';
        assert.notEqual(estadoSincronizacionFlow().activa, 'trampa');
    });
});

describe('M · el horario y el arranque', () => {
    const fuente = leer('src/utils/sincronizacionFlow.js');
    const server = leer('src/server.js');
    test('M28 P · todos los días a las 07:00', () => assert.equal(HORARIO, '0 7 * * *'));
    test('M29 P · la expresión es válida para node-cron', () => assert.ok(cron.validate(HORARIO)));
    test('M30 P · en hora de Chile, explícita', () => assert.match(fuente, /timezone: 'America\/Santiago'/));
    test('M31 P · también corre al arrancar (un redeploy no deja huecos)', () => assert.match(fuente, /setTimeout\(\(\) => \{ pasadaFlow\(\); \}, ESPERA_ARRANQUE_MS\)/));
    test('M32 C · el temporizador del arranque no retiene el proceso', () => assert.match(fuente, /arranque\.unref\?\.\(\)/));
    test('M33 C · no se programa dos veces', () => assert.match(fuente, /if \(tarea\) return;/));
    test('M34 C · sin claves de Flow no se programa', () => assert.match(fuente, /if \(!flowConfigurado\(\)\) \{\s*console\.log/));
    test('M35 P · el servidor la arranca', () => {
        assert.match(server, /import \{ iniciarSincronizacionFlow \} from '\.\/utils\/sincronizacionFlow\.js'/);
        assert.match(server, /iniciarSincronizacionFlow\(\);/);
    });
    test('M36 C · NO corre en la instancia de QA (QA_SOLO_API), como los otros barridos', () => {
        const bloque = server.slice(server.indexOf('if (!SOLO_API) {'));
        const fin = bloque.indexOf('\n}');
        assert.ok(bloque.slice(0, fin).includes('iniciarSincronizacionFlow();'));
    });
    test('M37 P · usa la MISMA función que el botón (una sola regla)', () => assert.match(fuente, /sincronizar = pf\.sincronizar/));
    test('M38 C · no aprueba, no vincula ni marca nada pagado', () => {
        assert.doesNotMatch(fuente, /pf\.(aprobar|aprobarEnBloque|vincularYaPagada|deshacer|descartar)\b/);
        assert.doesNotMatch(fuente, /PAGADA|UPDATE cobro_mensual/);
    });
    test('M39 P · la organización: FLOW_ORGANIZACION_ID, y si no, la dueña de la cuenta del sistema', () => assert.match(fuente, /process\.env\.FLOW_ORGANIZACION_ID \|\| organizacionDelSistema\(\)/));
    test('M40 P · la bandeja manda el estado a la pantalla', () => assert.match(leer('src/controllers/flow.controllers.js'), /automatico: estadoSincronizacionFlow\(\)/));
});

describe('M · la línea de la bandeja', () => {
    const HOY = '2026-10-19';
    const auto = (ultima, extra = {}) => ({ activa: true, horario: '07:00', dias: 7, ultima, ...extra });
    test('M41 P · corrió hoy a las 07:00 con 2 nuevos', () => {
        const t = textoAutomatico(auto({ at: '2026-10-19T10:00:00Z', nuevos: 2 }), HOY);
        assert.equal(t.tono, 'slate');
        assert.match(t.texto, /cada día a las 07:00 · última vez hoy 07:00: 2 pagos nuevos/);
    });
    test('M42 P · un solo pago → singular', () => assert.match(textoAutomatico(auto({ at: '2026-10-19T10:00:00Z', nuevos: 1 }), HOY).texto, /1 pago nuevo$/));
    test('M43 P · cero → «0 pagos nuevos»', () => assert.match(textoAutomatico(auto({ at: '2026-10-19T10:00:00Z', nuevos: 0 }), HOY).texto, /0 pagos nuevos$/));
    test('M44 P · ayer', () => assert.match(textoAutomatico(auto({ at: '2026-10-18T10:00:00Z', nuevos: 0 }), HOY).texto, /ayer 07:00/));
    test('M45 P · antes de ayer, con la fecha', () => assert.match(textoAutomatico(auto({ at: '2026-10-15T10:00:00Z', nuevos: 0 }), HOY).texto, /el 15-10-2026 07:00/));
    test('M46 P · la hora es la de Chile, no la UTC (00:30 UTC = 21:30 del día anterior)', () => assert.match(textoAutomatico(auto({ at: '2026-10-19T00:30:00Z', nuevos: 0 }), HOY).texto, /ayer 21:30/));
    test('M47 C · si falló, en ámbar y con el motivo', () => {
        const t = textoAutomatico(auto({ at: '2026-10-19T10:00:00Z', error: 'Flow respondió 500' }), HOY);
        assert.equal(t.tono, 'amber');
        assert.match(t.texto, /falló: Flow respondió 500/);
    });
    test('M48 C · recién reiniciado (aún no corre) → lo dice', () => assert.match(textoAutomatico(auto(null), HOY).texto, /aún no corre/));
    test('M49 C · apagada o servidor viejo sin el dato → manda al botón', () => {
        assert.match(textoAutomatico({ activa: false }, HOY).texto, /usa «Traer pagos de Flow»/);
        assert.match(textoAutomatico(undefined, HOY).texto, /usa «Traer pagos de Flow»/);
    });
    test('M50 C · fecha ilegible → solo el horario, sin «Invalid Date»', () => {
        const t = textoAutomatico(auto({ at: 'no-es-fecha', nuevos: 1 }), HOY).texto;
        assert.doesNotMatch(t, /Invalid/);
        assert.match(t, /cada día a las 07:00$/);
    });
});
