-- ===================================================================================
-- 2026-09-10 · VÍNCULOS ENTRE TAREAS · «esto ya está resuelto allá»
-- ===================================================================================
-- EL PEDIDO
-- «En una tarea hay un hijo y ese hijo lo completé; yo puedo vincular ese hijo a
-- otro hijo de otra tarea para indicar que está ok?»
--
-- La respuesta era no, y el hueco ya había mordido antes.
--
-- DE DÓNDE SALE ESTO
-- Al agrupar las decisiones de Matías se crearon 11 subtareas espejo, cada una
-- apuntando a su original con un UUID escrito A MANO EN LA DESCRIPCIÓN. Funcionaba
-- para leerlo, pero el sistema no sabía nada: quedaban DOS tareas abiertas por
-- decisión, la carga de Matías se inflaba de 49 a 60, y cerrar una dejaba la otra
-- viva mintiendo. El propio Felipe lo detectó: «entonces si Mati responde un sub
-- hijo se debería cerrar otro?».
--
-- Un vínculo escrito en un campo de texto no es un vínculo: es una nota.
--
-- LO QUE HABÍA Y POR QUÉ NO ALCANZA
--   `parent_id`     · jerarquía madre→hija, tope de dos niveles. Sirve para
--                     descomponer trabajo, no para relacionar cosas de ramas
--                     distintas. Y una tarea tiene UNA madre: no se puede colgar
--                     de dos sitios.
--   `reunion_tarea` · qué se vio en una reunión. Es tarea↔reunión, no tarea↔tarea.
--
-- LOS TRES TIPOS, Y POR QUÉ SON TRES Y NO UNO
--   duplica      · son la misma cosa anotada en dos lugares. Es el caso del pedido:
--                  al cerrar una, la otra ya no tiene razón de existir.
--   bloquea      · A no puede avanzar hasta que B esté lista. Es la dependencia
--                  real que hoy se escribe en prosa y nadie ve venir.
--   relacionada  · tienen que ver, sin que una dependa de la otra. Se muestran
--                  juntas y nada más.
--
-- Un solo tipo genérico obligaría a leer la descripción para saber qué significa
-- el vínculo, que es exactamente el problema del que se viene.
--
-- EL VÍNCULO TIENE DIRECCIÓN, Y NO ES UN DETALLE
-- «A bloquea a B» no es lo mismo que «B bloquea a A». Por eso hay origen y destino
-- y no un par simétrico. Para 'duplica' y 'relacionada' la dirección importa menos,
-- pero se guarda igual: el origen es la tarea desde la que alguien creó el vínculo,
-- y saber quién señaló a quién ayuda a entender el tablero después.
--
-- QUÉ NO HACE ESTA TABLA, A PROPÓSITO
-- NO cierra tareas sola. Ni siquiera cuando el tipo es 'duplica'.
--
-- La razón es la misma que dejó fuera el cierre automático de tareas madre y el
-- estado de reunión: `tarea` NO GUARDA HISTORIAL DE ESTADOS. Si un vínculo cierra
-- algo por error, no hay a qué volver, porque el sistema no sabe cómo estaba. Un
-- aviso lo lee una persona y decide; un cierre automático es irreversible sobre
-- datos de producción.
--
-- Lo que sí hace: cuando se completa una tarea vinculada, la aplicación avisa
-- «esto marca como resuelta la subtarea X de la tarea Y» y ofrece cerrarla. La
-- decisión sigue siendo de quien responde por la tarea.
-- ===================================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS tarea_vinculo (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    -- La organización se guarda acá, aunque se pueda deducir de las tareas.
    -- Sin ella, cada consulta de vínculos tendría que unir con `tarea` solo para
    -- filtrar por despacho, y un olvido significa mostrar el vínculo de otro.
    organizacion_id UUID REFERENCES organizacion(id) ON DELETE CASCADE,

    origen_id    UUID NOT NULL REFERENCES tarea(id) ON DELETE CASCADE,
    destino_id   UUID NOT NULL REFERENCES tarea(id) ON DELETE CASCADE,

    -- Qué significa el vínculo. Sin valor por defecto: quien lo crea tiene que
    -- decir qué quiso decir.
    tipo         VARCHAR(20) NOT NULL
                 CHECK (tipo IN ('duplica', 'bloquea', 'relacionada')),

    -- Por qué se vinculó. Opcional, pero es lo que hace entendible un vínculo
    -- que alguien lee tres semanas después.
    nota         TEXT,

    creado_por   UUID REFERENCES usuario(id) ON DELETE SET NULL,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    -- Una tarea no se vincula consigo misma. Parece obvio hasta que la interfaz
    -- manda el mismo id dos veces y queda una fila que no significa nada.
    CONSTRAINT tarea_vinculo_no_reflexivo CHECK (origen_id <> destino_id)
);

-- UN SOLO VÍNCULO POR PAR Y TIPO.
-- Sin esto, pulsar dos veces el botón crea dos filas idénticas y la ficha muestra
-- el mismo vínculo repetido. Es el mismo problema que ya se resolvió en
-- `proyecto.nombre`: la interfaz puede bloquear el botón, pero la garantía tiene
-- que estar acá abajo, donde no depende de que nadie se acuerde.
CREATE UNIQUE INDEX IF NOT EXISTS tarea_vinculo_unico
    ON tarea_vinculo (origen_id, destino_id, tipo);

-- Los dos sentidos de la consulta. La ficha de una tarea necesita tanto «qué
-- señalo yo» como «quién me señala a mí»: sin el segundo índice, saber que algo
-- te bloquea obliga a recorrer la tabla entera.
CREATE INDEX IF NOT EXISTS tarea_vinculo_origen  ON tarea_vinculo (origen_id);
CREATE INDEX IF NOT EXISTS tarea_vinculo_destino ON tarea_vinculo (destino_id);

COMMIT;

-- ===================================================================================
-- CÓMO SE DESHACE
-- ===================================================================================
-- DROP TABLE IF EXISTS tarea_vinculo;
--
-- Se puede borrar sin tocar nada más: ninguna otra tabla la referencia, y las
-- tareas no saben que existe. Los vínculos se pierden; las tareas quedan intactas.
-- ===================================================================================
