-- ===================================================================================
-- REVERSA de 2026-11-04_ia_memoria.sql
-- ===================================================================================
-- Borra las cinco tablas nuevas y TODO lo que tengan: reglas enseñadas, preguntas
-- registradas y modelos entrenados. Antes de correrla, volver VSV AI a otro proveedor
-- (VSV_AI_PROVEEDOR), porque el motor propio no responde sin estas tablas.
--
-- `ia_conocimiento` NO se toca: existía antes de esta migración.
-- ===================================================================================

BEGIN;

DROP TABLE IF EXISTS ia_ejemplo;
DROP TABLE IF EXISTS ia_interaccion;
DROP TABLE IF EXISTS ia_modelo;
DROP TABLE IF EXISTS ia_regla;
DROP TABLE IF EXISTS ia_base_conocimiento;

COMMIT;
