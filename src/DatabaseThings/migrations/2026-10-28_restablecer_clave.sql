-- ============================================================================
-- RESTABLECER LA CLAVE POR CORREO · 28-10-2026
-- ----------------------------------------------------------------------------
-- «¿Olvidaste tu clave?» manda un enlace de un solo uso al correo que la cuenta
-- YA tenía registrado. Se guarda el hash del token, nunca el token: quien lea
-- esta tabla no puede usar los enlaces vigentes.
--
-- Un enlace vale 30 minutos y una sola vez. Pedir otro deja sin efecto los
-- anteriores (se marcan usados).
-- ============================================================================
CREATE TABLE IF NOT EXISTS restablecer_clave (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    usuario_id  UUID NOT NULL REFERENCES usuario(id) ON DELETE CASCADE,
    token_hash  TEXT NOT NULL UNIQUE,
    expires_at  TIMESTAMPTZ NOT NULL,
    usado_at    TIMESTAMPTZ,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_restablecer_clave_usuario ON restablecer_clave (usuario_id);

ALTER TABLE restablecer_clave ENABLE ROW LEVEL SECURITY;
