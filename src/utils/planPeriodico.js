// ============================================================================
// ¿LE TOCA COBRO DEL PLAN ESTE MES? · la regla de planTocaEnMes, en SQL
// ----------------------------------------------------------------------------
// Ver src/lib/periodicidades.js. Acá la misma regla, como condición para el
// WHERE del Cobro del Mes. Las tablas se referencian como `e` (empresa) y `p`
// (plan, por LEFT JOIN: puede venir NULL).
//
// LA PERIODICIDAD SE LEE CON to_jsonb(p) Y NO COMO p.periodicidad A PROPÓSITO:
// la columna llega con la migración 2026-10-07_plan_periodicidad.sql. Si el
// código se despliega antes que la migración, `p.periodicidad` haría fallar el
// Cobro del Mes entero; así, sin la columna, todo plan se lee como mensual
// —que es exactamente como se cobraba hasta hoy— y nada se rompe.
// ============================================================================
import { MESES_POR_PERIODICIDAD } from '../lib/periodicidades.js';

export const SQL_PERIODICIDAD_PLAN = `COALESCE(to_jsonb(p)->>'periodicidad', 'mensual')`;

const SQL_MESES = `(CASE ${SQL_PERIODICIDAD_PLAN} ${
    Object.entries(MESES_POR_PERIODICIDAD).map(([k, v]) => `WHEN '${k}' THEN ${v}`).join(' ')
} ELSE 1 END)`;

/** Condición SQL. `mes` es una expresión SQL de tipo date: el día 1 del mes que se cobra. */
export const sqlPlanTocaEnMes = (mes) => `(
    e.precio_mensual IS NOT NULL
    OR (${SQL_PERIODICIDAD_PLAN} <> 'una_vez' AND ${SQL_MESES} = 1)
    OR NOT EXISTS (
        SELECT 1 FROM cobro_mensual u
         WHERE u.empresa_id = e.id
           AND u.estado::text <> 'ANULADA'
           AND u.periodo < ${mes}
           AND (${SQL_PERIODICIDAD_PLAN} = 'una_vez'
                OR u.periodo > (${mes} - make_interval(months => ${SQL_MESES})))
    ))`;
