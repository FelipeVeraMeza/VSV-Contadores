-- Deshace 2026-11-04_ov_migrup_robot.sql. Primero apaga el robot (MIGRUP_AUTOMATICO).
-- Los expedientes en 'enviando' o 'error' vuelven a 'pendiente' para que el CHECK
-- original los acepte: revisa antes en MiGrup si alguno alcanzó a salir.

UPDATE ov_solicitud SET migrup_estado = 'pendiente' WHERE migrup_estado IN ('enviando', 'error');

ALTER TABLE ov_solicitud DROP CONSTRAINT IF EXISTS ov_solicitud_migrup_estado_check;
ALTER TABLE ov_solicitud ADD CONSTRAINT ov_solicitud_migrup_estado_check
    CHECK (migrup_estado IN ('pendiente', 'enviado', 'firmado'));

ALTER TABLE ov_solicitud
    DROP COLUMN IF EXISTS migrup_id,
    DROP COLUMN IF EXISTS migrup_error,
    DROP COLUMN IF EXISTS migrup_intentos,
    DROP COLUMN IF EXISTS migrup_tomado_at;

