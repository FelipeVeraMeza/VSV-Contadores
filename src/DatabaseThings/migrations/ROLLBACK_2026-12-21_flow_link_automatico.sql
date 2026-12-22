-- Vuelta atrás de 2026-12-21_flow_link_automatico.sql. Las aprobaciones que ya
-- se hicieron solas quedan como están (se deshacen una por una en Bancos).
ALTER TABLE tesoreria_config DROP COLUMN IF EXISTS flow_auto_enlace;
