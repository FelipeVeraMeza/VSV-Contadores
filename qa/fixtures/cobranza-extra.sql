-- Para las pruebas de Cobranza (21-12-2026): lo que esquema-bancos.sql no trae.

-- Copiado de los otros fixtures (generados desde producción); las de WhatsApp y

-- feriado, con las columnas de producción al 21-12-2026.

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

CREATE TABLE "cobranza_config" (
  "organizacion_id" uuid NOT NULL,
  "activo" boolean DEFAULT false NOT NULL,
  "dias" integer[] DEFAULT '{5,10,20}'::integer[] NOT NULL,
  "ultimo_envio" date,
  "ultimo_resultado" text,
  "updated_por" character varying(120),
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "cobranza_config_pkey" PRIMARY KEY (organizacion_id)
);

CREATE TABLE "correos_facturas" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "folio" text,
  "rut" text,
  "razon_social" text,
  "correo" text,
  "estado" text,
  "motivo" text,
  "datos" jsonb,
  "fecha" timestamp without time zone DEFAULT now(),
  "organizacion_id" uuid,
  CONSTRAINT "correos_facturas_pkey" PRIMARY KEY (id),
  CONSTRAINT "correos_facturas_folio_key" UNIQUE (folio)
);

CREATE TABLE feriado (fecha date PRIMARY KEY, nombre varchar(120));
CREATE TABLE flow_cliente (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organizacion_id uuid, empresa_id uuid, estado varchar(20));
CREATE TABLE admin_modulos (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), usuario_id uuid, puede_ver_contabilidad boolean, puede_ver_facturacion boolean, puede_ver_rrhh boolean, puede_ver_operacion_renta boolean, puede_ver_crm boolean, puede_ver_admin boolean);
CREATE TABLE sessions (session_id varchar(100) PRIMARY KEY, usuario_id uuid, expires_at timestamptz, last_seen_at timestamptz);
CREATE TABLE whatsapp_sesion (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organizacion_id uuid, empresa_id uuid, nombre varchar(100), telefono varchar(30),
  estado varchar(20) DEFAULT 'desconectado', auto_ia boolean DEFAULT false, activo boolean DEFAULT true, ultimo_conectado_at timestamptz,
  creado_por uuid, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now(), prospectos_modo varchar(12));
CREATE TABLE whatsapp_conversacion (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), sesion_id uuid REFERENCES whatsapp_sesion(id), empresa_id uuid, jid varchar(120), telefono varchar(30),
  nombre_contacto varchar(255), no_leidos int DEFAULT 0, auto_ia boolean DEFAULT true, ultimo_mensaje_preview text, ultimo_mensaje_at timestamptz,
  created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now(), ia_reset_at timestamptz, calif_tipo varchar(12), calif_confianza varchar(6),
  calif_necesidad text, calif_razon text, calif_proximo date, calif_estado varchar(14), calif_at timestamptz, calif_mensajes int DEFAULT 0, UNIQUE (sesion_id, jid));
CREATE TABLE whatsapp_mensaje (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), conversacion_id uuid REFERENCES whatsapp_conversacion(id), direccion varchar(3), tipo varchar(20) DEFAULT 'text',
  cuerpo text, media_url text, wa_message_id varchar(128), estado varchar(20), es_ia boolean DEFAULT false, enviado_por uuid,
  "timestamp" timestamptz DEFAULT now(), created_at timestamptz DEFAULT now(), UNIQUE (conversacion_id, wa_message_id));
