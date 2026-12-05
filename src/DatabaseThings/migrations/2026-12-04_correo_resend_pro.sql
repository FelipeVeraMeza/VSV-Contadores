-- ============================================================================
-- CORREO · RESEND PRO: ENTREGA, APERTURAS, REBOTES, RESPUESTAS, PROGRAMADOS
-- 04-12-2026
-- ----------------------------------------------------------------------------
-- Hasta hoy sabíamos solo que Resend ACEPTÓ el correo. No si llegó, si rebotó,
-- si lo abrieron ni si el cliente contestó. Con el plan Pro, Resend avisa cada
-- cosa por webhook; esto es donde se guarda.
--
-- 1. correo_envio
--    · campana_id deja de ser obligatorio: los correos sueltos del sistema
--      (factura, cotización, respuesta desde la bandeja…) también se anotan, y
--      no pertenecen a ninguna campaña. Antes no quedaban en ninguna parte y la
--      cuota no los contaba aunque Resend sí.
--    · tipo: de qué es el correo (campana, recordatorio, factura, interno…).
--      «interno» = al equipo; Enviados no lo mezcla con lo que salió a clientes.
--    · estado_entrega + fechas de cada evento del proveedor.
--    · programado_para: envío con hora (Resend lo guarda y lo suelta a esa hora).
--    · cobro_id / folio: para amarrar aperturas, clics y respuestas al cobro.
--    · estado admite 'programado' y 'cancelado'.
-- 2. correo_evento     cada aviso del webhook tal cual llegó (svix_id único:
--                      Resend reintenta y no se procesa dos veces).
-- 3. correo_invalido   direcciones que rebotaron en duro, para corregir la ficha.
--                      Es una lista: no bloquea envíos.
-- 4. correo_recibido   admite respuestas que llegan por Resend (no por IMAP):
--                      origen, id del proveedor, el envío al que contesta y si
--                      es una respuesta automática («fuera de oficina»).
-- 5. correo_campana    programada_para, alerta de rebotes ya avisada, y el
--                      estado 'programada'.
--
-- Solo agrega. Se puede correr más de una vez.
-- Deshacer: ROLLBACK_2026-12-04_correo_resend_pro.sql
-- ============================================================================
BEGIN;
SET LOCAL lock_timeout = '5s';   -- si la tabla está ocupada, falla en vez de trabar la base

-- 1. correo_envio -------------------------------------------------------------
ALTER TABLE correo_envio ALTER COLUMN campana_id DROP NOT NULL;

ALTER TABLE correo_envio
    ADD COLUMN IF NOT EXISTS tipo              varchar(40),
    ADD COLUMN IF NOT EXISTS estado_entrega    varchar(20),
    ADD COLUMN IF NOT EXISTS entregado_at      timestamptz,
    ADD COLUMN IF NOT EXISTS demorado_at       timestamptz,
    ADD COLUMN IF NOT EXISTS rebotado_at       timestamptz,
    ADD COLUMN IF NOT EXISTS rebote_tipo       varchar(40),
    ADD COLUMN IF NOT EXISTS rebote_detalle    text,
    ADD COLUMN IF NOT EXISTS spam_at           timestamptz,
    ADD COLUMN IF NOT EXISTS abierto_at        timestamptz,
    ADD COLUMN IF NOT EXISTS aperturas         integer NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS clic_at           timestamptz,
    ADD COLUMN IF NOT EXISTS clics             integer NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS clic_pago_at      timestamptz,
    ADD COLUMN IF NOT EXISTS ultimo_evento_at  timestamptz,
    ADD COLUMN IF NOT EXISTS programado_para   timestamptz,
    ADD COLUMN IF NOT EXISTS cobro_id          uuid,
    ADD COLUMN IF NOT EXISTS folio             varchar(30),
    ADD COLUMN IF NOT EXISTS reintento_de      uuid;

ALTER TABLE correo_envio DROP CONSTRAINT IF EXISTS correo_envio_estado_valido;
ALTER TABLE correo_envio ADD CONSTRAINT correo_envio_estado_valido CHECK (
    estado IN ('pendiente','enviado','fallido','omitido','rebotado','programado','cancelado'));

ALTER TABLE correo_envio DROP CONSTRAINT IF EXISTS correo_envio_entrega_valida;
ALTER TABLE correo_envio ADD CONSTRAINT correo_envio_entrega_valida CHECK (
    estado_entrega IS NULL OR estado_entrega IN
    ('enviado','entregado','demorado','rebotado','spam','fallido','programado','cancelado'));

CREATE INDEX IF NOT EXISTS ix_correo_envio_proveedor ON correo_envio (proveedor_id) WHERE proveedor_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_correo_envio_cobro     ON correo_envio (cobro_id, created_at DESC) WHERE cobro_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_correo_envio_mes       ON correo_envio (enviado_at) WHERE estado = 'enviado';

-- 2. correo_evento ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS correo_evento (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    svix_id         varchar(120) NOT NULL,
    tipo            varchar(60)  NOT NULL,
    proveedor_id    varchar(120),
    envio_id        uuid REFERENCES correo_envio(id) ON DELETE SET NULL,
    organizacion_id uuid REFERENCES organizacion(id) ON DELETE CASCADE,
    datos           jsonb NOT NULL DEFAULT '{}'::jsonb,
    ocurrido_at     timestamptz,
    created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_correo_evento_svix ON correo_evento (svix_id);
CREATE INDEX IF NOT EXISTS ix_correo_evento_envio ON correo_evento (envio_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_correo_evento_prov  ON correo_evento (proveedor_id);

-- 3. correo_invalido ----------------------------------------------------------
CREATE TABLE IF NOT EXISTS correo_invalido (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organizacion_id uuid REFERENCES organizacion(id) ON DELETE CASCADE,
    correo          varchar(320) NOT NULL,
    empresa_id      uuid REFERENCES empresa(id) ON DELETE SET NULL,
    motivo          text,
    envio_id        uuid REFERENCES correo_envio(id) ON DELETE SET NULL,
    resuelto_at     timestamptz,
    resuelto_por    uuid REFERENCES usuario(id) ON DELETE SET NULL,
    created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_correo_invalido
    ON correo_invalido (organizacion_id, lower(correo)) WHERE resuelto_at IS NULL;

-- 4. correo_recibido ----------------------------------------------------------
ALTER TABLE correo_recibido
    ADD COLUMN IF NOT EXISTS origen         varchar(20) NOT NULL DEFAULT 'imap',
    ADD COLUMN IF NOT EXISTS proveedor_id   varchar(120),
    ADD COLUMN IF NOT EXISTS envio_id       uuid REFERENCES correo_envio(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS es_automatica  boolean NOT NULL DEFAULT false;
-- Lo que llega por Resend no tiene uid de IMAP. NO se toca el índice único de
-- IMAP (la sincronización hace ON CONFLICT sobre él): estas filas van en el
-- buzón 'RESEND', con uid_validity 0 y un uid sacado de su id del proveedor.
-- Lo que de verdad impide duplicarlas es este índice.
CREATE UNIQUE INDEX IF NOT EXISTS ux_correo_recibido_proveedor
    ON correo_recibido (proveedor_id) WHERE proveedor_id IS NOT NULL;

-- 5. correo_campana -----------------------------------------------------------
ALTER TABLE correo_campana
    ADD COLUMN IF NOT EXISTS programada_para      timestamptz,
    ADD COLUMN IF NOT EXISTS alerta_rebotes_at    timestamptz;
ALTER TABLE correo_campana DROP CONSTRAINT IF EXISTS correo_campana_estado_valido;
ALTER TABLE correo_campana ADD CONSTRAINT correo_campana_estado_valido CHECK (
    estado IN ('pendiente','enviando','terminada','detenida','fallida','programada','cancelada'));

COMMIT;
