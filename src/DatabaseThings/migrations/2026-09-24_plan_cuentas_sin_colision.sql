-- ============================================================================
-- UN CÓDIGO DEL PLAN COMPARTIDO NO SE PUEDE REPETIR
-- ----------------------------------------------------------------------------
-- HALLAZGO DEL 24-09-2026, revisando el modelo de mundos y submundos.
--
-- El 23-09 el plan de cuentas pasó a compartido: 289 cuentas con empresa_id
-- NULL, y las 232 empresas pudieron contabilizar. Eso funciona. Lo que quedó
-- abierto es el índice de al lado:
--
--     uq_plan_cuentas_empresa_codigo ON plan_cuentas (empresa_id, codigo)
--
-- Es por (empresa_id, codigo). Dos filas con el mismo código y empresa_id
-- distinto NO colisionan, así que una empresa puede crear su propia 1101-01
-- existiendo ya la compartida 1101-01 «CUENTA CAJA».
--
-- LO QUE ESO ROMPE, MEDIDO CONTRA LA BASE CON ROLLBACK
--
-- getComprobantes y calcularBalanceData hacen:
--
--     LEFT JOIN plan_cuentas pc ON pc.codigo = cd.cuenta_codigo
--
-- sin filtrar por empresa. Con el código repetido el JOIN devuelve DOS filas
-- por partida. Un asiento de $100.000 al debe en 1101-01, en A&L SOLUCIONES:
--
--     ANTES      1101-01  CUENTA CAJA                 100.000
--     DESPUÉS    1101-01  CUENTA CAJA                 100.000
--                1101-01  MI VERSIÓN DE LA CUENTA     100.000
--                                             suma =  200.000
--
-- El balance se infla al doble. No es el selector: es el balance.
--
-- POR QUÉ ESTA MIGRACIÓN Y NO SOLO EL ARREGLO DEL JOIN
--
-- El JOIN se arregla en el controlador (y se arregla, en el mismo commit). Pero
-- dejar que la fila exista es dejar la trampa armada para la próxima consulta
-- que alguien escriba sin acordarse de filtrar. Son dos defensas para el mismo
-- problema, y la de la base es la que no se olvida.
--
-- POR QUÉ AHORA
--
-- 289 cuentas, 0 duplicados, es_editable = false en todas, y comprobantes en 0
-- filas. El índice se puede crear sin limpiar nada y sin arrastrar asientos.
-- Cuando una empresa personalice su plan —el submundo con contabilidad propia
-- que se está construyendo— ya va a ser tarde.
--
-- QUÉ SIGUE PERMITIDO
--
-- Una empresa puede crear cuentas propias con códigos que NO estén en el plan
-- compartido. Eso es lo que hace útil al plan por empresa y no se toca. Lo
-- único que se prohíbe es pisar un código compartido, que es el caso donde el
-- JOIN no puede distinguir cuál de las dos cuentas corresponde.
--
-- ROLLBACK: ROLLBACK_2026-09-24_plan_cuentas_sin_colision.sql
-- ============================================================================

BEGIN;

-- Si hubiera duplicados preexistentes, el índice no se puede crear y hay que
-- decidir caso por caso cuál queda. Hoy son 0, pero la migración no puede
-- asumirlo en silencio: mejor detenerse con el detalle a la vista.
DO $$
DECLARE n int; detalle text;
BEGIN
    SELECT COUNT(*), string_agg(DISTINCT p.codigo, ', ')
      INTO n, detalle
      FROM plan_cuentas p
     WHERE p.empresa_id IS NOT NULL
       AND EXISTS (SELECT 1 FROM plan_cuentas b
                    WHERE b.empresa_id IS NULL AND b.codigo = p.codigo);
    IF n > 0 THEN
        RAISE EXCEPTION
            'Hay % cuentas propias que pisan un código compartido (%). Hay que decidir cuál queda antes de crear el índice.',
            n, detalle;
    END IF;
END $$;

-- LA REGLA: un código que existe compartido no se repite en ninguna empresa.
--
-- Un índice UNIQUE común no sirve acá: la regla no es «el código es único en la
-- tabla» (dos empresas distintas sí pueden tener cada una su 9001-01 propia),
-- sino «ningún código compartido se repite». Eso es un índice único parcial
-- sobre las filas compartidas, más el trigger de abajo para el otro lado.
CREATE UNIQUE INDEX IF NOT EXISTS uq_plan_cuentas_codigo_compartido
    ON plan_cuentas (codigo)
 WHERE empresa_id IS NULL;

COMMENT ON INDEX uq_plan_cuentas_codigo_compartido IS
    'Un código compartido es único. Con uq_plan_cuentas_empresa_codigo y el trigger sin_pisar_codigo_compartido, impide que el LEFT JOIN del balance encuentre dos cuentas para la misma partida.';

-- El índice parcial cubre «dos compartidas iguales». Falta el caso real: una
-- empresa creando encima de una compartida. Postgres no tiene una restricción
-- declarativa para eso (mira otras filas de la misma tabla), así que va por
-- trigger.
CREATE OR REPLACE FUNCTION sin_pisar_codigo_compartido()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE compartida text;
BEGIN
    -- Solo aplica a cuentas de una empresa. Las compartidas las cubre el índice.
    IF NEW.empresa_id IS NULL THEN
        RETURN NEW;
    END IF;

    SELECT b.descripcion INTO compartida
      FROM plan_cuentas b
     WHERE b.empresa_id IS NULL
       AND b.codigo = NEW.codigo
     LIMIT 1;

    IF compartida IS NOT NULL THEN
        RAISE EXCEPTION
            'El código % ya existe en el plan compartido como "%": una cuenta propia con ese código haría que el balance cuente cada partida dos veces. Usá otro código.',
            NEW.codigo, compartida
            USING ERRCODE = 'unique_violation';
    END IF;

    RETURN NEW;
END $$;

COMMENT ON FUNCTION sin_pisar_codigo_compartido() IS
    'Impide que una empresa cree una cuenta con un código que ya existe en el plan compartido (empresa_id NULL). Hallazgo del 24-09-2026: el LEFT JOIN de calcularBalanceData duplicaba la partida.';

DROP TRIGGER IF EXISTS trg_sin_pisar_codigo_compartido ON plan_cuentas;
CREATE TRIGGER trg_sin_pisar_codigo_compartido
    BEFORE INSERT OR UPDATE OF codigo, empresa_id ON plan_cuentas
    FOR EACH ROW EXECUTE FUNCTION sin_pisar_codigo_compartido();

DO $$
DECLARE n_idx int; n_trg int;
BEGIN
    SELECT COUNT(*) INTO n_idx FROM pg_indexes
     WHERE indexname = 'uq_plan_cuentas_codigo_compartido';
    IF n_idx <> 1 THEN
        RAISE EXCEPTION 'No se creó el índice de códigos compartidos.';
    END IF;

    SELECT COUNT(*) INTO n_trg FROM pg_trigger
     WHERE tgname = 'trg_sin_pisar_codigo_compartido' AND NOT tgisinternal;
    IF n_trg <> 1 THEN
        RAISE EXCEPTION 'No se creó el trigger que protege los códigos compartidos.';
    END IF;

    RAISE NOTICE 'El plan compartido ya no se puede pisar: índice + trigger en su lugar.';
END $$;

COMMIT;
