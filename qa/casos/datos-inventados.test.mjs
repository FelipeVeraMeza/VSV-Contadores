// ============================================================================
// NINGUNA PANTALLA MUESTRA DATOS INVENTADOS
// ----------------------------------------------------------------------------
// EL HALLAZGO (10-09-2026)
// Tres controladores tenían CERO consultas a la base y devolvían 200 con
// números escritos a mano, ignorando el `empresaId` que se les pasaba.
//
// Lo peor no eran los números sueltos, sino las AFIRMACIONES:
//
//     cumplimiento   "Al día"                    <- sin mirar nada
//     alerts         "Balance Cuadrado"          <- sin mirar nada
//     totalAPagar    $3.250.000                  <- impuestos inventados
//     empleados      Carlos Pérez, 12.345.678-9  <- personas con RUT falso
//
// Y el mismo módulo se contradecía: /rrhh/metrics (el real) decía 0 empleados
// y $0 de masa salarial, mientras /rrhh/empleados listaba dos personas.
//
// POR QUÉ ESTO ES QA Y NO COSMÉTICA
// Un módulo vacío no engaña a nadie. Uno que afirma que la empresa está al día
// y que debe pagar $3.250.000 sí: alguien puede decidir mirando eso. Es el peor
// tipo de error porque no se ve — la pantalla funciona, los números son
// verosímiles, y nadie sospecha de un dato que se ve bien.
//
// LA REGLA QUE FIJA ESTA PRUEBA
// Una ruta que no puede responder con datos reales responde 501, no 200 con
// algo inventado. Si alguien vuelve a poner números a mano, esto falla.
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { pedir, pool, cerrar } from '../arnes.mjs';
import { readFileSync } from 'node:fs';

let empresaId = null;

before(async () => {
    const { rows } = await pool.query(`SELECT id FROM empresa WHERE activo LIMIT 1`);
    empresaId = rows[0]?.id || null;
});

after(async () => { await cerrar(); });

// Los valores que estaban escritos a mano. Si alguno vuelve a aparecer en una
// respuesta, es que alguien restauró la maqueta.
const INVENTADOS = [
    'Carlos Pérez', 'Ana María Silva', '12.345.678-9', '15.987.654-3',
    'Socio Principal', 'Propyme General (14 D3)', 'Balance Cuadrado',
];

describe('Operación Renta · no inventa', () => {
    for (const ruta of ['metrics', 'analisis', 'calculo', 'socios', 'declaraciones']) {
        test(`/renta/${ruta} no devuelve datos de ejemplo`, async () => {
            if (!empresaId) return;
            const r = await pedir(`/renta/${ruta}?empresaId=${empresaId}`);
            assert.equal(r.estado, 501,
                `respondió ${r.estado}: una ruta sin implementar debe decirlo, no inventar`);
            assert.equal(r.datos?.implementado, false);
        });
    }

    test('NO AFIRMA QUE LA EMPRESA ESTÁ AL DÍA', async () => {
        // La afirmación más peligrosa de todas: decía «cumplimiento: Al día»
        // para cualquier empresa, sin consultar absolutamente nada.
        if (!empresaId) return;
        const r = await pedir(`/renta/metrics?empresaId=${empresaId}`);
        const texto = JSON.stringify(r.datos || {});
        assert.ok(!texto.includes('Al día'),
            'sigue afirmando que la empresa está al día sin mirar la base');
        assert.ok(!texto.includes('Balance Cuadrado'),
            'sigue afirmando que el balance cuadra sin mirar la base');
    });
});

describe('RRHH · no inventa personas', () => {
    test('NO DEVUELVE EMPLEADOS CON RUT FALSO', async () => {
        // La prueba que más importa del archivo: eran personas inventadas con
        // RUT, indistinguibles de trabajadores reales en pantalla.
        if (!empresaId) return;
        const r = await pedir(`/rrhh/empleados?empresaId=${empresaId}`);
        assert.equal(r.estado, 501, `respondió ${r.estado}`);
        const texto = JSON.stringify(r.datos || {});
        for (const falso of INVENTADOS) {
            assert.ok(!texto.includes(falso), `todavía devuelve «${falso}»`);
        }
    });

    test('/rrhh/documentos tampoco', async () => {
        if (!empresaId) return;
        const r = await pedir(`/rrhh/documentos?empresaId=${empresaId}`);
        assert.equal(r.estado, 501, `respondió ${r.estado}`);
    });

    test('LO QUE SÍ FUNCIONA DE RRHH SIGUE FUNCIONANDO', async () => {
        // El arreglo no puede llevarse por delante el módulo real: las
        // métricas, los trabajadores y los parámetros salen de
        // remuneraciones.controllers.js y leen la base de verdad.
        if (!empresaId) return;
        for (const ruta of ['metrics', 'trabajadores', 'parametros']) {
            const r = await pedir(`/rrhh/${ruta}?empresaId=${empresaId}`);
            assert.ok(r.estado < 400, `/rrhh/${ruta} respondió ${r.estado}`);
        }
    });

    test('las métricas reales salen de la base, no de un literal', async () => {
        // Antes decía siempre 15 empleados y $12.500.000. Ahora tiene que
        // coincidir con lo que hay guardado, sea lo que sea.
        if (!empresaId) return;
        const r = await pedir(`/rrhh/metrics?empresaId=${empresaId}`);
        assert.notEqual(r.datos?.totalEmpleados, 15,
            'sigue devolviendo los 15 empleados de la maqueta');
        assert.notEqual(r.datos?.masaSalarial, 12500000,
            'sigue devolviendo la masa salarial inventada');
    });
});

describe('El código no vuelve a inventar', () => {
    // Se lee el archivo fuente: una prueba de comportamiento no detecta que
    // alguien deje un literal preparado para «cuando haya tiempo».
    //
    // SE QUITAN LOS COMENTARIOS ANTES DE MIRAR, y no es un atajo: la cabecera
    // de esos archivos CITA los valores inventados para dejar dicho qué se
    // quitó y por qué. Sin esto, documentar el problema haría fallar la prueba
    // —y la salida sería borrar la explicación, que es justo lo que no se
    // quiere—. Lo que importa es que no vuelvan al código que se ejecuta.
    const sinComentarios = (src) => src
        .replace(/\/\*[\s\S]*?\*\//g, '')   // bloques /* ... */
        .replace(/^\s*\/\/.*$/gm, '');       // líneas //
    const leer = (p) => {
        try { return sinComentarios(readFileSync(p, 'utf8')); } catch { return ''; }
    };

    test('renta.controllers.js no tiene cifras a mano', () => {
        const src = leer('src/controllers/renta.controllers.js');
        assert.ok(!src.includes('89500000'), 'volvió la RLI inventada');
        assert.ok(!src.includes('3250000'), 'volvió el total a pagar inventado');
        assert.ok(!/12\.345\.678-9/.test(src), 'volvió el RUT de ejemplo');
    });

    test('rrhh.controllers.js no tiene personas a mano', () => {
        const src = leer('src/controllers/rrhh.controllers.js');
        for (const falso of ['Carlos Pérez', 'Ana María Silva', '12500000']) {
            assert.ok(!src.includes(falso), `volvió «${falso}» al código`);
        }
    });

    test('un controlador sin consultas no puede responder 200', () => {
        // La regla general. Si un archivo no habla con la base, no tiene de
        // dónde sacar datos de una empresa: o delega, o responde 501.
        for (const archivo of ['renta.controllers.js', 'rrhh.controllers.js']) {
            const src = leer(`src/controllers/${archivo}`);
            const consulta = /pool\.query|client\.query/.test(src);
            const responde200 = /res\.status\(200\)|res\.json\(/.test(src);
            assert.ok(!(responde200 && !consulta),
                `${archivo} responde 200 sin consultar la base`);
        }
    });
});
