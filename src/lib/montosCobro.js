// src/lib/montosCobro.js
//
// Neto, IVA y total de un cobro — y cuánto falta por cobrar.
//
// POR QUÉ EXISTE
// «Agregar a cobros del mes: monto de IVA y total IVA incluido, agregar un monto
// de pago parcial que se pueda ingresar manual, agregar un mostrador que diga de
// lo facturado cuánto ya se pagó y cuánto falta por pagar» (Víctor, 15-09-2026).
//
// Las tres cosas dependen del mismo número y hay que calcularlo en un solo lugar:
// la pantalla lo muestra, el resumen del mes lo suma en SQL y las pruebas lo
// comprueban. Copiado en tres partes, se corrige en una y se olvida en las otras.
//
// LA COLUMNA GUARDA NETO
// `cobro_mensual.monto_esperado` sale del precio del plan, que es neto, y
// `vincularFolios` escribe `monto_neto` del documento. El cliente, en cambio,
// transfiere el TOTAL CON IVA: por eso el pago parcial se lleva contra el bruto y
// no contra el neto. Confundirlos hace que una factura de $50.000 se dé por
// pagada con $50.000 cuando el cliente debía $59.500.
//
// EL 19% NO ES UNA SUPOSICIÓN
// Comprobado el 17-09-2026 contra los documentos ya emitidos:
// `round(neto × 0,19)` calza en 1.174 de 1.174 facturas afectas, y el total
// declarado es neto + IVA en las 1.174. Se usa `round`, no `floor`: con floor
// solo calzaban 1.040.
//
// LAS EXENTAS NO LLEVAN IVA
// Tipos 34 y 41. Para ellas bruto == neto. Aplicarles 19% le inventaría al
// cliente una deuda que su factura no dice.

export const TASA_IVA = 0.19;

// Tipos de DTE sin IVA: factura exenta (34) y factura de compra exenta (41).
const EXENTOS = [34, 41];

export const esExento = (tipoDte) => EXENTOS.includes(Number(tipoDte));

/** IVA de un neto, según el tipo de documento. Exenta → 0. */
export const ivaDe = (neto, tipoDte) =>
    esExento(tipoDte) ? 0 : Math.round((Number(neto) || 0) * TASA_IVA);

/**
 * El neto que de verdad hay que cobrar.
 *
 * Mientras no se emite, manda lo pactado (`montoEsperado`). Una vez emitida,
 * manda lo que dice la factura menos lo devuelto por notas de crédito: si se
 * facturó $50.000 y se anularon $20.000, lo cobrable son $30.000, no $50.000.
 */
export const netoCobrable = ({ montoEsperado = 0, montoFacturado = null, montoAnulado = 0 } = {}) => {
    const facturado = montoFacturado === null || montoFacturado === undefined
        ? null : Number(montoFacturado) || 0;
    if (facturado === null) return Number(montoEsperado) || 0;
    return Math.max(0, facturado - (Number(montoAnulado) || 0));
};

/**
 * Neto, IVA y total de un cobro. `tipoDte` decide si lleva IVA; cuando todavía
 * no hay documento emitido se asume afecta (33), que es lo que emite el ciclo.
 */
export const montosDeCobro = (cobro = {}) => {
    const neto = netoCobrable(cobro);
    const iva = ivaDe(neto, cobro.tipoDte ?? cobro.tipo_dte ?? 33);
    return { neto, iva, bruto: neto + iva };
};

/**
 * Cuánto se pagó y cuánto falta, en pesos de verdad (con IVA).
 *
 * UNA COBRADA A MANO SE DA POR PAGADA ENTERA. Los 883 cobros que ya están en
 * PAGADA no tienen abonos cargados —el pago parcial no existía— y decir que
 * deben todo sería una deuda inventada de golpe. El estado manda; los abonos
 * solo cuentan mientras el cobro sigue abierto.
 *
 * Una ANULADA no debe nada: su factura se dio de baja con nota de crédito.
 */
export const saldoDeCobro = (cobro = {}) => {
    const { neto, iva, bruto } = montosDeCobro(cobro);
    const estado = cobro.estado;
    const abonado = Math.max(0, Number(cobro.montoPagado ?? cobro.monto_pagado ?? 0) || 0);

    if (estado === 'ANULADA') {
        return { neto, iva, bruto, pagado: 0, falta: 0, cubierto: true, abonado };
    }
    if (estado === 'PAGADA' || estado === 'PENDIENTE_RECIBO') {
        return { neto, iva, bruto, pagado: bruto, falta: 0, cubierto: true, abonado };
    }
    const pagado = Math.min(abonado, bruto);
    return {
        neto, iva, bruto, pagado,
        falta: Math.max(0, bruto - abonado),
        cubierto: abonado >= bruto && bruto > 0,
        abonado,
    };
};

/** Formato de pesos chilenos, el mismo que usa el resto del módulo. */
// El signo va antes del $: «-$5.000», no «$-5.000» (notas de crédito, saldos).
export const clp = (n) => {
    const v = Number(n || 0);
    return `${v < 0 ? '-' : ''}$${Math.abs(v).toLocaleString('es-CL')}`;
};
