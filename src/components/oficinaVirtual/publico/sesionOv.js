// OFICINA VIRTUAL · LO QUE RECUERDA EL NAVEGADOR · 20-10-2026
// ----------------------------------------------------------------------------
//   · el ORIGEN de la visita (utm_*, gclid, fbclid, gad_source, referrer y la
//     URL de entrada) en sessionStorage: se captura al entrar a la landing y se
//     manda al crear la solicitud, aunque el cliente navegue entre páginas
//     (RF-01). Una entrada sin UTM no pisa la que sí trajo.
//   · un id anónimo de la visita y del chat (sessionStorage).
//   · el token de la solicitud y su correo (localStorage): volver o recargar no
//     abre otra solicitud (RF-06).
// Todo con try/catch: en modo privado o con el almacenamiento bloqueado, la
// página tiene que funcionar igual.
// ============================================================================
import { CLAVES_UTM, limpiarUtm } from '@/lib/ovSolicitud';
import { BASE_APP } from '@/lib/rutaApp';

const leer = (almacen, clave) => { try { return window[almacen].getItem(clave); } catch { return null; } };
const escribir = (almacen, clave, valor) => { try { window[almacen].setItem(clave, valor); } catch { /* sin almacenamiento */ } };
const borrar = (almacen, clave) => { try { window[almacen].removeItem(clave); } catch { /* sin almacenamiento */ } };

const azar = (n = 24) => {
  const a = new Uint8Array(n);
  (window.crypto || {}).getRandomValues?.(a);
  return Array.from(a, (b) => 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'[b % 62]).join('');
};

/** Lee el origen de la URL actual y lo guarda (si trae algo). Devuelve el guardado. */
export function capturarOrigen() {
  const p = new URLSearchParams(window.location.search);
  const nuevo = {};
  for (const k of CLAVES_UTM) if (p.get(k)) nuevo[k] = p.get(k);
  const previo = origenGuardado();
  const trae = Object.keys(nuevo).length > 0;
  if (trae || !previo) {
    const utm = limpiarUtm({
      ...nuevo,
      // Se descarta solo si viene de la propia app. Desde el 06-11-2026 la app
      // vive en simple-pyme.cl/octopus, el mismo dominio que el sitio de
      // marketing: comparar con el dominio entero borraría justo las visitas
      // que llegan desde simple-pyme.cl.
      referrer: document.referrer && !document.referrer.startsWith(`${window.location.origin}${BASE_APP}/`) ? document.referrer : undefined,
      landing_url: window.location.href.split('#')[0],
    });
    escribir('sessionStorage', 'ov_utm', JSON.stringify(utm));
    return utm;
  }
  return previo;
}

export function origenGuardado() {
  try { return JSON.parse(leer('sessionStorage', 'ov_utm') || 'null'); } catch { return null; }
}

function idDeSesion(clave) {
  let v = leer('sessionStorage', clave);
  if (!v || !/^[A-Za-z0-9_-]{16,64}$/.test(v)) { v = azar(); escribir('sessionStorage', clave, v); }
  return v;
}
export const sesionVisita = () => idDeSesion('ov_visita');
export const sesionChat = () => idDeSesion('ov_chat');
export const visitaRegistrada = () => leer('sessionStorage', 'ov_visita_ok') === '1';
export const marcarVisita = () => escribir('sessionStorage', 'ov_visita_ok', '1');
export const pasoContratarRegistrado = () => leer('sessionStorage', 'ov_contratar_ok') === '1';
export const marcarPasoContratar = () => escribir('sessionStorage', 'ov_contratar_ok', '1');

/**
 * ¿Es un navegador del equipo? La landing vive en el mismo dominio que Octopus
 * (simple-pyme.cl/octopus), así que ve su sesión. Una vez visto, el navegador
 * queda marcado aunque después se cierre la sesión: así las pruebas del equipo
 * no inflan el embudo de la campaña (20-11-2026).
 */
export function esEquipo() {
  if (leer('localStorage', 'ov_equipo') === '1') return true;
  try {
    if (JSON.parse(leer('localStorage', 'user') || 'null')?.sessionId) { escribir('localStorage', 'ov_equipo', '1'); return true; }
  } catch { /* sin sesión legible */ }
  return false;
}

export const tokenGuardado = () => leer('localStorage', 'ov_token');
export const correoGuardado = () => leer('localStorage', 'ov_correo');
export function guardarSolicitud(token, correo) {
  if (token) escribir('localStorage', 'ov_token', token);
  if (correo) escribir('localStorage', 'ov_correo', correo);
}
export function olvidarSolicitud() { borrar('localStorage', 'ov_token'); borrar('localStorage', 'ov_correo'); }
