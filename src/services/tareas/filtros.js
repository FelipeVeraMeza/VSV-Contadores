// ============================================================================
// TAREAS · los trozos de SQL de la lista, del resumen y del tablero · 23-12-2026
// ----------------------------------------------------------------------------
// Inicio cuenta y la lista muestra. Si cada uno escribe su condición, la
// tarjeta dice 5 y al entrar hay 3. Los dos usan estas.
// Convención: el alias de la tabla siempre es `t`.
// ============================================================================
import { ESTADOS_ABIERTOS, FOCOS, DIAS_PROXIMAS, DIAS_RECIENTES, DIAS_QUIETA } from '../../lib/tareas.js';

const HOY = `(now() AT TIME ZONE 'America/Santiago')::date`;
const DIA_VENCE = `(t.vence_at AT TIME ZONE 'America/Santiago')::date`;
export const ABIERTA = `t.estado IN (${ESTADOS_ABIERTOS.map((e) => `'${e}'`).join(', ')})`;
// Un comentario también es movimiento: hay tareas que avanzan solo conversando.
const ULTIMO_MOVIMIENTO = `GREATEST(t.updated_at, (SELECT max(mc.created_at) FROM tarea_comentario mc WHERE mc.tarea_id = t.id))`;

/** Condición de un foco, o null si no existe. `iUsuario` es el índice de $n con el usuario. */
export const condicionFoco = (foco, iUsuario = null) => {
    switch (Object.hasOwn(FOCOS, foco || '') ? foco : null) {
        case 'atrasadas':       return `(${ABIERTA} AND ${DIA_VENCE} < ${HOY})`;
        case 'hoy':             return `(${ABIERTA} AND ${DIA_VENCE} = ${HOY})`;
        case 'proximas':        return `(${ABIERTA} AND ${DIA_VENCE} > ${HOY} AND ${DIA_VENCE} <= ${HOY} + ${DIAS_PROXIMAS})`;
        case 'criticas':        return `(${ABIERTA} AND t.prioridad = 'critica')`;
        case 'sin_fecha':       return `(${ABIERTA} AND t.vence_at IS NULL)`;
        case 'sin_responsable': return `(${ABIERTA} AND t.responsable_id IS NULL)`;
        case 'quietas':         return `(${ABIERTA} AND ${ULTIMO_MOVIMIENTO} < now() - interval '${DIAS_QUIETA} days')`;
        case 'madre_cerrada':   return `(${ABIERTA} AND EXISTS (SELECT 1 FROM tarea mm WHERE mm.id = t.parent_id AND mm.estado IN ('completada', 'cancelada')))`;
        case 'recientes':       return `(t.estado = 'completada' AND t.completed_at >= now() - interval '${DIAS_RECIENTES} days')`;
        case 'creadas':         return iUsuario ? `t.creado_por = $${iUsuario}` : null;
        default:                return null;
    }
};

// EL ÁRBOL SIN LO CERRADO. No basta con pedir las abiertas: una madre cerrada con
// hijas abiertas no vendría y las hijas quedarían colgando de nada. Se traen las
// abiertas y también toda madre o abuela que tenga algo abierto debajo.
export const RAMA_ABIERTA = `(${ABIERTA} OR EXISTS (
    SELECT 1 FROM tarea h1 WHERE h1.parent_id = t.id AND h1.archivada_at IS NULL AND (
        ${ABIERTA.replaceAll('t.', 'h1.')}
        OR EXISTS (SELECT 1 FROM tarea h2 WHERE h2.parent_id = h1.id AND h2.archivada_at IS NULL AND ${ABIERTA.replaceAll('t.', 'h2.')}))))`;

// EL AVANCE NO CUENTA LAS CANCELADAS. Lo que se decidió no hacer no es trabajo
// pendiente: con ellas en el total, una madre se quedaba en «6/11» para siempre.
export const CONTADORES_HIJAS = `
    (SELECT COUNT(*)::int FROM tarea st WHERE st.parent_id = t.id AND st.archivada_at IS NULL AND st.estado <> 'cancelada') AS subtareas_total,
    (SELECT COUNT(*)::int FROM tarea st WHERE st.parent_id = t.id AND st.archivada_at IS NULL AND st.estado = 'completada') AS subtareas_hechas,
    (SELECT COUNT(*)::int FROM tarea st WHERE st.parent_id = t.id AND st.archivada_at IS NULL AND ${ABIERTA.replaceAll('t.', 'st.')}
        AND ${DIA_VENCE.replaceAll('t.', 'st.')} < ${HOY}) AS subtareas_atrasadas`;

const URGENCIA = `CASE t.prioridad WHEN 'critica' THEN 0 WHEN 'alta' THEN 1 WHEN 'media' THEN 2 ELSE 3 END`;
const FINAL = `t.created_at DESC, t.id`;
/** El ORDER BY pedido, o null para dejar el normal. Lista cerrada: nada del pedido llega al SQL. */
export const ordenPedido = (orden) => (Object.hasOwn(ORDENES_SQL, orden || '') ? ORDENES_SQL[orden] : null);
const ORDENES_SQL = {
    vence:       `t.vence_at ASC NULLS LAST, ${URGENCIA}, ${FINAL}`,
    prioridad:   `${URGENCIA}, t.vence_at ASC NULLS LAST, ${FINAL}`,
    actualizada: `t.updated_at DESC NULLS LAST, ${FINAL}`,
    quieta:      `t.updated_at ASC NULLS FIRST, ${FINAL}`,
    creada:      `t.created_at DESC, t.id`,
    antigua:     `t.created_at ASC, t.id`,
    titulo:      `lower(t.titulo) ASC, t.id`,
    responsable: `u.nombre ASC NULLS LAST, t.vence_at ASC NULLS LAST, ${FINAL}`,
    cerrada:     `t.completed_at DESC NULLS LAST, t.updated_at DESC, t.id`,
};
