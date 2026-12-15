-- ============================================================================
-- F29 · PROPUESTA DEL SII: resultado «sin_informacion» · 15-12-2026
-- ----------------------------------------------------------------------------
-- «Según los antecedentes que posee el SII no presentas información para este
-- periodo tributario» (AGUA YA 11-2026): el SII no arma propuesta y ofrece
-- declarar sin movimiento. El robot se detiene ahí (nunca presenta) y la
-- lectura queda en f29_propuesta_sii con resultado 'sin_informacion'.
-- Solo amplía la lista de resultados. Se puede correr más de una vez.
-- Deshacer: ROLLBACK_2026-12-15_f29_propuesta_sin_informacion.sql
-- ============================================================================
BEGIN;
SET LOCAL lock_timeout = '3s';
ALTER TABLE f29_propuesta_sii DROP CONSTRAINT IF EXISTS f29_propuesta_sii_resultado_check;
ALTER TABLE f29_propuesta_sii ADD CONSTRAINT f29_propuesta_sii_resultado_check
    CHECK (resultado IN ('leida', 'ya_declarado', 'guardada_previa', 'sin_informacion', 'error'));
COMMIT;
