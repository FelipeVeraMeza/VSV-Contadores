// OFICINA VIRTUAL · EL DOMINIO DE LA VENTA · 20-10-2026
// simple-pyme.cl (con o sin www) es donde llegan los anuncios: su raíz es la
// landing. En el dominio del CRM la raíz sigue llevando al dashboard.
// Puro para poder probarlo (qa/casos/ov-pantallas.test.mjs).
export const esDominioOficinaVirtual = (host = typeof window !== 'undefined' ? window.location.hostname : '') =>
  /^(www\.)?simple-pyme\.cl$/i.test(String(host || ''));

/** Las rutas que son de la venta pública (sin sesión). */
export const esRutaPublicaOv = (ruta = '') => /^\/oficina-virtual(\/|$)/.test(String(ruta)) && !/^\/oficina-virtual-admin/.test(String(ruta));
