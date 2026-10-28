-- ROLLBACK · LIBROS AUXILIARES (2026-10-28_libros_auxiliares.sql)
--
-- Borra las tablas y TODO lo que se haya registrado en ellas (honorarios,
-- activos, kardex y retiros). Respaldar antes si ya hay datos reales:
--   SELECT count(*) FROM honorario_recibido; … etc.
-- No toca ninguna tabla anterior a la migración.

DROP TABLE IF EXISTS inventario_movimiento;
DROP TABLE IF EXISTS inventario_producto;
DROP TABLE IF EXISTS activo_fijo;
DROP TABLE IF EXISTS honorario_recibido;
DROP TABLE IF EXISTS retiro_socio;
