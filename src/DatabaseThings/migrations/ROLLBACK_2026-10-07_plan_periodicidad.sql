-- Deshace 2026-10-07_plan_periodicidad.sql: la OFICINA VIRTUAL vuelve a $10.000 y
-- se quitan la restricción y la columna periodicidad.
--
-- OJO: el código actual lee plan.periodicidad. Sin la columna fallan las consultas
-- que la usan, y sin 'anual' el Cobro del Mes vuelve a facturarle a la Oficina
-- Virtual todos los meses. Va junto con volver atrás el código, no solo.

UPDATE plan
   SET precio_base = 10000
 WHERE upper(trim(nombre)) = 'OFICINA VIRTUAL';

ALTER TABLE plan DROP CONSTRAINT IF EXISTS plan_periodicidad_check;

ALTER TABLE plan DROP COLUMN IF EXISTS periodicidad;
