/**
 * =============================================================================
 * Verificación en el navegador · «Cobro del Mes» con IVA y pagos parciales
 * =============================================================================
 *
 * Qué comprueba, con sesión real y datos reales:
 *   1. el mostrador de la cobranza (facturado con IVA · pagado · por cobrar)
 *   2. la columna «Pagado · falta»
 *   3. la línea de IVA y total bajo cada monto
 *   4. que el panel «Pagos» abre y muestra neto + IVA = total
 *   5. que la página no tira errores de JavaScript
 *
 * NO REGISTRA NINGÚN PAGO: abrir el panel basta para verlo, y cargar un abono
 * sobre un cobro real dejaría el mes cuadrando con plata que no entró. El alta
 * y el borrado de pagos los prueba `qa/casos/pago-parcial.test.mjs` sobre un
 * cobro de prueba en enero de 2099.
 *
 * Requisitos: front en :3000 apuntando a la API local (config.js) y backend en
 * :4000 con el código del 17-09-2026. Crea una sesión propia y la BORRA.
 *
 *     node src/DatabaseThings/migrations/verificar_2026-09-17_cobro_del_mes.mjs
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
const ok = (nombre, cumple, detalle = '') => checks.push({ comprobación: nombre, resultado: cumple ? '✅' : '❌', detalle });
let browser;

try {
  const { rows: [u] } = await pool.query(
    `SELECT id, nombre, rol::text AS rol FROM usuario
      WHERE activo AND rol::text='Administrador' AND ve_solo_empresas_asignadas = false
      ORDER BY (nombre ILIKE '%master%') DESC LIMIT 1`);
  await pool.query(
    `INSERT INTO sessions (session_id, usuario_id, expires_at) VALUES ($1,$2, NOW() + INTERVAL '1 hour')`,
    [SESSION_ID, u.id]);

  const USER = { id: u.id, nombre: u.nombre, rol: u.rol, sessionId: SESSION_ID,
    modulos: { puedeVerContabilidad:true, puedeVerFacturacion:true, puedeVerRrhh:true,
               puedeVerOperacionRenta:true, puedeVerCrm:true, puedeVerAdmin:true } };

  browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1600, height: 1000 });
  const errores = [];
  page.on('pageerror', e => errores.push(e.message));

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.evaluate((u) => { localStorage.setItem('user', JSON.stringify(u)); localStorage.setItem('companyScope','ALL'); }, USER);
  await page.goto(BASE + '/facturacion?sub=cobros', { waitUntil: 'networkidle2', timeout: 45000 });
  await new Promise(r => setTimeout(r, 4000));

  const txt = await page.evaluate(() => document.body.innerText);

  // 1 · el mostrador
  const mostrador = txt.split('\n').find(l => l.includes('De lo facturado este mes')) || '';
  ok('mostrador de la cobranza visible', /pagado/.test(mostrador), mostrador.slice(0, 110));
  const lineaIva = txt.split('\n').find(l => /^neto \$.*IVA \$.*total \$/.test(l.trim())) || '';
  ok('neto · IVA · total del mes', !!lineaIva, lineaIva.trim());

  // Las cifras del mostrador deben ser las del servidor, no otras.
  const res = await page.evaluate(async (sid) => {
    const r = await fetch('http://localhost:4000/api/cobros/resumen', { headers: { 'x-session-id': sid } });
    return r.json();
  }, SESSION_ID);
  const co = res.cobranza || {};
  const fmt = (n) => '$' + Number(n || 0).toLocaleString('es-CL');
  ok('el mostrador dice lo mismo que el servidor',
     mostrador.includes(fmt(co.emitidoBruto)) && mostrador.includes(fmt(co.pagado)),
     `servidor: emitido ${fmt(co.emitidoBruto)} · pagado ${fmt(co.pagado)} · falta ${fmt(co.falta)}`);
  ok('total = neto + IVA', co.bruto === co.neto + co.iva, `${fmt(co.neto)} + ${fmt(co.iva)} = ${fmt(co.bruto)}`);

  // 2 · la columna nueva
  const columnas = await page.evaluate(() => [...document.querySelectorAll('table thead th')].map(t => t.innerText.trim()));
  ok('columna «Pagado · falta»', columnas.includes('Pagado · falta'), columnas.filter(Boolean).join(' | '));

  // 3 · IVA bajo el monto
  const lineasIva = (txt.match(/\+IVA \$[\d.]+ · \$[\d.]+/g) || []);
  ok('IVA y total bajo cada monto', lineasIva.length > 0, `${lineasIva.length} filas · ej. «${lineasIva[0] || '—'}»`);

  await page.screenshot({ path: path.join(FOTOS, 'cobros-mes-nuevo.png') });

  // 4 · el panel de pagos, sobre un pendiente de pago real (solo se abre)
  await page.evaluate(() => {
    const b = [...document.querySelectorAll('button')].find(x => x.innerText.trim() === 'Pend. pago');
    b?.click();
  });
  await new Promise(r => setTimeout(r, 1500));
  const abrio = await page.evaluate(() => {
    const b = [...document.querySelectorAll('button')].find(x => /^Pagos/.test(x.innerText.trim()));
    if (!b) return false;
    b.click(); return true;
  });
  await new Promise(r => setTimeout(r, 2000));
  const panel = await page.evaluate(() => {
    const h = [...document.querySelectorAll('h3')].find(x => x.innerText.includes('Pagos de esta factura'));
    return h ? h.closest('div.w-full')?.innerText || '' : '';
  });
  ok('el panel «Pagos» abre', abrio && panel.includes('Pagos de esta factura'), panel.split('\n').slice(0, 2).join(' · '));
  const m = panel.match(/neto \$([\d.]+) \+ IVA \$([\d.]+)/);
  const tot = panel.match(/Total con IVA\s*\$([\d.]+)/i);   // /i: el CSS lo pinta en MAYÚSCULAS y innerText las devuelve así
  const n = (s) => Number(String(s).replace(/\./g, ''));
  ok('en el panel, neto + IVA = total', !!(m && tot && n(m[1]) + n(m[2]) === n(tot[1])),
     m && tot ? `${m[1]} + ${m[2]} = ${tot[1]}` : 'no se leyeron las cifras');
  ok('el campo pide el monto CON IVA', /Monto recibido · con IVA/.test(panel));
  await page.screenshot({ path: path.join(FOTOS, 'cobros-panel-pagos.png') });

  // 5 · sin errores
  ok('sin errores de JavaScript', errores.length === 0, errores.slice(0, 2).join(' | '));

  console.table(checks);
  const malas = checks.filter(c => c.resultado === '❌');
  console.log(malas.length ? `\n❌ ${malas.length} de ${checks.length} fallaron` : `\n✅ ${checks.length}/${checks.length} bien`);
  console.log(`fotos en ${FOTOS}`);
  if (malas.length) process.exitCode = 1;
} catch (e) {
  console.error('💥', e.message);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close().catch(() => {});
  await pool.query('DELETE FROM sessions WHERE session_id = $1', [SESSION_ID]).catch(() => {});
  await pool.end();
}
