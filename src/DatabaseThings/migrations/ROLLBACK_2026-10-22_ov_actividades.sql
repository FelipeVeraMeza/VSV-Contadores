-- Deshace 2026-10-22_ov_actividades.sql. Los expedientes conservan su giro
-- (las glosas juntas) y su código principal; se pierde solo la lista separada.
ALTER TABLE ov_solicitud DROP COLUMN IF EXISTS actividades;
