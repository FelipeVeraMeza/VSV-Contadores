-- PAGO POR LINK DE FLOW, APROBADO SOLO · 21-12-2026
-- Felipe: «la conciliación de Flow automática, pero solo y siempre y cuando el
-- cliente pague por el link». Ver src/lib/pagoPorEnlace.js y
-- docs/bancos-flow-60-requerimientos.md.
--
-- Solo AGREGA una columna con valor por defecto (no reescribe la tabla: es una
-- fila por organización). Idempotente. Sin BEGIN/COMMIT: el arnés de pruebas la
-- corre dentro de su propia transacción.
--   · tesoreria_config.flow_auto_enlace  el interruptor; parte PRENDIDO porque
--     Felipe lo pidió así. Se apaga en Bancos › Pagos por aprobar (solo administradores).

ALTER TABLE tesoreria_config ADD COLUMN IF NOT EXISTS flow_auto_enlace boolean NOT NULL DEFAULT true;

COMMENT ON COLUMN tesoreria_config.flow_auto_enlace IS
  'Un pago por link de factura que Flow confirma pagado, por el saldo exacto, deja la factura PAGADA sin visto bueno (21-12-2026).';
