// ===============================================================
// Repositorio de WhatsApp: todo el acceso a la BD vive aquí.
// El motor (whatsappBot) y los controladores no escriben SQL.
// ===============================================================
import { pool } from '../../database/db.js'
import { cleanRut, validateRut } from '../../lib/rut.js'
import { encrypt, generateHash } from '../../utils/crypto.js'
import { hoyChile, sumarDias, instanteChile } from '../../lib/hoyChile.js'
import { avanza as avanzaEtapa } from '../../lib/embudoProspectos.js'

// ----------------------------------------------------------------
// CACHÉ DE LO QUE LA IA RELEE EN CADA MENSAJE
// ----------------------------------------------------------------
// Medido el 24-09-2026: responder UN mensaje costaba 4 consultas a la base, y
// tres de ellas piden datos que casi nunca cambian —la sesión, el conocimiento
// y la config del modelo—. Diez mensajes seguidos: 40 consultas.
//
// El problema no es la latencia. El pool es de 10 conexiones compartidas con
// TODA la aplicación (src/database/db.js): un par de conversaciones activas
// releyendo lo mismo le quita conexiones a los cobros, la contabilidad y el
// CRM. El encabezado de conocimiento.js ya decía «cacheado» y no lo estaba.
//
// El historial NO se cachea: acaba de llegar un mensaje, por definición cambió.
//
// TTL CORTO Y OLVIDO EXPLÍCITO
//
// Un caché que no puede olvidar es peor que ninguno: si alguien edita el
// conocimiento, el bot seguiría contestando con la versión vieja y nadie
// entendería por qué. De ahí las dos salidas:
//
//   · limpiarCacheIA()  — lo llaman las escrituras, para que el cambio se vea
//                         en el siguiente mensaje
//   · TTL_CACHE_IA_MS   — red de seguridad para cuando el dato se cambia por
//                         fuera de la app (un UPDATE a mano en la base)
//
// 60 segundos: suficiente para que una ráfaga de mensajes no pegue a la base, y
// lo bastante corto para que nadie quede esperando su cambio.
export const TTL_CACHE_IA_MS = 60_000

const cacheIA = new Map()

// Devuelve el valor cacheado o lo pide a la base. La clave incluye todo lo que
// distingue al dato (organización, sesión): una caché compartida entre
// organizaciones sería una fuga de datos entre mundos, no una optimización.
async function conCache(clave, cargar) {
  const ahora = Date.now()
  const guardado = cacheIA.get(clave)
  if (guardado && ahora - guardado.at < TTL_CACHE_IA_MS) return guardado.valor

  const valor = await cargar()
  cacheIA.set(clave, { valor, at: ahora })
  return valor
}

/**
 * Vacía el caché de la IA. Lo llaman las escrituras de sesión, conocimiento y
 * config; también sirve desde las pruebas para medir sin estado previo.
 *
 * Sin argumentos vacía todo. Con un prefijo, solo lo que empiece así, para no
 * tirar el caché de las otras organizaciones por un cambio en una.
 */
export function limpiarCacheIA(prefijo = null) {
  if (!prefijo) return cacheIA.clear()
  for (const clave of cacheIA.keys()) {
    if (clave.startsWith(prefijo)) cacheIA.delete(clave)
  }
}

// ----------------------------------------------------------------
// Alcance / permisos
// ----------------------------------------------------------------

// OJO (seguridad): req.user.empresaId viene del header 'x-company-id', que lo
// manda el navegador y por tanto NO es de fiar para autorizar. Para un Cliente
// resolvemos su empresa real desde la BD.
export async function resolverScope(user) {
  if (user.rol === 'Administrador') {
    return { rol: 'Administrador', organizacionId: user.organizacionId, empresaId: null, usuarioId: user.usuarioId || null }
  }
  const { rows } = await pool.query(
    'SELECT empresa_id, organizacion_id FROM usuario WHERE id = $1 AND activo = true',
    [user.usuarioId]
  )
  if (!rows.length) return { rol: user.rol, organizacionId: null, empresaId: null }
  return {
    rol: user.rol,
    organizacionId: rows[0].organizacion_id,
    empresaId: rows[0].empresa_id,
  }
}

// ¿Este usuario puede tocar esta sesión?
//   Administrador -> solo la sesión que ÉL vinculó (y de su organización)
//   Cliente       -> solo la sesión de SU empresa
//
// CADA WHATSAPP ES DE SU DUEÑO · 05-10-2026
// Antes un Administrador veía todas las sesiones de la organización. En VSV
// los tres del equipo son Administradores, así que cuando Mati vinculó su
// número, Felipe y Víctor pasaron a ver —y a poder contestar— sus chats. Un
// WhatsApp es de una persona, no de la oficina: el dueño es quien lo creó
// (`creado_por`). Pedido de Felipe: «cada usuario debería tener su wsp».
export async function puedeAcceder(scope, sesionId) {
  const s = await obtenerSesion(sesionId)
  if (!s) return false
  if (scope.rol === 'Administrador') {
    return s.organizacion_id === scope.organizacionId
      && !!scope.usuarioId && s.creado_por === scope.usuarioId
  }
  return !!scope.empresaId && s.empresa_id === scope.empresaId
}

// ----------------------------------------------------------------
// Sesiones
// ----------------------------------------------------------------

export async function listarSesiones(scope) {
  if (scope.rol === 'Administrador') {
    // Solo las propias: ver puedeAcceder.
    if (!scope.usuarioId) return []
    const { rows } = await pool.query(
      `SELECT s.*, e.razon_social AS empresa_nombre
         FROM whatsapp_sesion s
         LEFT JOIN empresa e ON e.id = s.empresa_id
        WHERE s.organizacion_id = $1 AND s.creado_por = $2 AND s.activo = true
        ORDER BY s.created_at`,
      [scope.organizacionId, scope.usuarioId]
    )
    return rows
  }
  if (!scope.empresaId) return []
  const { rows } = await pool.query(
    `SELECT s.*, e.razon_social AS empresa_nombre
       FROM whatsapp_sesion s
       LEFT JOIN empresa e ON e.id = s.empresa_id
      WHERE s.empresa_id = $1 AND s.activo = true
      ORDER BY s.created_at`,
    [scope.empresaId]
  )
  return rows
}

export async function obtenerSesion(sesionId) {
  // Cacheada: el bot la relee en cada mensaje para ver `auto_ia`, y cambia solo
  // cuando alguien toca el interruptor (que invalida el caché).
  return conCache(`sesion:${sesionId}`, async () => {
    const { rows } = await pool.query('SELECT * FROM whatsapp_sesion WHERE id = $1', [sesionId])
    return rows[0] || null
  })
}

// Todas las sesiones activas de todas las organizaciones (para reconectar al
// arrancar el servidor).
export async function listarSesionesActivas() {
  const { rows } = await pool.query(
    'SELECT * FROM whatsapp_sesion WHERE activo = true'
  )
  return rows
}

export async function crearSesion({ organizacionId, empresaId = null, nombre, creadoPor = null }) {
  const { rows } = await pool.query(
    `INSERT INTO whatsapp_sesion (organizacion_id, empresa_id, nombre, creado_por)
     VALUES ($1, $2, $3, $4) RETURNING *`,
    [organizacionId, empresaId, nombre, creadoPor]
  )
  return rows[0]
}

export async function actualizarEstadoSesion(sesionId, estado, telefono = null) {
  // Los ::varchar son necesarios: sin ellos Postgres no logra deducir el tipo
  // de $2 al usarse a la vez en la asignación y dentro del CASE
  // ("inconsistent types deduced for parameter $2").
  const { rows } = await pool.query(
    `UPDATE whatsapp_sesion
        SET estado = $2::varchar,
            telefono = COALESCE($3::varchar, telefono),
            ultimo_conectado_at = CASE WHEN $2::varchar = 'conectado'
                                       THEN now() ELSE ultimo_conectado_at END,
            updated_at = now()
      WHERE id = $1 RETURNING *`,
    [sesionId, estado, telefono]
  )
  limpiarCacheIA(`sesion:${sesionId}`)
  return rows[0] || null
}

export async function setAutoIaSesion(sesionId, valor) {
  const { rows } = await pool.query(
    'UPDATE whatsapp_sesion SET auto_ia = $2, updated_at = now() WHERE id = $1 RETURNING auto_ia',
    [sesionId, !!valor]
  )
  // ESTE ES EL INTERRUPTOR DE LA IA, y no puede esperar el TTL.
  //
  // El bot lee `auto_ia` de la sesión en cada mensaje para decidir si responde
  // solo (whatsappBot.js:291). Si se apaga y el caché sigue diciendo `true`,
  // durante hasta un minuto el bot seguiría contestándole al cliente mientras
  // un humano cree que ya tomó el control. Por eso se invalida acá mismo.
  limpiarCacheIA(`sesion:${sesionId}`)
  return rows[0]?.auto_ia ?? null
}

// Baja lógica: conserva el historial de conversaciones.
export async function desactivarSesion(sesionId) {
  await pool.query(
    `UPDATE whatsapp_sesion SET activo = false, estado = 'desconectado', updated_at = now()
      WHERE id = $1`,
    [sesionId]
  )
  limpiarCacheIA(`sesion:${sesionId}`)
}

// ----------------------------------------------------------------
// Conversaciones
// ----------------------------------------------------------------

// Un JID `@lid` NO trae el teléfono: sus dígitos son un id interno de WhatsApp.
// Solo los `@s.whatsapp.net` (y los jid sin dominio) llevan el número.
export const telefonoDe = (jid) => {
  const j = jid || ''
  if (j.endsWith('@lid')) return null
  return j.split('@')[0].split(':')[0] || null
}

export async function obtenerOCrearConversacion(sesionId, jid, nombreContacto = null, telefonoConocido = null) {
  // Un @lid cuyo teléfono ya conocemos puede ser alguien a quien le escribimos
  // desde el CRM (conversación con jid de teléfono). Es la misma persona: se
  // sigue en esa conversación en vez de abrir otra.
  if (String(jid).endsWith('@lid') && telefonoConocido) {
    const previa = await conversacionPorTelefono(sesionId, telefonoConocido)
    if (previa && previa.jid !== jid) {
      if (nombreContacto && !previa.nombre_contacto) {
        await pool.query('UPDATE whatsapp_conversacion SET nombre_contacto = $2 WHERE id = $1', [previa.id, nombreContacto])
        previa.nombre_contacto = nombreContacto
      }
      return previa
    }
  }
  // La columna es NOT NULL: sin número conocido se guardan los dígitos del JID
  // como antes, pero nunca se usan como teléfono (ver telefonoUtil y
  // telefonoVisible en el controlador).
  const telefono = telefonoConocido || telefonoDe(jid) || String(jid || '').split('@')[0]
  // El teléfono se completa si antes no se sabía, o si lo que había eran los
  // dígitos del LID (conversaciones creadas antes del 28-09-2026).
  const { rows } = await pool.query(
    `INSERT INTO whatsapp_conversacion (sesion_id, jid, telefono, nombre_contacto)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (sesion_id, jid) DO UPDATE
       SET nombre_contacto = COALESCE(EXCLUDED.nombre_contacto, whatsapp_conversacion.nombre_contacto),
           telefono = CASE
             WHEN EXCLUDED.telefono IS NOT NULL
              AND (whatsapp_conversacion.telefono IS NULL
                   OR whatsapp_conversacion.telefono = split_part(whatsapp_conversacion.jid, '@', 1))
             THEN EXCLUDED.telefono ELSE whatsapp_conversacion.telefono END,
           updated_at = now()
     RETURNING *`,
    [sesionId, jid, telefono, nombreContacto]
  )
  const conv = rows[0]

  // RF-25: si aún no sabemos de qué empresa es, intentamos identificarla.
  // Solo con un teléfono de verdad: los dígitos de un LID no son de nadie.
  const telefonoUtil = conv.telefono && conv.telefono !== String(conv.jid).split('@')[0].split(':')[0]
    ? conv.telefono : (String(conv.jid).endsWith('@lid') ? null : conv.telefono)
  if (!conv.empresa_id && telefonoUtil) {
    const empresaId = await buscarEmpresaPorTelefono(telefonoUtil, sesionId)
    if (empresaId) {
      await pool.query('UPDATE whatsapp_conversacion SET empresa_id = $2 WHERE id = $1', [conv.id, empresaId])
      conv.empresa_id = empresaId
    }
  }
  return conv
}

// Cruza el teléfono del contacto contra las empresas de la organización dueña
// de la sesión. Los números del CRM vienen como '56 9 5954 3856' y el JID como
// '56959543856', así que comparamos solo dígitos.
//
// Se comparan los últimos 9 (el móvil chileno sin el código de país) para que
// dé igual si el número está guardado con o sin '56'.
//
// IMPORTANTE: si hay más de una empresa con ese teléfono (pasa: mismo dueño con
// dos sociedades) NO adivinamos — se deja sin vincular para no atribuir la
// conversación a la empresa equivocada.
export async function buscarEmpresaPorTelefono(telefono, sesionId) {
  const digitos = (telefono || '').replace(/\D/g, '')
  if (digitos.length < 8) return null

  const { rows } = await pool.query(
    `SELECT e.id
       FROM empresa e
       JOIN whatsapp_sesion s ON s.id = $2
      WHERE e.organizacion_id = s.organizacion_id
        AND e.activo = true
        AND right(regexp_replace(
              COALESCE(NULLIF(e.whatsapp, ''), e.telefono_corporativo, ''),
              '[^0-9]', '', 'g'), 9) = right($1, 9)
        AND length(regexp_replace(
              COALESCE(NULLIF(e.whatsapp, ''), e.telefono_corporativo, ''),
              '[^0-9]', '', 'g')) >= 8
      LIMIT 2`,
    [digitos, sesionId]
  )
  // 0 = desconocido, 2 = ambiguo -> en ambos casos, sin vincular.
  return rows.length === 1 ? rows[0].id : null
}

// RF-14: /reiniciar — corta el historial que ve la IA sin borrar el chat.
export async function reiniciarHilaIA(conversacionId) {
  await pool.query(
    'UPDATE whatsapp_conversacion SET ia_reset_at = now(), updated_at = now() WHERE id = $1',
    [conversacionId]
  )
}

// RF-06: recibos de entrega de WhatsApp.
export async function actualizarEstadoMensaje(waMessageId, estado) {
  await pool.query(
    'UPDATE whatsapp_mensaje SET estado = $2 WHERE wa_message_id = $1',
    [waMessageId, estado]
  )
}

export async function listarConversaciones(sesionId) {
  const { rows } = await pool.query(
    `SELECT c.id, c.jid, c.telefono, c.nombre_contacto, c.no_leidos, c.auto_ia,
            c.ultimo_mensaje_preview, c.ultimo_mensaje_at, c.empresa_id,
            e.razon_social AS empresa_nombre
       FROM whatsapp_conversacion c
       LEFT JOIN empresa e ON e.id = c.empresa_id
      WHERE c.sesion_id = $1
        -- Sin ningún mensaje no hay nada que mostrar: eran los chats vacíos que
        -- abrían los avisos de sistema (ver esMensajeDeSistema en el bot).
        AND c.ultimo_mensaje_at IS NOT NULL
      ORDER BY c.ultimo_mensaje_at DESC NULLS LAST`,
    [sesionId]
  )
  return rows
}

export async function obtenerConversacion(conversacionId) {
  const { rows } = await pool.query(
    'SELECT * FROM whatsapp_conversacion WHERE id = $1',
    [conversacionId]
  )
  return rows[0] || null
}

export async function marcarLeido(conversacionId) {
  await pool.query(
    'UPDATE whatsapp_conversacion SET no_leidos = 0, updated_at = now() WHERE id = $1',
    [conversacionId]
  )
}

export async function setAutoIaConversacion(conversacionId, valor) {
  const { rows } = await pool.query(
    'UPDATE whatsapp_conversacion SET auto_ia = $2, updated_at = now() WHERE id = $1 RETURNING auto_ia',
    [conversacionId, !!valor]
  )
  return rows[0]?.auto_ia ?? null
}

// ----------------------------------------------------------------
// Mensajes
// ----------------------------------------------------------------

export async function guardarMensaje({
  conversacionId, direccion, cuerpo, tipo = 'text',
  waMessageId = null, estado = 'enviado', esIA = false, enviadoPor = null,
}) {
  // El índice único de wa_message_id es PARCIAL (WHERE wa_message_id IS NOT NULL),
  // así que el ON CONFLICT debe repetir ese predicado; si no, Postgres lanza
  // "no unique or exclusion constraint matching the ON CONFLICT specification"
  // y el mensaje nunca se guarda.
  const { rows } = await pool.query(
    `INSERT INTO whatsapp_mensaje
       (conversacion_id, direccion, tipo, cuerpo, wa_message_id, estado, es_ia, enviado_por)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT (wa_message_id) WHERE wa_message_id IS NOT NULL DO NOTHING
     RETURNING *`,
    [conversacionId, direccion, tipo, cuerpo, waMessageId, estado, esIA, enviadoPor]
  )

  // UN MENSAJE REPETIDO NO SE CUENTA DOS VECES · 02-10-2026
  // WhatsApp vuelve a entregar mensajes al reconectar. El INSERT los descarta
  // por `wa_message_id`, pero este UPDATE corría igual: cada reconexión sumaba
  // otra vez los no leídos y movía el chat arriba como si hubiera algo nuevo.
  if (!rows[0]) return null

  // Mantiene el preview del hilo y suma no leídos si es entrante.
  await pool.query(
    `UPDATE whatsapp_conversacion
        SET ultimo_mensaje_preview = $2,
            ultimo_mensaje_at = now(),
            no_leidos = CASE WHEN $3 = 'in' THEN no_leidos + 1 ELSE no_leidos END,
            updated_at = now()
      WHERE id = $1`,
    [conversacionId, (cuerpo || '').slice(0, 200), direccion]
  )

  return rows[0] || null // null = era duplicado (mismo wa_message_id)
}

export async function listarMensajes(conversacionId, limite = 200, antes = null) {
  const { rows } = await pool.query(
    `SELECT m.id, m.direccion, m.cuerpo, m.estado, m.es_ia, m."timestamp", m.tipo,
            a.id AS adjunto_id, a.tipo AS adjunto_tipo, a.nombre AS adjunto_nombre,
            a.mime AS adjunto_mime, a.tamano AS adjunto_tamano,
            (a.contenido IS NOT NULL) AS adjunto_disponible, a.motivo_sin_archivo AS adjunto_motivo
       FROM whatsapp_mensaje m
       LEFT JOIN LATERAL (SELECT * FROM whatsapp_adjunto x WHERE x.mensaje_id = m.id
                           ORDER BY x.created_at LIMIT 1) a ON true
      WHERE m.conversacion_id = $1
        AND ($3::timestamptz IS NULL OR m."timestamp" < $3::timestamptz)
      ORDER BY m."timestamp" DESC
      LIMIT $2`,
    [conversacionId, limite, antes]
  )
  return rows.reverse() // cronológico para pintar el chat
}

// El historial de la IA se reconstruye desde los mensajes guardados: así
// sobrevive a reinicios y no hay que mantener otra copia en memoria.
// ¿Ya salió este mensaje nuestro en la conversación? Lo usa la gráfica de un
// servicio, que se manda una sola vez por chat (ver graficas.js). Cuenta
// también lo anterior a un /reiniciar: el cliente ya la tiene en su teléfono.
export async function yaSeEnvio(conversacionId, cuerpo) {
  const { rows } = await pool.query(
    `SELECT 1 FROM whatsapp_mensaje
      WHERE conversacion_id = $1 AND direccion = 'out' AND cuerpo = $2
      LIMIT 1`,
    [conversacionId, cuerpo])
  return rows.length > 0
}

// ¿Ya se le mandaron los datos de pago en este chat? (cierre.js · HUELLAS_DE_PAGO)
// Si sí, la foto o el PDF que llega después es el comprobante.
export async function seEnviaronDatosDePago(conversacionId, huellas = []) {
  if (!huellas.length) return false
  const { rows } = await pool.query(
    `SELECT 1 FROM whatsapp_mensaje
      WHERE conversacion_id = $1 AND direccion = 'out'
        AND cuerpo ILIKE ANY ($2::text[])
      LIMIT 1`,
    [conversacionId, huellas.map((h) => `%${h}%`)])
  return rows.length > 0
}

// Quién es el contacto del chat y su correo, para el enlace de pago de Flow
// (que exige el correo de quien paga). Mismo cruce por los últimos 8 dígitos
// que el resto del CRM.
export async function contactoDePago({ sesion, telefono }, cliente = pool) {
  const digitos = String(telefono || '').replace(/\D/g, '')
  if (!sesion || digitos.length < 8) return null
  const { rows: [p] } = await cliente.query(
    `SELECT p.id,
            (SELECT pc.correo FROM persona_correo pc WHERE pc.persona_id = p.id
              ORDER BY pc.principal DESC NULLS LAST LIMIT 1) AS correo
       FROM persona_telefono pt JOIN persona p ON p.id = pt.persona_id
      WHERE p.activo AND p.organizacion_id IS NOT DISTINCT FROM $1::uuid
        AND RIGHT(REGEXP_REPLACE(pt.telefono_norm, '\\D', '', 'g'), 8) = RIGHT($2, 8)
      LIMIT 1`,
    [sesion.organizacion_id, digitos])
  return p ? { personaId: p.id, correo: p.correo || null } : null
}
export const correoDelContacto = async (args) => (await contactoDePago(args))?.correo || null

// NO QUISO CONTRATAR · 06-10-2026 (mecanismo de cierre de Mati, paso 5)
// El prospecto pasa a «inactivo», con su línea en el historial de estados como
// cualquier cambio manual. Solo a un PROSPECTO: un cliente que dice «no» a un
// servicio extra sigue siendo cliente, y un perdido o inactivo ya está fuera.
export async function marcarNoContrata({ sesion, telefono, motivo }, cliente = pool) {
  const digitos = String(telefono || '').replace(/\D/g, '')
  if (!sesion || digitos.length < 8) return { cambiado: false }
  const { rows: [p] } = await cliente.query(
    `SELECT p.id, p.estado FROM persona_telefono pt JOIN persona p ON p.id = pt.persona_id
      WHERE p.activo AND p.organizacion_id IS NOT DISTINCT FROM $1::uuid
        AND RIGHT(REGEXP_REPLACE(pt.telefono_norm, '\\D', '', 'g'), 8) = RIGHT($2, 8)
      LIMIT 1`,
    [sesion.organizacion_id, digitos])
  if (!p || p.estado !== 'prospecto') return { cambiado: false, personaId: p?.id || null }
  await cliente.query(`UPDATE persona SET estado = 'inactivo', updated_at = NOW() WHERE id = $1`, [p.id])
  await cliente.query(
    `INSERT INTO persona_estado_historial (persona_id, estado_anterior, estado_nuevo, motivo, usuario_id, usuario_nombre)
     VALUES ($1, 'prospecto', 'inactivo', $2, NULL, 'VSV AI (WhatsApp)')`,
    [p.id, `No quiso contratar por WhatsApp: ${String(motivo || 'sin motivo').slice(0, 200)}`])
  return { cambiado: true, personaId: p.id }
}

export async function historialParaIA(conversacionId, maxTurnos = 20) {
  // El JOIN aplica el corte de /reiniciar: si ia_reset_at está seteada, la IA
  // ignora todo lo anterior (el chat completo se sigue viendo en el panel).
  const { rows } = await pool.query(
    `SELECT m.direccion, m.cuerpo
       FROM whatsapp_mensaje m
       JOIN whatsapp_conversacion c ON c.id = m.conversacion_id
      WHERE m.conversacion_id = $1
        AND m.cuerpo IS NOT NULL
        AND m.tipo = 'text'
        AND (c.ia_reset_at IS NULL OR m."timestamp" > c.ia_reset_at)
      ORDER BY m."timestamp" DESC
      LIMIT $2`,
    [conversacionId, maxTurnos]
  )
  return rows.reverse().map((m) => ({
    role: m.direccion === 'in' ? 'user' : 'model',
    parts: [{ text: m.cuerpo }],
  }))
}

// ----------------------------------------------------------------
// Conocimiento de la IA (editable desde la BD, no desde el código)
// ----------------------------------------------------------------

export async function obtenerConocimiento(organizacionId, sesionId = null) {
  // Cacheado por organización Y sesión: el conocimiento puede ser propio de un
  // número (sesion_id) o común a la organización, así que la clave lleva los
  // dos. Mezclarlos le daría a un mundo el conocimiento de otro.
  return conCache(`conoc:${organizacionId}:${sesionId || 'org'}`, async () => {
    const { rows } = await pool.query(
      `SELECT seccion, titulo, contenido
         FROM whatsapp_conocimiento
        WHERE organizacion_id = $1
          AND activo = true
          AND (sesion_id IS NULL OR sesion_id = $2)
        ORDER BY seccion, orden`,
      [organizacionId, sesionId]
    )
    return rows
  })
}

export async function obtenerIaConfig(organizacionId) {
  // Cacheada: son las instrucciones y el modelo. Cambian cuando alguien las
  // edita, no cuando llega un mensaje.
  return conCache(`iacfg:${organizacionId}`, async () => {
    const { rows } = await pool.query(
      'SELECT * FROM whatsapp_ia_config WHERE organizacion_id = $1',
      [organizacionId]
    )
    return rows[0] || null
  })
}

// ----------------------------------------------------------------
// ESCRIBIR EL CONOCIMIENTO · 24-09-2026
// ----------------------------------------------------------------
// Hallazgo: whatsapp_conocimiento y whatsapp_ia_config estaban en 0 filas, y
// NINGÚN controlador ni ruta las escribía. El bot las lee y cae a
// conocimiento.js cuando están vacías, así que el único modo de cambiar lo que
// sabe la IA era editar ese archivo y desplegar.
//
// Eso explica el 0: no es que nadie lo haya usado, es que no se podía.
//
// Todo va acotado por organizacion_id. El conocimiento de un mundo no puede
// llegar al bot de otro, igual que el plan de cuentas o los cobros.
// ----------------------------------------------------------------

export async function listarConocimiento(organizacionId, sesionId = null) {
  const { rows } = await pool.query(
    `SELECT id, seccion, titulo, contenido, orden, activo, sesion_id, updated_at
       FROM whatsapp_conocimiento
      WHERE organizacion_id = $1
        AND ($2::uuid IS NULL OR sesion_id IS NULL OR sesion_id = $2)
      ORDER BY seccion, orden, created_at`,
    [organizacionId, sesionId]
  )
  return rows
}

export async function crearConocimiento(organizacionId, { seccion, titulo, contenido, orden, sesionId }) {
  const { rows } = await pool.query(
    `INSERT INTO whatsapp_conocimiento
         (organizacion_id, sesion_id, seccion, titulo, contenido, orden, activo)
     VALUES ($1, $2, $3, $4, $5, COALESCE($6, 0), true)
     RETURNING *`,
    [organizacionId, sesionId || null, seccion, titulo || null, contenido, orden]
  )
  limpiarCacheIA(`conoc:${organizacionId}`)
  return rows[0]
}

/**
 * Edita una fila de conocimiento. El WHERE lleva organizacion_id además del id:
 * sin eso, un id adivinado de otra organización sería editable desde acá.
 * Devuelve null si la fila no existe o no es de esta organización — o sea 404,
 * nunca "editó algo ajeno en silencio".
 */
export async function editarConocimiento(organizacionId, id, campos = {}) {
  const permitidos = ['seccion', 'titulo', 'contenido', 'orden', 'activo']
  const sets = []
  const valores = [organizacionId, id]

  for (const campo of permitidos) {
    if (campos[campo] !== undefined) {
      valores.push(campos[campo])
      sets.push(`${campo} = $${valores.length}`)
    }
  }
  if (!sets.length) return null

  const { rows } = await pool.query(
    `UPDATE whatsapp_conocimiento
        SET ${sets.join(', ')}, updated_at = now()
      WHERE organizacion_id = $1 AND id = $2
      RETURNING *`,
    valores
  )
  limpiarCacheIA(`conoc:${organizacionId}`)
  return rows[0] || null
}

export async function borrarConocimiento(organizacionId, id) {
  const { rowCount } = await pool.query(
    'DELETE FROM whatsapp_conocimiento WHERE organizacion_id = $1 AND id = $2',
    [organizacionId, id]
  )
  limpiarCacheIA(`conoc:${organizacionId}`)
  return rowCount > 0
}

/**
 * Guarda las instrucciones y el modelo. Una fila por organización, así que va
 * por UPSERT: la tabla tiene organizacion_id como clave.
 */
export async function guardarIaConfig(organizacionId, { instrucciones, modelo, activo }) {
  const { rows } = await pool.query(
    `INSERT INTO whatsapp_ia_config (organizacion_id, instrucciones, modelo, activo, updated_at)
     VALUES ($1, $2, $3, COALESCE($4, true), now())
     ON CONFLICT (organizacion_id) DO UPDATE
        SET instrucciones = COALESCE(EXCLUDED.instrucciones, whatsapp_ia_config.instrucciones),
            modelo        = COALESCE(EXCLUDED.modelo,        whatsapp_ia_config.modelo),
            activo        = COALESCE(EXCLUDED.activo,        whatsapp_ia_config.activo),
            updated_at    = now()
     RETURNING *`,
    [organizacionId, instrucciones ?? null, modelo ?? null, activo]
  )
  limpiarCacheIA(`iacfg:${organizacionId}`)
  return rows[0]
}

// ----------------------------------------------------------------
// Precios vigentes para la IA · 28-09-2026
// ----------------------------------------------------------------
// El conocimiento escrito a mano decía que los tramos iban por facturación
// ANUAL; la lámina «Valores Contabilidad» dice MENSUAL. Un precio mal dicho por
// el bot es peor que ninguno, así que la tabla se arma desde `plan_precio_tramo`
// —la misma que usa el Cobro del Mes— y no se vuelve a escribir a mano.
const clp = (n) => `$${Math.round(Number(n) || 0).toLocaleString('es-CL')}`

export async function textoPreciosPlanes(organizacionId) {
  return conCache(`precios:${organizacionId}`, async () => {
    const { rows } = await pool.query(
      `SELECT p.nombre, p.precio_base, t.tramo_orden, t.tramo_min, t.tramo_max, t.precio_neto, t.rrhh_gratis
         FROM plan p
         LEFT JOIN plan_precio_tramo t ON t.plan_id = p.id AND t.activo
        WHERE p.organizacion_id IS NOT DISTINCT FROM $1::uuid
          AND COALESCE(p.precio_base, 0) > 0
        ORDER BY p.precio_base, p.nombre, t.tramo_orden`,
      [organizacionId]
    )
    return armarTextoPrecios(rows)
  })
}

// LO QUE CAMBIÓ CON EL MANUAL v3.0 · 06-10-2026
// · El tramo se busca con COMPRAS + VENTAS del mes, no con lo que factura.
// · Se ofrecen tres planes: Emprendedor, Go y Executive. FULL EMPRENDEDOR sigue
//   en la tabla porque hay clientes que lo tienen y el Cobro del Mes lo usa,
//   pero el bot no lo cotiza: se nombra como «no se ofrece».
// · Cada tramo va con su total con IVA ya calculado: el manual pide dar neto,
//   IVA y total, y un modelo liviano multiplicando por 1,19 se equivoca.
// · El último tramo con techo dice «a $300.000.000»: sobre eso lo ve el equipo.
const PLANES_QUE_SE_OFRECEN = /^(EMPRENDEDOR|GO|EXECUTIVE)$/i
const conIva = (n) => clp(Math.round((Number(n) || 0) * 1.19))

// Pura, para poder probarla sin base.
export function armarTextoPrecios(rows = []) {
  if (!rows.length) return ''
  const porPlan = new Map()
  for (const r of rows) {
    if (!porPlan.has(r.nombre)) porPlan.set(r.nombre, { base: r.precio_base, tramos: [] })
    if (r.tramo_orden != null) porPlan.get(r.nombre).tramos.push(r)
  }
  const lineas = [
    '## Precios vigentes (tabla oficial)',
    'Valores mensuales NETOS (entre paréntesis, el total con IVA). El tramo de GO y',
    'EXECUTIVE se busca con COMPRAS MÁS VENTAS DEL MES (no solo ventas, no al año).',
    'Si la suma cae justo en un límite entre dos tramos o lo pasa del último, lo',
    'confirma el equipo.',
  ]
  for (const [nombre, { base, tramos }] of porPlan) {
    // LA OFICINA VIRTUAL NO ES MENSUAL · 05-10-2026
    // La tabla de planes la tiene en $10.000 «tarifa plana», y el bot la cotizaba
    // así: $10.000 al mes. Lo que se vende y se factura es un contrato ANUAL de
    // $70.000 + IVA ($83.300: Symmes 1483, Jesústeama 1485), confirmado por
    // Felipe y por el manual de creación de empresas. Su precio sale del manual
    // (conocimiento.js), no de esta tabla.
    if (/oficina\s*virtual/i.test(nombre)) {
      lineas.push(`- ${nombre}: NO es mensual. Ver el manual: $70.000 + IVA por 12 meses.`)
      continue
    }
    if (!PLANES_QUE_SE_OFRECEN.test(String(nombre).trim())) {
      lineas.push(`- ${nombre}: NO se ofrece. Solo se atiende a quien ya lo tiene.`)
      continue
    }
    // Un solo tramo que cubre todo = tarifa plana.
    if (tramos.length <= 1) {
      const neto = tramos[0]?.precio_neto ?? base
      const cuando = /^EMPRENDEDOR$/i.test(String(nombre).trim()) ? ' SOLO sin compras ni ventas' : ''
      lineas.push(`- ${nombre}: ${clp(neto)} + IVA (${conIva(neto)}), tarifa plana${cuando}.`)
      continue
    }
    const partes = tramos.map((t, i) => {
      const ultimo = i === tramos.length - 1
      const hasta = ultimo && t.tramo_max == null ? `sobre ${clp(t.tramo_min)}` : `${clp(t.tramo_min)} a ${clp(t.tramo_max)}`
      return `${hasta}: ${clp(t.precio_neto)} (${conIva(t.precio_neto)})`
    })
    lineas.push(`- ${nombre}, según compras + ventas del mes → ${partes.join('; ')}.`)
  }
  return lineas.join('\n')
}

// ----------------------------------------------------------------
// Traspaso a una persona · 28-09-2026
// ----------------------------------------------------------------
// La IA le decía al cliente «le pido a alguien del equipo que lo llame» y nada
// en el sistema se enteraba: nadie llamaba. Ahora ese momento crea una tarea de
// llamada en el CRM, asignada a quien administra el número, y le avisa.
//
// Una sola tarea abierta por conversación: si el cliente sigue escribiendo y la
// IA vuelve a pasar el caso, no se apilan diez tareas iguales.
// `cliente` permite correrla dentro de una transacción (las pruebas la revierten).
export async function crearTareaDeTraspaso({ sesion, conv, motivo, ultimos = [], detalle = null }, cliente = pool) {
  const marca = `[wa:${conv.id}]`
  const { rows: abiertas } = await cliente.query(
    `SELECT id FROM tarea
      WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid
        AND descripcion LIKE '%' || $2 || '%'
        AND estado NOT IN ('completada', 'cancelada')
        AND archivada_at IS NULL
      LIMIT 1`,
    [sesion.organizacion_id, marca]
  )
  const quien = conv.nombre_contacto || 'contacto de WhatsApp'
  const tel = conv.telefono && !String(conv.jid || '').endsWith('@lid') ? conv.telefono : null
  const titulo = `Llamar a ${quien}: ${motivo}`.slice(0, 200)
  const descripcion = [
    `Pedido desde WhatsApp${tel ? ` (+${tel})` : ''}. La IA le dijo al cliente que alguien del equipo lo contactaría.`,
    // Lo que hay que hacer, cuando quien pasa el caso lo sabe (el pago, 16-12-2026).
    detalle ? `\n${String(detalle).slice(0, 2000)}` : '',
    ultimos.length ? '\nÚltimos mensajes:' : '',
    ...ultimos.map((m) => `${m.direccion === 'in' ? 'Cliente' : 'Nosotros'}: ${String(m.cuerpo).slice(0, 300)}`),
    '',
    marca,
  ].filter((l) => l !== '').join('\n')

  // LA TAREA ABIERTA SE ACTUALIZA, NO SE CONGELA · 05-10-2026
  // La IA a veces pasa el caso al ofrecer el cierre, ANTES de que el cliente
  // mande su nombre, RUT y correo. Como hay una sola tarea por chat, esos datos
  // llegaban después y no quedaban en ningún lado. Ahora cada nuevo traspaso
  // reescribe la tarea abierta con los últimos mensajes y el motivo más reciente
  // («cerrar venta: …»), y quien llama ve la conversación al día.
  if (abiertas.length) {
    await cliente.query(
      'UPDATE tarea SET titulo = $2, descripcion = $3, updated_at = NOW() WHERE id = $1',
      [abiertas[0].id, titulo, descripcion])
    return { creada: false, actualizada: true, tareaId: abiertas[0].id }
  }

  const { rows } = await cliente.query(
    `INSERT INTO tarea
        (organizacion_id, empresa_id, titulo, descripcion, tipo, prioridad, estado,
         responsable_id, vence_at, origen, creado_por, visibilidad)
     VALUES ($1, $2, $3, $4, 'llamada', 'alta', 'pendiente',
             $5, NOW() + INTERVAL '1 day', 'ia', NULL, 'proyecto')
     RETURNING id`,
    [sesion.organizacion_id, conv.empresa_id || null, titulo, descripcion, sesion.creado_por || null]
  )
  return { creada: true, tareaId: rows[0].id, responsableId: sesion.creado_por || null, titulo }
}

// ----------------------------------------------------------------
// UN NÚMERO NUEVO QUE ESCRIBE ES UN PROSPECTO · 05-10-2026
// ----------------------------------------------------------------
// La regla de Felipe: «cuando llega un contacto nuevo es un prospecto; cuando se
// concreta una venta es un cliente». Hasta hoy el chat quedaba suelto y lo único
// que ofrecía el panel era «Vincular a un cliente»: saltaba el paso del
// prospecto, y nadie lo seguía en el CRM.
//
// Se crea solo cuando:
//   · el número es de verdad (un @lid sin teléfono no identifica a nadie);
//   · la sesión es de la oficina (una sesión de una empresa cliente no le
//     genera prospectos a VSV);
//   · el número NO está ya en el CRM, ni como persona (en cualquier estado:
//     un «perdido» que vuelve a escribir se retoma desde su ficha, no se
//     duplica) ni como empresa (la conversación ya quedó ligada a ella).
// Queda en la cartera del dueño del número y con contacto para hoy, para que
// aparezca en «A quién contactar». Pasar a cliente sigue siendo a mano, con
// «Convertir», cuando se cierra la venta.
//
// Se compara por los últimos 8 dígitos, igual que clienteDelTelefono en el
// controlador: el CRM guarda los números de mil formas.
// `cliente` permite correrla dentro de una transacción (las pruebas la revierten).
//
// 23-10-2026 · YA NO SE LLAMA CON CADA NÚMERO NUEVO. La crea la calificación
// (calificarConversacionSiCorresponde) cuando hay interés real, o alguien con
// «Es prospecto». Ahora recibe lo que dijo la IA: qué necesita, por qué y
// cuándo volver a escribirle (en vez de «hoy» a todos). Un número de la lista
// de exclusión («no es prospecto») nunca se crea.
export async function asegurarProspectoDesdeWhatsapp({
  sesion, conv, nombre = null, telefono, necesidad = null, razon = null, proximo = null, motivo = 'Llegó por WhatsApp', usuario = null,
}, cliente = pool) {
  const digitos = String(telefono || '').replace(/\D/g, '')
  if (!sesion || sesion.empresa_id || conv?.empresa_id || digitos.length < 8) return { creado: false }
  if (await estaExcluido(sesion.organizacion_id, digitos, cliente)) return { creado: false, excluido: true }

  const { rows: existe } = await cliente.query(
    `SELECT p.id FROM persona_telefono pt
       JOIN persona p ON p.id = pt.persona_id
      WHERE p.activo AND p.organizacion_id IS NOT DISTINCT FROM $1::uuid
        AND RIGHT(REGEXP_REPLACE(pt.telefono_norm, '\\D', '', 'g'), 8) = RIGHT($2, 8)
      LIMIT 1`,
    [sesion.organizacion_id, digitos])
  if (existe.length) return { creado: false, personaId: existe[0].id }

  const limpio = String(nombre || '').trim().slice(0, 100) || null
  // Próximo contacto: el día que dijo la IA (a las 10:00 de Chile), o ahora.
  const { rows: [p] } = await cliente.query(
    `INSERT INTO persona (nombre, estado, origen, ejecutivo_id, organizacion_id, creado_por,
                          proximo_contacto, observaciones, fecha_ultimo_contacto, necesidad)
     VALUES ($1, 'prospecto', 'whatsapp', $2, $3, $2,
             COALESCE(($5::date + time '10:00') AT TIME ZONE 'America/Santiago', NOW()), $4, NOW(), $6)
     RETURNING id`,
    [limpio, sesion.creado_por || null, sesion.organizacion_id,
     razon ? `Desde el WhatsApp «${sesion.nombre || 'de la oficina'}»: ${razon}`
           : `Escribió por primera vez al WhatsApp «${sesion.nombre || 'de la oficina'}».`,
     proximo || null, necesidad ? String(necesidad).slice(0, 500) : null])
  await cliente.query(
    `INSERT INTO persona_telefono (persona_id, telefono, telefono_norm, principal) VALUES ($1, $2, $2, true)`,
    [p.id, digitos])
  await cliente.query(
    `INSERT INTO persona_estado_historial (persona_id, estado_anterior, estado_nuevo, motivo, usuario_id, usuario_nombre)
     VALUES ($1, NULL, 'prospecto', $2, $3::uuid, $4)`,
    [p.id, String(motivo || 'Llegó por WhatsApp').slice(0, 300), usuario?.usuarioId || null, usuario?.nombre || 'WhatsApp'])
  return { creado: true, personaId: p.id }
}

// ----------------------------------------------------------------
// ¿ES PROSPECTO? CALIFICACIÓN CON IA · 23-10-2026
// ----------------------------------------------------------------
// Ver src/lib/calificacionWhatsapp.js (la regla) e ia.js · calificarConversacion.
const diaDeFecha = (v) => {
  if (!v) return null
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null
    : `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`
  return /^\d{4}-\d{2}-\d{2}/.test(String(v)) ? String(v).slice(0, 10) : null
}
const ULTIMOS_8 = `RIGHT(REGEXP_REPLACE($2, '\\D', '', 'g'), 8)`

/** ¿Alguien marcó este número como «no es prospecto»? */
export async function estaExcluido(organizacionId, telefono, cliente = pool) {
  const digitos = String(telefono || '').replace(/\D/g, '')
  if (digitos.length < 8) return false
  const { rows } = await cliente.query(
    `SELECT 1 FROM whatsapp_excluido
      WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid AND telefono8 = ${ULTIMOS_8} LIMIT 1`,
    [organizacionId || null, digitos])
  return rows.length > 0
}

/** El número ya está en el CRM (persona activa, o empresa con ese WhatsApp/teléfono). */
export async function numeroEnCrm(organizacionId, telefono, cliente = pool) {
  const digitos = String(telefono || '').replace(/\D/g, '')
  if (digitos.length < 8) return false
  const { rows } = await cliente.query(
    `SELECT 1 FROM persona_telefono pt JOIN persona p ON p.id = pt.persona_id
      WHERE p.activo AND p.organizacion_id IS NOT DISTINCT FROM $1::uuid
        AND RIGHT(REGEXP_REPLACE(pt.telefono_norm, '\\D', '', 'g'), 8) = ${ULTIMOS_8}
     UNION ALL
     SELECT 1 FROM empresa e
      WHERE e.organizacion_id IS NOT DISTINCT FROM $1::uuid
        AND (RIGHT(REGEXP_REPLACE(COALESCE(e.whatsapp, ''), '\\D', '', 'g'), 8) = ${ULTIMOS_8}
             OR RIGHT(REGEXP_REPLACE(COALESCE(e.telefono_corporativo, ''), '\\D', '', 'g'), 8) = ${ULTIMOS_8})
     LIMIT 1`,
    [organizacionId || null, digitos])
  return rows.length > 0
}

/** Suma el mensaje entrante y devuelve la conversación con sus datos de calificación. */
export async function contarMensajeParaCalificar(conversacionId, cliente = pool) {
  const { rows: [c] } = await cliente.query(
    `UPDATE whatsapp_conversacion SET calif_mensajes = calif_mensajes + 1
      WHERE id = $1 RETURNING id, calif_estado, calif_at, calif_mensajes, calif_tipo`, [conversacionId])
  return c || null
}

export async function guardarCalificacion(conversacionId, cal, estado, cliente = pool) {
  await cliente.query(
    `UPDATE whatsapp_conversacion
        SET calif_tipo = $2, calif_confianza = $3, calif_necesidad = $4, calif_razon = $5,
            calif_proximo = $6::date, calif_at = now(),
            calif_estado = CASE WHEN calif_estado IN ('confirmado', 'descartado') THEN calif_estado ELSE $7 END
      WHERE id = $1`,
    [conversacionId, cal.tipo, cal.confianza, cal.necesidad, cal.razon, cal.proximo || null, estado])
}

export async function mensajesParaCalificar(conversacionId, n = 20, cliente = pool) {
  const { rows } = await cliente.query(
    `SELECT direccion, cuerpo FROM (
        SELECT direccion, cuerpo, created_at FROM whatsapp_mensaje
         WHERE conversacion_id = $1 AND cuerpo IS NOT NULL AND cuerpo <> '[mensaje no de texto]'
         ORDER BY created_at DESC LIMIT $2) t
      ORDER BY created_at`, [conversacionId, n])
  return rows
}

export async function setProspectosModo(sesionId, modo) {
  await pool.query(`UPDATE whatsapp_sesion SET prospectos_modo = $2, updated_at = now() WHERE id = $1`, [sesionId, modo])
  limpiarCacheIA(`sesion:${sesionId}`)
}

/** Las conversaciones que la IA cree que son prospecto y esperan un sí o un no. */
export async function listarPorConfirmar(scope) {
  if (scope.rol !== 'Administrador' || !scope.usuarioId) return []
  const { rows } = await pool.query(
    `SELECT c.id, c.telefono, c.nombre_contacto, c.calif_tipo, c.calif_confianza, c.calif_necesidad,
            c.calif_razon, to_char(c.calif_proximo, 'YYYY-MM-DD') AS calif_proximo, c.calif_at,
            c.ultimo_mensaje_preview, c.ultimo_mensaje_at, s.id AS sesion_id, s.nombre AS sesion_nombre
       FROM whatsapp_conversacion c
       JOIN whatsapp_sesion s ON s.id = c.sesion_id
      WHERE c.calif_estado = 'por_confirmar' AND s.organizacion_id = $1 AND s.creado_por = $2 AND s.activo
      ORDER BY c.ultimo_mensaje_at DESC NULLS LAST
      LIMIT 200`, [scope.organizacionId, scope.usuarioId])
  return rows
}

/** «Es prospecto»: crea la persona con lo que dijo la IA (o lo corregido). */
export async function confirmarProspecto({ conv, sesion, usuario, necesidad = null, proximo = null }, cliente = pool) {
  const r = await asegurarProspectoDesdeWhatsapp({
    sesion, conv, nombre: conv.nombre_contacto, telefono: conv.telefono,
    necesidad: necesidad || conv.calif_necesidad, razon: conv.calif_razon,
    // pg entrega la columna date como Date a medianoche local: se lee con los getters locales.
    proximo: proximo || diaDeFecha(conv.calif_proximo),
    motivo: `Confirmado como prospecto por ${usuario?.nombre || 'el equipo'} (sugerido por la IA desde WhatsApp)`, usuario,
  }, cliente)
  await cliente.query(`UPDATE whatsapp_conversacion SET calif_estado = 'confirmado' WHERE id = $1`, [conv.id])
  return r
}

/**
 * «No es prospecto»: la conversación queda descartada y el número va a la
 * lista de exclusión (no vuelve a aparecer). Si ya se había creado como
 * prospecto desde WhatsApp y nadie lo trabajó, se archiva (activo = false).
 */
export async function descartarProspecto({ organizacionId, conv = null, telefono, usuario, motivo = 'No es prospecto (contacto personal)' }, cliente = pool) {
  const digitos = String(telefono || conv?.telefono || '').replace(/\D/g, '')
  if (conv) await cliente.query(`UPDATE whatsapp_conversacion SET calif_estado = 'descartado' WHERE id = $1`, [conv.id])
  if (digitos.length >= 8) {
    await cliente.query(
      `INSERT INTO whatsapp_excluido (organizacion_id, telefono8, motivo, creado_por, creado_nombre)
       VALUES ($1::uuid, RIGHT($2, 8), $3, $4::uuid, $5)
       ON CONFLICT DO NOTHING`,
      [organizacionId || null, digitos, String(motivo).slice(0, 300), usuario?.usuarioId || null, usuario?.nombre || null])
  }
  return { excluido: digitos.length >= 8 }
}

/** Archiva prospectos (activo = false), con la razón en sus observaciones y su número excluido. */
export async function archivarProspectos({ organizacionId, personaIds = [], usuario, motivo = 'No es prospecto (contacto personal)' }, cliente = pool) {
  const ids = personaIds.filter((x) => /^[0-9a-f-]{36}$/i.test(String(x)))
  if (!ids.length) return { archivados: 0 }
  const { rows } = await cliente.query(
    `UPDATE persona SET activo = false, updated_at = now(),
            observaciones = CONCAT_WS(E'\n', NULLIF(observaciones, ''), $3::text)
      WHERE id = ANY($1::uuid[]) AND organizacion_id IS NOT DISTINCT FROM $2::uuid AND estado = 'prospecto' AND activo
      RETURNING id`,
    [ids, organizacionId || null, `[Archivado ${new Date().toLocaleDateString('es-CL', { timeZone: 'America/Santiago' })} por ${usuario?.nombre || 'el equipo'}] ${motivo}`])
  const { rows: tels } = await cliente.query(
    `SELECT DISTINCT telefono_norm FROM persona_telefono WHERE persona_id = ANY($1::uuid[])`, [rows.map((r) => r.id)])
  for (const t of tels) await descartarProspecto({ organizacionId, telefono: t.telefono_norm, usuario, motivo }, cliente)
  return { archivados: rows.length }
}

/**
 * Los prospectos que creó el WhatsApp sin que nadie los trabajara (sin notas,
 * sin acciones, sin cambios de estado, sin «qué necesita»), con su
 * conversación: son los candidatos a revisar con la IA.
 */
export async function prospectosWhatsappSinGestion(organizacionId, cliente = pool) {
  const { rows } = await cliente.query(
    `SELECT p.id, TRIM(CONCAT_WS(' ', p.nombre, p.apellidos)) AS nombre, p.created_at,
            (SELECT pt.telefono_norm FROM persona_telefono pt WHERE pt.persona_id = p.id ORDER BY pt.principal DESC NULLS LAST LIMIT 1) AS telefono,
            (SELECT c.id FROM whatsapp_conversacion c JOIN whatsapp_sesion s ON s.id = c.sesion_id
              WHERE s.organizacion_id IS NOT DISTINCT FROM $1::uuid
                AND RIGHT(REGEXP_REPLACE(COALESCE(c.telefono, ''), '\\D', '', 'g'), 8) =
                    RIGHT(REGEXP_REPLACE(COALESCE((SELECT pt.telefono_norm FROM persona_telefono pt WHERE pt.persona_id = p.id LIMIT 1), ''), '\\D', '', 'g'), 8)
              ORDER BY c.ultimo_mensaje_at DESC NULLS LAST LIMIT 1) AS conversacion_id
       FROM persona p
      WHERE p.activo AND p.estado = 'prospecto' AND p.origen = 'whatsapp'
        AND p.organizacion_id IS NOT DISTINCT FROM $1::uuid
        AND COALESCE(TRIM(p.necesidad), '') = ''
        AND NOT EXISTS (SELECT 1 FROM nota n WHERE n.persona_id = p.id)
        AND NOT EXISTS (SELECT 1 FROM persona_accion a WHERE a.persona_id = p.id)
        AND (SELECT count(*) FROM persona_estado_historial h WHERE h.persona_id = p.id) <= 1
      ORDER BY p.created_at DESC
      LIMIT 300`, [organizacionId || null])
  return rows
}

// QUÉ BUSCA EL CLIENTE, EN SU FICHA · 05-10-2026
// La IA marca el servicio ([[SERVICIO: …]]) y se suma a «Qué necesita» de la
// persona con ese teléfono. Se agrega, no se pisa: lo que haya escrito alguien
// del equipo se conserva, y un servicio que ya está no se repite.
export async function anotarNecesidadDesdeWhatsapp({ sesion, telefono, servicios = [] }, cliente = pool) {
  const digitos = String(telefono || '').replace(/\D/g, '')
  const nuevos = servicios.map((s) => String(s || '').trim()).filter(Boolean)
  if (!sesion || digitos.length < 8 || !nuevos.length) return { anotado: false }
  const { rows: [p] } = await cliente.query(
    `SELECT p.id, p.necesidad FROM persona_telefono pt
       JOIN persona p ON p.id = pt.persona_id
      WHERE p.activo AND p.organizacion_id IS NOT DISTINCT FROM $1::uuid
        AND RIGHT(REGEXP_REPLACE(pt.telefono_norm, '\\D', '', 'g'), 8) = RIGHT($2, 8)
      LIMIT 1`,
    [sesion.organizacion_id, digitos])
  if (!p) return { anotado: false }
  const actual = String(p.necesidad || '').trim()
  const faltan = nuevos.filter((s) => !actual.toLowerCase().includes(s.toLowerCase()))
  if (!faltan.length) return { anotado: false, personaId: p.id }
  const texto = [actual, ...faltan].filter(Boolean).join(', ').slice(0, 500)
  await cliente.query('UPDATE persona SET necesidad = $2, updated_at = NOW() WHERE id = $1', [p.id, texto])
  return { anotado: true, personaId: p.id, necesidad: texto }
}

// ----------------------------------------------------------------
// LA VENTA QUEDA ESCRITA EN LA FICHA · 05-10-2026
// ----------------------------------------------------------------
// Lo que la IA consigue en el chat se guarda en el prospecto, para que el
// ejecutivo que llama no empiece de cero:
//   · datos para el contrato (nombre, RUT, correo), validados: un RUT con el
//     dígito malo o un correo sin @ no se guardan. Nunca se pisa lo que ya
//     estaba: el RUT solo si no tenía; el nombre solo si no tenía o era el de
//     WhatsApp (una palabra); el correo se agrega si no estaba.
//   · la etapa del embudo, SOLO HACIA ADELANTE y nunca a Ganado ni Perdido:
//     eso lo decide una persona.
//   · si se dio un precio, seguimiento para el día hábil siguiente a las 10,
//     para que aparezca en «A quién contactar» si el cliente no responde.
// El orden de las etapas vive en src/lib/embudoProspectos.js (08-12-2026).

const correoValido = (c) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(c || '').trim())

// El día hábil siguiente (lunes a viernes) a las 10:00 de Chile.
const proximoHabil = () => {
  let dia = hoyChile()
  do { dia = sumarDias(dia, 1) } while ([0, 6].includes(new Date(`${dia}T12:00:00Z`).getUTCDay()))
  return instanteChile(dia, 10, 0)
}

// LA FICHA DEL CASO · 05-10-2026
// El manual de creación de empresas pide entregarle al equipo una «ficha
// mínima»: actividad, stock, socios, representante, domicilio… La IA la va
// marcando con [[FICHA: …]] y acá queda UNA nota por persona que se completa
// con cada mensaje (no una nota por mensaje). Es lo que lee quien llama.
const TITULO_FICHA = '📋 Ficha de WhatsApp (asistente virtual)'
const ETIQUETAS_FICHA = {
  actividad: 'Actividad', venta: 'Cómo vende', stock: 'Stock', fabrica: 'Fabricación',
  domicilio: 'Domicilio', compatible: 'Domicilio compatible',
  socios: 'Socios', representante: 'Representante legal', requisitos: 'Requisitos',
  apto: 'Representante apto', compras: 'Compras del mes', ventas: 'Ventas del mes',
  trabajadores: 'Trabajadores', plan: 'Plan propuesto', servicios: 'Servicios',
  valor: 'Valor informado', pago: 'Medio de pago preferido', reunion: 'Reunión solicitada',
  pendientes: 'Pendientes',
}
const PIE_FICHA = 'Declarado por el cliente por WhatsApp, sin verificar.'

const leerFicha = (texto = '') => {
  const porEtiqueta = Object.fromEntries(Object.entries(ETIQUETAS_FICHA).map(([k, v]) => [v, k]))
  const out = {}
  for (const linea of String(texto).split('\n')) {
    const i = linea.indexOf(': ')
    if (i < 0) continue
    const clave = porEtiqueta[linea.slice(0, i).replace(/^[•\-\s]+/, '').trim()]
    if (clave) out[clave] = linea.slice(i + 2).trim()
  }
  return out
}
const escribirFicha = (ficha) => [
  TITULO_FICHA,
  ...Object.keys(ETIQUETAS_FICHA).filter((k) => ficha[k]).map((k) => `• ${ETIQUETAS_FICHA[k]}: ${ficha[k]}`),
  PIE_FICHA,
].join('\n')

async function guardarFicha(cliente, personaId, nueva) {
  const limpia = Object.fromEntries(Object.entries(nueva || {})
    .filter(([k, v]) => ETIQUETAS_FICHA[k] && String(v || '').trim())
    .map(([k, v]) => [k, String(v).trim().slice(0, 200)]))
  if (!Object.keys(limpia).length) return false
  const { rows: [previa] } = await cliente.query(
    `SELECT id, texto FROM nota WHERE persona_id = $1 AND es_ia AND texto LIKE $2
      ORDER BY created_at DESC LIMIT 1`, [personaId, `${TITULO_FICHA}%`])
  const unida = { ...leerFicha(previa?.texto), ...limpia }
  const texto = escribirFicha(unida)
  if (previa?.texto === texto) return false
  if (previa) {
    await cliente.query('UPDATE nota SET texto = $2, updated_at = NOW() WHERE id = $1', [previa.id, texto])
  } else {
    await cliente.query(
      `INSERT INTO nota (persona_id, texto, usuario_id, usuario_nombre, es_ia) VALUES ($1, $2, NULL, 'VSV AI', TRUE)`,
      [personaId, texto])
  }
  return true
}

export async function registrarVentaDesdeWhatsapp(
  { sesion, telefono, servicios = [], cotizado = false, datos = {}, ficha = {} }, cliente = pool) {
  const digitos = String(telefono || '').replace(/\D/g, '')
  if (!sesion || digitos.length < 8) return { personaId: null, cambios: [] }
  const { rows: [p] } = await cliente.query(
    `SELECT p.id, p.nombre, p.apellidos, p.rut_hash, p.estado, p.estado_comercial, p.proximo_contacto
       FROM persona_telefono pt JOIN persona p ON p.id = pt.persona_id
      WHERE p.activo AND p.organizacion_id IS NOT DISTINCT FROM $1::uuid
        AND RIGHT(REGEXP_REPLACE(pt.telefono_norm, '\\D', '', 'g'), 8) = RIGHT($2, 8)
      LIMIT 1`,
    [sesion.organizacion_id, digitos])
  if (!p) return { personaId: null, cambios: [] }
  const cambios = []

  if (servicios.length) {
    const r = await anotarNecesidadDesdeWhatsapp({ sesion, telefono: digitos, servicios }, cliente)
    if (r.anotado) cambios.push('necesidad')
  }

  // Nombre: el de WhatsApp suele ser una palabra («Felipe💻»). Uno completo lo reemplaza.
  const nombre = String(datos.nombre || '').replace(/\s+/g, ' ').trim()
  const actual = `${p.nombre || ''} ${p.apellidos || ''}`.trim()
  if (nombre.includes(' ') && nombre.length <= 100 && (!actual || !actual.includes(' '))) {
    await cliente.query('UPDATE persona SET nombre = $2, apellidos = NULL WHERE id = $1', [p.id, nombre])
    cambios.push('nombre')
  }

  if (datos.rut && !p.rut_hash && validateRut(datos.rut)) {
    const limpio = cleanRut(datos.rut)
    try {
      await cliente.query('SAVEPOINT rut_wa')
      await cliente.query('UPDATE persona SET rut_encrypted = $2, rut_hash = $3 WHERE id = $1',
        [p.id, encrypt(limpio), generateHash(limpio)])
      await cliente.query('RELEASE SAVEPOINT rut_wa')
      cambios.push('rut')
    } catch (e) {
      // Otro registro de la oficina ya tiene ese RUT: no se fuerza, lo resuelve una persona.
      await cliente.query('ROLLBACK TO SAVEPOINT rut_wa')
      if (e.code !== '23505') throw e
    }
  }

  if (datos.correo && correoValido(datos.correo)) {
    const correo = String(datos.correo).trim()
    const { rowCount } = await cliente.query(
      `INSERT INTO persona_correo (persona_id, correo, correo_norm, principal)
       SELECT $1::uuid, $2::text, LOWER($2::text), NOT EXISTS (SELECT 1 FROM persona_correo WHERE persona_id = $1::uuid)
        WHERE NOT EXISTS (SELECT 1 FROM persona_correo WHERE persona_id = $1::uuid AND correo_norm = LOWER($2::text))`,
      [p.id, correo])
    if (rowCount) cambios.push('correo')
  }

  if (await guardarFicha(cliente, p.id, ficha)) cambios.push('ficha')

  // Etapa: solo avanza, y solo para quien está en carrera.
  if (['prospecto', 'activo'].includes(p.estado)) {
    const conversando = servicios.length || Object.keys(datos).length || Object.keys(ficha).length
    // Etapas nuevas del 08-12-2026 (src/lib/embudoProspectos.js); los nombres
    // antiguos se leen como sus equivalentes. Ganado y Perdido no se tocan.
    const meta = cotizado ? 'Propuesta enviada' : (conversando ? 'Contactado' : null)
    if (meta && avanzaEtapa(p.estado_comercial, meta)) {
      await cliente.query('UPDATE persona SET estado_comercial = $2 WHERE id = $1', [p.id, meta])
      cambios.push('etapa')
    }
  }

  if (cotizado) {
    const cuando = proximoHabil()
    if (cuando && (!p.proximo_contacto || new Date(p.proximo_contacto) < cuando)) {
      await cliente.query('UPDATE persona SET proximo_contacto = $2 WHERE id = $1', [p.id, cuando.toISOString()])
      cambios.push('seguimiento')
    }
  }

  if (cambios.length) {
    await cliente.query('UPDATE persona SET fecha_ultimo_contacto = NOW(), updated_at = NOW() WHERE id = $1', [p.id])
  }
  return { personaId: p.id, cambios }
}

// LO QUE LA IA SABE DE QUIEN LE ESCRIBE · 05-10-2026
// Sin esto la IA le vendía contabilidad a un cliente que ya la tiene, o le
// volvía a pedir el correo a quien ya lo había dado. Se agrega al conocimiento
// de cada respuesta como «Este contacto».
export async function contextoContacto({ sesion, conv, telefono }, cliente = pool) {
  const lineas = ['## Este contacto']
  if (conv?.empresa_id) {
    const { rows: [e] } = await cliente.query('SELECT razon_social FROM empresa WHERE id = $1', [conv.empresa_id])
    lineas.push(`Es CLIENTE de la oficina${e?.razon_social ? ` (${e.razon_social})` : ''}. Atiéndelo; no le vendas lo que ya tiene.`)
    return lineas.join('\n')
  }
  const digitos = String(telefono || '').replace(/\D/g, '')
  if (!sesion || digitos.length < 8) {
    lineas.push('No se sabe su número: trátalo como un contacto nuevo.')
    return lineas.join('\n')
  }
  const { rows: [p] } = await cliente.query(
    `SELECT p.id, TRIM(CONCAT_WS(' ', p.nombre, p.apellidos)) AS nombre, p.estado, p.necesidad,
            p.estado_comercial, p.rut_hash IS NOT NULL AS tiene_rut,
            EXISTS (SELECT 1 FROM persona_correo pc WHERE pc.persona_id = p.id) AS tiene_correo,
            EXISTS (SELECT 1 FROM persona_empresa pe WHERE pe.persona_id = p.id) AS tiene_empresa
       FROM persona_telefono pt JOIN persona p ON p.id = pt.persona_id
      WHERE p.activo AND p.organizacion_id IS NOT DISTINCT FROM $1::uuid
        AND RIGHT(REGEXP_REPLACE(pt.telefono_norm, '\\D', '', 'g'), 8) = RIGHT($2, 8)
      LIMIT 1`,
    [sesion.organizacion_id, digitos])
  if (!p) { lineas.push('Contacto nuevo: todavía no está en el CRM.'); return lineas.join('\n') }
  if (p.estado === 'activo' || p.tiene_empresa) lineas.push('Es CLIENTE de la oficina. Atiéndelo; no le vendas lo que ya tiene.')
  else if (p.estado === 'perdido') lineas.push('Fue prospecto y no contrató. Volvió a escribir: trátalo con interés, sin reprocharle nada.')
  else lineas.push('Es PROSPECTO: todavía no contrata.')
  if (p.nombre) lineas.push(`Nombre: ${p.nombre}.`)
  if (p.necesidad) lineas.push(`Ya preguntó por: ${p.necesidad}.`)
  if (p.estado_comercial) lineas.push(`Etapa: ${p.estado_comercial}.`)
  const tiene = [p.tiene_rut && 'RUT', p.tiene_correo && 'correo'].filter(Boolean)
  if (tiene.length) lineas.push(`Ya tenemos su ${tiene.join(' y ')}: no se los vuelvas a pedir.`)
  // Lo que ya contó del diagnóstico: no se le vuelve a preguntar.
  const { rows: [nf] } = await cliente.query(
    `SELECT texto FROM nota WHERE persona_id = $1 AND es_ia AND texto LIKE $2 ORDER BY created_at DESC LIMIT 1`,
    [p.id, `${TITULO_FICHA}%`])
  const ficha = leerFicha(nf?.texto)
  if (Object.keys(ficha).length) {
    lineas.push('Lo que ya contó (no lo vuelvas a preguntar):')
    for (const [k, v] of Object.entries(ficha)) lineas.push(`- ${ETIQUETAS_FICHA[k]}: ${v}`)
  }
  return lineas.join('\n')
}

// Los últimos mensajes de la conversación, en orden, para dar contexto a quien llame.
export async function ultimosMensajes(conversacionId, n = 6) {
  const { rows } = await pool.query(
    `SELECT direccion, cuerpo FROM (
        SELECT direccion, cuerpo, "timestamp" FROM whatsapp_mensaje
         WHERE conversacion_id = $1 AND cuerpo IS NOT NULL
         ORDER BY "timestamp" DESC LIMIT $2) x
      ORDER BY "timestamp" ASC`,
    [conversacionId, n]
  )
  return rows
}

// ----------------------------------------------------------------
// Iniciar chats desde el CRM · 28-09-2026
// ----------------------------------------------------------------

// Normaliza a 56XXXXXXXXX (misma regla que src/lib/whatsapp.js).
export const numeroChileno = (texto) => {
  const d = String(texto ?? '').replace(/\D/g, '')
  if (d.length === 11 && d.startsWith('56')) return d
  if (d.length === 9) return `56${d}`
  if (d.length === 8) return `569${d}`
  return null
}

// La conversación de este número en esta sesión, venga como teléfono o como LID
// con el teléfono ya conocido. UNA persona = UNA conversación: sin esto, el chat
// que se abre desde el CRM (jid de teléfono) y la respuesta del cliente (que
// puede llegar como @lid) quedaban en dos conversaciones distintas.
export async function conversacionPorTelefono(sesionId, telefono, cliente = pool) {
  const tel = numeroChileno(telefono)
  if (!tel) return null
  const { rows } = await cliente.query(
    `SELECT * FROM whatsapp_conversacion
      WHERE sesion_id = $1
        AND (jid = $2 || '@s.whatsapp.net' OR right(regexp_replace(telefono, '\\D', '', 'g'), 9) = right($2, 9))
      ORDER BY ultimo_mensaje_at DESC NULLS LAST, created_at
      LIMIT 1`,
    [sesionId, tel]
  )
  return rows[0] || null
}

// A quién se le puede escribir: personas del CRM, empresas y representantes
// legales con un teléfono chileno válido. Se busca por nombre, empresa o número.
export async function buscarContactos(organizacionId, q = '', limite = 20) {
  const texto = String(q || '').trim()
  const digitos = texto.replace(/\D/g, '')
  const { rows } = await pool.query(
    `WITH c AS (
        SELECT 'persona' AS origen, p.id AS persona_id, pe.empresa_id,
               TRIM(CONCAT_WS(' ', p.nombre, p.apellidos)) AS nombre,
               e.razon_social AS empresa, pt.telefono_norm AS telefono
          FROM persona_telefono pt
          JOIN persona p ON p.id = pt.persona_id AND p.activo
          LEFT JOIN LATERAL (SELECT empresa_id FROM persona_empresa WHERE persona_id = p.id
                              ORDER BY principal DESC NULLS LAST LIMIT 1) pe ON true
          LEFT JOIN empresa e ON e.id = pe.empresa_id
         WHERE p.organizacion_id IS NOT DISTINCT FROM $1::uuid
        UNION ALL
        SELECT 'empresa', NULL, e.id, e.razon_social, e.razon_social,
               COALESCE(NULLIF(e.whatsapp, ''), e.telefono_corporativo)
          FROM empresa e
         WHERE e.organizacion_id IS NOT DISTINCT FROM $1::uuid AND e.activo
        UNION ALL
        SELECT 'representante', NULL, e.id, er.nombre, e.razon_social, er.telefono
          FROM empresa_representante er
          JOIN empresa e ON e.id = er.empresa_id AND e.activo
         WHERE e.organizacion_id IS NOT DISTINCT FROM $1::uuid
     )
     SELECT * FROM c
      WHERE telefono IS NOT NULL AND telefono ~ '[0-9]'
        AND ($2 = '' OR nombre ILIKE '%' || $4 || '%' OR empresa ILIKE '%' || $4 || '%'
             OR ($3 <> '' AND regexp_replace(telefono, '\\D', '', 'g') LIKE '%' || $3 || '%'))
      -- Primero quien tiene nombre, después quien es cliente (tiene empresa).
      -- Antes era «personas primero, por nombre», y un nombre vacío se ordena
      -- antes que la «A»: la lista abría con veinte filas en blanco, que eran
      -- prospectos importados con solo el teléfono. (05-10-2026)
      ORDER BY (COALESCE(TRIM(nombre), '') = ''), (empresa_id IS NULL), (origen = 'persona') DESC, nombre
      LIMIT 200`,
    // $4: el texto con los comodines de LIKE escapados, para que «50%» o «a_b»
    // se busquen como se escribieron.
    [organizacionId, texto, digitos.length >= 4 ? digitos : '', texto.replace(/[\\%_]/g, (c) => `\\${c}`)]
  )
  // Un mismo número puede venir de la persona y del representante: se muestra una vez.
  const vistos = new Set()
  const salida = []
  for (const r of rows) {
    const telefono = numeroChileno(r.telefono)
    if (!telefono || vistos.has(telefono)) continue
    vistos.add(telefono)
    salida.push({
      origen: r.origen, personaId: r.persona_id, empresaId: r.empresa_id,
      nombre: r.nombre, empresa: r.empresa, telefono,
    })
    if (salida.length >= limite) break
  }
  return salida
}

// Vincula a mano una conversación con un cliente (cuando el número no está en el
// CRM, o llegó como @lid sin teléfono). La empresa tiene que ser de la misma
// organización que el número de WhatsApp.
export async function vincularConversacion(conversacionId, empresaId) {
  const { rows } = await pool.query(
    `UPDATE whatsapp_conversacion c SET empresa_id = e.id, updated_at = now()
       FROM whatsapp_sesion s, empresa e
      WHERE c.id = $1 AND s.id = c.sesion_id AND e.id = $2
        AND e.organizacion_id IS NOT DISTINCT FROM s.organizacion_id
      RETURNING c.empresa_id, e.razon_social`,
    [conversacionId, empresaId || null]
  )
  return rows[0] || null
}

// ----------------------------------------------------------------
// Plantillas de WhatsApp (editables) · 28-09-2026
// ----------------------------------------------------------------
// Antes eran cuatro textos fijos en el código del panel. Ahora viven en la base
// y las edita el equipo. Marcas: {nombre} y {empresa}.
export const PLANTILLAS_INICIALES = [
  { nombre: 'Saludo inicial', contenido: 'Hola {nombre}, le saluda Simple Pyme. ¿En qué podemos ayudarle hoy?' },
  { nombre: 'Recordatorio F29', contenido: 'Hola {nombre}, le recordamos que la declaración F29 de {empresa} está pendiente. Quedamos atentos.' },
  { nombre: 'Cobranza', contenido: 'Hola {nombre}, tenemos un pago pendiente del servicio contable de {empresa}. ¿Nos confirma cuándo puede regularizarlo?' },
  { nombre: 'Solicitud de documentos', contenido: 'Hola {nombre}, necesitamos los documentos del mes de {empresa} para procesar la contabilidad. ¿Nos los puede enviar por aquí?' },
]

export async function listarPlantillas(organizacionId) {
  const leer = () => pool.query(
    `SELECT id, nombre, contenido, orden FROM whatsapp_plantilla
      WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid AND activo
      ORDER BY orden, nombre`, [organizacionId])
  let { rows } = await leer()
  // La primera vez se siembran las cuatro de siempre, para no empezar en blanco.
  const { rows: [{ n }] } = await pool.query(
    `SELECT COUNT(*)::int n FROM whatsapp_plantilla WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid`,
    [organizacionId])
  if (n === 0) {
    // Con candado y volviendo a contar adentro: dos pestañas abriendo el panel a
    // la vez sembraban las cuatro plantillas DOS veces. (02-10-2026)
    const cliente = await pool.connect()
    try {
      await cliente.query('BEGIN')
      await cliente.query(`SELECT pg_advisory_xact_lock(hashtext('wa_plantillas:' || COALESCE($1::text, '')))`, [organizacionId])
      const { rows: [{ n: otra }] } = await cliente.query(
        `SELECT COUNT(*)::int n FROM whatsapp_plantilla WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid`,
        [organizacionId])
      if (otra === 0) {
        for (const [i, p] of PLANTILLAS_INICIALES.entries()) {
          await cliente.query(
            `INSERT INTO whatsapp_plantilla (organizacion_id, nombre, contenido, orden) VALUES ($1, $2, $3, $4)`,
            [organizacionId, p.nombre, p.contenido, i])
        }
      }
      await cliente.query('COMMIT')
    } catch (e) {
      await cliente.query('ROLLBACK').catch(() => {})
      throw e
    } finally {
      cliente.release()
    }
    ;({ rows } = await leer())
  }
  return rows
}

export async function guardarPlantilla(organizacionId, { id = null, nombre, contenido }) {
  if (id) {
    const { rows } = await pool.query(
      `UPDATE whatsapp_plantilla SET nombre = $3, contenido = $4, updated_at = now()
        WHERE id = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid
        RETURNING id, nombre, contenido, orden`,
      [id, organizacionId, nombre, contenido])
    return rows[0] || null
  }
  const { rows } = await pool.query(
    `INSERT INTO whatsapp_plantilla (organizacion_id, nombre, contenido, orden)
     VALUES ($1, $2, $3, COALESCE((SELECT MAX(orden) + 1 FROM whatsapp_plantilla
                                   WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid), 0))
     RETURNING id, nombre, contenido, orden`,
    [organizacionId, nombre, contenido])
  return rows[0]
}

export async function borrarPlantilla(organizacionId, id) {
  // Se desactiva, no se borra: así no reaparecen las iniciales al quedar en cero.
  const { rowCount } = await pool.query(
    `UPDATE whatsapp_plantilla SET activo = false, updated_at = now()
      WHERE id = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid`,
    [id, organizacionId])
  return rowCount > 0
}

// ----------------------------------------------------------------
// Adjuntos (fotos, documentos, audios) · 28-09-2026
// ----------------------------------------------------------------
export async function guardarAdjunto({ mensajeId, conversacionId, tipo, nombre, mime, tamano, contenido = null, motivo = null }, cliente = pool) {
  const { rows } = await cliente.query(
    `INSERT INTO whatsapp_adjunto (mensaje_id, conversacion_id, tipo, nombre, mime, tamano, contenido, motivo_sin_archivo)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [mensajeId, conversacionId, tipo, nombre ? String(nombre).slice(0, 255) : null,
     mime ? String(mime).slice(0, 120) : null, tamano || (contenido ? contenido.length : null),
     contenido, contenido ? null : (motivo || 'No se pudo guardar el archivo.')]
  )
  return rows[0].id
}

// Cuánto ocupan ya los archivos de WhatsApp, para no llenar la base.
export async function bytesAdjuntos() {
  const { rows } = await pool.query(`SELECT COALESCE(SUM(length(contenido)), 0)::bigint AS b FROM whatsapp_adjunto`)
  return Number(rows[0].b) || 0
}

// El archivo, con la conversación a la que pertenece (para verificar acceso).
export async function obtenerAdjunto(id) {
  const { rows } = await pool.query(
    `SELECT id, conversacion_id, nombre, mime, tamano, contenido, motivo_sin_archivo
       FROM whatsapp_adjunto WHERE id = $1`, [id])
  return rows[0] || null
}

// ----------------------------------------------------------------
// SALUD DE LA SESIÓN · 16-12-2026
// ----------------------------------------------------------------
// Del 1 al 16-12-2026 «mati personal» figuraba conectado y no guardó ni un
// mensaje entrante (antes, 100 a 180 por día): nadie se enteró en dos semanas.

/** Un mensaje nuestro o del contacto, para que Baileys 7 lo reenvíe si el otro lado no pudo descifrarlo. */
export async function mensajeParaReenvio(waMessageId, fromMe) {
  if (!waMessageId) return null
  const { rows: [m] } = await pool.query(
    `SELECT cuerpo, tipo FROM whatsapp_mensaje WHERE wa_message_id = $1 AND direccion = $2 LIMIT 1`,
    [waMessageId, fromMe ? 'out' : 'in'])
  return m && m.tipo === 'text' && m.cuerpo ? m.cuerpo : null
}

/** Cuándo entró el último mensaje y cuántos en los 7 días anteriores a eso. */
export async function actividadEntrante(sesionId) {
  const { rows: [a] } = await pool.query(
    `SELECT max(m.created_at) AS ultimo,
            count(*) FILTER (WHERE m.created_at > now() - interval '8 days' AND m.created_at < now() - interval '1 day')::int AS semana
       FROM whatsapp_mensaje m JOIN whatsapp_conversacion c ON c.id = m.conversacion_id
      WHERE c.sesion_id = $1 AND m.direccion = 'in' AND m.created_at > now() - interval '30 days'`, [sesionId])
  return { ultimo: a?.ultimo || null, semana: a?.semana || 0 }
}
