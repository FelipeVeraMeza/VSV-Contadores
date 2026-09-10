-- ===================================================================================
-- 2026-09-09 · AGENDA DE REUNIÓN · las tareas que se van a revisar
-- ===================================================================================
-- EL PEDIDO
-- «En las reuniones podemos agregar qué tareas vamos a ver? se añaden tareas y se
-- pueden colocar listo o comentarios al respecto, en vez de ir buscando por fuera
-- de la página todo el camino.»
--
-- Y un paso más: «la reunión debería convertirse en el centro de seguimiento del
-- proyecto, no solo en un calendario. Cada comentario realizado sobre una tarea
-- durante una reunión debería quedar también en el historial de esa tarea.»
--
-- POR QUÉ NO ALCANZABA CON LO QUE HABÍA
-- `reunion.tarea_id` ya existe desde el principio y NADIE lo usó nunca: de las 8
-- reuniones de la organización, CERO tienen tarea vinculada, y solo UNA tiene
-- notas escritas.
--
-- No es desinterés. Es que `tarea_id` es UNA sola tarea, y una reunión no trata de
-- una tarea: trata de siete. Un campo que solo sirve para el 1% de los casos no se
-- usa en ninguno. La columna vieja se deja donde está —hay código que la lee y no
-- estorba— pero la agenda de verdad vive acá.
--
-- QUÉ ES CADA COSA
--   revisada  · se habló de ella en la reunión. Es un hecho, no una opinión.
--   estado_al_cierre · en qué quedó SEGÚN LA REUNIÓN: pendiente, completada,
--     bloqueada. NO es el estado de la tarea; es lo que se dijo en la mesa.
--
-- POR QUÉ ESE ESTADO VIVE ACÁ Y NO PISA `tarea.estado`
-- La tabla `tarea` no guarda historial de estados. Si la reunión moviera el estado
-- real por su cuenta y alguien marca mal, no hay forma de devolver la tarea «a como
-- estaba»: habría que adivinarlo. Acá el acuerdo queda registrado, con su fecha y
-- su autor, y cambiar la tarea de verdad sigue siendo un acto explícito de quien
-- responde por ella.
--
-- LA TRAZABILIDAD
-- El comentario que se escribe en la reunión NO se guarda en esta tabla: se guarda
-- en `tarea_comentario`, que es donde ya viven todos los comentarios de esa tarea.
-- Así, quien abra la tarea dentro de tres semanas ve lo que se acordó sin tener que
-- saber que hubo una reunión. `comentario_id` apunta a ese comentario para poder
-- recorrer el camino en el otro sentido: de la reunión a lo que se dijo.
-- ===================================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS reunion_tarea (
    reunion_id  UUID NOT NULL REFERENCES reunion(id) ON DELETE CASCADE,
    tarea_id    UUID NOT NULL REFERENCES tarea(id)   ON DELETE CASCADE,

    -- El orden del temario. Se escribe al agendar y se puede reordenar.
    orden       INTEGER NOT NULL DEFAULT 0,

    -- ¿Se habló de ella? Se marca durante la reunión.
    revisada    BOOLEAN NOT NULL DEFAULT FALSE,
    revisada_at TIMESTAMPTZ,
    revisada_por UUID REFERENCES usuario(id) ON DELETE SET NULL,

    -- En qué quedó según la reunión. NULL = todavía no se dijo nada.
    -- 'bloqueada' no existe como estado de tarea a propósito: es información de la
    -- reunión —«no se puede avanzar hasta que X»— y merece registrarse aunque el
    -- flujo de la tarea no la contemple.
    estado_al_cierre TEXT
        CHECK (estado_al_cierre IN ('pendiente','completada','bloqueada')),

    -- El comentario que quedó en la tarea. Vive en tarea_comentario; acá solo se
    -- guarda a cuál apunta, para poder ir de la reunión al acuerdo.
    -- ON DELETE SET NULL: si alguien borra el comentario, la fila de agenda
    -- sobrevive —la tarea igual estuvo en el temario—.
    comentario_id UUID REFERENCES tarea_comentario(id) ON DELETE SET NULL,

    agregada_por UUID REFERENCES usuario(id) ON DELETE SET NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    -- Una tarea no puede estar dos veces en el mismo temario. Es la garantía que
    -- hace innecesario chequearlo en el código: agregar dos veces la misma tarea
    -- no duplica la fila, y el controlador puede tratarlo como «ya estaba».
    PRIMARY KEY (reunion_id, tarea_id)
);

-- Para pintar el temario de una reunión, en orden, sin ordenar en memoria.
CREATE INDEX IF NOT EXISTS idx_reunion_tarea_agenda
    ON reunion_tarea (reunion_id, orden);

-- Para el camino inverso: abrir una tarea y ver en qué reuniones se habló de ella.
-- Es la mitad de la trazabilidad que se pidió, y sin este índice cada ficha de
-- tarea haría un recorrido completo de la tabla.
CREATE INDEX IF NOT EXISTS idx_reunion_tarea_por_tarea
    ON reunion_tarea (tarea_id);

COMMENT ON TABLE reunion_tarea IS
    'Temario de una reunión: qué tareas se revisan, si se revisaron y en qué quedaron.';
COMMENT ON COLUMN reunion_tarea.estado_al_cierre IS
    'En qué quedó SEGÚN LA REUNIÓN. No es tarea.estado: cambiar la tarea de verdad es un acto explícito de su responsable.';
COMMENT ON COLUMN reunion_tarea.comentario_id IS
    'El comentario que quedó en tarea_comentario. Permite ir de la reunión al acuerdo.';

COMMIT;
