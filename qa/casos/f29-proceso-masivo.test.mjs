// ============================================================================
// F29 · «INICIAR EN EL SII» EN MASA · 15-12-2026
// ----------------------------------------------------------------------------
//   node --test qa/casos/f29-proceso-masivo.test.mjs
//
// Sin entrar al SII: los pasos (extraer, propuesta) se reemplazan por falsos
// que esperan un rato y anotan quién corrió con qué. Se revisa:
//   · nunca más de N empresas a la vez, y todas terminan;
//   · cada empresa usa SU clave y SU declaración (nada se cruza entre pantallas);
//   · los honorarios se piden siempre;
//   · si la extracción falla, no se entra a la propuesta;
//   · una falla en una empresa no frena a las demás;
//   · el resultado de cada una (guardado, ya declarado, no guardado y por qué).
// ============================================================================
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { cerrar } from '../arnes.mjs';
import { enParalelo } from '../../src/lib/enParalelo.js';
import { procesarLoteF29, paraleloF29 } from '../../src/controllers/iva.controllers.js';

after(cerrar);
const pausa = (ms) => new Promise(r => setTimeout(r, ms));

describe('enParalelo', () => {
    test('respeta el tope, mantiene el orden y aísla los errores', async () => {
        let ahora = 0, maximo = 0;
        const r = await enParalelo([1, 2, 3, 4, 5, 6, 7, 8, 9], 4, async (x) => {
            ahora++; maximo = Math.max(maximo, ahora);
            await pausa(20 + (x % 3) * 15);
            ahora--;
            if (x === 5) throw new Error('cinco');
            return x * 10;
        });
        assert.equal(maximo, 4);
        assert.deepEqual(r.map(x => x.ok ? x.valor : x.error.message), [10, 20, 30, 40, 'cinco', 60, 70, 80, 90]);
    });
    test('lista vacía y tope raro', async () => {
        assert.deepEqual(await enParalelo([], 4, async () => 1), []);
        assert.equal((await enParalelo([1, 2], 0, async (x) => x)).length, 2, 'tope 0 se toma como 1');
    });
});

describe('Proceso masivo (pasos falsos)', () => {
    const empresas = ['A', 'B', 'C', 'D', 'E', 'F'];
    const decls = empresas.map((e, i) => ({ id: `d${i}`, empresa_id: `emp-${e}`, estado: 'datos_listos' }));
    const estadoNuevo = () => ({ total: decls.length, terminadas: 0, fallidas: 0, guardadas: 0,
        filas: decls.map(d => ({ id: d.id, empresaId: d.empresa_id, razonSocial: d.empresa_id, etapa: 'en_cola' })) });

    test('4 a la vez, cada una con su clave, honorarios siempre, y el resultado de cada una', async () => {
        let ahora = 0, maximo = 0;
        const llamadas = [];
        const extraer = async (d, _req, op) => {
            ahora++; maximo = Math.max(maximo, ahora);
            llamadas.push({ paso: 'extraer', id: d.id, honorariosSiempre: op.honorariosSiempre });
            op.avisar(`Extrayendo ${d.empresa_id}`, `EMPRESA ${d.empresa_id}`);
            await pausa(30);
            ahora--;
            if (d.id === 'd2') return { ok: false, nombre: `EMPRESA ${d.empresa_id}`, motivo: 'La clave del SII no es correcta.', tipo: 'clave' };
            return { ok: true, nombre: `EMPRESA ${d.empresa_id}`, reutilizada: d.id === 'd1', cred: { rutLogin: `rut-${d.empresa_id}`, empresa: d.empresa_id } };
        };
        const propuesta = async (fila, _req, cred, lectura) => {
            ahora++; maximo = Math.max(maximo, ahora);
            llamadas.push({ paso: 'sii', id: fila.id, empresa: fila.empresa_id, cred: cred.empresa, fresca: fila.fresca });
            lectura.detalle = 'Leyendo la propuesta…';
            await pausa(40);
            ahora--;
            if (fila.id === 'd3') { lectura.error = 'El SII no terminó de cargar la página.'; lectura.falla = 'otro'; return; }
            if (fila.id === 'd4') { lectura.yaDeclarado = true; return; }
            if (fila.id === 'd5') { lectura.total = 3836; lectura.guardadoSii = { guardado: false, bloqueado: true, mensaje: 'el PPM no se aceptó: la base no coincide.' }; return; }
            lectura.total = 1183;
            lectura.guardadoSii = { guardado: true, mensaje: 'Guardado' };
        };
        const leerFila = async (id) => ({ ...decls.find(d => d.id === id), fresca: true });
        const estado = estadoNuevo();
        const avances = [];
        await procesarLoteF29(decls, { user: {} }, estado, { extraer, propuesta, leerFila, paralelo: 4, alAvanzar: (e) => avances.push(e.terminadas) });

        assert.ok(maximo <= 4, `nunca más de 4 a la vez (fueron ${maximo})`);
        assert.equal(estado.terminadas, 6);
        assert.equal(estado.fallidas, 2, 'd2 (clave) y d3 (SII)');
        assert.equal(estado.guardadas, 2, 'd0 y d1');
        // Honorarios siempre; la propuesta, solo de las que se extrajeron bien.
        assert.ok(llamadas.filter(l => l.paso === 'extraer').every(l => l.honorariosSiempre === true));
        assert.deepEqual(llamadas.filter(l => l.paso === 'sii').map(l => l.id).sort(), ['d0', 'd1', 'd3', 'd4', 'd5']);
        // Nada se cruza: cada propuesta con SU declaración (leída de nuevo) y SU clave.
        for (const l of llamadas.filter(x => x.paso === 'sii')) {
            assert.equal(l.cred, decls.find(d => d.id === l.id).empresa_id.replace('emp-', 'emp-'), 'la clave es la de su empresa');
            assert.equal(l.cred, l.empresa);
            assert.equal(l.fresca, true, 'la propuesta usa la fila recién leída, con lo extraído');
        }
        const f = Object.fromEntries(estado.filas.map(x => [x.id, x]));
        assert.deepEqual([f.d0.etapa, f.d0.guardado, f.d0.total], ['listo', true, 1183]);
        assert.equal(f.d1.reutilizada, true, 'd1 ya estaba descargada: no se volvió a bajar el RCV');
        assert.deepEqual([f.d2.etapa, f.d2.paso, f.d2.tipo], ['error', 'extraer', 'clave']);
        assert.deepEqual([f.d3.etapa, f.d3.paso], ['error', 'sii']);
        assert.deepEqual([f.d4.etapa, f.d4.yaDeclarado, f.d4.motivo], ['listo', true, 'El SII ya tiene este mes declarado.']);
        assert.deepEqual([f.d5.etapa, f.d5.guardado], ['listo', false]);
        assert.match(f.d5.motivo, /PPM no se aceptó/);
        assert.equal(f.d0.razonSocial, 'EMPRESA emp-A', 'el nombre que dio la extracción');
        assert.equal(avances.at(-1), 6);
    });

    test('si un paso lanza, esa empresa queda con error y las demás siguen', async () => {
        const extraer = async (d) => { if (d.id === 'd0') throw new Error('se cayó la base'); return { ok: true, cred: {} }; };
        const propuesta = async (_f, _r, _c, lectura) => { lectura.guardadoSii = { guardado: true }; };
        const estado = estadoNuevo();
        await procesarLoteF29(decls, { user: {} }, estado, { extraer, propuesta, leerFila: async (id) => decls.find(d => d.id === id), paralelo: 3 });
        assert.equal(estado.terminadas, 6);
        assert.equal(estado.fallidas, 1);
        assert.equal(estado.guardadas, 5);
        assert.match(estado.filas[0].motivo, /se cayó la base/);
    });

    test('cuántas a la vez: 4 por defecto, F29_PARALELO entre 1 y 6', () => {
        const antes = process.env.F29_PARALELO;
        delete process.env.F29_PARALELO; assert.equal(paraleloF29(), 4);
        process.env.F29_PARALELO = '2'; assert.equal(paraleloF29(), 2);
        process.env.F29_PARALELO = '20'; assert.equal(paraleloF29(), 6);
        process.env.F29_PARALELO = 'x'; assert.equal(paraleloF29(), 4);
        if (antes === undefined) delete process.env.F29_PARALELO; else process.env.F29_PARALELO = antes;
    });
});
