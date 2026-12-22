// ============================================================================
// LA APP EN EL TELÉFONO Y EN EL COMPUTADOR · 22-12-2026
// ----------------------------------------------------------------------------
// Cuida lo que se rompe sin que nadie lo note: que se pueda instalar, que un
// cliente nunca vea la marca interna, que el service worker no guarde la app, que
// las tablas se lean como tarjetas y que la letra no vuelva a achicarse.
// ============================================================================
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';

const leer = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');
const raiz = new URL('../../', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const RAIZ = decodeURIComponent(raiz);
const jsx = (d = 'src/components') => readdirSync(join(RAIZ, d), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? jsx(`${d}/${e.name}`) : /\.jsx$/.test(e.name) ? [`${d}/${e.name}`] : []));
const PANTALLAS = jsx();
const medida = (f) => { const b = readFileSync(join(RAIZ, 'public', f)); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };

describe('Instalable en Android y en iPhone', () => {
  for (const [f, nombre] of [['manifest-octopus.webmanifest', 'Octopus'], ['manifest-cliente.webmanifest', 'Simple Pyme']]) {
    test(`${f}: nombre, inicio, íconos de 192 y 512 que existen y miden lo que dicen`, () => {
      const m = JSON.parse(leer(`public/${f}`));
      assert.equal(m.short_name, nombre);
      assert.equal(m.display, 'standalone');
      assert.ok(m.start_url.startsWith('/octopus/') && m.scope === '/octopus/');
      for (const t of ['192x192', '512x512']) assert.ok(m.icons.some((i) => i.sizes === t), t);
      for (const i of m.icons) { const n = i.src.split('/').pop(); assert.ok(existsSync(join(RAIZ, 'public', n)), n); assert.deepEqual(medida(n), i.sizes.split('x').map(Number)); }
    });
  }
  test('un cliente nunca instala «Octopus»: su manifest no lo nombra', () => {
    const m = JSON.parse(leer('public/manifest-cliente.webmanifest'));
    assert.doesNotMatch(`${m.name} ${m.short_name} ${m.description}`, /octopus|vsv/i);
    assert.match(leer('src/lib/instalarApp.js'), /cliente: \{ manifest: 'manifest-cliente\.webmanifest'/);
  });
  test('reconoce iPhone y iPad (que se presenta como Mac), y no un Android ni un PC', async () => {
    const { esIphone, comoSeInstala } = await import('../../src/lib/instalarApp.js');
    assert.equal(esIphone({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)' }), true);
    assert.equal(esIphone({ userAgent: 'Mozilla/5.0 (Macintosh)', platform: 'MacIntel', maxTouchPoints: 5 }), true);
    assert.equal(esIphone({ userAgent: 'Mozilla/5.0 (Macintosh)', platform: 'MacIntel', maxTouchPoints: 0 }), false);
    assert.equal(esIphone({ userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 9)' }), false);
    assert.equal(comoSeInstala(), 'no');
  });
  test('respeta el borde con muesca y deja hacer zoom', () => {
    const v = leer('index.html').match(/name="viewport" content="([^"]+)"/)[1];
    assert.match(v, /viewport-fit=cover/);
    assert.doesNotMatch(v, /user-scalable=no|maximum-scale=1/);
  });
});

describe('Service worker: solo la página sin conexión', () => {
  const montar = (red) => {
    const o = {}; const guardado = [];
    const ctx = { self: { addEventListener: (n, f) => { o[n] = f; }, skipWaiting() {}, clients: { claim() {} } }, fetch: red,
      caches: { open: async () => ({ addAll: async (x) => guardado.push(...x) }), keys: async () => ['octopus-sin-conexion-v1', 'vieja'], delete: async (k) => { guardado.push(`-${k}`); }, match: async (k) => `guardado:${k}` } };
    vm.runInNewContext(leer('public/sw.js'), ctx);
    const pedir = (request) => { let r; o.fetch({ request, respondWith: (x) => { r = x; } }); return r; };
    return { o, guardado, pedir };
  };
  test('guarda la página sin conexión y su ícono, y nada más', async () => {
    const s = montar(); let p; s.o.install({ waitUntil: (x) => { p = x; } }); await p;
    assert.deepEqual(s.guardado, ['sin-conexion.html', 'octopus-192.png']);
  });
  test('no se mete con la API ni con el código de la app', () => {
    const s = montar(async () => 'red');
    assert.equal(s.pedir({ mode: 'cors', destination: '', url: 'https://x/api/dashboard' }), undefined);
    assert.equal(s.pedir({ mode: 'cors', destination: 'script', url: 'https://x/octopus/assets/index-a.js' }), undefined);
  });
  test('con internet muestra la página de verdad; sin internet, el aviso', async () => {
    assert.equal(await montar(async () => 'red').pedir({ mode: 'navigate', url: 'https://x/octopus/dashboard' }), 'red');
    assert.equal(await montar(async () => { throw new Error('sin red'); }).pedir({ mode: 'navigate', url: 'https://x/octopus/dashboard' }), 'guardado:sin-conexion.html');
  });
  test('la página sin conexión no depende de ningún archivo de internet', () => {
    assert.doesNotMatch(leer('public/sin-conexion.html'), /(src|href)="https?:/);
  });
});

describe('Tablas que en el teléfono son tarjetas', async () => {
  const { vestirTabla } = await import('../../src/lib/tablasMovil.js');
  // Un DOM mínimo: solo lo que usa vestirTabla.
  const celda = (texto = '', { span = 1, casilla = false, boton = false, titulo = false } = {}) => {
    const c = new Set(); const a = {};
    return { colSpan: span, textContent: texto, innerText: texto, dataset: {}, titulo,
      querySelector: (s) => ((casilla && /checkbox/.test(s)) || (boton && /button/.test(s)) ? {} : null),
      classList: { contains: (x) => c.has(x), toggle: (x, si) => (si ? c.add(x) : c.delete(x)) }, getAttribute: (k) => a[k] ?? null, setAttribute: (k, v) => { a[k] = v; }, papel: () => [...c].join(), col: () => a['data-col'] };
  };
  const vestir = (cab, celdas) => { vestirTabla({ tHead: { rows: [{ cells: cab.map((x) => celda(x)) }] }, tBodies: [{ rows: [{ cells: celdas, querySelector: () => celdas.find((x) => x.titulo) || null }] }] }); return celdas; };
  test('la primera celda con texto es el título, la casilla se marca y el resto lleva su columna', () => {
    const [a, b, c, d] = vestir(['', 'Empresa', 'Monto ▼', 'Acciones'], [celda('', { casilla: true }), celda('Uno SPA'), celda('$10'), celda('Ver', { boton: true })]);
    assert.deepEqual([a.papel(), b.papel(), c.papel(), d.papel()], ['marcar', 'titulo', '', 'acciones']);
    assert.equal(c.col(), 'Monto');
  });
  test('una celda vacía o con raya no ocupa lugar', () => {
    const [, b, c] = vestir(['Empresa', 'Folio', 'Nota'], [celda('Uno'), celda('—'), celda('')]);
    assert.deepEqual([b.papel(), c.papel()], ['vacia', 'vacia']);
  });
  test('con data-titulo manda la celda elegida, aunque no sea la primera', () => {
    const [a, b] = vestir(['Fecha', 'Cliente'], [celda('01-12'), celda('Uno SPA', { titulo: true })]);
    assert.deepEqual([a.papel(), b.papel(), a.col()], ['', 'titulo', 'Fecha']);
  });
  test('una fila de detalle de lado a lado no recibe nombre de columna', () => {
    const [a] = vestir(['A', 'B', 'C'], [celda('detalle', { span: 3 })]);
    assert.equal(a.papel(), 'completa'); assert.equal(a.col(), '');
  });
  test('MainPage la enciende, y hay al menos 15 pantallas que la usan', () => {
    assert.match(leer('src/components/MainPage.jsx'), /useTablasMovil\(\)/);
    const n = PANTALLAS.filter((f) => /<table[^>]*\btarjetas\b/.test(leer(f))).length;
    assert.ok(n >= 15, `solo ${n}`);
  });
});

describe('Fluidez', () => {
  test('la app y el menú usan los mismos importadores: lo adelantado es lo que se abre', async () => {
    const app = leer('src/routes/App.jsx'); const { SECCIONES } = await import('../../src/routes/secciones.js');
    assert.match(app, /SECCIONES/);
    for (const id of ['dashboard', 'CRM', 'facturacion', 'bancos', 'contabilidad', 'tareas']) assert.equal(typeof SECCIONES[id], 'function', id);
  });
  test('con ahorro de datos o señal 2G no se adelanta nada', async () => {
    const { adelantarEnCalma } = await import('../../src/routes/secciones.js');
    const antes = Object.getOwnPropertyDescriptor(globalThis, 'navigator'); let relojes = 0; const st = globalThis.setTimeout;
    globalThis.window = { requestIdleCallback: (f) => f() };
    globalThis.setTimeout = () => { relojes += 1; return 0; };
    try {
      for (const connection of [{ saveData: true }, { effectiveType: '2g' }, { effectiveType: 'slow-2g' }]) { Object.defineProperty(globalThis, 'navigator', { value: { connection }, configurable: true }); adelantarEnCalma(['CRM'])(); }
      assert.equal(relojes, 0);
      Object.defineProperty(globalThis, 'navigator', { value: { connection: { effectiveType: '4g' } }, configurable: true }); adelantarEnCalma(['CRM'])();
      assert.equal(relojes, 1);
    } finally { globalThis.setTimeout = st; delete globalThis.window; if (antes) Object.defineProperty(globalThis, 'navigator', antes); }
  });
  test('la librería de Excel (430 KB) se baja al importar o exportar, no al entrar', () => {
    const PERMITIDA = new Set(['src/components/dashboard/AgendaYGastosCliente.jsx']);
    assert.deepEqual(PANTALLAS.filter((f) => /^import .*from ['"]xlsx['"]/m.test(leer(f)) && !PERMITIDA.has(f)), []);
  });
  test('el logo pesa menos de 60 KB y ya no hay animación en cada fila', () => {
    for (const f of ['octopus-logo.webp', 'octopus-marca.webp', 'octopus-letras.webp']) assert.ok(statSync(join(RAIZ, 'src/assets/marca', f)).size < 60 * 1024, f);
    assert.deepEqual(PANTALLAS.filter((f) => /motion\.tr[\s\S]{0,300}delay:\s*(i|idx|index)\s*\*/.test(leer(f))), []);
  });
});

describe('Un solo idioma visual', () => {
  test('ninguna pantalla vuelve a la letra de 8 o 9 px', () => {
    assert.deepEqual(PANTALLAS.filter((f) => /text-\[[789](\.\d)?px\]/.test(leer(f))), []);
  });
  test('los textos y botones verdes usan el tono que se lee (4,5 a 1), no el claro', () => {
    const lum = (h) => { const [r, g, b] = h.match(/../g).map((x) => parseInt(x, 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    assert.ok(1.05 / (lum('15803f') + 0.05) >= 4.5);
    assert.deepEqual(PANTALLAS.filter((f) => /(?<![\w:-])(text|bg)-\[#(1fa34a|199b4d)\](?!\/)/.test(leer(f))), []);
  });
  test('«Elegir empresa» de Contabilidad abre el selector de arriba', () => {
    assert.match(leer('src/components/Contabilidad.jsx'), /CustomEvent\('octopus:elegir-empresa'\)/);
    assert.match(leer('src/components/ui/GlobalCompanySelector.jsx'), /addEventListener\('octopus:elegir-empresa'/);
  });
  test('la barra de abajo se esconde al escribir, al imprimir y con el teléfono de lado', () => {
    const b = leer('src/components/armazon/BarraInferior.jsx');
    assert.match(b, /if \(escribiendo\) return null/); assert.match(b, /no-imprimir/); assert.match(b, /max-height:480px\)\]:hidden/);
    assert.match(leer('src/index.css'), /\(max-height: 480px\) \{ \.caja-seccion/);
  });
  test('quien pidió menos movimiento en su teléfono, lo tiene', () => { assert.match(leer('src/index.css'), /prefers-reduced-motion: reduce/); });
});
