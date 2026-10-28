-- COBRO POR PLAN CONTRATADO · 28-10-2026
--
-- Pedido de Felipe: «si a un cliente no se le dio de baja el plan, se le debe
-- facturar igual. Hoy se da de baja el cliente completo, pero debería darse de
-- baja el plan que tiene contratado».
--
-- Hasta hoy el Cobro del Mes era UNO por cliente y mes, y «Sincronizar con CRM»
-- no le creaba la mensualidad a quien ya tuviera CUALQUIER cobro en el mes. En
-- octubre de 2026 eso dejó sin mensualidad a AMIL (dos facturas extra a
-- comienzos de mes) y a Inversiones AYE (su oficina virtual anual), en silencio.
--
-- Ahora cada cobro pertenece a un plan contratado (empresa_plan), y cada plan
-- vigente genera su cobro cuando le toca según su periodicidad. Un cobro sin
-- plan (empresa_plan_id NULL) es una factura puntual: no bloquea a ningún plan.
--
-- Compatible con el código anterior: la columna es opcional y el índice que se
-- reemplaza solo lo usaba la generación del mes, que pregunta con NOT EXISTS.
-- Idempotente.

ALTER TABLE cobro_mensual
    ADD COLUMN IF NOT EXISTS empresa_plan_id uuid REFERENCES empresa_plan(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_cobro_mensual_empresa_plan
    ON cobro_mensual (empresa_plan_id, periodo) WHERE empresa_plan_id IS NOT NULL;

-- Un solo cobro SIN EMITIR por plan y mes (dos planes del mismo cliente pueden
-- coincidir en un mes: GO mensual + oficina virtual anual).
CREATE UNIQUE INDEX IF NOT EXISTS cobro_mensual_plan_periodo_sin_folio_key
    ON cobro_mensual (empresa_plan_id, periodo)
    WHERE empresa_plan_id IS NOT NULL AND (folio IS NULL OR TRIM(folio) = '');

-- La regla vieja (uno sin emitir por cliente y mes) queda solo para los cobros
-- sin plan.
DROP INDEX IF EXISTS cobro_mensual_empresa_periodo_sin_folio_key;
CREATE UNIQUE INDEX IF NOT EXISTS cobro_mensual_empresa_periodo_sin_folio_sin_plan_key
    ON cobro_mensual (empresa_id, periodo)
    WHERE empresa_plan_id IS NULL AND (folio IS NULL OR TRIM(folio) = '');

COMMENT ON COLUMN cobro_mensual.empresa_plan_id IS
    'Plan contratado que cobra este cobro. NULL = factura puntual (no es de ningún plan).';
