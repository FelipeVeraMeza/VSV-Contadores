// ============================================================================
// UN CORREO CON TODO JUNTO, EN VEZ DE UNO POR CADA COSA
// ----------------------------------------------------------------------------
// EL PEDIDO (11-09-2026)
// «ahora se envían mil correos por modificaciones y no debería ser así; debería
// ser después, cuando termine de tocar las tareas (…) que se entienda qué tarea
// se tocó, de qué proyecto (…) así no perdemos límites de mensajes de correo
// por Resend»
//
// LO QUE MEDÍ ANTES DE ESCRIBIR ESTO
//   · 78 correos en un solo día
//   · 47 de ellos A UNA SOLA PERSONA
//   · 113 «tarea_asignada» + 102 «tarea_comentada» en diez días, entre 3 personas
//
// Ordenar el tablero una tarde le vaciaba media bandeja a alguien. Y cada correo
// decía UNA cosa: «te asignaron X». Para saber qué pasó había que abrir 47.
//
// ── CÓMO FUNCIONA ───────────────────────────────────────────────────────────
//
// La campana NO cambia: sigue siendo instantánea. Lo que cambia es el correo.
//
//   1. `notificar()` crea el aviso y lo deja con `correo_enviado_at = NULL`
//   2. este barrido corre cada pocos minutos
//   3. agrupa lo pendiente POR PERSONA, y dentro por proyecto y por tarea
//   4. manda UN correo y marca todo lo incluido como enviado
//
// ── LAS DOS ESPERAS, Y POR QUÉ SON DOS ──────────────────────────────────────
//
//   REPOSO (3 min)   no se manda nada de alguien que recibió un aviso hace
//                    menos de 3 minutos. Es lo que implementa el «después,
//                    cuando termine de tocar las tareas»: mientras siga
//                    trabajando, el resumen espera y sigue acumulando.
//
//   TOPE (20 min)    pero no espera para siempre. Si alguien lleva tocando el
//                    tablero una hora seguida, a los 20 minutos sale igual.
//                    Sin esto, un aviso urgente podría no llegar nunca.
//
// ── LO QUE NO HACE ──────────────────────────────────────────────────────────
//
// No toca la campana ni el aviso en vivo. Si este barrido se cae, la gente
// sigue viendo todo dentro del sistema: lo único que se pierde es el correo.
// Es la misma regla del módulo de notificaciones —avisar nunca puede voltear la
// acción que lo provocó— aplicada un nivel más arriba.
// ============================================================================
import { pool } from '../database/db.js';
import { FRONTEND_URL } from '../../config.js';
import { enviarCorreo, correoConfigurado } from './mailer.js';
import { decrypt } from './crypto.js';

// Cuánto se espera a que la persona deje de trabajar antes de mandarle el
// resumen. Configurable sin tocar el código: en una oficina que trabaja a
// tirones conviene subirlo.
const REPOSO_MIN = Number(process.env.RESUMEN_REPOSO_MIN || 3);
const TOPE_MIN   = Number(process.env.RESUMEN_TOPE_MIN   || 20);

// Cuántos avisos entran en un correo. Pasado eso se dice «y N más»: un correo
// con 200 líneas no lo lee nadie, y el objetivo era justamente que se entienda.
const MAX_LINEAS = 40;

const escapar = (s) => String(s || '').replace(/[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Cómo se lee cada tipo dentro del resumen. En un correo de una sola cosa el
// asunto ya lo decía; acá hay veinte líneas y cada una tiene que decir QUÉ pasó.
const QUE_PASO = {
    tarea_asignada:      'te la asignaron',
    tarea_comentada:     'comentaron',
    tarea_en_revision:   'quedó para revisar',
    tarea_completada:    'se completó',
    tarea_actualizada:   'cambió',
    agregado_a_proyecto: 'te agregaron al proyecto',
    reunion_agendada:    'reunión agendada',
};

/**
 * A quién le toca recibir resumen ahora.
 *
 * Devuelve solo las personas que tienen avisos pendientes Y cumplen una de las
 * dos condiciones: llevan REPOSO_MIN sin recibir nada nuevo (terminaron de
 * trabajar), o su aviso más viejo ya pasó el TOPE_MIN (no podemos seguir
 * esperando).
 */
export const destinatariosPendientes = async () => {
    const { rows } = await pool.query(
        `SELECT n.usuario_id,
                COUNT(*)::int                        AS pendientes,
                MIN(n.created_at)                    AS mas_viejo,
                MAX(n.created_at)                    AS mas_nuevo,
                EXTRACT(EPOCH FROM (NOW() - MAX(n.created_at)))/60 AS min_en_reposo,
                EXTRACT(EPOCH FROM (NOW() - MIN(n.created_at)))/60 AS min_esperando
           FROM notificacion n
          WHERE n.correo_enviado_at IS NULL
            AND n.correo_omitido = FALSE
          GROUP BY n.usuario_id
         HAVING EXTRACT(EPOCH FROM (NOW() - MAX(n.created_at)))/60 >= $1
             OR EXTRACT(EPOCH FROM (NOW() - MIN(n.created_at)))/60 >= $2`,
        [REPOSO_MIN, TOPE_MIN]);
    return rows;
};

/**
 * Los avisos pendientes de alguien, ya agrupados por proyecto y por tarea.
 *
 * El agrupamiento es lo que hace útil el correo: «qué tarea se tocó, de qué
 * proyecto». Sin esto sería una lista plana de veinte líneas sueltas.
 */
export const avisosAgrupados = async (usuarioId) => {
    const { rows } = await pool.query(
        `SELECT n.id, n.tipo, n.titulo, n.descripcion, n.created_at,
                n.actor_nombre, n.entidad, n.entidad_id,
                t.titulo        AS tarea_titulo,
                m.titulo        AS madre_titulo,
                p.nombre        AS proyecto
           FROM notificacion n
           LEFT JOIN tarea t   ON t.id = n.entidad_id AND n.entidad = 'tarea'
           LEFT JOIN tarea m   ON m.id = t.parent_id
           LEFT JOIN proyecto p ON p.id = t.proyecto_id
          WHERE n.usuario_id = $1
            AND n.correo_enviado_at IS NULL
            AND n.correo_omitido = FALSE
          ORDER BY p.nombre NULLS LAST, COALESCE(m.titulo, t.titulo) NULLS LAST,
                   n.created_at`,
        [usuarioId]);

    // Se arma el árbol: proyecto → tarea → qué le pasó.
    const porProyecto = new Map();
    for (const a of rows) {
        const proyecto = a.proyecto || 'Sin proyecto';
        // La tarea que se nombra es la MADRE si existe: «CRM › revisar métricas»
        // se entiende; «revisar métricas» solo, no.
        const tarea = a.madre_titulo
            ? `${a.madre_titulo} › ${a.tarea_titulo}`
            : (a.tarea_titulo || a.titulo);

        if (!porProyecto.has(proyecto)) porProyecto.set(proyecto, new Map());
        const tareas = porProyecto.get(proyecto);
        if (!tareas.has(tarea)) tareas.set(tarea, []);
        tareas.get(tarea).push(a);
    }
    return { total: rows.length, ids: rows.map(r => r.id), porProyecto };
};

// ── El correo ───────────────────────────────────────────────────────────────
//
// EL DISEÑO ANTERIOR ERA POBRE, y el pedido fue directo: «se ve así pobre,
// penca; debemos hacer un mensaje mejor, profesional y entendible».
//
// Lo que estaba mal no era el color: era que NO DECÍA NADA ÚTIL. Una banda
// verde, una frase en negrita y un «entra a la plataforma». Para saber qué
// pasó había que entrar igual, así que el correo no servía para nada.
//
// LO QUE HACE ESTE:
//   · el número grande adelante, que es lo que decide si se abre ahora
//   · una línea por tarea, con el proyecto arriba: se lee en cinco segundos
//   · qué le pasó a cada una y quién lo hizo
//   · un botón de verdad para entrar, no una frase que dice «entra»
//
// RESTRICCIONES DE CORREO QUE NO SE NEGOCIAN:
// nada de flex ni grid —Outlook los ignora—, todo con tablas; los estilos van
// EN LÍNEA porque casi ningún cliente lee un <style>; y ninguna imagen externa,
// que Gmail bloquea por omisión y dejaría el correo a medio pintar.
const COLOR = {
    tinta: '#0f172a',
    suave: '#64748b',
    tenue: '#94a3b8',
    borde: '#e8e2d6',
    fondo: '#f7f5f0',
    verde: '#199b4d',
};

const FRONT = process.env.FRONTEND_URL || FRONTEND_URL;

// LOS ENLACES LLEVAN A LA TAREA · 06-10-2026
// El botón apuntaba a /tickets, una ruta que NO existe en la app: el comodín la
// mandaba a «/» y de ahí al dashboard. Mati lo reportó: «no me lleva a la tarea,
// me lleva a la página principal». Ahora se usa el mismo camino que la campana
// (`/tareas?sub=todas&tarea=<id>`, que abre el detalle de esa tarea), y cada
// título del correo es un enlace a la suya.
export const enlaceTarea = (id) => `${FRONT}/tareas?sub=todas&tarea=${encodeURIComponent(id)}`;
const ENLACE_MIS_TAREAS = `${FRONT}/tareas?sub=mias`;

// La tarea de un grupo de avisos, si la tiene (un aviso de proyecto no).
const idDeTarea = (avisos) => avisos.find(a => a.entidad === 'tarea' && a.entidad_id)?.entidad_id || null;

// Una fila por tarea. Tabla dentro de tabla porque es lo único que se ve igual
// en Gmail, Outlook y el correo del teléfono.
const filaTarea = ({ tarea, queHicieron, quien, cuantos, enlace }) => `
              <tr>
                <td style="padding:11px 0;border-bottom:1px solid #f1f5f9">
                  <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%">
                    <tr>
                      <td style="font-family:Arial,Helvetica,sans-serif;font-size:14px;
                                 line-height:20px;color:${COLOR.tinta};font-weight:bold">
                        ${enlace
                          ? `<a href="${enlace}" style="color:${COLOR.tinta};text-decoration:none">${escapar(tarea)}</a>`
                          : escapar(tarea)}${cuantos > 1
                          ? ` <span style="font-weight:normal;color:${COLOR.tenue}">· ${cuantos} cambios</span>`
                          : ''}
                      </td>
                    </tr>
                    <tr>
                      <td style="font-family:Arial,Helvetica,sans-serif;font-size:12px;
                                 line-height:18px;color:${COLOR.suave};padding-top:3px">
                        ${escapar(queHicieron)}${quien ? ` — ${escapar(quien)}` : ''}
                      </td>
                    </tr>
                  </table>
                </td>
              </tr>`;

// EL ASUNTO · lo único que se ve antes de decidir si se abre.
//
// FALTABA. `enviarResumen` la llamaba y la función no existía en ninguna parte
// del archivo, así que cada intento de mandar un resumen moría con
// «armarAsunto is not defined». El barrido lo registraba como un aviso —
// «⚠️ Resumen no enviado: armarAsunto is not defined»— y seguía como si nada,
// así que NINGÚN resumen salía y la cola no bajaba nunca. Al 11-09-2026 había
// 10 avisos atascados, el más viejo de 14 horas.
//
// Es el mismo criterio del cuerpo: que diga QUÉ pasó, no «tienes novedades».
// Con una sola tarea se nombra; con varias, el número manda y el proyecto da el
// contexto, que es lo que deja decidir si se abre ahora o después.
const armarAsunto = ({ porProyecto, total }) => {
    const proyectos = [...porProyecto.keys()];

    // Una sola tarea: se nombra. Es el caso más común y el más útil.
    if (total === 1) {
        const [primeras] = porProyecto.values();
        const tarea = primeras ? [...primeras.keys()][0] : null;
        if (tarea) return `1 cambio · ${String(tarea).slice(0, 60)}`;
    }

    const cambios = `${total} cambios`;
    if (proyectos.length === 1) return `${cambios} · ${String(proyectos[0]).slice(0, 50)}`;
    return `${cambios} en ${proyectos.length} proyectos`;
};

export const armarHtml = ({ porProyecto, total, nombre }) => {
    let cuerpo = '';
    let lineas = 0;
    let omitidas = 0;
    // Con UNA sola tarea, el botón la abre directo; con varias, lleva a «Mis
    // tareas» y cada título del cuerpo es su propio enlace.
    const idsTareas = [...new Set([...porProyecto.values()]
        .flatMap(tareas => [...tareas.values()].map(idDeTarea)).filter(Boolean))];
    const unaSola = idsTareas.length === 1;
    const boton = unaSola
        ? { href: enlaceTarea(idsTareas[0]), texto: 'Abrir la tarea' }
        : { href: ENLACE_MIS_TAREAS, texto: 'Ver mis tareas' };

    for (const [proyecto, tareas] of porProyecto) {
        if (lineas >= MAX_LINEAS) { omitidas += [...tareas.values()].flat().length; continue; }

        // El nombre del proyecto como separador. Es la respuesta directa a «que
        // se entienda qué tarea se tocó, de qué proyecto».
        cuerpo += `
              <tr>
                <td style="padding:22px 0 6px;font-family:Arial,Helvetica,sans-serif;
                           font-size:11px;font-weight:bold;color:${COLOR.verde};
                           letter-spacing:.09em;text-transform:uppercase">
                  ${escapar(proyecto)}
                </td>
              </tr>`;

        for (const [tarea, avisos] of tareas) {
            if (lineas >= MAX_LINEAS) { omitidas += avisos.length; continue; }
            lineas += avisos.length;
            // Si a la misma tarea le pasaron tres cosas, se dicen las tres en una
            // línea. Repetir el título tres veces es el ruido que se viene a quitar.
            cuerpo += filaTarea({
                tarea,
                queHicieron: [...new Set(avisos.map(a => QUE_PASO[a.tipo] || 'cambió'))].join(', '),
                quien: [...new Set(avisos.map(a => a.actor_nombre).filter(Boolean))].join(', '),
                cuantos: avisos.length,
                enlace: idDeTarea(avisos) ? enlaceTarea(idDeTarea(avisos)) : null,
            });
        }
    }

    if (omitidas > 0) {
        cuerpo += `
              <tr>
                <td style="padding:14px 0 0;font-family:Arial,Helvetica,sans-serif;
                           font-size:12px;color:${COLOR.tenue}">
                  y ${omitidas} cambio${omitidas !== 1 ? 's' : ''} más en la plataforma.
                </td>
              </tr>`;
    }

    return `<!doctype html>
<html><body style="margin:0;padding:0;background:${COLOR.fondo}">
  <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%"
         style="background:${COLOR.fondo};padding:28px 12px">
    <tr><td align="center">
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="600"
             style="max-width:600px;background:#ffffff;border:1px solid ${COLOR.borde};border-radius:14px">

        <tr>
          <td style="padding:26px 30px 0">
            <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%">
              <tr>
                <td style="font-family:Arial,Helvetica,sans-serif;font-size:13px;
                           font-weight:bold;color:${COLOR.tinta};letter-spacing:.5px">OCTOPUS</td>
                <td align="right" style="font-family:Arial,Helvetica,sans-serif;
                           font-size:11px;color:${COLOR.tenue}">Resumen de tareas</td>
              </tr>
            </table>
          </td>
        </tr>

        <tr>
          <td style="padding:20px 30px 0">
            <table role="presentation" cellpadding="0" cellspacing="0" border="0">
              <tr>
                <td style="font-family:Arial,Helvetica,sans-serif;font-size:40px;
                           line-height:42px;font-weight:bold;color:${COLOR.tinta}">${total}</td>
                <td style="padding-left:12px;font-family:Arial,Helvetica,sans-serif;
                           font-size:14px;line-height:19px;color:${COLOR.suave}">
                  cambio${total !== 1 ? 's' : ''} en tus tareas<br>
                  <span style="font-size:12px;color:${COLOR.tenue}">desde el último aviso</span>
                </td>
              </tr>
            </table>
          </td>
        </tr>

        <tr><td style="padding:18px 30px 0">
          <div style="height:1px;background:${COLOR.borde};font-size:0;line-height:0">&nbsp;</div>
        </td></tr>

        <tr>
          <td style="padding:0 30px">
            <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%">
              ${cuerpo}
            </table>
          </td>
        </tr>

        <tr>
          <td style="padding:26px 30px 30px">
            <table role="presentation" cellpadding="0" cellspacing="0" border="0">
              <tr>
                <td style="background:${COLOR.verde};border-radius:8px">
                  <a href="${boton.href}"
                     style="display:inline-block;padding:12px 24px;font-family:Arial,Helvetica,sans-serif;
                            font-size:13px;font-weight:bold;color:#ffffff;text-decoration:none">
                    ${boton.texto}
                  </a>
                </td>
              </tr>
            </table>
          </td>
        </tr>
      </table>

      <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="600"
             style="max-width:600px">
        <tr>
          <td align="center" style="padding:16px 0;font-family:Arial,Helvetica,sans-serif;
                     font-size:11px;line-height:17px;color:${COLOR.tenue}">
            ${nombre ? `Para ${escapar(nombre)}. ` : ''}Este resumen agrupa los cambios de los
            últimos minutos para no llenarte la bandeja.<br>
            Aviso automático de Octopus · no respondas a este correo.
          </td>
        </tr>
      </table>
    </td></tr>
  </table>
</body></html>`;
};

// LO MUY VIEJO NO SE MANDA (11-09-2026).
//
// Si el barrido se cae —servidor caído, Resend sin cuota, un despliegue largo—
// los avisos se siguen acumulando. Al volver, saldría un correo con todo lo de
// esos días: el 10-09 habrían sido 76 líneas de golpe.
//
// Un resumen de hace tres días ya no informa nada: quien lo reciba va a entrar
// al sistema igual, porque no sabe qué de todo eso sigue vigente. Se descartan
// del correo y se marcan, para que la cola no crezca sin fin.
//
// La campana NO los pierde: siguen ahí, sin leer, como siempre.
const CADUCA_HORAS = Number(process.env.RESUMEN_CADUCA_HORAS || 24);

const descartarCaducados = async (usuarioId) => {
    const { rowCount } = await pool.query(
        `UPDATE notificacion
            SET correo_enviado_at = NOW()
          WHERE usuario_id = $1
            AND correo_enviado_at IS NULL
            AND correo_omitido = FALSE
            AND created_at < NOW() - ($2 || ' hours')::interval`,
        [usuarioId, CADUCA_HORAS]);
    if (rowCount > 0) {
        console.log(`📭 ${rowCount} aviso(s) de más de ${CADUCA_HORAS}h no se mandan por correo ` +
                    `(siguen en la campana).`);
    }
    return rowCount;
};

/** Manda el resumen de una persona. Devuelve cuántos avisos incluyó. */
export const enviarResumen = async (usuarioId) => {
    const { rows } = await pool.query(
        `SELECT nombre, email_encrypted FROM usuario WHERE id = $1 AND activo = true`,
        [usuarioId]);
    const u = rows[0];
    if (!u?.email_encrypted) return 0;

    let correo = null;
    try { correo = decrypt(u.email_encrypted); } catch { return 0; }
    if (!correo || !correo.includes('@')) return 0;

    // Primero se saca lo caducado: si no, un barrido que estuvo caído dos días
    // mandaría un correo con todo lo acumulado.
    await descartarCaducados(usuarioId);

    const { total, ids, porProyecto } = await avisosAgrupados(usuarioId);
    if (!total) return 0;

    await enviarCorreo({
        to: correo.trim(),
        subject: armarAsunto({ porProyecto, total }),
        html: armarHtml({ porProyecto, total, nombre: u.nombre?.split(' ')[0] }),
        tipo: 'interno',
    });

    // Se marcan DESPUÉS de que el envío salió bien. Al revés, un fallo de
    // Resend dejaría los avisos marcados como enviados y nadie se enteraría
    // nunca de esos cambios.
    await pool.query(
        `UPDATE notificacion SET correo_enviado_at = NOW() WHERE id = ANY($1::uuid[])`,
        [ids]);
    return total;
};

/**
 * El barrido. Se llama desde el servidor cada pocos minutos.
 *
 * Nunca lanza: es la misma regla del resto del módulo de avisos. Si Resend está
 * caído o la base falla, se anota y se sigue; los avisos quedan pendientes y
 * salen en la pasada siguiente.
 */
export const barrerResumenes = async () => {
    if (process.env.AVISOS_EMAIL === 'off') return { personas: 0, avisos: 0 };
    if (!correoConfigurado()) return { personas: 0, avisos: 0 };

    let personas = 0, avisos = 0;
    try {
        for (const d of await destinatariosPendientes()) {
            try {
                const n = await enviarResumen(d.usuario_id);
                if (n > 0) { personas++; avisos += n; }
            } catch (err) {
                // Que una persona falle no puede dejar sin correo a las demás.
                console.warn(`⚠️  Resumen no enviado a ${d.usuario_id}: ${err.message}`);
            }
        }
        if (personas > 0) {
            console.log(`📬 Resumen de avisos: ${avisos} cambio(s) en ${personas} correo(s) ` +
                        `(antes habrían sido ${avisos} correos).`);
        }
    } catch (err) {
        console.warn(`⚠️  El barrido de resúmenes falló: ${err.message}`);
    }
    return { personas, avisos };
};

// ── El temporizador ─────────────────────────────────────────────────────────
// Mismo patrón que `iniciarCierreAutomatico` y `iniciarSincronizacionCobros`:
// una función que arranca el barrido y se protege de arrancar dos veces.
let temporizador = null;

// Cada cuánto se revisa si hay resúmenes que mandar. NO es cada cuánto llega un
// correo —eso lo deciden REPOSO_MIN y TOPE_MIN—: es cada cuánto se comprueba.
const CADA_MIN = Number(process.env.RESUMEN_BARRIDO_MIN || 2);

export function iniciarResumenDeAvisos() {
    if (temporizador) return;
    // La primera pasada NO es inmediata, a diferencia de los otros barridos.
    // Al arrancar el servidor puede haber avisos recién creados de alguien que
    // está trabajando justo ahora: mandarle el resumen al segundo sería
    // exactamente lo que se viene a evitar.
    temporizador = setInterval(() => { barrerResumenes(); }, CADA_MIN * 60 * 1000);
    // `unref` para que este temporizador no impida que el proceso termine.
    temporizador.unref?.();
    console.log(`📬 Resumen de avisos activo: revisa cada ${CADA_MIN} min, ` +
                `manda tras ${REPOSO_MIN} min sin actividad (tope ${TOPE_MIN} min).`);
}
