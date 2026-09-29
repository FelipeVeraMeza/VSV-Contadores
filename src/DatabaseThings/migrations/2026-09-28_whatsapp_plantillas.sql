-- ===================================================================================
-- 2026-09-28 · Plantillas de WhatsApp editables
-- ===================================================================================
-- POR QUÉ
-- El panel de WhatsApp traía cuatro plantillas escritas en el código
-- (WhatsappPanel.jsx). Cambiar una coma exigía un programador y un despliegue.
-- Ahora viven en la base, por organización, y las edita el equipo desde el panel.
--
-- QUÉ GUARDA
-- El contenido CON las marcas sin resolver ({nombre}, {empresa}): se reemplazan
-- al usarla, con los datos del contacto de ese momento.
--
-- Borrar = desactivar (activo = false). Si se borraran de verdad, al quedar la
-- organización en cero se volverían a sembrar las cuatro iniciales.
--
-- Idempotente: se puede correr de nuevo sin romper nada.
-- ===================================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS whatsapp_plantilla (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organizacion_id  uuid REFERENCES organizacion(id) ON DELETE CASCADE,
    nombre           varchar(120) NOT NULL,
    contenido        text NOT NULL,
    orden            integer NOT NULL DEFAULT 0,
    activo           boolean NOT NULL DEFAULT true,
    created_at       timestamptz NOT NULL DEFAULT now(),
    updated_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_whatsapp_plantilla_org
    ON whatsapp_plantilla (organizacion_id) WHERE activo;

COMMIT;
