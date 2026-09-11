// ============================================================================
// VER UN PROYECTO CON TODAS SUS TAREAS Y SUBTAREAS
// ----------------------------------------------------------------------------
// EL PEDIDO (Víctor, reunión del 10-09-2026, tarea PROY-01)
// «desde el proyecto, ver todas sus tareas y subtareas»
//
// La otra mitad —asignar una tarea a un proyecto— ya estaba hecha. Faltaba
// mirarlo desde el otro lado.
//
// PROY-01 ESTUVO BLOQUEADA POR TRES PREGUNTAS DE DISEÑO. Se contestaron
// midiendo la base real el 11-09-2026, no discutiéndolas:
//
//   1. ¿Mover una tarea se lleva sus subtareas? SÍ, y ya se cumplía solo:
//      0 subtareas tienen un proyecto distinto al de su madre.
//
//   2. ¿Una tarea puede estar en un proyecto Y colgar de otra madre?
//      Sí, y no es ambiguo. De las 332 que están en los dos lados, 332
//      coinciden con el proyecto de su raíz y 0 discrepan: `proyecto_id` en una
//      subtarea es una COPIA heredada, no una segunda pertenencia.
//      Consecuencia de diseño: el árbol baja desde las RAÍCES, no filtra por
//      `proyecto_id` en todos los niveles. Si lo hiciera, cada subtarea
//      aparecería dos veces —suelta arriba y colgando de su madre—, y esa es
//      justamente la confusión que la pregunta temía.
//
//   3. ¿Y el tope de niveles? NO es 2, es 3. `crearTarea` solo rechaza cuando
//      ya existe abuela. Hay 61 nietos vivos y 0 bisnietos: el candado
//      funciona y el tercer nivel se usa a propósito (MÓDULO > tema > tarea).
//
// LO QUE NO SE HIZO, A PROPÓSITO
// El proyecto sigue sin estado propio: es una carpeta. Un «F29» que agrupe los
// F29 de todos los clientes funciona; un «F29» que además esté completado o
// atrasado por su cuenta sería una tarea, y para eso ya existen las tareas.
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { pedir, pool, cerrar } from '../arnes.mjs';

let proyectoId = null;
let madreId = null;
let hijaId = null;
let nietaId = null;
const creadas = [];

before(async () => {
    const p = await pedir('/crm/proyectos', {
        metodo: 'POST', cuerpo: { nombre: 'QA-arbol proyecto' } });
    proyectoId = p.datos?.proyecto?.id || p.datos?.id;

    if (!proyectoId) return;

    const m = await pedir('/crm/tareas', {
        metodo: 'POST', cuerpo: { titulo: 'QA-arbol madre', proyectoId } });
    madreId = m.datos?.tarea?.id || m.datos?.id;
    if (madreId) creadas.push(madreId);

    const h = await pedir('/crm/tareas', {
        metodo: 'POST', cuerpo: { titulo: 'QA-arbol hija', parentId: madreId } });
    hijaId = h.datos?.tarea?.id || h.datos?.id;
    if (hijaId) creadas.push(hijaId);

    const n = await pedir('/crm/tareas', {
        metodo: 'POST', cuerpo: { titulo: 'QA-arbol nieta', parentId: hijaId } });
    nietaId = n.datos?.tarea?.id || n.datos?.id;
    if (nietaId) creadas.push(nietaId);
});

after(async () => {
    for (const id of creadas) {
        await pool.query(`DELETE FROM tarea WHERE id = $1`, [id]).catch(() => {});
    }
    if (proyectoId) {
        await pool.query(`DELETE FROM proyecto_integrante WHERE proyecto_id = $1`, [proyectoId]).catch(() => {});
        await pool.query(`DELETE FROM proyecto WHERE id = $1`, [proyectoId]).catch(() => {});
    }
    await cerrar();
});

describe('El árbol se arma', () => {
    test('EL PROYECTO DEVUELVE SUS TAREAS', async () => {
        if (!proyectoId) return;
        const r = await pedir(`/crm/proyectos/${proyectoId}/arbol`);
        assert.ok(r.estado < 400, `respondió ${r.estado}`);
        assert.ok(Array.isArray(r.datos?.tareas), 'no vino la lista de tareas');
        assert.equal(r.datos.tareas.length, 1, 'debería venir una sola raíz');
        assert.equal(r.datos.tareas[0].titulo, 'QA-arbol madre');
    });

    test('LLEGAN LOS TRES NIVELES, ANIDADOS', async () => {
        // El tope real es 3 (madre > hija > nieta), no 2. Hay 61 nietos vivos
        // en la base y el árbol tiene que mostrarlos donde van.
        if (!proyectoId || !nietaId) return;
        const r = await pedir(`/crm/proyectos/${proyectoId}/arbol`);
        const madre = r.datos?.tareas?.[0];
        assert.ok(madre, 'no vino la madre');
        assert.equal(madre.subtareas?.length, 1, 'la madre perdió su hija');
        assert.equal(madre.subtareas[0].titulo, 'QA-arbol hija');
        assert.equal(madre.subtareas[0].subtareas?.length, 1, 'la hija perdió su nieta');
        assert.equal(madre.subtareas[0].subtareas[0].titulo, 'QA-arbol nieta');
    });

    test('NINGUNA TAREA APARECE DOS VECES', async () => {
        // La comprobación que justifica bajar desde las raíces en vez de
        // filtrar por `proyecto_id`. Las subtareas HEREDAN el proyecto de su
        // madre: si se filtrara por proyecto en todos los niveles, cada una
        // saldría suelta arriba Y colgando de su madre.
        if (!proyectoId) return;
        const r = await pedir(`/crm/proyectos/${proyectoId}/arbol`);
        const vistos = [];
        const recorrer = (ts) => {
            for (const t of ts || []) { vistos.push(t.id); recorrer(t.subtareas); }
        };
        recorrer(r.datos?.tareas);
        assert.equal(vistos.length, new Set(vistos).size,
            'una tarea salió repetida en el árbol');
    });

    test('la hija heredó el proyecto de su madre', async () => {
        if (!hijaId) return;
        const { rows } = await pool.query(
            `SELECT proyecto_id FROM tarea WHERE id = $1`, [hijaId]);
        assert.equal(rows[0]?.proyecto_id, proyectoId,
            'la subtarea no heredó el proyecto: quedaría fuera del árbol');
    });

    test('el total cuenta todo lo que cuelga', async () => {
        // Distinto de `tareasTotal` del proyecto, que solo cuenta raíces a
        // propósito para que el avance no premie a quien desglosa más.
        if (!proyectoId) return;
        const r = await pedir(`/crm/proyectos/${proyectoId}/arbol`);
        assert.equal(r.datos?.totalConSubtareas, 3);
        assert.equal(r.datos?.proyecto?.tareasTotal, 1,
            'el contador del proyecto empezó a contar subtareas');
    });
});

describe('Lo que se rechaza', () => {
    test('UN PROYECTO AJENO NO SE PUEDE LEER', async () => {
        // Mismo candado que listarProyectos: si nadie te agregó, no lo ves.
        // Ser Administrador no alcanza. Se comprueba quitándome de integrante.
        if (!proyectoId) return;
        const { rows } = await pool.query(
            `DELETE FROM proyecto_integrante WHERE proyecto_id = $1 RETURNING usuario_id, rol`,
            [proyectoId]);
        const r = await pedir(`/crm/proyectos/${proyectoId}/arbol`);
        for (const v of rows) {
            await pool.query(
                `INSERT INTO proyecto_integrante (proyecto_id, usuario_id, rol)
                 VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
                [proyectoId, v.usuario_id, v.rol]).catch(() => {});
        }
        assert.equal(r.estado, 404, `respondió ${r.estado} a un proyecto donde no soy integrante`);
    });

    test('un proyecto que no existe devuelve 404', async () => {
        const r = await pedir('/crm/proyectos/00000000-0000-0000-0000-000000000000/arbol');
        assert.equal(r.estado, 404);
    });

    test('un id que no es uuid se rechaza', async () => {
        const r = await pedir('/crm/proyectos/no-soy-un-uuid/arbol');
        assert.ok(r.estado === 400 || r.estado === 404, `respondió ${r.estado}`);
    });
});

describe('Las archivadas no aparecen', () => {
    test('ARCHIVAR UNA MADRE LA SACA DEL ÁRBOL, CON SUS SUBTAREAS', async () => {
        if (!proyectoId || !madreId) return;
        // El verbo es PATCH, y no da lo mismo: `archivarTareaApi` usa PATCH y la
        // ruta solo está montada con PATCH, así que un PUT no llega al
        // controlador —lo rechaza Express— y devuelve 404.
        //
        // Esta prueba nació pidiendo PUT. Como no miraba el estado de esta
        // respuesta, el 404 pasaba callado y el fallo aparecía recién en el
        // assert de abajo, donde parecía que el árbol no filtraba las
        // archivadas. Por eso se comprueba el archivado ANTES de mirar el
        // árbol: si falla el paso previo, hay que decirlo en el paso previo.
        const a = await pedir(`/crm/tareas/${madreId}/archivar`, {
            metodo: 'PATCH', cuerpo: { archivar: true } });
        assert.ok(a.estado < 400, `archivar respondió ${a.estado}`);

        const r = await pedir(`/crm/proyectos/${proyectoId}/arbol`);
        assert.equal(r.datos?.tareas?.length, 0,
            'una tarea archivada sigue saliendo en el árbol');
        assert.equal(r.datos?.totalConSubtareas, 0,
            'las subtareas de una madre archivada siguen contando');

        const d = await pedir(`/crm/tareas/${madreId}/archivar`, {
            metodo: 'PATCH', cuerpo: { archivar: false } });
        assert.ok(d.estado < 400, `desarchivar respondió ${d.estado}`);
    });

    test('ARCHIVAR ALCANZA A LA NIETA, NO SOLO A LA HIJA', async () => {
        // El bug que encontró la prueba de arriba. `archivarTarea` bajaba UN
        // nivel (`id = $1 OR parent_id = $1`): archivaba la madre y su hija, y
        // dejaba viva a la nieta. Como el tope real son tres niveles y no dos
        // (§19.5), el caso existe de verdad.
        //
        // Y no quedaba escondida: `arbolDelProyecto` manda a `raices` todo nodo
        // cuyo padre no está en el árbol, así que la nieta huérfana TREPABA al
        // primer nivel y se mostraba como si fuera una tarea principal del
        // proyecto. Se comprueba en la base, que es donde se ve el daño.
        if (!madreId || !nietaId) return;
        await pedir(`/crm/tareas/${madreId}/archivar`, {
            metodo: 'PATCH', cuerpo: { archivar: true } });
        const { rows } = await pool.query(
            `SELECT archivada_at IS NOT NULL AS archivada FROM tarea WHERE id = $1`,
            [nietaId]);
        const eraNieta = rows[0]?.archivada;
        await pedir(`/crm/tareas/${madreId}/archivar`, {
            metodo: 'PATCH', cuerpo: { archivar: false } });
        assert.equal(eraNieta, true,
            'la nieta quedó viva al archivar a su abuela: aparecería como tarea principal del proyecto');

        // Y vuelve entera: desarchivar tiene que deshacer los tres niveles.
        const { rows: v } = await pool.query(
            `SELECT COUNT(*)::int AS vivas FROM tarea
              WHERE id = ANY($1::uuid[]) AND archivada_at IS NULL`,
            [[madreId, hijaId, nietaId]]);
        assert.equal(v[0].vivas, 3, 'desarchivar no devolvió los tres niveles');
    });
});

describe('El estado del tablero', () => {
    test('las tres preguntas de PROY-01, medidas', async () => {
        // Informa, y deja el número por escrito: si alguno cambia, la decisión
        // de diseño que se tomó acá habría que volver a mirarla.
        const { rows: [a] } = await pool.query(`
            SELECT COUNT(*)::int AS en_los_dos_lados
              FROM tarea WHERE proyecto_id IS NOT NULL AND parent_id IS NOT NULL
                AND archivada_at IS NULL`);
        const { rows: [b] } = await pool.query(`
            SELECT COUNT(*)::int AS discrepan
              FROM tarea h JOIN tarea m ON m.id = h.parent_id
             WHERE h.proyecto_id IS DISTINCT FROM m.proyecto_id AND h.archivada_at IS NULL`);
        const { rows: [c] } = await pool.query(`
            SELECT COUNT(*)::int AS nietos FROM tarea a JOIN tarea b ON b.id = a.parent_id
             WHERE b.parent_id IS NOT NULL AND a.archivada_at IS NULL`);
        console.log(`      ℹ ${a.en_los_dos_lados} tareas en proyecto y con madre · ${b.discrepan} discrepan · ${c.nietos} nietos.`);
        assert.equal(b.discrepan, 0,
            'apareció una subtarea con un proyecto distinto al de su madre: el árbol la mostraría en el lugar equivocado');
    });

    test('NO SE PUEDE CREAR UN BISNIETO', async () => {
        // El tope. Si esto deja de rechazar, el árbol crece sin límite y la
        // pantalla se vuelve ilegible.
        if (!nietaId) return;
        const r = await pedir('/crm/tareas', {
            metodo: 'POST', cuerpo: { titulo: 'QA-arbol bisnieta', parentId: nietaId } });
        const id = r.datos?.tarea?.id || r.datos?.id;
        if (id) creadas.push(id);
        assert.equal(r.estado, 400, `dejó crear un cuarto nivel (respondió ${r.estado})`);
    });
});
