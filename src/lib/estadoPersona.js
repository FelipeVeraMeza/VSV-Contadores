// ============================================================================
// ESTADO Y ETAPA COMERCIAL DE UNA PERSONA, SIEMPRE DE ACUERDO · 30-11-2026
// ----------------------------------------------------------------------------
// Una persona del CRM tiene dos campos que hablan de lo mismo:
//   · `estado`           → prospecto · activo (cliente) · inactivo · perdido
//   · `estado_comercial` → la etapa del embudo: … · Ganado · Perdido · En pausa
//
// Se editan en lugares distintos (el estado con «Cambiar estado», la etapa en la
// ficha), así que podían contradecirse: Eduardo y Daniel Tiznado quedaron
// «perdido» con etapa «Ganado» (tarea DATOS · Tiznado, 05-10-2026).
//
// LA REGLA: lo último que se decide arrastra al otro campo.
//   · Etapa «Ganado»  → el estado pasa a «activo» (se volvió cliente).
//   · Etapa «Perdido» → el estado pasa a «perdido».
//   · Estado «perdido» con etapa «Ganado» → la etapa pasa a «Perdido».
// Se eligió sincronizar en vez de rechazar: rechazar dejaba a la persona
// trabada, porque casi nunca se editan los dos campos en la misma pantalla.
// ============================================================================

const norm = (v) => String(v ?? '').trim().toLowerCase();

/**
 * Al cambiar la ETAPA comercial: el estado que debe quedar, o null si no cambia.
 * @param {string} etapaNueva  estado_comercial que se va a guardar
 * @param {string} estadoActual persona.estado
 */
export function estadoParaEtapa(etapaNueva, estadoActual) {
    const etapa = norm(etapaNueva);
    const estado = norm(estadoActual);
    if (etapa === 'ganado' && estado !== 'activo') return 'activo';
    if (etapa === 'perdido' && estado !== 'perdido') return 'perdido';
    return null;
}

/**
 * Al cambiar el ESTADO: la etapa que debe quedar, o null si no cambia.
 * @param {string} estadoNuevo  persona.estado que se va a guardar
 * @param {string} etapaActual  estado_comercial
 */
export function etapaParaEstado(estadoNuevo, etapaActual) {
    const estado = norm(estadoNuevo);
    const etapa = norm(etapaActual);
    if (estado === 'perdido' && etapa === 'ganado') return 'Perdido';
    return null;
}

/** ¿Estas dos cosas se contradicen? (para buscar casos viejos en la base) */
export function seContradicen(estado, etapa) {
    const e = norm(estado);
    const c = norm(etapa);
    return (e === 'perdido' && c === 'ganado') || (e === 'activo' && c === 'perdido');
}
