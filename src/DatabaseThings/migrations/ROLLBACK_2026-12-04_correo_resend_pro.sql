-- Deshace 2026-12-04_correo_resend_pro.sql
-- OJO: borra el historial de entregas, aperturas y rebotes, y las respuestas
-- que llegaron por Resend. Los correos sueltos (sin campaña) se BORRAN, porque
-- campana_id vuelve a ser obligatorio.
BEGIN;

DELETE FROM correo_recibido WHERE origen = 'resend';
ALTER TABLE correo_recibido
    DROP COLUMN IF EXISTS es_automatica,
    DROP COLUMN IF EXISTS envio_id,
    DROP COLUMN IF EXISTS proveedor_id,
    DROP COLUMN IF EXISTS origen;
DROP INDEX IF EXISTS ux_correo_recibido_proveedor;

DROP TABLE IF EXISTS correo_invalido;
DROP TABLE IF EXISTS correo_evento;

UPDATE correo_campana SET estado = 'detenida' WHERE estado IN ('programada','cancelada');
ALTER TABLE correo_campana DROP CONSTRAINT IF EXISTS correo_campana_estado_valido;
ALTER TABLE correo_campana ADD CONSTRAINT correo_campana_estado_valido CHECK (
    estado IN ('pendiente','enviando','terminada','detenida','fallida'));
ALTER TABLE correo_campana
    DROP COLUMN IF EXISTS alerta_rebotes_at,
    DROP COLUMN IF EXISTS programada_para;

DELETE FROM correo_envio WHERE campana_id IS NULL;
UPDATE correo_envio SET estado = 'omitido' WHERE estado IN ('programado','cancelado');
ALTER TABLE correo_envio DROP CONSTRAINT IF EXISTS correo_envio_entrega_valida;
ALTER TABLE correo_envio DROP CONSTRAINT IF EXISTS correo_envio_estado_valido;
ALTER TABLE correo_envio ADD CONSTRAINT correo_envio_estado_valido CHECK (
    estado IN ('pendiente','enviado','fallido','omitido','rebotado'));
DROP INDEX IF EXISTS ix_correo_envio_proveedor;
DROP INDEX IF EXISTS ix_correo_envio_cobro;
DROP INDEX IF EXISTS ix_correo_envio_mes;
ALTER TABLE correo_envio
    DROP COLUMN IF EXISTS reintento_de,
    DROP COLUMN IF EXISTS folio,
    DROP COLUMN IF EXISTS cobro_id,
    DROP COLUMN IF EXISTS programado_para,
    DROP COLUMN IF EXISTS ultimo_evento_at,
    DROP COLUMN IF EXISTS clic_pago_at,
    DROP COLUMN IF EXISTS clics,
    DROP COLUMN IF EXISTS clic_at,
    DROP COLUMN IF EXISTS aperturas,
    DROP COLUMN IF EXISTS abierto_at,
    DROP COLUMN IF EXISTS spam_at,
    DROP COLUMN IF EXISTS rebote_detalle,
    DROP COLUMN IF EXISTS rebote_tipo,
    DROP COLUMN IF EXISTS rebotado_at,
    DROP COLUMN IF EXISTS demorado_at,
    DROP COLUMN IF EXISTS entregado_at,
    DROP COLUMN IF EXISTS estado_entrega,
    DROP COLUMN IF EXISTS tipo;
ALTER TABLE correo_envio ALTER COLUMN campana_id SET NOT NULL;

COMMIT;
