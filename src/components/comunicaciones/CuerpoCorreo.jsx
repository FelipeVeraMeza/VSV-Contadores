// ============================================================================
// Muestra el cuerpo de un correo, venga con formato o sin él.
// ----------------------------------------------------------------------------
// Conviven dos formatos y van a convivir siempre: los 139 envíos y las
// plantillas de antes del editor están en TEXTO PLANO, y lo nuevo viene en
// HTML. Renderizar un texto plano como HTML se comería los saltos de línea;
// renderizar el HTML como texto mostraría las etiquetas crudas. Se distingue y
// listo.
//
// SOBRE `dangerouslySetInnerHTML`: lo que llega acá ya pasó por el saneo del
// servidor —`sanitizarHtmlCorreo`, con lista blanca y parser de verdad— tanto
// al guardar una plantilla como al enviar una campaña. Este componente MUESTRA
// contenido ya limpio; no es el lugar donde se decide si es seguro. Si algún
// día se muestra acá un cuerpo que no pasó por el servidor, hay que sanearlo
// antes de llegar.
// ============================================================================
import React from 'react';
import { esImagenData } from '@/lib/correoImagenes';

const HTML = /<(p|br|div|span|strong|b|em|i|u|s|a|ul|ol|li|h[1-3]|blockquote|table|img)\b[^>]*>/i;

export const esHtmlCorreo = (texto) => HTML.test(String(texto || ''));

/**
 * Prepara un cuerpo guardado para METERLO en el editor con formato.
 *
 * Sin esto, cargar una plantilla de las de antes destruía el texto: son texto
 * plano, y al asignarlas como HTML los saltos de línea desaparecen y el correo
 * queda en un solo párrafo corrido. Se convierten a párrafos de verdad, que es
 * como se veían al enviarse.
 *
 * Se escapa primero: si el texto plano trae un «<» —«el saldo es < 5.000»— sin
 * escapar el navegador se lo comería como una etiqueta a medio abrir.
 */
export const aHtmlEditor = (texto) => {
    const s = String(texto || '');
    if (!s.trim()) return '';
    if (HTML.test(s)) return s;
    const esc = (x) => x.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    return s.split(/\n{2,}/)
        .map(p => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`)
        .join('');
};

// ----------------------------------------------------------------------------
// SEGUNDA LLAVE · el saneo también acá (02-10-2026)
// ----------------------------------------------------------------------------
// «Lo que llega ya pasó por el servidor» resultó no ser cierto en todos los
// caminos: un correo ENTRANTE de solo texto se guardaba sin sanear (se suponía
// texto), y un cuerpo de campaña en texto plano lleva insertados valores de una
// planilla Excel tal cual. En los dos casos, si el texto traía etiquetas, este
// componente lo tomaba por HTML y lo insertaba crudo: `<img onerror=…>` corría
// en la pantalla de quien abriera el correo.
//
// Así que acá se vuelve a limpiar con la MISMA lista blanca del servidor
// (src/utils/htmlCorreo.js). Con el parser del navegador, no con expresiones
// regulares: lo que no está en la lista no existe, se haya escrito como se haya
// escrito.
const PERMITIDAS = new Set([
    'P', 'BR', 'DIV', 'SPAN', 'STRONG', 'B', 'EM', 'I', 'U', 'S', 'STRIKE',
    'A', 'UL', 'OL', 'LI', 'H1', 'H2', 'H3', 'BLOCKQUOTE', 'HR',
    'TABLE', 'THEAD', 'TBODY', 'TR', 'TH', 'TD',
]);
const ESTILOS = new Set(['color', 'background-color', 'font-size', 'font-weight', 'font-style', 'text-decoration', 'text-align']);
const SOSPECHOSO = /url\s*\(|expression\s*\(|javascript:|@import/i;

const limpiarElemento = (el) => {
    for (const hijo of [...el.childNodes]) {
        if (hijo.nodeType === 8) { hijo.remove(); continue; }            // comentario
        if (hijo.nodeType !== 1) continue;                               // texto: queda
        limpiarElemento(hijo);
        // Solo imágenes incrustadas: una de otra página avisaría a su dueño que se
        // abrió el correo.
        if (hijo.tagName === 'IMG' && esImagenData(hijo.getAttribute('src'))) {
            for (const { name } of [...hijo.attributes]) if (!['src', 'alt', 'width'].includes(name.toLowerCase())) hijo.removeAttribute(name);
            continue;
        }
        if (!PERMITIDAS.has(hijo.tagName)) {
            // Lo peligroso se va con su contenido; el resto se «desenvuelve».
            if (/^(SCRIPT|STYLE|IFRAME|OBJECT|EMBED|FORM|INPUT|BUTTON|SELECT|TEXTAREA|LINK|META|NOSCRIPT|SVG|MATH|IMG|VIDEO|AUDIO|BASE|TITLE|HEAD)$/.test(hijo.tagName)) {
                hijo.remove();
            } else {
                hijo.replaceWith(...hijo.childNodes);
            }
            continue;
        }
        for (const { name, value } of [...hijo.attributes]) {
            const n = name.toLowerCase();
            if (n === 'style') {
                const limpio = value.split(';').map(d => d.trim()).filter(d => {
                    const i = d.indexOf(':');
                    return i > 0 && ESTILOS.has(d.slice(0, i).trim().toLowerCase()) && !SOSPECHOSO.test(d.slice(i + 1));
                }).join('; ');
                if (limpio) hijo.setAttribute('style', limpio); else hijo.removeAttribute(name);
            } else if (n === 'href' && hijo.tagName === 'A' && /^(https?:|mailto:)/i.test(value.trim())) {
                hijo.setAttribute('target', '_blank');
                hijo.setAttribute('rel', 'noopener noreferrer');
            } else if (!(n === 'target' || n === 'rel') || hijo.tagName !== 'A') {
                hijo.removeAttribute(name);
            }
        }
    }
};

export const sanearHtml = (html) => {
    if (typeof DOMParser === 'undefined') return '';
    const doc = new DOMParser().parseFromString(`<div>${String(html || '')}</div>`, 'text/html');
    const raiz = doc.body.firstElementChild;
    if (!raiz) return '';
    limpiarElemento(raiz);
    return raiz.innerHTML;
};

const CuerpoCorreo = ({ texto, className = '' }) => {
    const contenido = String(texto || '');
    const limpio = React.useMemo(() => (HTML.test(contenido) ? sanearHtml(contenido) : ''), [contenido]);
    if (!contenido.trim()) {
        return <p className={`italic text-slate-400 ${className}`}>(no se guardó el texto de este envío)</p>;
    }
    if (!HTML.test(contenido)) {
        return <p className={`whitespace-pre-wrap ${className}`}>{contenido}</p>;
    }
    return (
        <div
            className={`[&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5
                        [&_a]:text-emerald-700 [&_a]:underline [&_p]:mb-2 [&_img]:mx-auto ${className}`}
            dangerouslySetInnerHTML={{ __html: limpio }}
        />
    );
};

export default CuerpoCorreo;
