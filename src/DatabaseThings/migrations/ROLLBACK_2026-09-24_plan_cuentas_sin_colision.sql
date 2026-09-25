-- ============================================================================
-- ROLLBACK de 2026-09-24_plan_cuentas_sin_colision.sql
-- ----------------------------------------------------------------------------
-- Deja el plan de cuentas como estaba: sin el índice parcial de códigos
-- compartidos y sin el trigger que impide pisarlos.
--
-- OJO CON LO QUE VUELVE
--
-- Al revertir, una empresa vuelve a poder crear su propia 1101-01 existiendo la
-- compartida 1101-01, y el LEFT JOIN de calcularBalanceData vuelve a contar la
-- partida dos veces (medido: $100.000 se muestran como $200.000).
--
-- Si se revierte esto, revertir también el filtro por empresa en el JOIN de
-- accounting.controllers.js, o quedará a medias: el filtro del controlador es
-- la otra mitad de la misma defensa.
--
-- NO BORRA DATOS. Solo quita restricciones, así que no hay nada que reponer.
-- ============================================================================

BEGIN;

DROP TRIGGER IF EXISTS trg_sin_pisar_codigo_compartido ON plan_cuentas;
DROP FUNCTION IF EXISTS sin_pisar_codigo_compartido();
DROP INDEX IF EXISTS uq_plan_cuentas_codigo_compartido;

DO $$
DECLARE n_idx int; n_trg int; n_fn int;
BEGIN
    SELECT COUNT(*) INTO n_idx FROM pg_indexes
     WHERE indexname = 'uq_plan_cuentas_codigo_compartido';
    SELECT COUNT(*) INTO n_trg FROM pg_trigger
     WHERE tgname = 'trg_sin_pisar_codigo_compartido' AND NOT tgisinternal;
    SELECT COUNT(*) INTO n_fn FROM pg_proc
     WHERE proname = 'sin_pisar_codigo_compartido';

    IF n_idx <> 0 OR n_trg <> 0 OR n_fn <> 0 THEN
        RAISE EXCEPTION
            'El rollback quedó a medias: índice=%, trigger=%, función=%.',
            n_idx, n_trg, n_fn;
    END IF;

    RAISE NOTICE 'Rollback hecho: el plan compartido vuelve a poder pisarse.';
END $$;

COMMIT;
