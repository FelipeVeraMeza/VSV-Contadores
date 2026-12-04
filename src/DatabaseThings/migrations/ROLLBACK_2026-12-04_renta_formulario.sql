-- Deshace 2026-12-04_renta_formulario.sql. BORRA las respuestas de los clientes
-- y el historial de la renta: respaldar antes si ya hay envíos.
BEGIN;
DROP TABLE IF EXISTS renta_evento;
DROP TABLE IF EXISTS renta_formulario;
COMMIT;
