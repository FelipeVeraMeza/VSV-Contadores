-- Deshace 2026-10-06_flow_y_conciliacion.sql.
-- OJO: borra los pagos de Flow registrados y las conciliaciones hechas. Los
-- cobros que se marcaron pagados por esos pagos SIGUEN pagados: eso no se revierte.
DROP TABLE IF EXISTS conciliacion_pago;
DROP TABLE IF EXISTS movimiento_conciliacion;
DROP TABLE IF EXISTS pago_flow;
ALTER TABLE movimientos_bancarios DROP CONSTRAINT IF EXISTS movimientos_bancarios_estado_check;
ALTER TABLE movimientos_bancarios
    DROP COLUMN IF EXISTS conciliado_at,
    DROP COLUMN IF EXISTS conciliado_por,
    DROP COLUMN IF EXISTS conciliado_nombre,
    DROP COLUMN IF EXISTS nota_conciliacion;
UPDATE movimientos_bancarios SET estado = 'PENDIENTE' WHERE estado <> 'PENDIENTE';
DROP INDEX IF EXISTS mov_banc_empresa_fecha_idx;
