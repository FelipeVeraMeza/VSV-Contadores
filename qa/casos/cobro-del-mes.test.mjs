// ============================================================================
// COBRO DEL MES · QUE LOS NÚMEROS DE LA PANTALLA CUADREN ENTRE SÍ
// ----------------------------------------------------------------------------
// LO QUE MOTIVÓ ESTA SUITE (15-09-2026)
//
// Felipe miró la pantalla y dijo «algo no cuadra». Tenía razón, dos veces:
//
//   1 · Arriba decía «Por emitir 94» y abajo el botón decía «Facturar 73».
//       La diferencia son 21 empresas que NO se facturan porque arrastran deuda
//       vencida. La regla es correcta; lo que faltaba era decirlo. Medido ese
//       día: esas 21 eran $860.504 que no se iban a facturar, y 12 de ellas
//       eran clientes con 6 o más meses pagados sin fallar nunca.
//
//       Eso convierte un error de registro en plata que no entra: si un pago no
//       se carga, el cliente no solo recibe cobranza indebida — además deja de
//       recibir su factura.
//
//   2 · El «Total del mes» declaraba $4.546.238 de septiembre cuando en la base
//       había $5.178.838. Los $642.600 de diferencia eran 4 cobros con
//       `organizacion_id` en NULL: fuera del filtro de su dueño y del de todos.
//       No aparecían en la lista, no sumaban al total, nadie los cobraba.
//
// LO QUE VIGILA
//   · Que el resumen explique la diferencia entre «por emitir» y «facturables».
//   · Que las tarjetas sumen exactamente el «Total del mes» — si no, la pantalla
//     se contradice a sí misma y no hay forma de saber cuál cifra creer.
//   · Que los cobros sin organización se cuenten y se avisen, en vez de
//     desaparecer en silencio.
//   · Que la facturación masiva registre CÓMO TERMINÓ, no solo que se lanzó.
// ============================================================================
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pedir, pool, cerrar } from '../arnes.mjs';

after(cerrar);

// El endpoint espera «YYYY-MM». Escribirlo como fecha completa hacía que el
// controlador armara «2026-09-01-01» y devolviera 500 — así se descubrió.
const PERIODO = '2026-09';
const PERIODO_DIA1 = '2026-09-01';

// Un 500 NO se salta: se falla. La primera versión de esta suite empezaba cada
// prueba con «if (r.estado !== 200) return;» y quedó VERDE contra un endpoint
// que devolvía 500 en todas. Una prueba que se salta cuando la cosa está rota
// es peor que no tenerla: da tranquilidad falsa.
const resumen = async () => {
  const r = await pedir(`/cobros/resumen?periodo=${PERIODO}`);
  assert.equal(r.estado, 200,
    `el resumen de Cobro del Mes respondió ${r.estado}: la pantalla no carga`);
  return r.datos;
};

describe('El resumen explica en qué se va la diferencia', () => {
  test('«por emitir» se reparte entero: facturables + en $0 + bloqueados por mora', async () => {
    const s = await resumen();

    const { rows: [sin] } = await pool.query(
      `SELECT COUNT(*)::int AS n FROM cobro_mensual
        WHERE periodo = $1::date AND estado = 'POR_EMITIR'
          AND COALESCE(monto_esperado, 0) <= 0
          AND organizacion_id IS NOT NULL`, [PERIODO_DIA1]);

    assert.equal(
      s.facturables + sin.n + s.bloqueadosMora, s.porEmitir,
      `«Por emitir» (${s.porEmitir}) no calza con facturables (${s.facturables}) ` +
      `+ en $0 (${sin.n}) + bloqueados por mora (${s.bloqueadosMora}). ` +
      'Si no cuadra, la pantalla vuelve a tener un hueco sin explicar entre el ' +
      'contador de arriba y el botón de abajo.');
  });

  test('los bloqueados por mora traen su monto, no solo la cuenta', async () => {
    const s = await resumen();
    if (s.bloqueadosMora === 0) return;   // nada bloqueado: nada que informar

    assert.ok(s.montoBloqueadoMora > 0,
      `${s.bloqueadosMora} cobros bloqueados por mora y monto en $${s.montoBloqueadoMora}: ` +
      'sin el monto no se ve lo que está en juego, que es el punto del aviso');
    console.log(`      ℹ ${s.bloqueadosMora} no se facturan por deuda vencida · $${Number(s.montoBloqueadoMora).toLocaleString('es-CL')}`);
  });

  test('las tarjetas suman exactamente el «Total del mes»', async () => {
    // Si esto falla, la pantalla se contradice a sí misma: el usuario ve cuatro
    // cifras que no dan, y no tiene forma de saber cuál creer.
    const s = await resumen();

    const { rows: [b] } = await pool.query(
      `SELECT COALESCE(SUM(monto_esperado) FILTER (WHERE estado = 'POR_EMITIR'), 0)::float     AS por_emitir,
              COALESCE(SUM(monto_esperado) FILTER (WHERE estado = 'PENDIENTE_PAGO'), 0)::float AS pendiente,
              COALESCE(SUM(monto_esperado) FILTER (WHERE estado = 'PAGADA'), 0)::float         AS pagada,
              COALESCE(SUM(monto_esperado) FILTER (WHERE estado = 'PENDIENTE_RECIBO'), 0)::float AS recibo
         FROM cobro_mensual
        WHERE periodo = $1::date AND organizacion_id IS NOT NULL`, [PERIODO_DIA1]);

    const suma = b.por_emitir + b.pendiente + b.pagada + b.recibo;
    assert.equal(Math.round(s.montoEsperado), Math.round(suma),
      `el «Total del mes» dice $${s.montoEsperado} y sus partes suman $${suma}`);
  });
});

describe('Un parámetro mal escrito no tumba la pantalla', () => {
  // Encontrado el 15-09-2026 escribiendo esta suite: se pidió el periodo como
  // «2026-09-01» en vez de «2026-09», el controlador armó «2026-09-01-01» y
  // Postgres respondió «invalid input syntax for type date». Eso salía como 500
  // y la pantalla de Cobro del Mes no cargaba.
  //
  // Es el mismo criterio que la lista de tareas ya aplica: un filtro sin sentido
  // no debe tumbar la pantalla, simplemente no filtra.
  for (const malo of ['2026-09-01', '2026-13', 'septiembre', '2026', 'x; DROP TABLE cobro_mensual']) {
    test(`periodo=«${malo}» responde 200 y cae al mes en curso`, async () => {
      const r = await pedir(`/cobros/resumen?periodo=${encodeURIComponent(malo)}`);
      assert.equal(r.estado, 200,
        `un periodo mal escrito («${malo}») devolvió ${r.estado}: la pantalla completa se cae ` +
        'por un parámetro de la URL');
    });
  }
});

describe('Los cobros que no ve nadie', () => {
  test('el resumen los cuenta en vez de dejarlos desaparecer', async () => {
    const s = await resumen();

    const { rows: [b] } = await pool.query(
      `SELECT COUNT(*)::int AS n, COALESCE(SUM(monto_esperado), 0)::float AS monto
         FROM cobro_mensual WHERE organizacion_id IS NULL AND periodo = $1::date`, [PERIODO_DIA1]);

    assert.equal(s.huerfanos, b.n,
      `la base tiene ${b.n} cobro(s) sin organización en ese período y el resumen informa ${s.huerfanos}`);
    assert.equal(Math.round(s.montoHuerfano), Math.round(b.monto));

    if (b.n > 0) {
      console.log(`      ⚠ ${b.n} cobro(s) sin organización · $${b.monto.toLocaleString('es-CL')} · no suman al total del mes`);
    }
  });

  test('«Pendiente de pago» trae su monto, como las otras tarjetas', async () => {
    // Era la única de las cuatro sin monto: un número suelto entre tres cifras
    // que sí decían cuánta plata había detrás, imposible de comparar.
    const s = await resumen();
    if (s.pendientePago === 0) return;
    assert.ok(s.montoPendiente > 0,
      `${s.pendientePago} cobros pendientes y monto en $${s.montoPendiente}: ` +
      'la tarjeta vuelve a mostrar una cuenta sin la plata que hay detrás');
  });

  test('el reparto del mes se dibuja en la pantalla', () => {
    const src = readFileSync(new URL(
      '../../src/components/facturacion/tabs/CobrosMensuales.jsx', import.meta.url), 'utf8');
    assert.ok(/por emitir, el botón factura/.test(src),
      'se quitó la barra de reparto: vuelven a quedar «94» arriba y «73» abajo ' +
      'sin nada que explique la diferencia');
    assert.ok(/flexGrow: t\.n/.test(src),
      'los tramos de la barra dejaron de ser proporcionales: una barra que no ' +
      'respeta la proporción es decoración, no información');
  });

  test('la pantalla avisa de ellos', () => {
    const src = readFileSync(new URL(
      '../../src/components/facturacion/tabs/CobrosMensuales.jsx', import.meta.url), 'utf8');
    assert.ok(/resumen\?\.huerfanos > 0/.test(src),
      'la pantalla dejó de avisar de los cobros sin organización: vuelven a ' +
      'desaparecer del total sin que nadie lo note');
    assert.ok(/Nadie\s*\{resumen\.huerfanos === 1 \? 'lo' : 'los'\} está cobrando/.test(src)
              || /está cobrando/.test(src),
      'el aviso perdió la frase que dice la consecuencia: un contador sin ' +
      '«nadie los está cobrando» se lee como un dato más');
    // Que la pantalla explique el 94 → 73 lo cubre la prueba del reparto, en el
    // describe de arriba. Acá se vigilaba con la condición vieja del aviso de
    // texto, que se reemplazó por la barra: dejó de ser cierta sin que nada se
    // rompiera, y por eso se apunta al elemento nuevo y no a la condición.
  });
});

describe('La facturación masiva deja rastro de cómo terminó', () => {
  test('se registra el cierre del lote, no solo su lanzamiento', () => {
    const src = readFileSync(new URL(
      '../../src/controllers/cobros.controllers.js', import.meta.url), 'utf8');

    assert.ok(/facturacion_masiva_fin/.test(src),
      'se quitó el registro del CIERRE del lote. Sin él, si el robot emite 60 de 73 ' +
      'y muere, la bitácora dice 73 y nadie se entera de las 13 que faltaron');
    assert.ok(/vinculadas/.test(src) && /faltantes/.test(src),
      'el registro del cierre ya no dice cuántas quedaron con folio: ese número ' +
      'comparado con el del lanzamiento es lo único que revela un lote incompleto');
  });

  test('el lanzamiento del lote sigue registrándose ANTES de disparar el robot', () => {
    const src = readFileSync(new URL(
      '../../src/controllers/cobros.controllers.js', import.meta.url), 'utf8');
    const reg = src.indexOf("accion: 'facturacion_masiva'");
    const robot = src.indexOf('emitirLotePuppeteer(facturas)');
    assert.ok(reg > 0 && robot > 0 && reg < robot,
      'el registro del lote quedó después de disparar el robot: si el proceso se cae ' +
      'al arrancar, no queda constancia de quién lo lanzó');
  });
});
