-- ===================================================================================
-- 2026-12-16 · Solicitudes de contrato de trabajo (RRHH)
-- ===================================================================================
-- Reemplaza el Google Form «Contrato de trabajo» y su planilla (PAGADO, Realizado…).
-- Lógica: src/lib/contratosTrabajo.js y src/services/rrhh/solicitudesContrato.js.
--
--   rrhh_solicitud_contrato   una fila por trabajador pedido. `empresa_id` NULL =
--                             la empresa todavía no está en el CRM (el equipo la da
--                             de alta). `datos` = lo que contestó; `original` = la
--                             fila de la planilla vieja, tal cual (solo importadas).
--   empresa_credenciales      + la Clave Única del representante legal, CIFRADA,
--                             con el RUT con que se entra.
--
-- El pago: $10.000 + IVA por trabajador. Queda pagado cuando un abono de la cartola
-- de la oficina se liga a la solicitud (movimiento_id); el abono queda CONCILIADO.
--
-- REVERTIR: ROLLBACK_2026-12-16_solicitud_contrato.sql
-- ===================================================================================

BEGIN;

ALTER TABLE empresa_credenciales ADD COLUMN IF NOT EXISTS clave_unica_rut_encrypted      text;
ALTER TABLE empresa_credenciales ADD COLUMN IF NOT EXISTS clave_unica_password_encrypted text;
ALTER TABLE empresa_credenciales ADD COLUMN IF NOT EXISTS clave_unica_at                 timestamptz;

CREATE TABLE IF NOT EXISTS rrhh_solicitud_contrato (
    id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organizacion_id       uuid NOT NULL REFERENCES organizacion(id) ON DELETE CASCADE,
    empresa_id            uuid REFERENCES empresa(id) ON DELETE SET NULL,
    -- Lo que escribió (sirve mientras no esté en el CRM, y como respaldo después).
    empresa_rut_encrypted text NOT NULL,
    empresa_rut_hash      varchar(64) NOT NULL,
    empresa_razon_social  varchar(200),
    contacto_nombre       varchar(120),
    contacto_correo       varchar(150),
    contacto_telefono     varchar(30),
    rut_representante_encrypted text,
    -- La Clave Única que vino con la solicitud, CIFRADA, mientras el equipo
    -- decide (cambio) o mientras la empresa no esté en el CRM.
    clave_unica_encrypted text,
    clave_unica_estado    varchar(20) NOT NULL DEFAULT 'no_vino'
        CHECK (clave_unica_estado IN ('no_vino', 'igual', 'guardada', 'por_confirmar', 'reemplazada', 'descartada')),
    -- El trabajador.
    trabajador_nombre     varchar(250) NOT NULL,
    trabajador_rut_encrypted text,
    trabajador_rut_hash   varchar(64),
    datos                 jsonb NOT NULL DEFAULT '{}'::jsonb,
    original              jsonb,
    avisos                jsonb NOT NULL DEFAULT '[]'::jsonb,
    -- Un envío del formulario puede traer varios trabajadores.
    envio_id              uuid NOT NULL,
    origen                varchar(12) NOT NULL DEFAULT 'formulario' CHECK (origen IN ('formulario', 'planilla')),
    import_llave          text,
    ip                    varchar(64),
    enviado_at            timestamptz,
    -- El trabajo.
    estado                varchar(12) NOT NULL DEFAULT 'recibida' CHECK (estado IN ('recibida', 'realizada', 'anulada')),
    realizada_at          timestamptz,
    realizada_por         varchar(150),
    anulada_motivo        text,
    trabajador_id         uuid REFERENCES rem_trabajador(id) ON DELETE SET NULL,
    -- El pago.
    precio_neto           integer NOT NULL DEFAULT 10000 CHECK (precio_neto >= 0),
    pagado_at             date,
    medio_pago            varchar(15) CHECK (medio_pago IN ('transferencia', 'otro', 'planilla')),
    movimiento_id         uuid REFERENCES movimientos_bancarios(id) ON DELETE SET NULL,
    pago_via              varchar(12) CHECK (pago_via IN ('automatico', 'manual', 'planilla')),
    pago_nota             text,
    pago_por              varchar(150),
    created_at            timestamptz NOT NULL DEFAULT now(),
    updated_at            timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_sol_contrato_org_fecha ON rrhh_solicitud_contrato (organizacion_id, enviado_at DESC);
CREATE INDEX IF NOT EXISTS idx_sol_contrato_empresa ON rrhh_solicitud_contrato (empresa_id);
CREATE INDEX IF NOT EXISTS idx_sol_contrato_rut_empresa ON rrhh_solicitud_contrato (organizacion_id, empresa_rut_hash);
CREATE INDEX IF NOT EXISTS idx_sol_contrato_movimiento ON rrhh_solicitud_contrato (movimiento_id) WHERE movimiento_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_sol_contrato_por_pagar ON rrhh_solicitud_contrato (organizacion_id)
    WHERE pagado_at IS NULL AND estado <> 'anulada';
-- Importar dos veces la misma planilla no duplica.
CREATE UNIQUE INDEX IF NOT EXISTS uq_sol_contrato_import ON rrhh_solicitud_contrato (organizacion_id, import_llave)
    WHERE import_llave IS NOT NULL;

COMMIT;
