// ============================================================================
// CARTOLA BCI: CLAVE DEL .env Y DESCARGA DEL DÍA 1 · 30-11-2026
// ----------------------------------------------------------------------------
// Felipe: «extraer toda la info, cada 1 de cada mes y con un botón; las claves
// están en el env». La cartola de la oficina llegaba al 29-05-2026 porque la
// cuenta no tenía la clave guardada y nadie corría el robot.
//
// Todo con dependencias falsas: ni el banco ni la base se tocan.
// P = a favor · C = en contra.
// ============================================================================
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import cron from 'node-cron';
import { credencialesBancoDelEnv, usaClaveDelEnv } from '../../src/utils/credencialesBanco.js';
import {
    pasadaBanco, yaSeDescargoEsteMes, automaticoEncendido, mesChile, HORARIO,
} from '../../src/utils/sincronizacionBanco.js';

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
    test('P · días 1-3 y 21-23 a las 07:00 y es un cron válido', () => {
        assert.equal(HORARIO, '0 7 1-3,21-23 * *');
        assert.ok(cron.validate(HORARIO));
    });
    test('P · en producción se prende solo; en el computador, solo con BANCO_AUTO=1', () => {
        assert.equal(automaticoEncendido({ NODE_ENV: 'production' }), true);
        assert.equal(automaticoEncendido({}), false);
        assert.equal(automaticoEncendido({ BANCO_AUTO: '1' }), true);
        assert.equal(automaticoEncendido({ NODE_ENV: 'production', BANCO_AUTO: '0' }), false);
    });
    test('P · el mes se mide en hora de Chile', () => {
        // 1 de diciembre 02:00 UTC = 30 de noviembre 23:00 en Chile (verano, -3).
        assert.equal(mesChile('2026-12-01T02:00:00Z'), '2026-11');
        assert.equal(mesChile('2026-12-01T10:00:00Z'), '2026-12');
    });
});

describe('Ya se descargó este mes', () => {
    const ahora = new Date('2026-12-02T10:00:00Z');
    test('P · descargada bien este mes → se salta', () => {
        assert.equal(yaSeDescargoEsteMes({ ultima_sincronizacion: '2026-12-01T10:00:00Z', ultimo_resultado: 'Automático: 40 nuevo(s)' }, ahora), true);
    });
    test('C · si el intento de este mes fue error → se reintenta', () => {
        assert.equal(yaSeDescargoEsteMes({ ultima_sincronizacion: '2026-12-01T10:00:00Z', ultimo_resultado: 'Error: el banco…' }, ahora), false);
    });
    test('C · la del día 20 no cuenta para la ventana del 21 (otra cartola)', () => {
        const el22 = new Date('2026-12-22T10:00:00Z');
        assert.equal(yaSeDescargoEsteMes({ ultima_sincronizacion: '2026-12-20T10:00:00Z', ultimo_resultado: 'Robot: 3 nuevo(s)' }, el22), false);
        assert.equal(yaSeDescargoEsteMes({ ultima_sincronizacion: '2026-12-21T10:00:00Z', ultimo_resultado: 'Robot: 3 nuevo(s)' }, el22), true);
    });
    test('C · la del mes pasado no cuenta', () => {
        assert.equal(yaSeDescargoEsteMes({ ultima_sincronizacion: '2026-11-20T10:00:00Z', ultimo_resultado: 'Robot: 3 nuevo(s)' }, ahora), false);
    });
});

describe('La pasada', () => {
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
                    { id: 'bci-ya', banco: 'BCI', ultima_sincronizacion: '2026-12-01T09:00:00Z', ultimo_resultado: 'Robot: 2 nuevo(s)' },
                ],
                credenciales: async (c) => (c.id === 'bci-sin-clave' ? null : { usuario: '1-9', clave: 'x' }),
                sincronizar: async (c) => { llamadas.push(c.id); return { nuevos: 5, duplicados: 1 }; },
                ...extra,
            },
        };
    };
    test('P · descarga solo las BCI con clave que faltan este mes', async () => {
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
