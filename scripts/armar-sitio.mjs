// ARMA simple-pyme.cl COMPLETO EN dist/ (06-11-2026)
// ----------------------------------------------------------------------------
// Vercel sirve el dominio entero desde dist/:
//   dist/                 el sitio de marketing (sitio-simple-pyme/, HTML estático
//                         que antes vivía en el cPanel)
//   dist/octopus/         la app, compilada con --base=/octopus/
// `npm run build` primero compila la app en dist/octopus y después corre esto,
// que limpia lo demás de dist/ y copia el sitio de marketing encima.
// Las reglas (redirecciones, la ruta de la app) están en vercel.json.
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const RAIZ = path.resolve(import.meta.dirname, '..');
const DIST = path.join(RAIZ, 'dist');
const SITIO = path.join(RAIZ, 'sitio-simple-pyme');
const APP = 'octopus';

if (!existsSync(path.join(DIST, APP, 'index.html'))) {
  console.error(`No está dist/${APP}/index.html: la app no se compiló.`);
  process.exit(1);
}
if (existsSync(path.join(SITIO, APP))) {
  console.error(`sitio-simple-pyme/${APP} no puede existir: pisaría la app.`);
  process.exit(1);
}

// Restos de compilaciones viejas (la app en la raíz, sitios anteriores).
for (const entrada of readdirSync(DIST)) {
  if (entrada !== APP) rmSync(path.join(DIST, entrada), { recursive: true, force: true });
}

cpSync(SITIO, DIST, { recursive: true });

// LA VISTA PREVIA DE LA LANDING DE LA OFICINA VIRTUAL
// WhatsApp, Facebook y Google no ejecutan JavaScript: del enlace leen solo el
// <head> del HTML. Como la app es una sola página, todos los enlaces mostraban
// «VSV Empresas» sin descripción. Esta copia de index.html lleva el título, la
// descripción y la imagen de la oficina virtual; vercel.json la sirve para
// /octopus/oficina-virtual y sus subrutas. Los textos salen de los mismos
// módulos que usa la landing, así que el precio no se desfasa.
const { CONTENIDO_POR_DEFECTO: ov } = await import('../src/lib/ovContenido.js');
const { PLANES_OV, pesos } = await import('../src/lib/ovSolicitud.js');
const [anual, , cinco] = PLANES_OV;
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const titulo = `${ov.encabezado} · Simple Pyme`;
const descripcion = `Domicilio tributario y comercial en ${ov.direccion}, Providencia, con recepción de correspondencia. Desde ${pesos(cinco.mensual)} + IVA al mes (plan de ${cinco.plazo}) o ${pesos(anual.neto)} + IVA al año.`;
const urlOv = `https://simple-pyme.cl/${APP}/oficina-virtual`;

const base = readFileSync(path.join(DIST, APP, 'index.html'), 'utf8');
const reemplazos = [
  [/<title>[^<]*<\/title>/, `<title>${esc(titulo)}</title>`],
  [/<meta name="description" content="[^"]*"/, `<meta name="description" content="${esc(descripcion)}"`],
  [/<meta property="og:title" content="[^"]*"/, `<meta property="og:title" content="${esc(titulo)}"`],
  [/<meta property="og:description" content="[^"]*"/, `<meta property="og:description" content="${esc(descripcion)}"`],
];
let ovHtml = base;
for (const [patron, nuevo] of reemplazos) {
  if (!patron.test(ovHtml)) {
    console.error(`index.html ya no tiene ${patron}: revisa las etiquetas de vista previa.`);
    process.exit(1);
  }
  ovHtml = ovHtml.replace(patron, nuevo);
}
// El píxel de Meta va solo en esta copia (src/lib/metaPixel.js explica por qué).
const { codigoBasePixel, paginaCompra } = await import('../src/lib/metaPixel.js');
ovHtml = ovHtml.replace('</head>', `\t<meta property="og:url" content="${urlOv}" />\n\t\t<link rel="canonical" href="${urlOv}" />\n\t\t${codigoBasePixel()}\n\t</head>`);
mkdirSync(path.join(DIST, APP, 'oficina-virtual'), { recursive: true });
writeFileSync(path.join(DIST, APP, 'oficina-virtual', 'index.html'), ovHtml, 'utf8');
writeFileSync(path.join(DIST, 'meta-compra.html'), paginaCompra(), 'utf8');

const paginas = readdirSync(SITIO).filter((f) => f.endsWith('.html')).length;
console.log(`Listo: dist/ con el sitio de marketing (${paginas} páginas), la app en dist/${APP}/ y la vista previa de la oficina virtual.`);
