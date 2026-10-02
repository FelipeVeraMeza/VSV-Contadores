// ============================================================================
// AUDITORÍA DEL CRM · 02-10-2026
// ----------------------------------------------------------------------------
// Una prueba por cada arreglo que se puede ejercer desde afuera sin tocar datos
// reales de clientes. Todo lo que se crea lleva la marca MARCA y se borra al
// terminar. Lo que necesita una segunda organización o un rol que hoy no tiene
// sesión (Cliente) no está acá: se probó leyendo el código y queda anotado en
// el informe de la auditoría.
//
// Cada una de estas pruebas FALLA contra el código anterior al arreglo — se
// comprobó corriéndola sobre `git stash` antes de dar el arreglo por bueno.
// ============================================================================
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { pedir, pool, cerrar, alTerminar, sesionDe } from '../arnes.mjs';
import { instanteDesdeTexto, instanteChile, desfaseChileMin } from '../../src/lib/hoyChile.js';

after(cerrar);

const MARCA = `QA-aud-${Date.now().toString(36)}`;
const hoyChile = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });

alTerminar(async () => {
  await pool.query(`DELETE FROM tarea WHERE titulo LIKE $1`, [`${MARCA}%`]);
  await pool.query(`DELETE FROM tarea_plantilla WHERE nombre LIKE $1`, [`${MARCA}%`]);
  await pool.query(`DELETE FROM proyecto WHERE nombre LIKE $1`, [`${MARCA}%`]);
  await pool.query(`DELETE FROM persona WHERE nombre LIKE $1`, [`${MARCA}%`]);
  await pool.query(`DELETE FROM plan WHERE nombre LIKE $1`, [`${MARCA}%`]);
  await pool.query(`DELETE FROM bitacora_gestion WHERE texto LIKE $1`, [`${MARCA}%`]);
});

const crearTarea = async (cuerpo) => {
  const r = await pedir('/crm/tareas', { metodo: 'POST', cuerpo: { titulo: `${MARCA} tarea`, ...cuerpo } });
  assert.equal(r.estado, 201, `no se pudo crear la tarea: ${JSON.stringify(r.datos)}`);
  return r.datos.tarea;
};

// ── Horas de Chile ──────────────────────────────────────────────────────────
describe('Hora de Chile (src/lib/hoyChile.js)', () => {
  test('una hora sin zona se lee como hora de Chile, no como UTC', () => {
    // 2 de octubre: horario de verano, UTC-3 → las 18:00 de Chile son las 21:00 UTC
    assert.equal(instanteDesdeTexto('2026-10-02T18:00'), '2026-10-02T21:00:00.000Z');
    // 2 de julio: invierno, UTC-4
    assert.equal(instanteDesdeTexto('2026-07-02T18:00'), '2026-07-02T22:00:00.000Z');
  });
  test('un día suelto vence a las 18:00 de ese día, no a la medianoche UTC', () => {
    assert.equal(instanteDesdeTexto('2026-10-02'), '2026-10-02T21:00:00.000Z');
  });
  test('lo que ya trae zona pasa tal cual; lo vacío es null', () => {
    assert.equal(instanteDesdeTexto('2026-10-02T21:00:00.000Z'), '2026-10-02T21:00:00.000Z');
    assert.equal(instanteDesdeTexto(''), null);
    assert.equal(instanteChile('2026-13-40'), null);
    assert.ok([-180, -240].includes(desfaseChileMin()));
  });
});

// ── Tareas ──────────────────────────────────────────────────────────────────
describe('Tareas · fecha de cierre y fecha de entrega', () => {
  test('un estado que no existe no borra la fecha de cierre', async () => {
    const t = await crearTarea({ estado: 'completada' });
    const { rows: [a] } = await pool.query('SELECT completed_at FROM tarea WHERE id = $1', [t.id]);
    assert.ok(a.completed_at, 'nació completada sin fecha');
    const r = await pedir(`/crm/tareas/${t.id}`, { metodo: 'PUT', cuerpo: { estado: 'hecha' } });
    assert.equal(r.estado, 200);
    const { rows: [b] } = await pool.query('SELECT estado, completed_at FROM tarea WHERE id = $1', [t.id]);
    assert.equal(b.estado, 'completada');
    assert.ok(b.completed_at, 'un estado inválido le borró la fecha de cierre');
  });

  test('volver a guardar una completada no le cambia la fecha de cierre', async () => {
    const t = await crearTarea({ estado: 'completada' });
    await pool.query(`UPDATE tarea SET completed_at = '2026-01-15T15:00:00Z' WHERE id = $1`, [t.id]);
    const r = await pedir(`/crm/tareas/${t.id}`, { metodo: 'PUT', cuerpo: { estado: 'completada', titulo: `${MARCA} renombrada` } });
    assert.equal(r.estado, 200);
    const { rows: [b] } = await pool.query('SELECT completed_at FROM tarea WHERE id = $1', [t.id]);
    assert.equal(new Date(b.completed_at).toISOString(), '2026-01-15T15:00:00.000Z',
      'corregir el título de una tarea cerrada le reescribió la fecha de cierre');
  });

  test('la fecha de entrega se puede quitar', async () => {
    const t = await crearTarea({ venceAt: '2030-01-10T10:00' });
    const r = await pedir(`/crm/tareas/${t.id}`, { metodo: 'PUT', cuerpo: { venceAt: null } });
    assert.equal(r.estado, 200);
    const { rows: [b] } = await pool.query('SELECT vence_at FROM tarea WHERE id = $1', [t.id]);
    assert.equal(b.vence_at, null, 'mandar venceAt: null no quitó la fecha');
  });

  test('la hora del formulario se guarda como hora de Chile', async () => {
    const t = await crearTarea({ venceAt: '2030-01-10T18:00' });   // enero: verano, UTC-3
    const { rows: [b] } = await pool.query('SELECT vence_at FROM tarea WHERE id = $1', [t.id]);
    assert.equal(new Date(b.vence_at).toISOString(), '2030-01-10T21:00:00.000Z',
      'las 18:00 del formulario quedaron como 18:00 UTC (15:00 en Chile)');
  });

  test('mover una madre con hijas bajo una subtarea no deja un cuarto nivel', async () => {
    const raiz = await crearTarea({});
    const hija = await crearTarea({ parentId: raiz.id });
    const otra = await crearTarea({});
    await crearTarea({ parentId: otra.id });
    const nieta = await crearTarea({ parentId: (await crearTarea({ parentId: otra.id })).id });
    assert.ok(nieta);
    // `otra` tiene hijas y nietas: debajo de `hija` (nivel 1) quedarían en el 4.
    const r = await pedir(`/crm/tareas/${otra.id}`, { metodo: 'PUT', cuerpo: { parentId: hija.id } });
    assert.equal(r.estado, 400, `aceptó mover el árbol y dejó bisnietas (${r.estado})`);
  });

  test('una fecha de filtro que no es fecha no tumba la lista', async () => {
    const r = await pedir('/crm/tareas?desde=no-es-fecha&hasta=tampoco');
    assert.equal(r.estado, 200, `respondió ${r.estado}`);
  });

  test('ordenar subtareas con un id inválido responde 400, no 500', async () => {
    const m = await crearTarea({});
    const r = await pedir(`/crm/tareas/${m.id}/orden-subtareas`, { metodo: 'PUT', cuerpo: { orden: ['xyz'] } });
    assert.equal(r.estado, 400, `respondió ${r.estado}`);
  });

  test('un vínculo a un id que no es UUID responde 400, no 500', async () => {
    const t = await crearTarea({});
    const r = await pedir(`/crm/tareas/${t.id}/vinculos`, { metodo: 'POST', cuerpo: { destinoId: 'xyz', tipo: 'relacionada' } });
    assert.equal(r.estado, 400, `respondió ${r.estado}`);
  });
});

describe('Tareas · Inicio', () => {
  test('«próximos 7 días» no vuelve a contar lo que vence hoy', async () => {
    const antes = await pedir('/crm/tareas/inicio?ambito=todas');
    const s = await sesionDe();
    await crearTarea({ venceAt: hoyChile(), responsableId: s.usuario_id });
    const despues = await pedir('/crm/tareas/inicio?ambito=todas');
    assert.equal(despues.datos.resumen.vencen_hoy, antes.datos.resumen.vencen_hoy + 1);
    assert.equal(despues.datos.resumen.proximas, antes.datos.resumen.proximas,
      'la tarea de hoy se sumó también a «próximos 7 días»');
  });
});

describe('Tareas · adjuntos', () => {
  test('un tipo de archivo que no es texto responde 400, no 500', async () => {
    const t = await crearTarea({});
    const r = await pedir(`/crm/tareas/${t.id}/adjuntos`, {
      metodo: 'POST', cuerpo: { nombre: 'a.txt', mime: 123, dataBase64: Buffer.from('hola').toString('base64') } });
    assert.equal(r.estado, 400, `respondió ${r.estado}`);
  });

  test('el nombre con tildes y espacios se descarga bien (filename*)', async () => {
    const t = await crearTarea({});
    const s = await pedir(`/crm/tareas/${t.id}/adjuntos`, {
      metodo: 'POST', cuerpo: { nombre: 'Informe año.txt', mime: 'text/plain', dataBase64: Buffer.from('hola').toString('base64') } });
    assert.equal(s.estado, 201);
    const r = await pedir(`/crm/adjuntos/${s.datos.adjunto.id}`);
    const cd = r.cabeceras.get('content-disposition') || '';
    assert.match(cd, /filename\*=UTF-8''Informe%20a%C3%B1o\.txt/, `cabecera: ${cd}`);
  });
});

describe('Dashboard', () => {
  test('un rango personalizado con fecha inválida no tumba las métricas', async () => {
    const r = await pedir('/crm/metricas?periodo=custom&desde=basura&hasta=2026-99-99');
    assert.equal(r.estado, 200, `respondió ${r.estado}`);
  });
  test('«hoy» empieza a la medianoche de Chile', async () => {
    const r = await pedir('/crm/metricas?periodo=hoy');
    assert.equal(r.estado, 200);
    const esperado = instanteChile(hoyChile()).toISOString();
    assert.equal(r.datos.metricas.desde, esperado, `«hoy» parte en ${r.datos.metricas.desde}`);
  });
});

// ── Proyectos ───────────────────────────────────────────────────────────────
describe('Proyectos', () => {
  test('quien no es integrante no puede editar el proyecto', async () => {
    const s = await sesionDe();
    const { rows: [p] } = await pool.query(
      `INSERT INTO proyecto (organizacion_id, nombre) VALUES ($1, $2) RETURNING id`,
      [s.organizacion_id, `${MARCA} ajeno`]);
    const r = await pedir(`/crm/proyectos/${p.id}`, { metodo: 'PUT', cuerpo: { nombre: `${MARCA} renombrado` } });
    assert.equal(r.estado, 404, `lo editó sin ser integrante (${r.estado})`);
    const d = await pedir(`/crm/proyectos/${p.id}`, { metodo: 'DELETE' });
    assert.equal(d.estado, 404, `lo borró sin ser integrante (${d.estado})`);
  });

  test('la descripción se puede borrar y una fecha inválida responde 400', async () => {
    const c = await pedir('/crm/proyectos', { metodo: 'POST', cuerpo: { nombre: `${MARCA} proy`, descripcion: 'algo' } });
    assert.equal(c.estado, 201);
    const id = c.datos.proyecto.id;
    const r = await pedir(`/crm/proyectos/${id}`, { metodo: 'PUT', cuerpo: { descripcion: '' } });
    assert.equal(r.estado, 200);
    assert.equal(r.datos.proyecto.descripcion, null, 'la descripción no se borró');
    const f = await pedir(`/crm/proyectos/${id}`, { metodo: 'PUT', cuerpo: { fechaTermino: '2026-13-45' } });
    assert.equal(f.estado, 400, `respondió ${f.estado}`);
  });
});

// ── Plantillas ──────────────────────────────────────────────────────────────
describe('Plantillas', () => {
  test('renombrar no borra el resto de la plantilla', async () => {
    const c = await pedir('/crm/plantillas', { metodo: 'POST', cuerpo: {
      nombre: `${MARCA} plantilla`, descripcion: 'desc', titulo: 'tit', detalle: 'det', diasPlazo: 5 } });
    assert.equal(c.estado, 201);
    const id = c.datos.plantillaId;
    const r = await pedir(`/crm/plantillas/${id}`, { metodo: 'PUT', cuerpo: { nombre: `${MARCA} plantilla 2` } });
    assert.equal(r.estado, 200);
    const { rows: [p] } = await pool.query('SELECT descripcion, titulo, detalle, dias_plazo FROM tarea_plantilla WHERE id = $1', [id]);
    assert.deepEqual(p, { descripcion: 'desc', titulo: 'tit', detalle: 'det', dias_plazo: 5 },
      'cambiar solo el nombre borró los demás campos');
  });

  test('usarla crea las subtareas en el orden de la plantilla, de una vez', async () => {
    const c = await pedir('/crm/plantillas', { metodo: 'POST', cuerpo: {
      nombre: `${MARCA} pasos`, titulo: `${MARCA} desde plantilla`, pasos: ['uno', 'dos', 'tres'] } });
    const u = await pedir(`/crm/plantillas/${c.datos.plantillaId}/usar`, { metodo: 'POST', cuerpo: {} });
    assert.equal(u.estado, 201, JSON.stringify(u.datos));
    const det = await pedir(`/crm/tareas/${u.datos.tarea.id}`);
    assert.deepEqual(det.datos.subtareas.map(x => x.titulo), ['uno', 'dos', 'tres']);
    await pool.query(`UPDATE tarea SET titulo = $2 || titulo WHERE parent_id = $1`, [u.datos.tarea.id, `${MARCA} `]);
  });

  test('una fecha de entrega inválida responde 400, no 500', async () => {
    const c = await pedir('/crm/plantillas', { metodo: 'POST', cuerpo: { nombre: `${MARCA} fecha` } });
    const u = await pedir(`/crm/plantillas/${c.datos.plantillaId}/usar`, { metodo: 'POST', cuerpo: { venceAt: 'pronto' } });
    assert.equal(u.estado, 400, `respondió ${u.estado}`);
  });
});

// ── Prospectos ──────────────────────────────────────────────────────────────
describe('Prospectos', () => {
  const crearPersona = async (extra = {}) => {
    const r = await pedir('/personas', { metodo: 'POST', cuerpo: { nombre: `${MARCA} p${Math.random().toString(36).slice(2, 6)}`, forzar: true, ...extra } });
    assert.equal(r.estado, 201, JSON.stringify(r.datos));
    return r.datos.persona.id;
  };

  test('al editar se valida el correo igual que al crear', async () => {
    const id = await crearPersona();
    const r = await pedir(`/personas/${id}`, { metodo: 'PUT', cuerpo: { correos: ['juan@'] } });
    assert.equal(r.estado, 400, `aceptó un correo inválido (${r.estado})`);
  });

  test('fusionar conserva la agenda de acciones del duplicado', async () => {
    const a = await crearPersona();
    const b = await crearPersona();
    const ac = await pedir(`/personas/${b}/acciones`, { metodo: 'POST', cuerpo: { tipo: 'llamar', titulo: 'llamar' } });
    assert.equal(ac.estado, 201);
    const f = await pedir(`/personas/${a}/fusionar`, { metodo: 'POST', cuerpo: { duplicadoId: b } });
    assert.equal(f.estado, 200, JSON.stringify(f.datos));
    const { rows } = await pool.query('SELECT persona_id FROM persona_accion WHERE id = $1', [ac.datos.accion.id]);
    assert.equal(rows[0]?.persona_id, a, 'la acción del duplicado se perdió al fusionar');
  });

  test('la hora de una acción se guarda como hora de Chile', async () => {
    const id = await crearPersona();
    const ac = await pedir(`/personas/${id}/acciones`, { metodo: 'POST', cuerpo: { tipo: 'llamar', fechaHora: '2030-01-10T10:00' } });
    assert.equal(ac.estado, 201);
    const { rows: [x] } = await pool.query('SELECT fecha_hora FROM persona_accion WHERE id = $1', [ac.datos.accion.id]);
    assert.equal(new Date(x.fecha_hora).toISOString(), '2030-01-10T13:00:00.000Z');
  });

  test('importar con un origen inválido no hace fallar todas las filas', async () => {
    const r = await pedir('/personas/importar', { metodo: 'POST', cuerpo: {
      filas: [{ n: `${MARCA} imp1` }, { n: `${MARCA} imp2` }], mapa: { nombre: 'n' }, origen: 'planilla' } });
    assert.equal(r.estado, 200, JSON.stringify(r.datos));
    assert.equal(r.datos.creados, 2, `creados ${r.datos.creados}, fallidos ${r.datos.fallidos}`);
    // El importador parte «MARCA imp1» en nombre + apellidos.
    const { rows: [n] } = await pool.query(
      `SELECT COUNT(*)::int n FROM persona WHERE nombre = $1 AND apellidos LIKE 'imp%'`, [MARCA]);
    assert.equal(n.n, 2, 'la respuesta dice que se importaron pero en la base no están');
  });
});

// ── Ficha del cliente ───────────────────────────────────────────────────────
describe('Ficha del cliente', () => {
  const unaEmpresa = async () => {
    const s = await sesionDe();
    const { rows: [e] } = await pool.query(
      `SELECT id FROM empresa WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid AND es_principal = false AND activo LIMIT 1`,
      [s.organizacion_id]);
    return e?.id;
  };

  test('una nota no puede hacerse pasar por registro del sistema', async () => {
    const e = await unaEmpresa(); if (!e) return;
    const r = await pedir(`/clientes/crm/${e}/notas`, { metodo: 'POST', cuerpo: { texto: `${MARCA} nota`, tipo: 'cambio_plan' } });
    assert.equal(r.estado, 200);
    assert.equal(r.datos.nota.tipo, 'conversacion');
  });

  test('un registro de cambio de plan no se edita', async () => {
    const { rows: [n] } = await pool.query(
      `SELECT id, texto FROM bitacora_gestion WHERE tipo_mensaje = 'cambio_plan' LIMIT 1`);
    if (!n) return;
    // Se manda el MISMO texto: si el candado fallara, no cambia nada.
    const r = await pedir(`/clientes/crm/notas/${n.id}`, { metodo: 'PATCH', cuerpo: { texto: n.texto } });
    assert.equal(r.estado, 409, `se pudo editar (${r.estado})`);
  });

  test('una fecha de vencimiento inválida en un ticket responde 400', async () => {
    const e = await unaEmpresa(); if (!e) return;
    const r = await pedir(`/clientes/crm/${e}/notas`, { metodo: 'POST', cuerpo: { texto: `${MARCA} t`, tipo: 'ticket', fechaVencimiento: 'mañana' } });
    assert.equal(r.estado, 400, `respondió ${r.estado}`);
  });

  test('un plan que no existe no se da por guardado', async () => {
    const e = await unaEmpresa(); if (!e) return;
    const r = await pedir(`/clientes/crm/${e}`, { metodo: 'PUT', cuerpo: { plan: `${MARCA} inexistente` } });
    assert.equal(r.estado, 400, `respondió ${r.estado}: ${r.datos?.message}`);
  });
});

// ── Catálogo ────────────────────────────────────────────────────────────────
describe('Catálogo', () => {
  test('renombrar un plan con el nombre de otro se rechaza', async () => {
    const a = await pedir('/clientes/catalogo/planes', { metodo: 'POST', cuerpo: { nombre: `${MARCA} A`, precioBase: 0 } });
    const b = await pedir('/clientes/catalogo/planes', { metodo: 'POST', cuerpo: { nombre: `${MARCA} B`, precioBase: 0 } });
    assert.equal(a.estado, 201); assert.equal(b.estado, 201);
    const r = await pedir(`/clientes/catalogo/planes/${b.datos.plan.id}`, { metodo: 'PUT', cuerpo: { nombre: `${MARCA} A` } });
    assert.equal(r.estado, 409, `quedaron dos planes con el mismo nombre (${r.estado})`);
  });
});
