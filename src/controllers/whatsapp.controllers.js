import * as bot from '../services/whatsapp/whatsappBot.js'
import * as repo from '../services/whatsapp/whatsappRepo.js'
import { pool } from '../database/db.js'
import { ES_UUID } from '../middleware/uuid.middleware.js'

// ---------------------------------------------------------------------------
// ¿DE QUIÉN ES ESTE NÚMERO?
// ---------------------------------------------------------------------------
// La conversación de WhatsApp guarda el teléfono, no el cliente. Se cruza con
// la agenda del CRM por el número para poder decir «este chat es de Fulano», y
// así el ticket que se abra desde el chat nace ligado a él.
//
// Se comparan los ÚLTIMOS 8 DÍGITOS y no el número completo: los dos lados
// guardan 56XXXXXXXXX, pero basta que alguien haya escrito uno con +56, con un
// 9 de más o con espacios para que la comparación exacta falle. Ocho dígitos
// son el número chileno sin prefijo ni código de país: suficiente para
// identificar y corto para tolerar cómo esté escrito.
const clienteDelTelefono = async (telefono, org) => {
  const digitos = String(telefono || '').replace(/\D/g, '')
  if (digitos.length < 8) return { personaId: null, personaNombre: null, personaEstado: null, empresaId: null }
  try {
    const { rows } = await pool.query(
      `SELECT p.id, TRIM(CONCAT_WS(' ', p.nombre, p.apellidos)) AS nombre, p.estado,
              (SELECT pe.empresa_id FROM persona_empresa pe WHERE pe.persona_id = p.id LIMIT 1) AS empresa_id
         FROM persona_telefono pt
         JOIN persona p ON p.id = pt.persona_id
        WHERE p.activo AND p.organizacion_id IS NOT DISTINCT FROM $2::uuid
          AND RIGHT(REGEXP_REPLACE(pt.telefono_norm, '\\D', '', 'g'), 8) = RIGHT($1, 8)
        LIMIT 1`,
      [digitos, org || null])
    if (!rows.length) return { personaId: null, personaNombre: null, personaEstado: null, empresaId: null }
    return { personaId: rows[0].id, personaNombre: rows[0].nombre || null, personaEstado: rows[0].estado || null, empresaId: rows[0].empresa_id || null }
  } catch (e) {
    // Que no se pueda identificar al cliente no debe dejar sin chat a nadie.
    console.warn('⚠️ No se pudo cruzar el teléfono con el CRM:', e.message)
    return { personaId: null, personaNombre: null, personaEstado: null, empresaId: null }
  }
}

// ----------------------------------------------------------------
// Helpers de autorización
// ----------------------------------------------------------------

// Resuelve el alcance del usuario y verifica que pueda tocar esa sesión.
// Devuelve la sesión, o null si no tiene permiso (el controlador corta con 403/404).
async function sesionAutorizada(req, res, sesionId) {
  const scope = await repo.resolverScope(req.user)
  const ok = await repo.puedeAcceder(scope, sesionId)
  if (!ok) {
    res.status(403).json({ message: 'No tienes acceso a esta sesión de WhatsApp.' })
    return null
  }
  return { scope, sesion: await repo.obtenerSesion(sesionId) }
}

// Igual, pero partiendo de una conversación (verifica la sesión dueña).
async function conversacionAutorizada(req, res, conversacionId) {
  const conv = await repo.obtenerConversacion(conversacionId)
  if (!conv) {
    res.status(404).json({ message: 'Conversación no encontrada.' })
    return null
  }
  const scope = await repo.resolverScope(req.user)
  const ok = await repo.puedeAcceder(scope, conv.sesion_id)
  if (!ok) {
    res.status(403).json({ message: 'No tienes acceso a esta conversación.' })
    return null
  }
  return { scope, conv }
}

// ----------------------------------------------------------------
// Sesiones
// ----------------------------------------------------------------

// GET /api/whatsapp/sesiones → las que el usuario puede ver
export const getSesiones = async (req, res) => {
  try {
    const scope = await repo.resolverScope(req.user)
    const sesiones = await repo.listarSesiones(scope)
    // Mezcla el estado guardado con el runtime (el QR solo vive en memoria).
    res.json(
      sesiones.map((s) => ({
        id: s.id,
        nombre: s.nombre,
        telefono: s.telefono,
        empresaId: s.empresa_id,
        empresaNombre: s.empresa_nombre,
        autoIa: s.auto_ia,
        ...bot.estadoDe(s.id),
      }))
    )
  } catch (e) {
    // El detalle va al registro del servidor, no al navegador: puede traer
    // el texto de un error de la base.
    console.error('❌ [WhatsApp] No se pudieron listar las sesiones.', e.message)
    res.status(500).json({ message: 'No se pudieron listar las sesiones.' })
  }
}

// POST /api/whatsapp/sesiones → crear (solo Administrador)
export const crearSesion = async (req, res) => {
  try {
    if (req.user.rol !== 'Administrador') {
      return res.status(403).json({ message: 'Solo un Administrador puede crear sesiones.' })
    }
    const { nombre, empresaId = null } = req.body || {}
    if (typeof nombre !== 'string' || !nombre.trim()) {
      return res.status(400).json({ message: 'El nombre de la sesión es obligatorio.' })
    }
    // LA EMPRESA TIENE QUE SER DE TU ORGANIZACIÓN · 02-10-2026
    // Se guardaba cualquier id: un número de WhatsApp quedaba asignado a una
    // empresa de otra firma, y el Cliente de ESA empresa pasaba a ver —y a
    // contestar— los chats de esta organización (puedeAcceder lo deja entrar
    // por empresa). Un id mal formado, además, reventaba con un 500.
    if (empresaId) {
      if (!ES_UUID.test(String(empresaId))) return res.status(400).json({ message: 'La empresa indicada no es válida.' })
      const { rows } = await pool.query(
        'SELECT 1 FROM empresa WHERE id = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid',
        [empresaId, req.user.organizacionId || null])
      if (!rows.length) return res.status(404).json({ message: 'Esa empresa no existe en tu organización.' })
    }
    const sesion = await repo.crearSesion({
      organizacionId: req.user.organizacionId,
      empresaId: empresaId || null,
      nombre: nombre.trim(),
      creadoPor: req.user.usuarioId,
    })
    res.status(201).json(sesion)
  } catch (e) {
    // El índice único impide dos sesiones activas para la misma empresa.
    if (e.code === '23505') {
      return res.status(409).json({ message: 'Esa empresa ya tiene una sesión de WhatsApp activa.' })
    }
    // El detalle va al registro del servidor, no al navegador: puede traer
    // el texto de un error de la base.
    console.error('❌ [WhatsApp] No se pudo crear la sesión.', e.message)
    res.status(500).json({ message: 'No se pudo crear la sesión.' })
  }
}

// GET /api/whatsapp/sesiones/:id/estado
export const getEstado = async (req, res) => {
  const auth = await sesionAutorizada(req, res, req.params.id)
  if (!auth) return
  res.json({ ...bot.estadoDe(req.params.id), autoIa: auth.sesion?.auto_ia })
}

// POST /api/whatsapp/sesiones/:id/iniciar → arranca y genera el QR
export const iniciar = async (req, res) => {
  const auth = await sesionAutorizada(req, res, req.params.id)
  if (!auth) return
  // Una sesión ELIMINADA (baja lógica) se conserva por su historial, pero no
  // se vuelve a conectar: «Conectar» sobre ella levantaba el bot otra vez con
  // un número que la oficina ya había dado de baja. (02-10-2026)
  if (auth.sesion && auth.sesion.activo === false) {
    return res.status(409).json({ message: 'Esa sesión fue eliminada. Crea una nueva para volver a conectar ese número.' })
  }
  try {
    res.json(await bot.iniciar(req.params.id))
  } catch (e) {
    // El detalle va al registro del servidor, no al navegador: puede traer
    // el texto de un error de la base.
    console.error('❌ [WhatsApp] No se pudo iniciar la sesión.', e.message)
    res.status(500).json({ message: 'No se pudo iniciar la sesión.' })
  }
}

// POST /api/whatsapp/sesiones/:id/cerrar → desvincula el teléfono
export const cerrar = async (req, res) => {
  const auth = await sesionAutorizada(req, res, req.params.id)
  if (!auth) return
  await bot.cerrar(req.params.id)
  res.json({ ok: true })
}

// DELETE /api/whatsapp/sesiones/:id → baja lógica (solo Administrador)
export const eliminarSesion = async (req, res) => {
  if (req.user.rol !== 'Administrador') {
    return res.status(403).json({ message: 'Solo un Administrador puede eliminar sesiones.' })
  }
  const auth = await sesionAutorizada(req, res, req.params.id)
  if (!auth) return
  await bot.cerrar(req.params.id)
  await repo.desactivarSesion(req.params.id)
  res.json({ ok: true })
}

// PATCH /api/whatsapp/sesiones/:id/auto → toggle IA de la sesión
export const setAutoSesion = async (req, res) => {
  const auth = await sesionAutorizada(req, res, req.params.id)
  if (!auth) return
  // Solo un booleano: con `!!`, el texto "false" encendía la IA.
  if (typeof req.body?.activo !== 'boolean') return res.status(400).json({ message: 'Indica activo: true o false.' })
  const valor = await repo.setAutoIaSesion(req.params.id, req.body.activo)
  res.json({ autoIa: valor })
}

// ----------------------------------------------------------------
// Conversaciones y mensajes
// ----------------------------------------------------------------

// El teléfono que se puede mostrar. En un contacto `@lid` cuyo número real no
// se conoce, la columna guarda los dígitos del LID: mostrarlos hacía creer que
// ese era el número del cliente.
const telefonoVisible = (c) => {
  const jid = String(c?.jid || '')
  if (jid.endsWith('@lid') && c.telefono === jid.split('@')[0]) return null
  return c?.telefono || null
}

// GET /api/whatsapp/sesiones/:id/conversaciones
export const getConversaciones = async (req, res) => {
  const auth = await sesionAutorizada(req, res, req.params.id)
  if (!auth) return
  const convs = await repo.listarConversaciones(req.params.id)
  res.json(
    convs.map((c) => ({
      id: c.id,
      nombre: c.nombre_contacto || telefonoVisible(c) || 'Contacto de WhatsApp',
      telefono: telefonoVisible(c) || 'número no informado',
      noLeidos: c.no_leidos,
      autoIa: c.auto_ia,
      empresaNombre: c.empresa_nombre,
      ultimoMensaje: c.ultimo_mensaje_preview,
      ultimoMensajeAt: c.ultimo_mensaje_at,
    }))
  )
}

// GET /api/whatsapp/conversaciones/:convId/mensajes
export const getMensajes = async (req, res) => {
  const auth = await conversacionAutorizada(req, res, req.params.convId)
  if (!auth) return
  // `?antes=<ISO>` trae la página anterior: el chat mostraba los últimos 200
  // y no había forma de llegar a lo de más atrás.
  const antes = req.query.antes && !Number.isNaN(new Date(req.query.antes).getTime()) ? req.query.antes : null
  const mensajes = await repo.listarMensajes(req.params.convId, 200, antes)
  // La pantalla pregunta cada 3 segundos con el chat abierto. Marcar leído en
  // cada pregunta era un UPDATE cada 3 s por persona aunque no hubiera nada
  // nuevo: solo se escribe si de verdad hay mensajes sin leer.
  if (Number(auth.conv.no_leidos) > 0) await repo.marcarLeido(req.params.convId)
  // Quién es este número en el CRM. Va acá para que el ticket que se abra desde
  // el chat nazca ligado al cliente: antes el panel mandaba `detalle.personaId`
  // y esa propiedad NUNCA venía en la respuesta, así que el vínculo se perdía
  // siempre y había que buscar el cliente a mano después.
  const tel = telefonoVisible(auth.conv)
  const cliente = tel
    ? await clienteDelTelefono(tel, req.user?.organizacionId)
    : { personaId: null, personaNombre: null, personaEstado: null, empresaId: null }
  res.json({
    id: auth.conv.id,
    nombre: auth.conv.nombre_contacto || tel || 'Contacto de WhatsApp',
    telefono: tel || 'número no informado',
    autoIa: auth.conv.auto_ia,
    personaId: cliente.personaId,
    personaNombre: cliente.personaNombre,
    // prospecto | activo | inactivo | perdido: el encabezado del chat dice qué es.
    personaEstado: cliente.personaEstado,
    empresaId: auth.conv.empresa_id || cliente.empresaId,
    // Para mostrar en el encabezado del chat a qué cliente está ligado, o
    // ofrecer «Vincular a cliente» si no lo está.
    empresaNombre: (auth.conv.empresa_id || cliente.empresaId)
      ? (await pool.query('SELECT razon_social FROM empresa WHERE id = $1',
          [auth.conv.empresa_id || cliente.empresaId]).catch(() => ({ rows: [] }))).rows[0]?.razon_social || null
      : null,
    mensajes: mensajes.map((m) => ({
      id: m.id,
      direccion: m.direccion,
      cuerpo: m.cuerpo,
      estado: m.estado,
      esIa: m.es_ia,
      timestamp: m.timestamp,
      adjunto: m.adjunto_id ? {
        id: m.adjunto_id, tipo: m.adjunto_tipo, nombre: m.adjunto_nombre, mime: m.adjunto_mime,
        tamano: m.adjunto_tamano, disponible: m.adjunto_disponible, motivo: m.adjunto_motivo,
      } : null,
    })),
  })
}

// POST /api/whatsapp/conversaciones/:convId/mensajes → enviar manual
export const enviarMensaje = async (req, res) => {
  const auth = await conversacionAutorizada(req, res, req.params.convId)
  if (!auth) return
  const { texto } = req.body || {}
  if (typeof texto !== 'string' || !texto.trim()) {
    return res.status(400).json({ message: 'El mensaje está vacío.' })
  }
  // WhatsApp no acepta mensajes de más de ~65.000 caracteres: el envío fallaba
  // con un error del protocolo que no decía nada.
  if (texto.length > MAX_MENSAJE) return res.status(400).json({ message: 'El mensaje es demasiado largo.' })
  try {
    await bot.enviarTexto(auth.conv.sesion_id, auth.conv, texto.trim(), {
      enviadoPor: req.user.usuarioId,
    })
    res.json({ ok: true })
  } catch (e) {
    res.status(400).json({ message: e.message })
  }
}

// ---------------------------------------------------------------------------
// INICIAR UN CHAT DESDE EL CRM · 28-09-2026
// ---------------------------------------------------------------------------
// Hasta hoy el panel solo podía contestar: para escribirle primero a un cliente
// había que tomar el teléfono. Ahora se busca al contacto en el CRM (personas,
// empresas, representantes) o se escribe el número, y se manda el primer mensaje.

// La agenda completa y las plantillas de la oficina no son para un usuario
// Cliente: él solo ve el chat de su propia empresa.
const MAX_MENSAJE = 4096

const soloEquipo = (req, res) => {
  if (req.user?.rol === 'Cliente') {
    res.status(403).json({ message: 'No tienes acceso a esta función.' })
    return false
  }
  return true
}

// GET /api/whatsapp/contactos?q=
export const buscarContactos = async (req, res) => {
  if (!soloEquipo(req, res)) return
  try {
    const contactos = await repo.buscarContactos(req.user?.organizacionId || null, req.query.q || '')
    res.json(contactos)
  } catch (e) {
    console.error('[WA] Error buscando contactos:', e.message)
    res.status(500).json({ message: 'No se pudo buscar contactos.' })
  }
}

// POST /api/whatsapp/sesiones/:id/conversaciones  { telefono, nombre, empresaId, texto }
export const iniciarConversacion = async (req, res) => {
  if (!soloEquipo(req, res)) return
  const auth = await sesionAutorizada(req, res, req.params.id)
  if (!auth) return
  const { telefono, nombre, empresaId, texto } = req.body || {}
  const tel = repo.numeroChileno(telefono)
  if (!tel) return res.status(400).json({ message: 'El número no es válido. Usa un número chileno, por ejemplo 9 1234 5678.' })
  if (typeof texto !== 'string' || !texto.trim()) return res.status(400).json({ message: 'Escribe el primer mensaje.' })
  if (texto.length > MAX_MENSAJE) return res.status(400).json({ message: 'El mensaje es demasiado largo.' })
  if (empresaId && !ES_UUID.test(String(empresaId))) return res.status(400).json({ message: 'La empresa indicada no es válida.' })
  try {
    const existe = await bot.existeEnWhatsapp(req.params.id, tel)
    if (!existe) return res.status(400).json({ message: `El +${tel} no tiene WhatsApp.` })

    let conv = await repo.conversacionPorTelefono(req.params.id, tel)
    const nueva = !conv
    if (!conv) conv = await repo.obtenerOCrearConversacion(req.params.id, `${tel}@s.whatsapp.net`, nombre || null, tel)
    // Un chat que abre una persona lo sigue una persona: si el cliente contesta,
    // la IA no se mete en medio. Se puede encender después desde el chat.
    if (nueva) await repo.setAutoIaConversacion(conv.id, false)
    if (empresaId && !conv.empresa_id) {
      const v = await repo.vincularConversacion(conv.id, empresaId)
      if (v) conv.empresa_id = v.empresa_id
    }
    await bot.enviarTexto(req.params.id, conv, texto.trim(), { enviadoPor: req.user.usuarioId })
    res.json({ id: conv.id, nueva })
  } catch (e) {
    res.status(400).json({ message: e.message })
  }
}

// PATCH /api/whatsapp/conversaciones/:convId/cliente  { empresaId }
export const vincularCliente = async (req, res) => {
  const auth = await conversacionAutorizada(req, res, req.params.convId)
  if (!auth) return
  if (!ES_UUID.test(String(req.body?.empresaId || ''))) {
    return res.status(404).json({ message: 'La empresa no existe en tu organización.' })
  }
  const v = await repo.vincularConversacion(req.params.convId, req.body.empresaId)
  if (!v) return res.status(404).json({ message: 'La empresa no existe en tu organización.' })
  res.json({ empresaId: v.empresa_id, empresaNombre: v.razon_social })
}

// Plantillas · GET/POST /api/whatsapp/plantillas · PUT/DELETE /api/whatsapp/plantillas/:id
export const listarPlantillas = async (req, res) => {
  // Guardar y borrar ya eran «solo equipo»; LEERLAS no: un Cliente veía las
  // plantillas internas de la oficina (03-10-2026).
  if (!soloEquipo(req, res)) return
  try { res.json(await repo.listarPlantillas(req.user?.organizacionId || null)) }
  catch (e) { res.status(500).json({ message: 'No se pudieron cargar las plantillas.' }) }
}
export const guardarPlantilla = async (req, res) => {
  if (!soloEquipo(req, res)) return
  const nombre = String(req.body?.nombre || '').trim()
  const contenido = String(req.body?.contenido || '').trim()
  if (!nombre || !contenido) return res.status(400).json({ message: 'La plantilla necesita nombre y texto.' })
  if (nombre.length > 120) return res.status(400).json({ message: 'El nombre es demasiado largo.' })
  if (contenido.length > MAX_MENSAJE) return res.status(400).json({ message: 'El texto de la plantilla es demasiado largo.' })
  const p = await repo.guardarPlantilla(req.user?.organizacionId || null, { id: req.params.id || null, nombre, contenido })
  if (!p) return res.status(404).json({ message: 'La plantilla no existe.' })
  res.json(p)
}
export const borrarPlantilla = async (req, res) => {
  if (!soloEquipo(req, res)) return
  const ok = await repo.borrarPlantilla(req.user?.organizacionId || null, req.params.id)
  if (!ok) return res.status(404).json({ message: 'La plantilla no existe.' })
  res.json({ ok: true })
}

// GET /api/whatsapp/adjuntos/:id → el archivo (foto, documento, audio)
// Se verifica el acceso por la conversación dueña, igual que los mensajes.
export const descargarAdjunto = async (req, res) => {
  const a = await repo.obtenerAdjunto(req.params.id)
  if (!a) return res.status(404).json({ message: 'Archivo no encontrado.' })
  const auth = await conversacionAutorizada(req, res, a.conversacion_id)
  if (!auth) return
  if (!a.contenido) return res.status(410).json({ message: a.motivo_sin_archivo || 'El archivo no se guardó.' })
  const nombre = String(a.nombre || 'archivo').replace(/[^\w.\- ]/g, '_')
  res.setHeader('Content-Type', a.mime || 'application/octet-stream')
  res.setHeader('Content-Disposition', `inline; filename="${nombre}"`)
  // Nunca ejecutar lo que manda un desconocido como si fuera de nuestra página.
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; media-src 'self'; sandbox")
  res.send(a.contenido)
}

// PATCH /api/whatsapp/conversaciones/:convId/auto → toggle IA del chat
export const setAutoConversacion = async (req, res) => {
  const auth = await conversacionAutorizada(req, res, req.params.convId)
  if (!auth) return
  if (typeof req.body?.activo !== 'boolean') return res.status(400).json({ message: 'Indica activo: true o false.' })
  const valor = await repo.setAutoIaConversacion(req.params.convId, req.body.activo)
  res.json({ autoIa: valor })
}

// ---------------------------------------------------------------------------
// EL CONOCIMIENTO DE LA IA · 24-09-2026
// ---------------------------------------------------------------------------
// Hasta hoy no había forma de editar lo que sabe el bot sin tocar
// src/services/whatsapp/conocimiento.js y desplegar. Las tablas existían y el
// motor las leía; faltaba todo el lado de escritura.
//
// La organización sale SIEMPRE de req.user, nunca del cuerpo del pedido: si
// viniera del navegador, cualquiera podría escribir el conocimiento del bot de
// otra oficina mandando otro id.
// ---------------------------------------------------------------------------

const SECCIONES_MAX = 60
const CONTENIDO_MAX = 4000

// GET /api/whatsapp/conocimiento
export const listarConocimiento = async (req, res) => {
  // Un sesionId mal formado reventaba la consulta con un 500.
  if (req.query.sesionId && !ES_UUID.test(String(req.query.sesionId))) return res.json({ conocimiento: [] })
  // El conocimiento de un número es de su dueño, igual que sus chats.
  if (req.query.sesionId && !(await repo.puedeAcceder(await repo.resolverScope(req.user), req.query.sesionId))) {
    return res.json({ conocimiento: [] })
  }
  const filas = await repo.listarConocimiento(req.user.organizacionId, req.query.sesionId || null)
  res.json({ conocimiento: filas })
}

// POST /api/whatsapp/conocimiento
export const crearConocimiento = async (req, res) => {
  const { seccion, titulo, contenido, orden, sesionId } = req.body || {}

  if ([seccion, titulo, contenido].some(v => v !== undefined && v !== null && typeof v !== 'string')) {
    return res.status(400).json({ message: 'Sección, título y contenido tienen que ser texto.' })
  }
  if (!seccion?.trim()) return res.status(400).json({ message: 'La sección es obligatoria.' })
  if (!contenido?.trim()) return res.status(400).json({ message: 'El contenido es obligatorio.' })
  if (seccion.length > SECCIONES_MAX) {
    return res.status(400).json({ message: `La sección no puede pasar de ${SECCIONES_MAX} caracteres.` })
  }
  // El título no tenía control y la columna admite 255: uno más largo, o un
  // sesionId que no es UUID, llegaban a Postgres y respondían 500.
  if (titulo && String(titulo).length > 255) {
    return res.status(400).json({ message: 'El título no puede pasar de 255 caracteres.' })
  }
  if (sesionId && !ES_UUID.test(String(sesionId))) {
    return res.status(404).json({ message: 'La sesión no existe.' })
  }
  // El conocimiento se manda COMPLETO a la IA en cada consulta: un texto
  // enorme se paga en cada mensaje y puede desplazar al historial.
  if (contenido.length > CONTENIDO_MAX) {
    return res.status(400).json({
      message: `El contenido no puede pasar de ${CONTENIDO_MAX} caracteres: se envía entero a la IA en cada mensaje.`,
    })
  }

  // Un sesionId ajeno —de otra organización, o de otro usuario de la misma—
  // convertiría el conocimiento en ajeno. Cada número es de su dueño.
  if (sesionId && !(await repo.puedeAcceder(await repo.resolverScope(req.user), sesionId))) {
    return res.status(404).json({ message: 'La sesión no existe.' })
  }

  const fila = await repo.crearConocimiento(req.user.organizacionId, {
    seccion: seccion.trim(),
    titulo: titulo?.trim() || null,
    contenido: contenido.trim(),
    orden,
    sesionId,
  })
  res.status(201).json({ conocimiento: fila })
}

// PATCH /api/whatsapp/conocimiento/:id
export const editarConocimiento = async (req, res) => {
  const { contenido, seccion } = req.body || {}
  if (contenido !== undefined && !String(contenido).trim()) {
    return res.status(400).json({ message: 'El contenido no puede quedar vacío.' })
  }
  if (contenido !== undefined && String(contenido).length > CONTENIDO_MAX) {
    return res.status(400).json({ message: `El contenido no puede pasar de ${CONTENIDO_MAX} caracteres.` })
  }
  if (seccion !== undefined && !String(seccion).trim()) {
    return res.status(400).json({ message: 'La sección no puede quedar vacía.' })
  }

  const fila = await repo.editarConocimiento(req.user.organizacionId, req.params.id, req.body || {})
  // null = no existe, o es de otra organización. Las dos cosas son 404: decir
  // «no autorizado» ya confirmaría que el id existe en otra parte.
  if (!fila) return res.status(404).json({ message: 'Ese conocimiento no existe.' })
  res.json({ conocimiento: fila })
}

// DELETE /api/whatsapp/conocimiento/:id
export const borrarConocimiento = async (req, res) => {
  const borrado = await repo.borrarConocimiento(req.user.organizacionId, req.params.id)
  if (!borrado) return res.status(404).json({ message: 'Ese conocimiento no existe.' })
  res.json({ ok: true })
}

// GET /api/whatsapp/ia-config
export const obtenerIaConfig = async (req, res) => {
  const cfg = await repo.obtenerIaConfig(req.user.organizacionId)
  res.json({ config: cfg })
}

// PUT /api/whatsapp/ia-config
export const guardarIaConfig = async (req, res) => {
  const { instrucciones, modelo, activo } = req.body || {}

  if (instrucciones !== undefined && String(instrucciones).length > CONTENIDO_MAX) {
    return res.status(400).json({
      message: `Las instrucciones no pueden pasar de ${CONTENIDO_MAX} caracteres.`,
    })
  }
  // El modelo va tal cual al proveedor: un valor inventado hace que la IA
  // falle en cada mensaje, y el error solo se ve en el log del servidor.
  if (modelo !== undefined && modelo !== null && !/^[a-z0-9.-]{3,60}$/i.test(String(modelo))) {
    return res.status(400).json({ message: 'El nombre del modelo no es válido.' })
  }

  const cfg = await repo.guardarIaConfig(req.user.organizacionId, { instrucciones, modelo, activo })
  res.json({ config: cfg })
}
