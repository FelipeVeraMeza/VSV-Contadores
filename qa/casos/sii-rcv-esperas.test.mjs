// ============================================================================
// EL ROBOT ESPERA AL PORTAL Y DICE QUÉ PASÓ · 10-12-2026
// ----------------------------------------------------------------------------
// Antes: `page.click('#tabCompra')` a ciegas → «No element found for selector:
// #tabCompra». Con páginas simuladas en un Chrome real, sin entrar al SII:
// `node --test qa/casos/sii-rcv-esperas.test.mjs`
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import puppeteer from 'puppeteer';
import { _paraPruebas } from '../../src/components/contabilidad/scripts/sincronizador_sii.mjs';

const { esperarFormularioRcv, abrirPestanaRcv, prepararYConsultarRCV } = _paraPruebas;
let browser, page;
before(async () => {
    browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox'] });
    page = await browser.newPage();
});
after(() => browser?.close());

describe('Esperas del registro de compras y ventas', { timeout: 120000 }, () => {
    // SEMBRANDO UN SUEÑO 11-2026 (15-12-2026): «El SII no dejó elegir el período».
    const formularioPeriodo = (retrasoMs, meses = ['10', '11']) => `<body>
        <select id="rut"><option value="65198387">65.198.387-8</option></select>
        <select id="mes"></select><select id="anio"></select>
        <script>setTimeout(() => {
            for (const m of ${JSON.stringify(meses)}) document.getElementById('mes').add(new Option(m, m));
            document.getElementById('anio').add(new Option('2026', '2026'));
        }, ${retrasoMs});</script></body>`;
    test('el mes y el año que llegan tarde se esperan y se eligen', async () => {
        await page.setContent(formularioPeriodo(3000));
        await prepararYConsultarRCV(page, 2026, 11, '65198387-8');
        assert.deepEqual(await page.evaluate(() => [document.getElementById('mes').value, document.getElementById('anio').value]), ['11', '2026']);
    });
    test('si el SII no ofrece el mes, el error dice qué ofrece', async () => {
        await page.setContent(formularioPeriodo(0, ['09', '10']));
        await assert.rejects(prepararYConsultarRCV(page, 2026, 11, '65198387-8'),
            /no dejó elegir el período 11\/2026 \(se intentó 3 veces\)\. Ofrece meses 09, 10 y años 2026/);
    });

    test('la pestaña que aparece tarde (el SII lento) se espera y se abre', async () => {
        await page.setContent(`<body><script>
            setTimeout(() => {
                const a = document.createElement('a'); a.id = 'tabCompra'; a.href = '#'; a.textContent = 'COMPRA';
                a.onclick = (e) => { e.preventDefault(); window.abierta = 'compra'; };
                document.body.appendChild(a);
            }, 4000);</script></body>`);
        await abrirPestanaRcv(page, 'compra', 11, 2026);
        assert.equal(await page.evaluate(() => window.abierta), 'compra');
    });

    test('si el SII cambia el id, se usa el respaldo ui-sref', async () => {
        await page.setContent(`<a ui-sref="compra" href="#" onclick="window.abierta='respaldo';return false">COMPRA</a>`);
        await abrirPestanaRcv(page, 'compra', 11, 2026);
        assert.equal(await page.evaluate(() => window.abierta), 'respaldo');
    });

    test('la sesión cortada (volvió al login) se dice en palabras y no se reintenta', async () => {
        await page.setContent(`<form><input id="rutcntr"><input id="clave" type="password"></form>`);
        await assert.rejects(abrirPestanaRcv(page, 'compra', 11, 2026), (e) => {
            assert.match(e.message, /El SII cerró la sesión mientras se consultaba 11\/2026/);
            assert.match(e.message, /misma clave/);
            assert.ok(!e.reintentable);
            return true;
        });
    });

    test('un resultado que no llega trae el aviso del portal y se puede reintentar', async () => {
        await page.setContent(`<div class="alert alert-danger">Servicio temporalmente no disponible</div>`);
        await assert.rejects(abrirPestanaRcv(page, 'venta', 11, 2026), (e) => {
            assert.match(e.message, /no mostró el resultado \(pestaña Ventas\) de 11\/2026/);
            assert.match(e.message, /Servicio temporalmente no disponible/);
            assert.equal(e.reintentable, true);
            return true;
        });
    });

    test('el formulario dibujado tarde por Angular se espera', async () => {
        await page.setContent(`<body><script>
            setTimeout(() => {
                document.body.innerHTML = '<select><option>77.777.777-7</option></select><button>Consultar</button>';
            }, 3000);</script></body>`);
        await esperarFormularioRcv(page, 11, 2026);
    });
});
