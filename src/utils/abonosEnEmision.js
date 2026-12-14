// ABONOS DE LA CARTOLA QUE SE ESTÁN USANDO AL EMITIR · 11-12-2026
// ----------------------------------------------------------------------------
// Facturación › Factura Única › «El cliente ya pagó» puede elegir el abono de
// la cartola con que pagó el cliente. Entre revisar el abono y ligarlo pasa
// todo lo que tarda el robot en el SII (hasta minutos): si dos personas eligen
// el MISMO abono para dos facturas a la vez, las dos pasarían la revisión y la
// segunda quedaría pagada sin conciliar. Esta reserva en memoria cierra esa
// ventana dentro del mismo servidor (Railway corre uno solo).
//
// La protección de fondo sigue siendo el FOR UPDATE de `aprobar` (pagosFlow.js):
// si otro camino (Bancos, Cobro del Mes, la auto-aprobación) liga el abono
// mientras tanto, la factura queda pagada sin conciliar y se avisa.
//
// Tomar y revisar van SIN await entre medio: JavaScript no intercala otra
// petición entre dos líneas síncronas, así que nadie más entra en ese hueco.
const enUso = new Set();

/** Reserva el abono. Devuelve false si otra emisión ya lo tiene. */
export const tomarAbono = (id) => {
    const k = String(id || '').toLowerCase();
    if (!k || enUso.has(k)) return false;
    enUso.add(k);
    return true;
};

export const soltarAbono = (id) => { enUso.delete(String(id || '').toLowerCase()); };

export const abonoEnEmision = (id) => enUso.has(String(id || '').toLowerCase());
