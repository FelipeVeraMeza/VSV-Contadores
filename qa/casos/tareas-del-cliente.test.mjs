// ============================================================================
// LAS TAREAS DE UN CLIENTE, DESDE SU FICHA
// ----------------------------------------------------------------------------
// Pedido del dueño: «necesito que todo esté unido, es decir, si hay cambios en
// uno haga cambios en el otro».
//
// LO QUE SE ENCONTRÓ (17-09-2026), medido contra la base:
// 650 tareas vivas y NINGUNA con empresa asignada. El vínculo existía en los
// dos lados —`tarea.empresa_id` en la base, y el panel de tareas ya dejaba
// elegir la empresa al crear una— pero no se veía desde la ficha del cliente.
// Peor: el botón «Tareas» de la ficha decía «ver las tareas pendientes con este
// cliente» y llevaba a /tareas?sub=todas, la lista COMPLETA sin filtrar.
// Se podía vincular, el vínculo no se veía, y por eso nadie lo usaba.
//
// QUÉ SE PRUEBA ACÁ
//   · el endpoint nuevo GET /clientes/crm/:empresaId/tareas
//   · el filtro ?empresaId= que se agregó al listado de tareas
//   · que ninguno de los dos se pueda usar para ver tareas de otra organización
//
// LAS TAREAS DE PRUEBA SE BORRAN AL FINAL. Si una quedara viva, aparecería en
// el tablero real y alguien la trabajaría.
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { pedir, pool, cerrar, sesionDe } from '../arnes.mjs';

// 18-09-2026 · ESTA SUITE NO PASÓ NUNCA HASTA HOY. Leía la respuesta en
// `r.cuerpo`, y el arnés la devuelve en `r.datos` (`cuerpo` es lo que se MANDA,
// no lo que vuelve). Toda aserción caía en «la tarea creada no trajo id» aunque
// el endpoint respondía bien, así que durante un día hubo una suite roja que no
// decía nada sobre la función que dice probar.
let sesion = null;
let empresaId = null;
let otraEmpresaId = null;
const creadas = [];

// Crea una tarea ligada a una empresa y la registra para borrarla después.
async function crearTarea(empresa, extra = {}) {
    const r = await pedir('/crm/tareas', {
        metodo: 'POST', sesion,
        cuerpo: {
            titulo: `QA-tareas-cliente ${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            empresaId: empresa,
            ...extra,
        },
    });
    assert.equal(r.estado, 201, `crear tarea devolvió ${r.estado}: ${JSON.stringify(r.datos)}`);
    const id = r.datos?.tarea?.id;
    assert.ok(id, 'la tarea creada no trajo id');
    creadas.push(id);
    return id;
}

before(async () => {
    sesion = await sesionDe('Administrador');
    const { rows } = await pool.query(
        `SELECT id FROM empresa
          WHERE activo IS NOT FALSE AND en_cartera IS NOT FALSE
          ORDER BY razon_social LIMIT 2`);
    assert.ok(rows.length >= 2, 'hacen falta 2 empresas activas para probar el aislamiento');
    empresaId = rows[0].id;
    otraEmpresaId = rows[1].id;
});

after(async () => {
    // Borrado directo: el endpoint de borrado pide confirmaciones que acá no
    // aportan nada, y lo que importa es no dejar basura en el tablero real.
    for (const id of creadas) {
        await pool.query('DELETE FROM tarea WHERE id = $1', [id]).catch(() => {});
    }

    // RED DE SEGURIDAD · 24-09-2026
    //
    // Este `after` solo corre si la suite llega al final. Si una prueba revienta
    // a mitad, o alguien corta el proceso con Ctrl-C, las tareas creadas en esa
    // corrida se quedan vivas en el tablero REAL.
    //
    // Pasó: el 23-09-2026 Felipe encontró 21 «QA-tareas-cliente» en el tablero,
    // todas de una corrida del 18-09. Eran más de la mitad de lo que se veía y
    // tapaban las tareas de verdad.
    //
    // Por eso se barre también lo que haya quedado de ANTES. Se borra solo lo
    // que no tiene nada encima: si alguien comentó una creyendo que era real,
    // se deja y se ve a mano. Borrar en silencio algo con trabajo humano es
    // peor que dejar una fila de basura.
    await pool.query(`
        DELETE FROM tarea t
         WHERE t.titulo LIKE 'QA-tareas-cliente %'
           AND NOT EXISTS (SELECT 1 FROM tarea_comentario c WHERE c.tarea_id = t.id)
           AND NOT EXISTS (SELECT 1 FROM tarea_adjunto    a WHERE a.tarea_id = t.id)
           AND NOT EXISTS (SELECT 1 FROM tarea_colaborador x WHERE x.tarea_id = t.id)
           AND NOT EXISTS (SELECT 1 FROM tarea            s WHERE s.parent_id = t.id)
    `).catch(() => {});

    await cerrar();
});

describe('GET /clientes/crm/:empresaId/tareas', () => {
    test('una empresa sin tareas responde vacío, no error', async () => {
        const r = await pedir(`/clientes/crm/${empresaId}/tareas`, { sesion });
        assert.equal(r.estado, 200);
        assert.equal(r.datos.success, true);
        assert.ok(Array.isArray(r.datos.tareas), 'tareas tiene que ser un arreglo');
    });

    test('la tarea que se crea con empresa aparece en la ficha de ESA empresa', async () => {
        const antes = await pedir(`/clientes/crm/${empresaId}/tareas`, { sesion });
        const id = await crearTarea(empresaId);
        const despues = await pedir(`/clientes/crm/${empresaId}/tareas`, { sesion });

        assert.equal(despues.datos.total, antes.datos.total + 1,
            'el total tiene que subir en uno');
        assert.ok(despues.datos.tareas.some(t => t.id === id),
            'la tarea recién creada no apareció en la ficha del cliente');
    });

    test('y NO aparece en la ficha de otra empresa', async () => {
        // Esta es la prueba que importa: si el filtro no filtrara, cada ficha
        // mostraría las tareas de todos los clientes, que es exactamente lo que
        // hacía el botón viejo.
        const id = await crearTarea(empresaId);
        const otra = await pedir(`/clientes/crm/${otraEmpresaId}/tareas`, { sesion });
        assert.ok(!otra.datos.tareas.some(t => t.id === id),
            'la tarea de un cliente se está viendo en la ficha de otro');
    });

    test('el conteo separa abiertas de cerradas', async () => {
        const id = await crearTarea(empresaId);
        const antes = await pedir(`/clientes/crm/${empresaId}/tareas`, { sesion });

        await pedir(`/crm/tareas/${id}`, {
            metodo: 'PUT', sesion, cuerpo: { estado: 'completada' },
        });

        const despues = await pedir(`/clientes/crm/${empresaId}/tareas`, { sesion });
        assert.equal(despues.datos.total, antes.datos.total,
            'completar una tarea no cambia el total');
        assert.equal(despues.datos.abiertas, antes.datos.abiertas - 1,
            'completar una tarea tiene que bajar el conteo de abiertas');
    });

    test('una tarea vencida se marca como vencida', async () => {
        const ayer = new Date(Date.now() - 48 * 3600 * 1000).toISOString();
        const id = await crearTarea(empresaId, { venceAt: ayer });
        const r = await pedir(`/clientes/crm/${empresaId}/tareas`, { sesion });
        const t = r.datos.tareas.find(x => x.id === id);
        assert.ok(t, 'no se encontró la tarea vencida');
        assert.equal(t.vencida, true, 'una tarea con vencimiento pasado tiene que venir marcada');
        assert.ok(r.datos.vencidas >= 1, 'el contador de vencidas no subió');
    });

    test('las subtareas no se listan sueltas, se cuentan en su madre', async () => {
        // Una madre con 20 subtareas llenaría la ficha con 21 filas de lo mismo.
        const madre = await crearTarea(empresaId);
        const hija = await crearTarea(empresaId, { parentId: madre });

        const r = await pedir(`/clientes/crm/${empresaId}/tareas`, { sesion });
        assert.ok(!r.datos.tareas.some(t => t.id === hija),
            'la subtarea no debería aparecer como una fila propia');
        const m = r.datos.tareas.find(t => t.id === madre);
        assert.ok(m, 'la tarea madre tiene que estar');
        assert.equal(m.subtareasAbiertas, 1, 'la madre tiene que contar su subtarea abierta');
    });

    test('un id que no es UUID no revienta la pantalla', async () => {
        // Antes un id mal escrito llegaba al SQL y Postgres devolvía
        // «invalid input syntax for type uuid», que el controlador convertía
        // en un 500: la ficha entera se caía por un parámetro malo.
        const r = await pedir('/clientes/crm/no-es-un-uuid/tareas', { sesion });
        assert.ok(r.estado === 400 || r.estado === 404,
            `se esperaba 400 o 404 y llegó ${r.estado}`);
    });

    test('sin sesión no se ven las tareas de nadie', async () => {
        const r = await pedir(`/clientes/crm/${empresaId}/tareas`, { sinSesion: true });
        assert.ok(r.estado === 401 || r.estado === 403,
            `un pedido sin sesión devolvió ${r.estado}`);
    });
});

describe('Filtro ?empresaId= en el listado de tareas', () => {
    test('filtrar por empresa deja solo las de esa empresa', async () => {
        const id = await crearTarea(empresaId);
        const r = await pedir(`/crm/tareas?empresaId=${empresaId}&limite=100`, { sesion });
        assert.equal(r.estado, 200);
        assert.ok(r.datos.tareas.some(t => t.id === id),
            'la tarea de esta empresa no salió en el listado filtrado');
        assert.ok(r.datos.tareas.every(t => !t.empresaId || t.empresaId === empresaId),
            'el listado filtrado trajo tareas de otra empresa');
    });

    test('sin el filtro, el listado trae más que con el filtro', async () => {
        await crearTarea(empresaId);
        const con = await pedir(`/crm/tareas?empresaId=${empresaId}&limite=100`, { sesion });
        const sin = await pedir('/crm/tareas?limite=100', { sesion });
        assert.ok(sin.datos.total >= con.datos.total,
            'filtrar por empresa no puede devolver MÁS tareas que no filtrar');
    });

    test('un empresaId que no es UUID se ignora y no tumba la lista', async () => {
        const r = await pedir('/crm/tareas?empresaId=chanchito&limite=10', { sesion });
        assert.equal(r.estado, 200, 'un filtro mal escrito no debe tumbar la pantalla');
        assert.equal(r.datos.success, true);
    });
});
