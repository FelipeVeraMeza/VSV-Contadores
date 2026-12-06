-- GENERADO por qa/generar-esquema-renta.mjs desde producción (solo estructura, sin datos).

-- 2026-12-05T02:58:15.781Z · NO editar a mano: volver a generar.

CREATE TYPE estado_persona AS ENUM ('prospecto', 'activo', 'inactivo', 'perdido');

CREATE SEQUENCE IF NOT EXISTS comprobantes_numero_comprobante_seq;

CREATE TYPE origen_persona AS ENUM ('manual', 'whatsapp', 'correo', 'web', 'import', 'integracion');

CREATE TYPE rol_usuario AS ENUM ('Administrador', 'Consultor', 'Cliente');

CREATE TABLE "organizacion" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "nombre" character varying(255) NOT NULL,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
  "forma_pago_default" character varying(10),
  CONSTRAINT "organizacion_forma_pago_default_check" CHECK (((forma_pago_default IS NULL) OR ((forma_pago_default)::text = ANY ((ARRAY['credito'::character varying, 'debito'::character varying])::text[])))),
  CONSTRAINT "organizacion_pkey" PRIMARY KEY (id)
);

CREATE TABLE "usuario" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "nombre" character varying(255) NOT NULL,
  "rut_encrypted" text NOT NULL,
  "rut_hash" character varying(64) NOT NULL,
  "email_encrypted" text NOT NULL,
  "email_hash" character varying(64) NOT NULL,
  "clave" character varying(255) NOT NULL,
  "rol" rol_usuario DEFAULT 'Cliente'::rol_usuario NOT NULL,
  "activo" boolean DEFAULT true,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
  "empresa_id" uuid,
  "organizacion_id" uuid,
  "ve_solo_empresas_asignadas" boolean DEFAULT false NOT NULL,
  "correo_remitente" character varying(160),
  "firma_texto" text,
  "firma_imagen" text,
  "correo_respuesta" character varying(160),
  "copia_oculta" boolean DEFAULT false NOT NULL,
  "correo_copia" character varying(160),
  "nombre_remitente" character varying(80),
  CONSTRAINT "usuario_pkey" PRIMARY KEY (id),
  CONSTRAINT "usuario_email_hash_key" UNIQUE (email_hash),
  CONSTRAINT "usuario_rut_hash_key" UNIQUE (rut_hash)
);

CREATE TABLE "audita" (
  "usuario_id" uuid NOT NULL,
  "empresa_id" uuid NOT NULL,
  "fecha_asignacion" timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "audita_pkey" PRIMARY KEY (usuario_id, empresa_id)
);

CREATE TABLE "plan" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "nombre" character varying(50) NOT NULL,
  "precio_base" numeric DEFAULT 0,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
  "organizacion_id" uuid,
  "periodicidad" character varying(20) DEFAULT 'mensual'::character varying NOT NULL,
  CONSTRAINT "plan_periodicidad_check" CHECK (((periodicidad)::text = ANY ((ARRAY['mensual'::character varying, 'bimensual'::character varying, 'trimestral'::character varying, 'cuatrimestral'::character varying, 'semestral'::character varying, 'anual'::character varying, 'trienal'::character varying, 'quinquenal'::character varying, 'una_vez'::character varying])::text[]))),
  CONSTRAINT "plan_pkey" PRIMARY KEY (id),
  CONSTRAINT "plan_nombre_key" UNIQUE (nombre)
);

CREATE TABLE "empresa" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "plan_id" uuid,
  "tipo_cliente" character varying(20) DEFAULT 'Empresa'::character varying,
  "razon_social" character varying(255) NOT NULL,
  "rut_encrypted" text,
  "rut_hash" character varying(64),
  "giro" text,
  "regimen_tributario" character varying(100),
  "telefono_corporativo" character varying(50),
  "email_corporativo" character varying(255),
  "logo_url" text,
  "drive_url" character varying(255),
  "nombre_rep" character varying(255),
  "rut_rep_encrypted" text,
  "rut_rep_hash" character varying(64),
  "estado_pago" character varying(30) DEFAULT 'AL DIA'::character varying,
  "estado_f29" character varying(30) DEFAULT 'DECLARADO'::character varying,
  "impuesto_pagar" numeric(15,2) DEFAULT 0,
  "dts_mensuales" integer DEFAULT 0,
  "score" integer DEFAULT 100,
  "activo" boolean DEFAULT true,
  "compras_mensuales" numeric(15,2) DEFAULT 0,
  "ventas_mensuales" numeric(15,2) DEFAULT 0,
  "facturacion_total" numeric(15,2) DEFAULT 0,
  "monto_bruto" numeric(15,2) DEFAULT 0,
  "nro_factura" character varying(50),
  "contrato_renta" boolean DEFAULT false,
  "estado_formulario_renta" character varying(100),
  "monto_renta" numeric(15,2) DEFAULT 0,
  "renta_marzo_neto" numeric(15,2) DEFAULT 0,
  "renta_marzo_bruto" numeric(15,2) DEFAULT 0,
  "fecha_pago" date,
  "impuesto_unico" numeric(15,2) DEFAULT 0,
  "nota_urgente" text,
  "whatsapp" character varying(50),
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
  "estado_contabilidad" character varying(50) DEFAULT 'Pendiente'::character varying,
  "estado_facturacion" character varying(50) DEFAULT 'Pendiente'::character varying,
  "mes_operacion" character varying(20) DEFAULT 'Marzo 2026'::character varying,
  "fecha_cambio_plan" timestamp with time zone,
  "organizacion_id" uuid,
  "precio_mensual" numeric(15,2),
  "es_nuevo" boolean DEFAULT false,
  "en_cartera" boolean DEFAULT true,
  "honorario_neto" numeric,
  "es_principal" boolean DEFAULT false NOT NULL,
  "responsable_id" uuid,
  "estado_f29_periodo" date,
  "es_prueba" boolean DEFAULT false NOT NULL,
  "direccion_rep" character varying(255),
  "comuna_rep" character varying(100),
  CONSTRAINT "empresa_estado_f29_check" CHECK (((estado_f29)::text = ANY ((ARRAY['DECLARADO'::character varying, 'PENDIENTE'::character varying, 'NO DECLARAR'::character varying, 'GUARDADO'::character varying, 'NOTIFICADO'::character varying, 'VENCIDO'::character varying])::text[]))),
  CONSTRAINT "empresa_estado_pago_check" CHECK (((estado_pago)::text = ANY ((ARRAY['AL DIA'::character varying, 'NO PAGADO'::character varying, 'SERVICIO SUSPENDIDO'::character varying])::text[]))),
  CONSTRAINT "empresa_score_check" CHECK (((score >= 0) AND (score <= 100))),
  CONSTRAINT "empresa_tipo_cliente_check" CHECK (((tipo_cliente IS NULL) OR ((tipo_cliente)::text = ANY ((ARRAY['Empresa'::character varying, 'Persona'::character varying])::text[])))),
  CONSTRAINT "empresa_pkey" PRIMARY KEY (id),
  CONSTRAINT "empresa_rut_hash_org_key" UNIQUE (organizacion_id, rut_hash)
);

CREATE TABLE "empresa_contacto" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "empresa_id" uuid NOT NULL,
  "nombre" character varying(200) NOT NULL,
  "rol" character varying(30) DEFAULT 'contacto'::character varying NOT NULL,
  "externo" boolean DEFAULT false NOT NULL,
  "rut_encrypted" text,
  "rut_hash" text,
  "email" character varying(200),
  "telefono" character varying(50),
  "nota" text,
  "activo" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "empresa_contacto_rol_check" CHECK (((rol)::text = ANY ((ARRAY['contacto'::character varying, 'pagador'::character varying, 'contador'::character varying, 'representante'::character varying, 'otro'::character varying])::text[]))),
  CONSTRAINT "empresa_contacto_pkey" PRIMARY KEY (id)
);

CREATE TABLE "persona" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "nombre" character varying(150),
  "segundo_nombre" character varying(150),
  "apellidos" character varying(200),
  "fecha_nacimiento" date,
  "rut_encrypted" text,
  "rut_hash" character varying(64),
  "estado" estado_persona DEFAULT 'prospecto'::estado_persona NOT NULL,
  "origen" origen_persona DEFAULT 'manual'::origen_persona NOT NULL,
  "rubro" character varying(150),
  "direccion" character varying(255),
  "comuna" character varying(100),
  "region" character varying(100),
  "ejecutivo_id" uuid,
  "observaciones" text,
  "activo" boolean DEFAULT true,
  "fecha_ultimo_contacto" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now(),
  "updated_at" timestamp with time zone DEFAULT now(),
  "organizacion_id" uuid,
  "proximo_contacto" timestamp with time zone,
  "consentimiento_contacto" boolean DEFAULT true,
  "creado_por" uuid,
  "necesidad" text,
  "estado_comercial" character varying(120),
  "accion_siguiente" character varying(120),
  "es_prueba" boolean DEFAULT false NOT NULL,
  CONSTRAINT "persona_pkey" PRIMARY KEY (id)
);

CREATE TABLE "persona_empresa" (
  "persona_id" uuid NOT NULL,
  "empresa_id" uuid NOT NULL,
  "cargo" character varying(120),
  "principal" boolean DEFAULT false,
  "created_at" timestamp with time zone DEFAULT now(),
  CONSTRAINT "persona_empresa_pkey" PRIMARY KEY (persona_id, empresa_id)
);

CREATE TABLE "persona_correo" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "persona_id" uuid NOT NULL,
  "correo" character varying(255) NOT NULL,
  "correo_norm" character varying(255),
  "tipo" character varying(20) DEFAULT 'personal'::character varying,
  "principal" boolean DEFAULT false,
  CONSTRAINT "persona_correo_pkey" PRIMARY KEY (id)
);

CREATE TABLE "cuenta_bancaria" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organizacion_id" uuid,
  "empresa_id" uuid NOT NULL,
  "banco" character varying(40) NOT NULL,
  "numero_cuenta" character varying(40),
  "tipo" character varying(10) DEFAULT 'corriente'::character varying NOT NULL,
  "alias" character varying(80),
  "moneda" character varying(3) DEFAULT 'CLP'::character varying NOT NULL,
  "usuario_encrypted" text,
  "clave_encrypted" text,
  "credenciales_at" timestamp with time zone,
  "ultima_sincronizacion" timestamp with time zone,
  "ultimo_resultado" text,
  "activo" boolean DEFAULT true NOT NULL,
  "creado_por" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "cuenta_bancaria_tipo_check" CHECK (((tipo)::text = ANY ((ARRAY['corriente'::character varying, 'vista'::character varying, 'ahorro'::character varying, 'otra'::character varying])::text[]))),
  CONSTRAINT "cuenta_bancaria_pkey" PRIMARY KEY (id)
);

CREATE TABLE "movimientos_bancarios" (
  "id" uuid NOT NULL,
  "empresa_id" uuid,
  "banco" character varying(50) NOT NULL,
  "numero_cuenta" character varying(50),
  "fecha" date NOT NULL,
  "oficina" character varying(100),
  "descripcion" text NOT NULL,
  "documento" character varying(50),
  "cargo" numeric DEFAULT 0,
  "abono" numeric DEFAULT 0,
  "saldo" numeric DEFAULT 0,
  "created_at" timestamp with time zone DEFAULT now(),
  "estado" character varying(30) DEFAULT 'PENDIENTE'::character varying,
  "conciliado_at" timestamp with time zone,
  "conciliado_por" uuid,
  "conciliado_nombre" character varying(150),
  "nota_conciliacion" text,
  "cuenta_id" uuid,
  CONSTRAINT "movimientos_bancarios_estado_check" CHECK (((estado)::text = ANY ((ARRAY['PENDIENTE'::character varying, 'CONCILIADO'::character varying, 'IGNORADO'::character varying])::text[]))),
  CONSTRAINT "movimientos_bancarios_pkey" PRIMARY KEY (id)
);

CREATE TABLE "pago_flow" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organizacion_id" uuid,
  "commerce_order" character varying(45) NOT NULL,
  "flow_order" bigint,
  "token" character varying(100),
  "url" text,
  "origen" character varying(20) NOT NULL,
  "cobro_id" uuid,
  "empresa_id" uuid,
  "persona_id" uuid,
  "conversacion_id" uuid,
  "asunto" text NOT NULL,
  "detalle" jsonb,
  "monto" numeric NOT NULL,
  "email" character varying(200),
  "estado" character varying(10) DEFAULT 'pendiente'::character varying NOT NULL,
  "medio" character varying(60),
  "pagador" character varying(200),
  "fecha_pago" timestamp with time zone,
  "comision" numeric,
  "impuesto" numeric,
  "neto" numeric,
  "fecha_deposito" date,
  "vence_at" timestamp with time zone,
  "aplicado_at" timestamp with time zone,
  "creado_por" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "revision" character varying(11) DEFAULT 'por_revisar'::character varying NOT NULL,
  "revisado_por" uuid,
  "revisado_nombre" character varying(150),
  "revisado_at" timestamp with time zone,
  "nota_revision" text,
  "deposito_movimiento_id" uuid,
  CONSTRAINT "pago_flow_estado_check" CHECK (((estado)::text = ANY ((ARRAY['pendiente'::character varying, 'pagado'::character varying, 'rechazado'::character varying, 'anulado'::character varying])::text[]))),
  CONSTRAINT "pago_flow_monto_check" CHECK ((monto > (0)::numeric)),
  CONSTRAINT "pago_flow_origen_check" CHECK (((origen)::text = ANY ((ARRAY['cobro'::character varying, 'whatsapp'::character varying, 'manual'::character varying, 'historico'::character varying, 'oficina_virtual'::character varying, 'renta'::character varying])::text[]))),
  CONSTRAINT "pago_flow_revision_check" CHECK (((revision)::text = ANY ((ARRAY['por_revisar'::character varying, 'aprobado'::character varying, 'descartado'::character varying])::text[]))),
  CONSTRAINT "pago_flow_pkey" PRIMARY KEY (id),
  CONSTRAINT "pago_flow_commerce_order_key" UNIQUE (commerce_order),
  CONSTRAINT "pago_flow_flow_order_key" UNIQUE (flow_order)
);

CREATE TABLE "cobro_mensual" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organizacion_id" uuid,
  "empresa_id" uuid NOT NULL,
  "periodo" date NOT NULL,
  "monto_esperado" numeric(15,2) DEFAULT 0,
  "monto_facturado" numeric(15,2),
  "folio" character varying(50),
  "tipo_dte" character varying(20),
  "estado" character varying(20) DEFAULT 'POR_EMITIR'::character varying NOT NULL,
  "fecha_emision" timestamp with time zone,
  "fecha_vencimiento" date,
  "fecha_pago" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
  "monto_anulado" numeric(14,2) DEFAULT 0 NOT NULL,
  "pagado_por_contacto_id" uuid,
  "pagado_por_nombre" character varying(200),
  "medio_pago" character varying(30),
  "orden_compra" character varying(40),
  "forma_pago" character varying(10),
  "fecha_facturacion" date,
  "servicio_desde" date,
  "servicio_hasta" date,
  "nota_precio" text,
  "pago_nota" text,
  "pago_registrado_por" uuid,
  "pago_registrado_nombre" character varying(120),
  "es_prueba" boolean DEFAULT false NOT NULL,
  "empresa_plan_id" uuid,
  CONSTRAINT "cobro_mensual_estado_check" CHECK (((estado)::text = ANY ((ARRAY['POR_EMITIR'::character varying, 'PENDIENTE_PAGO'::character varying, 'PAGADA'::character varying, 'PENDIENTE_RECIBO'::character varying, 'ANULADA'::character varying])::text[]))),
  CONSTRAINT "cobro_mensual_forma_pago_check" CHECK (((forma_pago IS NULL) OR ((forma_pago)::text = ANY ((ARRAY['credito'::character varying, 'debito'::character varying])::text[])))),
  CONSTRAINT "cobro_mensual_medio_pago_check" CHECK (((medio_pago IS NULL) OR ((medio_pago)::text = ANY ((ARRAY['flow'::character varying, 'transferencia'::character varying, 'efectivo'::character varying, 'cheque'::character varying, 'tarjeta'::character varying, 'otro'::character varying])::text[])))),
  CONSTRAINT "cobro_mensual_servicio_coherente" CHECK (((servicio_hasta IS NULL) OR (servicio_desde IS NULL) OR (servicio_hasta >= servicio_desde))),
  CONSTRAINT "cobro_mensual_pkey" PRIMARY KEY (id)
);

CREATE TABLE "cobro_abono" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "cobro_id" uuid NOT NULL,
  "monto" numeric(14,2) NOT NULL,
  "fecha" date DEFAULT CURRENT_DATE NOT NULL,
  "medio_pago" character varying(30),
  "nota" text,
  "registrado_por" uuid,
  "registrado_nombre" character varying(120),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "cobro_abono_monto_check" CHECK ((monto > (0)::numeric)),
  CONSTRAINT "cobro_abono_pkey" PRIMARY KEY (id)
);

CREATE TABLE "conciliacion_pago" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organizacion_id" uuid,
  "origen" character varying(6) NOT NULL,
  "pago_flow_id" uuid,
  "movimiento_id" uuid,
  "cobro_id" uuid NOT NULL,
  "monto" numeric NOT NULL,
  "via" character varying(10) NOT NULL,
  "confianza" character varying(12),
  "aprobado_por" uuid,
  "aprobado_nombre" character varying(150),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "abono_id" uuid,
  "marco_pagada" boolean DEFAULT false NOT NULL,
  CONSTRAINT "conciliacion_pago_check" CHECK (((((origen)::text = 'flow'::text) AND (pago_flow_id IS NOT NULL) AND (movimiento_id IS NULL)) OR (((origen)::text = 'banco'::text) AND (movimiento_id IS NOT NULL) AND (pago_flow_id IS NULL)))),
  CONSTRAINT "conciliacion_pago_monto_check" CHECK ((monto > (0)::numeric)),
  CONSTRAINT "conciliacion_pago_origen_check" CHECK (((origen)::text = ANY ((ARRAY['flow'::character varying, 'banco'::character varying])::text[]))),
  CONSTRAINT "conciliacion_pago_via_check" CHECK (((via)::text = ANY ((ARRAY['orden'::character varying, 'sugerida'::character varying, 'manual'::character varying])::text[]))),
  CONSTRAINT "conciliacion_pago_pkey" PRIMARY KEY (id)
);

CREATE TABLE "saldo_favor" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organizacion_id" uuid,
  "empresa_id" uuid NOT NULL,
  "monto" numeric NOT NULL,
  "origen_cobro_id" uuid,
  "aplicado_cobro_id" uuid,
  "estado" character varying(12) DEFAULT 'disponible'::character varying NOT NULL,
  "nota" text,
  "usuario_nombre" character varying(120),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "aplicado_at" timestamp with time zone,
  CONSTRAINT "saldo_favor_estado_check" CHECK (((estado)::text = ANY ((ARRAY['disponible'::character varying, 'aplicado'::character varying])::text[]))),
  CONSTRAINT "saldo_favor_monto_check" CHECK ((monto > (0)::numeric)),
  CONSTRAINT "saldo_favor_pkey" PRIMARY KEY (id)
);

CREATE TABLE "renta_formulario" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organizacion_id" uuid,
  "empresa_id" uuid,
  "anio_tributario" smallint NOT NULL,
  "version" smallint DEFAULT 1 NOT NULL,
  "datos" jsonb NOT NULL,
  "claves_encrypted" text,
  "revisado_at" timestamp with time zone,
  "revisado_por" character varying(120),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "rut_hash" character varying(128),
  "rut_encrypted" text,
  "razon_social" character varying(255),
  "alta_estado" character varying(16),
  "alta_at" timestamp with time zone,
  "alta_por" character varying(120),
  CONSTRAINT "renta_formulario_alta_estado_check" CHECK (((alta_estado)::text = ANY ((ARRAY['por_dar_de_alta'::character varying, 'dada_de_alta'::character varying, 'descartada'::character varying])::text[]))),
  CONSTRAINT "renta_formulario_empresa_o_rut" CHECK (((empresa_id IS NOT NULL) OR ((rut_hash IS NOT NULL) AND (razon_social IS NOT NULL) AND (alta_estado IS NOT NULL)))),
  CONSTRAINT "renta_formulario_pkey" PRIMARY KEY (id),
  CONSTRAINT "renta_formulario_empresa_id_anio_tributario_version_key" UNIQUE (empresa_id, anio_tributario, version)
);

CREATE TABLE "comprobantes" (
  "id" uuid NOT NULL,
  "empresa_id" uuid,
  "usuario_id" uuid,
  "numero_comprobante" integer DEFAULT nextval('comprobantes_numero_comprobante_seq'::regclass) NOT NULL,
  "fecha" date NOT NULL,
  "tipo" character varying(20) NOT NULL,
  "glosa" text NOT NULL,
  "estado" character varying(20) DEFAULT 'CUADRADO'::character varying,
  "created_at" timestamp with time zone DEFAULT now(),
  "contabilizado_por" text,
  "contabilizado_por_id" text,
  "contabilizado_at" timestamp without time zone,
  "folio" bigint,
  "tipo_dte" integer,
  "rut_contraparte" character varying(20),
  "clase" character varying(20),
  "ref_folio" bigint,
  "ref_tipo_dte" integer,
  "ref_razon" text,
  "aprobado_por" text,
  "aprobado_por_id" text,
  "aprobado_at" timestamp with time zone,
  "motivo_rechazo" text,
  CONSTRAINT "comprobantes_estado_valido" CHECK (((estado)::text = ANY ((ARRAY['Contabilizado'::character varying, 'Aprobado'::character varying, 'Rechazado'::character varying])::text[]))),
  CONSTRAINT "comprobantes_tipo_check" CHECK (((tipo)::text = ANY ((ARRAY['INGRESO'::character varying, 'EGRESO'::character varying, 'TRASPASO'::character varying])::text[]))),
  CONSTRAINT "comprobantes_pkey" PRIMARY KEY (id)
);

CREATE TABLE "comprobantes_detalle" (
  "id" uuid NOT NULL,
  "comprobante_id" uuid,
  "cuenta_codigo" character varying(50) NOT NULL,
  "rut_asociado" character varying(20),
  "debe" numeric DEFAULT 0,
  "haber" numeric DEFAULT 0,
  "created_at" timestamp with time zone DEFAULT now(),
  CONSTRAINT "comprobantes_detalle_pkey" PRIMARY KEY (id)
);

CREATE TABLE "movimientos_caja" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "empresa_id" text,
  "tipo" text NOT NULL,
  "fecha" date DEFAULT CURRENT_DATE NOT NULL,
  "rut" text,
  "nombre" text,
  "folio_asociado" text,
  "monto" numeric DEFAULT 0 NOT NULL,
  "medio_pago" text,
  "glosa" text,
  "creado_por" text,
  "created_at" timestamp without time zone DEFAULT now(),
  "comprobante_id" uuid,
  "organizacion_id" uuid,
  CONSTRAINT "movimientos_caja_pkey" PRIMARY KEY (id)
);

CREATE TABLE "documentos_emitidos" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "empresa_id" uuid,
  "rut_cliente" character varying(15) NOT NULL,
  "tipo_dte" integer NOT NULL,
  "folio" bigint NOT NULL,
  "monto_neto" integer NOT NULL,
  "fecha_emision" timestamp with time zone DEFAULT now(),
  "url_pdf" text,
  "created_at" timestamp with time zone DEFAULT now(),
  "razon_social_cliente" text,
  "monto_iva" numeric DEFAULT 0,
  "monto_total" numeric DEFAULT 0,
  "folio_ref" bigint,
  "tipo_dte_ref" integer,
  "cod_ref" smallint,
  "ref_origen" character varying(10),
  CONSTRAINT "chk_emitidos_ref_completa" CHECK ((((folio_ref IS NULL) AND (tipo_dte_ref IS NULL)) OR ((folio_ref IS NOT NULL) AND (tipo_dte_ref IS NOT NULL)))),
  CONSTRAINT "chk_emitidos_ref_origen" CHECK (((ref_origen IS NULL) OR ((ref_origen)::text = ANY ((ARRAY['robot'::character varying, 'backfill'::character varying, 'manual'::character varying])::text[])))),
  CONSTRAINT "chk_emitidos_ref_solo_notas" CHECK (((folio_ref IS NULL) OR (tipo_dte = ANY (ARRAY[56, 61])))),
  CONSTRAINT "documentos_emitidos_pkey" PRIMARY KEY (id),
  CONSTRAINT "unique_empresa_tipo_folio" UNIQUE (empresa_id, tipo_dte, folio)
);

CREATE TABLE "documentos_emitidos_empresa" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "empresa_id" uuid NOT NULL,
  "rut_cliente" character varying(20) NOT NULL,
  "razon_social_cliente" character varying(255),
  "tipo_dte" integer NOT NULL,
  "folio" bigint NOT NULL,
  "monto_neto" numeric DEFAULT 0,
  "monto_iva" numeric DEFAULT 0,
  "monto_total" numeric DEFAULT 0,
  "fecha_emision" timestamp with time zone,
  "url_pdf" text,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
  "periodo_tributario" date,
  CONSTRAINT "demi_empresa_periodo_dia1" CHECK (((periodo_tributario IS NULL) OR (EXTRACT(day FROM periodo_tributario) = (1)::numeric))),
  CONSTRAINT "documentos_emitidos_empresa_pkey" PRIMARY KEY (id)
);

CREATE TABLE "documentos_recibidos" (
  "id" uuid NOT NULL,
  "empresa_id" uuid,
  "rut_proveedor" character varying(20),
  "razon_social_proveedor" character varying(255),
  "tipo_dte" integer,
  "folio" bigint,
  "monto_neto" integer,
  "monto_iva" integer,
  "monto_total" integer,
  "fecha_emision" timestamp with time zone,
  "url_pdf" text,
  "created_at" timestamp with time zone DEFAULT now(),
  "folio_ref" bigint,
  "tipo_dte_ref" integer,
  "cod_ref" smallint,
  "ref_origen" character varying(10),
  CONSTRAINT "documentos_recibidos_pkey" PRIMARY KEY (id),
  CONSTRAINT "unique_compra_folio" UNIQUE (empresa_id, tipo_dte, folio, rut_proveedor)
);

CREATE TABLE "documentos_recibidos_empresa" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "empresa_id" uuid NOT NULL,
  "rut_proveedor" character varying(20),
  "razon_social_proveedor" character varying(255),
  "tipo_dte" integer,
  "folio" bigint,
  "monto_neto" numeric DEFAULT 0,
  "monto_iva" numeric DEFAULT 0,
  "monto_total" numeric DEFAULT 0,
  "fecha_emision" timestamp with time zone,
  "url_pdf" text,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
  "periodo_tributario" date,
  CONSTRAINT "drec_empresa_periodo_dia1" CHECK (((periodo_tributario IS NULL) OR (EXTRACT(day FROM periodo_tributario) = (1)::numeric))),
  CONSTRAINT "documentos_recibidos_empresa_pkey" PRIMARY KEY (id)
);

CREATE TABLE "honorario_recibido" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organizacion_id" uuid NOT NULL,
  "empresa_id" uuid NOT NULL,
  "fecha" date NOT NULL,
  "folio" bigint NOT NULL,
  "tipo" character varying(3) DEFAULT 'BHE'::character varying NOT NULL,
  "rut_prestador" character varying(12) NOT NULL,
  "nombre_prestador" character varying(255) NOT NULL,
  "descripcion" text,
  "monto_bruto" numeric(14,0) NOT NULL,
  "tasa_retencion" numeric(5,2) NOT NULL,
  "monto_retencion" numeric(14,0) NOT NULL,
  "monto_liquido" numeric(14,0) NOT NULL,
  "fecha_pago" date,
  "anulada" boolean DEFAULT false NOT NULL,
  "creado_por" character varying(255),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "comprobante_id" uuid,
  "comprobante_pago_id" uuid,
  "medio_pago" character varying(20),
  CONSTRAINT "honorario_recibido_monto_bruto_check" CHECK ((monto_bruto > (0)::numeric)),
  CONSTRAINT "honorario_recibido_monto_liquido_check" CHECK ((monto_liquido >= (0)::numeric)),
  CONSTRAINT "honorario_recibido_monto_retencion_check" CHECK ((monto_retencion >= (0)::numeric)),
  CONSTRAINT "honorario_recibido_tasa_retencion_check" CHECK (((tasa_retencion >= (0)::numeric) AND (tasa_retencion < (100)::numeric))),
  CONSTRAINT "honorario_recibido_tipo_check" CHECK (((tipo)::text = ANY ((ARRAY['BHE'::character varying, 'BTE'::character varying])::text[]))),
  CONSTRAINT "honorario_recibido_pkey" PRIMARY KEY (id)
);

CREATE TABLE "rem_liquidacion" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organizacion_id" uuid,
  "empresa_id" uuid NOT NULL,
  "trabajador_id" uuid NOT NULL,
  "periodo" date NOT NULL,
  "estado" character varying(12) DEFAULT 'borrador'::character varying NOT NULL,
  "dias_trabajados" numeric(5,2) DEFAULT 30 NOT NULL,
  "total_imponible" numeric(12,2) DEFAULT 0 NOT NULL,
  "total_no_imponible" numeric(12,2) DEFAULT 0 NOT NULL,
  "total_haberes" numeric(12,2) DEFAULT 0 NOT NULL,
  "base_tributable" numeric(12,2) DEFAULT 0 NOT NULL,
  "total_descuentos" numeric(12,2) DEFAULT 0 NOT NULL,
  "liquido_pagar" numeric(12,2) DEFAULT 0 NOT NULL,
  "aportes_patronales" numeric(12,2) DEFAULT 0 NOT NULL,
  "parametro_snapshot" jsonb,
  "calculado_at" timestamp with time zone,
  "aprobado_por" uuid,
  "aprobado_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "rem_liquidacion_estado_check" CHECK (((estado)::text = ANY ((ARRAY['borrador'::character varying, 'revisada'::character varying, 'aprobada'::character varying, 'pagada'::character varying, 'anulada'::character varying])::text[]))),
  CONSTRAINT "rem_liquidacion_pkey" PRIMARY KEY (id)
);

CREATE TABLE "gasto_menor_envio" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organizacion_id" uuid,
  "empresa_id" uuid NOT NULL,
  "tarea_id" uuid,
  "estado" character varying(15) DEFAULT 'pendiente'::character varying NOT NULL,
  "huella" character varying(32) NOT NULL,
  "archivo" character varying(200),
  "cantidad" integer NOT NULL,
  "total" numeric(14,0) NOT NULL,
  "enviado_por" uuid,
  "enviado_nombre" character varying(120),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "revisado_por" uuid,
  "revisado_nombre" character varying(120),
  "revisado_at" timestamp with time zone,
  "contrapartida" character varying(20),
  "comprobante_ids" uuid[],
  "motivo_rechazo" text,
  CONSTRAINT "gasto_menor_envio_cantidad_check" CHECK ((cantidad > 0)),
  CONSTRAINT "gasto_menor_envio_estado_check" CHECK (((estado)::text = ANY ((ARRAY['pendiente'::character varying, 'contabilizado'::character varying, 'rechazado'::character varying])::text[]))),
  CONSTRAINT "gasto_menor_envio_total_check" CHECK ((total > (0)::numeric)),
  CONSTRAINT "gasto_menor_envio_pkey" PRIMARY KEY (id)
);

CREATE TABLE "gasto_menor" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "envio_id" uuid NOT NULL,
  "fila" integer,
  "fecha" date NOT NULL,
  "proveedor" character varying(200) NOT NULL,
  "rut_proveedor" character varying(12),
  "concepto" character varying(60) NOT NULL,
  "detalle" character varying(200),
  "monto" numeric(14,0) NOT NULL,
  "documento" character varying(60),
  "respaldo" character varying(40),
  "cuenta_propuesta" character varying(20) NOT NULL,
  "cuenta_final" character varying(20),
  CONSTRAINT "gasto_menor_monto_check" CHECK ((monto > (0)::numeric)),
  CONSTRAINT "gasto_menor_pkey" PRIMARY KEY (id)
);

CREATE TABLE "retiro_socio" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organizacion_id" uuid NOT NULL,
  "empresa_id" uuid NOT NULL,
  "fecha" date NOT NULL,
  "rut_socio" character varying(12) NOT NULL,
  "nombre_socio" character varying(255) NOT NULL,
  "tipo" character varying(12) DEFAULT 'retiro'::character varying NOT NULL,
  "monto" numeric(14,0) NOT NULL,
  "medio_pago" character varying(20) DEFAULT 'transferencia'::character varying NOT NULL,
  "glosa" text,
  "creado_por" character varying(255),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "comprobante_id" uuid,
  CONSTRAINT "retiro_socio_monto_check" CHECK ((monto > (0)::numeric)),
  CONSTRAINT "retiro_socio_tipo_check" CHECK (((tipo)::text = ANY ((ARRAY['retiro'::character varying, 'reinversion'::character varying])::text[]))),
  CONSTRAINT "retiro_socio_pkey" PRIMARY KEY (id)
);

CREATE TABLE "f29_declaracion" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organizacion_id" uuid,
  "empresa_id" uuid NOT NULL,
  "periodo" date NOT NULL,
  "version" smallint DEFAULT 1 NOT NULL,
  "vigente" boolean DEFAULT true NOT NULL,
  "estado" character varying(14) DEFAULT 'pendiente'::character varying NOT NULL,
  "responsable_id" uuid,
  "vencimiento" date,
  "sin_movimiento" boolean DEFAULT false NOT NULL,
  "ventas_netas" numeric(16,0) DEFAULT 0 NOT NULL,
  "ventas_exentas" numeric(16,0) DEFAULT 0 NOT NULL,
  "debito_fiscal" numeric(16,0) DEFAULT 0 NOT NULL,
  "dte_emitidos" integer DEFAULT 0 NOT NULL,
  "compras_netas" numeric(16,0) DEFAULT 0 NOT NULL,
  "compras_exentas" numeric(16,0) DEFAULT 0 NOT NULL,
  "credito_compras" numeric(16,0) DEFAULT 0 NOT NULL,
  "dte_recibidos" integer DEFAULT 0 NOT NULL,
  "remanente_anterior" numeric(16,0) DEFAULT 0 NOT NULL,
  "utm_anterior" numeric(12,2),
  "utm_actual" numeric(12,2),
  "remanente_reajustado" numeric(16,0) DEFAULT 0 NOT NULL,
  "credito_fiscal" numeric(16,0) DEFAULT 0 NOT NULL,
  "iva_determinado" numeric(16,0) DEFAULT 0 NOT NULL,
  "remanente_siguiente" numeric(16,0) DEFAULT 0 NOT NULL,
  "iva_pagar" numeric(16,0) DEFAULT 0 NOT NULL,
  "base_ppm" numeric(16,0) DEFAULT 0 NOT NULL,
  "tasa_ppm" numeric(6,3) DEFAULT 0 NOT NULL,
  "ppm" numeric(16,0) DEFAULT 0 NOT NULL,
  "honorarios_brutos" numeric(16,0) DEFAULT 0 NOT NULL,
  "tasa_retencion" numeric(5,2) DEFAULT 0 NOT NULL,
  "retencion_honorarios" numeric(16,0) DEFAULT 0 NOT NULL,
  "impuesto_unico" numeric(16,0) DEFAULT 0 NOT NULL,
  "total_pagar" numeric(16,0) DEFAULT 0 NOT NULL,
  "origen" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "alertas" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "notas" text,
  "extraido_at" timestamp with time zone,
  "guardado_at" timestamp with time zone,
  "guardado_por" uuid,
  "notificado_at" timestamp with time zone,
  "notificado_por" uuid,
  "declarado_at" timestamp with time zone,
  "declarado_por" uuid,
  "fecha_pago" date,
  "folio_sii" character varying(30),
  "fuera_de_plazo" boolean DEFAULT false NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "f29_declaracion_estado_check" CHECK (((estado)::text = ANY ((ARRAY['pendiente'::character varying, 'datos_listos'::character varying, 'guardado'::character varying, 'notificado'::character varying, 'declarado'::character varying, 'vencido'::character varying, 'no_declarar'::character varying])::text[]))),
  CONSTRAINT "f29_declaracion_periodo_check" CHECK ((EXTRACT(day FROM periodo) = (1)::numeric)),
  CONSTRAINT "f29_declaracion_pkey" PRIMARY KEY (id)
);

CREATE TABLE "crm_config" (
  "organizacion_id" uuid NOT NULL,
  "meta_mensual" numeric DEFAULT 0,
  "updated_at" timestamp with time zone DEFAULT now(),
  "responsable_defecto_id" uuid,
  CONSTRAINT "crm_config_pkey" PRIMARY KEY (organizacion_id)
);

CREATE TABLE "notificacion" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organizacion_id" uuid,
  "usuario_id" uuid NOT NULL,
  "actor_id" uuid,
  "actor_nombre" character varying(150),
  "tipo" character varying(40) NOT NULL,
  "titulo" character varying(200) NOT NULL,
  "descripcion" text,
  "entidad" character varying(30),
  "entidad_id" uuid,
  "leida_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now(),
  "prioridad" character varying(20),
  "correo_enviado_at" timestamp with time zone,
  "correo_omitido" boolean DEFAULT false NOT NULL,
  CONSTRAINT "notificacion_prioridad_check" CHECK (((prioridad IS NULL) OR ((prioridad)::text = ANY ((ARRAY['baja'::character varying, 'media'::character varying, 'alta'::character varying, 'critica'::character varying])::text[])))),
  CONSTRAINT "notificacion_pkey" PRIMARY KEY (id)
);

CREATE TABLE "bitacora_sistema" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "usuario_id" uuid,
  "usuario_nombre" character varying(200),
  "usuario_rol" character varying(40),
  "organizacion_id" uuid,
  "modulo" character varying(40) NOT NULL,
  "accion" character varying(60) NOT NULL,
  "entidad" character varying(40),
  "entidad_id" text,
  "descripcion" text,
  "resultado" character varying(20) DEFAULT 'ok'::character varying,
  "detalle" jsonb,
  "created_at" timestamp with time zone DEFAULT now(),
  CONSTRAINT "bitacora_sistema_pkey" PRIMARY KEY (id)
);

ALTER TABLE "usuario" ADD CONSTRAINT "usuario_empresa_id_fkey" FOREIGN KEY (empresa_id) REFERENCES empresa(id);

ALTER TABLE "usuario" ADD CONSTRAINT "usuario_organizacion_id_fkey" FOREIGN KEY (organizacion_id) REFERENCES organizacion(id) ON DELETE SET NULL;

ALTER TABLE "audita" ADD CONSTRAINT "audita_empresa_id_fkey" FOREIGN KEY (empresa_id) REFERENCES empresa(id) ON DELETE CASCADE;

ALTER TABLE "audita" ADD CONSTRAINT "audita_usuario_id_fkey" FOREIGN KEY (usuario_id) REFERENCES usuario(id) ON DELETE CASCADE;

ALTER TABLE "plan" ADD CONSTRAINT "plan_organizacion_id_fkey" FOREIGN KEY (organizacion_id) REFERENCES organizacion(id) ON DELETE CASCADE;

ALTER TABLE "empresa" ADD CONSTRAINT "empresa_organizacion_id_fkey" FOREIGN KEY (organizacion_id) REFERENCES organizacion(id) ON DELETE SET NULL;

ALTER TABLE "empresa" ADD CONSTRAINT "empresa_plan_id_fkey" FOREIGN KEY (plan_id) REFERENCES plan(id) ON DELETE SET NULL;

ALTER TABLE "empresa" ADD CONSTRAINT "empresa_responsable_id_fkey" FOREIGN KEY (responsable_id) REFERENCES usuario(id) ON DELETE SET NULL;

CREATE UNIQUE INDEX empresa_una_principal_por_organizacion ON public.empresa USING btree (organizacion_id) WHERE es_principal;

ALTER TABLE "empresa_contacto" ADD CONSTRAINT "empresa_contacto_empresa_id_fkey" FOREIGN KEY (empresa_id) REFERENCES empresa(id) ON DELETE CASCADE;

ALTER TABLE "persona" ADD CONSTRAINT "persona_creado_por_fkey" FOREIGN KEY (creado_por) REFERENCES usuario(id) ON DELETE SET NULL;

ALTER TABLE "persona" ADD CONSTRAINT "persona_ejecutivo_id_fkey" FOREIGN KEY (ejecutivo_id) REFERENCES usuario(id) ON DELETE SET NULL;

CREATE UNIQUE INDEX ux_persona_rut_hash_org ON public.persona USING btree (organizacion_id, rut_hash) WHERE (rut_hash IS NOT NULL);

ALTER TABLE "persona_empresa" ADD CONSTRAINT "persona_empresa_empresa_id_fkey" FOREIGN KEY (empresa_id) REFERENCES empresa(id) ON DELETE CASCADE;

ALTER TABLE "persona_empresa" ADD CONSTRAINT "persona_empresa_persona_id_fkey" FOREIGN KEY (persona_id) REFERENCES persona(id) ON DELETE CASCADE;

ALTER TABLE "persona_correo" ADD CONSTRAINT "persona_correo_persona_id_fkey" FOREIGN KEY (persona_id) REFERENCES persona(id) ON DELETE CASCADE;

ALTER TABLE "cuenta_bancaria" ADD CONSTRAINT "cuenta_bancaria_creado_por_fkey" FOREIGN KEY (creado_por) REFERENCES usuario(id) ON DELETE SET NULL;

ALTER TABLE "cuenta_bancaria" ADD CONSTRAINT "cuenta_bancaria_empresa_id_fkey" FOREIGN KEY (empresa_id) REFERENCES empresa(id) ON DELETE CASCADE;

ALTER TABLE "cuenta_bancaria" ADD CONSTRAINT "cuenta_bancaria_organizacion_id_fkey" FOREIGN KEY (organizacion_id) REFERENCES organizacion(id) ON DELETE SET NULL;

CREATE UNIQUE INDEX cuenta_bancaria_unica ON public.cuenta_bancaria USING btree (empresa_id, banco, COALESCE(numero_cuenta, ''::character varying)) WHERE activo;

ALTER TABLE "movimientos_bancarios" ADD CONSTRAINT "movimientos_bancarios_conciliado_por_fkey" FOREIGN KEY (conciliado_por) REFERENCES usuario(id) ON DELETE SET NULL;

ALTER TABLE "movimientos_bancarios" ADD CONSTRAINT "movimientos_bancarios_cuenta_id_fkey" FOREIGN KEY (cuenta_id) REFERENCES cuenta_bancaria(id) ON DELETE SET NULL;

ALTER TABLE "movimientos_bancarios" ADD CONSTRAINT "movimientos_bancarios_empresa_id_fkey" FOREIGN KEY (empresa_id) REFERENCES empresa(id) ON DELETE CASCADE;

ALTER TABLE "pago_flow" ADD CONSTRAINT "pago_flow_cobro_id_fkey" FOREIGN KEY (cobro_id) REFERENCES cobro_mensual(id) ON DELETE SET NULL;

ALTER TABLE "pago_flow" ADD CONSTRAINT "pago_flow_creado_por_fkey" FOREIGN KEY (creado_por) REFERENCES usuario(id) ON DELETE SET NULL;

ALTER TABLE "pago_flow" ADD CONSTRAINT "pago_flow_deposito_movimiento_id_fkey" FOREIGN KEY (deposito_movimiento_id) REFERENCES movimientos_bancarios(id) ON DELETE SET NULL;

ALTER TABLE "pago_flow" ADD CONSTRAINT "pago_flow_empresa_id_fkey" FOREIGN KEY (empresa_id) REFERENCES empresa(id) ON DELETE SET NULL;

ALTER TABLE "pago_flow" ADD CONSTRAINT "pago_flow_organizacion_id_fkey" FOREIGN KEY (organizacion_id) REFERENCES organizacion(id) ON DELETE SET NULL;

ALTER TABLE "pago_flow" ADD CONSTRAINT "pago_flow_persona_id_fkey" FOREIGN KEY (persona_id) REFERENCES persona(id) ON DELETE SET NULL;

ALTER TABLE "pago_flow" ADD CONSTRAINT "pago_flow_revisado_por_fkey" FOREIGN KEY (revisado_por) REFERENCES usuario(id) ON DELETE SET NULL;

ALTER TABLE "cobro_mensual" ADD CONSTRAINT "cobro_mensual_empresa_id_fkey" FOREIGN KEY (empresa_id) REFERENCES empresa(id) ON DELETE CASCADE;

ALTER TABLE "cobro_mensual" ADD CONSTRAINT "cobro_mensual_organizacion_id_fkey" FOREIGN KEY (organizacion_id) REFERENCES organizacion(id) ON DELETE SET NULL;

ALTER TABLE "cobro_mensual" ADD CONSTRAINT "cobro_mensual_pagado_por_contacto_id_fkey" FOREIGN KEY (pagado_por_contacto_id) REFERENCES empresa_contacto(id) ON DELETE SET NULL;

CREATE UNIQUE INDEX cobro_mensual_empresa_periodo_folio_key ON public.cobro_mensual USING btree (empresa_id, periodo, TRIM(BOTH FROM folio)) WHERE ((folio IS NOT NULL) AND (TRIM(BOTH FROM folio) <> ''::text));

CREATE UNIQUE INDEX cobro_mensual_plan_periodo_sin_folio_key ON public.cobro_mensual USING btree (empresa_plan_id, periodo) WHERE ((empresa_plan_id IS NOT NULL) AND ((folio IS NULL) OR (TRIM(BOTH FROM folio) = ''::text)));

CREATE UNIQUE INDEX cobro_mensual_empresa_periodo_sin_folio_sin_plan_key ON public.cobro_mensual USING btree (empresa_id, periodo) WHERE ((empresa_plan_id IS NULL) AND ((folio IS NULL) OR (TRIM(BOTH FROM folio) = ''::text)));

ALTER TABLE "cobro_abono" ADD CONSTRAINT "cobro_abono_cobro_id_fkey" FOREIGN KEY (cobro_id) REFERENCES cobro_mensual(id) ON DELETE CASCADE;

ALTER TABLE "cobro_abono" ADD CONSTRAINT "cobro_abono_registrado_por_fkey" FOREIGN KEY (registrado_por) REFERENCES usuario(id) ON DELETE SET NULL;

ALTER TABLE "conciliacion_pago" ADD CONSTRAINT "conciliacion_pago_abono_id_fkey" FOREIGN KEY (abono_id) REFERENCES cobro_abono(id) ON DELETE SET NULL;

ALTER TABLE "conciliacion_pago" ADD CONSTRAINT "conciliacion_pago_aprobado_por_fkey" FOREIGN KEY (aprobado_por) REFERENCES usuario(id) ON DELETE SET NULL;

ALTER TABLE "conciliacion_pago" ADD CONSTRAINT "conciliacion_pago_cobro_id_fkey" FOREIGN KEY (cobro_id) REFERENCES cobro_mensual(id) ON DELETE CASCADE;

ALTER TABLE "conciliacion_pago" ADD CONSTRAINT "conciliacion_pago_movimiento_id_fkey" FOREIGN KEY (movimiento_id) REFERENCES movimientos_bancarios(id) ON DELETE CASCADE;

ALTER TABLE "conciliacion_pago" ADD CONSTRAINT "conciliacion_pago_organizacion_id_fkey" FOREIGN KEY (organizacion_id) REFERENCES organizacion(id) ON DELETE SET NULL;

ALTER TABLE "conciliacion_pago" ADD CONSTRAINT "conciliacion_pago_pago_flow_id_fkey" FOREIGN KEY (pago_flow_id) REFERENCES pago_flow(id) ON DELETE CASCADE;

ALTER TABLE "saldo_favor" ADD CONSTRAINT "saldo_favor_aplicado_cobro_id_fkey" FOREIGN KEY (aplicado_cobro_id) REFERENCES cobro_mensual(id) ON DELETE SET NULL;

ALTER TABLE "saldo_favor" ADD CONSTRAINT "saldo_favor_empresa_id_fkey" FOREIGN KEY (empresa_id) REFERENCES empresa(id) ON DELETE CASCADE;

ALTER TABLE "saldo_favor" ADD CONSTRAINT "saldo_favor_organizacion_id_fkey" FOREIGN KEY (organizacion_id) REFERENCES organizacion(id) ON DELETE SET NULL;

ALTER TABLE "saldo_favor" ADD CONSTRAINT "saldo_favor_origen_cobro_id_fkey" FOREIGN KEY (origen_cobro_id) REFERENCES cobro_mensual(id) ON DELETE SET NULL;

ALTER TABLE "renta_formulario" ADD CONSTRAINT "renta_formulario_empresa_id_fkey" FOREIGN KEY (empresa_id) REFERENCES empresa(id) ON DELETE CASCADE;

ALTER TABLE "renta_formulario" ADD CONSTRAINT "renta_formulario_organizacion_id_fkey" FOREIGN KEY (organizacion_id) REFERENCES organizacion(id) ON DELETE SET NULL;

CREATE UNIQUE INDEX uq_renta_formulario_externa ON public.renta_formulario USING btree (organizacion_id, rut_hash, anio_tributario, version) WHERE (empresa_id IS NULL);

ALTER TABLE "comprobantes" ADD CONSTRAINT "comprobantes_empresa_id_fkey" FOREIGN KEY (empresa_id) REFERENCES empresa(id) ON DELETE CASCADE;

ALTER TABLE "comprobantes" ADD CONSTRAINT "comprobantes_usuario_id_fkey" FOREIGN KEY (usuario_id) REFERENCES usuario(id);

CREATE UNIQUE INDEX uq_comprobante_documento ON public.comprobantes USING btree (empresa_id, clase, tipo_dte, folio, rut_contraparte) NULLS NOT DISTINCT WHERE (folio IS NOT NULL);

CREATE UNIQUE INDEX uq_comprobante_numero_empresa ON public.comprobantes USING btree (empresa_id, numero_comprobante) NULLS NOT DISTINCT;

ALTER TABLE "comprobantes_detalle" ADD CONSTRAINT "comprobantes_detalle_comprobante_id_fkey" FOREIGN KEY (comprobante_id) REFERENCES comprobantes(id) ON DELETE CASCADE;

ALTER TABLE "movimientos_caja" ADD CONSTRAINT "movimientos_caja_comprobante_fk" FOREIGN KEY (comprobante_id) REFERENCES comprobantes(id) ON DELETE SET NULL;

ALTER TABLE "movimientos_caja" ADD CONSTRAINT "movimientos_caja_organizacion_id_fkey" FOREIGN KEY (organizacion_id) REFERENCES organizacion(id) ON DELETE SET NULL;

ALTER TABLE "documentos_emitidos" ADD CONSTRAINT "documentos_emitidos_empresa_id_fkey" FOREIGN KEY (empresa_id) REFERENCES empresa(id);

ALTER TABLE "documentos_emitidos_empresa" ADD CONSTRAINT "documentos_emitidos_empresa_empresa_id_fkey" FOREIGN KEY (empresa_id) REFERENCES empresa(id) ON DELETE CASCADE;

CREATE UNIQUE INDEX uq_doc_emitidos_empresa ON public.documentos_emitidos_empresa USING btree (empresa_id, tipo_dte, folio, rut_cliente) NULLS NOT DISTINCT;

ALTER TABLE "documentos_recibidos" ADD CONSTRAINT "documentos_recibidos_empresa_id_fkey" FOREIGN KEY (empresa_id) REFERENCES empresa(id);

ALTER TABLE "documentos_recibidos_empresa" ADD CONSTRAINT "documentos_recibidos_empresa_empresa_id_fkey" FOREIGN KEY (empresa_id) REFERENCES empresa(id) ON DELETE CASCADE;

CREATE UNIQUE INDEX uq_doc_recibidos_empresa ON public.documentos_recibidos_empresa USING btree (empresa_id, tipo_dte, folio, rut_proveedor) NULLS NOT DISTINCT;

ALTER TABLE "honorario_recibido" ADD CONSTRAINT "honorario_recibido_comprobante_id_fkey" FOREIGN KEY (comprobante_id) REFERENCES comprobantes(id) ON DELETE SET NULL;

ALTER TABLE "honorario_recibido" ADD CONSTRAINT "honorario_recibido_comprobante_pago_id_fkey" FOREIGN KEY (comprobante_pago_id) REFERENCES comprobantes(id) ON DELETE SET NULL;

ALTER TABLE "honorario_recibido" ADD CONSTRAINT "honorario_recibido_empresa_id_fkey" FOREIGN KEY (empresa_id) REFERENCES empresa(id) ON DELETE CASCADE;

ALTER TABLE "honorario_recibido" ADD CONSTRAINT "honorario_recibido_organizacion_id_fkey" FOREIGN KEY (organizacion_id) REFERENCES organizacion(id) ON DELETE CASCADE;

CREATE UNIQUE INDEX honorario_recibido_doc_key ON public.honorario_recibido USING btree (empresa_id, tipo, rut_prestador, folio);

ALTER TABLE "rem_liquidacion" ADD CONSTRAINT "rem_liquidacion_aprobado_por_fkey" FOREIGN KEY (aprobado_por) REFERENCES usuario(id) ON DELETE SET NULL;

ALTER TABLE "rem_liquidacion" ADD CONSTRAINT "rem_liquidacion_empresa_id_fkey" FOREIGN KEY (empresa_id) REFERENCES empresa(id) ON DELETE CASCADE;

ALTER TABLE "rem_liquidacion" ADD CONSTRAINT "rem_liquidacion_organizacion_id_fkey" FOREIGN KEY (organizacion_id) REFERENCES organizacion(id) ON DELETE CASCADE;

CREATE UNIQUE INDEX uq_rem_liquidacion_trab_periodo ON public.rem_liquidacion USING btree (trabajador_id, periodo);

ALTER TABLE "gasto_menor" ADD CONSTRAINT "gasto_menor_envio_id_fkey" FOREIGN KEY (envio_id) REFERENCES gasto_menor_envio(id) ON DELETE CASCADE;

ALTER TABLE "retiro_socio" ADD CONSTRAINT "retiro_socio_comprobante_id_fkey" FOREIGN KEY (comprobante_id) REFERENCES comprobantes(id) ON DELETE SET NULL;

ALTER TABLE "retiro_socio" ADD CONSTRAINT "retiro_socio_empresa_id_fkey" FOREIGN KEY (empresa_id) REFERENCES empresa(id) ON DELETE CASCADE;

ALTER TABLE "retiro_socio" ADD CONSTRAINT "retiro_socio_organizacion_id_fkey" FOREIGN KEY (organizacion_id) REFERENCES organizacion(id) ON DELETE CASCADE;

ALTER TABLE "f29_declaracion" ADD CONSTRAINT "f29_declaracion_declarado_por_fkey" FOREIGN KEY (declarado_por) REFERENCES usuario(id) ON DELETE SET NULL;

ALTER TABLE "f29_declaracion" ADD CONSTRAINT "f29_declaracion_empresa_id_fkey" FOREIGN KEY (empresa_id) REFERENCES empresa(id) ON DELETE CASCADE;

ALTER TABLE "f29_declaracion" ADD CONSTRAINT "f29_declaracion_guardado_por_fkey" FOREIGN KEY (guardado_por) REFERENCES usuario(id) ON DELETE SET NULL;

ALTER TABLE "f29_declaracion" ADD CONSTRAINT "f29_declaracion_notificado_por_fkey" FOREIGN KEY (notificado_por) REFERENCES usuario(id) ON DELETE SET NULL;

ALTER TABLE "f29_declaracion" ADD CONSTRAINT "f29_declaracion_organizacion_id_fkey" FOREIGN KEY (organizacion_id) REFERENCES organizacion(id) ON DELETE SET NULL;

ALTER TABLE "f29_declaracion" ADD CONSTRAINT "f29_declaracion_responsable_id_fkey" FOREIGN KEY (responsable_id) REFERENCES usuario(id) ON DELETE SET NULL;

CREATE UNIQUE INDEX uq_f29_vigente ON public.f29_declaracion USING btree (empresa_id, periodo) WHERE vigente;

ALTER TABLE "crm_config" ADD CONSTRAINT "crm_config_responsable_defecto_id_fkey" FOREIGN KEY (responsable_defecto_id) REFERENCES usuario(id) ON DELETE SET NULL;

ALTER TABLE "notificacion" ADD CONSTRAINT "notificacion_actor_id_fkey" FOREIGN KEY (actor_id) REFERENCES usuario(id) ON DELETE SET NULL;

ALTER TABLE "notificacion" ADD CONSTRAINT "notificacion_usuario_id_fkey" FOREIGN KEY (usuario_id) REFERENCES usuario(id) ON DELETE CASCADE;

ALTER TABLE "bitacora_sistema" ADD CONSTRAINT "bitacora_sistema_usuario_id_fkey" FOREIGN KEY (usuario_id) REFERENCES usuario(id) ON DELETE SET NULL;
