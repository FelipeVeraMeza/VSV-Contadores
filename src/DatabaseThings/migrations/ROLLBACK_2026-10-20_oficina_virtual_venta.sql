-- Deshace 2026-10-20_oficina_virtual_venta.sql.
-- OJO: borra los expedientes de la oficina virtual, sus contratos (también los
-- aceptados y firmados), los anexos subidos, los textos editados y las
-- conversaciones del chatbot. Antes de correrlo en producción, respalda
-- ov_documento y ov_anexo.
--
-- Los pagos de Flow con origen 'oficina_virtual' NO se borran: pasan a
-- 'manual' para que el CHECK original los acepte. Las empresas, personas,
-- cobros y tareas creados por el módulo se quedan (son del CRM).
-- El plan «OFICINA VIRTUAL ONLINE» se borra solo si ninguna empresa lo usa.
DROP TABLE IF EXISTS ov_chat_mensaje;
DROP TABLE IF EXISTS ov_chat;
DROP TABLE IF EXISTS ov_visita;
DROP TABLE IF EXISTS ov_contenido;
DROP TABLE IF EXISTS ov_anexo;
DROP TABLE IF EXISTS ov_evento;
DROP TABLE IF EXISTS ov_documento;
DROP TABLE IF EXISTS ov_solicitud;
DROP SEQUENCE IF EXISTS ov_solicitud_numero_seq;
DROP FUNCTION IF EXISTS ov_documento_inmutable();
DROP FUNCTION IF EXISTS ov_tocar_updated_at();

UPDATE pago_flow SET origen = 'manual' WHERE origen = 'oficina_virtual';
ALTER TABLE pago_flow DROP CONSTRAINT IF EXISTS pago_flow_origen_check;
ALTER TABLE pago_flow ADD CONSTRAINT pago_flow_origen_check
    CHECK (origen IN ('cobro', 'whatsapp', 'manual', 'historico'));
ALTER TABLE pago_flow ALTER COLUMN origen TYPE varchar(12);

DELETE FROM plan p
 WHERE p.nombre = 'OFICINA VIRTUAL ONLINE'
   AND NOT EXISTS (SELECT 1 FROM empresa e WHERE e.plan_id = p.id);
