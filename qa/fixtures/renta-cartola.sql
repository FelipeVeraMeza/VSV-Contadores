-- Para las pruebas de la renta (10-12-2026): la cartola, con la MISMA estructura que
-- qa/fixtures/esquema-bancos.sql (generada desde producción). Solo lo que la
-- renta necesita para ligar un abono: la conciliación misma va simulada.
CREATE TABLE IF NOT EXISTS "movimientos_bancarios" (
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
