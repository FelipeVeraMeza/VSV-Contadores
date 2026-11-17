// ============================================================================
// LO DEL 17-11-2026, MIRADO EN EL NAVEGADOR · tasa de PPM y semáforo de cuentas
// ----------------------------------------------------------------------------
// Abre qa/casos/fixtures/banco-17-11.html, que monta los componentes REALES:
//   · TasaPpmEnComenzar: sin tasa avisa en rojo y deja escribirla; con tasa
//     la muestra. Al guardar manda PUT /api/iva/ppm con la tasa como número.
//   · ModalTasasPpm: lista primero las que faltan, rechaza tasas fuera de
//     0–50 % y manda solo las escritas.
//   · SelectorCuenta: «internet» encuentra TELEFONOS y Enter la elige.
//   · AsientoRevision: cada compra dice su color (de siempre, sugerida,
//     elegir, a mano).
// Las respuestas del servidor las da Puppeteer: no hay backend.
//
// REQUIERE vite dev en el puerto 5199:  npx vite --port 5199 --strictPort
// Sin él, la suite se salta sola.
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import puppeteer from 'puppeteer';

const URL = 'http://localhost:5199/qa/casos/fixtures/banco-17-11.html';
let navegador = null;
let pagina = null;
const pedidos = [];
const errores = [];
// Se mira ANTES de declarar las pruebas: el `skip` se evalúa al declararlas.
let hayServidor = false;
try { hayServidor = (await fetch(URL, { signal: AbortSignal.timeout(3000) })).ok; } catch { hayServidor = false; }
if (!hayServidor) console.log('      ⚠ vite dev no está en :5199 — la suite se salta.');

before(async () => {
    if (!hayServidor) return;
    navegador = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox', '--disable-setuid-sandbox'] });
    pagina = await navegador.newPage();
    await pagina.setViewport({ width: 1100, height: 1400 });
    pagina.on('pageerror', (e) => errores.push(e.message));
    await pagina.setRequestInterception(true);
    pagina.on('request', (req) => {
        if (req.url().includes('/api/iva/ppm') && req.method() === 'PUT') {
            pedidos.push(JSON.parse(req.postData() || '{}'));
            req.respond({ status: 200, contentType: 'application/json',
                headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' },
                body: JSON.stringify({ success: true, guardadas: 1, recalculadas: 1, yaGuardadasEnSii: [] }) });
            return;
        }
        if (req.method() === 'OPTIONS' && req.url().includes('/api/')) {
            req.respond({ status: 204, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' } });
            return;
        }
        req.continue();
    });
    await pagina.goto(URL, { waitUntil: 'networkidle0' });
    await pagina.waitForSelector('[data-prueba="asientos"]', { timeout: 15000 });
});

after(async () => { if (navegador) await navegador.close(); });

const texto = (sel) => pagina.$eval(sel, el => el.innerText);
const omitir = () => !hayServidor;

describe('Tasa de PPM en «Comenzar proceso»', () => {
    test('sin tasa: aviso rojo con la explicación y un campo para escribirla', { skip: omitir() }, async () => {
        const t = await texto('[data-prueba="comenzar-sin-tasa"]');
        assert.match(t, /Falta la tasa de PPM \(código 115\)/);
        assert.match(t, /Operación Renta/);
        const desactivado = await pagina.$eval('[data-prueba="comenzar-sin-tasa"] button', b => b.disabled);
        assert.equal(desactivado, true, 'sin escribir nada, «Guardar tasa» está apagado');
    });
    test('con tasa: la muestra con su origen', { skip: omitir() }, async () => {
        const t = await texto('[data-prueba="comenzar-con-tasa"]');
        assert.match(t, /0,25 %/);
        assert.match(t, /ficha del cliente/);
    });
    test('escribir 0,5 y guardar manda la tasa como número al servidor', { skip: omitir() }, async () => {
        await pagina.type('[data-prueba="comenzar-sin-tasa"] input', '0,5');
        await pagina.click('[data-prueba="comenzar-sin-tasa"] button');
        await pagina.waitForFunction(() => window.__tasaGuardada === true, { timeout: 5000 });
        const p = pedidos.at(-1);
        assert.equal(p.periodo, '2026-10');
        assert.deepEqual(p.tasas, [{ empresaId: '11111111-1111-1111-1111-111111111111', tasa: 0.5 }]);
    });
});

describe('Ventana «Tasa de PPM» del mes', () => {
    test('lista primero solo las que faltan (2 de 3)', { skip: omitir() }, async () => {
        await pagina.click('[data-prueba="abrir-modal"]');
        await pagina.waitForSelector('input[aria-label="Tasa de PPM de AWKA LTDA"]', { timeout: 3000 });
        const filas = await pagina.$$eval('table tbody tr', trs => trs.map(t => t.innerText));
        const delModal = filas.filter(f => /SUHOUSE|AWKA|BEDOMAX/.test(f));
        assert.equal(delModal.length, 2);
        assert.ok(delModal.every(f => /sin tasa/.test(f)));
    });
    test('una tasa de 80 % se marca y no deja guardar', { skip: omitir() }, async () => {
        await pagina.type('input[aria-label="Tasa de PPM de AWKA LTDA"]', '80');
        const t = await pagina.$eval('body', b => b.innerText);
        assert.match(t, /fuera de 0 a 50 %/);
        const boton = await pagina.$$eval('button', bs => bs.find(b => /y recalcular/.test(b.innerText))?.disabled);
        assert.equal(boton, true);
    });
    test('corregida a 1, guarda solo esa', { skip: omitir() }, async () => {
        const sel = 'input[aria-label="Tasa de PPM de AWKA LTDA"]';
        await pagina.click(sel, { clickCount: 3 });
        await pagina.type(sel, '1');
        const antes = pedidos.length;
        await pagina.$$eval('button', bs => bs.find(b => /y recalcular/.test(b.innerText)).click());
        await pagina.waitForFunction(() => window.__modalGuardado === true, { timeout: 5000 });
        assert.equal(pedidos.length, antes + 1);
        assert.deepEqual(pedidos.at(-1).tasas, [{ empresaId: '22222222-2222-2222-2222-222222222222', tasa: 1 }]);
    });
});

describe('Elegir la cuenta escribiendo', () => {
    test('«internet» encuentra TELEFONOS y Enter la elige', { skip: omitir() }, async () => {
        await pagina.click('[data-prueba="abrir-selector"]');
        await pagina.waitForSelector('[data-prueba="selector"] input', { timeout: 3000 });
        await pagina.type('[data-prueba="selector"] input', 'internet');
        const primera = await pagina.$eval('[data-prueba="selector"] li', li => li.innerText);
        assert.match(primera, /4201-31/);
        await pagina.keyboard.press('Enter');
        assert.equal(await texto('[data-prueba="elegida"]'), '4201-31');
    });
});

describe('Semáforo de cada compra', () => {
    const casos = [['verde-001', /Cuenta de siempre/], ['ambar-002', /Sugerida, revisa/], ['rojo-003', /Sin cuenta: elígela/], ['mano-004', /Elegida a mano/]];
    for (const [clave, re] of casos) {
        test(`${clave} dice ${re}`, { skip: omitir() }, async () => {
            assert.match(await texto(`[data-asiento="${clave}"]`), re);
        });
    }
    test('la roja explica qué hacer y la sugerida dice por qué', { skip: omitir() }, async () => {
        assert.match(await texto('[data-asiento="rojo-003"]'), /escribe qué es/);
        assert.match(await texto('[data-asiento="ambar-002"]'), /combustible/);
    });
    test('el buscador se abre al pulsar el código de la cuenta de gasto', { skip: omitir() }, async () => {
        await pagina.$$eval('[data-asiento="rojo-003"] button', bs => bs.find(b => b.innerText.trim() === '4201-08').click());
        await pagina.waitForSelector('[data-asiento="rojo-003"] input[placeholder*="arriendo"]', { timeout: 3000 });
    });
    test('sin errores de JavaScript en la página', { skip: omitir() }, async () => {
        assert.deepEqual(errores, []);
    });
});
