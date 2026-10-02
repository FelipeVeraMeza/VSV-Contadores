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

// CUÁNTOS MINUTOS VA CHILE RESPECTO DE UTC en un instante dado (-180 o -240,
// según el horario de verano). Se calcula con Intl y no con getTimezoneOffset,
// que da el desfase de la máquina: en Railway es UTC y en el computador de
// desarrollo es Chile, y el mismo código daba horas distintas en cada lado.
export const desfaseChileMin = (instante = new Date()) => {
    const partes = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/Santiago', hourCycle: 'h23',
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit',
    }).formatToParts(instante).map(p => [p.type, p.value]));
    const comoUtc = Date.UTC(+partes.year, +partes.month - 1, +partes.day,
        +partes.hour, +partes.minute, +partes.second);
    return Math.round((comoUtc - Math.floor(instante.getTime() / 1000) * 1000) / 60000);
};

// EL INSTANTE de «AAAA-MM-DD a las hh:mm en Chile». `setHours(18)` sobre un
// Date fija las 18:00 de la zona del SERVIDOR: en Railway eso son las 14:00 o
// 15:00 de Chile. Devuelve null si el día no existe.
export const instanteChile = (dia, hh = 0, mm = 0) => {
    if (!esFechaValida(dia)) return null;
    const [y, m, d] = dia.split('-').map(Number);
    const comoUtc = Date.UTC(y, m - 1, d, hh, mm);
    let t = comoUtc - desfaseChileMin(new Date(comoUtc)) * 60000;
    // Si el cambio de hora cae justo entre medio, el segundo cálculo corrige.
    const otra = comoUtc - desfaseChileMin(new Date(t)) * 60000;
    if (otra !== t) t = otra;
    return new Date(t);
};

// UNA FECHA U HORA QUE LLEGA SIN ZONA ES HORA DE CHILE · 02-10-2026
// El <input type="datetime-local"> manda «2026-10-02T18:00», sin zona. La base
// corre en UTC y lo guardaba como las 18:00 UTC: en Chile, las 15:00 (o 14:00
// en invierno). Una tarea «para las 6» vencía a media tarde. Y «2026-10-02» a
// secas quedaba en la medianoche UTC, que en Chile es el día ANTERIOR a las
// 21:00: una tarea «para hoy» nacía vencida.
//
//   'AAAA-MM-DD'                → ese día a las 18:00 de Chile (fin de jornada,
//                                 mismo criterio que las plantillas)
//   'AAAA-MM-DDThh:mm[:ss]'     → esa hora en Chile
//   con zona ('…Z', '…-03:00')  → tal cual, ya dice qué instante es
// Devuelve el texto ISO, null si viene vacío, o el valor original si no se
// reconoce (para que la validación de siempre diga que no es fecha).
export const instanteDesdeTexto = (v, horaPorDefecto = 18) => {
    if (v === undefined || v === null || v === '') return null;
    if (typeof v !== 'string') return v;
    const t = v.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(t)) {
        const d = instanteChile(t, horaPorDefecto, 0);
        return d ? d.toISOString() : v;
    }
    const m = t.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?$/);
    if (m) {
        const d = instanteChile(m[1], Number(m[2]), Number(m[3]));
        if (!d) return v;
        return new Date(d.getTime() + Number(m[4] || 0) * 1000).toISOString();
    }
    return v;
};

// «AAAA-MM-DD» más n días, sin pasar por la zona horaria de la máquina.
export const sumarDias = (dia, n) => {
    const d = new Date(`${dia}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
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
