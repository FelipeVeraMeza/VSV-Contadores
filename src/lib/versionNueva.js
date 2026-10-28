// ============================================================================
// PANTALLA EN BLANCO DESPUÉS DE UN DESPLIEGUE · 28-10-2026
// ----------------------------------------------------------------------------
// Cada sección se baja recién cuando uno entra (lazy en routes/App.jsx), y el
// nombre de cada archivo lleva un hash del build: /assets/CRM-a1b2c3.js. Cuando
// Vercel publica una versión nueva esos archivos cambian de nombre y los viejos
// dejan de existir. La pestaña que estaba abierta desde antes sigue pidiendo
// los viejos al cambiar de sección, el import falla y React desmontaba todo:
// pantalla en blanco hasta que uno apretaba F5.
//
// La salida es la misma que el F5, pero automática: si lo que falló es la carga
// de un archivo del build, se recarga la página y se baja la versión nueva.
// El candado en sessionStorage evita el bucle si la recarga no lo arregla (sin
// internet, por ejemplo): en ese caso se muestra el aviso con el botón.
// ============================================================================

const CLAVE = 'recarga-por-version-nueva';
const VENTANA_MS = 15_000;

const PATRONES = [
  'failed to fetch dynamically imported module', // Chrome / Edge
  'error loading dynamically imported module',   // Firefox
  'importing a module script failed',            // Safari
  'unable to preload css',                       // Vite, hoja de estilos de la sección
  'is not a valid javascript mime type',         // el archivo ya no existe y llegó el index.html
  'loading chunk',
  'loading css chunk',
];

export function esErrorDeCarga(error) {
  if (!error) return false;
  if (error.name === 'ChunkLoadError') return true;
  const msg = String(error.message || error).toLowerCase();
  return PATRONES.some(p => msg.includes(p));
}

// Devuelve true si recargó; false si ya se intentó hace poco y no conviene
// volver a hacerlo (el que llama muestra el aviso en vez de quedar en blanco).
export function recargarPorVersionNueva() {
  try {
    const ultima = Number(sessionStorage.getItem(CLAVE) || 0);
    if (Date.now() - ultima < VENTANA_MS) return false;
    sessionStorage.setItem(CLAVE, String(Date.now()));
  } catch {
    // Sin sessionStorage (modo privado estricto) no hay candado: mejor no
    // arriesgar un bucle de recargas.
    return false;
  }
  window.location.reload();
  return true;
}
