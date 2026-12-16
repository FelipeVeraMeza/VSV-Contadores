-- Revierte 2026-12-16_solicitud_contrato.sql.
-- OJO: borra las solicitudes y las Claves Únicas guardadas. Respaldar antes.
BEGIN;
DROP TABLE IF EXISTS rrhh_solicitud_contrato;
ALTER TABLE empresa_credenciales DROP COLUMN IF EXISTS clave_unica_rut_encrypted;
ALTER TABLE empresa_credenciales DROP COLUMN IF EXISTS clave_unica_password_encrypted;
ALTER TABLE empresa_credenciales DROP COLUMN IF EXISTS clave_unica_at;
COMMIT;
