-- ============================================================================
-- OPERACIÓN RENTA · FORMULARIO DEL CLIENTE Y NOVEDADES · 04-12-2026
-- ----------------------------------------------------------------------------
--   renta_formulario  lo que el cliente respondió. Un envío por fila: si lo manda
--                     de nuevo se agrega otra versión y la anterior se conserva.
--   renta_evento      el historial de la renta de cada cliente: cuándo abrió el
--                     formulario, cuándo lo envió y las novedades del equipo.
-- Solo crea tablas nuevas. Se puede correr más de una vez.
-- Deshacer: ROLLBACK_2026-12-04_renta_formulario.sql
-- ============================================================================
BEGIN;
SET LOCAL lock_timeout = '3s';

CREATE TABLE IF NOT EXISTS renta_formulario (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organizacion_id  uuid REFERENCES organizacion(id) ON DELETE SET NULL,
    empresa_id       uuid NOT NULL REFERENCES empresa(id) ON DELETE CASCADE,
    anio_tributario  smallint NOT NULL,
    version          smallint NOT NULL DEFAULT 1,
    -- Las respuestas, sin ninguna clave.
    datos            jsonb NOT NULL,
    -- Las claves del SII que escribió el cliente, juntas y cifradas (utils/crypto.js).
    claves_encrypted text,
    revisado_at      timestamptz,
    revisado_por     varchar(120),
    created_at       timestamptz NOT NULL DEFAULT now(),
    UNIQUE (empresa_id, anio_tributario, version)
);
ALTER TABLE renta_formulario ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS renta_evento (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organizacion_id  uuid REFERENCES organizacion(id) ON DELETE SET NULL,
    empresa_id       uuid NOT NULL REFERENCES empresa(id) ON DELETE CASCADE,
    anio_tributario  smallint NOT NULL,
    tipo             varchar(12) NOT NULL CHECK (tipo IN ('apertura', 'envio', 'reenvio', 'revisado', 'novedad')),
    texto            text,
    usuario_id       uuid REFERENCES usuario(id) ON DELETE SET NULL,
    usuario_nombre   varchar(120),
    created_at       timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE renta_evento ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS idx_renta_evento_empresa ON renta_evento (empresa_id, anio_tributario, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_renta_evento_org ON renta_evento (organizacion_id, anio_tributario, created_at DESC);

COMMIT;
