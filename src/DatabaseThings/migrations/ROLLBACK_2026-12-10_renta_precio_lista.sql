-- Deshace 2026-12-10_renta_precio_lista.sql (se pierden los precios de lista cargados).
BEGIN;
SET LOCAL lock_timeout = '3s';
ALTER TABLE renta_contrato DROP CONSTRAINT IF EXISTS renta_contrato_precio_base_check;
ALTER TABLE renta_contrato DROP COLUMN IF EXISTS precio_base;
COMMIT;
