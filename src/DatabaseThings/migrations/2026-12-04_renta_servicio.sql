-- ============================================================================
-- OPERACIÓN RENTA · LA RENTA COMO SERVICIO, SU LINK DE PAGO Y LAS EXTERNAS
-- 04-12-2026
-- ----------------------------------------------------------------------------
-- 1. renta_contrato   la renta de UN año tributario de UNA empresa: por
--                     contratar → link enviado → pagada (o «contratada» a mano:
--                     la lista de Felipe, un pago por transferencia, incluida
--                     en el plan). Con su precio pactado (neto), el pago de Flow
--                     y la factura, que sale sola al pagar.
--
--    POR QUÉ NO VA EN empresa_servicio (que ya existe con estado y precio): el
--    Cobro del Mes deja de facturarle a una empresa que tiene filas en
--    empresa_servicio y ninguna «Activo» (cobrosPorPlan.js · SQL_EMPRESA_
--    FACTURABLE). Una renta «por contratar» ahí dejaría sin su mensualidad, sin
--    aviso, a un cliente mensual.
--
--    empresa.contrato_renta SIGUE: lo leen el CRM y los informes. El sistema lo
--    deja en SÍ cuando la renta del año en curso queda pagada o contratada, y en
--    NO cuando se cancela (services/renta/servicio.js · sincronizarFicha).
--
-- 2. pago_flow.origen admite 'renta'.
-- 3. renta_evento admite los movimientos del servicio, el pago, la factura y
--    los recordatorios.
-- 4. renta_formulario admite el formulario largo de una EXTERNA (RUT que no
--    está en el CRM): sin empresa, con su RUT cifrado y «por dar de alta» hasta
--    que el equipo la crea en el CRM con el botón. Nunca se crea sola.
--
-- Solo agrega. Se puede correr más de una vez.
-- Deshacer: ROLLBACK_2026-12-04_renta_servicio.sql
-- ============================================================================
BEGIN;
SET LOCAL lock_timeout = '3s';

-- ── 1. El servicio ──────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS renta_contrato (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organizacion_id  uuid REFERENCES organizacion(id) ON DELETE SET NULL,
    empresa_id       uuid NOT NULL REFERENCES empresa(id) ON DELETE CASCADE,
    anio_tributario  smallint NOT NULL,
    estado           varchar(15) NOT NULL DEFAULT 'por_contratar'
                     CHECK (estado IN ('por_contratar', 'link_enviado', 'pagada', 'contratada', 'cancelada')),
    -- Cómo quedó contratada: la lista inicial, a mano, o pagando el link.
    via              varchar(10) CHECK (via IN ('lista', 'manual', 'flow')),
    -- El precio pactado, NETO (el link cobra neto + IVA, como la factura).
    precio_neto      numeric(12,0) CHECK (precio_neto IS NULL OR precio_neto > 0),
    pago_flow_id     uuid REFERENCES pago_flow(id) ON DELETE SET NULL,
    -- Mientras se crea el link en Flow: un segundo clic no crea otro (Flow no
    -- anula enlaces por la API).
    link_creando_at  timestamptz,
    link_enviado_at  timestamptz,
    pagado_at        timestamptz,
    contratada_at    timestamptz,
    nota             text,
    -- La factura: una sola por contrato, como la de la oficina virtual.
    doc_estado       varchar(12) NOT NULL DEFAULT 'no_aplica'
                     CHECK (doc_estado IN ('no_aplica', 'pendiente', 'emitiendo', 'emitido', 'error', 'tarea_manual')),
    doc_folio        varchar(20),
    doc_emitido_at   timestamptz,
    doc_error        text,
    doc_intentos     smallint NOT NULL DEFAULT 0,
    doc_tomado_at    timestamptz,
    actualizado_por  varchar(120),
    created_at       timestamptz NOT NULL DEFAULT now(),
    updated_at       timestamptz NOT NULL DEFAULT now(),
    UNIQUE (empresa_id, anio_tributario)
);
ALTER TABLE renta_contrato ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS idx_renta_contrato_org ON renta_contrato (organizacion_id, anio_tributario);
CREATE INDEX IF NOT EXISTS idx_renta_contrato_pago ON renta_contrato (pago_flow_id) WHERE pago_flow_id IS NOT NULL;

-- ── 2. Flow ─────────────────────────────────────────────────────────────────
ALTER TABLE pago_flow DROP CONSTRAINT IF EXISTS pago_flow_origen_check;
ALTER TABLE pago_flow ADD CONSTRAINT pago_flow_origen_check
    CHECK (origen IN ('cobro', 'whatsapp', 'manual', 'historico', 'oficina_virtual', 'renta'));

-- ── 3. El historial ─────────────────────────────────────────────────────────
ALTER TABLE renta_evento DROP CONSTRAINT IF EXISTS renta_evento_tipo_check;
ALTER TABLE renta_evento ADD CONSTRAINT renta_evento_tipo_check
    CHECK (tipo IN ('apertura', 'envio', 'reenvio', 'revisado', 'novedad',
                    'servicio', 'pago', 'factura', 'recordatorio'));

-- ── 4. Las externas ─────────────────────────────────────────────────────────
ALTER TABLE renta_formulario ALTER COLUMN empresa_id DROP NOT NULL;
ALTER TABLE renta_formulario ADD COLUMN IF NOT EXISTS rut_hash      varchar(128);
ALTER TABLE renta_formulario ADD COLUMN IF NOT EXISTS rut_encrypted text;
ALTER TABLE renta_formulario ADD COLUMN IF NOT EXISTS razon_social  varchar(255);
ALTER TABLE renta_formulario ADD COLUMN IF NOT EXISTS alta_estado   varchar(16)
    CHECK (alta_estado IN ('por_dar_de_alta', 'dada_de_alta', 'descartada'));
ALTER TABLE renta_formulario ADD COLUMN IF NOT EXISTS alta_at       timestamptz;
ALTER TABLE renta_formulario ADD COLUMN IF NOT EXISTS alta_por      varchar(120);
ALTER TABLE renta_formulario DROP CONSTRAINT IF EXISTS renta_formulario_empresa_o_rut;
ALTER TABLE renta_formulario ADD CONSTRAINT renta_formulario_empresa_o_rut
    CHECK (empresa_id IS NOT NULL OR (rut_hash IS NOT NULL AND razon_social IS NOT NULL AND alta_estado IS NOT NULL));
-- Las versiones de una externa, mientras no tenga ficha: una numeración por RUT.
CREATE UNIQUE INDEX IF NOT EXISTS uq_renta_formulario_externa
    ON renta_formulario (organizacion_id, rut_hash, anio_tributario, version) WHERE empresa_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_renta_formulario_rut ON renta_formulario (rut_hash, anio_tributario) WHERE rut_hash IS NOT NULL;

COMMIT;
