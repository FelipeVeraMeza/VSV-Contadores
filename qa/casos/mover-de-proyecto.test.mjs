// ============================================================================
// MOVER UNA TAREA DE PROYECTO
// ----------------------------------------------------------------------------
// EL PEDIDO (reunión con Víctor, 10-09-2026)
//   «ir a una tarea random y asignarla a un proyecto»
//   «desde el proyecto veo todas las tareas o subtareas que tenga»
//   «un proyecto F29, y mover ahí los tickets de F29»
//
// LO QUE ENCONTRÉ AL MEDIRLO
// El proyecto solo se podía elegir AL CREAR la tarea. Después:
//
//   · no había selector en la ficha
//   · `proyecto_id` usaba COALESCE en el UPDATE, así que mandar `null` no
//     sacaba la tarea del proyecto: la dejaba donde estaba, en silencio
//   · mover una madre NO se llevaba sus subtareas
//
// Es el mismo patrón de `empresa.responsable_id`: columna viva, pantalla que la
// muestra, y ninguna forma de escribirla. Por eso había 115 subtareas sin
// proyecto —las de «Tareas Victor»— y nadie podía arreglarlo.
//
// POR QUÉ LA CASCADA ES AUTOMÁTICA Y LA DEL RESPONSABLE NO
// El responsable de cada subtarea puede ser distinto a propósito: una madre con
// cada parte en manos distintas es normal, y por eso ahí se pregunta.
//
// El proyecto no. Una subtarea en otro proyecto que su madre no significa nada:
// al filtrar por proyecto aparecería la madre sin sus partes, o al revés.
// `crearTarea` ya lo hacía al nacer; faltaba mantenerlo al mover.
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { pedir, pool, cerrar } from '../arnes.mjs';

let proyectoA = null, proyectoB = null;
let madreId = null;
const creadas = [];

const proyectoDe = async (id) => (await pool.query(
    `SELECT proyecto_id FROM tarea WHERE id = $1`, [id])).rows[0]?.proyecto_id;

before(async () => {
    const { rows } = await pool.query(`SELECT id FROM proyecto ORDER BY nombre LIMIT 2`);
    proyectoA = rows[0]?.id || null;
    proyectoB = rows[1]?.id || null;
    if (!proyectoA || !proyectoB) return;

    const m = await pedir('/crm/tareas', {
        metodo: 'POST', cuerpo: { titulo: 'QA-mover madre', proyectoId: proyectoA } });
    madreId = m.datos?.tarea?.id || m.datos?.id;
    if (madreId) creadas.push(madreId);

    for (const n of ['hija 1', 'hija 2']) {
        const h = await pedir('/crm/tareas', {
            metodo: 'POST', cuerpo: { titulo: `QA-mover ${n}`, parentId: madreId } });
        const id = h.datos?.tarea?.id || h.datos?.id;
        if (id) creadas.push(id);
    }
});

after(async () => {
    for (const id of creadas) {
        await pool.query(`DELETE FROM tarea WHERE id = $1`, [id]).catch(() => {});
    }
    await cerrar();
});

describe('Al crear', () => {
    test('una subtarea nace en el proyecto de su madre', async () => {
        // Esto ya funcionaba; se comprueba para que siga así.
        if (!madreId) return;
        for (const id of creadas) {
            assert.equal(await proyectoDe(id), proyectoA,
                'una subtarea nació en otro proyecto que su madre');
        }
    });
});

describe('Mover de proyecto', () => {
    test('SE PUEDE CAMBIAR EL PROYECTO DESPUÉS DE CREADA', async () => {
        // La comprobación que justifica el cambio: antes no había forma.
        if (!madreId) return;
        const r = await pedir(`/crm/tareas/${madreId}`, {
            metodo: 'PUT', cuerpo: { proyectoId: proyectoB } });
        assert.ok(r.estado < 400, `respondió ${r.estado}`);
        assert.equal(await proyectoDe(madreId), proyectoB,
            'el proyecto no quedó guardado');
    });

    test('LAS SUBTAREAS SE VAN CON LA MADRE', async () => {
        // Sin esto, al filtrar por proyecto la madre aparece sin sus partes.
        if (!madreId) return;
        for (const id of creadas) {
            assert.equal(await proyectoDe(id), proyectoB,
                'una subtarea se quedó en el proyecto anterior');
        }
    });

    test('la respuesta dice cuántas se movieron', async () => {
        // La pantalla lo usa para avisar «sus 2 subtareas se movieron también».
        if (!madreId) return;
        const r = await pedir(`/crm/tareas/${madreId}`, {
            metodo: 'PUT', cuerpo: { proyectoId: proyectoA } });
        assert.equal(r.datos?.subtareasMovidas, 2,
            `dijo que movió ${r.datos?.subtareasMovidas}, y son 2`);
    });
});

describe('Sacar del proyecto', () => {
    test('SE PUEDE DEJAR UNA TAREA SIN PROYECTO', async () => {
        // Lo que el COALESCE hacía imposible: mandar `null` no sacaba la tarea,
        // la dejaba donde estaba sin decir nada.
        if (!madreId) return;
        const r = await pedir(`/crm/tareas/${madreId}`, {
            metodo: 'PUT', cuerpo: { proyectoId: null } });
        assert.ok(r.estado < 400, `respondió ${r.estado}`);
        assert.equal(await proyectoDe(madreId), null,
            'no se pudo sacar del proyecto');
    });

    test('las subtareas también salen', async () => {
        if (!madreId) return;
        for (const id of creadas) {
            assert.equal(await proyectoDe(id), null,
                'una subtarea se quedó con proyecto cuando la madre ya no tiene');
        }
    });
});

describe('Lo que NO debe pasar', () => {
    test('EDITAR OTRO CAMPO NO BORRA EL PROYECTO', async () => {
        // El riesgo del cambio: al quitar el COALESCE, una edición que no
        // mencione `proyectoId` no puede vaciarlo. Si esto fallara, corregir un
        // título sacaría la tarea de su proyecto en silencio.
        if (!madreId) return;
        await pedir(`/crm/tareas/${madreId}`, {
            metodo: 'PUT', cuerpo: { proyectoId: proyectoA } });
        await pedir(`/crm/tareas/${madreId}`, {
            metodo: 'PUT', cuerpo: { titulo: 'QA-mover madre (editada)' } });
        assert.equal(await proyectoDe(madreId), proyectoA,
            'editar el título borró el proyecto');
    });

    test('editar otro campo tampoco mueve las subtareas', async () => {
        if (!madreId) return;
        for (const id of creadas) {
            assert.equal(await proyectoDe(id), proyectoA,
                'una subtarea cambió de proyecto sin que se lo pidieran');
        }
    });
});

describe('El estado del tablero', () => {
    test('ninguna subtarea está en otro proyecto que su madre', async () => {
        // La invariante que sostiene el filtro por proyecto. Con la cascada no
        // debería romperse nunca más.
        const { rows: [n] } = await pool.query(
            `SELECT COUNT(*)::int AS descuadradas
               FROM tarea h JOIN tarea m ON m.id = h.parent_id
              WHERE h.proyecto_id IS DISTINCT FROM m.proyecto_id
                AND h.archivada_at IS NULL`);
        assert.equal(n.descuadradas, 0,
            `${n.descuadradas} subtarea(s) en otro proyecto que su madre`);
    });

    test('cuántas tareas siguen sin proyecto', async () => {
        // Informa, no falla. Al 11-09-2026 eran 5 madres y 115 hijas —las de
        // «Tareas Victor»—. Ahora se pueden mover desde la ficha; antes no.
        const { rows: [n] } = await pool.query(
            `SELECT COUNT(*) FILTER (WHERE parent_id IS NULL)::int AS madres,
                    COUNT(*) FILTER (WHERE parent_id IS NOT NULL)::int AS hijas
               FROM tarea
              WHERE proyecto_id IS NULL AND estado <> 'completada'
                AND archivada_at IS NULL`);
        console.log(`      ℹ sin proyecto: ${n.madres} madre(s) y ${n.hijas} subtarea(s).`);
    });
});
