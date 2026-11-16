-- ============================================================================
-- OFICINA VIRTUAL · CONTRATO NUEVO (DOMICILIO / CON PODER) · 16-11-2026
-- ----------------------------------------------------------------------------
-- Los contratos «Simple_Pyme_Contrato_Domicilio» y «Simple_Pyme_Contrato_Con_Poder»
-- de Matías reemplazan al de 17 cláusulas en la landing y en los contratos del
-- equipo (src/lib/ovContrato.js, versión OV-2026-11-16). Necesitan dos datos:
--   · operacion: «Actividad principal / operación» del ANEXO A: qué hace el
--     cliente y dónde opera de verdad. Obligatorio desde ahora.
--   · con_poder: el contrato lleva la cláusula de mandato para tramitar la
--     patente (el cliente contrató la tramitación).
-- Aditivo, con DEFAULT: lo ya generado no cambia. Se puede correr más de una vez.
-- Deshacer: ROLLBACK_2026-11-16_ov_contrato_nuevo.sql
-- ============================================================================
BEGIN;
ALTER TABLE ov_solicitud
    ADD COLUMN IF NOT EXISTS operacion text,
    ADD COLUMN IF NOT EXISTS con_poder boolean NOT NULL DEFAULT false;
COMMIT;
