// ============================================================================
// VSV AI EN LA PÁGINA REAL · lo que hace una persona, con un navegador
// ----------------------------------------------------------------------------
// Complementa a vsv-ai/evaluation/en_vivo.py (que prueba por la API): acá se
// entra a la página desplegada, se inicia sesión con el formulario, se abre el
// asistente y se le escribe como lo haría alguien del equipo. Deja capturas.
//
//   VSV_PRUEBA_RUT=... VSV_PRUEBA_CLAVE=... node qa/ia-en-vivo.mjs
//   VSV_PRUEBA_WEB=https://simple-pyme.cl/octopus   (por omisión, desde el 06-11-2026)
//
// No escribe datos: solo pregunta. Las credenciales van como secretos del
// entorno, nunca en el código.
// ============================================================================
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const WEB = (process.env.VSV_PRUEBA_WEB || 'https://simple-pyme.cl/octopus').replace(/\/$/, '');
const RUT = process.env.VSV_PRUEBA_RUT;
const CLAVE = process.env.VSV_PRUEBA_CLAVE;
const SALIDA = process.env.VSV_PRUEBA_SALIDA || 'qa/capturas-ia-en-vivo';
const PREGUNTAS = ['¿Quién me debe?', '¿Qué tareas tengo vencidas?', '¿Qué es el PPM?'];

if (!RUT || !CLAVE) {
  console.error('Faltan VSV_PRUEBA_RUT y VSV_PRUEBA_CLAVE (como secretos del entorno).');
  process.exit(2);
}
mkdirSync(SALIDA, { recursive: true });

const navegador = await chromium.launch();
const pagina = await (await navegador.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
const errores = [];
pagina.on('pageerror', (e) => errores.push(e.message));
let fallas = 0;

try {
  await pagina.goto(`${WEB}/login`, { waitUntil: 'networkidle' });
  await pagina.fill('input[placeholder="18358147"]', RUT);
  await pagina.fill('input[type="password"]', CLAVE);
  await pagina.click('button[type="submit"]');
  await pagina.waitForURL(/dashboard|CRM|tareas/, { timeout: 30000 });
  console.log('✓ sesión iniciada');

  // El asistente nuevo es una burbuja; el anterior, un botón del encabezado.
  const burbuja = pagina.locator('button[title="Abrir VSV AI"]');
  if (await burbuja.count()) await burbuja.first().click();
  else await pagina.click('button[title="Asistente VSV AI"]');
  await pagina.waitForSelector('aside textarea:not([disabled])', { timeout: 30000 });
  console.log('✓ asistente abierto y disponible');

  for (const [i, pregunta] of PREGUNTAS.entries()) {
    // data-mensaje / data-escribiendo los pone PanelAsistente para esta prueba:
    // así no depende de clases de estilo que cambian con el rediseño.
    const MSG = 'aside [data-mensaje]';
    const antes = await pagina.locator(MSG).count();
    const inicio = Date.now();
    await pagina.fill('aside textarea', pregunta);
    await pagina.keyboard.press('Enter');
    await pagina.waitForFunction((n) => document.querySelectorAll('aside [data-mensaje]').length > n
      && !document.querySelector('aside [data-escribiendo]'), antes, { timeout: 120000 }).catch(() => {});
    const respuestas = await pagina.locator(MSG).allTextContents();
    const ultima = (respuestas.at(-1) || '').trim();
    const esError = (await pagina.locator('aside [data-mensaje]').last().getAttribute('data-mensaje')) === 'error';
    const ok = respuestas.length > antes && !esError && ultima.length > 5 && !/"herramienta"|undefined|traceback/i.test(ultima);
    if (!ok) fallas++;
    console.log(`${ok ? '✓' : '✗'} ${((Date.now() - inicio) / 1000).toFixed(1)} s  ${pregunta}\n    → ${ultima.slice(0, 200)}`);
    await pagina.screenshot({ path: `${SALIDA}/${i + 1}.png` });
  }
} catch (e) {
  fallas++;
  console.error('✗', e.message);
  await pagina.screenshot({ path: `${SALIDA}/error.png` }).catch(() => {});
} finally {
  if (errores.length) console.log('Errores de la página:', errores.slice(0, 5));
  await navegador.close();
}
console.log(fallas ? `\n${fallas} falla(s) · capturas en ${SALIDA}` : `\nTodo bien · capturas en ${SALIDA}`);
process.exit(fallas ? 1 : 0);
