-- TESORERÍA · 05-12-2026
-- Las 50 mejoras de Bancos (docs/bancos-50-mejoras.md). Solo AGREGA tablas, sin
-- llaves foráneas hacia las existentes (no las bloquea al crearse). Idempotente.
--   · pagador_conocido      a qué empresa corresponde cada pagador de la cartola
--   · movimiento_detalle    en qué se fue cada egreso y con qué documento calza
--   · regla_egreso          la categoría de cada destinatario, para no repetirla
--   · banco_cierre          meses cerrados: no se cambian sin reabrir
--   · tesoreria_compromiso  pagos fijos del mes (arriendo, sueldos, cotizaciones)
--   · tesoreria_config      saldo mínimo, avisos y asiento automático (apagado)

CREATE TABLE IF NOT EXISTS pagador_conocido (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organizacion_id uuid NOT NULL,
    llave           varchar(80) NOT NULL,
    empresa_id      uuid NOT NULL,
    usos            int NOT NULL DEFAULT 1,
    creado_nombre   varchar(120),
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now(),
    UNIQUE (organizacion_id, llave, empresa_id)
);

CREATE TABLE IF NOT EXISTS movimiento_detalle (
    movimiento_id   uuid PRIMARY KEY,
    organizacion_id uuid,
    categoria       varchar(30) NOT NULL,
    destinatario    varchar(120),
    nota            text,
    documento_tipo  varchar(20),
    documento_id    uuid,
    documento_texto varchar(200),
    comprobante_id  uuid,
    usuario_id      uuid,
    usuario_nombre  varchar(120),
    updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS movimiento_detalle_doc_idx ON movimiento_detalle (documento_tipo, documento_id)
    WHERE documento_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS regla_egreso (
    organizacion_id uuid NOT NULL,
    llave           varchar(80) NOT NULL,
    categoria       varchar(30) NOT NULL,
    updated_at      timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (organizacion_id, llave)
);

CREATE TABLE IF NOT EXISTS banco_cierre (
    cuenta_id      uuid NOT NULL,
    periodo        varchar(7) NOT NULL CHECK (periodo ~ '^\d{4}-\d{2}$'),
    resumen        jsonb NOT NULL DEFAULT '{}',
    cerrado_nombre varchar(120),
    cerrado_at     timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (cuenta_id, periodo)
);

CREATE TABLE IF NOT EXISTS tesoreria_compromiso (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organizacion_id uuid NOT NULL,
    nombre          varchar(120) NOT NULL,
    categoria       varchar(30) NOT NULL DEFAULT 'otro',
    monto           numeric NOT NULL CHECK (monto > 0),
    dia             int NOT NULL CHECK (dia BETWEEN 1 AND 31),
    activo          boolean NOT NULL DEFAULT true,
    creado_nombre   varchar(120),
    created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS tesoreria_compromiso_org_idx ON tesoreria_compromiso (organizacion_id) WHERE activo;

CREATE TABLE IF NOT EXISTS tesoreria_config (
    organizacion_id    uuid PRIMARY KEY,
    saldo_minimo       numeric NOT NULL DEFAULT 50000 CHECK (saldo_minimo >= 0),
    avisos             boolean NOT NULL DEFAULT true,
    asiento_automatico boolean NOT NULL DEFAULT false,
    ultimo_resumen     date,
    ultima_alerta      date,
    updated_nombre     varchar(120),
    updated_at         timestamptz NOT NULL DEFAULT now()
);

-- Supabase expone las tablas de public por su API: sin RLS cualquiera con la
-- llave pública podría leerlas. El sistema entra como dueño y no le afecta.
ALTER TABLE pagador_conocido     ENABLE ROW LEVEL SECURITY;
ALTER TABLE movimiento_detalle   ENABLE ROW LEVEL SECURITY;
ALTER TABLE regla_egreso         ENABLE ROW LEVEL SECURITY;
ALTER TABLE banco_cierre         ENABLE ROW LEVEL SECURITY;
ALTER TABLE tesoreria_compromiso ENABLE ROW LEVEL SECURITY;
ALTER TABLE tesoreria_config     ENABLE ROW LEVEL SECURITY;
