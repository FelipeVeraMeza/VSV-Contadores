-- ===================================================================================
-- 2026-09-08 · El nombre de un plan es único POR ORGANIZACIÓN, no en todo el sistema
-- ===================================================================================
--
-- ⚠️  PREPARADA Y VERIFICADA, NO APLICADA.
--
--     La regla de NULL está DECIDIDA: Felipe aprobó NULLS NOT DISTINCT el
--     08-09-2026, para que el esquema diga lo mismo que el código. Ya está así
--     más abajo; no hay que tocar nada.
--
--     Lo que falta para poder ejecutarla NO es técnico:
--       1. Cerrar las decisiones de negocio de las 42 facturas sin cobro.
--       2. Autorización explícita de Felipe para el cambio de esquema.
--       3. Backup / punto de recuperación confirmado en Supabase — OBLIGATORIO.
--          El JSON del modo «respaldo» del verificador es evidencia adicional,
--          NO cuenta como backup de recuperación.
--
--     El veredicto «SEGURO DE APLICAR» del verificador dice que la base aguanta
--     el cambio. No es una autorización para hacerlo.
--
-- CÓMO SE APLICA, cuando haya visto bueno:
--   node src/DatabaseThings/migrations/aplicar_migracion.mjs \
--        src/DatabaseThings/migrations/2026-09-08_plan_servicio_unicos_por_organizacion.sql
--
--   No hay runner automático: este archivo no hace nada hasta que se lo invoque
--   por su ruta. Todo va dentro de un BEGIN/COMMIT, así que o entra completo o no
--   entra nada.
--
-- EL CASO QUE LO DESTAPÓ
-- Escribiendo las pruebas de aislamiento de planes (07-09-2026) no se pudo sembrar
-- un segundo plan FREE para montar el escenario: la base respondió
-- «duplicate key value violates unique constraint plan_nombre_key».
--
-- QUÉ PASA HOY
--   CREATE UNIQUE INDEX plan_nombre_key    ON plan (nombre)
--   CREATE UNIQUE INDEX servicio_slug_key  ON servicio (slug)
--
-- Las dos tablas TIENEN organizacion_id, pero el índice no la incluye. O sea, el
-- modelo dice hoy: «FREE puede existir UNA sola vez en todo VSV». Cuando lo que
-- corresponde es que cada dueño tenga su propio catálogo:
--
--     Organización A            Organización B
--       ├── FREE                  ├── FREE
--       └── GO                    └── GO
--
-- POR QUÉ ESTÁ MAL
--   · Una segunda organización NUNCA puede crear un plan llamado FREE, GO o
--     EXECUTIVE: recibe un 500 por violación de restricción.
--   · Peor: `crearPlan` (catalogo.controllers.js) YA comprueba duplicados POR
--     ORGANIZACIÓN y devuelve un 409 amable. Ese chequeo es código muerto — la
--     base bloquea antes, a nivel global. La aplicación y el esquema dicen cosas
--     distintas sobre la misma regla de negocio.
--   · Al 07-09-2026 existe UN solo plan FREE y es de VOLLAIRE & OLIVOS. Antes de
--     acotar las consultas por organización, cualquier otro dueño que creara un
--     cliente sin plan se llevaba ese plan ajeno — y desde que el cambio de plan
--     recalcula el cobro, su precio_base entraba a una factura que no era suya.
--
-- ES EL MISMO PROBLEMA QUE YA SE RESOLVIÓ UNA VEZ
-- Ver 2026-08-20_rut_unico_por_organizacion.sql: idéntico caso sobre
-- empresa.rut_hash. La regla de la casa ya está decidida: único por organización.
-- Estas dos tablas son las que quedaron sin migrar.
--
-- PRERREQUISITO YA CUMPLIDO
-- Esta migración solo es segura porque las consultas que buscan un plan POR NOMBRE
-- ya fueron acotadas a la organización (07-09-2026, tarea [SEGURIDAD/QA]). Con
-- nombres repetidos entre dueños y una consulta sin filtro, el resultado habría
-- pasado a ser ambiguo. El orden importaba: primero el código, después el índice.
--
-- SEGURO DE APLICAR · comprobado el 07-09-2026 contra la base real:
--   · plan     · duplicados dentro de una misma organización ..... 0
--   · plan     · filas con organizacion_id NULL .................. 0
--   · servicio · duplicados de slug dentro de una organización ... 0
--   · servicio · filas con organizacion_id NULL .................. 0
--   · 6 claves foráneas apuntan a plan, TODAS por id y ninguna por nombre
--     (empresa.plan_id, empresa_plan, empresa_plan_historial x2,
--      plan_precio_tramo, plan_servicio_config). Nada referencial se mueve.
--
-- LA ÚNICA DECISIÓN QUE FALTA · qué significa organizacion_id = NULL
--   El precedente del RUT usó `UNIQUE (organizacion_id, rut_hash)` a secas. En
--   Postgres eso trata cada NULL como distinto, así que DOS filas sin organización
--   y con el mismo nombre pasarían igual. Hoy no hay ninguna fila así, pero la
--   puerta queda abierta.
--
--   Todo el código usa `organizacion_id IS NOT DISTINCT FROM $1`, es decir trata
--   «sin organización» como UN grupo más. Para que el esquema diga lo mismo que el
--   código, corresponde NULLS NOT DISTINCT — disponible acá (PostgreSQL 17.6).
--
--   Esta migración usa NULLS NOT DISTINCT. Si se prefiere calcar el precedente,
--   basta con borrar esas dos palabras.
--
-- REVERTIR:
--   ALTER TABLE plan     DROP CONSTRAINT plan_nombre_org_key;
--   ALTER TABLE plan     ADD  CONSTRAINT plan_nombre_key UNIQUE (nombre);
--   ALTER TABLE servicio DROP CONSTRAINT servicio_slug_org_key;
--   ALTER TABLE servicio ADD  CONSTRAINT servicio_slug_key UNIQUE (slug);
--   (solo funciona si no se crearon nombres repetidos entre organizaciones)
-- ===================================================================================

BEGIN;

-- Comprobación previa: si hay duplicados DENTRO de una organización, se detiene
-- en vez de borrar nada.
DO $$
DECLARE
    n integer;
BEGIN
    SELECT count(*) INTO n FROM (
        SELECT organizacion_id, nombre FROM plan
         GROUP BY organizacion_id, nombre HAVING count(*) > 1
    ) AS repetidos;
    IF n > 0 THEN
        RAISE EXCEPTION 'Hay % plan(es) con el mismo nombre DENTRO de una organización. Resolverlos antes.', n;
    END IF;

    SELECT count(*) INTO n FROM (
        SELECT organizacion_id, slug FROM servicio
         GROUP BY organizacion_id, slug HAVING count(*) > 1
    ) AS repetidos;
    IF n > 0 THEN
        RAISE EXCEPTION 'Hay % servicio(s) con el mismo slug DENTRO de una organización. Resolverlos antes.', n;
    END IF;
END $$;

-- 1 · Fuera las restricciones globales
ALTER TABLE plan     DROP CONSTRAINT IF EXISTS plan_nombre_key;
ALTER TABLE servicio DROP CONSTRAINT IF EXISTS servicio_slug_key;

-- 2 · La misma regla, acotada a la organización
ALTER TABLE plan
  ADD CONSTRAINT plan_nombre_org_key UNIQUE NULLS NOT DISTINCT (organizacion_id, nombre);

ALTER TABLE servicio
  ADD CONSTRAINT servicio_slug_org_key UNIQUE NULLS NOT DISTINCT (organizacion_id, slug);

COMMENT ON CONSTRAINT plan_nombre_org_key ON plan IS
    'El nombre de un plan no se repite DENTRO de una organización. Entre organizaciones sí: cada dueño arma su propio catálogo. NULLS NOT DISTINCT para que "sin organización" sea un grupo, igual que el IS NOT DISTINCT FROM que usa el código.';

COMMENT ON CONSTRAINT servicio_slug_org_key ON servicio IS
    'Mismo criterio que plan_nombre_org_key, sobre el slug del servicio.';

COMMIT;
