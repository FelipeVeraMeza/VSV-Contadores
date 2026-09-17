// ============================================================================
// TIPOS DE DOCUMENTO TRIBUTARIO (DTE) DEL SII
// ----------------------------------------------------------------------------
// Vive acá y no dentro de los scripts de subida porque esos abren conexión a la
// base apenas se los importa: así la regla —qué código le corresponde a cada
// documento y cuál lleva IVA— se puede probar sin levantar nada.
//
// DE DÓNDE SALIÓ ESTO
// El script de documentos EMITIDOS tenía un mapa con 4 tipos y el de RECIBIDOS
// con 8. Los que faltaban en emitidos —boleta (39), boleta exenta (41), nota de
// débito (56) y factura de compra (46)— no quedaban fuera: el código hacía
// `MAPEO_DTE[doc] || 33` y los guardaba COMO FACTURA AFECTA, con un IVA que no
// les corresponde. De acá salen el libro de ventas y el F29.
// Encontrado el 17-09-2026 revisando «BUG · no extrae boletas ni boletas
// voucher», medido contra la base: 1.296 documentos emitidos y ni una sola
// boleta (39 ni 41) en todo el historial.
// ============================================================================

// El texto es el que muestra la tabla del SII, tal cual, sin tildes.
export const MAPEO_DTE = {
    'Factura Electronica': 33,
    'Factura Exenta Electronica': 34,
    'Factura de Compra Electronica': 46,
    'Guia de Despacho Electronica': 52,
    'Nota de Debito Electronica': 56,
    'Nota de Credito Electronica': 61,
    'Boleta Electronica': 39,
    'Boleta Exenta Electronica': 41,
};

// Los exentos: el total ES el neto y no se les calcula IVA.
//   34 · factura exenta      41 · BOLETA exenta
// La boleta afecta (39) NO va acá: lleva IVA incluido en el total, igual que la
// factura. Confundirlas infla el neto en un 19%.
export const DTE_SIN_IVA = new Set([34, 41]);

export const esExento = (tipoDte) => DTE_SIN_IVA.has(Number(tipoDte));

// EL TEXTO DEL SII NO SE COMPARA TAL CUAL.
// Basta que el SII devuelva «Boleta Electrónica» con tilde, con dos espacios o
// en mayúsculas para que una comparación exacta no encuentre nada. Esto ya se
// aprendió el 10-09-2026 arreglando el script de documentos RECIBIDOS; acá se
// aplica el mismo criterio para no repetir el agujero en los EMITIDOS.
const normalizar = (t) => String(t ?? '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')  // saca las tildes
    .replace(/\s+/g, ' ').trim().toLowerCase();

const MAPEO_NORMALIZADO = Object.fromEntries(
    Object.entries(MAPEO_DTE).map(([k, v]) => [normalizar(k), v]),
);

// Devuelve null —y no un tipo por defecto— cuando el documento no se conoce.
// Adivinar es peor que no guardarlo: un documento mal clasificado desordena el
// libro de ventas y nadie se entera hasta que hay que cuadrarlo.
export const codigoDte = (nombreDocumento) => MAPEO_NORMALIZADO[normalizar(nombreDocumento)] ?? null;

// El SII entrega el TOTAL con IVA incluido. El neto se saca dividiendo por 1,19
// y el IVA es la diferencia, así los tres cuadran sin perder un peso por
// redondeo.
export const desglosarMontos = (montoTotal, tipoDte) => {
    const total = Number(montoTotal) || 0;
    if (esExento(tipoDte)) return { neto: total, iva: 0, total };
    const neto = Math.round(total / 1.19);
    return { neto, iva: total - neto, total };
};
