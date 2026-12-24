-- GENERADO por qa/generar-esquema-renta.mjs desde producción (solo estructura, sin datos).

-- 2026-12-24T01:41:24.584Z · NO editar a mano: volver a generar.

CREATE TYPE estado_persona AS ENUM ('prospecto', 'activo', 'inactivo', 'perdido');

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
  "solo_cobranza" boolean DEFAULT false NOT NULL,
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
  "cobranza_responsable_id" uuid,
  CONSTRAINT "empresa_estado_f29_check" CHECK (((estado_f29)::text = ANY ((ARRAY['DECLARADO'::character varying, 'PENDIENTE'::character varying, 'NO DECLARAR'::character varying, 'GUARDADO'::character varying, 'NOTIFICADO'::character varying, 'VENCIDO'::character varying])::text[]))),
  CONSTRAINT "empresa_estado_pago_check" CHECK (((estado_pago)::text = ANY ((ARRAY['AL DIA'::character varying, 'NO PAGADO'::character varying, 'SERVICIO SUSPENDIDO'::character varying])::text[]))),
  CONSTRAINT "empresa_score_check" CHECK (((score >= 0) AND (score <= 100))),
  CONSTRAINT "empresa_tipo_cliente_check" CHECK (((tipo_cliente IS NULL) OR ((tipo_cliente)::text = ANY ((ARRAY['Empresa'::character varying, 'Persona'::character varying])::text[])))),
  CONSTRAINT "empresa_pkey" PRIMARY KEY (id),
  CONSTRAINT "empresa_rut_hash_org_key" UNIQUE (organizacion_id, rut_hash)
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
  "valor_estimado" numeric(12,0),
  "referido_por" text,
  "campana" text,
  "calificacion" jsonb,
  CONSTRAINT "persona_pkey" PRIMARY KEY (id)
);

CREATE TABLE "proyecto" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organizacion_id" uuid,
  "nombre" character varying(150) NOT NULL,
  "descripcion" text,
  "color" character varying(20) DEFAULT '#199b4d'::character varying,
  "estado" character varying(20) DEFAULT 'activo'::character varying NOT NULL,
  "creado_por" uuid,
  "created_at" timestamp with time zone DEFAULT now(),
  "responsable_id" uuid,
  "fecha_inicio" date,
  "fecha_termino" date,
  "archivado_at" timestamp with time zone,
  "updated_at" timestamp with time zone DEFAULT now(),
  CONSTRAINT "proyecto_estado_valido" CHECK (((estado)::text = ANY ((ARRAY['activo'::character varying, 'pausado'::character varying, 'completado'::character varying, 'archivado'::character varying])::text[]))),
  CONSTRAINT "proyecto_fechas_coherentes" CHECK (((fecha_inicio IS NULL) OR (fecha_termino IS NULL) OR (fecha_termino >= fecha_inicio))),
  CONSTRAINT "proyecto_pkey" PRIMARY KEY (id)
);

CREATE TABLE "proyecto_integrante" (
  "proyecto_id" uuid NOT NULL,
  "usuario_id" uuid NOT NULL,
  "rol" character varying(20) DEFAULT 'integrante'::character varying NOT NULL,
  "agregado_por" uuid,
  "created_at" timestamp with time zone DEFAULT now(),
  CONSTRAINT "proyecto_integrante_rol_valido" CHECK (((rol)::text = ANY ((ARRAY['responsable'::character varying, 'integrante'::character varying])::text[]))),
  CONSTRAINT "proyecto_integrante_pkey" PRIMARY KEY (proyecto_id, usuario_id)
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

CREATE TABLE "tarea_colaborador" (
  "tarea_id" uuid NOT NULL,
  "usuario_id" uuid NOT NULL,
  CONSTRAINT "tarea_colaborador_pkey" PRIMARY KEY (tarea_id, usuario_id)
);

CREATE TABLE "tarea_comentario" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "tarea_id" uuid NOT NULL,
  "usuario_id" uuid,
  "usuario_nombre" character varying(150),
  "texto" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now(),
  CONSTRAINT "tarea_comentario_pkey" PRIMARY KEY (id)
);

CREATE TABLE "tarea_adjunto" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "tarea_id" uuid NOT NULL,
  "nombre" character varying(255) NOT NULL,
  "mime" character varying(120),
  "tamano" integer,
  "contenido" bytea NOT NULL,
  "subido_por" uuid,
  "usuario_nombre" character varying(150),
  "created_at" timestamp with time zone DEFAULT now(),
  CONSTRAINT "tarea_adjunto_pkey" PRIMARY KEY (id)
);

CREATE TABLE "tarea_vinculo" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organizacion_id" uuid,
  "origen_id" uuid NOT NULL,
  "destino_id" uuid NOT NULL,
  "tipo" character varying(20) NOT NULL,
  "nota" text,
  "creado_por" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "tarea_vinculo_no_reflexivo" CHECK ((origen_id <> destino_id)),
  CONSTRAINT "tarea_vinculo_tipo_check" CHECK (((tipo)::text = ANY ((ARRAY['duplica'::character varying, 'bloquea'::character varying, 'relacionada'::character varying])::text[]))),
  CONSTRAINT "tarea_vinculo_pkey" PRIMARY KEY (id)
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

ALTER TABLE "empresa" ADD CONSTRAINT "empresa_cobranza_responsable_id_fkey" FOREIGN KEY (cobranza_responsable_id) REFERENCES usuario(id) ON DELETE SET NULL;

ALTER TABLE "empresa" ADD CONSTRAINT "empresa_organizacion_id_fkey" FOREIGN KEY (organizacion_id) REFERENCES organizacion(id) ON DELETE SET NULL;

ALTER TABLE "empresa" ADD CONSTRAINT "empresa_plan_id_fkey" FOREIGN KEY (plan_id) REFERENCES plan(id) ON DELETE SET NULL;

ALTER TABLE "empresa" ADD CONSTRAINT "empresa_responsable_id_fkey" FOREIGN KEY (responsable_id) REFERENCES usuario(id) ON DELETE SET NULL;

CREATE UNIQUE INDEX empresa_una_principal_por_organizacion ON public.empresa USING btree (organizacion_id) WHERE es_principal;

ALTER TABLE "persona" ADD CONSTRAINT "persona_creado_por_fkey" FOREIGN KEY (creado_por) REFERENCES usuario(id) ON DELETE SET NULL;

ALTER TABLE "persona" ADD CONSTRAINT "persona_ejecutivo_id_fkey" FOREIGN KEY (ejecutivo_id) REFERENCES usuario(id) ON DELETE SET NULL;

CREATE UNIQUE INDEX ux_persona_rut_hash_org ON public.persona USING btree (organizacion_id, rut_hash) WHERE (rut_hash IS NOT NULL);

ALTER TABLE "proyecto" ADD CONSTRAINT "proyecto_creado_por_fkey" FOREIGN KEY (creado_por) REFERENCES usuario(id) ON DELETE SET NULL;

ALTER TABLE "proyecto" ADD CONSTRAINT "proyecto_responsable_id_fkey" FOREIGN KEY (responsable_id) REFERENCES usuario(id) ON DELETE SET NULL;

CREATE UNIQUE INDEX uq_proyecto_nombre_por_organizacion ON public.proyecto USING btree (organizacion_id, lower(TRIM(BOTH FROM nombre))) WHERE ((estado)::text <> 'archivado'::text);

ALTER TABLE "proyecto_integrante" ADD CONSTRAINT "proyecto_integrante_agregado_por_fkey" FOREIGN KEY (agregado_por) REFERENCES usuario(id) ON DELETE SET NULL;

ALTER TABLE "proyecto_integrante" ADD CONSTRAINT "proyecto_integrante_proyecto_id_fkey" FOREIGN KEY (proyecto_id) REFERENCES proyecto(id) ON DELETE CASCADE;

ALTER TABLE "proyecto_integrante" ADD CONSTRAINT "proyecto_integrante_usuario_id_fkey" FOREIGN KEY (usuario_id) REFERENCES usuario(id) ON DELETE CASCADE;

ALTER TABLE "tarea" ADD CONSTRAINT "tarea_archivada_por_fkey" FOREIGN KEY (archivada_por) REFERENCES usuario(id) ON DELETE SET NULL;

ALTER TABLE "tarea" ADD CONSTRAINT "tarea_creado_por_fkey" FOREIGN KEY (creado_por) REFERENCES usuario(id) ON DELETE SET NULL;

ALTER TABLE "tarea" ADD CONSTRAINT "tarea_empresa_id_fkey" FOREIGN KEY (empresa_id) REFERENCES empresa(id) ON DELETE SET NULL;

ALTER TABLE "tarea" ADD CONSTRAINT "tarea_parent_id_fkey" FOREIGN KEY (parent_id) REFERENCES tarea(id) ON DELETE CASCADE;

ALTER TABLE "tarea" ADD CONSTRAINT "tarea_persona_id_fkey" FOREIGN KEY (persona_id) REFERENCES persona(id) ON DELETE SET NULL;

ALTER TABLE "tarea" ADD CONSTRAINT "tarea_proyecto_id_fkey" FOREIGN KEY (proyecto_id) REFERENCES proyecto(id) ON DELETE SET NULL;

ALTER TABLE "tarea" ADD CONSTRAINT "tarea_responsable_id_fkey" FOREIGN KEY (responsable_id) REFERENCES usuario(id) ON DELETE SET NULL;

ALTER TABLE "tarea_colaborador" ADD CONSTRAINT "tarea_colaborador_tarea_id_fkey" FOREIGN KEY (tarea_id) REFERENCES tarea(id) ON DELETE CASCADE;

ALTER TABLE "tarea_colaborador" ADD CONSTRAINT "tarea_colaborador_usuario_id_fkey" FOREIGN KEY (usuario_id) REFERENCES usuario(id) ON DELETE CASCADE;

ALTER TABLE "tarea_comentario" ADD CONSTRAINT "tarea_comentario_tarea_id_fkey" FOREIGN KEY (tarea_id) REFERENCES tarea(id) ON DELETE CASCADE;

ALTER TABLE "tarea_comentario" ADD CONSTRAINT "tarea_comentario_usuario_id_fkey" FOREIGN KEY (usuario_id) REFERENCES usuario(id) ON DELETE SET NULL;

ALTER TABLE "tarea_adjunto" ADD CONSTRAINT "tarea_adjunto_subido_por_fkey" FOREIGN KEY (subido_por) REFERENCES usuario(id) ON DELETE SET NULL;

ALTER TABLE "tarea_adjunto" ADD CONSTRAINT "tarea_adjunto_tarea_id_fkey" FOREIGN KEY (tarea_id) REFERENCES tarea(id) ON DELETE CASCADE;

ALTER TABLE "tarea_vinculo" ADD CONSTRAINT "tarea_vinculo_creado_por_fkey" FOREIGN KEY (creado_por) REFERENCES usuario(id) ON DELETE SET NULL;

ALTER TABLE "tarea_vinculo" ADD CONSTRAINT "tarea_vinculo_destino_id_fkey" FOREIGN KEY (destino_id) REFERENCES tarea(id) ON DELETE CASCADE;

ALTER TABLE "tarea_vinculo" ADD CONSTRAINT "tarea_vinculo_organizacion_id_fkey" FOREIGN KEY (organizacion_id) REFERENCES organizacion(id) ON DELETE CASCADE;

ALTER TABLE "tarea_vinculo" ADD CONSTRAINT "tarea_vinculo_origen_id_fkey" FOREIGN KEY (origen_id) REFERENCES tarea(id) ON DELETE CASCADE;

CREATE UNIQUE INDEX tarea_vinculo_unico ON public.tarea_vinculo USING btree (origen_id, destino_id, tipo);

ALTER TABLE "notificacion" ADD CONSTRAINT "notificacion_actor_id_fkey" FOREIGN KEY (actor_id) REFERENCES usuario(id) ON DELETE SET NULL;

ALTER TABLE "notificacion" ADD CONSTRAINT "notificacion_usuario_id_fkey" FOREIGN KEY (usuario_id) REFERENCES usuario(id) ON DELETE CASCADE;

ALTER TABLE "bitacora_sistema" ADD CONSTRAINT "bitacora_sistema_usuario_id_fkey" FOREIGN KEY (usuario_id) REFERENCES usuario(id) ON DELETE SET NULL;
