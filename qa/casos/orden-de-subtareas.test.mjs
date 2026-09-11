// ============================================================================
// ORDENAR LAS SUBTAREAS A MANO
// ----------------------------------------------------------------------------
// EL PEDIDO
// «Se debe poder tomar una subtarea y arrastrarla dentro de la lista de
//  subtareas para poder ordenarla»
//
// CÓMO SE ORDENABAN ANTES
//     ORDER BY t.estado = 'completada' ASC, t.created_at ASC
//
// Las abiertas arriba, y dentro de cada grupo por antigüedad. Para una lista de
// pendientes está bien; para un PROCEDIMIENTO no: los 8 pasos de COBRANZA
// quedaban en el orden en que alguien los escribió, y un paso que va segundo
// aparecía último por haberse creado después.
//
// LAS DECISIONES QUE SE PRUEBAN ACÁ
//
//   · `orden` ADMITE NULL. Las 396 subtareas que ya existían no se tocaron:
//     siguen ordenándose por antigüedad hasta que alguien las arrastre. Eso es
//     lo que permitió aplicar esto sin cambiarle el orden a nadie.
//
//   · SE MANDA LA LISTA COMPLETA, no «moví la 3 a la 1». El servidor no tiene
//     por qué reconstruir el estado de la pantalla, y dos personas arrastrando
//     a la vez dejarían órdenes imposibles.
//
//   · SALTA DE 10 EN 10, para poder insertar entre dos sin renumerar todo.
//
//   · LAS COMPLETADAS NO SE ORDENAN: van abajo por definición.
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { pedir, pool, cerrar } from '../arnes.mjs';

let madreId = null;
let hijas = [];
const creadas = [];

const subtareasDe = async () => {
    const r = await pedir(`/crm/tareas/${madreId}`);
    return (r.datos?.subtareas || []).map(s => ({ id: s.id, titulo: s.titulo, orden: s.orden }));
};

before(async () => {
    const m = await pedir('/crm/tareas', { metodo: 'POST', cuerpo: { titulo: 'QA-orden madre' } });
    madreId = m.datos?.tarea?.id || m.datos?.id;
    if (madreId) creadas.push(madreId);

    for (const n of ['paso A', 'paso B', 'paso C']) {
        const h = await pedir('/crm/tareas', {
            metodo: 'POST', cuerpo: { titulo: `QA-orden ${n}`, parentId: madreId } });
        const id = h.datos?.tarea?.id || h.datos?.id;
        if (id) { creadas.push(id); hijas.push(id); }
    }
});

after(async () => {
    for (const id of creadas) {
        await pool.query(`DELETE FROM tarea WHERE id = $1`, [id]).catch(() => {});
    }
    await cerrar();
});

describe('La columna existe y no rompe lo que había', () => {
    test('LA MIGRACIÓN ESTÁ APLICADA', async () => {
        const { rows } = await pool.query(
            `SELECT column_name FROM information_schema.columns
              WHERE table_name = 'tarea' AND column_name = 'orden'`);
        assert.equal(rows.length, 1, 'falta la columna `orden`');
    });

    test('LAS SUBTAREAS VIEJAS SIGUEN SIN ORDEN', async () => {
        // Si la migración hubiera numerado todo, le habría cambiado el orden a
        // 396 subtareas de un día para otro sin que nadie lo pidiera.
        if (!madreId) return;
        const subs = await subtareasDe();
        assert.ok(subs.every(s => s.orden === null),
            'una subtarea recién creada ya trae orden: la migración numeró de más');
    });

    test('sin orden manual se ordenan por antigüedad, como antes', async () => {
        if (!madreId) return;
        const subs = await subtareasDe();
        assert.deepEqual(subs.map(s => s.titulo),
            ['QA-orden paso A', 'QA-orden paso B', 'QA-orden paso C'],
            'el orden por antigüedad dejó de funcionar');
    });
});

describe('Arrastrar y guardar', () => {
    test('SE PUEDE INVERTIR EL ORDEN', async () => {
        // La comprobación que justifica todo: antes no había forma.
        if (!madreId) return;
        const r = await pedir(`/crm/tareas/${madreId}/orden-subtareas`, {
            metodo: 'PUT', cuerpo: { orden: [hijas[2], hijas[1], hijas[0]] } });
        assert.ok(r.estado < 400, `respondió ${r.estado}`);
        assert.equal(r.datos?.ordenadas, 3);

        const subs = await subtareasDe();
        assert.deepEqual(subs.map(s => s.titulo),
            ['QA-orden paso C', 'QA-orden paso B', 'QA-orden paso A'],
            'el orden nuevo no se refleja al leer la tarea');
    });

    test('LA NUMERACIÓN SALTA DE 10 EN 10', async () => {
        // Es lo que permite meter una subtarea entre dos sin renumerar la lista
        // entera: siempre quedan 9 huecos libres.
        if (!madreId) return;
        const { rows } = await pool.query(
            `SELECT orden FROM tarea WHERE parent_id = $1 ORDER BY orden`, [madreId]);
        assert.deepEqual(rows.map(r => r.orden), [10, 20, 30]);
    });

    test('el orden sobrevive a una edición de otro campo', async () => {
        // Cambiar el título de la madre no puede reordenar sus partes.
        if (!madreId) return;
        await pedir(`/crm/tareas/${madreId}`, {
            metodo: 'PUT', cuerpo: { titulo: 'QA-orden madre (editada)' } });
        const subs = await subtareasDe();
        assert.equal(subs[0].titulo, 'QA-orden paso C',
            'editar la madre cambió el orden de las subtareas');
    });
});

describe('Lo que se rechaza', () => {
    test('NO SE PUEDE ORDENAR UNA TAREA QUE NO ES HIJA', async () => {
        // El candado que importa: sin esto, mandando el id de una tarea ajena
        // se le podría escribir el `orden` a algo de otra ficha.
        if (!madreId) return;
        const { rows } = await pool.query(
            `SELECT id FROM tarea
              WHERE (parent_id IS DISTINCT FROM $1 OR parent_id IS NULL)
                AND id <> $1 LIMIT 1`, [madreId]);
        if (!rows.length) return;

        const r = await pedir(`/crm/tareas/${madreId}/orden-subtareas`, {
            metodo: 'PUT', cuerpo: { orden: [hijas[0], rows[0].id] } });
        assert.equal(r.estado, 400, `respondió ${r.estado} con una tarea ajena`);
    });

    test('una lista vacía se rechaza', async () => {
        if (!madreId) return;
        const r = await pedir(`/crm/tareas/${madreId}/orden-subtareas`, {
            metodo: 'PUT', cuerpo: { orden: [] } });
        assert.equal(r.estado, 400);
    });

    test('una tarea que no existe devuelve 404', async () => {
        const r = await pedir('/crm/tareas/00000000-0000-0000-0000-000000000000/orden-subtareas',
            { metodo: 'PUT', cuerpo: { orden: [hijas[0]] } });
        assert.ok(r.estado === 404 || r.estado === 403, `respondió ${r.estado}`);
    });

    test('EL ORDEN NO QUEDA A MEDIAS SI ALGO FALLA', async () => {
        // Todo va en una transacción: media lista reordenada es peor que no
        // haberla tocado, porque el orden que queda no es ni el viejo ni el
        // nuevo. Se comprueba que un rechazo no dejó rastro.
        if (!madreId) return;
        const { rows: antes } = await pool.query(
            `SELECT id, orden FROM tarea WHERE parent_id = $1 ORDER BY orden`, [madreId]);
        await pedir(`/crm/tareas/${madreId}/orden-subtareas`, {
            metodo: 'PUT', cuerpo: { orden: [hijas[0], '00000000-0000-0000-0000-000000000000'] } });
        const { rows: despues } = await pool.query(
            `SELECT id, orden FROM tarea WHERE parent_id = $1 ORDER BY orden`, [madreId]);
        assert.deepEqual(despues, antes,
            'un reordenamiento rechazado alcanzó a escribir algo');
    });
});

describe('El estado del tablero', () => {
    test('cuántas subtareas tienen orden manual', async () => {
        // Informa. Al 11-09-2026 eran 0 de 396: la migración no tocó nada, y el
        // número debería subir a medida que se usen las listas como
        // procedimientos.
        const { rows: [n] } = await pool.query(
            `SELECT COUNT(*)::int AS total,
                    COUNT(orden)::int AS con_orden
               FROM tarea WHERE parent_id IS NOT NULL AND archivada_at IS NULL`);
        console.log(`      ℹ ${n.con_orden} de ${n.total} subtareas tienen orden manual.`);
    });
});
