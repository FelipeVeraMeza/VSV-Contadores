// ===============================================================
// Repositorio de WhatsApp: todo el acceso a la BD vive aquí.
// El motor (whatsappBot) y los controladores no escriben SQL.
// ===============================================================
import { pool } from '../../database/db.js'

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
    return { rol: 'Administrador', organizacionId: user.organizacionId, empresaId: null }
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
//   Administrador -> cualquier sesión de SU organización
//   Cliente       -> solo la sesión de SU empresa
export async function puedeAcceder(scope, sesionId) {
  const s = await obtenerSesion(sesionId)
  if (!s) return false
  if (scope.rol === 'Administrador') return s.organizacion_id === scope.organizacionId
  return !!scope.empresaId && s.empresa_id === scope.empresaId
}

// ----------------------------------------------------------------
// Sesiones
// ----------------------------------------------------------------

export async function listarSesiones(scope) {
  if (scope.rol === 'Administrador') {
    const { rows } = await pool.query(
      `SELECT s.*, e.razon_social AS empresa_nombre
         FROM whatsapp_sesion s
         LEFT JOIN empresa e ON e.id = s.empresa_id
        WHERE s.organizacion_id = $1 AND s.activo = true
        ORDER BY s.created_at`,
      [scope.organizacionId]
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

export async function listarMensajes(conversacionId, limite = 200) {
  const { rows } = await pool.query(
    `SELECT id, direccion, cuerpo, estado, es_ia, "timestamp"
       FROM whatsapp_mensaje
      WHERE conversacion_id = $1
      ORDER BY "timestamp" DESC
      LIMIT $2`,
    [conversacionId, limite]
  )
  return rows.reverse() // cronológico para pintar el chat
}

// El historial de la IA se reconstruye desde los mensajes guardados: así
// sobrevive a reinicios y no hay que mantener otra copia en memoria.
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
