// ============================================================================
// OCTOPUS COMO APP EN EL TELÉFONO · 22-12-2026
// ----------------------------------------------------------------------------
// Pone el ícono, el nombre y el manifest según quién entró: el equipo instala
// «Octopus»; un cliente, «Simple Pyme» (nunca ve la marca interna). Las páginas
// públicas no llaman a esto y siguen como estaban.
//
// Android y Chrome ofrecen instalar con un botón (beforeinstallprompt). iPhone
// no deja: hay que explicarle a la persona «Compartir → Agregar a inicio».
// ============================================================================
import { rutaApp } from './rutaApp.js';

const MARCAS = {
  octopus: { manifest: 'manifest-octopus.webmanifest', icono: 'octopus-favicon-48.png', apple: 'octopus-apple-180.png', nombre: 'Octopus' },
  cliente: { manifest: 'manifest-cliente.webmanifest', icono: 'simplepyme-192.png', apple: 'simplepyme-192.png', nombre: 'Simple Pyme' },
};

const enlace = (rel, href) => {
  let l = document.head.querySelector(`link[rel="${rel}"]`);
  if (!l) { l = document.createElement('link'); l.rel = rel; document.head.appendChild(l); }
  if (l.getAttribute('href') !== href) l.setAttribute('href', href);
};

export function vestirPestana(cual = 'octopus') {
  if (typeof document === 'undefined') return;
  const m = MARCAS[cual] || MARCAS.octopus;
  enlace('icon', rutaApp(`/${m.icono}`));
  enlace('apple-touch-icon', rutaApp(`/${m.apple}`));
  enlace('manifest', rutaApp(`/${m.manifest}`));
  let t = document.head.querySelector('meta[name="apple-mobile-web-app-title"]');
  if (!t) { t = document.createElement('meta'); t.name = 'apple-mobile-web-app-title'; document.head.appendChild(t); }
  t.content = m.nombre;
}

let aviso = null;
const oyentes = new Set();
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); aviso = e; oyentes.forEach((f) => f()); });
  window.addEventListener('appinstalled', () => { aviso = null; oyentes.forEach((f) => f()); });
}
export const alCambiarInstalacion = (f) => { oyentes.add(f); return () => oyentes.delete(f); };

export const yaInstalada = () => typeof window !== 'undefined'
  && (window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true);
export const esIphone = (nav = typeof navigator !== 'undefined' ? navigator : {}) =>
  /iphone|ipad|ipod/i.test(nav.userAgent || '') || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1);

/** 'instalada' | 'boton' (Android, Chrome, Edge) | 'iphone' (con instrucciones) | 'no' */
export const comoSeInstala = () => (yaInstalada() ? 'instalada' : aviso ? 'boton' : esIphone() ? 'iphone' : 'no');

export async function instalar() {
  if (!aviso) return false;
  aviso.prompt();
  const { outcome } = await aviso.userChoice;
  aviso = null; oyentes.forEach((f) => f());
  return outcome === 'accepted';
}

/** Solo en producción: en `npm run dev` un service worker estorba. */
export function registrarServiceWorker() {
  if (!import.meta.env?.PROD || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register(rutaApp('/sw.js'), { scope: rutaApp('/') }).catch(() => { /* sin él la app funciona igual */ });
}
