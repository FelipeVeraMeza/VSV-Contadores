// src/lib/resumenRcv.js
//
// Los documentos que el SII declara POR TOTAL DEL MES, no uno por uno:
// boletas electrónicas (39), boletas exentas (41) y comprobantes de pago
// electrónico (48).
//
// POR QUÉ EXISTE
// El extractor del Registro de Compras y Ventas abre cada tipo de documento y
// espera una tabla de detalle, con una fila por documento. Para estos tipos el
// SII no muestra esa tabla: muestra la pantalla «RESUMEN EN REGISTRO DE VENTA»,
// que es un formulario con los totales del mes. Como no había filas que leer,
// no se extraía nada y nadie avisaba.
//
// Lo detectó Felipe el 19-09-2026 con MR PASTA (77944164-4), agosto 2026:
//
//     Factura Electrónica (33)                    2 docs ·    $38.815 neto
//     Total Oper. del mes Boleta Electr. (39)   223 docs · $1.917.646 neto
//     Total mes Comprobantes Pago Electr. (48) 3.993 docs · $32.123.571 neto
//
// De $34.080.032 netos del mes, el sistema solo veía $38.815. Y MR PASTA tenía
// CERO ventas cargadas en la base.
//
// CÓMO SE GUARDA UNA FILA QUE NO TIENE FOLIO NI CLIENTE
// El libro de ventas pide folio y RUT, y acá no existen: es el total de 223
// boletas a 223 personas distintas. Se usa `folio = periodo tributario`
// (202608) y RUT vacío. No es un truco: el propio SII llama «Periodo
// Tributario» a ese número, y así el índice único (empresa, tipo, folio, rut)
// garantiza UNA fila por empresa, tipo y mes — volver a extraer el mismo mes
// actualiza, no duplica.

/** Tipos que el SII entrega como total del mes en vez de documento por documento. */
export const TIPOS_RESUMEN = [39, 41, 48];

export const esTipoResumen = (tipoDte) => TIPOS_RESUMEN.includes(Number(tipoDte));

/** «1.917.646» → 1917646. Vacío o basura → 0. El punto es separador de MILES. */
export const aNumero = (texto) => {
    const limpio = String(texto ?? '').replace(/[^\d-]/g, '');
    if (!limpio || limpio === '-') return 0;
    const n = Number(limpio);
    return Number.isFinite(n) ? n : 0;
};

/** «Total Oper. del mes Boleta Electr. (39)» → 39. Sin paréntesis → null. */
export const tipoDteDeNombre = (nombre) => {
    const m = String(nombre ?? '').match(/\((\d{2,3})\)/);
    return m ? Number(m[1]) : null;
};

/** ¿La pantalla que quedó abierta es el resumen del mes y no la tabla de detalle? */
export const esPantallaResumen = (textoDeLaPagina) =>
    /RESUMEN\s+EN\s+REGISTRO\s+DE\s+(VENTA|COMPRA)/i.test(String(textoDeLaPagina ?? ''));

/** De qué libro es la pantalla de resumen: 'Venta', 'Compra' o null. */
export const libroDeResumen = (textoDeLaPagina) => {
    const m = /RESUMEN\s+EN\s+REGISTRO\s+DE\s+(VENTA|COMPRA)/i.exec(String(textoDeLaPagina ?? ''));
    return m ? (m[1].toUpperCase() === 'VENTA' ? 'Venta' : 'Compra') : null;
};

/**
 * Lee el formulario del resumen. SE EJECUTA DENTRO DE LA PÁGINA (page.evaluate),
 * así que no puede usar nada de fuera: va todo adentro a propósito.
 *
 * Se busca por el TEXTO de la etiqueta y no por el id del campo: los ids del
 * portal del SII cambian entre pantallas y entre tipos de documento, y un
 * selector fijo deja de funcionar sin que nadie se entere.
 */
export function leerResumenDelDom() {
    const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();
    const ETIQUETAS = [
        'numero de documentos',
        'operaciones exentas',
        'montos exentos',
        'montos netos',
        'total monto iva propio',   // antes que «total monto iva», o se lo come
        'total monto iva',
        'total de los montos totales',
        'periodo tributario',
        'tipo documento',
        'rut empresa',
    ];
    const datos = {};

    for (const campo of document.querySelectorAll('input, select')) {
        const tipo = (campo.getAttribute('type') || '').toLowerCase();
        if (tipo === 'radio' || tipo === 'checkbox' || tipo === 'button' || tipo === 'submit') continue;

        // Se sube por los contenedores hasta encontrar uno cuyo texto sea una
        // etiqueta conocida. Cuatro niveles alcanzan para el armado del SII y
        // evitan subir tanto que el contenedor abarque media pantalla.
        let contenedor = campo.parentElement;
        let etiqueta = null;
        for (let i = 0; i < 4 && contenedor && !etiqueta; i++) {
            const texto = norm(contenedor.innerText || contenedor.textContent);
            if (texto && texto.length < 120) {
                etiqueta = ETIQUETAS.find((e) => texto.startsWith(e)) || ETIQUETAS.find((e) => texto.includes(e));
            }
            contenedor = contenedor.parentElement;
        }
        if (!etiqueta) continue;

        const valor = campo.tagName === 'SELECT'
            ? (campo.options[campo.selectedIndex] || {}).text || ''
            : campo.value;

        // La primera lectura manda: si dos campos caen bajo la misma etiqueta,
        // el de más adentro es el correcto.
        if (datos[etiqueta] === undefined || datos[etiqueta] === '') datos[etiqueta] = valor;
    }
    return datos;
}

/**
 * Convierte lo leído del formulario en el registro que viaja al resto del
 * sistema, con la misma forma que los documentos normales para que
 * `subir_documentos_db.mjs` no tenga que tratarlos aparte… salvo por
 * `Es_Resumen`, que es lo que lo distingue.
 */
export const normalizarResumen = (datos = {}, { periodo, categoria = 'Venta', documentoOrigen = '' } = {}) => {
    const neto = aNumero(datos['montos netos']);
    const iva = aNumero(datos['total monto iva']);
    const exento = aNumero(datos['montos exentos']);
    const totalLeido = aNumero(datos['total de los montos totales']);

    return {
        Periodo: periodo,
        Categoria: categoria,
        Documento_Origen: documentoOrigen,
        Es_Resumen: true,
        Numero_Documentos: aNumero(datos['numero de documentos']),
        Tipo: String(tipoDteDeNombre(documentoOrigen) ?? ''),
        RUT_Proveedor: '',
        Folio: '',
        Monto_Exento: String(exento),
        Monto_Neto: String(neto),
        IVA_Recuperable: String(iva),
        // Si el portal no trae el total, se arma: es la suma, no una suposición.
        Monto_Total: String(totalLeido || neto + iva + exento),
        Codigo_I: '',
    };
};

/**
 * ¿El resumen tiene algo que valga la pena guardar?
 *
 * Un mes sin boletas trae todo en cero, y guardar esa fila ensucia el libro con
 * documentos que no existen.
 */
export const resumenTieneDatos = (registro = {}) =>
    aNumero(registro.Numero_Documentos) > 0 ||
    aNumero(registro.Monto_Neto) > 0 ||
    aNumero(registro.Monto_Total) > 0;

/**
 * Cómo se lee esa fila en el libro de ventas.
 *
 * Sin esto la fila aparece como «SIN RAZON SOCIAL» con folio 202608, que es
 * exactamente la confusión que hay que evitar: no es una factura rara, es el
 * total del mes. El número de documentos va en la etiqueta porque el libro no
 * tiene dónde guardarlo (no hay columna para eso) y es el dato que permite
 * cuadrar contra el portal del SII de un vistazo.
 */
const ETIQUETA_RESUMEN = {
    39: 'Boletas del mes',
    41: 'Boletas exentas del mes',
    48: 'Comprobantes de pago electrónico del mes',
};

export const etiquetaResumen = (tipoDte, numeroDocumentos) => {
    const base = ETIQUETA_RESUMEN[Number(tipoDte)] || `Documentos del mes (tipo ${tipoDte})`;
    const n = aNumero(numeroDocumentos);
    return n > 0 ? `${base} · ${n.toLocaleString('es-CL')} documentos` : base;
};

/** «8/2026» → 202608. Es el folio que se le pone a la fila del mes. */
export const periodoTributario = (periodo) => {
    const m = String(periodo ?? '').match(/^(\d{1,2})\/(\d{4})$/);
    if (!m) return null;
    return Number(m[2]) * 100 + Number(m[1]);
};

/** Último día del mes, que es la fecha con la que entra la fila del resumen. */
export const fechaDelPeriodo = (periodo) => {
    const m = String(periodo ?? '').match(/^(\d{1,2})\/(\d{4})$/);
    if (!m) return null;
    const anio = Number(m[2]);
    const mes = Number(m[1]);
    const ultimo = new Date(Date.UTC(anio, mes, 0)).getUTCDate();
    return `${anio}-${String(mes).padStart(2, '0')}-${String(ultimo).padStart(2, '0')}`;
};
