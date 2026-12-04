-- GENERADO por qa/generar-esquema-renta.mjs desde producción (solo estructura, sin datos).

-- 2026-12-04T19:07:32.661Z · NO editar a mano: volver a generar.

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

CREATE TABLE "empresa_credenciales" (
  "empresa_id" uuid NOT NULL,
  "sii_rut_encrypted" text NOT NULL,
  "sii_email_encrypted" text NOT NULL,
  "sii_password_encrypted" text NOT NULL,
  "web_password_encrypted" text NOT NULL,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
  "dte_dv" character varying(2),
  "pfx_pass_encrypted" text,
  "ciudad" character varying(100),
  "previred_rut_encrypted" text,
  "previred_password_encrypted" text,
  CONSTRAINT "empresa_credenciales_pkey" PRIMARY KEY (empresa_id)
);

CREATE TABLE "empresa_plan" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "empresa_id" uuid NOT NULL,
  "plan_id" uuid NOT NULL,
  "precio_pactado" numeric(12,2),
  "principal" boolean DEFAULT false NOT NULL,
  "fecha_inicio" date DEFAULT CURRENT_DATE NOT NULL,
  "fecha_termino" date,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "empresa_plan_fechas_chk" CHECK (((fecha_termino IS NULL) OR (fecha_termino >= fecha_inicio))),
  CONSTRAINT "empresa_plan_precio_chk" CHECK (((precio_pactado IS NULL) OR (precio_pactado >= (0)::numeric))),
  CONSTRAINT "empresa_plan_pkey" PRIMARY KEY (id)
);

CREATE TABLE "empresa_ficha_tributaria" (
  "empresa_id" uuid NOT NULL,
  "organizacion_id" uuid,
  "declara_f29" boolean DEFAULT true NOT NULL,
  "tasa_ppm" numeric(6,3),
  "tasa_ppm_origen" character varying(10),
  "tasa_ppm_desde" date,
  "dia_vencimiento_f29" smallint DEFAULT 20 NOT NULL,
  "posterga_iva" boolean DEFAULT false NOT NULL,
  "recibe_honorarios" boolean DEFAULT false NOT NULL,
  "declara_previred" boolean DEFAULT false NOT NULL,
  "dia_vencimiento_previred" smallint DEFAULT 13 NOT NULL,
  "ccaf" character varying(60),
  "canal_aviso" character varying(10) DEFAULT 'correo'::character varying NOT NULL,
  "correos_aviso" text,
  "notas" text,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_por" uuid,
  CONSTRAINT "empresa_ficha_tributaria_canal_aviso_check" CHECK (((canal_aviso)::text = ANY ((ARRAY['correo'::character varying, 'whatsapp'::character varying, 'ambos'::character varying])::text[]))),
  CONSTRAINT "empresa_ficha_tributaria_dia_vencimiento_f29_check" CHECK ((dia_vencimiento_f29 = ANY (ARRAY[12, 20]))),
  CONSTRAINT "empresa_ficha_tributaria_dia_vencimiento_previred_check" CHECK ((dia_vencimiento_previred = ANY (ARRAY[10, 13]))),
  CONSTRAINT "empresa_ficha_tributaria_tasa_ppm_origen_check" CHECK (((tasa_ppm_origen)::text = ANY ((ARRAY['sii'::character varying, 'cliente'::character varying])::text[]))),
  CONSTRAINT "empresa_ficha_tributaria_pkey" PRIMARY KEY (empresa_id)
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
  CONSTRAINT "pago_flow_origen_check" CHECK (((origen)::text = ANY ((ARRAY['cobro'::character varying, 'whatsapp'::character varying, 'manual'::character varying, 'historico'::character varying, 'oficina_virtual'::character varying])::text[]))),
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

CREATE TABLE "tarea" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organizacion_id" uuid,
  "persona_id" uuid,
  "empresa_id" uuid,
  "titulo" character varying(200) NOT NULL,
  "descripcion" text,
  "tipo" character varying(20) DEFAULT 'tarea'::character varying NOT NULL,
  "prioridad" character varying(12) DEFAULT 'media'::character varying NOT NULL,
  "estado" character varying(20) DEFAULT 'pendiente'::character varying NOT NULL,
  "responsable_id" uuid,
  "vence_at" timestamp with time zone,
  "origen" character varying(20) DEFAULT 'manual'::character varying NOT NULL,
  "creado_por" uuid,
  "created_at" timestamp with time zone DEFAULT now(),
  "completed_at" timestamp with time zone,
  "proyecto_id" uuid,
  "parent_id" uuid,
  "archivada_at" timestamp with time zone,
  "archivada_por" uuid,
  "updated_at" timestamp with time zone DEFAULT now(),
  "visibilidad" character varying(12) DEFAULT 'proyecto'::character varying NOT NULL,
  "orden" integer,
  "es_prueba" boolean DEFAULT false NOT NULL,
  CONSTRAINT "tarea_estado_valido" CHECK (((estado)::text = ANY ((ARRAY['pendiente'::character varying, 'en_proceso'::character varying, 'en_revision'::character varying, 'completada'::character varying, 'cancelada'::character varying])::text[]))),
  CONSTRAINT "tarea_prioridad_valida" CHECK (((prioridad)::text = ANY ((ARRAY['baja'::character varying, 'media'::character varying, 'alta'::character varying, 'critica'::character varying])::text[]))),
  CONSTRAINT "tarea_tipo_valido" CHECK (((tipo)::text = ANY ((ARRAY['tarea'::character varying, 'reunion'::character varying, 'llamada'::character varying, 'whatsapp'::character varying, 'correo'::character varying, 'ticket'::character varying])::text[]))),
  CONSTRAINT "tarea_visibilidad_valida" CHECK (((visibilidad)::text = ANY ((ARRAY['proyecto'::character varying, 'privada'::character varying])::text[]))),
  CONSTRAINT "tarea_pkey" PRIMARY KEY (id)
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

CREATE TABLE "proceso_en_curso" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "tipo" character varying(40) NOT NULL,
  "organizacion_id" uuid,
  "usuario_id" uuid,
  "usuario_nombre" character varying(200),
  "estado" character varying(20) DEFAULT 'activo'::character varying NOT NULL,
  "total" integer DEFAULT 0,
  "actual" integer DEFAULT 0,
  "exitos" integer DEFAULT 0,
  "fallidos" integer DEFAULT 0,
  "ultimo" text,
  "error" text,
  "detalle" jsonb,
  "iniciado_at" timestamp with time zone DEFAULT now(),
  "latido_at" timestamp with time zone DEFAULT now(),
  "finalizado_at" timestamp with time zone,
  CONSTRAINT "proceso_en_curso_pkey" PRIMARY KEY (id)
);

CREATE TABLE "renta_formulario" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organizacion_id" uuid,
  "empresa_id" uuid NOT NULL,
  "anio_tributario" smallint NOT NULL,
  "version" smallint DEFAULT 1 NOT NULL,
  "datos" jsonb NOT NULL,
  "claves_encrypted" text,
  "revisado_at" timestamp with time zone,
  "revisado_por" character varying(120),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "renta_formulario_pkey" PRIMARY KEY (id),
  CONSTRAINT "renta_formulario_empresa_id_anio_tributario_version_key" UNIQUE (empresa_id, anio_tributario, version)
);

CREATE TABLE "renta_evento" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organizacion_id" uuid,
  "empresa_id" uuid NOT NULL,
  "anio_tributario" smallint NOT NULL,
  "tipo" character varying(12) NOT NULL,
  "texto" text,
  "usuario_id" uuid,
  "usuario_nombre" character varying(120),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "renta_evento_tipo_check" CHECK (((tipo)::text = ANY ((ARRAY['apertura'::character varying, 'envio'::character varying, 'reenvio'::character varying, 'revisado'::character varying, 'novedad'::character varying])::text[]))),
  CONSTRAINT "renta_evento_pkey" PRIMARY KEY (id)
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

ALTER TABLE "empresa_credenciales" ADD CONSTRAINT "empresa_credenciales_empresa_id_fkey" FOREIGN KEY (empresa_id) REFERENCES empresa(id) ON DELETE CASCADE;

ALTER TABLE "empresa_plan" ADD CONSTRAINT "empresa_plan_empresa_id_fkey" FOREIGN KEY (empresa_id) REFERENCES empresa(id) ON DELETE CASCADE;

ALTER TABLE "empresa_plan" ADD CONSTRAINT "empresa_plan_plan_id_fkey" FOREIGN KEY (plan_id) REFERENCES plan(id) ON DELETE RESTRICT;

CREATE UNIQUE INDEX uq_empresa_plan_vigente ON public.empresa_plan USING btree (empresa_id, plan_id) WHERE (fecha_termino IS NULL);

CREATE UNIQUE INDEX uq_empresa_plan_principal ON public.empresa_plan USING btree (empresa_id) WHERE (principal AND (fecha_termino IS NULL));

ALTER TABLE "empresa_ficha_tributaria" ADD CONSTRAINT "empresa_ficha_tributaria_empresa_id_fkey" FOREIGN KEY (empresa_id) REFERENCES empresa(id) ON DELETE CASCADE;

ALTER TABLE "empresa_ficha_tributaria" ADD CONSTRAINT "empresa_ficha_tributaria_organizacion_id_fkey" FOREIGN KEY (organizacion_id) REFERENCES organizacion(id) ON DELETE SET NULL;

ALTER TABLE "empresa_ficha_tributaria" ADD CONSTRAINT "empresa_ficha_tributaria_updated_por_fkey" FOREIGN KEY (updated_por) REFERENCES usuario(id) ON DELETE SET NULL;

ALTER TABLE "pago_flow" ADD CONSTRAINT "pago_flow_cobro_id_fkey" FOREIGN KEY (cobro_id) REFERENCES cobro_mensual(id) ON DELETE SET NULL;

ALTER TABLE "pago_flow" ADD CONSTRAINT "pago_flow_creado_por_fkey" FOREIGN KEY (creado_por) REFERENCES usuario(id) ON DELETE SET NULL;

ALTER TABLE "pago_flow" ADD CONSTRAINT "pago_flow_empresa_id_fkey" FOREIGN KEY (empresa_id) REFERENCES empresa(id) ON DELETE SET NULL;

ALTER TABLE "pago_flow" ADD CONSTRAINT "pago_flow_organizacion_id_fkey" FOREIGN KEY (organizacion_id) REFERENCES organizacion(id) ON DELETE SET NULL;

ALTER TABLE "pago_flow" ADD CONSTRAINT "pago_flow_revisado_por_fkey" FOREIGN KEY (revisado_por) REFERENCES usuario(id) ON DELETE SET NULL;

ALTER TABLE "cobro_mensual" ADD CONSTRAINT "cobro_mensual_empresa_id_fkey" FOREIGN KEY (empresa_id) REFERENCES empresa(id) ON DELETE CASCADE;

ALTER TABLE "cobro_mensual" ADD CONSTRAINT "cobro_mensual_empresa_plan_id_fkey" FOREIGN KEY (empresa_plan_id) REFERENCES empresa_plan(id) ON DELETE SET NULL;

ALTER TABLE "cobro_mensual" ADD CONSTRAINT "cobro_mensual_organizacion_id_fkey" FOREIGN KEY (organizacion_id) REFERENCES organizacion(id) ON DELETE SET NULL;

CREATE UNIQUE INDEX cobro_mensual_empresa_periodo_folio_key ON public.cobro_mensual USING btree (empresa_id, periodo, TRIM(BOTH FROM folio)) WHERE ((folio IS NOT NULL) AND (TRIM(BOTH FROM folio) <> ''::text));

CREATE UNIQUE INDEX cobro_mensual_plan_periodo_sin_folio_key ON public.cobro_mensual USING btree (empresa_plan_id, periodo) WHERE ((empresa_plan_id IS NOT NULL) AND ((folio IS NULL) OR (TRIM(BOTH FROM folio) = ''::text)));

CREATE UNIQUE INDEX cobro_mensual_empresa_periodo_sin_folio_sin_plan_key ON public.cobro_mensual USING btree (empresa_id, periodo) WHERE ((empresa_plan_id IS NULL) AND ((folio IS NULL) OR (TRIM(BOTH FROM folio) = ''::text)));

ALTER TABLE "tarea" ADD CONSTRAINT "tarea_archivada_por_fkey" FOREIGN KEY (archivada_por) REFERENCES usuario(id) ON DELETE SET NULL;

ALTER TABLE "tarea" ADD CONSTRAINT "tarea_creado_por_fkey" FOREIGN KEY (creado_por) REFERENCES usuario(id) ON DELETE SET NULL;

ALTER TABLE "tarea" ADD CONSTRAINT "tarea_empresa_id_fkey" FOREIGN KEY (empresa_id) REFERENCES empresa(id) ON DELETE SET NULL;

ALTER TABLE "tarea" ADD CONSTRAINT "tarea_parent_id_fkey" FOREIGN KEY (parent_id) REFERENCES tarea(id) ON DELETE CASCADE;

ALTER TABLE "tarea" ADD CONSTRAINT "tarea_responsable_id_fkey" FOREIGN KEY (responsable_id) REFERENCES usuario(id) ON DELETE SET NULL;

ALTER TABLE "bitacora_sistema" ADD CONSTRAINT "bitacora_sistema_usuario_id_fkey" FOREIGN KEY (usuario_id) REFERENCES usuario(id) ON DELETE SET NULL;

ALTER TABLE "proceso_en_curso" ADD CONSTRAINT "proceso_en_curso_usuario_id_fkey" FOREIGN KEY (usuario_id) REFERENCES usuario(id) ON DELETE SET NULL;

ALTER TABLE "renta_formulario" ADD CONSTRAINT "renta_formulario_empresa_id_fkey" FOREIGN KEY (empresa_id) REFERENCES empresa(id) ON DELETE CASCADE;

ALTER TABLE "renta_formulario" ADD CONSTRAINT "renta_formulario_organizacion_id_fkey" FOREIGN KEY (organizacion_id) REFERENCES organizacion(id) ON DELETE SET NULL;

ALTER TABLE "renta_evento" ADD CONSTRAINT "renta_evento_empresa_id_fkey" FOREIGN KEY (empresa_id) REFERENCES empresa(id) ON DELETE CASCADE;

ALTER TABLE "renta_evento" ADD CONSTRAINT "renta_evento_organizacion_id_fkey" FOREIGN KEY (organizacion_id) REFERENCES organizacion(id) ON DELETE SET NULL;

ALTER TABLE "renta_evento" ADD CONSTRAINT "renta_evento_usuario_id_fkey" FOREIGN KEY (usuario_id) REFERENCES usuario(id) ON DELETE SET NULL;
