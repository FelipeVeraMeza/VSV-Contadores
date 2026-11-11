-- ===================================================================================
-- 2026-11-11 · MATÍAS COMO RESPONSABLE POR DEFECTO (dato, no esquema)
-- ===================================================================================
-- Va DESPUÉS de 2026-11-10_crm_config_responsable_defecto.sql.
--
-- Esa migración agrega la columna, pero al 11-11-2026 crm_config no tenía NI UNA
-- fila: aunque se aplicara, la columna no tenía dónde quedar y lo que pide un
-- cliente (reunión, gastos menores, «pedir un cambio») seguía cayendo en la
-- cuenta master, que nadie mira. Felipe definió el 10-11-2026 que lo reciba
-- Matías.
--
-- Crear la fila no cambia la meta del CRM: sin fila el código ya la tomaba como
-- 0, y meta_mensual parte en 0 por defecto.
--
-- Organización e5815fad-… = la del sistema (organizacionDelSistema()).
-- Usuario 582338d7-… = MATIAS IGNACIO OLIVOS BUSTAMANTE (Administrador, activo).
-- Si Matías se desactiva, el código pasa solo al administrador más antiguo.
-- ===================================================================================
BEGIN;
SET LOCAL lock_timeout = '3s';

INSERT INTO crm_config (organizacion_id, responsable_defecto_id, updated_at)
VALUES ('e5815fad-7ecb-4903-a28c-0c2188583e24', '582338d7-4301-400b-a4d4-37de38ad8e5c', now())
ON CONFLICT (organizacion_id) DO UPDATE
   SET responsable_defecto_id = EXCLUDED.responsable_defecto_id, updated_at = now();

COMMIT;

-- Reversa:
-- UPDATE crm_config SET responsable_defecto_id = NULL WHERE organizacion_id = 'e5815fad-7ecb-4903-a28c-0c2188583e24';
