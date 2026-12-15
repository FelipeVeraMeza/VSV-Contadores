// src/lib/columnasRcv.js
//
// Qué columna es cuál en la tabla de detalle del Registro de Compras y Ventas.
//
// POR QUÉ EXISTE
// El extractor leía las columnas por su POSICIÓN fija. La tabla de compras del
// SII tiene 24 columnas y las de venta no están en el mismo orden, así que las
// posiciones estaban corridas desde la 9 en adelante:
//
//     índice | el SII dice               | el código creía que era
//          9 | Total Otros Impuestos     | Monto Total        ✗
//         12 | Monto Total               | Código I           ✗
//
// El daño, medido en MR PASTA el 20-09-2026:
//   · 18 de 107 compras con el total tomado de «Total Otros Impuestos»: una de
//     $921.992 quedó guardada en $8.110. $3.570.012 de diferencia.
//   · las 2 facturas de VENTA guardaron el IVA en el campo del neto: el libro
//     mostraba $7.374 de neto donde el portal dice $38.815.
//
// Las boletas no se vieron afectadas: esas vienen del formulario de resumen
// (ver resumenRcv.js) y entraron exactas.
//
// LA REGLA: se busca por el NOMBRE del encabezado y con coincidencia EXACTA.
// Exacta y no «que contenga», porque la tabla está llena de trampas:
//
//     «Monto Neto»   vs «Monto Neto Activo Fijo»
//     «Monto Total»  vs «Total Otros Impuestos»
//     «Monto IVA Recuperable» vs «Monto Iva No Recuperable»
//
// Con «contiene», cualquiera de esas se lleva puesta a la buena.

/** «Fecha Docto.» → «fecha docto.»; saca tildes, espacios de más y mayúsculas. */
export const normalizarEncabezado = (texto) =>
    String(texto ?? '')
        .normalize('NFD').replace(/[̀-ͯ]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();

/**
 * Los nombres que el SII usa para cada dato, en orden de preferencia. El primero
 * que aparezca en la tabla gana.
 *
 * Hay dos nombres por campo porque la misma tabla cambia de palabras entre
 * compras y ventas: el de enfrente es «proveedor» o «cliente» según el libro.
 */
const NOMBRES = {
    tipo:   ['tipo compra', 'tipo venta', 'tipo doc', 'tipo docto', 'tipo documento'],
    rut:    ['rut proveedor', 'rut cliente', 'rut'],
    razon:  ['razon social', 'razon social proveedor', 'razon social cliente'],
    folio:  ['folio'],
    fecha:  ['fecha docto.', 'fecha docto', 'fecha documento', 'fecha emision'],
    exento: ['monto exento'],
    neto:   ['monto neto'],
    iva:    ['monto iva recuperable', 'monto iva', 'monto iva propio'],
    total:  ['monto total'],
};

/**
 * DE QUÉ LIBRO ES LA TABLA, según sus encabezados: 'Compra', 'Venta' o null.
 *
 * ANGHELLS 11-2026 (15-12-2026): el robot leía «Ventas» pero el SII todavía
 * mostraba la tabla de COMPRAS, y las 3 facturas de compra quedaron guardadas
 * como ventas (débito $13.028 que en el SII es crédito). Las dos tablas se
 * distinguen por sus palabras: compras dice «Tipo Compra», «RUT Proveedor» y
 * «Monto IVA Recuperable»; ventas, «Tipo Venta» y «Rut cliente».
 */
export const libroDeEncabezados = (encabezados = []) => {
    const norm = encabezados.map(normalizarEncabezado);
    const tiene = (...nombres) => nombres.some(n => norm.includes(n));
    const compra = tiene('tipo compra', 'rut proveedor', 'razon social proveedor', 'monto iva recuperable');
    const venta = tiene('tipo venta', 'rut cliente', 'razon social cliente');
    if (compra === venta) return null;
    return compra ? 'Compra' : 'Venta';
};

/**
 * Devuelve {campo: índice de columna} para los encabezados de una tabla.
 * Lo que no esté, no aparece: el que llama decide si puede seguir sin eso.
 */
export const mapearColumnas = (encabezados = []) => {
    const norm = encabezados.map(normalizarEncabezado);
    const indices = {};

    for (const [campo, nombres] of Object.entries(NOMBRES)) {
        for (const nombre of nombres) {
            const i = norm.indexOf(nombre);
            if (i !== -1) { indices[campo] = i; break; }
        }
    }
    return indices;
};

/**
 * Sin estas cuatro no se puede guardar un documento, y guardarlo a medias es
 * peor que no guardarlo: queda un número plausible y equivocado en el libro.
 */
export const COLUMNAS_OBLIGATORIAS = ['folio', 'neto', 'iva', 'total'];

export const columnasQueFaltan = (indices = {}) =>
    COLUMNAS_OBLIGATORIAS.filter((campo) => indices[campo] === undefined);
