-- ============================================================================
-- EL PLAN DE CUENTAS PASA A SER COMPARTIDO POR TODAS LAS EMPRESAS
-- ----------------------------------------------------------------------------
-- EL PROBLEMA (Felipe, 23-09-2026, con pantallazo)
--
-- Al contabilizar el comprobante folio #202608 ($38.227.046) el servidor
-- respondió «Estas cuentas no existen en el plan de esta empresa: 4201-08,
-- 1108-02, 2116-01». El asiento estaba cuadrado y no se pudo guardar.
--
-- Medido ese día:
--     plan_cuentas    289 filas, UNA sola empresa (VOLLAIRE & OLIVOS)
--     empresa         232 filas
--
-- O sea: 231 empresas sin una sola cuenta. Ninguna podía contabilizar.
--
-- POR QUÉ COMPARTIDO Y NO UNA COPIA POR EMPRESA
--
-- El código YA soportaba el plan compartido y nadie lo había notado:
--   · accounting.controllers.js:414 valida con (empresa_id = $2 OR empresa_id IS NULL)
--   · obtenerPlanDeCuentas sirve con la misma regla
--   · crearCuenta acepta empresa_id nulo
-- Faltaban únicamente las filas con empresa_id IS NULL. Había cero.
--
-- Copiar el plan a cada empresa serían ~67.000 filas (232 × 289) que hay que
-- mantener sincronizadas: corregir el nombre de una cuenta pasaría a ser un
-- UPDATE sobre 232 copias. Compartido es una fila por cuenta, y la empresa que
-- necesite una cuenta propia la crea encima — que es lo que el empresa_id por
-- fila y es_editable ya permiten.
--
-- POR QUÉ SE PUEDE HACER HOY SIN RIESGO
--
-- Verificado el 23-09-2026 antes de escribir esto:
--   · ninguna clave foránea apunta a plan_cuentas
--   · comprobantes_detalle tiene 0 filas (une por cuenta_codigo, texto suelto)
--   · rem_centralizacion tiene 0 filas
-- No hay ni un asiento que dependa del plan actual. Esa ventana se cierra sola
-- en cuanto alguien empiece a contabilizar.
--
-- QUÉ HACE
--   1. Respalda las 289 cuentas actuales de V&O.
--   2. Las promueve a plan base: empresa_id NULL, es_editable false.
--   3. Borra las 289 propias de V&O, que quedarían duplicadas del base.
--
-- El paso 3 no pierde nada: son exactamente las mismas cuentas, ahora
-- compartidas. V&O las sigue viendo por la regla empresa_id IS NULL.
--
-- POR QUÉ es_editable = false EN EL PLAN BASE
--
-- editarCuenta y borrarCuenta comprueban la empresa dueña de la cuenta. Una
-- cuenta con empresa_id NULL no tiene dueña, así que sin es_editable=false
-- cualquier empresa podría renombrar «IVA CREDITO FISCAL» y el cambio le
-- llegaría a las otras 231. borrarCuenta ya exige es_editable=true, así que
-- esto también impide que alguien borre una cuenta del base.
--
-- REVERSA: ROLLBACK_2026-09-23_plan_de_cuentas_compartido.sql
-- ============================================================================

BEGIN;

-- ── 1 · RESPALDO ────────────────────────────────────────────────────────────
-- Mismo criterio que respaldo_comprobantes_sin_empresa_20260820: antes de
-- mover datos contables, una copia con fecha en el nombre.
CREATE TABLE IF NOT EXISTS respaldo_plan_cuentas_20260923 AS
SELECT *, now() AS respaldado_at
  FROM plan_cuentas;

-- ── 2 · PROMOVER A PLAN BASE ────────────────────────────────────────────────
-- Se copian las cuentas de la empresa principal como plan compartido. Se usa
-- la empresa principal y no «la que tenga más cuentas» para que la migración
-- sea determinista y no dependa del estado de los datos.
--
-- El NOT EXISTS hace la migración idempotente: correrla dos veces no duplica.
INSERT INTO plan_cuentas
    (id, empresa_id, codigo, descripcion, tipo_cuenta, grupo,
     normativa, clasificacion_contable, es_editable)
SELECT gen_random_uuid(),
       NULL,                      -- compartida: no pertenece a ninguna empresa
       p.codigo,
       p.descripcion,
       p.tipo_cuenta,
       p.grupo,
       p.normativa,
       p.clasificacion_contable,
       false                      -- el plan base no se edita desde una empresa
  FROM plan_cuentas p
  JOIN empresa e ON e.id = p.empresa_id
 WHERE e.es_principal = true
   AND NOT EXISTS (
        SELECT 1 FROM plan_cuentas b
         WHERE b.empresa_id IS NULL AND b.codigo = p.codigo);

-- ── 3 · QUITAR LAS COPIAS PROPIAS QUE AHORA DUPLICAN EL BASE ────────────────
-- Si se dejaran, el selector mostraría cada cuenta dos veces y el usuario no
-- sabría cuál elegir. Solo se borran las que tienen un gemelo exacto por
-- código en el plan base: una cuenta propia que el base no tenga se conserva.
DELETE FROM plan_cuentas p
 USING empresa e
 WHERE p.empresa_id = e.id
   AND e.es_principal = true
   AND EXISTS (
        SELECT 1 FROM plan_cuentas b
         WHERE b.empresa_id IS NULL AND b.codigo = p.codigo);

-- ── 4 · COMPROBACIONES QUE ABORTAN LA MIGRACIÓN SI ALGO SALIÓ MAL ───────────
DO $$
DECLARE
    n_base        int;
    n_respaldo    int;
    n_duplicados  int;
    n_editables   int;
BEGIN
    SELECT COUNT(*) INTO n_base     FROM plan_cuentas WHERE empresa_id IS NULL;
    SELECT COUNT(*) INTO n_respaldo FROM respaldo_plan_cuentas_20260923;

    IF n_base = 0 THEN
        RAISE EXCEPTION 'El plan base quedó vacío: no se promovió ninguna cuenta.';
    END IF;

    -- Nada se puede haber perdido: el base tiene que cubrir todo lo respaldado.
    IF n_base < n_respaldo THEN
        RAISE EXCEPTION 'El plan base (%) tiene menos cuentas que el respaldo (%).',
            n_base, n_respaldo;
    END IF;

    SELECT COUNT(*) INTO n_duplicados
      FROM plan_cuentas p
     WHERE p.empresa_id IS NOT NULL
       AND EXISTS (SELECT 1 FROM plan_cuentas b
                    WHERE b.empresa_id IS NULL AND b.codigo = p.codigo);
    IF n_duplicados > 0 THEN
        RAISE EXCEPTION '% cuentas propias duplican el plan base.', n_duplicados;
    END IF;

    SELECT COUNT(*) INTO n_editables
      FROM plan_cuentas WHERE empresa_id IS NULL AND es_editable = true;
    IF n_editables > 0 THEN
        RAISE EXCEPTION '% cuentas del plan base quedaron editables.', n_editables;
    END IF;

    RAISE NOTICE 'Plan base compartido: % cuentas. Respaldo: % filas.', n_base, n_respaldo;
END $$;

COMMIT;
