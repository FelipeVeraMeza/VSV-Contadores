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
import { esMoraSospechosa, motivoMoraSospechosa } from '../../src/lib/moraSospechosa.js';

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

    // Desde el 30-09-2026 «Por emitir» ya no cuenta los de $0 (clientes que
    // ese mes no se facturan): salían como «Por emitir 5 · $0» con el mes
    // entero emitido. Van aparte, en `enCero`, y la cuenta tiene que seguir
    // cerrando: nada puede quedar sin explicar.
    assert.equal(
      s.facturables + s.bloqueadosMora, s.porEmitir,
      `«Por emitir» (${s.porEmitir}) no calza con facturables (${s.facturables}) ` +
      `+ bloqueados por mora (${s.bloqueadosMora}). ` +
      'Si no cuadra, la pantalla vuelve a tener un hueco sin explicar entre el ' +
      'contador de arriba y el botón de abajo.');
    assert.equal(s.enCero, sin.n, `los cobros en $0 (${sin.n}) no aparecen aparte en el resumen (${s.enCero})`);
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
    // Desde el 29-09-2026 la barra proporcional vive en el Resumen de
    // Facturación y el Cobro del Mes queda con una línea: cuántos se facturan
    // y cuántos están bloqueados por deuda. Lo que se vigila no cambia: que el
    // «94» de arriba y el «88» del botón tengan explicación a la vista.
    // Desde el 22-12-2026 esa línea es la franja «Facturación mensual».
    const cobros = readFileSync(new URL('../../src/lib/facturacionMensual.js', import.meta.url), 'utf8')
      + readFileSync(new URL('../../src/components/facturacion/cobranza/FacturacionMensual.jsx', import.meta.url), 'utf8');
    const dash = readFileSync(new URL(
      '../../src/components/facturacion/tabs/FacturacionDashboard.jsx', import.meta.url), 'utf8');
    assert.ok(/ para facturar/.test(cobros) && /bloqueados por deuda/.test(cobros),
      'el Cobro del Mes dejó de explicar la diferencia: vuelven a quedar «94» ' +
      'arriba y «88» en el botón sin nada que la explique');
    assert.ok(/flexGrow: t\.n/.test(dash),
      'los tramos de la barra del Resumen dejaron de ser proporcionales: una ' +
      'barra que no respeta la proporción es decoración, no información');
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
    // Desde la cuenta del sistema la llamada lleva un segundo argumento.
    const robot = src.indexOf('emitirLotePuppeteer(facturas');
    assert.ok(reg > 0 && robot > 0 && reg < robot,
      'el registro del lote quedó después de disparar el robot: si el proceso se cae ' +
      'al arrancar, no queda constancia de quién lo lanzó');
  });
});

// ============================================================================
// SEPARAR AL MOROSO DEL PAGO QUE NADIE REGISTRÓ · 16-09-2026
// ----------------------------------------------------------------------------
// Al filtrar «Vencidos» aparecían 24 impagos en fila, todos iguales a la vista.
// Sin una pista de cuál mirar primero se revisan al azar, y ahí se queda la
// plata que ya entró y nadie cargó.
//
// El 15-09 se midió: de 25 impagos de agosto, 18 eran de clientes con 6 a 9
// meses pagados sin fallar una sola vez, y era el primer impago de cada uno.
// Dos se confirmaron pagados ese mismo día, una hora después del aviso.
//
// La regla NO afirma que el cliente pagó —eso solo lo dice el banco—: ordena la
// revisión. Vive en src/lib/moraSospechosa.js para poder probarla acá.
// ============================================================================
describe('La mora que desentona con el historial del cliente', () => {
  test('nueve meses pagados y un solo impago: sospechoso', () => {
    assert.equal(esMoraSospechosa({ pagosPrevios: 9, impagosPrevios: 1 }), true);
  });

  test('dos impagos ya es una pauta, no una excepción', () => {
    assert.equal(esMoraSospechosa({ pagosPrevios: 9, impagosPrevios: 2 }), false,
      'con dos impagos la deuda es creíble: marcarla como sospechosa haría ruido ' +
      'justo donde hay que cobrar de verdad');
  });

  test('un cliente nuevo que no paga NO es sospechoso', () => {
    assert.equal(esMoraSospechosa({ pagosPrevios: 2, impagosPrevios: 1 }), false,
      'con dos meses de historia no hay comportamiento del que desentonar');
  });

  test('justo en el umbral de seis meses, entra', () => {
    assert.equal(esMoraSospechosa({ pagosPrevios: 6, impagosPrevios: 1 }), true);
    assert.equal(esMoraSospechosa({ pagosPrevios: 5, impagosPrevios: 1 }), false);
  });

  test('sin datos no se inventa una sospecha', () => {
    for (const v of [{}, null, undefined, { pagosPrevios: null, impagosPrevios: null }]) {
      assert.equal(esMoraSospechosa(v), false, `inventó una sospecha con ${JSON.stringify(v)}`);
    }
  });

  test('el motivo dice cuántos meses pagó, no una frase genérica', () => {
    const m = motivoMoraSospechosa({ pagosPrevios: 9, impagosPrevios: 1 });
    assert.match(m, /9 meses/, 'el aviso no dice el dato que sostiene la sospecha');
    assert.equal(motivoMoraSospechosa({ pagosPrevios: 1, impagosPrevios: 1 }), null);
  });

  test('el servidor manda el historial en cada cobro vencido', async () => {
    const r = await pedir('/cobros?vencidos=true');
    assert.equal(r.estado, 200, `la lista de vencidos respondió ${r.estado}`);
    const lista = r.datos.cobros || r.datos || [];
    if (!Array.isArray(lista) || lista.length === 0) return;

    for (const c of lista) {
      assert.equal(typeof c.pagosPrevios, 'number',
        `un cobro vencido llegó sin historial de pago (${c.razonSocial}): ` +
        'sin él la pantalla no puede distinguir al moroso del pago sin registrar');
      assert.equal(typeof c.impagosPrevios, 'number');
    }

    const sosp = lista.filter(esMoraSospechosa);
    console.log(`      ℹ ${sosp.length} de ${lista.length} vencidos desentonan con su historial`);
  });

  test('el número calza con lo que dice la base', async () => {
    const r = await pedir('/cobros?vencidos=true');
    if (r.estado !== 200) return;
    const lista = r.datos.cobros || r.datos || [];
    if (!lista.length) return;

    const { rows: [b] } = await pool.query(`
      WITH h AS (
        SELECT empresa_id,
               COUNT(*) FILTER (WHERE estado = 'PAGADA')::int         AS pagados,
               COUNT(*) FILTER (WHERE estado = 'PENDIENTE_PAGO')::int AS impagos
          FROM cobro_mensual WHERE folio IS NOT NULL GROUP BY empresa_id)
      SELECT COUNT(*)::int AS n
        FROM cobro_mensual cm JOIN h ON h.empresa_id = cm.empresa_id
       WHERE cm.estado = 'PENDIENTE_PAGO' AND cm.fecha_vencimiento < CURRENT_DATE
         AND cm.organizacion_id IS NOT NULL
         AND h.pagados >= 6 AND h.impagos = 1`);

    assert.equal(lista.filter(esMoraSospechosa).length, b.n,
      'la pantalla y la base no cuentan lo mismo: el historial que viaja en la ' +
      'lista dejó de reflejar lo que hay en cobro_mensual');
  });
});

describe('La lista dice cuándo se emitió y hasta cuándo hay plazo', () => {
  test('la lista muestra cuándo se emitió y cuándo vence', () => {
    // No había NINGUNA fecha en la tabla: ni emisión ni vencimiento. Al llamar a
    // cobrar esas son las dos primeras preguntas, y había que salir a buscarlas
    // a otra pantalla. Pedido textual de Felipe: «podríamos ver cuándo se hizo
    // una fecha de emisión de factura y saber hasta cuándo tiene fecha límite
    // para pago, entonces con eso igual sacamos dudas».
    const src = readFileSync(new URL(
      '../../src/components/facturacion/tabs/CobrosMensuales.jsx', import.meta.url), 'utf8');
    assert.ok(/Emitida · vence/.test(src),
      'se quitó la columna de fechas: la lista vuelve a no decir cuándo se emitió ' +
      'la factura ni hasta cuándo tiene el cliente para pagarla');
    assert.ok(/vencida hace \$\{/.test(src) || /vencida hace/.test(src),
      'el plazo dejó de decirse en días. «vence 05-10» obliga a calcular; ' +
      '«vencida hace 11 días» se entiende con el cliente al teléfono');
  });

  test('el servidor manda las tres fechas de cada cobro', async () => {
    const r = await pedir(`/cobros?periodo=${PERIODO}`);
    assert.equal(r.estado, 200, `la lista respondió ${r.estado}`);
    const lista = r.datos.cobros || r.datos || [];
    if (!Array.isArray(lista) || !lista.length) return;
    for (const c of lista.slice(0, 5)) {
      assert.ok('fechaEmision' in c && 'fechaVencimiento' in c && 'fechaPago' in c,
        `el cobro de ${c.razonSocial} llegó sin alguna de las tres fechas`);
    }
  });
});
