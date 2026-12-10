-- ============================================================================
-- COBRO AUTOMÁTICO CON TARJETA INSCRITA EN FLOW · 09-12-2026
-- ----------------------------------------------------------------------------
-- Plan: docs/plan-flow-cargo-automatico.md
--
-- 1. flow_cliente       la tarjeta de cada empresa: su cliente en Flow, si está
--                       inscrita, tipo y últimos 4 dígitos (nunca el número),
--                       pausa de un mes y baja.
-- 2. flow_inscripcion   el enlace «Pagar con tarjeta» del correo: uno por
--                       factura, de un solo uso y con vencimiento. Se guarda el
--                       HASH del token, no el token.
-- 3. cargo_tarjeta      cada intento de cargo a la tarjeta, con su número de
--                       orden fijo (TJ-<factura>-<intento>). UNIQUE por factura e
--                       intento: dos corridas no pueden cobrar dos veces.
-- 4. cargo_corrida      una corrida del cargo automático por organización y día.
--                       Es el candado entre servidores (Railway y local): no se
--                       usan candados de sesión porque la base va por un pooler.
-- 5. pago_flow.origen   admite 'tarjeta': el cargo queda en «Pagos por aprobar»
--                       ligado a su factura, como coincidencia exacta.
--
-- Solo agrega. Se puede correr más de una vez.
-- Deshacer: ROLLBACK_2026-12-09_flow_tarjeta.sql
-- ============================================================================
BEGIN;
SET LOCAL lock_timeout = '3s';

-- ── 1. La tarjeta de cada empresa ───────────────────────────────────────────
CREATE TABLE IF NOT EXISTS flow_cliente (
    id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organizacion_id   uuid REFERENCES organizacion(id) ON DELETE SET NULL,
    empresa_id        uuid NOT NULL REFERENCES empresa(id) ON DELETE CASCADE,
    -- El cliente en Flow (cus_...). Uno por empresa.
    customer_id       varchar(60) UNIQUE,
    email             varchar(200),
    estado            varchar(12) NOT NULL DEFAULT 'sin_tarjeta'
                      CHECK (estado IN ('sin_tarjeta', 'inscrita', 'baja')),
    tarjeta_tipo      varchar(40),
    tarjeta_ultimos   varchar(4),
    inscrita_at       timestamptz,
    -- «No cobrar este mes» (RQ-20): el mes de pago (primer día) que se salta.
    pausa_mes         date,
    pausa_motivo      text,
    pausa_por         varchar(120),
    baja_at           timestamptz,
    baja_por          varchar(120),
    created_at        timestamptz NOT NULL DEFAULT now(),
    updated_at        timestamptz NOT NULL DEFAULT now(),
    UNIQUE (organizacion_id, empresa_id)
);
CREATE INDEX IF NOT EXISTS idx_flow_cliente_inscritas ON flow_cliente (organizacion_id) WHERE estado = 'inscrita';

-- ── 2. El enlace «Pagar con tarjeta» ────────────────────────────────────────
CREATE TABLE IF NOT EXISTS flow_inscripcion (
    id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organizacion_id   uuid REFERENCES organizacion(id) ON DELETE SET NULL,
    empresa_id        uuid NOT NULL REFERENCES empresa(id) ON DELETE CASCADE,
    -- La factura que se cobra al volver de inscribir (puede no haber).
    cobro_id          uuid REFERENCES cobro_mensual(id) ON DELETE SET NULL,
    token_hash        varchar(128) NOT NULL UNIQUE,
    -- El token que devuelve Flow al iniciar la inscripción: con él vuelve.
    flow_token        varchar(120) UNIQUE,
    estado            varchar(10) NOT NULL DEFAULT 'abierta'
                      CHECK (estado IN ('abierta', 'en_flow', 'usada', 'fallida')),
    resultado         text,
    vence_at          timestamptz NOT NULL,
    usada_at          timestamptz,
    created_at        timestamptz NOT NULL DEFAULT now(),
    updated_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_flow_inscripcion_cobro ON flow_inscripcion (cobro_id) WHERE cobro_id IS NOT NULL;

-- ── 3. Cada intento de cargo ────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS cargo_tarjeta (
    id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organizacion_id   uuid REFERENCES organizacion(id) ON DELETE SET NULL,
    empresa_id        uuid NOT NULL REFERENCES empresa(id) ON DELETE CASCADE,
    cobro_id          uuid NOT NULL REFERENCES cobro_mensual(id) ON DELETE CASCADE,
    -- 0 = al inscribir la tarjeta pagando; 1 = día 3; 2 = reintento del día 5;
    -- 3+ = «Cobrar ahora» a mano.
    intento           smallint NOT NULL CHECK (intento >= 0),
    commerce_order    varchar(45) NOT NULL UNIQUE,
    monto             numeric(14,0) NOT NULL CHECK (monto > 0),
    -- creando: se pidió a Flow y no se sabe todavía (si queda así, es «dudoso»).
    estado            varchar(10) NOT NULL DEFAULT 'creando'
                      CHECK (estado IN ('creando', 'pagado', 'rechazado', 'dudoso', 'error')),
    origen            varchar(12) NOT NULL CHECK (origen IN ('inscripcion', 'automatico', 'manual')),
    error_codigo      varchar(20),
    error_mensaje     text,
    pago_flow_id      uuid REFERENCES pago_flow(id) ON DELETE SET NULL,
    creado_por        varchar(120),
    created_at        timestamptz NOT NULL DEFAULT now(),
    updated_at        timestamptz NOT NULL DEFAULT now(),
    UNIQUE (cobro_id, intento)
);
CREATE INDEX IF NOT EXISTS idx_cargo_tarjeta_org ON cargo_tarjeta (organizacion_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_cargo_tarjeta_pendientes ON cargo_tarjeta (estado) WHERE estado IN ('creando', 'dudoso');

-- ── 4. Una corrida por día ──────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS cargo_corrida (
    id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organizacion_id   uuid NOT NULL REFERENCES organizacion(id) ON DELETE CASCADE,
    dia               date NOT NULL,
    estado            varchar(10) NOT NULL DEFAULT 'corriendo'
                      CHECK (estado IN ('corriendo', 'hecha', 'fallida', 'omitida')),
    resultado         jsonb,
    created_at        timestamptz NOT NULL DEFAULT now(),
    updated_at        timestamptz NOT NULL DEFAULT now(),
    UNIQUE (organizacion_id, dia)
);

-- ── 5. Flow ─────────────────────────────────────────────────────────────────
ALTER TABLE pago_flow DROP CONSTRAINT IF EXISTS pago_flow_origen_check;
ALTER TABLE pago_flow ADD CONSTRAINT pago_flow_origen_check
    CHECK (origen IN ('cobro', 'whatsapp', 'manual', 'historico', 'oficina_virtual', 'renta', 'tarjeta'));

ALTER TABLE flow_cliente ENABLE ROW LEVEL SECURITY;
ALTER TABLE flow_inscripcion ENABLE ROW LEVEL SECURITY;
ALTER TABLE cargo_tarjeta ENABLE ROW LEVEL SECURITY;
ALTER TABLE cargo_corrida ENABLE ROW LEVEL SECURITY;

COMMIT;
