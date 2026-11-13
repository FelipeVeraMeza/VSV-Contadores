-- Deshace 2026-11-12_ov_planes_plurianuales.sql.
-- OJO: si ya se vendió un plan de 3 o 5 años, borrar su plan del catálogo deja
-- a esa empresa sin plan, y quitar la columna hace que el código deduzca el plan
-- por el monto. Revisar antes de correrlo.
BEGIN;

DELETE FROM plan
 WHERE nombre IN ('OFICINA VIRTUAL ONLINE 3 AÑOS', 'OFICINA VIRTUAL ONLINE 5 AÑOS')
   AND NOT EXISTS (SELECT 1 FROM empresa e WHERE e.plan_id = plan.id);

ALTER TABLE plan DROP CONSTRAINT IF EXISTS plan_periodicidad_check;
ALTER TABLE plan ADD CONSTRAINT plan_periodicidad_check
    CHECK (periodicidad IN ('mensual', 'bimensual', 'trimestral', 'cuatrimestral',
                            'semestral', 'anual', 'trienal', 'quinquenal', 'una_vez'));

ALTER TABLE ov_solicitud DROP CONSTRAINT IF EXISTS ov_solicitud_plan_meses_check;
ALTER TABLE ov_solicitud DROP COLUMN IF EXISTS plan_meses;

COMMIT;
