// =====================================================================
// CUÁNDO UN PROSPECTO ESTÁ «ATRASADO»
// ---------------------------------------------------------------------
// Una sola regla para las tres cosas que la usan en Prospectos: el número del
// botón «Atrasados», el filtro que ese botón aplica y el color de la fecha en
// la fila.
//
// Antes eran dos reglas distintas. La fila decía (bien) que un perdido o un
// inactivo no está atrasado —no se le sigue—, pero el contador contaba a
// cualquiera con la fecha vencida. Medido el 05-10-2026: el botón decía 129 y
// los 129 eran PERDIDOS; atrasados de verdad había 0. Y como el filtro se
// combinaba con «Activo», la lista quedaba vacía sin decir por qué.
//
// Además se compara por DÍA, no por instante: `proximo_contacto` llega como
// "2026-10-05T00:00:00.000Z", que en Chile es el 4 a las 20:00. Comparado con
// `new Date()`, un contacto agendado para hoy ya salía como atrasado.
// =====================================================================

// El día tal cual viene, rearmado en horario local (ver arriba).
export const soloFecha = (valor) => {
    if (!valor) return null;
    const m = String(valor).match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return new Date(+m[1], +m[2] - 1, +m[3]);
    const d = new Date(valor);
    return isNaN(d) ? null : d;
};

// Días que faltan. Negativo = ya se pasó la fecha.
export const diasHasta = (d, hoy = new Date()) => {
    const h = new Date(hoy);
    h.setHours(0, 0, 0, 0);
    return Math.round((d.getTime() - h.getTime()) / 86400000);
};

// A quién se le sigue. Un perdido o un inactivo no está en carrera.
export const enCarrera = (estado) => estado === 'prospecto' || estado === 'activo';

export const estaAtrasado = (persona, hoy = new Date()) => {
    if (!persona || !enCarrera(persona.estado)) return false;
    const d = soloFecha(persona.proximoContacto);
    return !!d && diasHasta(d, hoy) < 0;
};
