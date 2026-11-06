// ARMA simple-pyme.cl COMPLETO EN dist/ (06-11-2026)
// ----------------------------------------------------------------------------
// Vercel sirve el dominio entero desde dist/:
//   dist/                 el sitio de marketing (sitio-simple-pyme/, HTML estático
//                         que antes vivía en el cPanel)
//   dist/octopus/         la app, compilada con --base=/octopus/
// `npm run build` primero compila la app en dist/octopus y después corre esto,
// que limpia lo demás de dist/ y copia el sitio de marketing encima.
// Las reglas (redirecciones, la ruta de la app) están en vercel.json.
import { cpSync, existsSync, readdirSync, rmSync } from 'node:fs';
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

const paginas = readdirSync(SITIO).filter((f) => f.endsWith('.html')).length;
console.log(`Listo: dist/ con el sitio de marketing (${paginas} páginas) y la app en dist/${APP}/.`);
