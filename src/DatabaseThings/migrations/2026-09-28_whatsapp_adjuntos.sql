-- ===================================================================================
-- 2026-09-28 · Fotos, documentos y audios que llegan por WhatsApp
-- ===================================================================================
-- POR QUÉ
-- El bot solo entendía texto: una foto de una boleta, un PDF o una nota de voz
-- quedaban como «[mensaje no de texto]» y el archivo se perdía. En una oficina
-- contable eso es buena parte de lo que mandan los clientes.
--
-- DÓNDE SE GUARDA
-- En la base (bytea), igual que `tarea_adjunto`: el disco de Railway se borra en
-- cada despliegue y no hay otro almacenamiento contratado.
--
-- LÍMITES (en el bot, whatsappBot.js): 10 MB por archivo y 300 MB en total. Los
-- videos no se guardan. Cuando un archivo no se guarda, la fila queda igual con
-- `contenido` NULL y `motivo_sin_archivo` explicando por qué: el chat muestra
-- que llegó algo aunque no se pueda abrir.
--
-- Idempotente: se puede correr de nuevo sin romper nada.
-- ===================================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS whatsapp_adjunto (
    id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    mensaje_id          uuid NOT NULL REFERENCES whatsapp_mensaje(id) ON DELETE CASCADE,
    conversacion_id     uuid NOT NULL REFERENCES whatsapp_conversacion(id) ON DELETE CASCADE,
    tipo                varchar(20) NOT NULL,      -- imagen | documento | audio | video
    nombre              varchar(255),
    mime                varchar(120),
    tamano              integer,
    contenido           bytea,                     -- NULL = no se guardó (ver motivo)
    motivo_sin_archivo  text,
    created_at          timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_whatsapp_adjunto_mensaje ON whatsapp_adjunto (mensaje_id);
CREATE INDEX IF NOT EXISTS idx_whatsapp_adjunto_conv ON whatsapp_adjunto (conversacion_id, created_at);

COMMIT;
