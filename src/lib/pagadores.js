// ============================================================================
// QUIÉN TRANSFIRIÓ · 05-12-2026
// ----------------------------------------------------------------------------
// Desde noviembre la cartola del BCI dice quién paga («TRANSFER DE INVERSIONES
// M», «Abono Terceros 11446810-K N.PAREDES MEDI»), pero el motor de pagos se
// escribió cuando no lo decía y solo miraba el monto: de 127 transferencias por
// aprobar, 0 quedaban en «alta». Acá se cruza esa pista con lo que el sistema ya
// sabe, de lo más seguro a lo menos:
//   1. aprendido  alguien ya aprobó un pago de ese pagador para esa empresa
//   2. rut        el RUT de la glosa es de la empresa, su representante o contacto
//   3. nombre     el nombre (el banco lo corta en ~15 letras) calza con uno solo
// Puro: sin base ni red (qa/casos/pagadores.test.mjs).
// ============================================================================
import { pagadorDeGlosa } from './bandejaPagos.js';

// Comparable: sin tildes ni signos; la «Ñ» llega del banco como «#».
export const normalizarNombre = (t) => String(t ?? '')
  .replace(/#/g, 'N').normalize('NFD').replace(/[̀-ͯ]/g, '')
  .toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();

const rutLimpio = (r) => String(r || '').replace(/[^0-9kK]/g, '').toUpperCase();

/**
 * La identidad de quien paga: { llave, nombre, rut }. null si la glosa no dice
 * quién («Abono Trf Desde Otro Banco en Linea»). La llave es lo que se recuerda.
 */
export const identidadDeGlosa = (glosa) => {
  const p = pagadorDeGlosa(glosa);
  if (!p.nombre && !p.rut) return null;
  // Se usa el texto original, no el «N. Copa Zarate» bonito: el punto de la
  // inicial es lo que distingue a una persona de una empresa.
  const crudo = String(glosa).replace(/\s+/g, ' ').trim()
    .replace(/^ABONO TERCEROS \d{6,9}-[\dkK]\s+/i, '').replace(/^TRANSFER(?:ENCIA)? DE /i, '');
  const rut = rutLimpio(p.rut) || null;
  // Con y sin RUT es la misma persona: la llave es siempre el nombre del banco.
  return { llave: normalizarNombre(crudo), nombre: p.nombre, rut, crudo };
};

/**
 * ¿El nombre recortado del banco puede ser este nombre completo? Con `persona`
 * se aceptan además los apellidos primero («HINCAPIE FLOR» = Luis Hincapié
 * Flórez) y saltarse el segundo nombre («DANIEL ANDRAD» = Daniel José Andrade).
 */
export const calzaNombre = (crudo, completo, persona = false) => {
  const real = normalizarNombre(completo);
  if (!real) return false;
  const inicial = String(crudo).trim().match(/^([A-Za-zÑñ#])\.\s*(.+)$/);
  if (inicial) {
    // «J.SALAZAR VEL» = Juan (Pablo) Salazar Velásquez
    const [, letra, resto] = inicial;
    const apellidos = normalizarNombre(resto);
    if (apellidos.length < 4) return false;
    const palabras = real.split(' ');
    if (palabras.length < 2 || palabras[0][0] !== normalizarNombre(letra)) return false;
    return palabras.some((_, i) => i > 0 && `${palabras.slice(i).join(' ')} `.startsWith(apellidos));
  }
  const corto = normalizarNombre(crudo);
  if (corto.length < 5) return false;
  if (real.startsWith(corto)) return true;
  if (!persona || corto.length < 9) return false;
  const p = real.split(' ');
  const [primero, ...resto] = corto.split(' ');
  const rotado = p.some((_, i) => i > 0 && [...p.slice(i), ...p.slice(0, i)].join(' ').startsWith(corto));
  const saltado = resto.length > 0 && p[0] === primero && resto.join(' ').length >= 4
    && p.some((_, i) => i > 1 && p.slice(i).join(' ').startsWith(resto.join(' ')));
  return rotado || saltado;
};

/**
 * @param glosa
 * @param datos { aprendidos: Map(llave → Set empresaId), ruts: Map(hashRut(rut) → Set empresaId),
 *                nombres: [{ nombre, empresaId, persona }] }
 * @returns { empresaIds: [], via: 'aprendido'|'rut'|'nombre'|null, identidad }
 */
export const identificarPagador = (glosa, { aprendidos = new Map(), ruts = new Map(), nombres = [], hashRut = (r) => r } = {}) => {
  const identidad = identidadDeGlosa(glosa);
  if (!identidad) return { empresaIds: [], via: null, identidad: null };
  const aprendido = aprendidos.get(identidad.llave);
  if (aprendido?.size) return { empresaIds: [...aprendido], via: 'aprendido', identidad };
  const porRut = identidad.rut && ruts.get(hashRut(identidad.rut));
  if (porRut?.size) return { empresaIds: [...porRut], via: 'rut', identidad };
  const porNombre = new Set(nombres.filter((n) => calzaNombre(identidad.crudo, n.nombre, n.persona)).map((n) => n.empresaId));
  // `seguro`: el trozo que dio el banco es largo y calza con una sola empresa.
  if (porNombre.size) {
    return { empresaIds: [...porNombre], via: 'nombre', identidad, seguro: porNombre.size === 1 && identidad.llave.replace(/ /g, '').length >= 9 };
  }
  return { empresaIds: [], via: null, identidad };
};
