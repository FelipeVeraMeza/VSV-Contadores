// ============================================================================
// CÓMO SE LE DICEN LAS COSAS A UNA CUENTA DE CLIENTE (28-10-2026)
// ----------------------------------------------------------------------------
// El cliente usa la misma página que la oficina, pero no la conoce como
// «VSV Pro»: para él es Simple Pyme, su contador. Y no habla el idioma de la
// oficina («datos listos», «notificado», «DTE»). Todo eso se traduce acá, en
// un solo lugar, para que cada pantalla no invente su propia versión.
// ============================================================================
import { ESTADO_F29 } from './declaraciones.js';

export const MARCA_CLIENTE = {
    nombre: 'Simple Pyme',
    tituloPestana: 'Simple Pyme | Tu empresa',
};

// Los estados del F29 de la oficina, dichos para el cliente. Los colores son
// los mismos de Declaraciones: la oficina y el cliente ven el mismo semáforo.
const PALABRAS_F29 = {
    pendiente:    { label: 'Por preparar',      ayuda: 'Simple Pyme todavía no empieza este período.' },
    datos_listos: { label: 'En preparación',    ayuda: 'Ya tenemos tus compras y ventas; estamos armando la declaración.' },
    guardado:     { label: 'En preparación',    ayuda: 'La declaración está guardada en el SII, falta revisarla y enviarla.' },
    notificado:   { label: 'Listo para pagar',  ayuda: 'Te avisamos el monto. Se paga hasta el día del vencimiento.' },
    declarado:    { label: 'Declarado',         ayuda: 'Declarado en el SII.' },
    vencido:      { label: 'Vencido',           ayuda: 'Pasó la fecha sin declarar. Escríbenos para regularizarlo.' },
    no_declarar:  { label: 'No se declara',     ayuda: 'Este período no corresponde declarar.' },
};

/** Etiqueta, explicación y colores de un estado del F29, para el cliente. */
export const estadoF29Cliente = (estado) => {
    const clave = String(estado || '').toLowerCase().replace(' ', '_');
    const palabras = PALABRAS_F29[clave];
    if (!palabras) return { label: 'Sin información', ayuda: 'Todavía no hay datos de este período.', badge: 'bg-slate-50 text-slate-500 ring-slate-200', punto: 'bg-slate-200' };
    return { ...palabras, badge: ESTADO_F29[clave].badge, punto: ESTADO_F29[clave].punto };
};

// Títulos de Facturación para el cliente: sin siglas.
export const TITULOS_FACTURACION_CLIENTE = {
    emision:    { title: 'Emitir factura', sub: 'A nombre de tu empresa, con tus claves del SII' },
    documentos: { title: 'Mis documentos', sub: 'Tus ventas y compras, como las registra el SII' },
};
