-- ============================================================================
-- COBRO CON TARJETA · LA AUTORIZACIÓN Y EL PEDIDO DE COBRO · 23-12-2026
-- ----------------------------------------------------------------------------
-- docs/cobro-automatico-100-requerimientos.md, puntos 07, 11, 26 y 72.
--
-- 1. flow_inscripcion.autorizacion_*   qué texto vio el cliente al registrar su
--    tarjeta, qué versión, cuándo, desde qué IP y con qué navegador. Es la
--    respuesta a «yo no autoricé este cobro».
-- 2. flow_inscripcion.tipo             'factura' (desde el correo) o 'cambio'
--    (desde «Mi tarjeta»). Ninguna cobra nada: solo se guarda la tarjeta.
-- 3. cargo_tarjeta.doble_avisado_at    el posible doble pago se avisa UNA vez.
-- 4. cargo_solicitud                   EL PEDIDO DE COBRO: qué factura, por cuánto,
--    para qué día y quién lo pidió. Lo decidió Felipe el 23-12-2026: sin un pedido
--    nunca se carga una tarjeta, y pasan 1 o 2 días para poder cancelarlo.
--    La base también lo exige: un cargo nuevo sin pedido no se puede guardar.
--
-- Solo agrega. Se puede correr más de una vez.
-- NO HACE FALTA para desplegar: con el cobro con tarjeta apagado nada la usa, y sin
-- ella no se ofrece registrar la tarjeta aunque alguien prenda el interruptor.
-- Deshacer: ROLLBACK_2026-12-23_tarjeta_autorizacion.sql
-- ============================================================================
BEGIN;
SET LOCAL lock_timeout = '3s';

ALTER TABLE flow_inscripcion ADD COLUMN IF NOT EXISTS tipo varchar(10) NOT NULL DEFAULT 'factura';
ALTER TABLE flow_inscripcion ADD COLUMN IF NOT EXISTS autorizacion_version varchar(20);
ALTER TABLE flow_inscripcion ADD COLUMN IF NOT EXISTS autorizacion_texto text;
ALTER TABLE flow_inscripcion ADD COLUMN IF NOT EXISTS autorizacion_ip varchar(64);
ALTER TABLE flow_inscripcion ADD COLUMN IF NOT EXISTS autorizacion_agente varchar(300);
ALTER TABLE flow_inscripcion ADD COLUMN IF NOT EXISTS autorizacion_at timestamptz;

ALTER TABLE flow_inscripcion DROP CONSTRAINT IF EXISTS flow_inscripcion_tipo_check;
ALTER TABLE flow_inscripcion ADD CONSTRAINT flow_inscripcion_tipo_check CHECK (tipo IN ('factura', 'cambio'));

ALTER TABLE cargo_tarjeta ADD COLUMN IF NOT EXISTS doble_avisado_at timestamptz;

CREATE TABLE IF NOT EXISTS cargo_solicitud (
    id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organizacion_id   uuid REFERENCES organizacion(id) ON DELETE SET NULL,
    empresa_id        uuid NOT NULL REFERENCES empresa(id) ON DELETE CASCADE,
    cobro_id          uuid NOT NULL REFERENCES cobro_mensual(id) ON DELETE CASCADE,
    -- Lo que vio quien lo pidió. Si el saldo cambia, no se cobra.
    monto             numeric(14,0) NOT NULL CHECK (monto > 0),
    cobrar_el         date NOT NULL,
    -- programada: se cobra en su día · cobrada · rechazada (dos veces)
    -- cancelada: la quitó una persona · detenida: dejó de corresponder (ver motivo)
    estado            varchar(12) NOT NULL DEFAULT 'programada'
                      CHECK (estado IN ('programada', 'cobrada', 'rechazada', 'cancelada', 'detenida')),
    motivo            text,
    pedida_por        varchar(120),
    cerrada_por       varchar(120),
    -- Cuándo se le avisó al cliente por correo (si se le avisó).
    avisada_at        timestamptz,
    created_at        timestamptz NOT NULL DEFAULT now(),
    updated_at        timestamptz NOT NULL DEFAULT now()
);
-- Un solo pedido vigente por factura.
CREATE UNIQUE INDEX IF NOT EXISTS uq_cargo_solicitud_vigente ON cargo_solicitud (cobro_id) WHERE estado = 'programada';
CREATE INDEX IF NOT EXISTS idx_cargo_solicitud_org ON cargo_solicitud (organizacion_id, created_at DESC);

-- De qué pedido es cada cargo: vuelta 1 = el cargo, 2 = el reintento.
ALTER TABLE cargo_tarjeta ADD COLUMN IF NOT EXISTS solicitud_id uuid REFERENCES cargo_solicitud(id);
ALTER TABLE cargo_tarjeta ADD COLUMN IF NOT EXISTS vuelta smallint;
CREATE UNIQUE INDEX IF NOT EXISTS uq_cargo_tarjeta_vuelta ON cargo_tarjeta (solicitud_id, vuelta);
ALTER TABLE cargo_tarjeta DROP CONSTRAINT IF EXISTS cargo_tarjeta_con_pedido_check;
ALTER TABLE cargo_tarjeta ADD CONSTRAINT cargo_tarjeta_con_pedido_check
    CHECK (solicitud_id IS NOT NULL AND vuelta IS NOT NULL) NOT VALID;

ALTER TABLE cargo_solicitud ENABLE ROW LEVEL SECURITY;

COMMIT;
