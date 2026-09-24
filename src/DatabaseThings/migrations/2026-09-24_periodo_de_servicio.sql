-- ============================================================================
-- LA FACTURA DICE QUÉ MES DE SERVICIO ESTÁ COBRANDO
-- ----------------------------------------------------------------------------
-- EL PEDIDO (Felipe, 23-09-2026), con el caso real que lo motivó:
-- «ayer me llega un cliente para facturar, 21 de septiembre, pero los servicios
--  son de agosto»
--
-- LO QUE FALTABA
--
-- cobro_mensual tenía cuatro fechas y ninguna decía el mes del SERVICIO:
--
--     periodo             el mes del ciclo de cobro
--     fecha_emision       cuándo se emitió el DTE
--     fecha_facturacion   con qué fecha se factura
--     fecha_vencimiento   cuándo vence el pago
--
-- «periodo» se le parece pero no es lo mismo: es cuándo toca cobrar, no qué se
-- está cobrando. En el caso de Felipe el ciclo es septiembre y el servicio es
-- agosto. El cliente recibe una factura del 21-09 y no sabe cuál de los dos
-- meses le están cobrando.
--
-- POR QUÉ DOS COLUMNAS Y NO UNA
--
-- Un servicio puede cubrir varios meses: una regularización de enero a marzo,
-- un F29 atrasado. Con un solo mes no se puede escribir «enero a marzo 2026».
-- Para el caso normal, desde y hasta son iguales y la glosa sale como un mes.
--
-- POR QUÉ NO SE RELLENAN LOS 1.085 COBROS EXISTENTES
--
-- Se podría suponer que el servicio de cada cobro es su propio `periodo`, pero
-- sería inventar: la mitad de las veces el ciclo de cobro va un mes corrido
-- respecto del servicio, y es justamente lo que esta columna viene a aclarar.
-- Un dato plausible y falso en una factura es peor que uno que falta. Quedan en
-- NULL y la pantalla muestra «sin especificar».
--
-- NO CAMBIA NADA TRIBUTARIO
--
-- La factura se sigue declarando en el F29 del mes en que se EMITE. Esto es
-- información para el cliente, no un cambio de criterio.
-- ============================================================================

BEGIN;

ALTER TABLE cobro_mensual
    ADD COLUMN IF NOT EXISTS servicio_desde date,
    ADD COLUMN IF NOT EXISTS servicio_hasta date;

COMMENT ON COLUMN cobro_mensual.servicio_desde IS
    'Primer mes del servicio facturado (día 1). Distinto de `periodo`, que es el mes del ciclo de cobro.';
COMMENT ON COLUMN cobro_mensual.servicio_hasta IS
    'Último mes del servicio facturado (día 1). Igual a servicio_desde cuando es un solo mes.';

-- Un dedazo no puede dejar guardado «marzo a enero»: la glosa de la factura
-- saldría al revés y nadie lo notaría hasta que el cliente reclame.
--
-- Los NULL pasan la restricción (NULL en una comparación da NULL, no false),
-- así que los 1.085 cobros que ya existen no la violan.
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
         WHERE conname = 'cobro_mensual_servicio_coherente') THEN
        ALTER TABLE cobro_mensual
            ADD CONSTRAINT cobro_mensual_servicio_coherente
            CHECK (servicio_hasta IS NULL
                OR servicio_desde IS NULL
                OR servicio_hasta >= servicio_desde);
    END IF;
END $$;

-- Filtrar «qué facturamos por servicios de agosto» tiene que ser barato. El
-- índice parcial deja fuera los NULL, que hoy son todos y no se consultan.
CREATE INDEX IF NOT EXISTS idx_cobro_mensual_servicio
    ON cobro_mensual (servicio_desde, servicio_hasta)
 WHERE servicio_desde IS NOT NULL;

DO $$
DECLARE n_col int; n_ck int;
BEGIN
    SELECT COUNT(*) INTO n_col FROM information_schema.columns
     WHERE table_name = 'cobro_mensual'
       AND column_name IN ('servicio_desde', 'servicio_hasta');
    IF n_col <> 2 THEN
        RAISE EXCEPTION 'Faltan columnas del periodo de servicio: hay %.', n_col;
    END IF;

    SELECT COUNT(*) INTO n_ck FROM pg_constraint
     WHERE conname = 'cobro_mensual_servicio_coherente';
    IF n_ck <> 1 THEN
        RAISE EXCEPTION 'No se creó la restricción de coherencia del periodo.';
    END IF;

    RAISE NOTICE 'Periodo de servicio agregado a cobro_mensual.';
END $$;

COMMIT;
