// ============================================================================
// PLANTILLAS QUE YA VIENEN CON EL SISTEMA, CON SU IMAGEN · 24-12-2026
// ----------------------------------------------------------------------------
// El texto y a quién va están en casosCorreo.js (los casos con `imagen`); acá solo
// se les pone la imagen. Va en un archivo aparte y se baja al elegir la
// plantilla: dentro del código, los 400 KB los pagaría cada visita.
// Solo navegador. Para sumar otra: el caso, su archivo y una línea en IMAGENES.
// ============================================================================
import navidad from '@/assets/correos/navidad.jpg';
import { CASOS } from './casosCorreo.js';
import { prepararImagen } from './imagenNavegador.js';

const IMAGENES = { navidad };

export const PLANTILLAS_LISTAS = CASOS.filter((c) => c.imagen).map((c) => ({ ...c, id: `lista:${c.imagen}`, delSistema: true }));

/** El cuerpo con su imagen adentro. Lanza si no se pudo bajar: sin ella no es el mismo correo. */
export async function cuerpoConImagen({ imagen, alt, cuerpo }) {
    const r = await fetch(IMAGENES[imagen]);
    if (!r.ok) throw new Error('No se pudo cargar la imagen de la plantilla. Revisa tu conexión e intenta otra vez.');
    const { data, ancho } = await prepararImagen(await r.blob());
    return `<p><img src="${data}" alt="${alt}" width="${ancho}"></p>${cuerpo}`;
}
