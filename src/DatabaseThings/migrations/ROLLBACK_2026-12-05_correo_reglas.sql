-- Deshace 2026-12-05_correo_reglas.sql. Borra interruptores, preferencias y archivos guardados.
BEGIN;
ALTER TABLE correo_envio DROP COLUMN IF EXISTS variante, DROP COLUMN IF EXISTS comercial;
DROP TABLE IF EXISTS correo_archivo, correo_plantilla_version, correo_aprobacion, correo_preferencia,
    correo_interes, correo_regla_hecho, correo_regla;
COMMIT;
