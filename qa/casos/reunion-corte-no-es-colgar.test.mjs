// ============================================================================
// UNA LLAMADA QUE SE CORTA NO ES UNA LLAMADA COLGADA
// ----------------------------------------------------------------------------
// 22-12-2026, «se me ha caído 4 veces»: en plena reunión aparecía sola la
// ventana «¿Qué quedó acordado?». Cuando falla el servidor de video, Jitsi
// recarga su ventana y vuelve a entrar; al recargarse manda
// `videoConferenceLeft`, el mismo aviso que al colgar, y el sistema cerraba la
// llamada. Colgar de verdad manda además `readyToClose`.
//
// Se monta el proveedor REAL de la llamada en un navegador, con un Jitsi de
// mentira que solo sabe mandar avisos. Con JITSI_REAL=1 se usa el servidor de
// verdad (sale a internet, ~1 minuto) y se le recarga la ventana.
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import crypto from 'node:crypto';
import { build } from 'esbuild';
import puppeteer from 'puppeteer';

const RAIZ = process.cwd();
const REAL = process.env.JITSI_REAL === '1';
const DOMINIO = REAL ? 'jitsi.riot.im' : 'video.prueba';
const URL_PAGINA = 'http://localhost/prueba-reunion';

const ENTRADA = `
import React from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { LlamadaProvider, useLlamada } from '@/contexts/LlamadaContext.jsx';
const Mando = () => { const l = useLlamada(); window.llamada = l; return null; };
createRoot(document.getElementById('app')).render(
  <MemoryRouter><LlamadaProvider><Mando /></LlamadaProvider></MemoryRouter>);
`;

const JITSI_FALSO = `
window.salas = [];
window.JitsiMeetExternalAPI = class {
  constructor(d, o) { this.o = o; this.oyentes = {}; this.cerrada = false; window.salas.push(this); }
  addEventListener(e, f) { (this.oyentes[e] ||= []).push(f); }
  avisar(e, d) { (this.oyentes[e] || []).forEach((f) => f(d)); }
  dispose() { this.cerrada = true; }
};`;

let nav, codigo;
before(async () => {
    const r = await build({
        stdin: { contents: ENTRADA, resolveDir: RAIZ, loader: 'jsx' },
        bundle: true, write: false, format: 'iife', jsx: 'automatic', logLevel: 'error',
        alias: { '@': path.join(RAIZ, 'src') },
        loader: { '.js': 'jsx', '.png': 'dataurl', '.svg': 'dataurl' },
        define: { 'import.meta.env': '{"VITE_API_URL":"http://localhost"}', 'process.env.NODE_ENV': '"production"' },
    });
    codigo = r.outputFiles[0].text;
    nav = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--mute-audio'] });
});
after(async () => { await nav?.close(); });

/** Una persona que entra a su propia reunión. `apuro` acorta las esperas largas. */
async function entrar({ apuro = 50 } = {}) {
    const p = await nav.newPage();
    p.setDefaultTimeout(REAL ? 30000 : 6000);
    p.on('pageerror', (e) => console.log('   error en la página:', String(e.message || e).slice(0, 300)));
    const pedidos = [];
    const sala = `prueba-${crypto.randomBytes(12).toString('hex')}`;
    const reunion = { id: 'r1', titulo: 'Reunión de prueba', creadoPor: 'u1', participantes: [], iniciadaAt: new Date().toISOString() };
    await p.setRequestInterception(true);
    p.on('request', (q) => {
        const u = q.url();
        if (u === URL_PAGINA) return q.respond({ contentType: 'text/html', body: '<!doctype html><div id="app"></div>' });
        if (u.includes('/external_api.js') && !REAL) return q.respond({ contentType: 'text/javascript', body: JITSI_FALSO });
        if (u.includes('/api/')) {
            // Se contesta ACÁ: la dirección compilada es la del servidor real y
            // ninguna petición de esta prueba puede llegarle.
            const cabeceras = { 'access-control-allow-origin': 'http://localhost', 'access-control-allow-credentials': 'true', 'access-control-allow-methods': '*', 'access-control-allow-headers': q.headers()['access-control-request-headers'] || '*' };
            if (q.method() === 'OPTIONS') return q.respond({ status: 204, headers: cabeceras });
            pedidos.push(new URL(u).pathname);
            return q.respond({ contentType: 'application/json', headers: cabeceras, body: JSON.stringify({ success: true, reunion, sala, dominio: DOMINIO }) });
        }
        return REAL ? q.continue() : q.abort();
    });
    await p.evaluateOnNewDocument((n) => {
        if (window !== window.top) return;
        localStorage.setItem('user', JSON.stringify({ id: 'u1', nombre: 'Prueba', rol: 'Administrador', sessionId: 's' }));
        const real = window.setTimeout.bind(window);
        window.setTimeout = (f, ms, ...a) => real(f, ms >= 1000 ? ms / n : ms, ...a);
    }, apuro);
    await p.goto(URL_PAGINA);
    await p.addScriptTag({ content: codigo });
    await p.waitForFunction(() => window.llamada);
    await p.evaluate((r) => window.llamada.entrar(r), reunion);
    if (!REAL) {
        await p.waitForFunction(() => window.salas?.length === 1);
        await p.evaluate(() => window.salas[0].avisar('videoConferenceJoined'));
    }
    return { p, pedidos };
}
const texto = (p) => p.evaluate(() => document.body.innerText);
const enLlamada = (p) => p.evaluate(() => window.llamada.enLlamada);
const pausa = (ms) => new Promise((r) => setTimeout(r, ms));
const salidas = (pedidos) => pedidos.filter((u) => u.endsWith('/salir')).length;

describe('Reuniones · un corte no cuelga la llamada', { skip: REAL }, () => {
    test('se corta y vuelve sola: sigue en la llamada y no pregunta qué quedó acordado', async () => {
        const { p, pedidos } = await entrar();
        await p.evaluate(() => window.salas[0].avisar('videoConferenceLeft'));
        await p.waitForFunction(() => /Volviendo a entrar/.test(document.body.innerText), { timeout: 3000 });
        assert.equal(await enLlamada(p), true);
        assert.doesNotMatch(await texto(p), /Qué quedó acordado/);
        await p.evaluate(() => window.salas[0].avisar('videoConferenceJoined'));
        await p.waitForFunction(() => !/Volviendo a entrar/.test(document.body.innerText), { timeout: 3000 });
        await pausa(700);   // más que la espera de 25 s (acortada): no se rearma una sala sana
        assert.equal(await p.evaluate(() => window.salas.length), 1);
        assert.equal(salidas(pedidos), 0);
        await p.close();
    });

    test('si Jitsi no vuelve, la sala se arma de nuevo hasta 3 veces y después decide la persona', async () => {
        const { p } = await entrar();
        await p.evaluate(() => window.salas[0].avisar('videoConferenceLeft'));
        await p.waitForFunction(() => /No se pudo volver a entrar/.test(document.body.innerText), { timeout: 8000 });
        assert.equal(await p.evaluate(() => window.salas.length), 4);
        assert.equal(await p.evaluate(() => window.salas.filter((s) => !s.cerrada).length), 1, 'queda una sola sala con el micrófono');
        assert.equal(await enLlamada(p), true);
        await p.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.innerText.trim() === 'Entrar ahora').click());
        await p.waitForFunction(() => window.salas.length === 5, { timeout: 3000 });
        await p.evaluate(() => window.salas[4].avisar('videoConferenceJoined'));
        await p.waitForFunction(() => !/volver a entrar|Volviendo a entrar/.test(document.body.innerText), { timeout: 3000 });
        await p.close();
    });

    test('colgar de verdad cierra una vez, pregunta los acuerdos y no muestra «se cortó»', async () => {
        const { p, pedidos } = await entrar();
        await p.evaluate(() => { const s = window.salas[0]; s.avisar('videoConferenceLeft'); s.avisar('readyToClose'); s.avisar('videoConferenceLeft'); });
        await p.waitForFunction(() => /Qué quedó acordado/.test(document.body.innerText), { timeout: 3000 });
        assert.equal(await enLlamada(p), false);
        assert.doesNotMatch(await texto(p), /Se cortó la conexión/);
        assert.equal(salidas(pedidos), 1);
        assert.equal(await p.evaluate(() => window.salas[0].cerrada), true);
        await p.close();
    });

    test('desde la ventana de acuerdos se puede volver a la misma llamada', async () => {
        const { p, pedidos } = await entrar();
        await p.evaluate(() => window.salas[0].avisar('readyToClose'));
        await p.waitForFunction(() => /Volver a la llamada/.test(document.body.innerText), { timeout: 3000 });
        await p.evaluate(() => [...document.querySelectorAll('button')].find((b) => /Volver a la llamada/.test(b.innerText)).click());
        await p.waitForFunction(() => window.llamada.enLlamada && window.salas.length === 2, { timeout: 3000 });
        assert.doesNotMatch(await texto(p), /Qué quedó acordado/);
        assert.equal(pedidos.filter((u) => u.endsWith('/terminar')).length, 0);
        await p.close();
    });
});

describe('Reuniones · contra el servidor de video de verdad', { skip: !REAL }, () => {
    test('Jitsi recarga su ventana: la llamada sigue y vuelve a entrar', { timeout: 110000 }, async () => {
        const { p, pedidos } = await entrar({ apuro: 1 });
        const adentro = () => p.waitForFunction(() => window.entradas >= (window.meta || 1), { timeout: 45000 });
        await p.waitForFunction(() => document.querySelector('iframe'), { timeout: 20000 });
        await p.evaluate(() => {
            window.entradas = 0; window.avisos = [];
            window.addEventListener('message', (e) => { const t = JSON.stringify(e.data); for (const n of ['video-conference-joined', 'video-conference-left', 'video-ready-to-close']) if (t.includes(n)) { window.avisos.push(n); if (n.endsWith('joined')) window.entradas++; } });
        });
        await adentro();
        await pausa(3000);
        const marco = p.frames().find((f) => f.url().includes('jitsi.riot.im'));
        await p.evaluate(() => { window.meta = 2; });
        await marco.evaluate(() => { setTimeout(() => location.reload(), 50); });
        await pausa(2500);
        console.log('   avisos de Jitsi tras la recarga:', await p.evaluate(() => window.avisos.join(' → ')));
        assert.equal(await enLlamada(p), true, 'la recarga de Jitsi colgó la llamada');
        assert.doesNotMatch(await texto(p), /Qué quedó acordado/);
        await adentro();
        await p.waitForFunction(() => !/Volviendo a entrar/.test(document.body.innerText), { timeout: 5000 });
        assert.equal(salidas(pedidos), 0);
        await p.close();
    });
});
