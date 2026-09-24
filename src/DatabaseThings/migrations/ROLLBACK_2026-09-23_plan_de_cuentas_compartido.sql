-- ============================================================================
-- REVERSA DE 2026-09-23_plan_de_cuentas_compartido.sql
-- ----------------------------------------------------------------------------
-- Deja plan_cuentas exactamente como estaba antes de la migración: las 289
-- cuentas propias de la empresa principal y ninguna cuenta compartida.
--
-- CUÁNDO USARLO
-- Si el plan compartido resulta ser la decisión equivocada (por ejemplo, si se
-- prefiere un plan por rubro y conviene volver al punto de partida).
--
-- QUÉ NO REVIERTE
-- Las cuentas que alguna empresa haya creado DESPUÉS de la migración se
-- conservan: son datos nuevos, no parte de lo que esta migración movió.
--
-- REQUIERE que exista respaldo_plan_cuentas_20260923.
-- ============================================================================

BEGIN;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.tables
                    WHERE table_name = 'respaldo_plan_cuentas_20260923') THEN
        RAISE EXCEPTION 'No existe respaldo_plan_cuentas_20260923: no se puede revertir.';
    END IF;
END $$;

-- 1 · Fuera el plan base compartido que creó la migración.
DELETE FROM plan_cuentas WHERE empresa_id IS NULL;

-- 2 · Devolver las cuentas propias tal como estaban, con su id original.
--     El NOT EXISTS evita chocar con cuentas creadas después de la migración.
INSERT INTO plan_cuentas
    (id, empresa_id, codigo, descripcion, tipo_cuenta, grupo,
     normativa, clasificacion_contable, es_editable, created_at)
SELECT r.id, r.empresa_id, r.codigo, r.descripcion, r.tipo_cuenta, r.grupo,
       r.normativa, r.clasificacion_contable, r.es_editable, r.created_at
  FROM respaldo_plan_cuentas_20260923 r
 WHERE NOT EXISTS (SELECT 1 FROM plan_cuentas p WHERE p.id = r.id);

DO $$
DECLARE n_base int; n_resp int; n_ahora int;
BEGIN
    SELECT COUNT(*) INTO n_base  FROM plan_cuentas WHERE empresa_id IS NULL;
    SELECT COUNT(*) INTO n_resp  FROM respaldo_plan_cuentas_20260923;
    SELECT COUNT(*) INTO n_ahora FROM plan_cuentas;
    IF n_base > 0 THEN
        RAISE EXCEPTION 'Quedaron % cuentas compartidas: la reversa no terminó.', n_base;
    END IF;
    RAISE NOTICE 'Reversa aplicada: % cuentas (respaldo tenía %).', n_ahora, n_resp;
END $$;

COMMIT;
