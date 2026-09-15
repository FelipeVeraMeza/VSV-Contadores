// src/lib/impagas.js
//
// Separar a quién SÍ corresponde reclamarle de a quién todavía no.
//
// POR QUÉ EXISTE ESTE ARCHIVO
// El 15-09-2026 salieron 35 correos de «factura impaga · servicio suspendido» y
// tres no correspondían: COMERCIALIZADORA ROVIRA ($416.500), ESMEC y DISEÑO E
// IMPRESIONES SKINPACK, las tres con factura que vence el 05-10. Se les dijo que
// se les suspendió el servicio por no pagar algo que todavía no vencía.
//
// La distinción ya existía en la pantalla, pero vivía dentro del componente y no
// se podía probar. Acá se puede.
//
// LAS TRES CANASTAS, Y POR QUÉ SON TRES Y NO DOS
//
//   VENCIDAS   · se pasó el plazo. Es a quienes corresponde reclamar.
//   POR VENCER · la factura existe y está impaga, pero aún está en plazo.
//                Cobrarle hoy es cobrar antes de tiempo.
//   SIN FECHA  · no se sabe cuándo vence.
//
// «Sin fecha» era antes parte de «por vencer», y eso es una afirmación que nadie
// puede sostener: no tener fecha de vencimiento NO es lo mismo que no haber
// vencido. Se separa para que se vea, porque una empresa sin fecha de
// vencimiento es un dato roto que hay que arreglar, no un cliente al día.
//
// Hoy son 0, así que el error está latente y no se ve. Aparecería el día que
// alguien cargue un cobro sin vencimiento.

/**
 * @param {Array<{vence_primera?: string|Date}>} impagas
 * @param {Date} [ahora] inyectable para poder probar con fechas fijas
 * @returns {{vencidas: Array, porVencer: Array, sinFecha: Array, todas: Array}}
 */
export const clasificarImpagas = (impagas = [], ahora = new Date()) => {
    const vencidas = [];
    const porVencer = [];
    const sinFecha = [];

    for (const i of impagas || []) {
        const crudo = i?.vence_primera;
        if (!crudo) { sinFecha.push(i); continue; }

        const vence = crudo instanceof Date ? crudo : new Date(crudo);
        // Una fecha que no se puede leer no se adivina: va a «sin fecha».
        if (Number.isNaN(vence.getTime())) { sinFecha.push(i); continue; }

        if (vence < ahora) vencidas.push(i);
        else porVencer.push(i);
    }

    return { vencidas, porVencer, sinFecha, todas: impagas || [] };
};

export default clasificarImpagas;
