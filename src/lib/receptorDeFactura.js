// ============================================================================
// A QUIÉN SE LE FACTURÓ · 30-11-2026
// ----------------------------------------------------------------------------
// El correo de una factura se busca en la ficha del cliente cuando el PDF no
// lo trae. Esa búsqueda usaba solo `datos.rut`, pero el Facturador guarda el
// RUT del receptor en dos partes (`rutReceptor` + `dvReceptor`) y además el
// `empresa_id`. Con `rut` vacío, la 1717 (Sánchez y Lepin) y la 1722 (Bosque y
// Tierra) quedaron en «El cliente no tiene correo cargado» con la ficha llena,
// y el botón «Enviar» del registro volvía a fallar igual.
// ============================================================================

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * El RUT del receptor en el formato con que se calcula `rut_hash`
 * («78292389-7», sin puntos, DV en mayúscula), o '' si no hay cómo armarlo.
 */
export function rutDelReceptor(datos = {}) {
    const limpio = (s) => String(s ?? '').toUpperCase().replace(/[^0-9K]/g, '');
    const completo = limpio(datos.rut);
    if (completo.length >= 2) return `${completo.slice(0, -1)}-${completo.slice(-1)}`;
    const cuerpo = limpio(datos.rutReceptor).replace(/K/g, '');
    const dv = limpio(datos.dvReceptor);
    if (cuerpo && dv.length === 1) return `${cuerpo}-${dv}`;
    return '';
}

/** El id de la empresa facturada, si viene y es un uuid válido. */
export function empresaDelReceptor(datos = {}) {
    const id = String(datos.empresa_id ?? datos.empresaId ?? '').trim();
    return UUID.test(id) ? id : null;
}
