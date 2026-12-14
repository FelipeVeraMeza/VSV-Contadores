// Identidad de un documento tributario y generación de su asiento contable.
//
// Antes esta lógica estaba duplicada: MovimientosContables sí contemplaba las
// notas de crédito y AsientoDocumentoModal no, así que el mismo documento
// generaba asientos distintos según desde dónde se contabilizara. Acá vive una
// sola versión.

import { cleanRut } from './rut.js';

export const TIPO_DTE = {
    FACTURA: 33, EXENTA: 34, BOLETA: 39, GUIA: 52,
    NOTA_DEBITO: 56, NOTA_CREDITO: 61, EXPORTACION: 110,
};

export const TIPO_DTE_LABEL = {
    33: 'Factura Electrónica', 34: 'Factura Exenta', 39: 'Boleta Electrónica',
    52: 'Guía de Despacho', 56: 'Nota de Débito', 61: 'Nota de Crédito',
    110: 'Factura de Exportación',
};

// Etiqueta corta para tablas y badges.
export const TIPO_DTE_CORTO = {
    33: 'FAC. ELECTRÓNICA', 34: 'FAC. EXENTA', 39: 'BOLETA', 52: 'GUÍA DE DESPACHO',
    56: 'NOTA DE DÉBITO', 61: 'NOTA DE CRÉDITO', 110: 'FAC. EXPORTACIÓN',
    // Faltaban, y salían en pantalla como «TIPO 48». Los tres llegan desde el
    // Registro de Compras y Ventas: la boleta exenta y los comprobantes de pago
    // electrónico como total del mes (ver src/lib/resumenRcv.js), y la factura
    // de compra en el libro de compras.
    41: 'BOLETA EXENTA', 46: 'FAC. DE COMPRA', 48: 'COMPROBANTE DE PAGO',
};

export const esNotaCredito = (tipoDte) => Number(tipoDte) === TIPO_DTE.NOTA_CREDITO;
export const esNotaDebito  = (tipoDte) => Number(tipoDte) === TIPO_DTE.NOTA_DEBITO;
export const esNota        = (tipoDte) => esNotaCredito(tipoDte) || esNotaDebito(tipoDte);

// Documentos sin IVA: la exenta y la de exportación.
export const esExento = (tipoDte) =>
    Number(tipoDte) === TIPO_DTE.EXENTA || Number(tipoDte) === TIPO_DTE.EXPORTACION;

// Tipos que una nota de crédito/débito puede afectar.
export const esAfectable = (tipoDte) => [33, 34, 39, 110].includes(Number(tipoDte));

export const normalizarClase = (valor) => {
    const v = String(valor || '').toLowerCase();
    if (v === 'ventas' || v === 'venta') return 'venta';
    if (v === 'compras' || v === 'compra') return 'compra';
    if (v === 'honorarios' || v === 'honorario') return 'honorario';
    return 'manual';
};

/**
 * Clave de identidad de un documento. El folio por sí solo no identifica nada:
 * se repite entre tipos de DTE, entre años y entre contrapartes. Debe coincidir
 * con la clave del índice único `uq_comprobante_documento` en la base.
 */
export const claveDocumento = (clase, tipoDte, folio, rut) =>
    [normalizarClase(clase), Number(tipoDte) || '', String(folio ?? ''), cleanRut(rut || '')].join('|');

// Ambas claves aceptan snake_case y camelCase a propósito: los documentos se
// piden con `fetch` plano (conservan tipo_dte / rut_proveedor) y los comprobantes
// con `fetchWithAuth`, que pasa la respuesta por `mapperToCamel` y los entrega
// como tipoDte / rutContraparte. Leyendo un solo formato, el lado convertido
// quedaba en undefined y la clave degeneraba a "compra||88054|": ningún documento
// llegaba a cruzar con su comprobante y todos se veían "Pendiente" para siempre.
const campo = (obj, snake, camel) => obj?.[snake] ?? obj?.[camel];

// Clave a partir de un comprobante ya guardado (viene con columnas propias).
export const claveDeComprobante = (comp) =>
    claveDocumento(
        comp.clase,
        campo(comp, 'tipo_dte', 'tipoDte'),
        comp.folio,
        campo(comp, 'rut_contraparte', 'rutContraparte')
    );

// Clave a partir de un documento del listado.
export const claveDeDocumento = (doc, clase) =>
    claveDocumento(
        clase,
        campo(doc, 'tipo_dte', 'tipoDte'),
        doc.folio,
        clase === 'compras' || clase === 'compra'
            ? campo(doc, 'rut_proveedor', 'rutProveedor')
            : campo(doc, 'rut_cliente', 'rutCliente')
    );

// ---------------------------------------------------------------------------
// EL MES DE UN DOCUMENTO ES EL MES SII · 14-12-2026
// ---------------------------------------------------------------------------
// Compras y Ventas filtraban por fecha de emisión y no cuadraban con el
// Registro de Compras y Ventas. Caso ENTRE PLANCHAS, noviembre: el SII dice
// 94 compras y la pantalla mostraba 91, porque 10 facturas emitidas a fines de
// noviembre el SII las registra en diciembre y 13 de octubre caen en noviembre.
// En ventas, el resumen de boletas del mes viene fechado el último día del mes
// (31-12) y «Este mes» (hasta hoy) lo dejaba fuera.
//
// El período de un documento es el que le da el SII (`periodo_tributario`).
// Si no lo tiene (documentos viejos o el libro consolidado), es su mes de emisión.
export const mesSii = (doc) => {
    const p = campo(doc, 'periodo_tributario', 'periodoTributario');
    if (p) return String(p).slice(0, 7);
    const f = campo(doc, 'fecha_emision', 'fechaEmision');
    return f ? String(f).slice(0, 7) : null;
};

const hoyIso = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const ultimoDiaDe = (iso) => new Date(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)), 0).getDate();

// ¿El rango son meses completos? Parte el día 1 y termina el último día de un
// mes, o llega hasta hoy (es el caso de «Este mes»).
export const esRangoDeMeses = (desde, hasta) =>
    !!desde && !!hasta && desde.slice(8, 10) === '01' &&
    (Number(hasta.slice(8, 10)) === ultimoDiaDe(hasta) || hasta >= hoyIso());

// ¿El documento entra en el rango? Si el rango son meses completos, manda el
// mes SII. Si son días sueltos (buscar algo puntual), la fecha de emisión.
export const documentoEnRango = (doc, desde, hasta) => {
    if (!desde || !hasta) return false;
    if (esRangoDeMeses(desde, hasta)) {
        const m = mesSii(doc);
        return !!m && m >= desde.slice(0, 7) && m <= hasta.slice(0, 7);
    }
    const f = String(campo(doc, 'fecha_emision', 'fechaEmision') || '').slice(0, 10);
    return !!f && f >= desde && f <= hasta;
};

// ---------------------------------------------------------------------------
// SOLO LAS CUENTAS DONDE SE PUEDE IMPUTAR
// ---------------------------------------------------------------------------
// El plan de cuentas es un árbol y solo las hojas reciben movimientos. La tabla
// `plan_cuentas` lo dice en `tipo_cuenta`; medido sobre el plan real:
//
//   GRUPO (4) · SUBGRUPO (17) · MAYOR (71)  →  títulos. NO se imputan
//   SUBCUENTA (197)                          →  hojas.  Sí
//
// Todos los desplegables de cuentas ofrecían las 289, o sea que un tercio de
// las opciones eran títulos como «1 ACTIVOS» o «1104 DEUDORES POR VENTAS».
// Elegir uno NO falla —el asiento se guarda igual— pero deja el saldo colgado
// de una cuenta madre y desordena el Balance sin que nada lo advierta.
//
// Vive acá y no en una pantalla porque son cuatro los lugares que ofrecen
// cuentas: la fila de Movimientos, la revisión previa, el modal del asiento y
// los dos de alta manual. Con una copia por pantalla, la próxima que se agregue
// vuelve a ofrecer los títulos.
//
// Si un plan viejo no trajera `tipo_cuenta`, se cae al guion, que en este plan
// distingue exactamente lo mismo: lo llevan las 197 hojas y ninguno de los 92
// títulos.
export const esCuentaImputable = (c) => {
    const tipo = String(c?.tipo_cuenta || '').toUpperCase();
    if (tipo) return tipo === 'SUBCUENTA';
    return String(c?.codigo || '').includes('-');
};

export const soloImputables = (plan) => (plan || []).filter(esCuentaImputable);

export const CUENTAS = {
    CLIENTES: '1104-01', VENTAS: '5101-01', IVA_DEBITO: '2108-02',
    GASTOS: '4201-08', IVA_CREDITO: '1108-02', PROVEEDORES: '2116-01',
    HONORARIOS: '4201-02', HONORARIOS_POR_PAGAR: '2105-04',
};

export const CUENTAS_NOMBRE = {
    '1104-01': 'DEUDORES CLIENTES', '5101-01': 'VENTAS', '2108-02': 'IVA DEBITO FISCAL',
    '4201-08': 'GASTOS GENERALES', '1108-02': 'IVA CREDITO FISCAL', '2116-01': 'FACTURAS POR PAGAR',
    '4201-02': 'HONORARIOS PROFESIONALES', '2105-04': 'HONORARIOS POR PAGAR',
};

const linea = (cuenta, debe, haber) => ({ cuenta, nombre: CUENTAS_NOMBRE[cuenta] || cuenta, debe, haber });

/**
 * Montos del documento. Fuente ÚNICA: la usan el asiento, la columna "Monto" de
 * la lista, los totales del período y el monto del cobro/pago.
 *
 * Regla del IVA:
 *   - Documento exento o de exportación → 0. Forzar 19% ahí inventaría un
 *     crédito fiscal inexistente.
 *   - Documento afecto con IVA > 0 → se respeta el declarado.
 *   - Documento afecto con IVA en 0 o vacío y neto > 0 → se deriva al 19%.
 *     Es dato faltante, no una venta sin IVA: los documentos que llegan del SII
 *     vienen con `monto_iva = 0` (1.175 de 1.176 ventas al 2026-07-29). Antes se
 *     respetaba ese cero y el asiento salía sin la línea de IVA débito, así que
 *     la lista mostraba $11.900 y el asiento cuadraba en $10.000.
 */
export const calcularMontos = (doc) => {
    const neto = Number(doc?.monto_neto) || 0;
    if (esExento(doc?.tipo_dte)) return { neto, iva: 0, total: neto };
    const ivaDeclarado = Number(doc?.monto_iva) || 0;
    const iva = ivaDeclarado > 0 ? ivaDeclarado : Math.round(neto * 0.19);
    return { neto, iva, total: neto + iva };
};

/**
 * Asiento contable de un documento.
 * Una nota de crédito revierte el documento original, así que invierte el
 * debe y el haber; una nota de débito lo aumenta y va en la misma dirección
 * que la factura.
 */
export const generarLineasAsiento = (doc, claseRaw) => {
    const clase = normalizarClase(claseRaw);
    const { neto, iva, total } = calcularMontos(doc);
    const reversa = esNotaCredito(doc?.tipo_dte);

    if (clase === 'compra') {
        const lineas = reversa
            ? [linea(CUENTAS.PROVEEDORES, total, 0), linea(CUENTAS.GASTOS, 0, neto)]
            : [linea(CUENTAS.GASTOS, neto, 0), linea(CUENTAS.PROVEEDORES, 0, total)];
        if (iva > 0) {
            const ivaLinea = reversa ? linea(CUENTAS.IVA_CREDITO, 0, iva) : linea(CUENTAS.IVA_CREDITO, iva, 0);
            lineas.splice(1, 0, ivaLinea);
        }
        return lineas;
    }

    if (clase === 'honorario') {
        return reversa
            ? [linea(CUENTAS.HONORARIOS_POR_PAGAR, total, 0), linea(CUENTAS.HONORARIOS, 0, total)]
            : [linea(CUENTAS.HONORARIOS, total, 0), linea(CUENTAS.HONORARIOS_POR_PAGAR, 0, total)];
    }

    // Venta
    const lineas = reversa
        ? [linea(CUENTAS.CLIENTES, 0, total), linea(CUENTAS.VENTAS, neto, 0)]
        : [linea(CUENTAS.CLIENTES, total, 0), linea(CUENTAS.VENTAS, 0, neto)];
    if (iva > 0) {
        lineas.push(reversa ? linea(CUENTAS.IVA_DEBITO, iva, 0) : linea(CUENTAS.IVA_DEBITO, 0, iva));
    }
    return lineas;
};

// Glosa del asiento. Para una nota debe decir a qué documento afecta.
export const construirGlosa = ({ clase, tipoDte, folio, razonSocial, rut, refTipoDte, refFolio }) => {
    const quien = (razonSocial || '').toUpperCase().trim() || cleanRut(rut || '');
    const etiqueta = esNota(tipoDte)
        ? (esNotaCredito(tipoDte) ? 'Nota Crédito' : 'Nota Débito')
        : (normalizarClase(clase) === 'compra' ? 'Compra'
           : normalizarClase(clase) === 'honorario' ? 'Honorario' : 'Venta');
    const referencia = esNota(tipoDte) && refFolio
        ? ` → afecta ${TIPO_DTE_LABEL[Number(refTipoDte)] || 'Documento'} #${refFolio}`
        : '';
    return `${etiqueta} Folio #${folio}${referencia}${quien ? ` — ${quien}` : ''}`;
};
