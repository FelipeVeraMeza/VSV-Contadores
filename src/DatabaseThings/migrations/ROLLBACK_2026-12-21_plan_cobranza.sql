-- Vuelta atrás de 2026-12-21_plan_cobranza.sql. BORRA los casos, los acuerdos y
-- los comprobantes guardados: respáldalos antes si hay alguno.
DROP TABLE IF EXISTS cobro_comprobante;
DROP TABLE IF EXISTS cobranza_caso;
ALTER TABLE usuario DROP COLUMN IF EXISTS solo_cobranza;
ALTER TABLE empresa DROP COLUMN IF EXISTS cobranza_responsable_id;
ALTER TABLE cobranza_config DROP COLUMN IF EXISTS ultimo_reporte;
ALTER TABLE cobranza_config DROP COLUMN IF EXISTS plan;
