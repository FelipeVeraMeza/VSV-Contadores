-- COBROS, MODO PRUEBA Y PROSPECTOS DE WHATSAPP · 23-10-2026
--
-- Lo pidió Felipe el 22/23-10 (docs/prompt-cobros-prospectos-modo-prueba.md):
--
-- 1. «Marcar pagada» dice CÓMO se pagó y QUIÉN lo registró.
--    · `medio_pago` admite 'flow' (antes un pago de Flow quedaba como
--      «tarjeta» o «transferencia» según el medio que usó dentro de Flow).
--    · `pago_nota`, `pago_registrado_por`, `pago_registrado_nombre`.
--    · Los cobros ya conciliados con un pago de Flow pasan a decir 'flow'.
--
-- 2. Modo prueba total: lo que crea una solicitud PRUEBA-… (empresa, persona,
--    cobro, tareas) queda marcado `es_prueba` y no aparece en el Cobro del
--    Mes, la bandeja de pagos ni la facturación masiva.
--
-- 3. Prospectos de WhatsApp: un número nuevo ya no es prospecto por escribir.
--    · `whatsapp_sesion.prospectos_modo`: automatico | aprobacion | nunca.
--    · `whatsapp_conversacion.calif_*`: lo que dijo la IA de la conversación.
--    · `whatsapp_excluido`: números que alguien marcó «no es prospecto».
--
-- Idempotente. Deshacer: ROLLBACK_2026-10-23_pagos_prueba_prospectos.sql

-- 1 · Medio de pago ----------------------------------------------------------
ALTER TABLE cobro_mensual ADD COLUMN IF NOT EXISTS pago_nota text;
ALTER TABLE cobro_mensual ADD COLUMN IF NOT EXISTS pago_registrado_por uuid;
ALTER TABLE cobro_mensual ADD COLUMN IF NOT EXISTS pago_registrado_nombre varchar(120);
ALTER TABLE cobro_mensual DROP CONSTRAINT IF EXISTS cobro_mensual_medio_pago_check;
ALTER TABLE cobro_mensual ADD CONSTRAINT cobro_mensual_medio_pago_check CHECK (
  medio_pago IS NULL OR medio_pago IN ('flow', 'transferencia', 'efectivo', 'cheque', 'tarjeta', 'otro'));

UPDATE cobro_mensual cm SET medio_pago = 'flow'
  FROM conciliacion_pago cp
 WHERE cp.cobro_id = cm.id AND cp.origen = 'flow' AND cp.marco_pagada
   AND cm.estado = 'PAGADA' AND cm.medio_pago IS DISTINCT FROM 'flow';

-- 2 · Modo prueba ------------------------------------------------------------
ALTER TABLE empresa       ADD COLUMN IF NOT EXISTS es_prueba boolean NOT NULL DEFAULT false;
ALTER TABLE persona       ADD COLUMN IF NOT EXISTS es_prueba boolean NOT NULL DEFAULT false;
ALTER TABLE cobro_mensual ADD COLUMN IF NOT EXISTS es_prueba boolean NOT NULL DEFAULT false;
ALTER TABLE tarea         ADD COLUMN IF NOT EXISTS es_prueba boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS empresa_es_prueba_idx ON empresa (organizacion_id) WHERE es_prueba;

-- 3 · Prospectos de WhatsApp -------------------------------------------------
ALTER TABLE whatsapp_sesion ADD COLUMN IF NOT EXISTS prospectos_modo varchar(12) NOT NULL DEFAULT 'aprobacion';
ALTER TABLE whatsapp_sesion DROP CONSTRAINT IF EXISTS whatsapp_sesion_prospectos_modo_check;
ALTER TABLE whatsapp_sesion ADD CONSTRAINT whatsapp_sesion_prospectos_modo_check
  CHECK (prospectos_modo IN ('automatico', 'aprobacion', 'nunca'));

-- tipo: personal | cliente | proveedor | interes | spam | sin_datos
-- estado: por_confirmar (la IA cree que es prospecto y una persona decide),
--         confirmado (es prospecto), descartado (no lo es).
ALTER TABLE whatsapp_conversacion ADD COLUMN IF NOT EXISTS calif_tipo varchar(12);
ALTER TABLE whatsapp_conversacion ADD COLUMN IF NOT EXISTS calif_confianza varchar(6);
ALTER TABLE whatsapp_conversacion ADD COLUMN IF NOT EXISTS calif_necesidad text;
ALTER TABLE whatsapp_conversacion ADD COLUMN IF NOT EXISTS calif_razon text;
ALTER TABLE whatsapp_conversacion ADD COLUMN IF NOT EXISTS calif_proximo date;
ALTER TABLE whatsapp_conversacion ADD COLUMN IF NOT EXISTS calif_estado varchar(14);
ALTER TABLE whatsapp_conversacion ADD COLUMN IF NOT EXISTS calif_at timestamptz;
ALTER TABLE whatsapp_conversacion ADD COLUMN IF NOT EXISTS calif_mensajes integer NOT NULL DEFAULT 0;
ALTER TABLE whatsapp_conversacion DROP CONSTRAINT IF EXISTS whatsapp_conversacion_calif_estado_check;
ALTER TABLE whatsapp_conversacion ADD CONSTRAINT whatsapp_conversacion_calif_estado_check
  CHECK (calif_estado IS NULL OR calif_estado IN ('por_confirmar', 'confirmado', 'descartado'));
CREATE INDEX IF NOT EXISTS whatsapp_conversacion_por_confirmar_idx
  ON whatsapp_conversacion (sesion_id) WHERE calif_estado = 'por_confirmar';

CREATE TABLE IF NOT EXISTS whatsapp_excluido (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organizacion_id uuid,
  telefono8       varchar(8) NOT NULL,
  motivo          text,
  creado_por      uuid,
  creado_nombre   varchar(120),
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS whatsapp_excluido_uno_idx
  ON whatsapp_excluido (COALESCE(organizacion_id, '00000000-0000-0000-0000-000000000000'::uuid), telefono8);

-- 4 · «Borrar datos de prueba» --------------------------------------------
-- El contrato aceptado y el firmado siguen siendo inmutables. La ÚNICA
-- excepción: los de una solicitud PRUEBA-…, y solo si el borrado lo pide
-- «Borrar datos de prueba» (admin.js · borrarDatosDePrueba), que enciende
-- ov.borrar_pruebas dentro de su transacción.
CREATE OR REPLACE FUNCTION ov_documento_inmutable() RETURNS trigger AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF OLD.tipo IN ('aceptado', 'firmado') THEN
            IF current_setting('ov.borrar_pruebas', true) = 'on'
               AND EXISTS (SELECT 1 FROM ov_solicitud s WHERE s.id = OLD.solicitud_id AND s.codigo LIKE 'PRUEBA-%') THEN
                RETURN OLD;
            END IF;
            RAISE EXCEPTION 'El documento % (%) es inmutable: no se puede borrar.', OLD.id, OLD.tipo;
        END IF;
        RETURN OLD;
    END IF;
    IF OLD.tipo IN ('aceptado', 'firmado')
       AND (NEW.contenido IS DISTINCT FROM OLD.contenido OR NEW.sha256 IS DISTINCT FROM OLD.sha256
            OR NEW.tipo IS DISTINCT FROM OLD.tipo OR NEW.solicitud_id IS DISTINCT FROM OLD.solicitud_id) THEN
        RAISE EXCEPTION 'El documento % (%) es inmutable: se guarda una versión nueva en vez de modificarlo.', OLD.id, OLD.tipo;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- 5 · Tarea madre de la oficina virtual -----------------------------------
-- «Estas tareas deben quedar en una tarea padre especial» (Felipe, 23-10). Las
-- tareas de la venta online (títulos «Oficina virtual …») pasan a colgar de
-- «Oficina virtual · ventas online»; las de una PRUEBA-…, de «[PRUEBA] Oficina
-- virtual · pruebas». El código nuevo hace lo mismo con las que vengan
-- (src/services/ov/avisos.js · tareaMadreOv). Idempotente.
UPDATE tarea SET es_prueba = true
 WHERE NOT es_prueba AND tipo = 'ticket' AND titulo ~ 'PRUEBA-[0-9]{4}-[0-9]+';

INSERT INTO tarea (organizacion_id, titulo, descripcion, tipo, prioridad, estado, responsable_id, origen, visibilidad, es_prueba)
SELECT DISTINCT ON (t.organizacion_id, t.es_prueba)
       t.organizacion_id,
       CASE WHEN t.es_prueba THEN '[PRUEBA] Oficina virtual · pruebas' ELSE 'Oficina virtual · ventas online' END,
       'Agrupa las tareas que crea la venta online de oficina virtual: cada una es un paso de una solicitud (firma en MiGrup, factura, boleta, devolución). Se cierran las subtareas; esta queda abierta.',
       'tarea', 'media', 'en_proceso', t.responsable_id, 'oficina_virtual', 'proyecto', t.es_prueba
  FROM tarea t
 WHERE t.tipo = 'ticket' AND t.parent_id IS NULL AND t.archivada_at IS NULL
   AND (t.titulo LIKE 'Oficina virtual %' OR t.titulo LIKE '[PRUEBA] Oficina virtual %')
   AND NOT EXISTS (SELECT 1 FROM tarea m
                    WHERE m.organizacion_id IS NOT DISTINCT FROM t.organizacion_id AND m.origen = 'oficina_virtual'
                      AND m.parent_id IS NULL AND m.archivada_at IS NULL AND m.es_prueba = t.es_prueba)
 ORDER BY t.organizacion_id, t.es_prueba, t.created_at DESC;

UPDATE tarea t SET parent_id = m.id, updated_at = now()
  FROM tarea m
 WHERE m.origen = 'oficina_virtual' AND m.parent_id IS NULL AND m.archivada_at IS NULL
   AND m.organizacion_id IS NOT DISTINCT FROM t.organizacion_id AND m.es_prueba = t.es_prueba
   AND t.id <> m.id AND t.parent_id IS NULL AND t.tipo = 'ticket'
   AND (t.titulo LIKE 'Oficina virtual %' OR t.titulo LIKE '[PRUEBA] Oficina virtual %');
