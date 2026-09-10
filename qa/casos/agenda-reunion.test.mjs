// ============================================================================
// AGENDA DE REUNIÓN · el temario y los acuerdos
// ----------------------------------------------------------------------------
// Del pedido del 09-09-2026: «¿podemos agregar qué tareas vamos a ver? se
// añaden tareas y se pueden colocar listo o comentarios al respecto».
//
// LO QUE MÁS SE CUIDA ACÁ SON DOS COSAS:
//
// 1. QUE EL COMENTARIO LLEGUE A LA TAREA. Esa es la razón de ser de todo esto:
//    si el acuerdo se queda dentro de la reunión, no sirve de nada — es el
//    mismo textarea de antes con otra forma. La prueba lo verifica leyendo la
//    tarea, no la reunión.
//
// 2. QUE LA REUNIÓN NO MUEVA EL ESTADO REAL DE LA TAREA. `tarea` no guarda
//    historial de estados: un cambio hecho por error no se puede deshacer. Si
//    alguna prueba de abajo detecta que marcar «Lista» cambió `tarea.estado`,
//    es un fallo, no una mejora.
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { pedir, pool, cerrar, sesionDe } from '../arnes.mjs';

let reunionId = null;
let tareaId = null;
let otraTareaId = null;

before(async () => {
  // La reunión tiene que ser del MISMO usuario con el que `pedir()` va a hablar,
  // o el servidor responde 404 —correctamente— porque no la creó ni está
  // invitado.
  //
  // SE PIDE LA SESIÓN AL ARNÉS, no se replica su criterio a mano.
  //
  // Copiar el ORDER BY funcionaba hasta que el arnés cambió el suyo: el
  // 10-09-2026 pasó a preferir «Administrador master» sobre la sesión más
  // nueva —para que lo que escribe una herramienta no quede firmado por una
  // persona real— y esta prueba siguió creando la reunión para el otro
  // usuario. Trece pruebas en rojo, otra vez, por un permiso que funcionaba.
  //
  // Dos copias del mismo criterio son dos cosas que se separan. Con
  // `sesionDe()` hay una sola.
  const s = await sesionDe('Administrador');
  const u = s ? [{ usuario_id: s.usuario_id, organizacion_id: s.organizacion_id }] : [];
  if (!u.length) return;
  const { usuario_id, organizacion_id } = u[0];

  const { rows: r } = await pool.query(
    `INSERT INTO reunion (organizacion_id, titulo, sala, estado, creado_por, duracion_min)
     VALUES ($1, '[PRUEBA] agenda de reunión', $2, 'agendada', $3, 30)
     RETURNING id`,
    [organizacion_id, 'vsv-prueba-' + Date.now(), usuario_id]);
  reunionId = r[0].id;

  const { rows: t } = await pool.query(
    `SELECT id FROM tarea
      WHERE organizacion_id = $1 AND archivada_at IS NULL
        AND estado NOT IN ('completada','cancelada')
      ORDER BY created_at DESC LIMIT 2`, [organizacion_id]);
  tareaId = t[0]?.id || null;
  otraTareaId = t[1]?.id || null;
});

after(async () => {
  // La reunión de prueba se borra; `reunion_tarea` cae con ella por CASCADE.
  // Los comentarios que se crearon en las tareas reales SÍ se limpian a mano:
  // son de una prueba y no deben quedar en el historial de una tarea de verdad.
  if (reunionId) {
    await pool.query(
      `DELETE FROM tarea_comentario WHERE texto LIKE '[PRUEBA]%'`).catch(() => {});
    await pool.query(`DELETE FROM reunion WHERE id = $1`, [reunionId]).catch(() => {});
  }
  await cerrar();
});

describe('El temario de una reunión', () => {
  test('empieza vacío', async () => {
    if (!reunionId) return;
    const r = await pedir(`/reuniones/${reunionId}/agenda`);
    assert.equal(r.estado, 200, `respondió ${r.estado}`);
    assert.deepEqual(r.datos.agenda, [], 'una reunión nueva no debería traer temario');
    assert.equal(r.datos.resumen.total, 0);
  });

  test('se agrega una tarea', async () => {
    if (!reunionId || !tareaId) return;
    const r = await pedir(`/reuniones/${reunionId}/agenda`, {
      metodo: 'POST', cuerpo: { tareaId },
    });
    assert.equal(r.estado, 201, `respondió ${r.estado}`);
    assert.equal(r.datos.item.tareaId, tareaId);
    assert.ok(r.datos.item.titulo, 'el item no trae el título de la tarea');
  });

  test('agregar la misma tarea dos veces no la duplica', async () => {
    // La clave primaria lo garantiza; se comprueba que el controlador lo trate
    // como «ya estaba» y no como un error.
    if (!reunionId || !tareaId) return;
    const r = await pedir(`/reuniones/${reunionId}/agenda`, {
      metodo: 'POST', cuerpo: { tareaId },
    });
    assert.ok(r.estado < 400, `respondió ${r.estado} al repetir`);
    const lista = await pedir(`/reuniones/${reunionId}/agenda`);
    assert.equal(lista.datos.agenda.length, 1, 'quedó duplicada en el temario');
  });

  test('el temario trae lo necesario para dibujar la fila sin pedir la tarea aparte', async () => {
    if (!reunionId || !tareaId) return;
    const r = await pedir(`/reuniones/${reunionId}/agenda`);
    const item = r.datos.agenda[0];
    for (const campo of ['titulo', 'estado', 'prioridad']) {
      assert.ok(item[campo] !== undefined, `falta «${campo}» en el item del temario`);
    }
  });

  test('una tarea inventada se rechaza', async () => {
    if (!reunionId) return;
    const r = await pedir(`/reuniones/${reunionId}/agenda`, {
      metodo: 'POST', cuerpo: { tareaId: '00000000-0000-0000-0000-000000000000' },
    });
    assert.equal(r.estado, 404, `respondió ${r.estado} con una tarea que no existe`);
  });
});

describe('Marcar y acordar durante la reunión', () => {
  test('marcar revisada deja la marca y su fecha', async () => {
    if (!reunionId || !tareaId) return;
    const r = await pedir(`/reuniones/${reunionId}/agenda/${tareaId}`, {
      metodo: 'PATCH', cuerpo: { revisada: true },
    });
    assert.equal(r.estado, 200, `respondió ${r.estado}`);
    assert.equal(r.datos.item.revisada, true);
    assert.ok(r.datos.item.revisadaAt, 'no quedó la fecha de revisión');
  });

  test('EL ACUERDO QUEDA EN EL HISTORIAL DE LA TAREA', async () => {
    // La prueba que justifica todo el módulo. Se escribe el acuerdo desde la
    // REUNIÓN y se lee desde la TAREA: si no aparece ahí, esto no sirve.
    if (!reunionId || !tareaId) return;
    const texto = '[PRUEBA] Se acordó revisar esto la próxima semana.';
    const r = await pedir(`/reuniones/${reunionId}/agenda/${tareaId}`, {
      metodo: 'PATCH', cuerpo: { comentario: texto },
    });
    assert.equal(r.estado, 200, `respondió ${r.estado}`);

    const { rows } = await pool.query(
      `SELECT texto FROM tarea_comentario WHERE tarea_id = $1 AND texto = $2`,
      [tareaId, texto]);
    assert.equal(rows.length, 1,
      'el acuerdo NO llegó al historial de la tarea: la trazabilidad no funciona');
  });

  test('el acuerdo se puede recorrer de vuelta, de la reunión al comentario', async () => {
    if (!reunionId || !tareaId) return;
    const r = await pedir(`/reuniones/${reunionId}/agenda`);
    const item = r.datos.agenda.find(i => i.tareaId === tareaId);
    assert.ok(item.comentarioId, 'la fila no apunta al comentario que se creó');
    assert.ok(item.comentario?.includes('[PRUEBA]'), 'no devuelve el texto del acuerdo');
  });

  test('MARCAR «LISTA» NO CAMBIA EL ESTADO REAL DE LA TAREA', async () => {
    // El candado que más importa: `tarea` no guarda historial de estados, así
    // que un cambio automático hecho por error no se puede deshacer.
    if (!reunionId || !tareaId) return;
    const antes = await pool.query(`SELECT estado FROM tarea WHERE id = $1`, [tareaId]);

    await pedir(`/reuniones/${reunionId}/agenda/${tareaId}`, {
      metodo: 'PATCH', cuerpo: { estadoAlCierre: 'completada' },
    });

    const despues = await pool.query(`SELECT estado FROM tarea WHERE id = $1`, [tareaId]);
    assert.equal(despues.rows[0].estado, antes.rows[0].estado,
      'la reunión movió el estado real de la tarea: eso no se puede deshacer');
  });

  test('marcar solo la casilla NO borra el acuerdo ya escrito', async () => {
    // El COALESCE del UPDATE. Sin él, mandar `{revisada:false}` dejaría el
    // comentario en NULL y se perdería lo que se acordó hace un minuto.
    if (!reunionId || !tareaId) return;
    await pedir(`/reuniones/${reunionId}/agenda/${tareaId}`, {
      metodo: 'PATCH', cuerpo: { revisada: false },
    });
    const r = await pedir(`/reuniones/${reunionId}/agenda`);
    const item = r.datos.agenda.find(i => i.tareaId === tareaId);
    assert.ok(item.comentario, 'se perdió el acuerdo al marcar la casilla');
    assert.equal(item.estadoAlCierre, 'completada', 'se perdió el estado de cierre');
  });

  test('un estado de cierre inventado se rechaza', async () => {
    if (!reunionId || !tareaId) return;
    const r = await pedir(`/reuniones/${reunionId}/agenda/${tareaId}`, {
      metodo: 'PATCH', cuerpo: { estadoAlCierre: 'inventado' },
    });
    assert.equal(r.estado, 400, `respondió ${r.estado} con un estado que no existe`);
  });
});

describe('El resumen para el acta', () => {
  test('cuenta lo que de verdad hay en el temario', async () => {
    if (!reunionId || !otraTareaId) return;
    await pedir(`/reuniones/${reunionId}/agenda`, { metodo: 'POST', cuerpo: { tareaId: otraTareaId } });
    await pedir(`/reuniones/${reunionId}/agenda/${otraTareaId}`, {
      metodo: 'PATCH', cuerpo: { estadoAlCierre: 'bloqueada' },
    });
    const r = await pedir(`/reuniones/${reunionId}/agenda`);
    const { resumen, agenda } = r.datos;
    assert.equal(resumen.total, agenda.length, 'el total no cuadra con las filas');
    assert.equal(resumen.bloqueadas, 1, 'no contó la bloqueada');
    assert.equal(resumen.completadas, 1, 'no contó la completada');
  });
});

describe('Trazabilidad al revés · desde la tarea', () => {
  test('una tarea dice en qué reuniones se habló de ella', async () => {
    if (!tareaId) return;
    const r = await pedir(`/reuniones/tarea/${tareaId}/reuniones`);
    assert.equal(r.estado, 200, `respondió ${r.estado}`);
    const mia = (r.datos.reuniones || []).find(x => x.id === reunionId);
    assert.ok(mia, 'la tarea no encuentra la reunión donde se la revisó');
    assert.ok(mia.comentario?.includes('[PRUEBA]'), 'no trae lo que se acordó');
  });
});

describe('Permisos', () => {
  test('sin sesión no se ve el temario', async () => {
    if (!reunionId) return;
    const r = await pedir(`/reuniones/${reunionId}/agenda`, { sinSesion: true });
    assert.equal(r.estado, 401, `respondió ${r.estado} sin sesión`);
  });

  test('una reunión ajena no muestra su temario', async () => {
    // Se pide el temario de una reunión que existe pero de otra organización o
    // sin invitación: tiene que responder 404, no el contenido.
    // El usuario tiene que ser EL MISMO que usa `pedir()`, si no la consulta
    // busca «ajena para cualquiera» y puede devolver una que sí es suya.
    // Se pregunta al arnés en vez de repetir su criterio de elección acá: dos
    // copias de la misma regla se separan en cuanto una cambia.
    const yo = await sesionDe('Administrador');
    if (!yo) return;
    const { rows } = await pool.query(
      `SELECT r.id FROM reunion r
        WHERE r.creado_por IS DISTINCT FROM $1::uuid
          AND NOT EXISTS (SELECT 1 FROM reunion_participante rp
                           WHERE rp.reunion_id = r.id AND rp.usuario_id = $1::uuid)
        LIMIT 1`, [yo.usuario_id]);
    if (!rows.length) {
      console.log('      ℹ no hay una reunión ajena para comprobarlo');
      return;
    }
    const r = await pedir(`/reuniones/${rows[0].id}/agenda`);
    assert.equal(r.estado, 404, `respondió ${r.estado} con una reunión ajena`);
  });

  test('quitar del temario NO borra el comentario de la tarea', async () => {
    // Sacar una tarea del temario no desdice lo que se acordó: el comentario es
    // parte del historial de la tarea.
    if (!reunionId || !otraTareaId) return;
    const texto = '[PRUEBA] acuerdo que debe sobrevivir.';
    await pedir(`/reuniones/${reunionId}/agenda/${otraTareaId}`, {
      metodo: 'PATCH', cuerpo: { comentario: texto },
    });
    await pedir(`/reuniones/${reunionId}/agenda/${otraTareaId}`, { metodo: 'DELETE' });

    const { rows } = await pool.query(
      `SELECT 1 FROM tarea_comentario WHERE tarea_id = $1 AND texto = $2`,
      [otraTareaId, texto]);
    assert.equal(rows.length, 1,
      'quitar la tarea del temario borró lo que se había acordado');
  });
});
