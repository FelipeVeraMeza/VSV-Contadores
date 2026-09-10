// ============================================================================
// VÍNCULOS ENTRE TAREAS
// ----------------------------------------------------------------------------
// EL PEDIDO (10-09-2026)
// «En una tarea hay un hijo y ese hijo lo completé; yo puedo vincular ese hijo
// a otro hijo de otra tarea para indicar que está ok?»
//
// DE DÓNDE VIENE
// Las 11 subtareas espejo de Matías apuntaban a su original con un UUID escrito
// a mano EN LA DESCRIPCIÓN. Para el sistema no existía tal vínculo: quedaban dos
// tareas abiertas por decisión, y cerrar una dejaba la otra viva mintiendo.
//
// LO QUE MÁS SE CUIDA ACÁ
//   1. QUE NO CIERRE NADA SOLO. `tarea` no guarda historial de estados, así que
//      un cierre automático equivocado es irreversible. Hay una prueba dedicada.
//   2. EL AISLAMIENTO POR ORGANIZACIÓN. El destino llega por el cuerpo de la
//      petición: sin validar, se podría enlazar una tarea de otro despacho.
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { pedir, pool, cerrar } from '../arnes.mjs';

let A = null, B = null, C = null;      // tareas propias
let ajena = null;                       // tarea de otra organización
const creadas = [];

before(async () => {
    const { rows: ses } = await pool.query(
        `SELECT u.organizacion_id FROM sessions s JOIN usuario u ON u.id = s.usuario_id
          WHERE s.expires_at > NOW() AND u.rol::text = 'Administrador'
          ORDER BY (u.nombre ILIKE '%master%') DESC, s.expires_at DESC LIMIT 1`);
    const org = ses[0]?.organizacion_id || null;

    // Tres tareas de usar y tirar. Se crean por la API para que nazcan bien.
    for (const t of ['QA-vinculo A', 'QA-vinculo B', 'QA-vinculo C']) {
        const r = await pedir('/crm/tareas', { metodo: 'POST', cuerpo: { titulo: t } });
        creadas.push(r.datos?.tarea?.id || r.datos?.id);
    }
    [A, B, C] = creadas;

    const { rows: aj } = await pool.query(
        `SELECT id FROM tarea
          WHERE organizacion_id IS DISTINCT FROM $1::uuid
            AND organizacion_id IS NOT NULL LIMIT 1`, [org]);
    ajena = aj[0]?.id || null;
});

after(async () => {
    // Los vínculos caen solos por ON DELETE CASCADE al borrar las tareas.
    for (const id of creadas) {
        if (id) await pool.query(`DELETE FROM tarea WHERE id = $1`, [id]).catch(() => {});
    }
    await cerrar();
});

describe('Crear vínculos', () => {
    test('SE PUEDE VINCULAR UNA TAREA CON OTRA', async () => {
        // La comprobación que justifica todo el módulo. Si falla, seguimos
        // escribiendo UUID a mano en las descripciones.
        if (!A || !B) return;
        const r = await pedir(`/crm/tareas/${A}/vinculos`, {
            metodo: 'POST', cuerpo: { destinoId: B, tipo: 'duplica', nota: 'prueba' },
        });
        assert.ok(r.estado < 400, `respondió ${r.estado}`);
    });

    test('el vínculo se ve desde LAS DOS tareas', async () => {
        // Media función si solo se viera desde donde se creó: quien abre la otra
        // tarea no se enteraría de que algo la señala.
        if (!A || !B) return;
        const desdeA = await pedir(`/crm/tareas/${A}/vinculos`);
        const desdeB = await pedir(`/crm/tareas/${B}/vinculos`);
        assert.equal(desdeA.datos.vinculos.length, 1, 'no se ve desde el origen');
        assert.equal(desdeB.datos.vinculos.length, 1, 'no se ve desde el destino');
        assert.equal(desdeA.datos.vinculos[0].sentido, 'saliente');
        assert.equal(desdeB.datos.vinculos[0].sentido, 'entrante');
    });

    test('«A bloquea a B» se lee al revés desde B', async () => {
        // La dirección importa: desde B la frase correcta es «bloqueada por A».
        // Sin invertirla, la ficha diría que B bloquea a A, que es lo contrario.
        if (!A || !C) return;
        await pedir(`/crm/tareas/${A}/vinculos`, {
            metodo: 'POST', cuerpo: { destinoId: C, tipo: 'bloquea' },
        });
        const desdeC = await pedir(`/crm/tareas/${C}/vinculos`);
        const v = desdeC.datos.vinculos.find(x => x.tipoCrudo === 'bloquea');
        assert.equal(v.tipo, 'bloqueada_por', `desde el destino dice «${v.tipo}»`);
    });

    test('vincular dos veces lo mismo NO duplica', async () => {
        // Doble clic con la red lenta. Sin el índice único quedarían dos filas
        // idénticas y la ficha mostraría el mismo vínculo repetido.
        if (!A || !B) return;
        const r = await pedir(`/crm/tareas/${A}/vinculos`, {
            metodo: 'POST', cuerpo: { destinoId: B, tipo: 'duplica' },
        });
        assert.ok(r.estado < 400, 'debería responder bien, no con error');
        assert.equal(r.datos.yaExistia, true, 'no avisó de que ya existía');
        const { rows } = await pool.query(
            `SELECT COUNT(*)::int AS n FROM tarea_vinculo
              WHERE origen_id = $1 AND destino_id = $2 AND tipo = 'duplica'`, [A, B]);
        assert.equal(rows[0].n, 1, 'quedaron vínculos duplicados');
    });
});

describe('Lo que se rechaza', () => {
    test('una tarea NO se vincula consigo misma', async () => {
        if (!A) return;
        const r = await pedir(`/crm/tareas/${A}/vinculos`, {
            metodo: 'POST', cuerpo: { destinoId: A, tipo: 'relacionada' },
        });
        assert.equal(r.estado, 400, `respondió ${r.estado}`);
    });

    test('un tipo inventado se rechaza', async () => {
        // Sin esto entra cualquier texto y la ficha no sabe cómo mostrarlo.
        if (!A || !B) return;
        const r = await pedir(`/crm/tareas/${A}/vinculos`, {
            metodo: 'POST', cuerpo: { destinoId: B, tipo: 'loquesea' },
        });
        assert.equal(r.estado, 400, `respondió ${r.estado}`);
    });

    test('NO SE PUEDE VINCULAR UNA TAREA DE OTRA ORGANIZACIÓN', async () => {
        // El candado que importa. El destino llega por el cuerpo del pedido.
        if (!A || !ajena) {
            console.log('      ℹ no hay tareas de otra organización para comprobarlo');
            return;
        }
        const r = await pedir(`/crm/tareas/${A}/vinculos`, {
            metodo: 'POST', cuerpo: { destinoId: ajena, tipo: 'relacionada' },
        });
        assert.equal(r.estado, 400, `respondió ${r.estado} con una tarea ajena`);
        const { rows } = await pool.query(
            `SELECT COUNT(*)::int AS n FROM tarea_vinculo WHERE destino_id = $1`, [ajena]);
        assert.equal(rows[0].n, 0, 'se enlazó una tarea de otro despacho');
    });
});

describe('Sugerencias al completar · lo que NO hace', () => {
    test('dice qué quedaría resuelto', async () => {
        // Es la respuesta al pedido: al completar A, avisa de que B es la misma
        // cosa anotada en otro lado.
        if (!A || !B) return;
        const r = await pedir(`/crm/tareas/${A}/vinculos/sugerencias`);
        assert.ok(r.estado < 400, `respondió ${r.estado}`);
        assert.ok(r.datos.seResuelven.some(x => x.tarea.id === B),
            'no avisó de la tarea duplicada');
    });

    test('NO CIERRA NADA SOLO', async () => {
        // LA PRUEBA MÁS IMPORTANTE DEL ARCHIVO.
        //
        // `tarea` no guarda historial de estados: si un vínculo cerrara algo por
        // error, no habría a qué volver porque el sistema no sabe cómo estaba.
        // Consultar las sugerencias tiene que ser inofensivo.
        if (!A || !B) return;
        const antes = (await pool.query(`SELECT estado FROM tarea WHERE id = $1`, [B])).rows[0].estado;
        await pedir(`/crm/tareas/${A}/vinculos/sugerencias`);
        await pedir(`/crm/tareas/${A}`, { metodo: 'PUT', cuerpo: { estado: 'completada' } });
        const despues = (await pool.query(`SELECT estado FROM tarea WHERE id = $1`, [B])).rows[0].estado;
        assert.equal(despues, antes,
            'completar una tarea cambió sola el estado de la vinculada');
    });

    test('una tarea ya completada no se sugiere', async () => {
        // Ofrecer cerrar lo que ya está cerrado es ruido.
        if (!B || !C) return;
        await pedir(`/crm/tareas/${C}`, { metodo: 'PUT', cuerpo: { estado: 'completada' } });
        const r = await pedir(`/crm/tareas/${B}/vinculos/sugerencias`);
        const todas = [...r.datos.seResuelven, ...r.datos.seDesbloquean];
        assert.ok(!todas.some(x => x.tarea.id === C), 'sugirió una tarea ya completada');
    });
});

describe('Borrar vínculos', () => {
    test('se puede deshacer un vínculo', async () => {
        // Vincular mal tiene que ser reversible; si no, la única salida sería
        // tocar la base a mano.
        if (!A || !B) return;
        const { rows } = await pool.query(
            `SELECT id FROM tarea_vinculo WHERE origen_id = $1 AND destino_id = $2 LIMIT 1`, [A, B]);
        if (!rows.length) return;
        const r = await pedir(`/crm/vinculos/${rows[0].id}`, { metodo: 'DELETE' });
        assert.ok(r.estado < 400, `respondió ${r.estado}`);
        const { rows: quedan } = await pool.query(
            `SELECT COUNT(*)::int AS n FROM tarea_vinculo WHERE id = $1`, [rows[0].id]);
        assert.equal(quedan[0].n, 0, 'el vínculo sigue ahí');
    });

    test('borrar la tarea se lleva sus vínculos', async () => {
        // ON DELETE CASCADE. Sin esto quedarían vínculos apuntando al vacío y la
        // ficha intentaría mostrar una tarea que ya no existe.
        const r = await pedir('/crm/tareas', { metodo: 'POST', cuerpo: { titulo: 'QA-vinculo efimera' } });
        const efimera = r.datos?.tarea?.id || r.datos?.id;
        if (!efimera || !A) return;
        await pedir(`/crm/tareas/${A}/vinculos`, {
            metodo: 'POST', cuerpo: { destinoId: efimera, tipo: 'relacionada' },
        });
        await pool.query(`DELETE FROM tarea WHERE id = $1`, [efimera]);
        const { rows } = await pool.query(
            `SELECT COUNT(*)::int AS n FROM tarea_vinculo
              WHERE origen_id = $1 OR destino_id = $1`, [efimera]);
        assert.equal(rows[0].n, 0, 'quedaron vínculos huérfanos');
    });
});
