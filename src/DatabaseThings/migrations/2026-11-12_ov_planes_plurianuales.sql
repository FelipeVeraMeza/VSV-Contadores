-- ============================================================================
-- OFICINA VIRTUAL · PLANES DE 3 Y 5 AÑOS · 12-11-2026
-- ----------------------------------------------------------------------------
-- La landing vende tres plazos con un solo pago anticipado (Matías, 12-11-2026):
--   anual   $45.000 + IVA   (12 meses)   plan «OFICINA VIRTUAL ONLINE»         anual
--   3 años  $105.000 + IVA  (36 meses)   plan «OFICINA VIRTUAL ONLINE 3 AÑOS»  trienal
--   5 años  $120.000 + IVA  (60 meses)   plan «OFICINA VIRTUAL ONLINE 5 AÑOS»  quinquenal
--
-- 1. ov_solicitud.plan_meses: cuántos meses compró. Las solicitudes que ya
--    existen son anuales (DEFAULT 12). Hasta que se aplique esta migración el
--    código deduce el plan por el monto (src/lib/ovSolicitud.js · planDeSolicitud).
-- 2. Las periodicidades «trienal» (36) y «quinquenal» (60): sin ellas el Cobro
--    del Mes le volvería a facturar al año a quien pagó 5 (planPeriodico.js).
-- 3. Los dos planes nuevos en el catálogo de V&O.
--
-- Se puede correr más de una vez. Deshacer: ROLLBACK_2026-11-12_ov_planes_plurianuales.sql
-- ============================================================================
BEGIN;

ALTER TABLE ov_solicitud
    ADD COLUMN IF NOT EXISTS plan_meses smallint NOT NULL DEFAULT 12;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ov_solicitud_plan_meses_check') THEN
        ALTER TABLE ov_solicitud ADD CONSTRAINT ov_solicitud_plan_meses_check CHECK (plan_meses IN (12, 36, 60));
    END IF;
END $$;

ALTER TABLE plan DROP CONSTRAINT IF EXISTS plan_periodicidad_check;
ALTER TABLE plan ADD CONSTRAINT plan_periodicidad_check
    CHECK (periodicidad IN ('mensual', 'bimensual', 'trimestral', 'cuatrimestral',
                            'semestral', 'anual', 'trienal', 'quinquenal', 'una_vez'));

INSERT INTO plan (nombre, precio_base, organizacion_id, periodicidad)
SELECT 'OFICINA VIRTUAL ONLINE 3 AÑOS', 105000, o.id, 'trienal'
  FROM organizacion o
 WHERE o.nombre = 'VOLLAIRE & OLIVOS SIMPLE PYME LTDA'
   AND NOT EXISTS (SELECT 1 FROM plan WHERE nombre = 'OFICINA VIRTUAL ONLINE 3 AÑOS');

INSERT INTO plan (nombre, precio_base, organizacion_id, periodicidad)
SELECT 'OFICINA VIRTUAL ONLINE 5 AÑOS', 120000, o.id, 'quinquenal'
  FROM organizacion o
 WHERE o.nombre = 'VOLLAIRE & OLIVOS SIMPLE PYME LTDA'
   AND NOT EXISTS (SELECT 1 FROM plan WHERE nombre = 'OFICINA VIRTUAL ONLINE 5 AÑOS');

COMMIT;
