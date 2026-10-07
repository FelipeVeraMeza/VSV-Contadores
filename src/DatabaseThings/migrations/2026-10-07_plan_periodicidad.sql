-- =====================================================================
-- Migración: cada cuánto se cobra un PLAN · 07-10-2026 · Idempotente.
--
-- La Oficina Virtual se vende a $70.000 + IVA por 12 meses, con renovación
-- anual al mismo valor (manual de ventas v3.0, cap. 7). En la tabla figuraba
-- con precio_base 10.000 y sin periodicidad, así que el Cobro del Mes le
-- facturaba $10.000 TODOS LOS MESES a quien la tuviera como plan: JESÚSTEAMA
-- y SYMMES ya pagaron sus $70.000 en septiembre y en octubre les tocaba otra
-- factura.
--
-- Los servicios ya tenían periodicidad (2026-07-27); los planes no. Se agrega
-- con la misma lista de valores. 'mensual' por omisión: ningún otro plan
-- cambia de comportamiento.
--
-- El plan de un cliente con honorario propio (empresa.precio_mensual) se sigue
-- cobrando por ese honorario todos los meses: CAREGIVER paga $10.000
-- mensuales pactados y así sigue.
-- =====================================================================

ALTER TABLE plan
    ADD COLUMN IF NOT EXISTS periodicidad varchar(20) NOT NULL DEFAULT 'mensual';

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'plan_periodicidad_check') THEN
        ALTER TABLE plan ADD CONSTRAINT plan_periodicidad_check
            CHECK (periodicidad IN ('mensual', 'bimensual', 'trimestral', 'cuatrimestral',
                                    'semestral', 'anual', 'una_vez'));
    END IF;
END $$;

UPDATE plan
   SET periodicidad = 'anual', precio_base = 70000
 WHERE upper(trim(nombre)) = 'OFICINA VIRTUAL'
   AND (periodicidad <> 'anual' OR precio_base IS DISTINCT FROM 70000);
