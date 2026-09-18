// src/lib/whatsapp.js
//
// Números chilenos para WhatsApp y el enlace que abre el chat con el mensaje
// ya escrito.
//
// POR QUÉ EXISTE
// «Enviar la factura por WhatsApp más rápido» (FACTURADOR). Mati lo definió el
// 04-09-2026: el botón abre WhatsApp Web con el contacto y el mensaje escritos,
// él adjunta el PDF y le da enviar (P5, opción a: gratis, sin API de pago); y
// antes deja elegir a qué número (P6: el de la empresa, el del representante
// legal u otro contacto).
//
// EL NÚMERO SE NORMALIZA, NO SE LIMPIA NOMÁS
// El CRM arma sus enlaces con `numero.replace(/\D/g, '')`. Con «56 9 5155 8595»
// funciona; con «9 4958 1234» —sin el 56— abre un chat con un número que no
// existe, porque wa.me exige el código de país. Medido el 18-09-2026 sobre los
// teléfonos corporativos: 159 traen el 569, 1 viene sin él y 5 son texto sin
// dígitos («Sin registro»). Acá los tres casos se tratan bien.

/**
 * Número listo para wa.me (solo dígitos, con 56), o null si no sirve.
 *
 *   "56 9 5155 8595" → "56951558595"
 *   "+56951558595"   → "56951558595"
 *   "9 4958 1234"    → "56949581234"   (celular sin código de país)
 *   "22 345 6789"    → "56223456789"   (fijo de Santiago, 9 dígitos)
 *   "Sin registro"   → null
 */
export const numeroParaWhatsapp = (texto) => {
    const d = String(texto ?? '').replace(/\D/g, '');
    if (!d) return null;
    // Con código de país: 56 + 9 dígitos.
    if (d.length === 11 && d.startsWith('56')) return d;
    // Sin código de país: los números chilenos tienen 9 dígitos.
    if (d.length === 9) return `56${d}`;
    // Celular escrito a la antigua, con 8 dígitos (antes del 9 inicial de 2010).
    if (d.length === 8) return `569${d}`;
    // Cualquier otra cosa es un número que no se puede adivinar sin riesgo de
    // escribirle a un desconocido.
    return null;
};

/** Para mostrar: "56951558595" → "+56 9 5155 8595". */
export const numeroLegible = (n) => {
    const d = String(n ?? '');
    if (d.length !== 11) return d;
    return `+${d.slice(0, 2)} ${d.slice(2, 3)} ${d.slice(3, 7)} ${d.slice(7)}`;
};

/** Enlace que abre el chat con el texto escrito. */
export const enlaceWhatsapp = (numero, texto = '') =>
    `https://wa.me/${numero}${texto ? `?text=${encodeURIComponent(texto)}` : ''}`;

/**
 * El mensaje que acompaña a la factura. Corto a propósito: se lee en el
 * teléfono, y lo que importa es el folio y el monto para que el cliente la
 * encuentre y la pague.
 */
export const mensajeFactura = ({ nombre, folio, tipoDte, total, fecha } = {}) => {
    const doc = Number(tipoDte) === 34 ? 'factura exenta'
              : Number(tipoDte) === 61 ? 'nota de crédito'
              : 'factura';
    const saludo = nombre ? `Hola ${String(nombre).split(' ')[0]}` : 'Hola';
    const monto = Number(total) > 0 ? ` por $${Number(total).toLocaleString('es-CL')}` : '';
    const cuando = fecha
        ? ` del ${new Date(fecha).toLocaleDateString('es-CL', { day: '2-digit', month: '2-digit', year: 'numeric' })}`
        : '';
    return `${saludo}, te enviamos la ${doc} N° ${folio}${cuando}${monto}. Te adjuntamos el PDF. Cualquier duda, nos escribes por acá. Saludos.`;
};
