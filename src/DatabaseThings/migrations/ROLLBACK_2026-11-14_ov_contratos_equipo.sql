-- Deshace 2026-11-14_ov_contratos_equipo.sql. OJO: borra los datos de esas
-- columnas (origen, motivo, precio pactado, acuerdos especiales de los contratos
-- hechos por el equipo). Las solicitudes quedan, como si fueran de la landing.
BEGIN;
DROP INDEX IF EXISTS ov_solicitud_equipo_idx;
ALTER TABLE ov_solicitud
    DROP CONSTRAINT IF EXISTS ov_solicitud_origen_check,
    DROP CONSTRAINT IF EXISTS ov_solicitud_motivo_check,
    DROP CONSTRAINT IF EXISTS ov_solicitud_precio_neto_check,
    DROP COLUMN IF EXISTS origen,
    DROP COLUMN IF EXISTS motivo,
    DROP COLUMN IF EXISTS precio_neto,
    DROP COLUMN IF EXISTS acuerdos_especiales,
    DROP COLUMN IF EXISTS preparado_por;
COMMIT;
