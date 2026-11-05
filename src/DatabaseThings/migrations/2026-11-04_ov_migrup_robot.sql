-- OFICINA VIRTUAL · EL ROBOT DE FIRMA EN MIGRUP · 04-11-2026
-- ----------------------------------------------------------------------------
-- La aplica Felipe. Hasta entonces el robot no hace nada aunque se encienda: al
-- tomar el expediente, la columna falta y el envío se detiene sin abrir MiGrup.
--
--   · migrup_estado suma 'enviando' (tomado por el robot: un expediente se envía
--     una sola vez) y 'error' (falló y no se sabe si salió: lo revisa una persona).
--   · migrup_id: el identificador que devuelve MiGrup. Se necesita para seguir el
--     estado y para anular en una devolución.
--   · migrup_intentos cuenta las veces que se intentó ANTES de enviar. Después de
--     enviar no hay reintentos.

ALTER TABLE ov_solicitud
    ADD COLUMN IF NOT EXISTS migrup_id        text,
    ADD COLUMN IF NOT EXISTS migrup_error     text,
    ADD COLUMN IF NOT EXISTS migrup_intentos  integer NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS migrup_tomado_at timestamptz;

ALTER TABLE ov_solicitud DROP CONSTRAINT IF EXISTS ov_solicitud_migrup_estado_check;
ALTER TABLE ov_solicitud ADD CONSTRAINT ov_solicitud_migrup_estado_check
    CHECK (migrup_estado IN ('pendiente', 'enviando', 'enviado', 'firmado', 'error'));

