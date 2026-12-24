-- Deshace 2026-12-24_contratos_firma.sql. SE NIEGA si ya hay contratos firmados.
BEGIN;
DO $f$ BEGIN
  IF to_regclass('public.firma_documento') IS NOT NULL
     AND EXISTS (SELECT 1 FROM firma_documento WHERE estado = 'firmado' AND NOT es_prueba) THEN
    RAISE EXCEPTION 'Hay contratos firmados: respáldalos antes de borrar las tablas.';
  END IF;
END $f$;
DROP TABLE IF EXISTS firma_evento, firma_codigo, firma_archivo, firma_documento, firma_plantilla, firma_config;
DROP FUNCTION IF EXISTS firma_documento_intocable();
DROP FUNCTION IF EXISTS firma_archivo_intocable();
COMMIT;
