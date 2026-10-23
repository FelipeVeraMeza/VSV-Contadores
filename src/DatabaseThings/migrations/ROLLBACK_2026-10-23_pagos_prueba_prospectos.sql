-- Las tareas de la oficina virtual vuelven a quedar sueltas y se borra la madre.
UPDATE tarea SET parent_id = NULL
 WHERE parent_id IN (SELECT id FROM tarea WHERE origen = 'oficina_virtual' AND parent_id IS NULL);
DELETE FROM tarea WHERE origen = 'oficina_virtual' AND parent_id IS NULL;

-- Deshace 2026-10-23_pagos_prueba_prospectos.sql.
-- OJO: los cobros que decían 'flow' vuelven a 'tarjeta' (no se sabe cuál era
-- el medio dentro de Flow), y se pierden la nota y quién registró cada pago.
-- Los datos de prueba quedan sin marca: bórralos ANTES con «Borrar datos de prueba».
UPDATE cobro_mensual SET medio_pago = 'tarjeta' WHERE medio_pago = 'flow';
ALTER TABLE cobro_mensual DROP CONSTRAINT IF EXISTS cobro_mensual_medio_pago_check;
ALTER TABLE cobro_mensual ADD CONSTRAINT cobro_mensual_medio_pago_check CHECK (
  medio_pago IS NULL OR medio_pago IN ('transferencia', 'efectivo', 'cheque', 'tarjeta', 'otro'));
ALTER TABLE cobro_mensual DROP COLUMN IF EXISTS pago_nota;
ALTER TABLE cobro_mensual DROP COLUMN IF EXISTS pago_registrado_por;
ALTER TABLE cobro_mensual DROP COLUMN IF EXISTS pago_registrado_nombre;

DROP INDEX IF EXISTS empresa_es_prueba_idx;
ALTER TABLE empresa       DROP COLUMN IF EXISTS es_prueba;
ALTER TABLE persona       DROP COLUMN IF EXISTS es_prueba;
ALTER TABLE cobro_mensual DROP COLUMN IF EXISTS es_prueba;
ALTER TABLE tarea         DROP COLUMN IF EXISTS es_prueba;

ALTER TABLE whatsapp_sesion DROP CONSTRAINT IF EXISTS whatsapp_sesion_prospectos_modo_check;
ALTER TABLE whatsapp_sesion DROP COLUMN IF EXISTS prospectos_modo;
DROP INDEX IF EXISTS whatsapp_conversacion_por_confirmar_idx;
ALTER TABLE whatsapp_conversacion DROP CONSTRAINT IF EXISTS whatsapp_conversacion_calif_estado_check;
ALTER TABLE whatsapp_conversacion DROP COLUMN IF EXISTS calif_tipo;
ALTER TABLE whatsapp_conversacion DROP COLUMN IF EXISTS calif_confianza;
ALTER TABLE whatsapp_conversacion DROP COLUMN IF EXISTS calif_necesidad;
ALTER TABLE whatsapp_conversacion DROP COLUMN IF EXISTS calif_razon;
ALTER TABLE whatsapp_conversacion DROP COLUMN IF EXISTS calif_proximo;
ALTER TABLE whatsapp_conversacion DROP COLUMN IF EXISTS calif_estado;
ALTER TABLE whatsapp_conversacion DROP COLUMN IF EXISTS calif_at;
ALTER TABLE whatsapp_conversacion DROP COLUMN IF EXISTS calif_mensajes;
DROP TABLE IF EXISTS whatsapp_excluido;

-- El trigger de inmutabilidad vuelve a no tener excepciones.
CREATE OR REPLACE FUNCTION ov_documento_inmutable() RETURNS trigger AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF OLD.tipo IN ('aceptado', 'firmado') THEN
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
