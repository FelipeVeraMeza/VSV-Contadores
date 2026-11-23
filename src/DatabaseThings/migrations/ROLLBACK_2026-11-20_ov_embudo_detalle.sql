-- Deshace 2026-11-20_ov_embudo_detalle.sql. El código sigue andando sin estas
-- columnas (las lee con to_jsonb y solo las escribe si existen).
BEGIN;
ALTER TABLE ov_visita    DROP COLUMN IF EXISTS contratar_at;
ALTER TABLE ov_visita    DROP COLUMN IF EXISTS interna;
ALTER TABLE ov_solicitud DROP COLUMN IF EXISTS interna;
COMMIT;
