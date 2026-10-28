-- Deshace 2026-10-28_cobro_por_plan.sql. Falla si un cliente quedó con dos
-- cobros sin emitir en el mismo mes (uno por plan): hay que resolverlos antes.
DROP INDEX IF EXISTS cobro_mensual_empresa_periodo_sin_folio_sin_plan_key;
CREATE UNIQUE INDEX IF NOT EXISTS cobro_mensual_empresa_periodo_sin_folio_key
    ON cobro_mensual (empresa_id, periodo)
    WHERE (folio IS NULL OR TRIM(folio) = '');
DROP INDEX IF EXISTS cobro_mensual_plan_periodo_sin_folio_key;
DROP INDEX IF EXISTS idx_cobro_mensual_empresa_plan;
ALTER TABLE cobro_mensual DROP COLUMN IF EXISTS empresa_plan_id;
