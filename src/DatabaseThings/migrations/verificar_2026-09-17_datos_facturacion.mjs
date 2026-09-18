/**
 * =============================================================================
 * Verificación en el navegador · panel «Datos» del Cobro del Mes
 * (orden de compra · crédito o débito · fecha de facturación · predeterminada)
 * =============================================================================
 *
 * NO GUARDA NADA EN COBROS REALES: abre el panel, mira y cierra. La única
 * escritura es la preferencia de la organización, que se pone en «crédito» para
 * ver si viene premarcada y se DEVUELVE a como estaba en el `finally`.
 *
 *     node src/DatabaseThings/migrations/verificar_2026-09-17_datos_facturacion.mjs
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
let browser, orgId = null, defaultOriginal = null;

const abrirDatosDe = async (page, filtro) => {
  await page.evaluate((f) => [...document.querySelectorAll('button')].find(x => x.innerText.trim() === f)?.click(), filtro);
  await new Promise(r => setTimeout(r, 1500));
  const fila = await page.evaluate(() => {
    const b = [...document.querySelectorAll('tbody button')].find(x => x.innerText.trim() === 'Datos');
    const empresa = b?.closest('tr')?.querySelector('td')?.innerText.split('\n')[0] || '';
    b?.click();
    return empresa;
  });
  await new Promise(r => setTimeout(r, 1000));
  return fila;
};
const leerPanel = (page) => page.evaluate(() => {
  const h = [...document.querySelectorAll('h3')].find(x => x.innerText.includes('Datos de facturación'));
  const caja = h?.closest('div.w-full');
  if (!caja) return null;
  const marcada = [...caja.querySelectorAll('button')].find(b => b.className.includes('bg-slate-900') && /Crédito|Débito/.test(b.innerText));
  const fecha = caja.querySelector('input[type=date]');
  return { texto: caja.innerText, marcada: marcada?.innerText || '', min: fecha?.min, max: fecha?.max,
           tieneCasilla: !!caja.querySelector('input[type=checkbox]') };
});
const cerrarPanel = (page) => page.evaluate(() =>
  [...document.querySelectorAll('button')].find(x => x.innerText.trim() === 'Cancelar')?.click());

try {
  const { rows: [u] } = await pool.query(
    `SELECT id, nombre, rol::text AS rol, organizacion_id FROM usuario
      WHERE activo AND rol::text='Administrador' AND ve_solo_empresas_asignadas = false
      ORDER BY (nombre ILIKE '%master%') DESC LIMIT 1`);
  orgId = u.organizacion_id;
  defaultOriginal = (await pool.query('SELECT forma_pago_default FROM organizacion WHERE id=$1', [orgId])).rows[0]?.forma_pago_default ?? null;
  await pool.query(`INSERT INTO sessions (session_id, usuario_id, expires_at) VALUES ($1,$2, NOW() + INTERVAL '1 hour')`, [SESSION_ID, u.id]);

  const USER = { id: u.id, nombre: u.nombre, rol: u.rol, sessionId: SESSION_ID,
    modulos: { puedeVerContabilidad:true, puedeVerFacturacion:true, puedeVerRrhh:true,
               puedeVerOperacionRenta:true, puedeVerCrm:true, puedeVerAdmin:true } };

  browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1600, height: 1000 });
  const errores = [];
  page.on('pageerror', e => errores.push(e.message));
  const cargar = async () => {
    await page.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.evaluate((u) => { localStorage.setItem('user', JSON.stringify(u)); localStorage.setItem('companyScope','ALL'); }, USER);
    await page.goto(BASE + '/facturacion?sub=cobros', { waitUntil: 'networkidle2', timeout: 45000 });
    await new Promise(r => setTimeout(r, 3500));
  };

  // A · sin predeterminada: nada viene marcado
  await pool.query('UPDATE organizacion SET forma_pago_default = NULL WHERE id=$1', [orgId]);
  await cargar();
  let empresa = await abrirDatosDe(page, 'Por emitir');
  let p = await leerPanel(page);
  ok('el panel «Datos» abre', !!p, empresa);
  ok('tiene orden de compra, crédito/débito y fecha', !!p && /Orden de compra/.test(p.texto) && /Crédito/.test(p.texto) && /Fecha de facturación/i.test(p.texto));
  ok('sin predeterminada no premarca nada', p && !p.marcada, p?.marcada || 'nada marcado');

  // La regla del día 9 en el calendario
  const hoy = new Date();
  const mm = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  const minEsperado = hoy.getDate() >= 9 ? `${mm(hoy)}-01` : `${mm(new Date(hoy.getFullYear(), hoy.getMonth() - 1, 1))}-01`;
  ok('regla del día 9: el calendario no deja elegir antes de lo permitido', p?.min === minEsperado,
     `hoy día ${hoy.getDate()} · min ${p?.min} (esperado ${minEsperado}) · max ${p?.max}`);
  await cerrarPanel(page);

  // B · con «crédito» como predeterminada: viene marcada en un cobro abierto
  await pool.query(`UPDATE organizacion SET forma_pago_default = 'credito' WHERE id=$1`, [orgId]);
  await cargar();
  empresa = await abrirDatosDe(page, 'Por emitir');
  p = await leerPanel(page);
  ok('con predeterminada, un cobro abierto la trae marcada', p?.marcada === 'Crédito', `${empresa} · marcada: ${p?.marcada || 'nada'}`);
  ok('dice por qué viene marcada', /porque es la predeterminada/.test(p?.texto || ''));
  ok('la casilla de predeterminada aparece', !!p?.tieneCasilla);
  await page.screenshot({ path: path.join(FOTOS, 'cobros-panel-datos.png') });
  await cerrarPanel(page);

  // C · en una PAGADA no se premarca: sería inventarle contabilidad
  empresa = await abrirDatosDe(page, 'Pagadas');
  p = await leerPanel(page);
  if (p) ok('en un cobro PAGADO no se premarca', !p.marcada, `${empresa} · marcada: ${p.marcada || 'nada'}`);
  await cerrarPanel(page);

  ok('sin errores de JavaScript', errores.length === 0, errores.slice(0, 2).join(' | '));
  console.table(checks);
  const malas = checks.filter(c => c.resultado === '❌');
  console.log(malas.length ? `\n❌ ${malas.length} de ${checks.length} fallaron` : `\n✅ ${checks.length}/${checks.length} bien`);
  if (malas.length) process.exitCode = 1;
} catch (e) {
  console.error('💥', e.message);
  process.exitCode = 1;
} finally {
  if (orgId) await pool.query('UPDATE organizacion SET forma_pago_default = $2 WHERE id=$1', [orgId, defaultOriginal]).catch(() => {});
  if (browser) await browser.close().catch(() => {});
  await pool.query('DELETE FROM sessions WHERE session_id = $1', [SESSION_ID]).catch(() => {});
  console.log(`predeterminada devuelta a: ${defaultOriginal ?? '(ninguna)'}`);
  await pool.end();
}
