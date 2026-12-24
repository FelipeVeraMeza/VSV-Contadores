-- Deshace 2026-12-23_tarjeta_autorizacion.sql.
-- OJO: borra las constancias de autorización y los pedidos de cobro guardados. Si
-- ya hay clientes con tarjeta registrada, respáldalos antes:
--   SELECT * FROM flow_inscripcion WHERE autorizacion_at IS NOT NULL;
--   SELECT * FROM cargo_solicitud;
BEGIN;
SET LOCAL lock_timeout = '3s';

ALTER TABLE cargo_tarjeta DROP CONSTRAINT IF EXISTS cargo_tarjeta_con_pedido_check;
DROP INDEX IF EXISTS uq_cargo_tarjeta_vuelta;
ALTER TABLE cargo_tarjeta DROP COLUMN IF EXISTS vuelta;
ALTER TABLE cargo_tarjeta DROP COLUMN IF EXISTS solicitud_id;
DROP TABLE IF EXISTS cargo_solicitud;

ALTER TABLE cargo_tarjeta DROP COLUMN IF EXISTS doble_avisado_at;
ALTER TABLE flow_inscripcion DROP CONSTRAINT IF EXISTS flow_inscripcion_tipo_check;
ALTER TABLE flow_inscripcion DROP COLUMN IF EXISTS autorizacion_at;
ALTER TABLE flow_inscripcion DROP COLUMN IF EXISTS autorizacion_agente;
ALTER TABLE flow_inscripcion DROP COLUMN IF EXISTS autorizacion_ip;
ALTER TABLE flow_inscripcion DROP COLUMN IF EXISTS autorizacion_texto;
ALTER TABLE flow_inscripcion DROP COLUMN IF EXISTS autorizacion_version;
ALTER TABLE flow_inscripcion DROP COLUMN IF EXISTS tipo;

COMMIT;
