-- ===================================================================================
-- 2026-09-11 · UN CORREO CON TODO JUNTO, EN VEZ DE UNO POR CADA COSA
-- ===================================================================================
-- EL PEDIDO
-- «ahora se envían mil correos por modificaciones y no debería ser así; debería
-- ser después, cuando termine de tocar las tareas (…) que mande un correo que
-- debemos personalizar y que sea bueno, y que se entienda qué tarea se tocó, de
-- qué proyecto (…) así no perdemos límites de mensajes de correo por Resend»
--
-- LO QUE MEDÍ (10-09-2026)
--   · 78 correos en un solo día
--   · 47 de ellos A UNA SOLA PERSONA (Matías)
--   · 113 «tarea_asignada» y 102 «tarea_comentada» en diez días, entre 3 personas
--
-- Ordenar el tablero una tarde le vació media bandeja de entrada a alguien. Y
-- cada correo dice UNA cosa: «te asignaron X». Para saber qué pasó de verdad hay
-- que abrir cuarenta y siete.
--
-- LA IDEA
-- El aviso en la campana sigue igual: instantáneo, como hasta ahora. Lo que
-- cambia es el correo, que pasa a ser un RESUMEN de lo que ocurrió en un rato,
-- agrupado por proyecto y por tarea.
--
-- Quien está trabajando en el tablero genera veinte avisos en diez minutos. Con
-- esto recibe UN correo que dice qué cambió en cada tarea, en vez de veinte que
-- hay que leer de a uno y reconstruir mentalmente.
--
-- POR QUÉ ESTAS DOS COLUMNAS Y NO UNA TABLA APARTE
-- Todo lo que hace falta para armar el resumen YA ESTÁ en `notificacion`: a
-- quién, de qué tipo, sobre qué entidad, cuándo y quién lo provocó. Lo único
-- que falta es saber cuáles ya salieron por correo y cuáles están esperando.
--
-- Una tabla de cola sería una segunda copia de lo mismo, que se puede
-- desincronizar. Dos columnas no.
--
--   correo_enviado_at   NULL = todavía no salió por correo
--                       con fecha = ya se incluyó en un resumen
--
--   correo_omitido      true = este aviso NO va por correo nunca
--                       (los de reunión en vivo, por ejemplo: para cuando
--                        alguien lea el correo, la llamada ya terminó)
-- ===================================================================================

BEGIN;

ALTER TABLE notificacion
    ADD COLUMN IF NOT EXISTS correo_enviado_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS correo_omitido    BOOLEAN NOT NULL DEFAULT FALSE;

-- LO QUE YA EXISTE SE DA POR ENVIADO.
--
-- Sin esto, la primera corrida del resumen mandaría un correo con TODO el
-- historial: 215 avisos de los últimos diez días, de golpe, a tres personas.
-- Exactamente el problema que se viene a resolver.
UPDATE notificacion
   SET correo_enviado_at = created_at
 WHERE correo_enviado_at IS NULL;

-- El índice que usa el barrido: «los que no han salido todavía». Es PARCIAL a
-- propósito —solo indexa las filas pendientes— porque la tabla crece sin parar
-- y las ya enviadas no se consultan nunca más por esta vía.
CREATE INDEX IF NOT EXISTS notificacion_pendientes_correo
    ON notificacion (usuario_id, created_at)
 WHERE correo_enviado_at IS NULL AND correo_omitido = FALSE;

COMMIT;

-- ===================================================================================
-- CÓMO SE DESHACE
-- ===================================================================================
-- DROP INDEX IF EXISTS notificacion_pendientes_correo;
-- ALTER TABLE notificacion
--     DROP COLUMN IF EXISTS correo_enviado_at,
--     DROP COLUMN IF EXISTS correo_omitido;
--
-- Volver atrás no pierde ningún aviso: las notificaciones siguen intactas y la
-- campana nunca dependió de estas columnas.
-- ===================================================================================
