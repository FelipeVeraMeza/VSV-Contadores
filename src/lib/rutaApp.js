// LA APP PUEDE VIVIR BAJO UNA CARPETA · 06-11-2026
// En Vercel la app está en la raíz (vsv-contadores.vercel.app/). En el cPanel de
// simple-pyme.cl vive en /octopus/ (npm run build:octopus, que construye con
// --base=/octopus/). React Router ya resta la base sola; esto es para lo que
// lee o escribe window.location a mano, que no pasa por el router.
// En Node (pruebas) import.meta.env no existe: se asume la raíz.
export const BASE_APP = String(import.meta.env?.BASE_URL || '/').replace(/\/+$/, '');

/** '/login' → '/octopus/login' en cPanel, '/login' en Vercel. */
export const rutaApp = (ruta = '/') => `${BASE_APP}${ruta.startsWith('/') ? ruta : `/${ruta}`}`;

/** '/octopus/login' → '/login'. Lo que no empieza con la base queda igual. */
export const rutaSinBase = (pathname = '') => {
  const p = String(pathname || '');
  if (!BASE_APP) return p || '/';
  if (p === BASE_APP) return '/';
  return p.startsWith(`${BASE_APP}/`) ? p.slice(BASE_APP.length) : p;
};
