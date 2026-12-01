-- ============================================================================
-- COTIZACIONES · 01-12-2026
-- ----------------------------------------------------------------------------
-- Tarea «VENTA · Cotizaciones»: «Propuesta enviada» era solo una etapa del
-- embudo, sin documento. Una cotización se arma desde el prospecto con planes
-- del catálogo (o líneas libres), se envía por correo o WhatsApp y queda en su
-- ficha. Al enviarla, el prospecto avanza a «Propuesta enviada».
--
-- `items` es la foto de lo cotizado (nombre y precio de ESE día): si mañana
-- cambia el precio del plan, la cotización enviada no cambia.
--
-- Solo crea una tabla nueva: el código anterior sigue igual.
-- Idempotente. Deshacer: ROLLBACK_2026-12-01_cotizaciones.sql
-- ============================================================================
BEGIN;

CREATE TABLE IF NOT EXISTS cotizacion (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organizacion_id  uuid REFERENCES organizacion(id),
    persona_id       uuid NOT NULL REFERENCES persona(id) ON DELETE CASCADE,
    numero           integer NOT NULL,
    -- [{ planId, descripcion, periodicidad, cantidad, precioNeto }]
    items            jsonb NOT NULL DEFAULT '[]'::jsonb,
    afecta_iva       boolean NOT NULL DEFAULT true,
    neto             numeric(14,0) NOT NULL DEFAULT 0,
    iva              numeric(14,0) NOT NULL DEFAULT 0,
    total            numeric(14,0) NOT NULL DEFAULT 0,
    validez_dias     integer NOT NULL DEFAULT 15 CHECK (validez_dias BETWEEN 1 AND 180),
    notas            text,
    estado           varchar(20) NOT NULL DEFAULT 'borrador'
                     CHECK (estado IN ('borrador', 'enviada', 'aceptada', 'rechazada')),
    canal_envio      varchar(20) CHECK (canal_envio IS NULL OR canal_envio IN ('correo', 'whatsapp')),
    enviada_a        text,
    enviada_at       timestamptz,
    respondida_at    timestamptz,
    creado_por       uuid REFERENCES usuario(id) ON DELETE SET NULL,
    creado_por_nombre varchar(255),
    created_at       timestamptz NOT NULL DEFAULT now(),
    updated_at       timestamptz NOT NULL DEFAULT now(),
    UNIQUE (organizacion_id, numero)
);

CREATE INDEX IF NOT EXISTS cotizacion_persona_idx ON cotizacion (persona_id, created_at DESC);

COMMIT;
