-- OFICINA VIRTUAL · VENTA ONLINE · 20-10-2026
--
-- QUÉ RESUELVE
-- Vender la oficina virtual anual por internet de punta a punta (Matías,
-- 19-10-2026: «solo haremos una cosa: vender oficina virtual»):
--   landing → pago con Flow → datos → borrador del contrato → aceptación →
--   firma en MiGrup → correo con el contrato firmado y los anexos.
-- Ver docs/oficina-virtual.md y docs/prompt-oficina-virtual.md.
--
-- TABLAS NUEVAS
--   ov_solicitud     el expediente: un cliente que compra, de principio a fin.
--   ov_evento        cada cambio de estado (quién, cuándo, por qué).
--   ov_documento     cada PDF del contrato. El aceptado y el firmado no se
--                    pueden modificar ni borrar (lo impide un trigger).
--   ov_anexo         los PDF que acompañan el correo final (dominio vigente,
--                    recepción final). Se suben desde el módulo: NO van a git
--                    porque traen nombres y cédulas de los dueños del inmueble.
--   ov_contenido     textos editables de la landing y del chatbot.
--   ov_chat          conversaciones del chatbot web, y sus mensajes.
--   ov_visita        las entradas a la landing con su origen (UTM), para el
--                    embudo.
--
-- Y ADEMÁS
--   pago_flow.origen admite 'oficina_virtual'. La columna era varchar(12) y
--   'oficina_virtual' tiene 15 letras: el CHECK solo no bastaba.
--   Plan «OFICINA VIRTUAL ONLINE» ($45.000 anual) en la organización de V&O.
--   NO se toca «OFICINA VIRTUAL» ($70.000): los clientes actuales conservan su
--   precio (Matías, 20-10-2026).
--
-- Idempotente: se puede correr dos veces. Deshacer: ROLLBACK_2026-10-20_oficina_virtual_venta.sql

-- ── Flow ────────────────────────────────────────────────────────────────────
ALTER TABLE pago_flow ALTER COLUMN origen TYPE varchar(20);
ALTER TABLE pago_flow DROP CONSTRAINT IF EXISTS pago_flow_origen_check;
ALTER TABLE pago_flow ADD CONSTRAINT pago_flow_origen_check
    CHECK (origen IN ('cobro', 'whatsapp', 'manual', 'historico', 'oficina_virtual'));

-- ── El expediente ───────────────────────────────────────────────────────────
-- El número del código sale de una secuencia y no de un MAX()+1: dos pagos al
-- mismo tiempo sacarían el mismo número.
CREATE SEQUENCE IF NOT EXISTS ov_solicitud_numero_seq;

CREATE TABLE IF NOT EXISTS ov_solicitud (
    id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organizacion_id     uuid REFERENCES organizacion(id) ON DELETE SET NULL,
    numero              bigint NOT NULL UNIQUE,
    codigo              varchar(20) NOT NULL UNIQUE,              -- OV-2026-0001
    -- El acceso del cliente es un token aleatorio de 32 bytes, nunca el id. Se
    -- busca por su sha256; el token mismo va cifrado con ENCRYPTION_KEY (hace
    -- falta para mandarle el enlace por correo). Con la base sola no se entra.
    token_hash          char(64) NOT NULL UNIQUE,
    token_enc           text NOT NULL,
    estado              varchar(24) NOT NULL DEFAULT 'iniciada'
                        CHECK (estado IN ('iniciada', 'pago_pendiente', 'pago_rechazado', 'pagada', 'datos_completos',
                                          'borrador_generado', 'aceptada', 'en_firma', 'firmada', 'entregada', 'error',
                                          'devolucion_solicitada', 'devuelta', 'rechazada')),
    -- Paso 2: pago
    correo              varchar(200) NOT NULL,
    pago_flow_id        uuid REFERENCES pago_flow(id) ON DELETE SET NULL,
    monto               numeric NOT NULL CHECK (monto > 0),
    pagado_at           timestamptz,
    -- Paso 3: datos
    tipo_cliente        varchar(8) CHECK (tipo_cliente IN ('empresa', 'persona')),
    categoria_sii       varchar(10) CHECK (categoria_sii IN ('primera', 'segunda', 'sin_inicio')),
    razon_social        varchar(255),
    rut_empresa_enc     text,
    rut_empresa_hash    varchar(64),
    rep_nombre          varchar(200),
    rep_rut_enc         text,
    rep_rut_hash        varchar(64),
    rep_direccion       varchar(255),
    rep_comuna          varchar(100),
    rep_region          varchar(100),
    rep_correo          varchar(200),
    rep_telefono        varchar(30),
    giro                text,
    codigo_actividad    varchar(6),
    situacion           varchar(8) CHECK (situacion IN ('nueva', 'traslado')),
    domicilio_actual    varchar(255),
    -- Documento tributario (factura | boleta | ninguno). «emitiendo» marca que
    -- el robot ya lo tomó: así dos procesos nunca emiten dos facturas.
    doc_tipo            varchar(8) CHECK (doc_tipo IN ('factura', 'boleta', 'ninguno')),
    doc_estado          varchar(12) CHECK (doc_estado IN ('pendiente', 'emitiendo', 'emitido', 'tarea_manual', 'error')),
    doc_folio           varchar(20),
    doc_emitido_at      timestamptz,
    doc_error           text,
    doc_intentos        integer NOT NULL DEFAULT 0,
    doc_tomado_at       timestamptz,
    -- Origen (RF-01)
    utm                 jsonb NOT NULL DEFAULT '{}'::jsonb,
    -- Contrato
    contrato_version    varchar(20),
    fecha_contrato      date,
    inicio_vigencia     date,
    fin_vigencia        date,
    aceptado_at         timestamptz,
    aceptado_ip         varchar(64),
    aceptado_ua         text,
    -- Firma y entrega
    migrup_estado       varchar(10) CHECK (migrup_estado IN ('pendiente', 'enviado', 'firmado')),
    migrup_enviado_at   timestamptz,
    firmado_at          timestamptz,
    correo_entregado_at timestamptz,
    correo_resultado    text,
    -- Devolución (datos bancarios cifrados)
    devolucion_solicitada_at timestamptz,
    devolucion_datos_enc     text,
    devolucion_hecha_at      timestamptz,
    rechazo_motivo      text,
    -- Vínculo con el CRM
    empresa_id          uuid REFERENCES empresa(id) ON DELETE SET NULL,
    persona_id          uuid REFERENCES persona(id) ON DELETE SET NULL,
    tarea_id            uuid REFERENCES tarea(id) ON DELETE SET NULL,
    alta_at             timestamptz,
    -- Un expediente sin pagar por más de 7 días se marca vencido (no se borra).
    vencida_at          timestamptz,
    created_at          timestamptz NOT NULL DEFAULT now(),
    updated_at          timestamptz NOT NULL DEFAULT now(),
    CHECK (tipo_cliente IS DISTINCT FROM 'persona' OR categoria_sii IS NOT NULL OR estado IN ('iniciada', 'pago_pendiente', 'pago_rechazado', 'pagada'))
);
CREATE INDEX IF NOT EXISTS ov_solicitud_correo_idx ON ov_solicitud (organizacion_id, lower(correo), created_at DESC);
CREATE INDEX IF NOT EXISTS ov_solicitud_estado_idx ON ov_solicitud (organizacion_id, estado, created_at DESC);
CREATE INDEX IF NOT EXISTS ov_solicitud_pago_idx   ON ov_solicitud (pago_flow_id);
CREATE INDEX IF NOT EXISTS ov_solicitud_doc_idx    ON ov_solicitud (doc_estado) WHERE doc_estado IN ('pendiente', 'emitiendo');

-- ── Historial de estados ────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS ov_evento (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    solicitud_id  uuid NOT NULL REFERENCES ov_solicitud(id) ON DELETE CASCADE,
    de            varchar(24),
    a             varchar(24) NOT NULL,
    detalle       text,
    actor         varchar(150) NOT NULL,         -- «Cliente», «Sistema» o el nombre de quien lo hizo
    usuario_id    uuid REFERENCES usuario(id) ON DELETE SET NULL,
    created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ov_evento_solicitud_idx ON ov_evento (solicitud_id, created_at);

-- ── Los PDF del contrato ────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS ov_documento (
    id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    solicitud_id      uuid NOT NULL REFERENCES ov_solicitud(id) ON DELETE CASCADE,
    tipo              varchar(10) NOT NULL CHECK (tipo IN ('borrador', 'aceptado', 'firmado')),
    version           integer NOT NULL,
    contrato_version  varchar(20) NOT NULL,
    fecha_contrato    date,
    sha256            char(64) NOT NULL,
    contenido         bytea NOT NULL,
    tamano            integer NOT NULL,
    vigente           boolean NOT NULL DEFAULT true,
    creado_por        varchar(150) NOT NULL DEFAULT 'Sistema',
    created_at        timestamptz NOT NULL DEFAULT now(),
    UNIQUE (solicitud_id, tipo, version)
);
-- Un solo borrador vigente por expediente.
CREATE UNIQUE INDEX IF NOT EXISTS ov_documento_borrador_vigente
    ON ov_documento (solicitud_id) WHERE tipo = 'borrador' AND vigente;

-- El aceptado y el firmado son la constancia de lo que se firmó: no se pisan
-- ni se borran. Si hay otro, es una versión nueva (RF-08). El trigger lo hace
-- cumplir aunque alguien escriba un UPDATE a mano.
CREATE OR REPLACE FUNCTION ov_documento_inmutable() RETURNS trigger AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF OLD.tipo IN ('aceptado', 'firmado') THEN
            RAISE EXCEPTION 'El documento % (%) es inmutable: no se puede borrar.', OLD.id, OLD.tipo;
        END IF;
        RETURN OLD;
    END IF;
    IF OLD.tipo IN ('aceptado', 'firmado')
       AND (NEW.contenido IS DISTINCT FROM OLD.contenido OR NEW.sha256 IS DISTINCT FROM OLD.sha256
            OR NEW.tipo IS DISTINCT FROM OLD.tipo OR NEW.solicitud_id IS DISTINCT FROM OLD.solicitud_id) THEN
        RAISE EXCEPTION 'El documento % (%) es inmutable: se guarda una versión nueva en vez de modificarlo.', OLD.id, OLD.tipo;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS ov_documento_inmutable_trg ON ov_documento;
CREATE TRIGGER ov_documento_inmutable_trg BEFORE UPDATE OR DELETE ON ov_documento
    FOR EACH ROW EXECUTE FUNCTION ov_documento_inmutable();

-- ── Anexos del correo final ─────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS ov_anexo (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organizacion_id  uuid REFERENCES organizacion(id) ON DELETE CASCADE,
    nombre           varchar(200) NOT NULL,
    contenido        bytea NOT NULL,
    tamano           integer NOT NULL,
    sha256           char(64) NOT NULL,
    activo           boolean NOT NULL DEFAULT true,
    orden            integer NOT NULL DEFAULT 0,
    subido_por       varchar(150),
    created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ov_anexo_org_idx ON ov_anexo (organizacion_id, orden);

-- ── Textos editables ────────────────────────────────────────────────────────
-- Vacía, la landing sale con los textos por defecto (src/lib/ovContenido.js).
CREATE TABLE IF NOT EXISTS ov_contenido (
    organizacion_id  uuid NOT NULL REFERENCES organizacion(id) ON DELETE CASCADE,
    clave            varchar(40) NOT NULL,
    valor            jsonb NOT NULL,
    actualizado_por  varchar(150),
    updated_at       timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (organizacion_id, clave)
);

-- ── Chatbot web ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS ov_chat (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organizacion_id    uuid REFERENCES organizacion(id) ON DELETE CASCADE,
    sesion             varchar(64) NOT NULL UNIQUE,     -- id anónimo del navegador
    solicitud_id       uuid REFERENCES ov_solicitud(id) ON DELETE SET NULL,
    sin_respuesta      boolean NOT NULL DEFAULT false,
    contacto           varchar(200),                    -- correo o WhatsApp que dejó
    alerta_enviada_at  timestamptz,
    alerta_resultado   text,
    tarea_id           uuid REFERENCES tarea(id) ON DELETE SET NULL,
    mensajes           integer NOT NULL DEFAULT 0,
    ip_hash            varchar(64),
    created_at         timestamptz NOT NULL DEFAULT now(),
    updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ov_chat_org_idx ON ov_chat (organizacion_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS ov_chat_alerta_idx ON ov_chat (alerta_enviada_at) WHERE alerta_enviada_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS ov_chat_mensaje (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    chat_id        uuid NOT NULL REFERENCES ov_chat(id) ON DELETE CASCADE,
    rol            varchar(8) NOT NULL CHECK (rol IN ('cliente', 'bot')),
    texto          text NOT NULL,
    intencion      varchar(20),
    sin_respuesta  boolean NOT NULL DEFAULT false,
    created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ov_chat_mensaje_chat_idx ON ov_chat_mensaje (chat_id, created_at);

-- ── Visitas a la landing (embudo, RF-14) ────────────────────────────────────
CREATE TABLE IF NOT EXISTS ov_visita (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organizacion_id  uuid REFERENCES organizacion(id) ON DELETE CASCADE,
    sesion           varchar(64) NOT NULL,
    utm              jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at       timestamptz NOT NULL DEFAULT now(),
    UNIQUE (sesion)
);
CREATE INDEX IF NOT EXISTS ov_visita_org_idx ON ov_visita (organizacion_id, created_at DESC);

-- ── updated_at ──────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION ov_tocar_updated_at() RETURNS trigger AS $$
BEGIN NEW.updated_at = now(); RETURN NEW; END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS ov_solicitud_updated_trg ON ov_solicitud;
CREATE TRIGGER ov_solicitud_updated_trg BEFORE UPDATE ON ov_solicitud FOR EACH ROW EXECUTE FUNCTION ov_tocar_updated_at();
DROP TRIGGER IF EXISTS ov_chat_updated_trg ON ov_chat;
CREATE TRIGGER ov_chat_updated_trg BEFORE UPDATE ON ov_chat FOR EACH ROW EXECUTE FUNCTION ov_tocar_updated_at();

-- ── El plan de la venta nueva ───────────────────────────────────────────────
-- En la organización de V&O, que es la que vende. `plan.nombre` es único en
-- toda la base: si ya existe, no se crea otro.
INSERT INTO plan (nombre, precio_base, organizacion_id, periodicidad)
SELECT 'OFICINA VIRTUAL ONLINE', 45000, o.id, 'anual'
  FROM organizacion o
 WHERE o.nombre = 'VOLLAIRE & OLIVOS SIMPLE PYME LTDA'
   AND NOT EXISTS (SELECT 1 FROM plan WHERE nombre = 'OFICINA VIRTUAL ONLINE');
