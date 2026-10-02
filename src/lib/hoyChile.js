// ============================================================================
// HOY, EN CHILE · 30-09-2026
// ----------------------------------------------------------------------------
// `new Date().toISOString().slice(0, 10)` da la fecha en UTC: desde las 20 o
// 21 h de Chile (según el horario de verano) ya es «mañana», y el último día
// del mes ya es «el mes siguiente». Se usaba para la fecha por omisión de
// asientos, movimientos de caja y pagos, y para el mes de RRHH y de cobros.
//
// 'en-CA' es solo el formato (AAAA-MM-DD); la zona es la que manda.
// ============================================================================
export const hoyChile = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });

// AAAA-MM del mes en curso en Chile.
export const mesChile = () => hoyChile().slice(0, 7);

// ¿«AAAA-MM-DD» es un día que existe? «2026-13-45» tiene la forma pero no
// existe: pasaba las validaciones de forma y Postgres lo rechazaba con un 500.
export const esFechaValida = (texto) => {
    const t = String(texto ?? '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) return false;
    const d = new Date(`${t}T12:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === t;
};

// EL DÍA, PARA UNA COLUMNA `date` · 30-09-2026
// `new Date('2026-09-15')` es medianoche UTC; pg lo manda en hora de Chile
// (14-09, 21:00) y en una columna `date` quedaba guardado el 14. Pasaba en cada
// movimiento de caja y en cada comprobante contable: un pago del día 1
// quedaba en el mes anterior.
//
//   'AAAA-MM-DD'             → tal cual
//   instante a las 00:00 UTC → ese día (así guarda la fecha la sincronización
//                              con el SII: «solo fecha», ver DetalleDocumento)
//   cualquier otro instante  → el día en Chile
//   vacío                    → hoy en Chile
// Devuelve null si no es una fecha.
export const diaDe = (valor) => {
    if (valor === undefined || valor === null || valor === '') return hoyChile();
    if (typeof valor === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(valor)) return esFechaValida(valor) ? valor : null;
    const d = valor instanceof Date ? valor : new Date(valor);
    if (Number.isNaN(d.getTime())) return null;
    if (d.getUTCHours() === 0 && d.getUTCMinutes() === 0 && d.getUTCSeconds() === 0) return d.toISOString().slice(0, 10);
    return d.toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
};

// UNA HORA DE CHILE, COMO INSTANTE · 02-10-2026
// `d.setHours(18, 0, 0, 0)` fija las 18:00 del SERVIDOR: en Railway (UTC) eran
// las 14 o 15 h de Chile, y una tarea «para el fin de la jornada» vencía a
// media tarde. Chile está en UTC-3 o UTC-4 según el horario de verano: se
// prueba cada desfase y se queda con el que, visto en Chile, da ese día y hora.
export const instanteChile = (dia, hora = 0, minuto = 0) => {
    if (!esFechaValida(dia)) return null;
    const [a, m, d] = dia.split('-').map(Number);
    const fmt = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Santiago', year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    });
    for (const desfase of [3, 4, 2, 5]) {
        const t = new Date(Date.UTC(a, m - 1, d, hora + desfase, minuto));
        const p = Object.fromEntries(fmt.formatToParts(t).map(x => [x.type, x.value]));
        if (`${p.year}-${p.month}-${p.day}` === dia && Number(p.hour) === hora && Number(p.minute) === minuto) return t;
    }
    return new Date(Date.UTC(a, m - 1, d, hora + 4, minuto));
};

// 'AAAA-MM-DD' más (o menos) n días, sin pasar por la zona del servidor.
export const sumarDias = (dia, n) => {
    const [a, m, d] = String(dia).split('-').map(Number);
    return new Date(Date.UTC(a, m - 1, d + n)).toISOString().slice(0, 10);
};
