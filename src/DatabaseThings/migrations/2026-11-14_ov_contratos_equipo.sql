-- ============================================================================
-- OFICINA VIRTUAL · CONTRATOS HECHOS POR EL EQUIPO (RENOVACIONES) · 14-11-2026
-- ----------------------------------------------------------------------------
-- «En oficina virtual añadir una renovación de contratos: seleccionar una
-- empresa y del contrato que ya tenemos poder editarlo… y cuando estemos ok
-- hacer la información en MiGrup» (Felipe, 14-11-2026).
--
-- Un contrato que arma el equipo es una ov_solicitud más (mismo circuito:
-- borrador → aceptado → MiGrup → firmado → correo final con anexos → CRM), con:
--   · origen      'web' (la landing, lo de siempre) o 'equipo' (el módulo);
--   · motivo      'nuevo' o 'renovacion' (solo las del equipo);
--   · precio_neto el precio pactado si no es el de lista (NULL = el del plan);
--   · acuerdos_especiales  la cláusula 17ª «Acuerdos especiales» (opcional);
--   · preparado_por        quién lo armó.
-- La empresa elegida va en empresa_id (ya existía: el alta la reutiliza).
-- Todo es aditivo, con DEFAULT: lo de la landing no cambia. Se puede correr más
-- de una vez. Deshacer: ROLLBACK_2026-11-14_ov_contratos_equipo.sql
-- ============================================================================
BEGIN;

ALTER TABLE ov_solicitud
    ADD COLUMN IF NOT EXISTS origen              varchar(8)  NOT NULL DEFAULT 'web',
    ADD COLUMN IF NOT EXISTS motivo              varchar(12),
    ADD COLUMN IF NOT EXISTS precio_neto         integer,
    ADD COLUMN IF NOT EXISTS acuerdos_especiales text,
    ADD COLUMN IF NOT EXISTS preparado_por       varchar(120);

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ov_solicitud_origen_check') THEN
        ALTER TABLE ov_solicitud ADD CONSTRAINT ov_solicitud_origen_check CHECK (origen IN ('web', 'equipo'));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ov_solicitud_motivo_check') THEN
        ALTER TABLE ov_solicitud ADD CONSTRAINT ov_solicitud_motivo_check CHECK (motivo IS NULL OR motivo IN ('nuevo', 'renovacion'));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ov_solicitud_precio_neto_check') THEN
        ALTER TABLE ov_solicitud ADD CONSTRAINT ov_solicitud_precio_neto_check CHECK (precio_neto IS NULL OR precio_neto > 0);
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS ov_solicitud_equipo_idx ON ov_solicitud (organizacion_id, created_at DESC) WHERE origen = 'equipo';

COMMIT;
