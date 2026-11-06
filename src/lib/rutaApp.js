// LA APP VIVE BAJO UNA CARPETA · 06-11-2026
// La app está en simple-pyme.cl/octopus/ (`npm run build` compila con
// --base=/octopus/). En `npm run dev` sigue en la raíz, localhost:3000/.
// React Router ya resta la base sola; esto es para lo que lee o escribe
// window.location a mano, que no pasa por el router.
// En Node (pruebas) import.meta.env no existe: se asume la raíz.
export const BASE_APP = String(import.meta.env?.BASE_URL || '/').replace(/\/+$/, '');

/** '/login' → '/octopus/login' en producción, '/login' en `npm run dev`. */
export const rutaApp = (ruta = '/') => `${BASE_APP}${ruta.startsWith('/') ? ruta : `/${ruta}`}`;

/** '/octopus/login' → '/login'. Lo que no empieza con la base queda igual. */
export const rutaSinBase = (pathname = '') => {
  const p = String(pathname || '');
  if (!BASE_APP) return p || '/';
  if (p === BASE_APP) return '/';
  return p.startsWith(`${BASE_APP}/`) ? p.slice(BASE_APP.length) : p;
};
