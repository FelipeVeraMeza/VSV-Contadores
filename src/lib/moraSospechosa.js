// src/lib/moraSospechosa.js
//
// Separar al moroso del pago que nadie registró.
//
// POR QUÉ EXISTE
// El 15-09-2026 salieron 35 avisos de «factura impaga · servicio suspendido».
// Tres eran de clientes en plazo (eso era un bug, ya arreglado). Pero de los 31
// restantes, DIECIOCHO eran de clientes con 6 a 9 meses pagados sin fallar una
// sola vez, y era el primer impago de cada uno. Dos se confirmaron pagados ese
// mismo día, una hora después de recibir el aviso.
//
// El dato que lo delata no es de un cliente, es del conjunto: la tasa de cobro
// del estudio va entre 87% y 97% todos los meses, y agosto marcaba 70%. Eso no
// es que 25 clientes dejaran de pagar el mismo mes — es que los pagos de agosto
// no se terminaron de registrar.
//
// La causa de fondo es que los movimientos bancarios cargados llegan hasta mayo:
// sin cartola, marcar quién pagó es a mano, y se quedó atrás.
//
// QUÉ HACE ESTO, Y QUÉ NO
// NO afirma que el cliente pagó. Eso no lo puede saber nadie sin mirar el banco.
// Lo que hace es ORDENAR la revisión: con 24 impagos en pantalla y sin ninguna
// pista, se revisan al azar o no se revisan. Con esto, los que tienen historial
// impecable van primero, que es donde está la plata que ya entró.
//
// EL UMBRAL, Y POR QUÉ SEIS
// Seis meses es medio año de comportamiento sostenido: suficiente para que un
// impago aislado sea la excepción y no la tendencia. Con tres o cuatro todavía
// puede ser un cliente nuevo que simplemente dejó de pagar. Es un criterio, no
// una ley: si el negocio prefiere otro número, se cambia acá y en un solo lugar.

/** Cuántos meses pagados seguidos hacen que un impago aislado sea sospechoso. */
export const MESES_PARA_SOSPECHAR = 6;

/**
 * @param {{pagosPrevios?: number, impagosPrevios?: number}} cobro
 * @returns {boolean} true si este impago desentona con el historial del cliente
 */
export const esMoraSospechosa = (cobro) => {
    const pagados = Number(cobro?.pagosPrevios) || 0;
    const impagos = Number(cobro?.impagosPrevios) || 0;
    // Un solo impago en toda la historia: es el que estamos mirando. Dos o más
    // ya es una pauta, y entonces la deuda es creíble.
    return pagados >= MESES_PARA_SOSPECHAR && impagos === 1;
};

/**
 * El texto que explica la sospecha. Se devuelve armado para que la pantalla no
 * tenga que redactarlo y para que diga siempre lo mismo en todos lados.
 */
export const motivoMoraSospechosa = (cobro) => {
    if (!esMoraSospechosa(cobro)) return null;
    const n = Number(cobro?.pagosPrevios) || 0;
    return `Pagó ${n} meses sin fallar y este es su primer impago — revisa si el pago quedó sin registrar`;
};

export default esMoraSospechosa;
