-- Deshace 2026-12-15_f29_propuesta_sin_informacion.sql. Las lecturas
-- 'sin_informacion' pasan a 'error' para que la restricción vieja se pueda poner.
BEGIN;
SET LOCAL lock_timeout = '3s';
UPDATE f29_propuesta_sii SET resultado = 'error', error = COALESCE(error, mensaje_sii) WHERE resultado = 'sin_informacion';
ALTER TABLE f29_propuesta_sii DROP CONSTRAINT IF EXISTS f29_propuesta_sii_resultado_check;
ALTER TABLE f29_propuesta_sii ADD CONSTRAINT f29_propuesta_sii_resultado_check
    CHECK (resultado IN ('leida', 'ya_declarado', 'guardada_previa', 'error'));
COMMIT;
