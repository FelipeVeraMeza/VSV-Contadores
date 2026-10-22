-- OFICINA VIRTUAL · VARIOS GIROS DE LA LISTA DEL SII · 22-10-2026
--
-- «El giro debe buscarse de la lista del SII y el código debe ponerse
-- automático. Deben poder añadirse más de un giro» (Matías, 22-10-2026).
--
-- `actividades` guarda la lista elegida: [{ "codigo": "620200", "glosa": "…" }, …],
-- en orden (la primera es la principal). Se conservan `giro` (las glosas
-- juntas) y `codigo_actividad` (el principal), que usan el CRM y la factura.
--
-- Idempotente. Deshacer: ROLLBACK_2026-10-22_ov_actividades.sql
ALTER TABLE ov_solicitud ADD COLUMN IF NOT EXISTS actividades jsonb;
-- `giro` era para un solo giro; con varios, las glosas juntas pueden ser largas.
ALTER TABLE ov_solicitud ALTER COLUMN giro TYPE text;
