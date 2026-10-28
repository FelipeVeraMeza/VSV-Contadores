-- GESTIÓN DE COBRANZA · 27-10-2026
--
-- Pedido de Felipe: las 31 mejoras de la cobranza. Esta migración da dónde
-- guardar lo que hoy no tiene lugar:
--   · cobro_gestion: cada contacto de cobranza (nota, llamada, WhatsApp,
--     correo) y las PROMESAS de pago («paga el viernes 30»), con su estado.
--     Con esto la fila del Cobro del Mes dice cuándo se le habló por última
--     vez y avisa cuando una promesa venció sin pago.
--   · saldo_favor: lo que un cliente pagó de más. Antes el abono que pasaba el
--     total se rechazaba y la diferencia quedaba en un papel.
--   · cobranza_config: los recordatorios programados (días 5, 10 y 20) de cada
--     organización. APAGADOS por defecto: nada sale solo hasta que alguien los
--     active desde la pantalla.
-- Solo agrega tablas; no toca ninguna existente. Idempotente.

CREATE TABLE IF NOT EXISTS cobro_gestion (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organizacion_id uuid REFERENCES organizacion(id) ON DELETE SET NULL,
    empresa_id      uuid NOT NULL REFERENCES empresa(id) ON DELETE CASCADE,
    cobro_id        uuid REFERENCES cobro_mensual(id) ON DELETE SET NULL,
    tipo            varchar(20) NOT NULL
                    CHECK (tipo IN ('nota', 'llamada', 'whatsapp', 'correo', 'promesa', 'suspension', 'reversion')),
    texto           text,
    promesa_fecha   date,
    promesa_monto   numeric,
    promesa_estado  varchar(12) CHECK (promesa_estado IN ('pendiente', 'cumplida', 'incumplida')),
    usuario_id      uuid REFERENCES usuario(id) ON DELETE SET NULL,
    usuario_nombre  varchar(120),
    created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS cobro_gestion_empresa_idx ON cobro_gestion (empresa_id, created_at DESC);
CREATE INDEX IF NOT EXISTS cobro_gestion_promesas_idx ON cobro_gestion (organizacion_id, promesa_fecha)
    WHERE tipo = 'promesa' AND promesa_estado = 'pendiente';

CREATE TABLE IF NOT EXISTS saldo_favor (
    id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organizacion_id   uuid REFERENCES organizacion(id) ON DELETE SET NULL,
    empresa_id        uuid NOT NULL REFERENCES empresa(id) ON DELETE CASCADE,
    monto             numeric NOT NULL CHECK (monto > 0),
    origen_cobro_id   uuid REFERENCES cobro_mensual(id) ON DELETE SET NULL,
    aplicado_cobro_id uuid REFERENCES cobro_mensual(id) ON DELETE SET NULL,
    estado            varchar(12) NOT NULL DEFAULT 'disponible' CHECK (estado IN ('disponible', 'aplicado')),
    nota              text,
    usuario_nombre    varchar(120),
    created_at        timestamptz NOT NULL DEFAULT now(),
    aplicado_at       timestamptz
);
CREATE INDEX IF NOT EXISTS saldo_favor_empresa_idx ON saldo_favor (empresa_id) WHERE estado = 'disponible';

CREATE TABLE IF NOT EXISTS cobranza_config (
    organizacion_id uuid PRIMARY KEY REFERENCES organizacion(id) ON DELETE CASCADE,
    activo          boolean NOT NULL DEFAULT false,
    dias            int[] NOT NULL DEFAULT '{5,10,20}',
    ultimo_envio    date,
    ultimo_resultado text,
    updated_por     varchar(120),
    updated_at      timestamptz NOT NULL DEFAULT now()
);
