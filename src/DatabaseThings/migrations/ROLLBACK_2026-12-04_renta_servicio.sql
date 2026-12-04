-- Deshace 2026-12-04_renta_servicio.sql.
-- ANTES de correrlo: los pagos de Flow con origen 'renta' quedan como 'manual'
-- (se conservan, solo pierden la etiqueta) y los formularios de externas SIN
-- ficha se BORRAN (no caben en la tabla sin empresa). Respaldar si hay alguno:
--   SELECT * FROM renta_formulario WHERE empresa_id IS NULL;
BEGIN;
SET LOCAL lock_timeout = '3s';

DROP TABLE IF EXISTS renta_contrato;

UPDATE pago_flow SET origen = 'manual' WHERE origen = 'renta';
ALTER TABLE pago_flow DROP CONSTRAINT IF EXISTS pago_flow_origen_check;
ALTER TABLE pago_flow ADD CONSTRAINT pago_flow_origen_check
    CHECK (origen IN ('cobro', 'whatsapp', 'manual', 'historico', 'oficina_virtual'));

DELETE FROM renta_evento WHERE tipo IN ('servicio', 'pago', 'factura', 'recordatorio');
ALTER TABLE renta_evento DROP CONSTRAINT IF EXISTS renta_evento_tipo_check;
ALTER TABLE renta_evento ADD CONSTRAINT renta_evento_tipo_check
    CHECK (tipo IN ('apertura', 'envio', 'reenvio', 'revisado', 'novedad'));

DELETE FROM renta_formulario WHERE empresa_id IS NULL;
DROP INDEX IF EXISTS uq_renta_formulario_externa;
DROP INDEX IF EXISTS idx_renta_formulario_rut;
ALTER TABLE renta_formulario DROP CONSTRAINT IF EXISTS renta_formulario_empresa_o_rut;
ALTER TABLE renta_formulario DROP COLUMN IF EXISTS alta_por;
ALTER TABLE renta_formulario DROP COLUMN IF EXISTS alta_at;
ALTER TABLE renta_formulario DROP COLUMN IF EXISTS alta_estado;
ALTER TABLE renta_formulario DROP COLUMN IF EXISTS razon_social;
ALTER TABLE renta_formulario DROP COLUMN IF EXISTS rut_encrypted;
ALTER TABLE renta_formulario DROP COLUMN IF EXISTS rut_hash;
ALTER TABLE renta_formulario ALTER COLUMN empresa_id SET NOT NULL;

COMMIT;
