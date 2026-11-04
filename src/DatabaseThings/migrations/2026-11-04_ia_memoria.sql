-- ===================================================================================
-- 2026-11-04 · La memoria de VSV AI vive en la base
-- ===================================================================================
-- POR QUÉ
-- El conocimiento (160 preguntas), las frases de entrenamiento y el modelo entrenado
-- estaban en archivos: cualquier cambio exigía desplegar. Acá queda lo que VSV AI
-- sabe y aprende; en el código queda solo el motor que lo usa.
--
-- QUÉ AGREGA: cinco tablas nuevas. No altera ni borra ninguna tabla existente.
-- `ia_conocimiento` ya existe en producción, creada desde el código y sin migración:
-- se documenta acá con IF NOT EXISTS para que un ambiente nuevo la tenga. Sigue
-- guardando las notas sueltas («TELEX paga después del 10»).
--
-- ACCESO: solo administradores, por /api/asistente. VSV AI no tiene credenciales de
-- base: lee y escribe por la API con la sesión de quien pregunta.
--
-- organizacion_id NULL = conocimiento general de VSV, lo administra la organización
-- dueña de la empresa principal. Con valor = es de esa organización y de nadie más.
--
-- Idempotente. Reversa: ROLLBACK_2026-11-04_ia_memoria.sql
-- ===================================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS ia_conocimiento (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organizacion_id uuid,
    usuario_id      uuid REFERENCES usuario(id) ON DELETE SET NULL,
    autor_nombre    varchar(200),
    alcance         varchar(12) NOT NULL DEFAULT 'equipo',
    tema            varchar(60),
    texto           text NOT NULL,
    origen          varchar(20) NOT NULL DEFAULT 'conversacion',
    activo          boolean NOT NULL DEFAULT true,
    created_at      timestamptz NOT NULL DEFAULT NOW(),
    olvidado_at     timestamptz,
    olvidado_por    varchar(200)
);
CREATE INDEX IF NOT EXISTS idx_ia_conocimiento_org
    ON ia_conocimiento (organizacion_id, activo, created_at DESC);


-- ── La base de conocimiento ─────────────────────────────────────────────────────
-- Una corrección no pisa la fila: crea otra con `reemplaza_a` y la anterior queda
-- como 'reemplazada'. Si un dato legal salió mal, se puede ver qué decía y desde cuándo.
CREATE TABLE IF NOT EXISTS ia_base_conocimiento (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organizacion_id  uuid REFERENCES organizacion(id) ON DELETE CASCADE,
    clave            varchar(160) NOT NULL,
    pregunta         text NOT NULL,
    formas           jsonb NOT NULL DEFAULT '[]'::jsonb,
    frase_prueba     text,          -- mide si entiende lo que no vio: no se usa para responder
    respuesta        text NOT NULL,
    fuente_nombre    text NOT NULL,
    fuente_url       text,
    nivel            varchar(12) NOT NULL
                     CHECK (nivel IN ('oficial', 'secundaria', 'general', 'sistema', 'equipo')),
    caduca_el        date,          -- desde esa fecha la respuesta avisa que puede estar vieja
    estado           varchar(12) NOT NULL DEFAULT 'activa'
                     CHECK (estado IN ('activa', 'reemplazada', 'retirada')),
    reemplaza_a      uuid REFERENCES ia_base_conocimiento(id) ON DELETE SET NULL,
    creado_nombre    varchar(200),
    revisado_por     uuid REFERENCES usuario(id) ON DELETE SET NULL,
    revisado_nombre  varchar(200),
    revisado_at      timestamptz,
    created_at       timestamptz NOT NULL DEFAULT NOW(),
    updated_at       timestamptz NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_ia_base_clave_activa
    ON ia_base_conocimiento (COALESCE(organizacion_id, '00000000-0000-0000-0000-000000000000'::uuid), clave)
    WHERE estado = 'activa';
CREATE INDEX IF NOT EXISTS idx_ia_base_org
    ON ia_base_conocimiento (organizacion_id, estado);
CREATE INDEX IF NOT EXISTS idx_ia_base_caduca
    ON ia_base_conocimiento (caduca_el) WHERE estado = 'activa' AND caduca_el IS NOT NULL;


-- ── Lo que se le enseña ─────────────────────────────────────────────────────────
-- «Si preguntan X, responde Y» y «X significa Y», por organización.
-- `sinonimo` es conocimiento general del negocio («formulario 29» = «f29»): texto
-- literal, nunca una expresión regular, y es el único tipo sin organización.
CREATE TABLE IF NOT EXISTS ia_regla (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organizacion_id  uuid REFERENCES organizacion(id) ON DELETE CASCADE,
    usuario_id       uuid REFERENCES usuario(id) ON DELETE SET NULL,
    autor_nombre     varchar(200),
    alcance          varchar(12) NOT NULL DEFAULT 'equipo' CHECK (alcance IN ('equipo', 'personal')),
    tipo             varchar(12) NOT NULL CHECK (tipo IN ('significa', 'responde', 'sinonimo')),
    origen           text NOT NULL,
    origen_norm      text NOT NULL,
    destino          text NOT NULL,
    orden            integer NOT NULL DEFAULT 0,
    estado           varchar(12) NOT NULL DEFAULT 'activa' CHECK (estado IN ('activa', 'olvidada')),
    olvidado_por     varchar(200),
    olvidado_at      timestamptz,
    created_at       timestamptz NOT NULL DEFAULT NOW(),
    updated_at       timestamptz NOT NULL DEFAULT NOW(),
    CONSTRAINT ia_regla_solo_sinonimo_es_general CHECK (organizacion_id IS NOT NULL OR tipo = 'sinonimo')
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_ia_regla_activa
    ON ia_regla (COALESCE(organizacion_id, '00000000-0000-0000-0000-000000000000'::uuid),
                 alcance,
                 (CASE WHEN alcance = 'personal' THEN usuario_id END),
                 tipo, origen_norm)
    WHERE estado = 'activa';
CREATE INDEX IF NOT EXISTS idx_ia_regla_org
    ON ia_regla (organizacion_id, estado, tipo);


-- ── Lo que pasó con cada pregunta ───────────────────────────────────────────────
-- Enmascarada al guardarla (RUT, correos, teléfonos, claves) y sin la respuesta: las
-- cifras del negocio no se copian acá. `borrar_el` la saca a los 90 días.
CREATE TABLE IF NOT EXISTS ia_interaccion (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organizacion_id  uuid NOT NULL REFERENCES organizacion(id) ON DELETE CASCADE,
    usuario_id       uuid REFERENCES usuario(id) ON DELETE SET NULL,
    pregunta         text NOT NULL,
    pregunta_norm    text NOT NULL,
    intencion        varchar(60),
    seguridad        numeric(5, 4),
    herramienta      varchar(80),
    resultado        varchar(12) NOT NULL
                     CHECK (resultado IN ('respondio', 'aclaro', 'no_supo', 'rechazo', 'enseno', 'error')),
    modelo_version   integer,
    ms               integer,
    corregida        boolean NOT NULL DEFAULT false,
    corregida_at     timestamptz,
    created_at       timestamptz NOT NULL DEFAULT NOW(),
    borrar_el        timestamptz NOT NULL DEFAULT (NOW() + INTERVAL '90 days')
);
CREATE INDEX IF NOT EXISTS idx_ia_interaccion_org
    ON ia_interaccion (organizacion_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ia_interaccion_borrar
    ON ia_interaccion (borrar_el);


-- ── Frases para entrenar y para medir ───────────────────────────────────────────
-- `uso = 'medir'` nunca entra al entrenamiento: es lo que hace que la medición de un
-- candidato no sea memoria. Solo se entrena con lo que una persona aprobó.
CREATE TABLE IF NOT EXISTS ia_ejemplo (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organizacion_id  uuid REFERENCES organizacion(id) ON DELETE CASCADE,
    frase            text NOT NULL,
    frase_norm       text NOT NULL,
    intencion        varchar(60) NOT NULL,
    estado           varchar(12) NOT NULL DEFAULT 'pendiente'
                     CHECK (estado IN ('pendiente', 'aprobado', 'rechazado')),
    uso              varchar(10) NOT NULL DEFAULT 'entrenar' CHECK (uso IN ('entrenar', 'medir')),
    origen           varchar(12) NOT NULL DEFAULT 'manual'
                     CHECK (origen IN ('semilla', 'gramatica', 'base', 'correccion', 'manual', 'real')),
    interaccion_id   uuid REFERENCES ia_interaccion(id) ON DELETE SET NULL,
    propuesto_por    uuid REFERENCES usuario(id) ON DELETE SET NULL,
    propuesto_nombre varchar(200),
    revisado_por     uuid REFERENCES usuario(id) ON DELETE SET NULL,
    revisado_nombre  varchar(200),
    revisado_at      timestamptz,
    created_at       timestamptz NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_ia_ejemplo_frase
    ON ia_ejemplo (frase_norm, intencion, uso);
CREATE INDEX IF NOT EXISTS idx_ia_ejemplo_estado
    ON ia_ejemplo (organizacion_id, estado, uso);


-- ── Cada versión entrenada ──────────────────────────────────────────────────────
-- Volver atrás es activar una versión anterior: no hace falta desplegar. El índice
-- único impide dos modelos activos a la vez.
CREATE TABLE IF NOT EXISTS ia_modelo (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    version          integer GENERATED ALWAYS AS IDENTITY,
    estado           varchar(12) NOT NULL DEFAULT 'candidato'
                     CHECK (estado IN ('candidato', 'activo', 'retirado', 'descartado')),
    artefacto        bytea,         -- JSON comprimido con gzip. Solo se conservan los últimos
    sha256           char(64) NOT NULL,
    tamano           integer NOT NULL,
    frases           integer,
    clases           integer,
    metricas         jsonb NOT NULL DEFAULT '{}'::jsonb,
    creado_por       uuid REFERENCES usuario(id) ON DELETE SET NULL,
    creado_nombre    varchar(200),
    activado_por     uuid REFERENCES usuario(id) ON DELETE SET NULL,
    activado_nombre  varchar(200),
    activado_at      timestamptz,
    motivo           text,
    created_at       timestamptz NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_ia_modelo_un_activo
    ON ia_modelo (estado) WHERE estado = 'activo';
CREATE UNIQUE INDEX IF NOT EXISTS ux_ia_modelo_version
    ON ia_modelo (version);

COMMIT;
