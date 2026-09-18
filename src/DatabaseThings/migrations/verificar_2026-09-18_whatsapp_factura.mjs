/**
 * =============================================================================
 * Verificación en el navegador · mandar una factura por WhatsApp
 * =============================================================================
 * Abre Historial de Documentos (ventas), toca el botón de WhatsApp de una
 * factura, elige el primer número y revisa el enlace que se abriría.
 *
 * NO ABRE NINGÚN CHAT: `window.open` se reemplaza antes de cargar la página y
 * solo anota la dirección. Mandarle un mensaje de prueba a un cliente real no es
 * una verificación, es un incidente.
 *
 *     node src/DatabaseThings/migrations/verificar_2026-09-18_whatsapp_factura.mjs
 * =============================================================================
 */
import 'dotenv/config';
import { pool } from '../../database/db.js';
import puppeteer from 'puppeteer';
import { randomUUID } from 'crypto';
import path from 'node:path';

const BASE = process.env.BASE_VERIFICAR || 'http://localhost:3000';
const FOTOS = process.env.FOTOS_DIR || path.resolve('tmp');
const SESSION_ID = randomUUID();
const checks = [];
const ok = (n, c, d = '') => checks.push({ comprobación: n, resultado: c ? '✅' : '❌', detalle: d });
let browser;

try {
  const { rows: [u] } = await pool.query(
    `SELECT id, nombre, rol::text AS rol FROM usuario
      WHERE activo AND rol::text='Administrador' AND ve_solo_empresas_asignadas = false
      ORDER BY (nombre ILIKE '%master%') DESC LIMIT 1`);
  await pool.query(`INSERT INTO sessions (session_id, usuario_id, expires_at) VALUES ($1,$2, NOW() + INTERVAL '1 hour')`, [SESSION_ID, u.id]);
  const USER = { id: u.id, nombre: u.nombre, rol: u.rol, sessionId: SESSION_ID,
    modulos: { puedeVerContabilidad:true, puedeVerFacturacion:true, puedeVerRrhh:true,
               puedeVerOperacionRenta:true, puedeVerCrm:true, puedeVerAdmin:true } };

  browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1600, height: 1000 });
  const errores = [];
  page.on('pageerror', e => errores.push(e.message));
  // Antes de que cargue cualquier script de la página.
  await page.evaluateOnNewDocument(() => {
    window.__abiertos = [];
    window.open = (url) => { window.__abiertos.push(String(url)); return null; };
  });

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.evaluate((u) => { localStorage.setItem('user', JSON.stringify(u)); localStorage.setItem('companyScope','ALL'); }, USER);
  await page.goto(BASE + '/facturacion?sub=documentos', { waitUntil: 'networkidle2', timeout: 45000 });
  await new Promise(r => setTimeout(r, 5000));

  const botones = await page.evaluate(() =>
    [...document.querySelectorAll('button[title^="Mandar el folio"]')].map(b => b.title));
  ok('cada factura de venta tiene su botón de WhatsApp', botones.length > 0, `${botones.length} botones · ${botones[0] || ''}`);

  // Se recorren las filas hasta dar con un cliente que tenga números: el de la
  // primera fila puede no tener ninguno, y entonces el enlace no se ejercería.
  const leerModal = () => page.evaluate(() => {
    const h = [...document.querySelectorAll('h3')].find(x => x.innerText.includes('Mandar por WhatsApp'));
    const caja = h?.closest('div.w-full');
    if (!caja) return null;
    const opciones = [...caja.querySelectorAll('button')].filter(b => /\+56 \d/.test(b.innerText)).map(b => b.innerText.replace(/\s+/g, ' ').trim());
    return { texto: caja.innerText, opciones };
  });
  let modal = null, vistoSinNumeros = false;
  for (let i = 0; i < botones.length; i++) {
    await page.evaluate((k) => document.querySelectorAll('button[title^="Mandar el folio"]')[k]?.click(), i);
    await new Promise(r => setTimeout(r, 2000));
    modal = await leerModal();
    if (modal && /no tiene ningún teléfono/.test(modal.texto)) vistoSinNumeros = true;
    if (modal?.opciones.length) break;
    await page.keyboard.press('Escape');
    await page.evaluate(() => {
      const h = [...document.querySelectorAll('h3')].find(x => x.innerText.includes('Mandar por WhatsApp'));
      h?.closest('div.w-full')?.querySelector('button')?.click();
    });
    await new Promise(r => setTimeout(r, 400));
  }
  if (vistoSinNumeros) ok('un cliente sin teléfono se avisa, no se queda en blanco', true);
  ok('abre la lista de números', !!modal, modal ? modal.texto.split('\n').slice(0, 2).join(' · ') : 'no abrió');
  ok('recuerda adjuntar el PDF', /Adjunta el PDF/i.test(modal?.texto || ''));
  const sinNumeros = /no tiene ningún teléfono/.test(modal?.texto || '');
  ok('ofrece números o avisa que no hay', (modal?.opciones.length || 0) > 0 || sinNumeros,
     modal?.opciones.length ? modal.opciones.join(' | ') : 'sin números: lo avisa');
  await page.screenshot({ path: path.join(FOTOS, 'whatsapp-factura.png') });

  if (modal?.opciones.length) {
    await page.evaluate(() => {
      const h = [...document.querySelectorAll('h3')].find(x => x.innerText.includes('Mandar por WhatsApp'));
      [...h.closest('div.w-full').querySelectorAll('button')].find(b => /\+56 \d/.test(b.innerText))?.click();
    });
    await new Promise(r => setTimeout(r, 800));
    const abiertos = await page.evaluate(() => window.__abiertos);
    const url = abiertos[0] || '';
    ok('abre wa.me con un número chileno completo', /^https:\/\/wa\.me\/56\d{9}\?text=/.test(url), url.slice(0, 40) + '…');
    const texto = url.includes('text=') ? decodeURIComponent(url.split('text=')[1]) : '';
    ok('el mensaje trae el folio', /N° \d+/.test(texto), texto.slice(0, 110));
  }

  ok('sin errores de JavaScript', errores.length === 0, errores.slice(0, 2).join(' | '));
  console.table(checks);
  const malas = checks.filter(c => c.resultado === '❌');
  console.log(malas.length ? `\n❌ ${malas.length} de ${checks.length} fallaron` : `\n✅ ${checks.length}/${checks.length} bien`);
  if (malas.length) process.exitCode = 1;
} catch (e) {
  console.error('💥', e.message);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close().catch(() => {});
  await pool.query('DELETE FROM sessions WHERE session_id = $1', [SESSION_ID]).catch(() => {});
  await pool.end();
}
