-- ============================================================================
-- ROLLBACK de 2026-09-24_fusionar_termino_de_giro.sql
-- ----------------------------------------------------------------------------
-- Vuelve a separar los dos proyectos de término de giro y les devuelve su
-- nombre original.
--
-- LO QUE SÍ SE PUEDE DESHACER
--
--   · la tarea CONGELADOS Y GOURMET B&B SPA vuelve al proyecto ec1f7e50
--   · ec1f7e50 se desarchiva y recupera el nombre «TÉRMINO DE GIRO»
--   · 8ee49584 recupera el nombre «TERMINO DE GIRO» (sin tilde)
--
-- LO QUE NO
--
-- Si alguien MOVIÓ tareas entre los dos proyectos después de la fusión, este
-- rollback no lo sabe: devuelve al duplicado exactamente la tarea que se movió
-- el 24-09 (5332e094) y nada más. Las tareas creadas después de la fusión se
-- quedan en el proyecto que quedó, que es donde su autor las puso.
--
-- Los integrantes que la fusión movió eran 0, así que no hay nada que reponer
-- por ese lado.
-- ============================================================================

BEGIN;

-- La tarea del cliente real vuelve a su proyecto.
UPDATE tarea
   SET proyecto_id = 'ec1f7e50-d208-45d5-8b34-8e923e20e7e3'
 WHERE id = '5332e094-f143-4282-a6ba-4c677eab802e';

-- EL ORDEN IMPORTA, igual que en la migración pero al revés.
--
-- uq_proyecto_nombre_por_organizacion exige nombre único entre los proyectos
-- cuyo estado no es 'archivado'. Desarchivar el duplicado como «TÉRMINO DE
-- GIRO» mientras el otro todavía se llama así choca. Así que primero se le
-- devuelve el nombre sin tilde al que quedó, y después se desarchiva el otro.

-- 1 · El que quedó vuelve a su nombre sin tilde, liberando «TÉRMINO DE GIRO».
UPDATE proyecto
   SET nombre = 'TERMINO DE GIRO', updated_at = now()
 WHERE id = '8ee49584-c532-4f7c-a3ab-1a5eadca8515';

-- 2 · Y ahora el duplicado puede volver a estar activo con su nombre.
UPDATE proyecto
   SET estado = 'activo',
       archivado_at = NULL,
       nombre = 'TÉRMINO DE GIRO',
       updated_at = now()
 WHERE id = 'ec1f7e50-d208-45d5-8b34-8e923e20e7e3';

DO $$
DECLARE n_sin int; n_con int;
BEGIN
    SELECT COUNT(*) INTO n_sin FROM tarea
     WHERE proyecto_id = '8ee49584-c532-4f7c-a3ab-1a5eadca8515';
    SELECT COUNT(*) INTO n_con FROM tarea
     WHERE proyecto_id = 'ec1f7e50-d208-45d5-8b34-8e923e20e7e3';

    IF n_con < 1 THEN
        RAISE EXCEPTION 'El proyecto con tilde quedó sin su tarea.';
    END IF;

    RAISE NOTICE 'Rollback hecho: sin tilde=% tareas, con tilde=% tareas. Vuelve el duplicado.',
        n_sin, n_con;
END $$;

COMMIT;
