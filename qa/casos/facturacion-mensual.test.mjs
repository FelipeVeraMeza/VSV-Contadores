// ============================================================================
// LA FACTURACIÓN MENSUAL A LA VISTA · 22-12-2026
// ----------------------------------------------------------------------------
// «¿Y la facturación mensual, dónde quedó?». Cobranza decía «Todo facturado» con
// el mes sin preparar (26 cobros de unos 110) y el aviso del día 26 no salía.
// Además: la lista de empresas de la barra quedaba debajo de un buscador, y un
// candado de las pruebas dejó esperando a «Enviar al cliente».
// ============================================================================
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { pasoFacturacionMensual, nombreMes } from '../../src/lib/facturacionMensual.js';
import { textoAviso, pasadaAvisoLote } from '../../src/utils/avisoLoteMensual.js';
import { tareaMadreOv } from '../../src/services/ov/avisos.js';
import { ACCIONES } from '../../src/lib/atajos.js';

const leer = (p) => readFileSync(new URL(`../../src/${p}`, import.meta.url), 'utf8');

describe('En qué paso va el mes', () => {
  test('F1 · con cobros sin crear NUNCA dice que está completa (el caso de diciembre)', () => {
    const r = pasoFacturacionMensual({ total: 26, porEmitir: 0, facturables: 0, sinCrear: 102, montoSinCrear: 4000000 });
    assert.equal(r.paso, 'preparar');
    assert.equal(r.n, 102);
    assert.match(r.texto, /Falta preparar 102 cobros · \$4\.000\.000 neto/);
  });
  test('F2 · preparado: ofrece facturar lo que de verdad se emitiría, sin los que deben', () => {
    const r = pasoFacturacionMensual({ total: 128, porEmitir: 102, facturables: 90, bloqueadosMora: 12, montoPorEmitir: 500, montoBloqueadoMora: 200, sinCrear: 0 });
    assert.equal(r.paso, 'facturar');
    assert.match(r.texto, /90 listas para facturar · \$300 neto/);
  });
  test('F3 · solo quedan deudores; mes completo; mes vacío; cargando', () => {
    assert.equal(pasoFacturacionMensual({ total: 10, porEmitir: 3, facturables: 0, bloqueadosMora: 3, sinCrear: 0 }).paso, 'revisar');
    const lista = pasoFacturacionMensual({ total: 26, porEmitir: 0, sinCrear: 0, pagadasSinFactura: 3 });
    assert.equal(lista.paso, 'lista');
    assert.match(lista.texto, /23 facturas emitidas/, 'la pagada sin factura no cuenta como emitida');
    assert.equal(pasoFacturacionMensual({ total: 0, sinCrear: 0 }).paso, 'vacia');
    assert.equal(pasoFacturacionMensual(null).paso, 'cargando');
  });
  test('F4 · sin el dato de lo que falta crear, no afirma que esté completa', () => {
    assert.doesNotMatch(pasoFacturacionMensual({ total: 26, porEmitir: 0 }).texto, /[Cc]ompleta/);
  });
  test('F5 · el nombre del mes', () => assert.equal(nombreMes('2026-12'), 'diciembre'));
});

describe('El aviso del mes cuenta también lo que falta crear', () => {
  test('F6 · día 28 con el mes sin preparar: lo dice y explica qué hacer', async () => {
    const enviados = [];
    const db = { query: async (sql) => ({ rows: /FROM cobro_mensual/.test(sql) ? [{ organizacion_id: 'o1', por_emitir: 0 }] : [{ id: 'a1' }] }) };
    await pasadaAvisoLote({ db, avisar: async (n) => { enviados.push(n); }, ahora: () => new Date('2026-12-28T13:00:00Z'),
      contarSinCrear: async () => ({ n: 102 }) });
    assert.match(enviados[0].descripcion, /Falta preparar 102 cobro/);
    assert.doesNotMatch(enviados[0].descripcion, /No quedan/);
  });
  test('F7 · si esa cuenta falla, el aviso sale igual', async () => {
    const enviados = [];
    const db = { query: async (sql) => ({ rows: /FROM cobro_mensual/.test(sql) ? [{ organizacion_id: 'o1', por_emitir: 7 }] : [{ id: 'a1' }] }) };
    await pasadaAvisoLote({ db, avisar: async (n) => { enviados.push(n); }, ahora: () => new Date('2026-12-28T13:00:00Z'),
      contarSinCrear: async () => { throw new Error('x'); } });
    assert.match(enviados[0].descripcion, /Quedan 7 cobro/);
  });
  test('F8 · preparado, el texto de siempre', () => assert.match(textoAviso('2026-12', 5, 0).descripcion, /Quedan 5 cobro/));
  test('F9 · el resumen, el aviso de la barra y el Dashboard suman lo que falta crear', () => {
    assert.match(leer('controllers/cobros.controllers.js'), /\(porEmitir \+ sinCrear\) > 0/);
    assert.match(leer('components/ui/AvisoFacturacion.jsx'), /resumen\.porEmitir\) \|\| 0\) \+ \(Number\(resumen\.sinCrear/);
    assert.match(leer('services/dashboardHoy.js'), /lote\.n \+ sinCrear/);
    assert.match(leer('components/facturacion/tabs/FacturacionDashboard.jsx'), /Falta preparar \{resumen\.sinCrear\}/);
  });
});

describe('Se encuentra', () => {
  test('F10 · la franja está en Cobranza (con sus botones) y en Emitir DTE (que lleva a Cobranza)', () => {
    const cobranza = leer('components/facturacion/tabs/CobrosMensuales.jsx');
    assert.match(cobranza, /<FacturacionMensual[\s\S]{0,400}onPreparar=\{\(\) => generar\(true\)\} onFacturar=\{abrirPreview\}/);
    assert.match(cobranza, /\{!soloCobranza && marcadosLista\.length === 0 && \(\s*<FacturacionMensual/, 'el perfil de solo cobranza no factura');
    const emitir = leer('components/facturacion/tabs/EmisionDTE.jsx');
    assert.match(emitir, /\{esAdmin && !fallo && \(/);
    assert.match(emitir, /sub=cobranza/);
  });
  test('F10b · la lista no se queda sin espacio: avisos en una línea y nada apilado sobre la tabla', () => {
    // 22-12-2026: con Vencidas y 33 marcadas quedaban dos filas y media a la vista.
    const c = leer('components/facturacion/tabs/CobrosMensuales.jsx');
    const avisos = c.slice(c.indexOf('data-testid="avisos-cobranza"'), c.indexOf('COBROS QUE NO VE NADIE'));
    for (const x of ['TRAMOS.map', 'candidatosSuspender', '¿ya pagó?', 'promesa']) assert.ok(avisos.includes(x), x);
    assert.match(c, /overflow-hidden md:hidden">/, 'las tarjetas de cifras son solo del teléfono');
    assert.ok(c.indexOf('acciones-marcadas') < c.indexOf('avisos-cobranza'), 'la barra de lo marcado toma el lugar de la facturación mensual');
    assert.match(c, /POR_EMITIR: resumen\?\.porEmitir > 0 \? `\$\{clp\(resumen\.montoPorEmitir\)\} neto`/, 'el monto sigue a la vista, en su pestaña');
    assert.match(c, /Honorarios del mes <b/);
  });
  test('F11 · el buscador del inicio la encuentra', () => {
    assert.match(ACCIONES.find((a) => a.id === 'cobranza').otras, /facturacion mensual/);
  });
  test('F12 · preparar no emite nada: solo llama a crear los cobros', () => {
    const c = leer('components/facturacion/tabs/CobrosMensuales.jsx');
    const cuerpo = c.slice(c.indexOf('const generar = async'), c.indexOf('// ¿Esta fila se puede emitir?'));
    assert.match(cuerpo, /generarCobrosApi/);
    assert.doesNotMatch(cuerpo, /facturarMasivoApi|emitirCobroApi/);
  });
});

describe('Las listas de la barra de arriba van encima de la página', () => {
  test('F13 · la barra sube de capa con una lista abierta, y sus cuatro botones lo avisan', () => {
    assert.match(leer('index.css'), /\.barra-app:has\(\[aria-expanded="true"\]\) \{ z-index: 60; \}/);
    assert.match(leer('components/MainPage.jsx'), /<header className="barra-app /);
    for (const f of ['GlobalCompanySelector', 'CampanaNotificaciones', 'QuienEstaConectado', 'AvisoFacturacion']) {
      assert.match(leer(`components/ui/${f}.jsx`), /aria-expanded=/, f);
    }
  });
  test('F14 · nada fijo de una pestaña de Facturación queda en la capa 50', () => {
    const dir = new URL('../../src/components/facturacion/tabs/', import.meta.url);
    for (const f of readdirSync(dir)) {
      assert.doesNotMatch(readFileSync(new URL(f, dir), 'utf8'), /className="relative[^"]*z-(30|40|50)/, f);
    }
  });
});

describe('Oficina virtual: el envío no espera un candado que no necesita', () => {
  const base = (existe) => {
    const sql = [];
    return { sql, query: async (t) => { sql.push(t); return { rows: /^\s*SELECT id FROM tarea/.test(t) ? (existe ? [{ id: 'm1' }] : []) : [{ id: 'nueva' }] }; } };
  };
  test('F15 · si la tarea madre existe, no toma el candado', async () => {
    const c = base(true);
    assert.equal(await tareaMadreOv(c, 'o1'), 'm1');
    assert.ok(!c.sql.some((t) => /advisory/.test(t)));
  });
  test('F16 · si no existe, toma el candado y vuelve a mirar antes de crearla', async () => {
    const c = base(false);
    assert.equal(await tareaMadreOv(c, 'o1'), 'nueva');
    const i = c.sql.findIndex((t) => /advisory/.test(t));
    assert.ok(i > 0 && /SELECT id FROM tarea/.test(c.sql[i + 1]));
    assert.ok(c.sql.findIndex((t) => /INSERT INTO tarea/.test(t)) > i + 1);
  });
  test('F17 · las pruebas de oficina virtual usan candados con nombre propio', () => {
    assert.match(readFileSync(new URL('../ovArnes.mjs', import.meta.url), 'utf8'), /`qa:\$\{process\.pid\}:\$\{x\}`/);
  });
});
