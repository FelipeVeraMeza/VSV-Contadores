-- GENERADO por qa/generar-esquema-correo (copia de generar-esquema-renta.mjs) desde producción (solo estructura, sin datos).

-- 2026-12-04T20:34:34.735Z · NO editar a mano: volver a generar.

CREATE TABLE "correo_plantilla" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organizacion_id" uuid,
  "nombre" character varying(120) NOT NULL,
  "descripcion" text,
  "asunto" character varying(300) NOT NULL,
  "cuerpo" text NOT NULL,
  "firma" text,
  "veces_usada" integer DEFAULT 0 NOT NULL,
  "usada_at" timestamp with time zone,
  "creado_por" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "firma_imagen" text,
  "usuario_id" uuid,
  CONSTRAINT "correo_plantilla_pkey" PRIMARY KEY (id)
);

CREATE TABLE "correo_campana" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organizacion_id" uuid,
  "asunto" character varying(300) NOT NULL,
  "cuerpo" text NOT NULL,
  "firma" text,
  "firma_imagen" text,
  "remitente" character varying(220) NOT NULL,
  "plantilla_id" uuid,
  "estado" character varying(20) DEFAULT 'pendiente'::character varying NOT NULL,
  "total" integer DEFAULT 0 NOT NULL,
  "enviados" integer DEFAULT 0 NOT NULL,
  "fallidos" integer DEFAULT 0 NOT NULL,
  "huella" character varying(64),
  "enviado_por" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "terminada_at" timestamp with time zone,
  "es_prueba" boolean DEFAULT false NOT NULL,
  CONSTRAINT "correo_campana_estado_valido" CHECK (((estado)::text = ANY ((ARRAY['pendiente'::character varying, 'enviando'::character varying, 'terminada'::character varying, 'detenida'::character varying, 'fallida'::character varying])::text[]))),
  CONSTRAINT "correo_campana_pkey" PRIMARY KEY (id)
);

CREATE TABLE "correo_envio" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "campana_id" uuid NOT NULL,
  "organizacion_id" uuid,
  "empresa_id" uuid,
  "razon_social" character varying(255),
  "destinatario" character varying(320) NOT NULL,
  "asunto_final" character varying(300),
  "cuerpo_final" text,
  "estado" character varying(20) DEFAULT 'pendiente'::character varying NOT NULL,
  "motivo" text,
  "proveedor_id" character varying(120),
  "intentos" smallint DEFAULT 0 NOT NULL,
  "enviado_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "es_prueba" boolean DEFAULT false NOT NULL,
  "con_copia" boolean DEFAULT false NOT NULL,
  CONSTRAINT "correo_envio_estado_valido" CHECK (((estado)::text = ANY ((ARRAY['pendiente'::character varying, 'enviado'::character varying, 'fallido'::character varying, 'omitido'::character varying, 'rebotado'::character varying])::text[]))),
  CONSTRAINT "correo_envio_pkey" PRIMARY KEY (id)
);

CREATE TABLE "correo_baja" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organizacion_id" uuid,
  "correo" character varying(320) NOT NULL,
  "motivo" text,
  "origen" character varying(20) DEFAULT 'enlace'::character varying NOT NULL,
  "campana_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "correo_baja_pkey" PRIMARY KEY (id)
);

CREATE TABLE "correo_recibido" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organizacion_id" uuid,
  "usuario_id" uuid,
  "buzon" character varying(120) DEFAULT 'INBOX'::character varying NOT NULL,
  "uid" bigint NOT NULL,
  "uid_validity" bigint NOT NULL,
  "message_id" character varying(500),
  "in_reply_to" character varying(500),
  "referencias" text,
  "de_nombre" character varying(300),
  "de_correo" character varying(320),
  "para" text,
  "asunto" character varying(500),
  "fecha" timestamp with time zone,
  "cuerpo_texto" text,
  "cuerpo_html" text,
  "tiene_adjuntos" boolean DEFAULT false NOT NULL,
  "adjuntos" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "visto" boolean DEFAULT false NOT NULL,
  "destacado" boolean DEFAULT false NOT NULL,
  "archivado" boolean DEFAULT false NOT NULL,
  "empresa_id" uuid,
  "creado_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "correo_recibido_pkey" PRIMARY KEY (id)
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

CREATE TABLE "cobro_gestion" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organizacion_id" uuid,
  "empresa_id" uuid NOT NULL,
  "cobro_id" uuid,
  "tipo" character varying(20) NOT NULL,
  "texto" text,
  "promesa_fecha" date,
  "promesa_monto" numeric,
  "promesa_estado" character varying(12),
  "usuario_id" uuid,
  "usuario_nombre" character varying(120),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "cobro_gestion_promesa_estado_check" CHECK (((promesa_estado)::text = ANY ((ARRAY['pendiente'::character varying, 'cumplida'::character varying, 'incumplida'::character varying])::text[]))),
  CONSTRAINT "cobro_gestion_tipo_check" CHECK (((tipo)::text = ANY ((ARRAY['nota'::character varying, 'llamada'::character varying, 'whatsapp'::character varying, 'correo'::character varying, 'promesa'::character varying, 'suspension'::character varying, 'reversion'::character varying])::text[]))),
  CONSTRAINT "cobro_gestion_pkey" PRIMARY KEY (id)
);

CREATE TABLE "crm_config" (
  "organizacion_id" uuid NOT NULL,
  "meta_mensual" numeric DEFAULT 0,
  "updated_at" timestamp with time zone DEFAULT now(),
  "responsable_defecto_id" uuid,
  CONSTRAINT "crm_config_pkey" PRIMARY KEY (organizacion_id)
);

CREATE UNIQUE INDEX ux_correo_plantilla_nombre_equipo ON public.correo_plantilla USING btree (organizacion_id, lower((nombre)::text)) WHERE (usuario_id IS NULL);

CREATE UNIQUE INDEX ux_correo_plantilla_nombre_propia ON public.correo_plantilla USING btree (usuario_id, lower((nombre)::text)) WHERE (usuario_id IS NOT NULL);

ALTER TABLE "correo_campana" ADD CONSTRAINT "correo_campana_plantilla_id_fkey" FOREIGN KEY (plantilla_id) REFERENCES correo_plantilla(id) ON DELETE SET NULL;

ALTER TABLE "correo_envio" ADD CONSTRAINT "correo_envio_campana_id_fkey" FOREIGN KEY (campana_id) REFERENCES correo_campana(id) ON DELETE CASCADE;

ALTER TABLE "correo_baja" ADD CONSTRAINT "correo_baja_campana_id_fkey" FOREIGN KEY (campana_id) REFERENCES correo_campana(id) ON DELETE SET NULL;

CREATE UNIQUE INDEX ux_correo_baja ON public.correo_baja USING btree (organizacion_id, lower((correo)::text));

CREATE UNIQUE INDEX correo_recibido_uid_uk ON public.correo_recibido USING btree (organizacion_id, buzon, uid_validity, uid);
