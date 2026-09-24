// ============================================================================
// EL TABLERO NO ACUMULA TAREAS DE PRUEBA
// ----------------------------------------------------------------------------
// EL REPORTE (Felipe, 23-09-2026)
// Mandó el tablero completo: 39 tareas visibles, de las cuales 21 se llamaban
// «QA-tareas-cliente 1789753xxxxxx-xxxxx». Más de la mitad de lo que se ve.
//
// DE DÓNDE SALEN
//
// qa/casos/tareas-del-cliente.test.mjs crea tareas contra la base REAL para
// probar el vínculo entre un cliente y sus tareas. Su `after` las borra… si la
// suite llega al final. Si una prueba revienta a mitad, o alguien corta el
// proceso, lo creado en esa corrida se queda vivo en el tablero de producción.
//
// Las 21 eran todas del 18-09-2026: una sola corrida que no terminó.
//
// POR QUÉ ESTA PRUEBA EXISTE
//
// Borrar las 21 a mano arregla el síntoma de hoy y nada más: la próxima corrida
// interrumpida deja otras tantas. Esto es el detector, para que no haya que
// esperar a que alguien mire el tablero y lo note.
//
// LO QUE NO HACE
// No borra nada. Avisa. El barrido vive en el `after` de la suite que las crea,
// que es quien sabe cuáles son suyas.
// ============================================================================
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { pool, cerrar } from '../arnes.mjs';

after(async () => { await cerrar(); });

// Lo que deja cada suite que escribe en la base real. Si mañana otra suite
// inventa su propio prefijo, se agrega acá.
const PREFIJOS_DE_PRUEBA = ['QA-tareas-cliente %', 'QA-%test%'];

describe('El tablero está limpio de tareas de prueba', () => {
    test('NO HAY TAREAS QA HUÉRFANAS EN EL TABLERO', async () => {
        // La comprobación que justifica el arreglo. El 23-09-2026 esto daba 21.
        const { rows } = await pool.query(
            `SELECT t.id, t.titulo, t.created_at
               FROM tarea t
              WHERE t.archivada_at IS NULL
                AND (${PREFIJOS_DE_PRUEBA.map((_, i) => `t.titulo LIKE $${i + 1}`).join(' OR ')})
              ORDER BY t.created_at`,
            PREFIJOS_DE_PRUEBA);

        if (rows.length) {
            const dias = [...new Set(rows.map(r => r.created_at.toISOString().slice(0, 10)))];
            console.log(`      ⚠ ${rows.length} tareas de prueba vivas, de ${dias.join(', ')}`);
        }
        assert.equal(rows.length, 0,
            `${rows.length} tareas de prueba quedaron en el tablero real. ` +
            `Salen de qa/casos/tareas-del-cliente.test.mjs cuando la suite no llega a su 'after'.`);
    });

    test('la suite que las crea barre lo que quedó de corridas anteriores', async () => {
        // Sin esta red, una corrida interrumpida deja basura hasta que alguien
        // la vea a mano. Si el barrido desaparece, el problema vuelve.
        const { readFileSync } = await import('node:fs');
        const src = readFileSync('qa/casos/tareas-del-cliente.test.mjs', 'utf8');
        const i = src.indexOf('after(async');
        assert.ok(i > 0, 'la suite no tiene after');
        const bloque = src.slice(i);
        assert.ok(/DELETE FROM tarea t/.test(bloque),
            'el after ya no barre las tareas de corridas anteriores');
        assert.ok(/NOT EXISTS[\s\S]*tarea_comentario/.test(bloque),
            'el barrido dejó de proteger las tareas que tienen comentarios');
    });

    test('el barrido no se lleva por delante una tarea con trabajo encima', async () => {
        // Si alguien comentó una tarea de prueba creyendo que era real, esa no
        // se borra: se deja para revisar a mano. Se comprueba que la condición
        // cubre las cuatro cosas que puede tener colgando.
        const { readFileSync } = await import('node:fs');
        const src = readFileSync('qa/casos/tareas-del-cliente.test.mjs', 'utf8');
        const bloque = src.slice(src.indexOf('after(async'));
        for (const tabla of ['tarea_comentario', 'tarea_adjunto', 'tarea_colaborador']) {
            assert.ok(new RegExp(`NOT EXISTS[^;]*${tabla}`).test(bloque),
                `el barrido no comprueba ${tabla}: podría borrar una tarea con trabajo encima`);
        }
        assert.ok(/NOT EXISTS[^;]*parent_id/.test(bloque),
            'el barrido no comprueba las subtareas: podría dejar hijas huérfanas');
    });
});

describe('Los proyectos duplicados por tilde', () => {
    test('no hay dos proyectos que solo se diferencien en los acentos', async () => {
        // Hallazgo del 23-09-2026: «TERMINO DE GIRO» y «TÉRMINO DE GIRO»
        // conviven, y las tareas se reparten entre los dos según cuál eligió
        // quien la creó. Buscar por uno no encuentra las del otro.
        //
        // No se arregla solo: hay que decidir cuál queda y mover las tareas del
        // otro, y los dos pueden tener trabajo encima.
        const { rows } = await pool.query(`
            SELECT lower(translate(nombre,
                       'áéíóúÁÉÍÓÚäëïöüÄËÏÖÜñÑ',
                       'aeiouAEIOUaeiouAEIOUnN')) AS normalizado,
                   array_agg(nombre) AS nombres,
                   array_agg(id)     AS ids
              FROM proyecto
             WHERE archivado_at IS NULL
             GROUP BY 1 HAVING COUNT(*) > 1`);

        if (rows.length) {
            for (const r of rows) {
                const { rows: conteos } = await pool.query(
                    `SELECT proyecto_id, COUNT(*)::int AS n FROM tarea
                      WHERE proyecto_id = ANY($1::uuid[]) AND archivada_at IS NULL
                      GROUP BY 1`, [r.ids]);
                const detalle = conteos.map(c => `${c.n} tareas`).join(' vs ');
                console.log(`      ⚠ ${r.nombres.join(' / ')} — ${detalle || 'sin tareas'}`);
            }
        }
        assert.equal(rows.length, 0,
            `${rows.length} proyectos duplicados por acentos: las tareas se reparten entre los dos`);
    });
});
