-- PLAN DE COBRANZA · 21-12-2026
--
-- Los 50 requerimientos de Cobranza (Felipe, 21-12-2026). Solo AGREGA; no cambia
-- ni borra nada existente. Idempotente. Sin esta migración la pantalla funciona
-- igual que antes: las funciones nuevas quedan ocultas (ver hayPlan()).
--   · cobranza_config.plan: tope de avisos, secuencia, meta y mensajes. Todo lo
--     que sale solo nace apagado.
--   · cobranza_caso: disputa, suspensión, incobrable, «no escribir por
--     WhatsApp», comprobante por revisar y acuerdo en cuotas.
--   · cobro_comprobante: el archivo que respalda un pago registrado a mano.
--   · empresa.cobranza_responsable_id: quién cobra a cada cliente (si está
--     vacío, el responsable de siempre).
--   · usuario.solo_cobranza: perfil que entra SOLO a Cobranza.
-- Vuelta atrás: ROLLBACK_2026-12-21_plan_cobranza.sql

ALTER TABLE cobranza_config ADD COLUMN IF NOT EXISTS plan jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE cobranza_config ADD COLUMN IF NOT EXISTS ultimo_reporte date;

ALTER TABLE empresa ADD COLUMN IF NOT EXISTS cobranza_responsable_id uuid REFERENCES usuario(id) ON DELETE SET NULL;
ALTER TABLE usuario ADD COLUMN IF NOT EXISTS solo_cobranza boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS cobranza_caso (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organizacion_id uuid REFERENCES organizacion(id) ON DELETE SET NULL,
    empresa_id      uuid NOT NULL REFERENCES empresa(id) ON DELETE CASCADE,
    cobro_id        uuid REFERENCES cobro_mensual(id) ON DELETE CASCADE,
    tipo            varchar(16) NOT NULL
                    CHECK (tipo IN ('disputa', 'suspension', 'incobrable', 'sin_whatsapp', 'comprobante', 'acuerdo')),
    -- pedido → aprobado → cerrado; o pedido → rechazado.
    estado          varchar(12) NOT NULL DEFAULT 'pedido' CHECK (estado IN ('pedido', 'aprobado', 'rechazado', 'cerrado')),
    motivo          text,
    detalle         jsonb NOT NULL DEFAULT '{}'::jsonb,
    pedido_por      uuid REFERENCES usuario(id) ON DELETE SET NULL,
    pedido_nombre   varchar(150),
    resuelto_por    uuid REFERENCES usuario(id) ON DELETE SET NULL,
    resuelto_nombre varchar(150),
    resuelto_at     timestamptz,
    avisado_at      timestamptz,
    created_at      timestamptz NOT NULL DEFAULT now()
);
-- Uno abierto por cliente, factura y tipo: dos clics no abren dos casos.
CREATE UNIQUE INDEX IF NOT EXISTS cobranza_caso_abierto_uq
    ON cobranza_caso (empresa_id, tipo, COALESCE(cobro_id, '00000000-0000-0000-0000-000000000000'::uuid))
    WHERE estado IN ('pedido', 'aprobado');
CREATE INDEX IF NOT EXISTS cobranza_caso_org_idx ON cobranza_caso (organizacion_id, estado);

CREATE TABLE IF NOT EXISTS cobro_comprobante (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organizacion_id uuid REFERENCES organizacion(id) ON DELETE SET NULL,
    cobro_id        uuid NOT NULL REFERENCES cobro_mensual(id) ON DELETE CASCADE,
    nombre          varchar(200) NOT NULL,
    mime            varchar(80) NOT NULL,
    tamano          int NOT NULL,
    contenido       bytea NOT NULL,
    usuario_nombre  varchar(150),
    created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS cobro_comprobante_cobro_idx ON cobro_comprobante (cobro_id);
