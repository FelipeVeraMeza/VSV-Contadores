-- ============================================================================
-- «TERMINO DE GIRO» Y «TÉRMINO DE GIRO» SON EL MISMO PROYECTO
-- ----------------------------------------------------------------------------
-- Dos proyectos activos que se diferencian SOLO en la tilde. El tablero los
-- muestra como cosas distintas y el trabajo de término de giro queda repartido
-- entre los dos, así que nadie ve el total.
--
-- Decisión de Felipe (24-09-2026): «las 2 se podrían hacer una sola y hacer las
-- tareas».
--
-- QUÉ TIENE CADA UNO, MEDIDO
--
--   8ee49584  «TERMINO DE GIRO»   creado 05-08-2026, verde  #199b4d
--       · EMPRESA PRUEBA            completada
--       · FIRMA ESCRITURA           completada   (subtarea)
--       · INICIO DE ACTIVIDADES     completada   (subtarea)
--       · 1 integrante, con responsable
--
--   ec1f7e50  «TÉRMINO DE GIRO»   creado 20-08-2026, ámbar  #b45309
--       · CONGELADOS Y GOURMET B&B SPA   PENDIENTE
--       · 0 integrantes, sin responsable
--
-- CUÁL QUEDA, Y POR QUÉ EL QUE PARECÍA MENOS
--
-- Por cantidad de tareas ganaría el sin tilde (3 contra 1). Pero sus 3 están
-- COMPLETADAS y la principal se llama «EMPRESA PRUEBA»: es un ensayo. La única
-- tarea del otro es un cliente real con trabajo PENDIENTE.
--
-- Queda «TÉRMINO DE GIRO», con tilde, porque es como se escribe. Pero el
-- proyecto que SOBREVIVE es la FILA del sin tilde (8ee49584), que es la que
-- tiene responsable e integrante: se le corrige el nombre y se le mueven las
-- tareas del otro. Así no se pierde ni el nombre correcto ni el equipo.
--
-- QUÉ SE MUEVE
--
-- Solo el proyecto_id de las tareas. No se toca su estado, su responsable, sus
-- comentarios ni sus adjuntos: una fusión de proyectos no es una reasignación
-- de trabajo. La tabla `tarea` NO guarda historial de estados, así que cualquier
-- cambio de estado acá sería irreversible; por eso no se toca ninguno.
--
-- ROLLBACK: ROLLBACK_2026-09-24_fusionar_termino_de_giro.sql
-- ============================================================================

BEGIN;

-- Si los ids no son los medidos, algo cambió desde el 24-09 y esta migración
-- ya no sabe sobre qué está operando. Mejor detenerse que fusionar a ciegas.
DO $$
DECLARE n_queda int; n_se_va int;
BEGIN
    SELECT COUNT(*) INTO n_queda FROM proyecto
     WHERE id = '8ee49584-c532-4f7c-a3ab-1a5eadca8515' AND nombre = 'TERMINO DE GIRO';
    SELECT COUNT(*) INTO n_se_va FROM proyecto
     WHERE id = 'ec1f7e50-d208-45d5-8b34-8e923e20e7e3' AND nombre = 'TÉRMINO DE GIRO';

    IF n_queda <> 1 OR n_se_va <> 1 THEN
        RAISE EXCEPTION
            'Los proyectos no están como se midieron (queda=%, se_va=%). Revisar antes de fusionar.',
            n_queda, n_se_va;
    END IF;
END $$;

-- 1 · Las tareas del duplicado pasan al que queda.
UPDATE tarea
   SET proyecto_id = '8ee49584-c532-4f7c-a3ab-1a5eadca8515'
 WHERE proyecto_id = 'ec1f7e50-d208-45d5-8b34-8e923e20e7e3';

-- 2 · Los integrantes que tuviera el duplicado y no estén ya en el que queda.
--     Hoy son 0, pero si alguien agrega uno entre la medición y la corrida, no
--     se pierde.
INSERT INTO proyecto_integrante (proyecto_id, usuario_id)
SELECT '8ee49584-c532-4f7c-a3ab-1a5eadca8515', pi.usuario_id
  FROM proyecto_integrante pi
 WHERE pi.proyecto_id = 'ec1f7e50-d208-45d5-8b34-8e923e20e7e3'
   AND NOT EXISTS (
       SELECT 1 FROM proyecto_integrante ya
        WHERE ya.proyecto_id = '8ee49584-c532-4f7c-a3ab-1a5eadca8515'
          AND ya.usuario_id = pi.usuario_id);

DELETE FROM proyecto_integrante
 WHERE proyecto_id = 'ec1f7e50-d208-45d5-8b34-8e923e20e7e3';

-- 3 · El duplicado se ARCHIVA **ANTES** de renombrar al que queda.
--
-- EL ORDEN IMPORTA, y no es evidente:
--
--     uq_proyecto_nombre_por_organizacion
--         ON (organizacion_id, lower(trim(nombre)))
--      WHERE estado <> 'archivado'
--
-- El nombre es único por organización, y el índice deja fuera a los proyectos
-- cuyo ESTADO es 'archivado' — no a los que tienen archivado_at. Si primero se
-- renombra al que queda como «TÉRMINO DE GIRO», choca con el duplicado, que
-- todavía se llama así y sigue contando para el índice.
--
-- Por eso acá se cambia `estado`, no solo `archivado_at`: poner la fecha y
-- dejar estado='activo' no libera el nombre. Se ensayó y falló con
-- «duplicate key value violates unique constraint».
--
-- Se archiva y no se borra: borrarlo es irreversible y no aporta nada, porque
-- archivado ya sale del tablero. Si mañana aparece algo que apuntaba a ese id,
-- la fila todavía existe.
UPDATE proyecto
   SET estado = 'archivado',
       archivado_at = now(),
       nombre = 'TÉRMINO DE GIRO (duplicado por tilde, fusionado 24-09-2026)',
       updated_at = now()
 WHERE id = 'ec1f7e50-d208-45d5-8b34-8e923e20e7e3';

-- 4 · Ahora sí: el que queda toma el nombre bien escrito.
UPDATE proyecto
   SET nombre = 'TÉRMINO DE GIRO', updated_at = now()
 WHERE id = '8ee49584-c532-4f7c-a3ab-1a5eadca8515';

DO $$
DECLARE n_tareas int; n_huerfanas int; nombre_final text; archivado boolean;
BEGIN
    SELECT COUNT(*) INTO n_tareas FROM tarea
     WHERE proyecto_id = '8ee49584-c532-4f7c-a3ab-1a5eadca8515';
    IF n_tareas <> 4 THEN
        RAISE EXCEPTION 'El proyecto fusionado debería tener 4 tareas y tiene %.', n_tareas;
    END IF;

    SELECT COUNT(*) INTO n_huerfanas FROM tarea
     WHERE proyecto_id = 'ec1f7e50-d208-45d5-8b34-8e923e20e7e3';
    IF n_huerfanas <> 0 THEN
        RAISE EXCEPTION 'Quedaron % tareas en el proyecto archivado.', n_huerfanas;
    END IF;

    SELECT nombre, (estado = 'archivado' OR archivado_at IS NOT NULL)
      INTO nombre_final, archivado
      FROM proyecto WHERE id = '8ee49584-c532-4f7c-a3ab-1a5eadca8515';
    IF nombre_final <> 'TÉRMINO DE GIRO' OR archivado THEN
        RAISE EXCEPTION 'El proyecto que queda está mal: nombre="%", archivado=%.',
            nombre_final, archivado;
    END IF;

    -- Y que no haya quedado OTRO par que solo se diferencie en los acentos.
    -- Se mira `estado`, el mismo criterio que usa el índice de unicidad.
    IF EXISTS (
        SELECT 1 FROM proyecto a JOIN proyecto b
              ON a.id < b.id
             AND translate(upper(a.nombre), 'ÁÉÍÓÚÑÜ', 'AEIOUNU')
               = translate(upper(b.nombre), 'ÁÉÍÓÚÑÜ', 'AEIOUNU')
           WHERE a.estado <> 'archivado' AND b.estado <> 'archivado') THEN
        RAISE EXCEPTION 'Todavía hay dos proyectos activos que solo se diferencian en los acentos.';
    END IF;

    RAISE NOTICE 'TÉRMINO DE GIRO fusionado: 4 tareas en un solo proyecto.';
END $$;

COMMIT;
