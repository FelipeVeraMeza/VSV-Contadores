-- F29 CON PERÍODO · 30-09-2026
--
-- `empresa.estado_f29` era un texto suelto («DECLARADO», «PENDIENTE»…) sin decir
-- DE QUÉ MES. El CRM mostraba «F29 DECLARADO» y en octubre iba a seguir
-- diciéndolo aunque faltara declarar septiembre: nadie lo reinicia.
--
-- Ahora cada estado lleva su período (primer día del mes declarado). La pantalla
-- compara contra el mes que toca declarar (el anterior al actual) y, si el
-- estado es de un mes viejo, lo muestra como pendiente del mes que corresponde.
ALTER TABLE empresa ADD COLUMN IF NOT EXISTS estado_f29_periodo date;

-- Los estados que ya existen se cargaron en septiembre de 2026 (campañas del
-- 16 al 21-09: «F29 disponible para pago», «F29 declarado»): son del F29 de
-- AGOSTO, el que se declaró en septiembre.
UPDATE empresa
   SET estado_f29_periodo = DATE '2026-08-01'
 WHERE estado_f29 IS NOT NULL
   AND estado_f29_periodo IS NULL;
