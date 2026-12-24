// ============================================================================
// Prepara una imagen para meterla en un correo (solo navegador) · 24-12-2026
// ----------------------------------------------------------------------------
// Una foto de celular pesa 5 MB y va en CADA correo del envío. Se deja en 1200 px
// de ancho como máximo, el doble de lo que se ve, para que quede nítida.
// WebP pasa a JPG porque Outlook no lo muestra.
// ============================================================================
import { ANCHO_CORREO, bytesDeData } from './correoImagenes.js';

const ANCHO_MAX = ANCHO_CORREO * 2;
const LIVIANA = 450 * 1024;
const MAX_ENTRADA = 20 * 1024 * 1024;

const leer = (archivo) => new Promise((res, rej) => {
    const fr = new FileReader();
    fr.onload = () => res(fr.result);
    fr.onerror = () => rej(new Error('No se pudo leer el archivo.'));
    fr.readAsDataURL(archivo);
});
const abrir = (src) => new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = () => rej(new Error('Ese archivo no se puede abrir como imagen. Usa PNG o JPG.'));
    img.src = src;
});

/** @param {File|Blob|string} origen archivo o data URI. @returns {Promise<{data:string, ancho:number}>} */
export async function prepararImagen(origen) {
    if (typeof origen !== 'string' && origen.size > MAX_ENTRADA) throw new Error('La imagen pesa más de 20 MB.');
    const original = typeof origen === 'string' ? origen : await leer(origen);
    const img = await abrir(original);
    const ancho = Math.min(ANCHO_CORREO, img.naturalWidth || ANCHO_CORREO);
    // Un GIF se deja como viene: pasarlo por el lienzo le quita la animación.
    if (/^data:image\/gif/i.test(original)) return { data: original, ancho };
    if (/^data:image\/(png|jpe?g)/i.test(original) && img.naturalWidth <= ANCHO_MAX && bytesDeData(original) <= LIVIANA) return { data: original, ancho };

    const escala = Math.min(1, ANCHO_MAX / img.naturalWidth);
    const lienzo = document.createElement('canvas');
    lienzo.width = Math.max(1, Math.round(img.naturalWidth * escala));
    lienzo.height = Math.max(1, Math.round(img.naturalHeight * escala));
    const c = lienzo.getContext('2d');
    // JPG no tiene transparencia: sin fondo, lo transparente sale negro.
    c.fillStyle = '#ffffff'; c.fillRect(0, 0, lienzo.width, lienzo.height);
    c.drawImage(img, 0, 0, lienzo.width, lienzo.height);
    return { data: lienzo.toDataURL('image/jpeg', 0.88), ancho };
}
