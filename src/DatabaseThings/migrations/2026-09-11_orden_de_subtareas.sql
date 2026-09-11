-- ===================================================================================
-- 2026-09-11 · PODER ORDENAR LAS SUBTAREAS A MANO
-- ===================================================================================
-- EL PEDIDO
-- «Se debe poder tomar una subtarea y arrastrarla dentro de la lista de
--  subtareas para poder ordenarla»
--
-- CÓMO SE ORDENAN HOY
--     ORDER BY t.estado = 'completada' ASC, t.created_at ASC
--
-- O sea: las abiertas arriba, y dentro de cada grupo por antigüedad. Para una
-- lista de pendientes está bien, pero NO para un procedimiento: los 8 pasos de
-- COBRANZA quedan en el orden en que se escribieron, no en el orden en que se
-- hacen. Y si alguien agrega un paso que va segundo, aparece último.
--
-- POR QUÉ UNA COLUMNA Y NO UN CAMPO CALCULADO
-- El orden que alguien eligió arrastrando es un dato, no una consecuencia de
-- otros datos. No se puede deducir de la fecha ni del estado.
--
-- POR QUÉ `orden` ADMITE NULL
-- Las 396 subtareas que ya existen NO se tocan: quedan en NULL y siguen
-- ordenándose como hasta ahora. Solo las que alguien arrastre reciben un
-- número. Es lo que permite aplicar esto sin cambiarle el orden a nadie de un
-- día para otro.
--
-- El ORDER BY nuevo es:
--     estado = 'completada' ASC,   -- las hechas, abajo (como antes)
--     orden ASC NULLS LAST,        -- lo ordenado a mano, primero
--     created_at ASC               -- el resto, por antigüedad (como antes)
--
-- POR QUÉ SALTA DE 10 EN 10
-- La aplicación numera 10, 20, 30… para poder meter una subtarea entre dos sin
-- renumerar la lista entera. Cuando ya no queda hueco, se renumera ese grupo.
-- Es el mismo truco que usa `reunion_tarea.orden`.
--
-- NO ES ÚNICO A PROPÓSITO: dos subtareas con el mismo número se desempatan por
-- `created_at`, que es determinista. Un índice único obligaría a renumerar en
-- cada movimiento y a manejar choques que no aportan nada.
-- ===================================================================================

BEGIN;

ALTER TABLE tarea
    ADD COLUMN IF NOT EXISTS orden INTEGER;

-- El índice que usa la lista de subtareas de una ficha. Es parcial: solo las
-- que tienen madre, que son las únicas que se ordenan a mano.
CREATE INDEX IF NOT EXISTS tarea_orden_de_subtareas
    ON tarea (parent_id, orden)
 WHERE parent_id IS NOT NULL;

COMMIT;

-- ===================================================================================
-- CÓMO SE DESHACE
-- ===================================================================================
-- DROP INDEX IF EXISTS tarea_orden_de_subtareas;
-- ALTER TABLE tarea DROP COLUMN IF EXISTS orden;
--
-- Volver atrás no pierde ninguna tarea: solo el orden manual, y todo vuelve a
-- ordenarse por estado y antigüedad, que es como estaba.
-- ===================================================================================
