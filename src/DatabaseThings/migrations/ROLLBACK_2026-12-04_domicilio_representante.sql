-- Deshace 2026-12-04_domicilio_representante.sql (borra los domicilios cargados).
BEGIN;
SET LOCAL lock_timeout = '3s';
ALTER TABLE empresa DROP COLUMN IF EXISTS direccion_rep, DROP COLUMN IF EXISTS comuna_rep;
COMMIT;
