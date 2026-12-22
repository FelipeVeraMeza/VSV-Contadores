// SERVICE WORKER · 22-12-2026
// ----------------------------------------------------------------------------
// Existe para que Octopus se pueda instalar en el teléfono y para mostrar una
// página que se entienda cuando no hay internet. NADA MÁS.
//
// A propósito NO guarda index.html, ni el JavaScript, ni las respuestas de la
// API: ya hubo una pantalla en blanco por archivos viejos después de publicar
// (28-10-2026, lib/versionNueva.js) y un service worker que cachea la app es la
// forma más fácil de repetirlo. Y los datos son de plata: mejor decir «sin
// conexión» que mostrar un saldo de ayer como si fuera de hoy.
const CACHE = 'octopus-sin-conexion-v1';
const PAGINA = 'sin-conexion.html';

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll([PAGINA, 'octopus-192.png'])).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  if (e.request.mode === 'navigate') {
    e.respondWith(fetch(e.request).catch(() => caches.match(PAGINA)));
  } else if (e.request.destination === 'image' && e.request.url.endsWith('/octopus-192.png')) {
    e.respondWith(fetch(e.request).catch(() => caches.match('octopus-192.png')));
  }
});
