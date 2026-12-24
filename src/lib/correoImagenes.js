// ============================================================================
// IMÁGENES DENTRO DEL CORREO · 24-12-2026
// ----------------------------------------------------------------------------
// El editor dejaba poner una imagen y el servidor la borraba al enviar: el
// cliente recibía el correo en blanco, y si el cuerpo era SOLO la imagen,
// recibía el código base64 como texto. Se encontró con el saludo de Navidad.
//
// Gmail no muestra imágenes `data:` y corta los correos de más de 102 KB, así que
// la imagen no puede ir en el HTML. Viaja igual que la firma: como adjunto en
// línea, y el HTML solo la nombra con `cid:`.
//
//   en el editor, en plantillas y en correo_campana.cuerpo →  src="data:image/…"
//   en la previa, en correo_envio.cuerpo_final y al enviar →  src="cid:imagen_1"
//
// Así la imagen se guarda UNA vez por campaña y no una vez por cliente.
// Lo usan el servidor y la pantalla: acá no va nada propio de Node ni del
// navegador.
// ============================================================================

// Sin SVG: puede traer código adentro.
const DATA = /^data:image\/(?:png|jpe?g|gif|webp);base64,[A-Za-z0-9+/=]+$/i;
const CID = /^cid:imagen_\d{1,2}$/;
const SRC_DATA = /\bsrc="(data:image\/(?:png|jpe?g|gif|webp);base64,[A-Za-z0-9+/=]+)"/gi;
const SRC_CID = /\bsrc="cid:(imagen_\d{1,2})"/g;

// Una imagen de 600 px en el correo se guarda a 1200 para verse nítida en el celular.
export const ANCHO_CORREO = 600;
export const MAX_IMAGENES = 10;
// Entre todas. Van en CADA correo de la campaña, y junto con los adjuntos no
// pueden pasar de 7 MB (express corta la petición en 10 MB, ya en base64).
export const MAX_BYTES_IMAGENES = 3 * 1024 * 1024;
export const MAX_BYTES_ENVIO = 7 * 1024 * 1024;

export const esImagenData = (src) => DATA.test(String(src || '').trim());
export const esImagenCid = (src) => CID.test(String(src || '').trim());
export const tieneImagen = (html) => /<img\b/i.test(String(html || ''));
export const bytesDeData = (data) => Math.floor((String(data).length - String(data).indexOf(',') - 1) * 3 / 4);

/** Saca las imágenes del HTML: { cuerpo (con cid:), imagenes: [{ cid, data }] }. */
export function separarImagenes(html) {
    const imagenes = [];
    const cuerpo = String(html || '').replace(SRC_DATA, (_t, data) => {
        let img = imagenes.find((i) => i.data === data);
        if (!img) { img = { cid: `imagen_${imagenes.length + 1}`, data }; imagenes.push(img); }
        return `src="cid:${img.cid}"`;
    });
    return { cuerpo, imagenes };
}

/** Lo contrario, para mostrarlas en pantalla: el navegador no entiende `cid:`. */
export const ponerImagenes = (html, imagenes = []) => String(html || '').replace(SRC_CID, (t, cid) => {
    const img = imagenes.find((i) => i.cid === cid);
    return img ? `src="${img.data}"` : t;
});

export const pesoImagenes = (imagenes = []) => imagenes.reduce((s, i) => s + bytesDeData(i.data), 0);

/** Motivo por el que no se pueden enviar, o null. */
export function problemaImagenes(imagenes = [], bytesAdjuntos = 0) {
    if (imagenes.length > MAX_IMAGENES) return `El correo tiene ${imagenes.length} imágenes y el máximo es ${MAX_IMAGENES}.`;
    const peso = pesoImagenes(imagenes);
    if (peso > MAX_BYTES_IMAGENES) return 'Las imágenes del correo pesan más de 3 MB entre todas. Quita alguna o usa una más liviana.';
    if (peso + bytesAdjuntos > MAX_BYTES_ENVIO) return 'Las imágenes y los adjuntos suman más de 7 MB. Quita algún archivo.';
    return null;
}

/**
 * Deja las imágenes como las necesitan los programas de correo. Outlook ignora
 * `max-width` y mira el atributo `width`; el resto se achica solo en el celular.
 * Sin descripción se usa `alt` (el asunto): es lo que lee quien tiene las
 * imágenes bloqueadas.
 */
export const imagenesParaEnviar = (html, alt = '') => String(html || '').replace(/<img\b[^>]*\bsrc="cid:imagen_\d{1,2}"[^>]*>/g, (tag) => {
    const src = tag.match(/\bsrc="([^"]*)"/)[1];
    const ancho = Number(tag.match(/\bwidth="(\d{1,4})"/)?.[1]) || 0;
    const propio = tag.match(/\balt="([^"]*)"/)?.[1]?.trim();
    const texto = propio || String(alt).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const w = ancho ? Math.min(ancho, ANCHO_CORREO) : 0;
    return `<img src="${src}" alt="${texto}"${w ? ` width="${w}"` : ''} style="display:block;${w ? `width:100%;max-width:${w}px` : 'max-width:100%'};height:auto;margin:0 auto;border:0">`;
});
