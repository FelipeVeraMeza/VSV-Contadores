-- ============================================================================
-- CORREO · AUTOMATIZACIONES, PREFERENCIAS Y CONTROL · 05-12-2026
-- Solo agrega. Se puede correr más de una vez. Requiere 2026-12-04_correo_resend_pro.
-- Deshacer: ROLLBACK_2026-12-05_correo_reglas.sql
-- ============================================================================
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Un interruptor por automatización. Sin fila = apagada.
-- activa_desde: solo actúa sobre lo que pase DESPUÉS de prenderla.
CREATE TABLE IF NOT EXISTS correo_regla (
    organizacion_id uuid NOT NULL REFERENCES organizacion(id) ON DELETE CASCADE,
    clave           varchar(40) NOT NULL,
    activa          boolean NOT NULL DEFAULT false,
    activa_desde    timestamptz,
    config          jsonb NOT NULL DEFAULT '{}'::jsonb,
    updated_por     varchar(120),
    updated_at      timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (organizacion_id, clave)
);
-- Lo que cada automatización ya hizo: nunca dos veces lo mismo.
CREATE TABLE IF NOT EXISTS correo_regla_hecho (
    organizacion_id uuid NOT NULL REFERENCES organizacion(id) ON DELETE CASCADE,
    clave           varchar(40) NOT NULL,
    objeto          varchar(120) NOT NULL,
    created_at      timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (organizacion_id, clave, objeto)
);
-- Clientes que apretaron «Me interesa».
CREATE TABLE IF NOT EXISTS correo_interes (
    envio_id        uuid PRIMARY KEY REFERENCES correo_envio(id) ON DELETE CASCADE,
    organizacion_id uuid REFERENCES organizacion(id) ON DELETE CASCADE,
    empresa_id      uuid REFERENCES empresa(id) ON DELETE SET NULL,
    tarea_id        uuid,
    horario         varchar(200),
    created_at      timestamptz NOT NULL DEFAULT now()
);
-- Qué quiere recibir cada persona. acepta_at = dijo que sí, con su fecha.
CREATE TABLE IF NOT EXISTS correo_preferencia (
    organizacion_id uuid REFERENCES organizacion(id) ON DELETE CASCADE,
    correo          varchar(320) NOT NULL,
    ofertas         boolean NOT NULL,
    acepta_at       timestamptz,
    updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_correo_preferencia ON correo_preferencia (organizacion_id, lower(correo));
-- Segunda aprobación de un envío grande.
CREATE TABLE IF NOT EXISTS correo_aprobacion (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organizacion_id uuid REFERENCES organizacion(id) ON DELETE CASCADE,
    huella          varchar(64) NOT NULL,
    asunto          varchar(300), cuerpo text, total integer, motivo varchar(120),
    estado          varchar(12) NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente','aprobada','rechazada')),
    pedida_por      uuid REFERENCES usuario(id) ON DELETE SET NULL,
    revisada_por    uuid REFERENCES usuario(id) ON DELETE SET NULL,
    created_at      timestamptz NOT NULL DEFAULT now(), revisada_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_correo_aprobacion_pendiente ON correo_aprobacion (organizacion_id, huella) WHERE estado = 'pendiente';
-- Versiones anteriores de las plantillas y archivos para reutilizar.
CREATE TABLE IF NOT EXISTS correo_plantilla_version (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    plantilla_id    uuid NOT NULL REFERENCES correo_plantilla(id) ON DELETE CASCADE,
    asunto varchar(300), cuerpo text, guardada_por varchar(120), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_plantilla_version ON correo_plantilla_version (plantilla_id, created_at DESC);
CREATE TABLE IF NOT EXISTS correo_archivo (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organizacion_id uuid REFERENCES organizacion(id) ON DELETE CASCADE,
    nombre varchar(200) NOT NULL, tamano integer NOT NULL, contenido text NOT NULL,
    subido_por varchar(120), created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE correo_envio
    ADD COLUMN IF NOT EXISTS comercial boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS variante  char(1);
COMMIT;
