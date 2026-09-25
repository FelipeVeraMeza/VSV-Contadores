-- ============================================================================
-- EL LIBRO SE ARMA POR PERIODO TRIBUTARIO, NO POR FECHA DE EMISIÓN
-- ----------------------------------------------------------------------------
-- EL PUNTO (A) DEL BRIEFING DE VICTOR (21-09-2026), que él marcó como lo más
-- importante porque afecta lo que se declara:
--
--   «Las compras se guardan por fecha_emision, pero el SII agrupa por PERIODO
--    TRIBUTARIO. Una factura emitida en julio y registrada en agosto queda en
--    julio. El libro de un mes NO se puede armar filtrando por fecha_emision.»
--
-- EL CASO REAL, MEDIDO EN LA BASE (24-09-2026)
--
-- La corrida del 21-09 extrajo AGOSTO y SEPTIEMBRE de MR PASTA. Entre lo que
-- trajo hay 12 facturas emitidas en JULIO, por $3.572.015:
--
--     23-07  folio 847134    SOC. INDUSTRIAL KUNSTMANN      $217.709
--     29-07  folio 2450217   DPS CHILE COMERCIAL            $690.765
--     30-07  folio 131328    COMERCIALIZADORA CALVAC        $301.546
--     …y nueve más, todas de la última semana de julio
--
-- El SII las registró en un periodo posterior al de su emisión. Hoy el libro de
-- julio las incluye —por fecha_emision— y el de agosto no las ve. Ese crédito
-- fiscal se declara en el mes equivocado.
--
-- EL DATO YA EXISTE Y SE TIRABA
--
-- sincronizador_sii.mjs arma cada documento con `Periodo: ${mes}/${anio}`, que
-- es el periodo que se le PIDIÓ al portal. Ese campo llega hasta
-- subir_documentos_db.mjs y se descarta: los INSERT guardan fecha_emision y
-- nada más. No había que ir a buscarlo, había que dejar de tirarlo.
--
-- POR QUÉ AHORA
--
-- 239 documentos, 2 empresas, y CERO asientos contabilizados encima
-- (comprobantes está en 0 filas). Cambiar el modelo después de contabilizar
-- arrastra asientos; hoy no arrastra nada. La ventana se cierra sola.
--
-- LOS 239 QUE YA ESTÁN QUEDAN EN NULL, A PROPÓSITO
--
-- Se podría rellenar con date_trunc('month', fecha_emision), pero eso es
-- escribir la suposición que esta migración viene a corregir: para los 12 de
-- julio daría julio, que es precisamente el dato equivocado. Y no hay de dónde
-- sacar el correcto: el periodo pedido en cada corrida nunca se guardó, y
-- created_at solo dice cuándo se extrajo, no qué se pidió.
--
-- Un dato plausible y falso en un libro contable es peor que uno que falta.
-- Se recuperan volviendo a extraer agosto y septiembre de MR PASTA, que ahora
-- sí guarda el periodo. Queda anotado en la tarea.
-- ============================================================================

BEGIN;

ALTER TABLE documentos_recibidos_empresa
    ADD COLUMN IF NOT EXISTS periodo_tributario date;
ALTER TABLE documentos_emitidos_empresa
    ADD COLUMN IF NOT EXISTS periodo_tributario date;

COMMENT ON COLUMN documentos_recibidos_empresa.periodo_tributario IS
    'Periodo en que el SII registra el documento (día 1 del mes). Con este se arma el libro y el F29, NO con fecha_emision: pueden ser meses distintos.';
COMMENT ON COLUMN documentos_emitidos_empresa.periodo_tributario IS
    'Periodo en que el SII registra el documento (día 1 del mes). Con este se arma el libro y el F29, NO con fecha_emision: pueden ser meses distintos.';

-- Un periodo es un MES. Sin esto, dos documentos del mismo periodo guardados
-- con días distintos no comparan iguales y el libro los separaría.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint
                    WHERE conname = 'drec_empresa_periodo_dia1') THEN
        ALTER TABLE documentos_recibidos_empresa
            ADD CONSTRAINT drec_empresa_periodo_dia1
            CHECK (periodo_tributario IS NULL
                OR EXTRACT(DAY FROM periodo_tributario) = 1);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint
                    WHERE conname = 'demi_empresa_periodo_dia1') THEN
        ALTER TABLE documentos_emitidos_empresa
            ADD CONSTRAINT demi_empresa_periodo_dia1
            CHECK (periodo_tributario IS NULL
                OR EXTRACT(DAY FROM periodo_tributario) = 1);
    END IF;
END $$;

-- Armar el libro de un mes es LA consulta del módulo: filtrar por empresa y
-- periodo. Sin índice, cada libro recorre la tabla entera.
CREATE INDEX IF NOT EXISTS idx_drec_empresa_periodo
    ON documentos_recibidos_empresa (empresa_id, periodo_tributario)
 WHERE periodo_tributario IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_demi_empresa_periodo
    ON documentos_emitidos_empresa (empresa_id, periodo_tributario)
 WHERE periodo_tributario IS NOT NULL;

DO $$
DECLARE n_col int; n_ck int; n_idx int;
BEGIN
    SELECT COUNT(*) INTO n_col FROM information_schema.columns
     WHERE table_name IN ('documentos_recibidos_empresa','documentos_emitidos_empresa')
       AND column_name = 'periodo_tributario';
    IF n_col <> 2 THEN
        RAISE EXCEPTION 'Faltan columnas de periodo tributario: hay %.', n_col;
    END IF;

    SELECT COUNT(*) INTO n_ck FROM pg_constraint
     WHERE conname IN ('drec_empresa_periodo_dia1','demi_empresa_periodo_dia1');
    IF n_ck <> 2 THEN
        RAISE EXCEPTION 'Faltan restricciones de día 1: hay %.', n_ck;
    END IF;

    SELECT COUNT(*) INTO n_idx FROM pg_indexes
     WHERE indexname IN ('idx_drec_empresa_periodo','idx_demi_empresa_periodo');
    IF n_idx <> 2 THEN
        RAISE EXCEPTION 'Faltan índices por periodo: hay %.', n_idx;
    END IF;

    RAISE NOTICE 'Periodo tributario agregado a los libros por empresa.';
END $$;

COMMIT;
