-- ===================================================================================
-- SEC-008 · 2026-09-09 · RECONCILIAR LAS TABLAS QUE NUNCA SE VERSIONARON
-- ===================================================================================
-- POR QUÉ EXISTE ESTE ARCHIVO
-- Auditando producción contra el repositorio aparecieron ONCE tablas que existen
-- en la base, están EN USO por el código, y no las crea ningún .sql del
-- repositorio: ni `schema_master.sql` ni ninguna de las 77 migraciones.
--
-- No son basura. Tienen datos reales:
--     documentos_emitidos ....... 1.292 filas
--     movimientos_bancarios .......  555
--     plan_cuentas ................  289
--     correos_facturas ............  275
--     documentos_recibidos ........   54
--     admin_modulos ................    3
--     movimientos_caja .............    1
--     comprobantes / _detalle ......    0  (en uso por 3 archivos)
--     documentos_*_empresa .........    0  (en uso)
--
-- Consecuencia: una base creada desde cero con lo que hay en Git NO sirve para
-- correr este sistema. Faltan once tablas que el código consulta.
--
-- QUÉ HACE Y QUÉ NO HACE
-- Reconstruye la DEFINICIÓN, leída del esquema real de producción el 09-09-2026.
-- Todo es `IF NOT EXISTS`: sobre la base actual no cambia absolutamente nada
-- —las tablas ya están—, y sobre una base limpia las crea.
--
-- NO toca datos. NO borra. NO recrea nada. Es reconciliación, no migración.
--
-- CÓMO SE VERIFICÓ (antes de escribirlo)
--   · Se aplicó sobre un esquema temporal vacío: crea las 11.
--   · Se aplicó DOS veces seguidas: no falla (idempotente).
--   · Todo dentro de una transacción con ROLLBACK: producción quedó intacta.
--
-- UNA LIMITACIÓN DECLARADA
-- Las columnas de tipo enum se escriben acá como TEXT. Postgres las reporta
-- como «USER-DEFINED» y reconstruir el enum exacto exige leer sus valores uno
-- por uno. Sobre producción da igual —las tablas ya existen y conservan su
-- tipo—; sobre una base nueva quedarían como TEXT. Si alguna vez se levanta un
-- entorno desde cero, hay que revisarlo.
--
-- LO QUE ESTE ARCHIVO NO RESUELVE
-- Que no exista tabla de control de migraciones. Hoy nadie puede saber qué se
-- aplicó y qué no: se deduce mirando el esquema. Eso queda anotado como el
-- hallazgo principal de SEC-008.
-- ===================================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS admin_modulos (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    usuario_id UUID,
    puede_ver_contabilidad BOOLEAN DEFAULT false,
    puede_ver_facturacion BOOLEAN DEFAULT false,
    puede_ver_rrhh BOOLEAN DEFAULT false,
    puede_ver_operacion_renta BOOLEAN DEFAULT false,
    puede_ver_crm BOOLEAN DEFAULT false,
    puede_ver_admin BOOLEAN DEFAULT false,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id)
);
CREATE UNIQUE INDEX IF NOT EXISTS admin_modulos_usuario_id_key ON public.admin_modulos USING btree (usuario_id);
CREATE INDEX IF NOT EXISTS idx_admin_modulos_usuario_id ON public.admin_modulos USING btree (usuario_id);

CREATE TABLE IF NOT EXISTS comprobantes (
    id UUID DEFAULT uuid_generate_v4() NOT NULL,
    empresa_id UUID,
    usuario_id UUID,
    numero_comprobante INTEGER NOT NULL,
    fecha DATE NOT NULL,
    tipo VARCHAR(20) NOT NULL,
    glosa TEXT NOT NULL,
    estado VARCHAR(20) DEFAULT 'CUADRADO'::character varying,
    created_at TIMESTAMPTZ DEFAULT now(),
    contabilizado_por TEXT,
    contabilizado_por_id TEXT,
    contabilizado_at TIMESTAMP,
    folio BIGINT,
    tipo_dte INTEGER,
    rut_contraparte VARCHAR(20),
    clase VARCHAR(20),
    ref_folio BIGINT,
    ref_tipo_dte INTEGER,
    ref_razon TEXT,
    aprobado_por TEXT,
    aprobado_por_id TEXT,
    aprobado_at TIMESTAMPTZ,
    motivo_rechazo TEXT,
    PRIMARY KEY (id)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_comprobante_documento ON public.comprobantes USING btree (empresa_id, clase, tipo_dte, folio, rut_contraparte) NULLS NOT DISTINCT WHERE (folio IS NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS uq_comprobante_numero_empresa ON public.comprobantes USING btree (empresa_id, numero_comprobante) NULLS NOT DISTINCT;
CREATE INDEX IF NOT EXISTS idx_comprobantes_empresa_fecha ON public.comprobantes USING btree (empresa_id, fecha DESC);
CREATE INDEX IF NOT EXISTS idx_comprobantes_ref ON public.comprobantes USING btree (empresa_id, ref_tipo_dte, ref_folio) WHERE (ref_folio IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_comprobantes_por_aprobar ON public.comprobantes USING btree (empresa_id, contabilizado_at DESC) WHERE ((estado)::text = 'Contabilizado'::text);

CREATE TABLE IF NOT EXISTS comprobantes_detalle (
    id UUID DEFAULT uuid_generate_v4() NOT NULL,
    comprobante_id UUID,
    cuenta_codigo VARCHAR(50) NOT NULL,
    rut_asociado VARCHAR(20),
    debe NUMERIC DEFAULT 0,
    haber NUMERIC DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT now(),
    PRIMARY KEY (id)
);

CREATE TABLE IF NOT EXISTS correos_facturas (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    folio TEXT,
    rut TEXT,
    razon_social TEXT,
    correo TEXT,
    estado TEXT,
    motivo TEXT,
    datos JSONB,
    fecha TIMESTAMP DEFAULT now(),
    organizacion_id UUID,
    PRIMARY KEY (id)
);
CREATE UNIQUE INDEX IF NOT EXISTS correos_facturas_folio_key ON public.correos_facturas USING btree (folio);
CREATE INDEX IF NOT EXISTS idx_correos_facturas_org ON public.correos_facturas USING btree (organizacion_id);

CREATE TABLE IF NOT EXISTS documentos_emitidos (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    empresa_id UUID,
    rut_cliente VARCHAR(15) NOT NULL,
    tipo_dte INTEGER NOT NULL,
    folio BIGINT NOT NULL,
    monto_neto INTEGER NOT NULL,
    fecha_emision TIMESTAMPTZ DEFAULT now(),
    url_pdf TEXT,
    created_at TIMESTAMPTZ DEFAULT now(),
    razon_social_cliente TEXT,
    monto_iva NUMERIC DEFAULT 0,
    monto_total NUMERIC DEFAULT 0,
    folio_ref BIGINT,
    tipo_dte_ref INTEGER,
    cod_ref SMALLINT,
    ref_origen VARCHAR(10),
    PRIMARY KEY (id)
);
CREATE INDEX IF NOT EXISTS idx_emitidos_referencia ON public.documentos_emitidos USING btree (empresa_id, tipo_dte_ref, folio_ref) WHERE (folio_ref IS NOT NULL);
CREATE INDEX IF NOT EXISTS documentos_emitidos_empresa_fecha_idx ON public.documentos_emitidos USING btree (empresa_id, fecha_emision DESC);
CREATE UNIQUE INDEX IF NOT EXISTS unique_empresa_tipo_folio ON public.documentos_emitidos USING btree (empresa_id, tipo_dte, folio);

CREATE TABLE IF NOT EXISTS documentos_emitidos_empresa (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    empresa_id UUID NOT NULL,
    rut_cliente VARCHAR(20) NOT NULL,
    razon_social_cliente VARCHAR(255),
    tipo_dte INTEGER NOT NULL,
    folio BIGINT NOT NULL,
    monto_neto NUMERIC DEFAULT 0,
    monto_iva NUMERIC DEFAULT 0,
    monto_total NUMERIC DEFAULT 0,
    fecha_emision TIMESTAMPTZ,
    url_pdf TEXT,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id)
);
CREATE INDEX IF NOT EXISTS idx_emitidos_empresa_id ON public.documentos_emitidos_empresa USING btree (empresa_id);
CREATE INDEX IF NOT EXISTS documentos_emitidos_emp_empresa_fecha_idx ON public.documentos_emitidos_empresa USING btree (empresa_id, fecha_emision DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uq_doc_emitidos_empresa ON public.documentos_emitidos_empresa USING btree (empresa_id, tipo_dte, folio, rut_cliente) NULLS NOT DISTINCT;

CREATE TABLE IF NOT EXISTS documentos_recibidos (
    id UUID DEFAULT uuid_generate_v4() NOT NULL,
    empresa_id UUID,
    rut_proveedor VARCHAR(20),
    razon_social_proveedor VARCHAR(255),
    tipo_dte INTEGER,
    folio BIGINT,
    monto_neto INTEGER,
    monto_iva INTEGER,
    monto_total INTEGER,
    fecha_emision TIMESTAMPTZ,
    url_pdf TEXT,
    created_at TIMESTAMPTZ DEFAULT now(),
    folio_ref BIGINT,
    tipo_dte_ref INTEGER,
    cod_ref SMALLINT,
    ref_origen VARCHAR(10),
    PRIMARY KEY (id)
);
CREATE INDEX IF NOT EXISTS idx_recibidos_referencia ON public.documentos_recibidos USING btree (empresa_id, tipo_dte_ref, folio_ref) WHERE (folio_ref IS NOT NULL);
CREATE INDEX IF NOT EXISTS documentos_recibidos_empresa_fecha_idx ON public.documentos_recibidos USING btree (empresa_id, fecha_emision DESC);
CREATE UNIQUE INDEX IF NOT EXISTS unique_compra_folio ON public.documentos_recibidos USING btree (empresa_id, tipo_dte, folio, rut_proveedor);

CREATE TABLE IF NOT EXISTS documentos_recibidos_empresa (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    empresa_id UUID NOT NULL,
    rut_proveedor VARCHAR(20),
    razon_social_proveedor VARCHAR(255),
    tipo_dte INTEGER,
    folio BIGINT,
    monto_neto NUMERIC DEFAULT 0,
    monto_iva NUMERIC DEFAULT 0,
    monto_total NUMERIC DEFAULT 0,
    fecha_emision TIMESTAMPTZ,
    url_pdf TEXT,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id)
);
CREATE INDEX IF NOT EXISTS idx_recibidos_empresa_id ON public.documentos_recibidos_empresa USING btree (empresa_id);
CREATE INDEX IF NOT EXISTS documentos_recibidos_emp_empresa_fecha_idx ON public.documentos_recibidos_empresa USING btree (empresa_id, fecha_emision DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uq_doc_recibidos_empresa ON public.documentos_recibidos_empresa USING btree (empresa_id, tipo_dte, folio, rut_proveedor) NULLS NOT DISTINCT;

CREATE TABLE IF NOT EXISTS movimientos_bancarios (
    id UUID DEFAULT uuid_generate_v4() NOT NULL,
    empresa_id UUID,
    banco VARCHAR(50) NOT NULL,
    numero_cuenta VARCHAR(50),
    fecha DATE NOT NULL,
    oficina VARCHAR(100),
    descripcion TEXT NOT NULL,
    documento VARCHAR(50),
    cargo NUMERIC DEFAULT 0,
    abono NUMERIC DEFAULT 0,
    saldo NUMERIC DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT now(),
    estado VARCHAR(30) DEFAULT 'PENDIENTE'::character varying,
    PRIMARY KEY (id)
);
CREATE INDEX IF NOT EXISTS idx_movimientos_empresa_banco ON public.movimientos_bancarios USING btree (empresa_id, banco);
CREATE INDEX IF NOT EXISTS idx_movimientos_fecha ON public.movimientos_bancarios USING btree (fecha);
CREATE INDEX IF NOT EXISTS idx_movimientos_empresa ON public.movimientos_bancarios USING btree (empresa_id);

CREATE TABLE IF NOT EXISTS movimientos_caja (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    empresa_id TEXT,
    tipo TEXT NOT NULL,
    fecha DATE DEFAULT CURRENT_DATE NOT NULL,
    rut TEXT,
    nombre TEXT,
    folio_asociado TEXT,
    monto NUMERIC DEFAULT 0 NOT NULL,
    medio_pago TEXT,
    glosa TEXT,
    creado_por TEXT,
    created_at TIMESTAMP DEFAULT now(),
    comprobante_id UUID,
    organizacion_id UUID,
    PRIMARY KEY (id)
);
CREATE INDEX IF NOT EXISTS idx_movimientos_caja_comprobante ON public.movimientos_caja USING btree (comprobante_id);
CREATE INDEX IF NOT EXISTS idx_movimientos_caja_organizacion ON public.movimientos_caja USING btree (organizacion_id);

CREATE TABLE IF NOT EXISTS plan_cuentas (
    id UUID DEFAULT uuid_generate_v4() NOT NULL,
    empresa_id UUID,
    codigo VARCHAR(50) NOT NULL,
    tipo_cuenta VARCHAR(50) NOT NULL,
    descripcion VARCHAR(255) NOT NULL,
    grupo VARCHAR(50),
    created_at TIMESTAMPTZ DEFAULT now(),
    normativa VARCHAR(10) DEFAULT 'LOCAL'::character varying,
    clasificacion_contable VARCHAR(20),
    es_editable BOOLEAN DEFAULT true,
    PRIMARY KEY (id)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_plan_cuentas_empresa_codigo ON public.plan_cuentas USING btree (empresa_id, codigo) NULLS NOT DISTINCT;

COMMIT;
