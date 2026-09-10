// ============================================================================
// CIERRE AUTOMÁTICO DE REUNIONES · que no queden llamadas abiertas para siempre
// ----------------------------------------------------------------------------
// EL PEDIDO
// «Hay que añadir límites de 1 hora 30 minutos o un período predeterminado, o
// que se cierre sola la llamada cuando no hay nadie.»
//
// EL PROBLEMA MEDIDO (09-09-2026)
// Una reunión de 30 minutos llevaba 124 HORAS —cinco días— en estado
// «en_curso», con dos participantes marcados como presentes que se habían ido
// hacía días. Nadie apretó «Terminar», y no había nada más que lo hiciera.
//
// Las consecuencias no son cosméticas:
//   · «Próximas» la muestra arriba de todo, porque una reunión en curso es lo
//     más urgente que existe. Cinco días seguidos.
//   · El indicador de quién está conectado cuenta gente que no está.
//   · El historial nunca la recibe, así que lo que se acordó no se archiva.
//
// LAS DOS REGLAS
//
// 1. VACÍA Y QUIETA → se cierra.
//    Si no queda nadie dentro y pasó GRACIA_VACIA desde que el último salió,
//    la llamada terminó de verdad. El período de gracia existe porque salir y
//    volver a entrar es normal: se corta el internet, alguien recarga la
//    página. Cerrar al instante convertiría un tropiezo en el fin de la reunión.
//
// 2. PASADA DE LARGO → se cierra.
//    Duración agendada + HOLGURA. Una reunión se alarga, eso es normal; lo que
//    no es normal es que dure cinco días. La holgura es generosa a propósito:
//    es preferible cerrar tarde que cortarle la llamada a alguien que la está
//    usando.
//
// POR QUÉ ES UN BARRIDO Y NO UN TEMPORIZADOR POR REUNIÓN
// Un `setTimeout` por reunión se pierde en cuanto el servidor se reinicia, y
// entonces la reunión queda abierta para siempre igual — que es justo el
// problema que se quiere resolver. Un barrido periódico se recupera solo: al
// arrancar, lo primero que hace es limpiar lo que quedó colgado del proceso
// anterior.
//
// LO QUE ESTE ARCHIVO NO HACE
// Echar a nadie de la videollamada. Jitsi vive en los navegadores; esto solo
// corrige el ESTADO en la base. Si alguien sigue con la pestaña abierta, la
// llamada sigue: lo que se arregla es que el sistema deje de decir que hay una
// reunión en curso cuando no la hay.
// ============================================================================
import { pool } from '../database/db.js';

// Cuánto se espera desde que sale el último participante. Diez minutos aguanta
// una reconexión, un corte de luz corto o un «ya vuelvo».
const GRACIA_VACIA_MIN = 10;

// Cuánto puede pasarse de su duración agendada antes de darla por terminada.
// Dos horas sobre lo previsto: una reunión de 30 minutos se cierra a las 2:30,
// una de una hora a las 3:00.
const HOLGURA_MIN = 120;

// Tope absoluto, por si `duracion_min` viniera raro. Ninguna reunión de trabajo
// dura seis horas seguidas.
const TOPE_ABSOLUTO_MIN = 360;

// Cada cuánto se revisa. Cinco minutos es suficiente: nada de esto es urgente
// al segundo, y revisar más seguido solo agrega consultas.
const CADA_MS = 5 * 60 * 1000;

/**
 * Cierra las reuniones que quedaron abiertas. Devuelve las que cerró, para que
 * el arranque pueda decir cuántas encontró.
 *
 * Se hace en UNA sola consulta a propósito: si fueran dos —buscar y después
 * cerrar—, entre una y otra alguien podría entrar a la reunión y se cerraría
 * una llamada con gente adentro.
 */
export async function cerrarReunionesAbandonadas() {
    const { rows } = await pool.query(
        // El cálculo de «arranque» y «tope» vive DENTRO del CTE, no en un
        // LATERAL del UPDATE: desde el FROM de un UPDATE no se puede mirar la
        // tabla que se está actualizando («invalid reference to FROM-clause
        // entry for table r»).
        `WITH presencia AS (
            SELECT r.id,
                   r.titulo,
                   COUNT(*) FILTER (WHERE p.entro_at IS NOT NULL AND p.salio_at IS NULL) AS dentro,
                   MAX(p.salio_at) AS ultimo_salio,
                   COALESCE(r.iniciada_at, r.inicia_at, r.created_at) AS arranque,
                   LEAST(COALESCE(r.duracion_min, 30) + $2, $3) AS tope_min
              FROM reunion r
              LEFT JOIN reunion_participante p ON p.reunion_id = r.id
             WHERE r.estado = 'en_curso'
             GROUP BY r.id, r.titulo, r.iniciada_at, r.inicia_at, r.created_at, r.duracion_min
         )
         UPDATE reunion r
            SET estado      = 'terminada',
                terminada_at = NOW(),
                updated_at   = NOW()
           FROM presencia pr
          WHERE r.id = pr.id
            AND (
                 -- 1. Vacía y quieta: nadie dentro y ya pasó la gracia.
                 (pr.dentro = 0
                  AND pr.ultimo_salio IS NOT NULL
                  AND pr.ultimo_salio < NOW() - ($1 || ' minutes')::interval)

                 -- 2. Se pasó de largo, con gente o sin ella.
                 OR pr.arranque < NOW() - (pr.tope_min || ' minutes')::interval

                 -- 3. Quedó «en curso» sin que nadie entrara nunca. Pasa cuando
                 --    el servidor se cae entre el «entrar» y el primer registro
                 --    de presencia: sin esto la reunión no la cierra ninguna de
                 --    las dos reglas de arriba y queda abierta para siempre.
                 OR (pr.dentro = 0 AND pr.ultimo_salio IS NULL
                     AND pr.arranque < NOW() - ($1 || ' minutes')::interval)
            )
          RETURNING r.id, r.titulo, pr.dentro`,
        [GRACIA_VACIA_MIN, HOLGURA_MIN, TOPE_ABSOLUTO_MIN]);

    // A quien quedó marcado como presente se le pone la hora de salida: si no,
    // el indicador de «quién está conectado» sigue contándolo para siempre.
    if (rows.length) {
        await pool.query(
            `UPDATE reunion_participante
                SET salio_at = COALESCE(salio_at, NOW())
              WHERE reunion_id = ANY($1::uuid[]) AND entro_at IS NOT NULL`,
            [rows.map(r => r.id)]);
    }
    return rows;
}

let temporizador = null;

/**
 * Arranca el barrido. Se llama una vez, desde el arranque del servidor.
 *
 * La primera pasada es inmediata y a propósito: lo que quedó colgado de la
 * ejecución anterior se limpia al arrancar, no cinco minutos después.
 */
export function iniciarCierreAutomatico() {
    if (temporizador) return;

    const pasada = async () => {
        try {
            const cerradas = await cerrarReunionesAbandonadas();
            if (cerradas.length) {
                console.log(`🎬 Cerradas ${cerradas.length} reunión(es) abandonada(s): ` +
                            cerradas.map(r => r.titulo).join(', '));
            }
        } catch (e) {
            // Que falle el barrido no puede tumbar el servidor: es una tarea de
            // mantenimiento, no parte de ninguna petición.
            console.error('⚠️  No se pudo cerrar reuniones abandonadas:', e.message);
        }
    };

    pasada();
    temporizador = setInterval(pasada, CADA_MS);
    // unref: este temporizador no debe impedir que el proceso termine cuando
    // alguien lo cierra a propósito.
    temporizador.unref?.();
}

export function detenerCierreAutomatico() {
    if (temporizador) { clearInterval(temporizador); temporizador = null; }
}

export const LIMITES = { GRACIA_VACIA_MIN, HOLGURA_MIN, TOPE_ABSOLUTO_MIN, CADA_MS };
