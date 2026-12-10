-- ============================================================================
-- OPERACIÓN RENTA · CON QUÉ PAGÓ, EN QUÉ ETAPA VA Y LA CLAVE DEL CLIENTE · 10-12-2026
-- ----------------------------------------------------------------------------
-- Pedido de Felipe (diagrama del 10-12): el pago lo registra el equipo, pero el
-- sistema tiene que saber CON QUÉ pagó y en qué etapa va la declaración, y
-- avisarle al cliente.
--
-- 1. renta_contrato.medio_pago     flow | transferencia | otro
--    renta_contrato.movimiento_id  el abono de la cartola que pagó la renta.
--                                  Único: un abono paga UNA renta. Cuando la
--                                  factura existe, el abono queda ligado a ella
--                                  (conciliado) y la factura PAGADA.
-- 2. renta_contrato.etapa          balance → declaraciones → f22 →
--                                  pago_devolucion → terminada. El historial de
--                                  cada cambio queda en renta_evento.
-- 3. renta_contrato.acceso_encrypted  la clave de acceso del cliente al
--                                  formulario (8 letras y números, CIFRADA). Nace
--                                  al pagar y va en el correo: con el RUT y esta
--                                  clave vuelve a entrar. Sin clave (rentas
--                                  antiguas) se entra con el RUT, como antes.
--
-- Solo agrega. Se puede correr más de una vez.
-- Deshacer: ROLLBACK_2026-12-10_renta_pago_y_etapas.sql
-- ============================================================================
BEGIN;
SET LOCAL lock_timeout = '3s';

ALTER TABLE renta_contrato ADD COLUMN IF NOT EXISTS medio_pago varchar(15);
ALTER TABLE renta_contrato ADD COLUMN IF NOT EXISTS movimiento_id uuid REFERENCES movimientos_bancarios(id) ON DELETE SET NULL;
ALTER TABLE renta_contrato ADD COLUMN IF NOT EXISTS etapa varchar(20);
ALTER TABLE renta_contrato ADD COLUMN IF NOT EXISTS etapa_at timestamptz;
ALTER TABLE renta_contrato ADD COLUMN IF NOT EXISTS acceso_encrypted text;

ALTER TABLE renta_contrato DROP CONSTRAINT IF EXISTS renta_contrato_medio_pago_check;
ALTER TABLE renta_contrato ADD CONSTRAINT renta_contrato_medio_pago_check
    CHECK (medio_pago IS NULL OR medio_pago IN ('flow', 'transferencia', 'otro'));
ALTER TABLE renta_contrato DROP CONSTRAINT IF EXISTS renta_contrato_etapa_check;
ALTER TABLE renta_contrato ADD CONSTRAINT renta_contrato_etapa_check
    CHECK (etapa IS NULL OR etapa IN ('balance', 'declaraciones', 'f22', 'pago_devolucion', 'terminada'));

CREATE UNIQUE INDEX IF NOT EXISTS uq_renta_contrato_movimiento ON renta_contrato (movimiento_id) WHERE movimiento_id IS NOT NULL;

-- Lo que ya pagó por Flow queda con su medio.
UPDATE renta_contrato SET medio_pago = 'flow' WHERE via = 'flow' AND medio_pago IS NULL;

COMMIT;
