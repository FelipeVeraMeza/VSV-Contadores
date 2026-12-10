-- Deshace 2026-12-09_flow_tarjeta.sql.
-- OJO: borra las tarjetas inscritas (solo la referencia: las tarjetas viven en
-- Flow) y el historial de cargos. Los pagos ya hechos siguen en pago_flow; los
-- de origen 'tarjeta' pasan a 'manual' para que el CHECK anterior los acepte.
BEGIN;
SET LOCAL lock_timeout = '3s';
UPDATE pago_flow SET origen = 'manual' WHERE origen = 'tarjeta';
ALTER TABLE pago_flow DROP CONSTRAINT IF EXISTS pago_flow_origen_check;
ALTER TABLE pago_flow ADD CONSTRAINT pago_flow_origen_check
    CHECK (origen IN ('cobro', 'whatsapp', 'manual', 'historico', 'oficina_virtual', 'renta'));
DROP TABLE IF EXISTS cargo_corrida;
DROP TABLE IF EXISTS cargo_tarjeta;
DROP TABLE IF EXISTS flow_inscripcion;
DROP TABLE IF EXISTS flow_cliente;
COMMIT;
