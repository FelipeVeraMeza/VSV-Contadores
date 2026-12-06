-- GENERADO por qa/generar-esquema-renta.mjs desde producción (solo estructura, sin datos).

-- 2026-12-05T02:51:32.101Z · NO editar a mano: volver a generar.

CREATE TYPE categoria_servicio AS ENUM ('Tributaria', 'Contabilidad', 'RRHH', 'Soporte', 'Legal');

CREATE TYPE estado_persona AS ENUM ('prospecto', 'activo', 'inactivo', 'perdido');

CREATE TYPE estado_servicio AS ENUM ('Activo', 'Pendiente', 'Suspendido');

CREATE TYPE origen_persona AS ENUM ('manual', 'whatsapp', 'correo', 'web', 'import', 'integracion');

CREATE TABLE "servicio" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "nombre" character varying(255) NOT NULL,
  "slug" character varying(100) NOT NULL,
  "es_critico" boolean DEFAULT false,
  "categoria" categoria_servicio NOT NULL,
  "descripcion" text,
  "activo" boolean DEFAULT true,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
  "organizacion_id" uuid,
  CONSTRAINT "servicio_pkey" PRIMARY KEY (id),
  CONSTRAINT "servicio_slug_key" UNIQUE (slug)
);

CREATE TABLE "empresa_servicio" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "empresa_id" uuid,
  "servicio_id" uuid,
  "estado" estado_servicio DEFAULT 'Pendiente'::estado_servicio,
  "precio_pactado" numeric,
  "fecha_inicio" timestamp with time zone,
  "fecha_termino" timestamp with time zone,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
  "periodicidad" character varying(20) DEFAULT 'mensual'::character varying,
  "primera_facturacion" date,
  CONSTRAINT "empresa_servicio_pkey" PRIMARY KEY (id)
);

CREATE TABLE "sucursal" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "empresa_id" uuid,
  "direccion" character varying(255) NOT NULL,
  "comuna" character varying(100) NOT NULL,
  "ciudad" character varying(100) NOT NULL,
  "telefono_sucursal" character varying(50),
  "es_casa_matriz" boolean DEFAULT true,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "sucursal_pkey" PRIMARY KEY (id)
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

CREATE TABLE "persona_correo" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "persona_id" uuid NOT NULL,
  "correo" character varying(255) NOT NULL,
  "correo_norm" character varying(255),
  "tipo" character varying(20) DEFAULT 'personal'::character varying,
  "principal" boolean DEFAULT false,
  CONSTRAINT "persona_correo_pkey" PRIMARY KEY (id)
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

ALTER TABLE "empresa_servicio" ADD CONSTRAINT "empresa_servicio_servicio_id_fkey" FOREIGN KEY (servicio_id) REFERENCES servicio(id) ON DELETE RESTRICT;

CREATE UNIQUE INDEX ux_persona_rut_hash_org ON public.persona USING btree (organizacion_id, rut_hash) WHERE (rut_hash IS NOT NULL);

ALTER TABLE "persona_correo" ADD CONSTRAINT "persona_correo_persona_id_fkey" FOREIGN KEY (persona_id) REFERENCES persona(id) ON DELETE CASCADE;
