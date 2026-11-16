-- Deshace 2026-11-16_ov_contrato_nuevo.sql (borra la descripción de la
-- operación y la marca «con poder» de las solicitudes).
BEGIN;
ALTER TABLE ov_solicitud DROP COLUMN IF EXISTS operacion, DROP COLUMN IF EXISTS con_poder;
COMMIT;
