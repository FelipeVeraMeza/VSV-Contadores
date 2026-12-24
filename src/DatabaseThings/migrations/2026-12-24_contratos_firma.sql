-- ============================================================================
-- CONTRATOS CON FIRMA ELECTRÓNICA PROPIA · 24-12-2026
-- ----------------------------------------------------------------------------
-- Módulo reutilizable: plantillas con versión, documentos, archivos, códigos y
-- bitácora. Primer uso: contratos de contabilidad (tipo = 'contabilidad').
-- Solo agrega: no toca ninguna tabla que ya exista. Se puede correr dos veces.
-- Vuelta atrás: ROLLBACK_2026-12-24_contratos_firma.sql
-- ============================================================================
BEGIN;

CREATE TABLE IF NOT EXISTS firma_plantilla (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organizacion_id uuid,
  tipo varchar(30) NOT NULL DEFAULT 'contabilidad',
  plan_id uuid REFERENCES plan(id) ON DELETE SET NULL,
  version integer NOT NULL DEFAULT 1,
  titulo varchar(200) NOT NULL,
  cuerpo text NOT NULL,
  precio_base numeric(14,2),
  estado varchar(12) NOT NULL DEFAULT 'borrador' CHECK (estado IN ('borrador', 'aprobada', 'retirada')),
  creada_por varchar(150),
  aprobada_por varchar(150),
  aprobada_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- Una sola aprobada por plan, y un solo borrador en trabajo.
CREATE UNIQUE INDEX IF NOT EXISTS uq_firma_plantilla_estado
  ON firma_plantilla (organizacion_id, tipo, plan_id, estado) NULLS NOT DISTINCT WHERE estado IN ('borrador', 'aprobada');

CREATE TABLE IF NOT EXISTS firma_documento (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organizacion_id uuid,
  tipo varchar(30) NOT NULL DEFAULT 'contabilidad',
  codigo varchar(20) NOT NULL UNIQUE,
  -- Si se borra la empresa el contrato queda: por eso SET NULL y el nombre copiado.
  empresa_id uuid REFERENCES empresa(id) ON DELETE SET NULL,
  razon_social varchar(250) NOT NULL,
  plan_id uuid REFERENCES plan(id) ON DELETE SET NULL,
  plan_nombre varchar(120),
  plantilla_id uuid REFERENCES firma_plantilla(id),
  plantilla_version integer,
  motivo varchar(20) NOT NULL DEFAULT 'actual' CHECK (motivo IN ('actual', 'nuevo', 'cambio_plan', 'prueba')),
  estado varchar(20) NOT NULL DEFAULT 'por_revisar' CHECK (estado IN
    ('por_revisar', 'generado', 'enviado', 'visto', 'por_validar', 'firmado', 'observado', 'rechazado', 'anulado', 'error_envio')),
  datos_encrypted text,
  precio_base numeric(14,2),
  correo varchar(250),
  firmante_nombre varchar(200),
  firmante_rut_encrypted text,
  fecha_contrato date,
  sha256_original varchar(64),
  sha256_final varchar(64),
  enlace_n integer NOT NULL DEFAULT 1,
  enlace_vence_at timestamptz,
  revisado_por varchar(150),
  revisado_at timestamptz,
  enviado_at timestamptz,
  visto_at timestamptz,
  firmado_at timestamptz,
  firma_manual boolean NOT NULL DEFAULT false,
  recordatorios integer NOT NULL DEFAULT 0,
  recordatorio_at timestamptz,
  alerta_at timestamptz,
  observacion text,
  es_prueba boolean NOT NULL DEFAULT false,
  creado_por varchar(150),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- El candado contra duplicados: un solo contrato en curso por empresa y tipo.
CREATE UNIQUE INDEX IF NOT EXISTS uq_firma_documento_vivo ON firma_documento (empresa_id, tipo)
  WHERE NOT es_prueba AND estado IN ('por_revisar', 'generado', 'enviado', 'visto', 'por_validar', 'observado', 'error_envio');
CREATE INDEX IF NOT EXISTS idx_firma_documento_org ON firma_documento (organizacion_id, tipo, estado);
CREATE INDEX IF NOT EXISTS idx_firma_documento_empresa ON firma_documento (empresa_id, created_at DESC);

CREATE TABLE IF NOT EXISTS firma_archivo (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  documento_id uuid NOT NULL REFERENCES firma_documento(id),
  clase varchar(12) NOT NULL CHECK (clase IN ('original', 'firmado', 'manual')),
  contenido bytea NOT NULL,
  sha256 varchar(64) NOT NULL,
  tamano integer NOT NULL,
  creado_por varchar(150),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_firma_archivo_doc ON firma_archivo (documento_id, clase, created_at DESC);

CREATE TABLE IF NOT EXISTS firma_codigo (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  documento_id uuid NOT NULL REFERENCES firma_documento(id),
  codigo_hash varchar(64) NOT NULL,
  vence_at timestamptz NOT NULL,
  intentos integer NOT NULL DEFAULT 0,
  usado_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_firma_codigo_doc ON firma_codigo (documento_id, created_at DESC);

CREATE TABLE IF NOT EXISTS firma_evento (
  id bigserial PRIMARY KEY,
  documento_id uuid NOT NULL REFERENCES firma_documento(id),
  accion varchar(30) NOT NULL,
  detalle text,
  actor varchar(150),
  ip varchar(64),
  agente varchar(300),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_firma_evento_doc ON firma_evento (documento_id, id DESC);

CREATE TABLE IF NOT EXISTS firma_config (
  organizacion_id uuid PRIMARY KEY,
  vigencia_dias integer NOT NULL DEFAULT 45 CHECK (vigencia_dias BETWEEN 1 AND 365),
  recordatorios integer[] NOT NULL DEFAULT '{3,7,15}',
  alerta_dias integer NOT NULL DEFAULT 30 CHECK (alerta_dias BETWEEN 1 AND 365),
  recordatorios_activos boolean NOT NULL DEFAULT false,
  automatico boolean NOT NULL DEFAULT false,
  automatico_desde timestamptz,
  planes uuid[],
  firma_nombre varchar(150),
  firma_rut varchar(15),
  firma_cargo varchar(100),
  firma_imagen bytea,
  updated_por varchar(150),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Lo firmado no se cambia ni se borra, tampoco por error desde el código.
CREATE OR REPLACE FUNCTION firma_documento_intocable() RETURNS trigger LANGUAGE plpgsql AS $f$
BEGIN
  IF OLD.estado = 'firmado' THEN
    -- Lo único permitido: soltar la empresa o el plan cuando se borran.
    IF TG_OP = 'UPDATE' AND NEW.estado = 'firmado' AND NEW.datos_encrypted IS NOT DISTINCT FROM OLD.datos_encrypted
       AND NEW.sha256_final IS NOT DISTINCT FROM OLD.sha256_final AND NEW.sha256_original IS NOT DISTINCT FROM OLD.sha256_original
       AND NEW.firmado_at IS NOT DISTINCT FROM OLD.firmado_at AND NEW.firmante_nombre IS NOT DISTINCT FROM OLD.firmante_nombre
       AND NEW.correo IS NOT DISTINCT FROM OLD.correo AND NEW.precio_base IS NOT DISTINCT FROM OLD.precio_base
       AND NEW.codigo = OLD.codigo AND NEW.razon_social = OLD.razon_social THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'El contrato % está firmado: no se modifica ni se borra.', OLD.codigo;
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $f$;
DROP TRIGGER IF EXISTS tr_firma_documento_intocable ON firma_documento;
CREATE TRIGGER tr_firma_documento_intocable BEFORE UPDATE OR DELETE ON firma_documento
  FOR EACH ROW EXECUTE FUNCTION firma_documento_intocable();

CREATE OR REPLACE FUNCTION firma_archivo_intocable() RETURNS trigger LANGUAGE plpgsql AS $f$
BEGIN
  RAISE EXCEPTION 'Los archivos de un contrato no se modifican ni se borran.';
END $f$;
DROP TRIGGER IF EXISTS tr_firma_archivo_intocable ON firma_archivo;
CREATE TRIGGER tr_firma_archivo_intocable BEFORE UPDATE OR DELETE ON firma_archivo
  FOR EACH ROW EXECUTE FUNCTION firma_archivo_intocable();

ALTER TABLE firma_plantilla ENABLE ROW LEVEL SECURITY;
ALTER TABLE firma_documento ENABLE ROW LEVEL SECURITY;
ALTER TABLE firma_archivo ENABLE ROW LEVEL SECURITY;
ALTER TABLE firma_codigo ENABLE ROW LEVEL SECURITY;
ALTER TABLE firma_evento ENABLE ROW LEVEL SECURITY;
ALTER TABLE firma_config ENABLE ROW LEVEL SECURITY;

COMMIT;
