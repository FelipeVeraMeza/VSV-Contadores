// OFICINA VIRTUAL · LOS DATOS PARA FIRMAR EN MIGRUP · 04-11-2026
// ----------------------------------------------------------------------------
// Funciones puras: dónde cae cada firma y cómo se le entregan a MiGrup el nombre
// y el RUT. Sin base ni red: qa/casos/ov-firma-posicion.test.mjs las prueba con
// contratos reales.
//
// LAS FIRMAS NO TIENEN COORDENADAS FIJAS. La línea sube o baja según el largo
// del contrato, y un sello mal puesto en un contrato que firma Matías con su
// certificado no se corrige: hay que anularlo. Por eso, si la fila de firmas no
// se reconoce, esto LANZA y el contrato queda en la tarea manual.
//
// COORDENADAS DE MIGRUP (medidas el 28-10-2026 en PRUEBA-2026-0594): puntos PDF
// con origen abajo a la izquierda. `firmaPosY` es la base de un recuadro de unos
// 53 pt de alto. Matías revisó la ubicación: va sobre la línea de firma, que
// queda unos 13 pt sobre el nombre.
import { cleanRut, validateRut } from './rut.js';
import { nombreDocumentoMigrup } from './ovNombreArchivo.js';

// 05-11-2026: medido en la pantalla de MiGrup (el recuadro arrastrable mide
// 136,8 × 54,7 pt). Con 110 de ancho el recuadro quedaba ~13 pt a la derecha
// del centro de la línea (Felipe lo vio en el recorrido en vivo).
export const ALTO_SELLO = 55;
export const ANCHO_SELLO = 137;
const SOBRE_EL_NOMBRE = 15;
const LARGO_MAX_NOMBRE_DOC = 20;
const MISMA_FILA = 2; // pt: dos textos con esta diferencia de altura van en la misma fila

const normal = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/\s+/g, ' ').trim().toUpperCase();

/**
 * @param {{ paginas, alto, ancho, items: [{ str, x, y, ancho }] }} pagina  la última
 * @returns {{ pagina, baseNombre, holgura, simplePyme: {x,y}, cliente: {x,y} }}
 *   `holgura`: lo que queda entre el sello y el texto de arriba (negativa si lo pisa).
 */
export function posicionFirmas({ paginas, ancho, items = [], representante, cliente }) {
  const mitad = (ancho || 612) / 2;
  const izquierda = normal(representante);
  const derecha = normal(cliente);

  const delRep = items.find((i) => i.x < mitad && normal(i.str) === izquierda);
  if (!delRep) throw new Error(`El nombre de ${representante} no aparece en la última página del contrato.`);

  // Solo sirve en la MISMA fila del representante. Un nombre largo se parte en
  // dos líneas: la primera es el comienzo del nombre, no el nombre entero.
  const delCliente = items.find((i) => i.x >= mitad && Math.abs(i.y - delRep.y) <= MISMA_FILA
    && normal(i.str) && derecha.startsWith(normal(i.str)));
  if (!delCliente) throw new Error(`El nombre de ${cliente} no aparece en la fila de firmas del contrato.`);

  const y = Math.round(delRep.y + SOBRE_EL_NOMBRE);
  const centrado = (i) => Math.round(i.x + (i.ancho || 0) / 2 - ANCHO_SELLO / 2);
  const encima = items.filter((i) => normal(i.str) && i.y > delRep.y + MISMA_FILA && i.y < (delRep.y + 150))
    .map((i) => i.y);
  const holgura = encima.length ? Math.round(Math.min(...encima) - (y + ALTO_SELLO)) : Infinity;
  return {
    pagina: paginas,
    baseNombre: delRep.y,
    holgura,
    simplePyme: { x: centrado(delRep), y },
    cliente: { x: centrado(delCliente), y },
  };
}

/**
 * MiGrup rechaza un `doctoNombre` de más de 20 caracteres. Desde el 02-12-2026
 * lleva el cliente («TRANSP MPC 0594.pdf») para encontrarlo en la lista de
 * MiGrup; sin cliente queda como antes, solo el código. Ver src/lib/ovNombreArchivo.js.
 */
export function nombreDocumento(codigo, cliente = '', opciones = {}) {
  const n = nombreDocumentoMigrup(codigo, cliente, opciones);
  return n.length <= LARGO_MAX_NOMBRE_DOC ? n : n.slice(-LARGO_MAX_NOMBRE_DOC);
}

const PARTICULAS = new Set(['DE', 'DEL', 'LA', 'LAS', 'LOS', 'Y', 'E', 'DA', 'VAN', 'VON']);

/**
 * MiGrup pide nombres, paterno y materno por separado, y la solicitud guarda el
 * nombre entero. Se toman los apellidos desde el final, con sus partículas: «de
 * la Fuente» es un solo apellido. Sin apellido no se puede crear el contacto.
 *
 * EN MAYÚSCULAS (05-11-2026, Felipe): así están todos los contactos de la cuenta
 * de MiGrup («FERNANDA COLPIANTE CASTAÑEDA»). Se conservan tildes y la Ñ.
 */
export function separarNombre(completo) {
  const p = separarSinFormato(completo);
  const may = (s) => s.toLocaleUpperCase('es-CL');
  return { nombres: may(p.nombres), paterno: may(p.paterno), materno: may(p.materno) };
}

function separarSinFormato(completo) {
  const partes = String(completo || '').trim().split(/\s+/).filter(Boolean);
  const apellidoDesdeElFinal = (lista) => {
    const trozo = [lista.pop()];
    while (lista.length > 1 && PARTICULAS.has(normal(lista[lista.length - 1]))) trozo.unshift(lista.pop());
    return trozo.join(' ');
  };
  if (partes.length < 2) throw new Error(`El nombre «${completo || ''}» no trae apellido: MiGrup lo exige.`);
  const resto = [...partes];
  const ultimo = apellidoDesdeElFinal(resto);
  if (resto.length < 2) return { nombres: resto.join(' '), paterno: ultimo, materno: '' };
  // «Pedro Del Río»: la partícula ya se llevó todo lo que no era el nombre.
  const penultimo = apellidoDesdeElFinal(resto);
  return resto.length
    ? { nombres: resto.join(' '), paterno: penultimo, materno: ultimo }
    : { nombres: penultimo, paterno: ultimo, materno: '' };
}

/** El RUT sin puntos ni guion, y el dígito aparte, como lo pide CrearContacto. */
export function rutParaMigrup(rut) {
  if (!validateRut(rut)) throw new Error('El RUT del firmante no es válido.');
  const [cuerpo, dv] = cleanRut(rut).split('-');
  return { rut: cuerpo, digitoVerificador: dv.toUpperCase() };
}
