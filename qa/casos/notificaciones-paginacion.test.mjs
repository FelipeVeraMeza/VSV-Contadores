// ============================================================================
// NOTIFICACIONES · que se puedan ver TODAS
// ----------------------------------------------------------------------------
// Del pedido del 09-09-2026: «marea un poco las notificaciones, más de 9 y no
// se pueden ver todas, llegan a un límite».
//
// EL BUG QUE ORIGINÓ ESTO
// La campana traía 30 avisos con un LIMIT fijo y no había paginación. Un
// usuario con 289 sin leer solo podía alcanzar 30: los otros 259 no existían
// para la pantalla, y el contador quedaba clavado en «9+» para siempre.
//
// LO QUE SE CUIDA ACÁ
// Que se pueda llegar hasta el último aviso, que las páginas no se repitan
// entre sí, y que el bucle TERMINE. Un `hayMas` que nunca se apaga convierte
// el botón «ver más» en un bucle infinito, que es peor que el límite original.
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { pedir, pool, cerrar } from '../arnes.mjs';

// Se prueba con el usuario que MÁS avisos tenga: con pocos, la paginación
// nunca se ejercita y las pruebas pasarían sin comprobar nada.
let sesion = null;
let totalEsperado = 0;

before(async () => {
  const { rows } = await pool.query(
    `SELECT s.session_id, COUNT(n.id)::int avisos
       FROM sessions s
       JOIN usuario u ON u.id = s.usuario_id
       LEFT JOIN notificacion n ON n.usuario_id = u.id
      WHERE s.expires_at > NOW() AND u.activo
      GROUP BY s.session_id
      ORDER BY 2 DESC LIMIT 1`);
  if (!rows.length) return;
  sesion = { session_id: rows[0].session_id };
  totalEsperado = rows[0].avisos;
});

after(cerrar);

describe('La campana devuelve lo necesario para paginar', () => {
  test('la primera carga dice cuántas hay en total', async () => {
    if (!sesion) return;
    const r = await pedir('/crm/notificaciones', { sesion });
    assert.equal(r.estado, 200, `respondió ${r.estado}`);
    assert.equal(typeof r.datos.total, 'number',
      'no devuelve «total»: la pantalla no puede saber si quedan más abajo');
    assert.equal(typeof r.datos.hayMas, 'boolean',
      'no devuelve «hayMas»: el botón «ver más» no sabría si dibujarse');
  });

  test('«total» cuadra con lo que hay en la base', async () => {
    if (!sesion || !totalEsperado) return;
    const r = await pedir('/crm/notificaciones', { sesion });
    assert.equal(r.datos.total, totalEsperado,
      `dice ${r.datos.total} y en la base hay ${totalEsperado}`);
  });

  test('con más avisos que la primera página, «hayMas» es verdadero', async () => {
    if (!sesion || totalEsperado <= 30) {
      console.log('      ℹ el usuario con más avisos tiene ≤30: no se puede comprobar');
      return;
    }
    const r = await pedir('/crm/notificaciones', { sesion });
    assert.equal(r.datos.hayMas, true,
      'con más de una página, «hayMas» debería ser verdadero');
  });
});

describe('Paginar de verdad', () => {
  test('la segunda página no repite lo de la primera', async () => {
    // Si repitiera, «ver más» mostraría lo mismo otra vez y el usuario no
    // avanzaría nunca.
    if (!sesion || totalEsperado <= 30) return;
    const a = await pedir('/crm/notificaciones?limite=30', { sesion });
    const b = await pedir('/crm/notificaciones?desde=30&limite=30', { sesion });
    const ids = new Set((a.datos.notificaciones || []).map(n => n.id));
    const repetidos = (b.datos.notificaciones || []).filter(n => ids.has(n.id));
    assert.equal(repetidos.length, 0,
      `${repetidos.length} avisos se repiten entre la página 1 y la 2`);
  });

  test('SE LLEGA HASTA EL ÚLTIMO AVISO Y EL BUCLE TERMINA', async () => {
    // La prueba que justifica todo el arreglo. Recorre como lo haría el botón
    // «ver más» hasta que el servidor diga que no hay más.
    //
    // El tope de vueltas no es decoración: si `hayMas` nunca se apagara, esto
    // sería un bucle infinito, y es mejor que la prueba falle a que se cuelgue.
    if (!sesion || !totalEsperado) return;
    const vistos = new Set();
    let desde = 0, vueltas = 0, hayMas = true;
    const TOPE_VUELTAS = Math.ceil(totalEsperado / 30) + 5;

    while (hayMas && vueltas < TOPE_VUELTAS) {
      const r = await pedir(`/crm/notificaciones?desde=${desde}&limite=30`, { sesion });
      const lote = r.datos.notificaciones || [];
      if (!lote.length) break;
      for (const n of lote) vistos.add(n.id);
      desde += lote.length;
      hayMas = !!r.datos.hayMas;
      vueltas++;
    }

    assert.ok(vueltas < TOPE_VUELTAS,
      'el recorrido no terminó: «hayMas» nunca se apagó (bucle infinito en «ver más»)');
    assert.equal(vistos.size, totalEsperado,
      `se alcanzaron ${vistos.size} de ${totalEsperado} avisos: quedan inalcanzables`);
  });
});

describe('El tope protege al servidor', () => {
  test('pedir un límite enorme no trae la tabla entera', async () => {
    // Sin tope, `?limite=999999` se trae todo a memoria. El límite se acota en
    // `misNotificaciones`, no en el controlador, para que ninguna ruta futura
    // pueda saltárselo.
    if (!sesion) return;
    const r = await pedir('/crm/notificaciones?limite=999999', { sesion });
    assert.ok((r.datos.notificaciones || []).length <= 100,
      `devolvió ${r.datos.notificaciones?.length} avisos: el tope de 100 no se aplicó`);
  });

  test('un límite basura no rompe nada', async () => {
    if (!sesion) return;
    for (const malo of ['abc', '-5', '0', '']) {
      const r = await pedir(`/crm/notificaciones?limite=${malo}`, { sesion });
      assert.equal(r.estado, 200, `«limite=${malo}» respondió ${r.estado}`);
      assert.ok(Array.isArray(r.datos.notificaciones), `«limite=${malo}» no devolvió lista`);
    }
  });

  test('un desplazamiento más allá del final devuelve vacío, no un error', async () => {
    if (!sesion) return;
    const r = await pedir(`/crm/notificaciones?desde=${totalEsperado + 500}`, { sesion });
    assert.equal(r.estado, 200, `respondió ${r.estado}`);
    assert.equal((r.datos.notificaciones || []).length, 0, 'debería venir vacío');
    assert.equal(r.datos.hayMas, false, 'pasado el final no puede decir que hay más');
  });
});

describe('Permisos', () => {
  test('sin sesión no se ven avisos', async () => {
    const r = await pedir('/crm/notificaciones', { sinSesion: true });
    assert.equal(r.estado, 401, `respondió ${r.estado} sin sesión`);
  });

  test('cada quien ve solo los suyos', async () => {
    // Los avisos son personales. Si dos usuarios distintos vieran el mismo id,
    // alguien estaría leyendo la campana ajena.
    const { rows } = await pool.query(
      `SELECT s.session_id, s.usuario_id FROM sessions s JOIN usuario u ON u.id = s.usuario_id
        WHERE s.expires_at > NOW() AND u.activo ORDER BY s.expires_at DESC LIMIT 2`);
    if (rows.length < 2) {
      console.log('      ℹ hace falta más de una sesión viva para comprobarlo');
      return;
    }
    const [a, b] = rows;
    if (a.usuario_id === b.usuario_id) return;

    const ra = await pedir('/crm/notificaciones', { sesion: { session_id: a.session_id } });
    const rb = await pedir('/crm/notificaciones', { sesion: { session_id: b.session_id } });
    const ids = new Set((ra.datos.notificaciones || []).map(n => n.id));
    const cruzados = (rb.datos.notificaciones || []).filter(n => ids.has(n.id));
    assert.equal(cruzados.length, 0,
      `${cruzados.length} avisos aparecen en la campana de dos usuarios distintos`);
  });
});
