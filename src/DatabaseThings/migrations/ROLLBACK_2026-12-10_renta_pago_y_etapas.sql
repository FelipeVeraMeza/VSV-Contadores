-- Deshace 2026-12-10_renta_pago_y_etapas.sql.
-- Se pierde con qué pagó cada renta (el abono ligado), la etapa actual y las
-- claves de acceso de los clientes (vuelven a entrar solo con el RUT). El
-- historial de los cambios sigue en renta_evento. El abono NO se desliga de la
-- factura: eso se deshace en Bancos.
BEGIN;
SET LOCAL lock_timeout = '3s';

DROP INDEX IF EXISTS uq_renta_contrato_movimiento;
ALTER TABLE renta_contrato DROP CONSTRAINT IF EXISTS renta_contrato_etapa_check;
ALTER TABLE renta_contrato DROP CONSTRAINT IF EXISTS renta_contrato_medio_pago_check;
ALTER TABLE renta_contrato DROP COLUMN IF EXISTS acceso_encrypted;
ALTER TABLE renta_contrato DROP COLUMN IF EXISTS etapa_at;
ALTER TABLE renta_contrato DROP COLUMN IF EXISTS etapa;
ALTER TABLE renta_contrato DROP COLUMN IF EXISTS movimiento_id;
ALTER TABLE renta_contrato DROP COLUMN IF EXISTS medio_pago;

COMMIT;
