// ============================================================================
// FILTRO DEL BUSCADOR DE CUENTAS (UX-02)
// ----------------------------------------------------------------------------
// Vive aparte del componente a propósito: acá está la regla de negocio —qué
// encuentra y qué no una búsqueda—, y así se puede probar sin montar un
// navegador. El componente solo pinta lo que esta función devuelve.
// ============================================================================

// El plan está cargado SIN tildes («EXPORTACIONES», no «EXPORTACIÓN»), pero la
// gente las escribe. Sin normalizar, buscar «exportación» no devuelve nada y
// parece que la cuenta no existiera.
export const normalizarTexto = (s) => String(s ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');

// Cada término se exige por separado, no la frase completa: así «vent ex»
// encuentra «VENTAS EXENTAS» y «fijo activo» encuentra «VENTAS ACTIVO FIJO»,
// sin obligar a escribir el nombre en el orden exacto en que está cargado.
//
// Se busca sobre descripción + código juntos para que quien ya se sabe el
// código lo siga pudiendo usar: el cambio agrega una forma de buscar, no
// reemplaza la que había.
export const filtrarCuentas = (cuentas, consulta) => {
    const lista = Array.isArray(cuentas) ? cuentas : [];
    const terminos = normalizarTexto(consulta).split(/\s+/).filter(Boolean);
    if (terminos.length === 0) return lista;

    return lista.filter((c) => {
        const heno = normalizarTexto(`${c?.descripcion ?? ''} ${c?.codigo ?? ''}`);
        return terminos.every((t) => heno.includes(t));
    });
};
