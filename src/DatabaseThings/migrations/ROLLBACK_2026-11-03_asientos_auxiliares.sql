-- ROLLBACK · ASIENTOS DE LOS LIBROS AUXILIARES (2026-11-03_asientos_auxiliares.sql)
--
-- Quita los enlaces, no los asientos: los comprobantes de clase 'auxiliar' que ya
-- existan quedan en el Mayor. Si también hay que sacarlos, revisarlos antes:
--   SELECT numero_comprobante, empresa_id, glosa FROM comprobantes WHERE clase = 'auxiliar';

ALTER TABLE honorario_recibido
    DROP COLUMN IF EXISTS comprobante_id,
    DROP COLUMN IF EXISTS comprobante_pago_id,
    DROP COLUMN IF EXISTS medio_pago;

ALTER TABLE retiro_socio
    DROP COLUMN IF EXISTS comprobante_id;
