-- ROLLBACK de 2026-10-07_cuentas_bancarias.sql
-- Quita las cuentas y la columna cuenta_id de los movimientos (los movimientos
-- quedan, con su empresa y su banco como antes). Las credenciales guardadas se
-- pierden: habría que volver a ingresarlas.
DROP INDEX IF EXISTS mov_banc_cuenta_fecha_idx;
ALTER TABLE movimientos_bancarios DROP COLUMN IF EXISTS cuenta_id;
DROP TABLE IF EXISTS cuenta_bancaria;
