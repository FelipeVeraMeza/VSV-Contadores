// ============================================================================
// LO QUE EL INICIO RECUERDA DE CADA PERSONA · 22-12-2026
// ----------------------------------------------------------------------------
// Atajos, lo dejado para mañana y los últimos clientes abiertos. Va en la base
// (tabla inicio_preferencia) para que la siga a otro computador, con una copia
// en el navegador para que la pantalla no espere. «Ocultar montos» NO viaja: es
// de este computador y este momento.
// Lo usan el servidor (qué se acepta) y la pantalla. Puro.
// ============================================================================
import { ACCIONES, MAX_ATAJOS } from './atajos.js';

export const MAX_RECIENTES = 6;
export const CLAVES_QUE_VIAJAN = ['atajos', 'pospuestos', 'recientes', 'descartados'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ID = /^[a-z0-9_]{1,30}$/;
const lista = (v, sirve, max) => [...new Set((Array.isArray(v) ? v : []).filter((x) => typeof x === 'string' && sirve.test(x)))].slice(0, max);

/** Solo lo conocido y con forma válida. Lo que no vino no aparece. */
export const limpiarPreferencias = (entrada) => {
  const e = entrada && typeof entrada === 'object' && !Array.isArray(entrada) ? entrada : {};
  const s = {};
  if (Object.hasOwn(e, 'atajos')) s.atajos = e.atajos === null ? null : lista(e.atajos, ID, MAX_ATAJOS);
  if (Object.hasOwn(e, 'descartados')) s.descartados = lista(e.descartados, ID, 40);
  if (Object.hasOwn(e, 'recientes')) s.recientes = lista(e.recientes, UUID, MAX_RECIENTES);
  if (Object.hasOwn(e, 'pospuestos') && /^\d{4}-\d{2}-\d{2}$/.test(String(e.pospuestos?.dia))) s.pospuestos = { dia: e.pospuestos.dia, claves: lista(e.pospuestos.claves, ID, 40) };
  return s;
};

/** El último abierto queda primero, sin repetirse. */
export const conReciente = (recientes, empresaId) => (UUID.test(String(empresaId))
  ? lista([String(empresaId), ...(Array.isArray(recientes) ? recientes : [])], UUID, MAX_RECIENTES) : lista(recientes, UUID, MAX_RECIENTES));

// ── EL USO ──────────────────────────────────────────────────────────────────
/** «abrir:<acción>» = entró a esa sección, desde donde sea. «inicio:<zona>» = tocó algo del inicio. */
export const CLAVE_USO = /^(abrir|inicio):[a-z0-9_]{1,30}$/;
export const ZONAS = {
  buscador: 'Buscador', atajos: 'Atajos', para_hoy: 'Para hoy', mi_dia: 'Mi día', plata: 'La plata', atrasos: 'Los que más se atrasan',
  whatsapp: 'WhatsApp desde el inicio', fechas: 'Próximas fechas', cifras: 'Cambiar el mes', pdf: 'Descargar el PDF', montos: 'Ocultar montos', actualizar: 'Actualizar',
};
export const nombreDeUso = (clave) => {
  const [tipo, id] = String(clave).split(':');
  return tipo === 'inicio' ? ZONAS[id] || id : ACCIONES.find((a) => a.id === id)?.nombre || id;
};

/** Qué acción es la pantalla en que se está. Gana la que calza con más detalle. */
export const accionDeRuta = (camino, busqueda = '') => {
  const q = new URLSearchParams(busqueda);
  let mejor = null; let puntos = -1;
  for (const a of ACCIONES) {
    const [c, sub] = a.ruta.split('#')[0].split('?');
    if (c !== camino) continue;
    const pide = [...new URLSearchParams(sub || '')];
    if (pide.every(([k, v]) => q.get(k) === v) && pide.length > puntos) { mejor = a.id; puntos = pide.length; }
  }
  return mejor;
};

export const VECES_PARA_PROPONER = 5;
/**
 * Qué atajo proponer: la sección que más abre y no tiene. Una sola a la vez. Con
 * los 8 puestos dice a cuál reemplazaría (el que menos abre), y solo si de
 * verdad se usa más que ese. `uso`: [{ clave, veces }].
 */
export const atajoSugerido = (disponibles, puestos, uso, descartados = []) => {
  const veces = new Map((uso || []).filter((u) => String(u.clave).startsWith('abrir:')).map((u) => [u.clave.slice(6), Number(u.veces) || 0]));
  const ids = new Set(puestos.map((a) => a.id)); const no = new Set(descartados || []);
  const candidata = disponibles.filter((a) => !ids.has(a.id) && !no.has(a.id) && (veces.get(a.id) || 0) >= VECES_PARA_PROPONER)
    .sort((x, y) => veces.get(y.id) - veces.get(x.id))[0];
  if (!candidata) return null;
  if (puestos.length < MAX_ATAJOS) return { accion: candidata, enVezDe: null };
  const menos = [...puestos].sort((x, y) => (veces.get(x.id) || 0) - (veces.get(y.id) || 0))[0];
  return (veces.get(menos.id) || 0) < veces.get(candidata.id) ? { accion: candidata, enVezDe: menos } : null;
};
