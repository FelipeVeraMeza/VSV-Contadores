// ============================================================================
// TICKETS · mejoras del 23-12-2026, por las rutas y sobre un Postgres desechable
// ----------------------------------------------------------------------------
// Lo que se cuida: que la tarjeta de Inicio y la lista digan lo mismo, que el
// tablero no esconda columnas, que el cambio por lote no cierre lo que no debe
// ni llene de avisos, y que quede escrito quién cambió qué.
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { abrirPostgres, ORG, OTRA_ORG } from '../rentaPostgres.mjs';
import { estaAtrasada, diasPara, tareasACsv, FOCOS, cuandoTexto } from '../../src/lib/tareas.js';

let pg; let servidor; let base; let quien; const U = {}; const T = {};
const usuario = async (clave, nombre, rol = 'Consultor', org = ORG) => {
    const [{ id }] = await pg.sql(`INSERT INTO usuario (nombre, rut_encrypted, rut_hash, email_encrypted, email_hash, clave, rol, organizacion_id)
        VALUES ($1, 'x', $2, 'x', $2, 'x', $3, $4) RETURNING id`, [nombre, `h-${clave}`, rol, org]);
    U[clave] = { usuarioId: id, nombre, rol, organizacionId: org };
};
const tarea = async (clave, { resp = 'vic', creador = 'jefe', madre = null, org = ORG, ...x } = {}) => {
    const c = { organizacion_id: org, titulo: `T ${clave}`, responsable_id: resp ? U[resp].usuarioId : null, creado_por: U[creador].usuarioId, parent_id: madre ? T[madre] : null, ...x };
    const k = Object.keys(c);
    [{ id: T[clave] }] = await pg.sql(`INSERT INTO tarea (${k.join(',')}) VALUES (${k.map((_, i) => `$${i + 1}`).join(',')}) RETURNING id`, Object.values(c));
};
const dia = (n, hora = 12) => new Date(new Date(new Date().setHours(hora, 0, 0, 0)).getTime() + n * 86400000);

before(async () => {
    process.env.TZ = 'America/Santiago'; process.env.AVISOS_EMAIL = 'off';
    pg = await abrirPostgres({ esquema: './fixtures/esquema-tickets.sql', migraciones: [] });
    await usuario('jefe', 'Jefa Uno', 'Administrador'); await usuario('vic', 'Víctor Dos'); await usuario('mat', 'Matías Tres'); await usuario('ajeno', 'Ajeno', 'Administrador', OTRA_ORG);
    const { default: rutas } = await import('../../src/routes/crm.routes.js');
    const app = express(); app.use(express.json());
    // La sesión se prueba en su suite; acá se entra directo a cada controlador de la ruta.
    const { listarTareas, actualizarTarea, obtenerTarea, resumenInicio, crearTarea, archivarTarea, agregarComentario, ordenarSubtareas, arbolDelProyecto, eliminarTareasCompletadas } = await import('../../src/controllers/crm.controllers.js');
    const { tareasEnLote } = await import('../../src/controllers/tareasLote.controllers.js');
    assert.ok(rutas.stack.some((r) => r.route?.path === '/tareas/lote' && r.route.stack[0].name === 'requireSession'), 'la ruta de lote existe y exige sesión');
    assert.ok(rutas.stack.findIndex((r) => r.route?.path === '/tareas/lote') < rutas.stack.findIndex((r) => r.route?.path === '/tareas/:id'));
    app.use((req, _r, next) => { req.user = quien; next(); });
    app.get('/tareas/inicio', resumenInicio); app.get('/tareas', listarTareas); app.post('/tareas/lote', tareasEnLote);
    app.post('/tareas', crearTarea); app.delete('/tareas/completadas', eliminarTareasCompletadas); app.patch('/tareas/:id/archivar', archivarTarea); app.post('/tareas/:id/comentarios', agregarComentario); app.put('/tareas/:id/orden-subtareas', ordenarSubtareas); if (arbolDelProyecto) app.get('/proyectos/:id/arbol', arbolDelProyecto);
    app.get('/tareas/:id', obtenerTarea); app.put('/tareas/:id', actualizarTarea);
    servidor = app.listen(0, '127.0.0.1'); await new Promise((ok) => { servidor.once('listening', ok); });
    base = `http://127.0.0.1:${servidor.address().port}`;

    await tarea('madre'); await tarea('hijaAtrasada', { madre: 'madre', vence_at: dia(-3) }); await tarea('hijaHecha', { madre: 'madre', estado: 'completada', completed_at: new Date() });
    await tarea('hijaCancelada', { madre: 'madre', estado: 'cancelada', vence_at: dia(-3) });
    await tarea('hoyTemprano', { vence_at: dia(0, 0) }); await tarea('manana', { vence_at: dia(1) }); await tarea('septimo', { vence_at: dia(7, 23) }); await tarea('octavo', { vence_at: dia(8) });
    await tarea('critica', { prioridad: 'critica', estado: 'en_proceso' }); await tarea('revision', { estado: 'en_revision' });
    await tarea('quieta', { updated_at: dia(-40), created_at: dia(-50) }); await tarea('quietaConversada', { updated_at: dia(-40), created_at: dia(-50) });
    await pg.sql(`INSERT INTO tarea_comentario (tarea_id, usuario_nombre, texto) VALUES ($1, 'x', 'el folio perdido está en la bodega')`, [T.quietaConversada]);
    await tarea('sinResp', { resp: null }); await tarea('madreCerrada', { estado: 'completada', completed_at: dia(-20) }); await tarea('huerfana', { madre: 'madreCerrada' });
    await tarea('deMatias', { resp: 'mat', creador: 'mat' }); await tarea('ajena', { resp: 'ajeno', creador: 'ajeno', org: OTRA_ORG });
    for (let i = 0; i < 70; i++) await tarea(`relleno${i}`, { resp: 'mat' });
});
after(async () => { servidor?.close(); await pg?.cerrar(); });

const pide = async (metodo, ruta, cuerpo, como = 'jefe') => {
    quien = U[como];
    const r = await fetch(base + ruta, { method: metodo, headers: { 'Content-Type': 'application/json' }, body: cuerpo ? JSON.stringify(cuerpo) : undefined });
    return { s: r.status, ...(await r.json().catch(() => ({}))) };
};
const titulos = (r) => r.tareas.map((t) => t.titulo.slice(2)).sort();
const lote = (cuerpo, como) => pide('POST', '/tareas/lote', cuerpo, como);
const estadoDe = async (c) => (await pg.sql('SELECT estado, completed_at, responsable_id, archivada_at, vence_at, prioridad FROM tarea WHERE id = $1', [T[c]]))[0];

describe('Las reglas que comparten servidor y pantalla', () => {
    const ahora = new Date('2026-12-23T18:00:00-03:00');
    test('lo que vence hoy no está atrasado aunque ya pasó la hora; lo cancelado nunca', () => {
        assert.equal(estaAtrasada({ estado: 'pendiente', venceAt: '2026-12-23T09:00:00-03:00' }, ahora), false);
        assert.equal(estaAtrasada({ estado: 'pendiente', venceAt: '2026-12-22T23:59:00-03:00' }, ahora), true);
        assert.equal(estaAtrasada({ estado: 'cancelada', venceAt: '2026-12-01T09:00:00-03:00' }, ahora), false);
        assert.equal(estaAtrasada({ estado: 'pendiente', venceAt: null }, ahora), false);
        assert.equal(diasPara('2026-12-24T00:30:00-03:00', ahora), 1); assert.equal(diasPara('no', ahora), null);
        assert.equal(cuandoTexto('2026-12-24T23:00:00-03:00', ahora), 'mañana');
    });
    test('el Excel no ejecuta lo que alguien escribió en un título', () => {
        const csv = tareasACsv([{ titulo: '=HYPERLINK("x")', estado: 'pendiente', prioridad: 'alta', venceAt: '2026-12-24T12:00:00-03:00' }]);
        assert.match(csv, /"'=HYPERLINK\(""x""\)"/); assert.match(csv, /24-12-2026/); assert.ok(csv.startsWith('﻿Tarea;'));
    });
});

describe('Inicio y la lista dicen lo mismo', () => {
    test('cada tarjeta coincide con lo que se ve al entrar', async () => {
        for (const [como, ambito] of [['vic', 'asignadas'], ['jefe', 'todas'], ['jefe', 'equipo'], ['mat', 'asignadas']]) {
            const { resumen } = await pide('GET', `/tareas/inicio?ambito=${ambito}&subtareas=1`, null, como);
            for (const [foco, n] of Object.entries({ atrasadas: resumen.vencidas, hoy: resumen.vencen_hoy, proximas: resumen.proximas, criticas: resumen.criticas, recientes: resumen.recientes, quietas: resumen.quietas, sin_fecha: resumen.sin_fecha, sin_responsable: resumen.sin_responsable, madre_cerrada: resumen.madre_cerrada })) {
                const l = await pide('GET', `/tareas?ambito=${ambito}&foco=${foco}`, null, como);
                assert.equal(l.total, n, `${como}/${ambito}/${foco}: Inicio dice ${n} y la lista trae ${l.total}`);
            }
            assert.equal((await pide('GET', `/tareas?ambito=${ambito}&estado=activas`, null, como)).total, resumen.activas);
        }
    });
    test('cada foco trae justo lo suyo', async () => {
        const f = async (foco, extra = '') => titulos(await pide('GET', `/tareas?ambito=asignadas&foco=${foco}${extra}`, null, 'vic'));
        assert.deepEqual(await f('atrasadas'), ['hijaAtrasada'], 'ni la cancelada ni la de hoy');
        assert.deepEqual(await f('hoy'), ['hoyTemprano']); assert.deepEqual(await f('proximas'), ['manana', 'septimo']);
        assert.deepEqual(await f('criticas'), ['critica']); assert.deepEqual(await f('quietas'), ['quieta'], 'un comentario es movimiento');
        assert.deepEqual(await f('madre_cerrada'), ['huerfana']); assert.deepEqual(await f('recientes'), ['hijaHecha']);
        assert.deepEqual(titulos(await pide('GET', '/tareas?ambito=equipo&foco=sin_responsable')), ['sinResp']);
        assert.deepEqual(titulos(await pide('GET', '/tareas?ambito=todas&foco=creadas', null, 'mat')), ['deMatias']);
        assert.equal((await pide('GET', "/tareas?ambito=equipo&foco=x'%20OR%201=1")).s, 200, 'un foco inventado no filtra ni rompe');
        assert.equal((await pide('GET', '/tareas?ambito=equipo&foco=constructor&orden=toString')).s, 200);
    });
    test('sin pedir subtareas, Inicio responde como siempre', async () => {
        assert.equal((await pide('GET', '/tareas/inicio?ambito=asignadas', null, 'vic')).resumen.vencidas, 0);
        assert.equal((await pide('GET', '/tareas/inicio?ambito=asignadas&subtareas=1', null, 'vic')).vencidas[0].padreTitulo, 'T madre');
        assert.equal((await pide('GET', '/tareas/inicio?ambito=equipo', null, 'vic')).s, 403);
    });
});

describe('La lista', () => {
    test('el avance no cuenta canceladas y avisa las hijas atrasadas', async () => {
        const m = (await pide('GET', '/tareas?ambito=equipo&q=T%20madre&soloRaiz=1')).tareas.find((t) => t.titulo === 'T madre');
        assert.deepEqual([m.subtareasHechas, m.subtareasTotal, m.subtareasAtrasadas], [1, 2, 1]);
        const d = await pide('GET', `/tareas/${T.madre}`);
        assert.deepEqual([d.tarea.subtareasHechas, d.tarea.subtareasTotal], [1, 2]); assert.equal(d.tarea.creadoPorNombre, 'Jefa Uno');
    });
    test('busca también en los comentarios y en la madre', async () => {
        assert.deepEqual(titulos(await pide('GET', '/tareas?ambito=equipo&q=folio%20perdido')), ['quietaConversada']);
        assert.ok(titulos(await pide('GET', '/tareas?ambito=equipo&q=T%20madreCerrada')).includes('huerfana'));
        assert.equal((await pide('GET', '/tareas?ambito=equipo&q=100%25_')).total, 0);
    });
    test('un solo estado, y ordenar por columna', async () => {
        assert.deepEqual(titulos(await pide('GET', '/tareas?ambito=equipo&estado=en_revision')), ['revision']);
        assert.deepEqual(titulos(await pide('GET', '/tareas?ambito=equipo&estado=cancelada')), ['hijaCancelada']);
        const t = (await pide('GET', '/tareas?ambito=asignadas&orden=titulo&limite=500', null, 'vic')).tareas.map((x) => x.titulo.toLowerCase());
        assert.deepEqual(t, [...t].sort()); assert.ok(t.length > 5);
        assert.equal((await pide('GET', '/tareas?ambito=equipo&orden=prioridad')).tareas[0].titulo, 'T critica');
    });
    test('paginar no repite ni pierde ninguna, con cualquier orden', async () => {
        for (const orden of ['', 'vence', 'actualizada', 'responsable']) {
            const vistos = new Set(); let d = 0; let total = 1;
            while (d < total) { const r = await pide('GET', `/tareas?ambito=equipo&orden=${orden}&limite=30&desplazamiento=${d}`); total = r.total; r.tareas.forEach((t) => vistos.add(t.id)); d += 30; }
            assert.equal(vistos.size, total, `orden «${orden}»`);
        }
    });
    test('el tablero reparte el cupo: con 70 pendientes, las otras columnas se ven', async () => {
        const viejo = await pide('GET', '/tareas?ambito=equipo&limite=60');
        assert.ok(!viejo.tareas.some((t) => t.estado === 'en_revision'), 'así fallaba: las primeras 60 eran todas pendientes');
        const r = await pide('GET', '/tareas?ambito=equipo&porColumna=10');
        const n = (e) => r.tareas.filter((t) => t.estado === e).length;
        assert.equal(n('pendiente'), 10); const cuantas = Object.fromEntries(r.porEstado.map((x) => [x.estado, x.n])); assert.ok(cuantas.pendiente > 70); assert.equal(n('en_revision'), 1); assert.equal(n('en_proceso'), 1); assert.equal(r.hayMas, true);
        assert.equal(Object.values(cuantas).reduce((a, b) => a + b, 0), r.total);
    });
    test('el árbol sin lo cerrado conserva la madre cerrada que tiene hijas abiertas', async () => {
        const t = titulos(await pide('GET', '/tareas?ambito=asignadas&ramas=abiertas&limite=500', null, 'vic'));
        assert.ok(t.includes('madreCerrada') && t.includes('huerfana') && t.includes('madre'));
        assert.ok(!t.includes('hijaHecha') && !t.includes('hijaCancelada'));
    });
});

describe('Editar', () => {
    test('se puede quitar el responsable, y lo que no se manda no se toca', async () => {
        await pide('PUT', `/tareas/${T.octavo}`, { prioridad: 'alta' }); assert.equal((await estadoDe('octavo')).responsable_id, U.vic.usuarioId);
        assert.equal((await pide('PUT', `/tareas/${T.octavo}`, { responsableId: null })).tarea.responsableId, null);
        await pide('PUT', `/tareas/${T.octavo}`, { responsableId: U.vic.usuarioId });
    });
    test('queda quién cambió qué, sin el texto de la descripción', async () => {
        await pide('PUT', `/tareas/${T.revision}`, { estado: 'completada', descripcion: 'clave: SECRETO123' }, 'mat');
        await pide('PUT', `/tareas/${T.revision}`, { estado: 'completada' }, 'mat');
        const { historial } = await pide('GET', `/tareas/${T.revision}`);
        assert.equal(historial.length, 1, 'guardar lo mismo no se anota');
        assert.equal(historial[0].quien, 'Matías Tres'); assert.match(historial[0].texto, /Estado: En revisión → Finalizada · Cambió la descripción/);
        assert.equal((await pg.sql(`SELECT count(*)::int n FROM bitacora_sistema WHERE descripcion LIKE '%SECRETO%' OR detalle::text LIKE '%SECRETO%'`))[0].n, 0);
        const o = (await pide('GET', `/tareas/${T.octavo}`)).historial.map((h) => h.texto);
        assert.deepEqual(o, ['Responsable: sin responsable → Víctor Dos', 'Responsable: Víctor Dos → sin responsable', 'Prioridad: Media → Alta']);
    });
});

describe('Cambiar varias a la vez', () => {
    const avisos = (c) => pg.sql(`SELECT tipo, titulo, descripcion, entidad_id FROM notificacion WHERE usuario_id = $1 ORDER BY created_at`, [U[c].usuarioId]);
    test('datos malos: 400 y nada cambia', async () => {
        for (const x of [{}, { ids: [], accion: 'estado', valor: 'completada' }, { ids: ['x'], accion: 'estado', valor: 'completada' }, { ids: [T.manana], accion: 'borrar' }, { ids: [T.manana], accion: 'constructor' },
            { ids: [T.manana], accion: 'estado', valor: 'hecha' }, { ids: [T.manana], accion: 'estado' }, { ids: [T.manana], accion: 'vence', valor: 'ayer' }, { ids: [T.manana], accion: 'responsable', valor: U.ajeno.usuarioId },
            { ids: [T.manana], accion: 'proyecto', valor: 'x' }, { ids: [T.manana], accion: 'archivar', valor: 'si' }, { ids: [T.manana], accion: 'estado', valor: 'completada', motivo: 9 }]) {
            assert.equal((await lote(x)).s, 400, JSON.stringify(x));
        }
        assert.equal((await lote({ ids: Array.from({ length: 201 }, (_, i) => `${String(i).padStart(8, '0')}-1111-4111-8111-111111111111`), accion: 'estado', valor: 'completada' })).s, 400);
        assert.equal((await estadoDe('manana')).estado, 'pendiente');
    });
    test('un solo aviso por persona, y se puede deshacer', async () => {
        await pg.sql('DELETE FROM notificacion');
        const ids = Array.from({ length: 5 }, (_, i) => T[`relleno${i}`]);
        const r = await lote({ ids, accion: 'responsable', valor: U.vic.usuarioId, motivo: 'Reparto de fin de año' });
        assert.equal(r.hechas, 5); const a = await avisos('vic'); assert.equal(a.length, 1); assert.equal(a[0].titulo, 'Jefa Uno te pasó 5 tareas'); assert.match(a[0].descripcion, /y 2 más$/);
        assert.equal((await pg.sql(`SELECT count(*)::int n FROM tarea_comentario WHERE texto = 'Reparto de fin de año'`))[0].n, 5);
        const v = await lote({ ids, accion: 'responsable', porTarea: r.anteriores });
        assert.equal(v.hechas, 5); assert.equal((await estadoDe('relleno0')).responsable_id, U.mat.usuarioId);
        assert.match((await pide('GET', `/tareas/${T.relleno0}`)).historial[1].texto, /Matías Tres → Víctor Dos/);
    });
    test('no completa una madre con hijas abiertas; con todas elegidas, sí', async () => {
        const r = await lote({ ids: [T.madre, T.manana], accion: 'estado', valor: 'completada' });
        assert.equal(r.hechas, 1); assert.equal(r.omitidas[0].titulo, 'T madre'); assert.match(r.omitidas[0].motivo, /1 subtarea abierta/); assert.equal((await estadoDe('madre')).estado, 'pendiente');
        assert.ok((await estadoDe('manana')).completed_at);
        assert.equal((await lote({ ids: [T.madre, T.hijaAtrasada], accion: 'estado', valor: 'completada' })).hechas, 2);
        const back = await lote({ ids: [T.madre, T.hijaAtrasada], accion: 'estado', porTarea: { [T.madre]: 'pendiente', [T.hijaAtrasada]: 'en_proceso' } });
        assert.equal(back.hechas, 2); const h = await estadoDe('hijaAtrasada'); assert.equal(h.estado, 'en_proceso'); assert.equal(h.completed_at, null);
    });
    test('archivar se lleva las hijas y recuperarla las devuelve', async () => {
        const r = await lote({ ids: [T.madre], accion: 'archivar', valor: true }); assert.equal(r.hechas, 1); assert.equal(r.arrastradas, 3); assert.ok((await estadoDe('hijaHecha')).archivada_at);
        assert.equal((await lote({ ids: [T.madre], accion: 'archivar', porTarea: r.anteriores })).hechas, 1); assert.equal((await estadoDe('hijaHecha')).archivada_at, null);
    });
    test('fecha sin zona es hora de Chile y se puede quitar', async () => {
        await lote({ ids: [T.critica], accion: 'vence', valor: '2026-12-30T18:00' }); assert.equal(new Date((await estadoDe('critica')).vence_at).toISOString(), '2026-12-30T21:00:00.000Z');
        await lote({ ids: [T.critica], accion: 'vence', valor: null }); assert.equal((await estadoDe('critica')).vence_at, null);
    });
    test('nadie cambia lo que no ve: ni de otra organización ni de otra persona', async () => {
        const a = await lote({ ids: [T.ajena, T.hoyTemprano], accion: 'prioridad', valor: 'baja' }); assert.equal(a.hechas, 1); assert.equal(a.omitidas[0].cuantas, 1); assert.equal((await estadoDe('ajena')).prioridad, 'media');
        const b = await lote({ ids: [T.deMatias], accion: 'prioridad', valor: 'baja' }, 'vic'); assert.equal(b.hechas, 0); assert.equal((await estadoDe('deMatias')).prioridad, 'media');
        assert.equal((await lote({ ids: [T.quieta], accion: 'prioridad', valor: 'alta' }, 'vic')).hechas, 1);
    });
});
describe('Lo que ya funcionaba sigue igual', () => {
    const crear = async (cuerpo, como) => (await pide('POST', '/tareas', cuerpo, como));
    let m; let h; let n;
    test('crear: la hija hereda responsable; hasta tres niveles', async () => {
        m = (await crear({ titulo: 'Madre R', responsableId: U.vic.usuarioId })).tarea.id;
        const hija = await crear({ titulo: 'Hija R', parentId: m }); assert.equal(hija.s, 201); h = hija.tarea.id; assert.equal(hija.tarea.responsableId, U.vic.usuarioId);
        n = (await crear({ titulo: 'Nieta R', parentId: h })).tarea.id;
        assert.equal((await crear({ titulo: 'Bisnieta', parentId: n })).s, 400); assert.equal((await crear({ titulo: ' ' })).s, 400); assert.equal((await crear({ titulo: 'x'.repeat(201) })).s, 400);
    });
    test('recolgar: ni a sí misma, ni a su hija, ni más allá del tercer nivel; sacarla sí', async () => {
        assert.equal((await pide('PUT', `/tareas/${m}`, { parentId: m })).s, 400); assert.equal((await pide('PUT', `/tareas/${m}`, { parentId: h })).s, 400);
        assert.equal((await pide('PUT', `/tareas/${m}`, { parentId: T.quieta })).s, 400, 'arrastra una nieta');
        const suelta = (await crear({ titulo: 'Suelta R' })).tarea.id;
        assert.equal((await pide('PUT', `/tareas/${suelta}`, { parentId: h })).s, 200); assert.equal((await pide('PUT', `/tareas/${suelta}`, { parentId: n })).s, 400);
        assert.equal((await pide('PUT', `/tareas/${suelta}`, { parentId: null })).tarea.parentId, null);
        assert.match((await pide('GET', `/tareas/${suelta}`)).historial[0].texto, /Tarea madre: Hija R → ninguna/);
    });
    test('completar la madre avisa de las abiertas y las cierra solo si se confirma', async () => {
        const r = await pide('PUT', `/tareas/${m}`, { estado: 'completada' }); assert.equal(r.s, 409); assert.equal(r.hijasAbiertas, 2);
        assert.equal((await pide('PUT', `/tareas/${m}`, { estado: 'completada', cerrarHijas: true })).s, 200);
        assert.equal((await pg.sql('SELECT estado FROM tarea WHERE id = $1', [n]))[0].estado, 'completada'); await pide('PUT', `/tareas/${m}`, { estado: 'pendiente' });
    });
    test('traspasar con cascada, colaboradores y borrar la fecha', async () => {
        const r = await pide('PUT', `/tareas/${m}`, { responsableId: U.mat.usuarioId, cascadaResponsable: true }); assert.equal(r.subtareasReasignadas, 2);
        assert.equal((await pide('PUT', `/tareas/${m}`, { colaboradores: [U.vic.usuarioId, U.vic.usuarioId] })).tarea.colaboradores.length, 1);
        assert.ok(titulos(await pide('GET', '/tareas?ambito=colaboro', null, 'vic')).includes('dre R')); assert.equal((await pide('PUT', `/tareas/${m}`, { colaboradores: [] })).tarea.colaboradores.length, 0);
        await pide('PUT', `/tareas/${m}`, { venceAt: '2026-12-30T18:00' }); assert.equal((await pide('PUT', `/tareas/${m}`, { venceAt: null })).tarea.venceAt, null);
    });
    test('archivar y recuperar toda la rama; comentar una vez aunque llegue dos', async () => {
        assert.equal((await pide('PATCH', `/tareas/${m}/archivar`, { archivar: true })).subtareas, 2); assert.equal((await pide('GET', '/tareas?ambito=equipo&archivadas=solo')).total, 3);
        await pide('PATCH', `/tareas/${m}/archivar`, { archivar: false });
        await Promise.all([1, 2].map(() => pide('POST', `/tareas/${m}/comentarios`, { texto: 'uno solo' }))); assert.equal((await pide('GET', `/tareas/${m}`)).comentarios.length, 1);
    });
    test('mover de proyecto se lleva las hijas, y una de otra organización no existe', async () => {
        const [{ id: p }] = await pg.sql(`INSERT INTO proyecto (organizacion_id, nombre) VALUES ($1, 'Proyecto QA') RETURNING id`, [ORG]);
        assert.equal((await pide('PUT', `/tareas/${m}`, { proyectoId: p })).subtareasMovidas, 2); assert.equal((await lote({ ids: [m], accion: 'proyecto', valor: null })).arrastradas, 2);
        assert.equal((await pide('GET', `/tareas/${m}`, null, 'ajeno')).s, 404); assert.equal((await pide('PUT', `/tareas/${m}`, { titulo: 'x' }, 'ajeno')).s, 404);
    });
    test('dos personas en la misma descripción: la segunda no pisa a la primera', async () => {
        assert.equal((await pide('PUT', `/tareas/${m}`, { descripcion: 'de Vic', descripcionBase: '' })).s, 200);
        const r = await pide('PUT', `/tareas/${m}`, { descripcion: 'de Mat', descripcionBase: '' }); assert.equal(r.s, 409); assert.equal(r.descripcionActual, 'de Vic');
        assert.equal((await pide('PUT', `/tareas/${m}`, { descripcion: 'de Vic y Mat', descripcionBase: 'de Vic\r\n' })).s, 200); assert.equal((await pide('PUT', `/tareas/${m}`, { descripcion: 'sin base' })).s, 200, 'quien no manda base sigue igual');
    });
    test('limpiar las completadas las archiva: no borra ninguna, ni toca madres ni ajenas', async () => {
        const total = async () => (await pg.sql('SELECT count(*)::int n FROM tarea'))[0].n; const antes = await total();
        const mia = (await crear({ titulo: 'Lista R' })).tarea.id; await pide('PUT', `/tareas/${mia}`, { estado: 'completada' });
        const r = await pide('DELETE', '/tareas/completadas'); assert.ok(r.archivadas >= 1); assert.equal(await total(), antes + 1);
        const [f] = await pg.sql('SELECT estado, archivada_at FROM tarea WHERE id = $1', [mia]); assert.equal(f.estado, 'completada'); assert.ok(f.archivada_at);
    });
    test('ordenar las hijas a mano', async () => {
        const ids = []; for (const x of ['a', 'b', 'c']) ids.push((await crear({ titulo: `Orden ${x}`, parentId: T.quieta })).tarea.id);
        assert.equal((await pide('PUT', `/tareas/${T.quieta}/orden-subtareas`, { orden: [ids[2], ids[0], ids[1]] })).s, 200);
        assert.deepEqual((await pide('GET', `/tareas/${T.quieta}`)).subtareas.map((x) => x.titulo.slice(-1)), ['c', 'a', 'b']);
    });
});
test('la pantalla lee los nombres que de verdad llegan (el cliente los pasa a camelCase)', async () => {
    const { mapperToCamel } = await import('../../src/lib/mappers.js'); const { readFileSync } = await import('node:fs');
    const { resumen } = mapperToCamel(await pide('GET', '/tareas/inicio?ambito=equipo&subtareas=1'));
    const usados = [...readFileSync(new URL('../../src/components/tareas/InicioPanel.jsx', import.meta.url), 'utf8').matchAll(/\br\.([a-zA-Z_]+)/g)].map((m) => m[1]).filter((k) => !['json'].includes(k));
    assert.ok(usados.length > 12); for (const k of new Set(usados)) assert.ok(k in resumen, `Inicio lee «${k}» y no llega`);
});
test('todos los focos tienen nombre y condición', async () => {
    const { condicionFoco } = await import('../../src/services/tareas/filtros.js');
    for (const f of Object.keys(FOCOS)) assert.ok(condicionFoco(f, 1), f);
});
