// ===============================================================
// GESTOR MULTI-SESIÓN DE WHATSAPP — Baileys.
// Mantiene N sockets en paralelo (uno por whatsapp_sesion) y persiste
// conversaciones, mensajes y credenciales en Postgres.
//
// Este módulo solo maneja el "runtime" (sockets + QR en memoria); todo lo que
// deba sobrevivir a un reinicio vive en la BD vía whatsappRepo.
// ===============================================================
import makeWASocket, {
  DisconnectReason,
  fetchLatestBaileysVersion,
  downloadMediaMessage,
} from '@whiskeysockets/baileys'
import { Boom } from '@hapi/boom'
import pino from 'pino'
import QRCode from 'qrcode'

import { usePostgresAuthState, limpiarCredenciales } from './authStatePg.js'
import { responder, iaDisponible, construirConocimiento, extraerTraspaso, extraerFicha, motivoDeReunion, MODELO_POR_DEFECTO } from './ia.js'
import { notificarA } from '../../utils/notificaciones.js'
import * as repo from './whatsappRepo.js'
import { calificarSiCorresponde, prospectoPorVenta } from './calificacion.js'
import { avisarRespuesta } from '../prospectos/seguimiento.js'
import { mediaDe } from './media.js'
import { graficasPara, leerGrafica, cuerpoDeGrafica, dioPrecio } from './graficas.js'
import { datosDePago, montoDe, medioElegido, HUELLA_DEL_MEDIO, HUELLAS_DE_PAGO, COMPROBANTE_RECIBIDO, PIDE_CORREO, mensajeEnlace } from './cierre.js'
import { cotizar, itemsDeMarca } from './tarifario.js'
import { crearEnlace } from '../flow/pagosFlow.js'
import { flowConfigurado } from '../flow/flowApi.js'
import { horasLibresDe, reservar, proximaReunionPorTelefono, ErrorAgenda } from '../agenda/agendaVentas.js'
import { opcionesParaChat, textoAgendaParaIA, etiquetaHorario } from '../../lib/agendaVentas.js'
import { enlaceSala } from '../../utils/salaPublica.js'
import { gruposPagados, mensajePagoRecibido, notaClienteNuevo, motivoTareaPago } from '../../lib/ventaPagada.js'
import { clienteDesdePago } from './ventaPagada.js'
import { FRONTEND_URL } from '../../../config.js'

const SIN_TEXTO = 'Por ahora solo puedo leer mensajes de texto. ¿Me lo puedes escribir?'
const SIN_AUDIO = 'Por ahora no puedo escuchar audios. ¿Me lo puedes escribir?'
// Una foto o un documento la IA no los puede leer, pero sí puede avisar que
// llegaron y dejar la tarea para que alguien los revise.
const ARCHIVO_RECIBIDO = 'Recibido, gracias. Se lo paso al equipo para que lo revise.'

// Límites de lo que se guarda en la base (ver 2026-09-28_whatsapp_adjuntos.sql).
const TOPE_ARCHIVO = 10 * 1024 * 1024
const TOPE_TOTAL = 300 * 1024 * 1024
const REINICIADO = 'Listo, empecemos de nuevo.'
// Cuando la IA no responde (proveedor caído, 503 por saturación, sin cuota).
// No menciona «IA» ni «sistema»: para el cliente es una persona que no pudo
// contestar en el momento, y alguien del equipo ve el chat en el panel.
const IA_CAIDA = 'Disculpa, no puedo responderte en este momento. Le pido a alguien del equipo que te contacte.'
// Tono tú desde el 05-10-2026 (manual de creación de empresas). La venta
// cruzada al cerrar una creación: se ofrece una vez y el cliente decide.
const OFERTA_CONTABILIDAD = 'Si quieres, también podemos llevarte la contabilidad desde el primer mes. Te cuento los planes cuando quieras.'
// UNA PAUSA ANTES DE RESPONDER · 06-10-2026
// Pedido de Mati: «la IA responde muy rápido, dale 2 o 3 segundos». Gemini
// contesta en 1 a 2 s y la respuesta llegaba casi encima del mensaje del
// cliente. Se espera lo que falte para que, desde que llegó el mensaje, pasen
// entre 2 y 3 segundos (al azar, para que no sea siempre igual). Si la IA ya
// tardó más, no se agrega nada.
const PAUSA_MIN_MS = 2_000
const PAUSA_MAX_MS = 3_000
export const esperaParaResponder = (transcurridoMs, azar = Math.random()) =>
  Math.max(0, Math.round(PAUSA_MIN_MS + azar * (PAUSA_MAX_MS - PAUSA_MIN_MS) - transcurridoMs))

// Códigos de estado de WhatsApp (proto.WebMessageInfo.Status) → nuestra columna
// whatsapp_mensaje.estado. PLAYED (5, audio escuchado) lo tratamos como leído.
const ESTADO_POR_STATUS = {
  0: 'error',
  1: 'pendiente',
  2: 'enviado',
  3: 'entregado',
  4: 'leido',
  5: 'leido',
}

// sesionId -> { sock, estado, qr, error, arrancando }
const runtime = new Map()

// `${sesionId}:${jid}` -> Promise (serializa las respuestas por contacto)
const colas = new Map()

// conversacionId -> { cotizacion, desde }: se pidió el correo para crear el
// enlace de Flow y se espera la respuesta. En memoria a propósito: si el
// servidor se reinicia en ese minuto, el cliente vuelve a pedir el enlace.
const esperandoCorreo = new Map()

function rt(sesionId) {
  if (!runtime.has(sesionId)) {
    runtime.set(sesionId, { sock: null, estado: 'desconectado', qr: null, error: null, arrancando: false })
  }
  return runtime.get(sesionId)
}

// Cambia el estado en memoria y lo refleja en la BD (para que el panel lo vea
// aunque el socket viva en otro proceso).
async function setEstado(sesionId, estado, telefono = null) {
  rt(sesionId).estado = estado
  try {
    await repo.actualizarEstadoSesion(sesionId, estado, telefono)
  } catch (e) {
    console.error('[WA] No se pudo guardar el estado:', e.message)
  }
}

function encolar(clave, tarea) {
  const previa = colas.get(clave) ?? Promise.resolve()
  const actual = previa
    .then(tarea)
    .catch((err) => console.error(`[WA] Error atendiendo ${clave}:`, err?.message || err))
  colas.set(clave, actual)
  actual.then(() => {
    if (colas.get(clave) === actual) colas.delete(clave)
  })
}

function textoDe(msg) {
  const m = msg.message
  if (!m) return null
  return m.conversation ?? m.extendedTextMessage?.text ?? null
}

// EL NÚMERO DE VERDAD DETRÁS DE UN LID · 28-09-2026
//
// Desde Baileys 7 muchos contactos llegan como `260047401709813@lid`: un
// identificador interno de WhatsApp, no un teléfono. El panel mostraba esos
// dígitos como si fueran el número, y el cruce con el CRM (por los últimos 9
// dígitos) nunca encontraba al cliente. WhatsApp manda el número real aparte,
// en `remoteJidAlt`; si no viene, se le pregunta al mapa LID→teléfono de la
// sesión. Si ninguno lo sabe, se devuelve null: mejor sin número que con uno
// falso.
async function telefonoReal(sock, msg, jid) {
  if (!jid?.endsWith('@lid')) return null
  const soloNumero = (j) => (j || '').split('@')[0].split(':')[0] || null
  const alt = msg?.key?.remoteJidAlt
  if (alt && alt.endsWith('@s.whatsapp.net')) return soloNumero(alt)
  try {
    const pn = await sock?.signalRepository?.lidMapping?.getPNForLID(jid)
    if (pn) return soloNumero(pn)
  } catch { /* sin mapa: queda sin número */ }
  return null
}

// Mensajes de sistema que no son de nadie: reacciones, avisos de cifrado,
// ediciones, borrados. Antes cada uno abría una conversación vacía en el panel
// —la que se veía con el LID y sin mensajes—.
function esMensajeDeSistema(msg) {
  const m = msg.message
  if (!m) return true
  const claves = Object.keys(m).filter((k) => k !== 'messageContextInfo')
  return Boolean(m.protocolMessage || m.reactionMessage) ||
    (claves.length === 1 && claves[0] === 'senderKeyDistributionMessage')
}

// La IA le dijo al cliente que alguien lo va a contactar: se crea la tarea de
// llamada y se avisa a quien administra el número. Nunca tumba la conversación.
async function pasarAPersona(sesion, conv, motivo, detalle = null) {
  try {
    const ultimos = await repo.ultimosMensajes(conv.id)
    const t = await repo.crearTareaDeTraspaso({ sesion, conv, motivo, ultimos, detalle })
    if (t.creada && t.responsableId) {
      await notificarA([t.responsableId], {
        actor: { nombre: 'WhatsApp', organizacionId: sesion.organizacion_id },
        tipo: 'tarea_asignada', titulo: t.titulo,
        descripcion: 'La IA le dijo al cliente que alguien del equipo lo contactaría.',
        prioridad: 'alta', entidad: 'tarea', entidadId: t.tareaId,
        organizacionId: sesion.organizacion_id,
      })
    }
    console.log(`📞 [WA:${String(sesion.id).slice(0, 8)}] Traspaso a persona: ${motivo} (${t.creada ? 'tarea creada' : 'ya había una abierta'})`)
  } catch (e) {
    console.error('[WA] No se pudo crear la tarea de traspaso:', e.message)
  }
}

// ----------------------------------------------------------------
// AGENDA DE VENTAS · 16-12-2026 (ver src/lib/agendaVentas.js)
// ----------------------------------------------------------------
// Quien atiende las reuniones del chat es el dueño del número (creado_por):
// es su agenda la que se mira y a su nombre queda la reunión.

/** El bloque «AGENDA DE REUNIONES» que lee la IA, y las horas que contiene. */
async function agendaParaIA(sesion, telefono) {
  if (!sesion?.creado_por) return { texto: '', opciones: [] }
  const ya = await proximaReunionPorTelefono(sesion.organizacion_id, telefono).catch(() => null)
  if (ya) {
    const dia = new Date(ya.iniciaAt).toLocaleDateString('en-CA', { timeZone: 'America/Santiago' })
    const hora = new Date(ya.iniciaAt).toLocaleTimeString('es-CL', { timeZone: 'America/Santiago', hour: '2-digit', minute: '2-digit', hour12: false })
    return { texto: `AGENDA DE REUNIONES: este contacto YA tiene una reunión agendada el ${etiquetaHorario({ dia, hora })}. No agendes otra; si quiere cambiarla, pasa el caso.`, opciones: [] }
  }
  const opciones = opcionesParaChat(await horasLibresDe(sesion.creado_por), 3)
  return { texto: textoAgendaParaIA(opciones), opciones }
}

// El enlace es el de la sala de Simple Pyme (utils/salaPublica.js): ahí ve la
// hora, la agrega al calendario, la cambia y entra al video. Sin secreto en el
// servidor, el del servidor de video.
const CONFIRMACION_REUNION = (cuando, enlace, duracionMin = 15, esSala = true) =>
  `Listo, quedó agendada tu reunión por videollamada para el ${cuando} (${duracionMin} minutos). ${esSala ? 'Desde este enlace entras a esa hora, en el celular o el computador, y ahí mismo puedes cambiar la hora si te complica' : 'A esa hora entra desde este enlace, en el celular o el computador'}: ${enlace}\nSi tienes cualquier duda, escríbeme por acá.`

/**
 * La IA dejó [[AGENDAR: …]]: se crea la reunión en Octopus (con el prospecto,
 * si se puede) y se le manda la confirmación con el enlace. Si la hora se
 * ocupó o no vale, se le ofrecen otras; si algo falla, lo coordina una persona.
 * Nunca lanza.
 */
async function agendarDesdeChat({ sesion, sesionId, conv, nombre, telUtil, agendar, servicios = [] }) {
  try {
    const p = await prospectoPorVenta({ sesion, conv, nombre, telefono: telUtil, servicios }).catch(() => ({}))
    const quien = nombre || (telUtil ? `+${telUtil}` : 'contacto de WhatsApp')
    const r = await reservar({
      organizacionId: sesion.organizacion_id, anfitrionId: sesion.creado_por, personaId: p?.personaId || null,
      dia: agendar.dia, hora: agendar.hora,
      // Después del pago la IA agenda la de INICIO (motivo «reunión de inicio»).
      titulo: /inicio/i.test(agendar.motivo) ? `Reunión de inicio · ${quien}` : `Videollamada · ${servicios[0] || 'WhatsApp'} · ${quien}`,
      descripcion: [`Agendada por la IA del WhatsApp «${sesion.nombre || 'de la oficina'}».`, `Motivo: ${agendar.motivo}`,
        telUtil ? `Teléfono: +${telUtil}` : null].filter(Boolean).join('\n'),
    })
    const sala = enlaceSala(r.reunion.id)
    await enviarTexto(sesionId, conv, CONFIRMACION_REUNION(r.cuando, sala || r.enlace, r.reunion.duracionMin, !!sala), { esIA: true })
    if (telUtil) {
      await repo.registrarVentaDesdeWhatsapp({ sesion, telefono: telUtil, ficha: { reunion: `${r.cuando}: ${agendar.motivo}` } }).catch(() => {})
    }
    console.log(`📅 [WA:${String(sesionId).slice(0, 8)}] Reunión de venta agendada: ${r.cuando}`)
  } catch (e) {
    if (e instanceof ErrorAgenda) {
      const otras = opcionesParaChat(await horasLibresDe(sesion.creado_por).catch(() => []), 3)
      if (otras.length) {
        const lista = otras.map((o) => etiquetaHorario(o))
        const texto = `Esa hora ya no está disponible. Tengo libre ${lista.slice(0, -1).join(', ')}${lista.length > 1 ? ' o ' : ''}${lista.at(-1)}. ¿Te acomoda alguna?`
        await enviarTexto(sesionId, conv, texto, { esIA: true }).catch(() => {})
        return
      }
    } else {
      console.error('[WA] No se pudo agendar la reunión:', e.message)
    }
    await enviarTexto(sesionId, conv, 'No pude dejar agendada la reunión en este momento. Alguien del equipo te escribe para confirmar la hora.', { esIA: true }).catch(() => {})
    await pasarAPersona(sesion, conv, `reunión: agendarla a mano (pidió ${agendar.dia} ${agendar.hora}; ${agendar.motivo})`)
  }
}

// ----------------------------------------------------------------
// VIGILANCIA DE SALUD · 16-12-2026
// ----------------------------------------------------------------
// Del 1 al 16-12-2026 el WhatsApp figuró «conectado» y no guardó ningún
// entrante: nadie se enteró en dos semanas. Cada 30 minutos se revisa cada
// sesión conectada y, si algo no cuadra, se avisa a su dueño (una vez al día):
//   · llegan mensajes que no se pueden descifrar y ninguno sí, o
//   · un día hábil sin entrantes en un número que la semana anterior tuvo 20+.
const CADA_MS = 30 * 60_000
let vigilancia = null
export function vigilarSalud() {
  if (vigilancia) return
  vigilancia = setInterval(() => { revisarSalud().catch((e) => console.error('[WA] Vigilancia:', e.message)) }, CADA_MS)
  vigilancia.unref?.()
}

export async function revisarSalud(ahora = Date.now()) {
  for (const [sesionId, r] of runtime) {
    if (r.estado !== 'conectado' || !r.conectadoDesde || ahora - r.conectadoDesde < 2 * 3600_000) continue
    if (r.avisoSaludAt && ahora - r.avisoSaludAt < 24 * 3600_000) continue
    const act = await repo.actividadEntrante(sesionId)
    const ultimo = act.ultimo ? new Date(act.ultimo).getTime() : 0
    const sinDescifrar = (r.fallosDescifrado || 0) >= 3 && ultimo < r.conectadoDesde
    const habil = ![0, 6].includes(new Date(ahora).getDay())
    const mudo = habil && act.semana >= 20 && ahora - ultimo > 24 * 3600_000
    if (!sinDescifrar && !mudo) continue
    r.avisoSaludAt = ahora
    const sesion = await repo.obtenerSesion(sesionId)
    const motivo = sinDescifrar
      ? `llegan mensajes que no se pueden descifrar (${r.fallosDescifrado}) y ninguno se guardó`
      : `no entra ningún mensaje hace más de 24 horas (la semana pasada entraron ${act.semana})`
    console.error(`🚨 [WA:${sesionId.slice(0, 8)}] «${sesion?.nombre || ''}» figura conectado pero ${motivo}.`)
    if (sesion?.creado_por) {
      await notificarA([sesion.creado_por], {
        actor: { nombre: 'WhatsApp', organizacionId: sesion.organizacion_id },
        tipo: 'whatsapp', titulo: `El WhatsApp «${sesion.nombre}» no está recibiendo mensajes`,
        descripcion: `Figura conectado, pero ${motivo}. Desconéctalo en Comunicaciones → WhatsApp y vuelve a escanear el QR.`,
        prioridad: 'alta', entidad: 'whatsapp_sesion', entidadId: sesionId, organizacionId: sesion.organizacion_id,
      }).catch(() => {})
    }
  }
}

// Guarda el mensaje con archivo y, si corresponde, el archivo mismo. Devuelve
// la fila del mensaje (null si ya estaba: mismo wa_message_id).
async function guardarConArchivo(r, conv, msg, media, direccion) {
  const cuerpo = media.texto
    ? media.texto
    : `[${media.etiqueta}${media.tipo === 'documento' ? `: ${media.nombre}` : ''}]`
  const fila = await repo.guardarMensaje({
    conversacionId: conv.id, direccion, cuerpo, tipo: media.tipo, waMessageId: msg.key.id,
  })
  if (!fila || media.tipo === 'sticker') return fila

  let contenido = null
  let motivo = null
  try {
    if (!media.guardar) motivo = 'Los videos no se guardan: pídelo por correo si hace falta.'
    else if (media.tamano > TOPE_ARCHIVO) motivo = 'El archivo pesa más de 10 MB: pídelo por correo.'
    else if (await repo.bytesAdjuntos() > TOPE_TOTAL) motivo = 'Se llenó el espacio para archivos de WhatsApp: avisa al administrador.'
    else {
      contenido = await downloadMediaMessage(msg, 'buffer', {}, {
        logger: pino({ level: 'silent' }), reuploadRequest: r.sock?.updateMediaMessage,
      })
      if (contenido.length > TOPE_ARCHIVO) { contenido = null; motivo = 'El archivo pesa más de 10 MB: pídelo por correo.' }
    }
  } catch (e) {
    contenido = null
    motivo = 'No se pudo descargar el archivo desde WhatsApp.'
    console.error('[WA] No se pudo descargar un archivo:', e.message)
  }
  try {
    await repo.guardarAdjunto({
      mensajeId: fila.id, conversacionId: conv.id, tipo: media.tipo,
      nombre: media.nombre, mime: media.mime, tamano: media.tamano || null, contenido, motivo,
    })
  } catch (e) {
    console.error('[WA] No se pudo guardar el archivo:', e.message)
  }
  return fila
}

function esConversacion(jid) {
  if (!jid) return false
  // Grupos, estados y canales: el bot es de atención uno a uno.
  return !/@(g\.us|newsletter|broadcast)$/.test(jid) && jid !== 'status@broadcast'
}

// ----------------------------------------------------------------
// API pública
// ----------------------------------------------------------------

export function estadoDe(sesionId) {
  const r = rt(sesionId)
  return {
    sesionId,
    estado: r.estado,
    qr: r.estado === 'qr' ? r.qr : null,
    iaDisponible: iaDisponible(),
    error: r.error,
    // Salud (16-12-2026): un «conectado» que no recibe nada no es conectado.
    salud: { fallosDescifrado: r.fallosDescifrado || 0, ultimoFallo: r.ultimoFallo || null, ultimoEntranteAt: r.ultimoEntranteAt || null },
  }
}

export async function enviarTexto(sesionId, conversacion, texto, { esIA = false, enviadoPor = null } = {}) {
  const r = rt(sesionId)
  if (!r.sock || r.estado !== 'conectado') {
    throw new Error('Esta sesión de WhatsApp no está conectada.')
  }
  const res = await r.sock.sendMessage(conversacion.jid, { text: texto })
  await repo.guardarMensaje({
    conversacionId: conversacion.id,
    direccion: 'out',
    cuerpo: texto,
    waMessageId: res?.key?.id ?? null,
    estado: 'enviado',
    esIA,
    enviadoPor,
  })
  return true
}

// Un archivo suelto (la factura en PDF, desde Cobranza) · 21-12-2026.
export async function enviarDocumento(sesionId, conversacion, { contenido, nombre, mime = 'application/pdf' }, { enviadoPor = null } = {}) {
  const r = rt(sesionId)
  if (!r.sock || r.estado !== 'conectado') throw new Error('Esta sesión de WhatsApp no está conectada.')
  const res = await r.sock.sendMessage(conversacion.jid, { document: contenido, fileName: nombre, mimetype: mime })
  const fila = await repo.guardarMensaje({
    conversacionId: conversacion.id, direccion: 'out', cuerpo: `[Documento: ${nombre}]`, tipo: 'documento',
    waMessageId: res?.key?.id ?? null, estado: 'enviado', enviadoPor,
  })
  if (fila) {
    await repo.guardarAdjunto({
      mensajeId: fila.id, conversacionId: conversacion.id, tipo: 'documento', nombre, mime, tamano: contenido.length, contenido, motivo: null,
    }).catch((e) => console.error('[WA] No se pudo guardar el documento en el chat:', e.message))
  }
  return true
}

// SE DESCONECTÓ · 21-12-2026. Nadie se enteraba: la oficina creía estar mandando
// y no salía nada. Aviso a su dueño, con lo que tiene que hacer.
async function avisarDesconexion(sesionId, motivo) {
  try {
    const sesion = await repo.obtenerSesion(sesionId)
    if (!sesion?.creado_por) return
    await notificarA([sesion.creado_por], {
      actor: { nombre: 'WhatsApp', organizacionId: sesion.organizacion_id },
      tipo: 'whatsapp', titulo: `Se desconectó el WhatsApp «${sesion.nombre}»`,
      descripcion: `${motivo} Mientras tanto no sale ni entra ningún mensaje. Conéctalo en Comunicaciones → WhatsApp.`,
      prioridad: 'critica', entidad: 'whatsapp_sesion', entidadId: sesionId, organizacionId: sesion.organizacion_id,
    })
  } catch (e) { console.error('[WA] No se pudo avisar la desconexión:', e.message) }
}

// La gráfica de un servicio (ver graficas.js). Queda en el chat del panel como
// imagen con su archivo, igual que una que mande una persona. Una sola vez por
// conversación: si ya está, no se repite.
async function enviarGrafica(sesionId, conversacion, clave) {
  const cuerpo = cuerpoDeGrafica(clave)
  if (await repo.yaSeEnvio(conversacion.id, cuerpo)) return false
  const r = rt(sesionId)
  if (!r.sock || r.estado !== 'conectado') return false
  const imagen = await leerGrafica(clave)
  const res = await r.sock.sendMessage(conversacion.jid, { image: imagen, mimetype: 'image/png' })
  const fila = await repo.guardarMensaje({
    conversacionId: conversacion.id, direccion: 'out', cuerpo, tipo: 'imagen',
    waMessageId: res?.key?.id ?? null, estado: 'enviado', esIA: true,
  })
  if (fila) {
    await repo.guardarAdjunto({
      mensajeId: fila.id, conversacionId: conversacion.id, tipo: 'imagen',
      nombre: `${clave}.png`, mime: 'image/png', tamano: imagen.length, contenido: imagen, motivo: null,
    }).catch((e) => console.error('[WA] No se pudo guardar la gráfica en el chat:', e.message))
  }
  return true
}

// EL ENLACE DE PAGO PERSONALIZADO DE UNA VENTA DEL CHAT · 06-10-2026
// Crea en Flow el cobro por el total que calculó el tarifario y lo manda con el
// detalle. Si Flow falla, ofrece la transferencia y avisa al equipo (C31).
async function enviarEnlacePersonalizado({ sesion, sesionId, conv, telUtil, correo, cotizacion }) {
  try {
    const contacto = await repo.contactoDePago({ sesion, telefono: telUtil }).catch(() => null)
    const r = await crearEnlace({
      organizacionId: sesion.organizacion_id, origen: 'whatsapp', conversacionId: conv.id,
      personaId: contacto?.personaId || null, asunto: `${cotizacion.asunto} · WhatsApp`,
      monto: cotizacion.total, email: correo,
      detalle: { items: cotizacion.lineas.map((l) => ({ codigo: l.codigo, cantidad: l.cantidad })) },
    })
    await enviarTexto(sesionId, conv, mensajeEnlace(r.enlace, cotizacion), { esIA: true })
    return true
  } catch (e) {
    console.error('[WA] No se pudo crear el enlace de Flow:', e.message)
    const monto = `$${Math.round(cotizacion.total).toLocaleString('es-CL')}`
    await enviarTexto(sesionId, conv, `No pude generar el enlace de pago en este momento. Si te sirve, puedes pagar por transferencia:\n\n${datosDePago('transferencia', monto)}`, { esIA: true }).catch(() => {})
    await pasarAPersona(sesion, conv, 'no se pudo crear el enlace de pago de Flow: enviarlo a mano')
    return true
  }
}

/**
 * Flow confirmó el pago de una venta del chat (la llama /api/flow/confirmacion).
 * PAGÓ → CLIENTE · 16-12-2026 (src/lib/ventaPagada.js):
 *   1. la persona pasa a cliente en el CRM (siempre, con la IA encendida o no);
 *   2. al cliente le llega qué sigue con lo que compró y 3 horas para la
 *      videollamada de inicio —solo con la IA encendida en el número y en el
 *      chat: con la IA apagada lo atiende una persona (C39)—;
 *   3. SIEMPRE queda la tarea al equipo con lo que hay que hacer.
 */
export async function avisarPagoRecibido(pago) {
  const conv = await repo.obtenerConversacion(pago.conversacion_id)
  if (!conv) return
  const sesion = await repo.obtenerSesion(conv.sesion_id)
  if (!sesion) return
  const grupos = gruposPagados(pago.detalle?.items)
  const tel = conv.telefono && !String(conv.jid || '').endsWith('@lid') ? String(conv.telefono).replace(/\D/g, '') : null

  // 1. Pasa a cliente. Si por alguna razón no estaba en el CRM, entra ahora.
  try {
    let personaId = pago.persona_id || null
    if (!personaId && tel) {
      personaId = (await repo.asegurarProspectoDesdeWhatsapp({
        sesion, conv, nombre: conv.nombre_contacto || null, telefono: tel, motivo: 'Pagó por Flow desde WhatsApp',
      })).personaId || null
    }
    const r = await clienteDesdePago({ personaId, pago, grupos })
    if (r.convertido) console.log(`🎉 [WA:${String(sesion.id).slice(0, 8)}] Pagó por Flow: pasa a cliente.`)
  } catch (e) {
    console.error('[WA] No se pudo pasar a cliente después del pago:', e.message)
  }

  // 2. El aviso al cliente, con lo que sigue y la reunión de inicio.
  if (sesion.auto_ia && conv.auto_ia && rt(sesion.id).estado === 'conectado') {
    let opciones = []
    try {
      const ya = tel ? await proximaReunionPorTelefono(sesion.organizacion_id, tel) : null
      if (!ya && sesion.creado_por) {
        opciones = opcionesParaChat(await horasLibresDe(sesion.creado_por), 3).map((o) => ({ ...o, etiqueta: etiquetaHorario(o) }))
      }
    } catch { /* sin agenda: se le dice que lo coordinamos */ }
    const texto = mensajePagoRecibido({
      monto: pago.monto, grupos, opciones,
      enlaceAgendar: `${String(process.env.FRONTEND_URL || FRONTEND_URL).replace(/\/+$/, '')}/agendar`,
    })
    await enviarTexto(sesion.id, conv, texto, { esIA: true })
      .catch((e) => console.error('[WA] No se pudo avisar el pago:', e.message))
  }

  // 3. La tarea al equipo, con lo que hay que hacer servicio por servicio.
  await pasarAPersona(sesion, conv, motivoTareaPago({ monto: pago.monto, grupos }),
    notaClienteNuevo({ monto: pago.monto, asunto: pago.asunto, orden: pago.commerce_order, grupos }))
}

// ¿Este número tiene WhatsApp? Devuelve el jid con que WhatsApp lo conoce, o
// null. Se pregunta ANTES de abrir un chat desde el CRM: escribirle a un número
// sin WhatsApp deja un mensaje que nunca llega y nadie se entera.
export async function existeEnWhatsapp(sesionId, telefono) {
  const r = rt(sesionId)
  if (!r.sock || r.estado !== 'conectado') throw new Error('Esta sesión de WhatsApp no está conectada.')
  const [res] = await r.sock.onWhatsApp(`${telefono}@s.whatsapp.net`)
  return res?.exists ? res.jid : null
}

export async function cerrar(sesionId) {
  const r = rt(sesionId)
  r.cierreAMano = Boolean(r.sock)
  try {
    await r.sock?.logout()
  } catch {
    /* si ya está caído, da igual */
  }
  r.sock = null
  r.qr = null
  await setEstado(sesionId, 'desconectado')
}

// Arranca la sesión. Responde al instante: el socket levanta en segundo plano
// y el QR/estado se consultan aparte. Idempotente si ya hay socket vivo, pero
// reintenta si quedó trabada sin socket.
export async function iniciar(sesionId) {
  const r = rt(sesionId)
  if (r.estado === 'conectado' && r.sock) return estadoDe(sesionId)
  if ((r.estado === 'conectando' || r.estado === 'qr') && r.sock) return estadoDe(sesionId)

  r.qr = null
  r.error = null
  await setEstado(sesionId, 'conectando')
  arrancarSocket(sesionId) // sin await
  return estadoDe(sesionId)
}

// ----------------------------------------------------------------
// Motor
// ----------------------------------------------------------------

async function arrancarSocket(sesionId) {
  const r = rt(sesionId)
  if (r.arrancando) return
  r.arrancando = true

  try {
    const { state, saveCreds } = await usePostgresAuthState(sesionId)
    const { version } = await fetchLatestBaileysVersion()

    const sock = makeWASocket({
      version,
      auth: state,
      logger: pino({ level: 'silent' }),
      browser: ['VSV Contadores', 'Chrome', '1.0.0'],
      // Si el bot se marca en línea, el teléfono deja de notificar al dueño.
      markOnlineOnConnect: false,
      // BAILEYS 7 · 16-12-2026. Cuando el otro teléfono no pudo descifrar un
      // mensaje nuestro (o el nuestro uno suyo) pide reenviarlo: sin esto el
      // reenvío no tiene de dónde sacar el texto y el mensaje se pierde.
      getMessage: async (key) => {
        const texto = await repo.mensajeParaReenvio(key?.id, !!key?.fromMe).catch(() => null)
        return texto ? { conversation: texto } : undefined
      },
    })
    r.sock = sock

    // Nunca una promesa suelta: una escritura que fallaba acá terminó en
    // «UNHANDLED REJECTION» y apagó todo el servidor (caída del 05-10-2026).
    sock.ev.on('creds.update', () => {
      Promise.resolve(saveCreds()).catch((e) => console.error('[WA] No se pudieron guardar las credenciales:', e.message))
    })

    sock.ev.on('connection.update', async ({ connection, lastDisconnect, qr }) => {
      if (qr) {
        try {
          r.qr = await QRCode.toDataURL(qr)
          await setEstado(sesionId, 'qr')
          console.log(`📱 [WA:${sesionId.slice(0, 8)}] QR generado, esperando escaneo…`)
        } catch (e) {
          console.error('[WA] No se pudo generar el QR:', e.message)
        }
      }

      if (connection === 'open') {
        r.qr = null
        r.intentos = 0
        r.conectadoDesde = Date.now()
        r.fallosDescifrado = 0
        vigilarSalud()
        // El JID propio trae el número con el que quedó vinculada la sesión.
        const telefono = (sock.user?.id || '').split(':')[0].split('@')[0] || null
        await setEstado(sesionId, 'conectado', telefono)
        console.log(`✅ [WA:${sesionId.slice(0, 8)}] Conectado (${telefono || 's/n'}).`)
      }

      if (connection === 'close') {
        const codigo = new Boom(lastDisconnect?.error).output?.statusCode
        r.sock = null

        if (codigo === DisconnectReason.loggedOut) {
          // Sesión cerrada desde el teléfono: las credenciales ya no sirven,
          // hay que borrarlas o reintentaría en bucle contra un vínculo muerto.
          await limpiarCredenciales(sesionId)
          r.error = 'Sesión cerrada desde el teléfono. Vuelve a conectar y escanea el QR.'
          await setEstado(sesionId, 'desconectado')
          console.error(`⚠️ [WA:${sesionId.slice(0, 8)}] Sesión cerrada desde el teléfono.`)
          // Si la cerró alguien desde el panel, ya lo sabe.
          if (!r.cierreAMano) await avisarDesconexion(sesionId, 'Se cerró desde el teléfono: hay que escanear el QR de nuevo.')
          r.cierreAMano = false
          return
        }

        // 440 = connectionReplaced: OTRA instancia tomó esta sesión (p. ej. el
        // server de producción usando las mismas credenciales de la BD). NO
        // reconectar: si lo hiciéramos, las dos instancias se botarían en bucle
        // infinito. Nos rendimos y dejamos que la otra instancia se quede con la
        // sesión. (Ver L-08: falta un lock multi-instancia.)
        if (codigo === DisconnectReason.connectionReplaced) {
          r.error = 'Otra instancia (¿producción?) tomó esta sesión. Usa un solo servidor a la vez.'
          await setEstado(sesionId, 'desconectado')
          console.error(`⛔ [WA:${sesionId.slice(0, 8)}] Conexión reemplazada (440): otra instancia tomó la sesión. No reconecto.`)
          return
        }

        // Caída temporal (incluye el 515 'restartRequired' tras escanear).
        //
        // CON ESPERA CRECIENTE · 02-10-2026. Reconectaba al instante: si la red
        // del servidor estaba caída, cada intento fallaba enseguida y disparaba
        // otro, en bucle —consultando la versión de WhatsApp por internet y
        // escribiendo el estado en la base varias veces por segundo—. Ahora
        // espera 2 s, 4 s, 8 s… hasta un minuto. El 515 tras escanear el QR
        // reconecta al toque, que es lo que WhatsApp pide en ese caso.
        await setEstado(sesionId, 'conectando')
        const inmediato = codigo === DisconnectReason.restartRequired
        r.intentos = inmediato ? 0 : (r.intentos || 0) + 1
        const espera = inmediato ? 0 : Math.min(60_000, 1000 * 2 ** Math.min(r.intentos, 6))
        console.warn(`⚠️ [WA:${sesionId.slice(0, 8)}] Conexión cerrada (${codigo ?? '?'}), reconectando en ${Math.round(espera / 1000)} s…`)
        r.arrancando = false
        setTimeout(() => {
          // Si mientras tanto alguien la cerró o la volvió a abrir, no se insiste.
          if (r.sock || r.estado === 'desconectado') return
          arrancarSocket(sesionId).catch((e) => {
            r.error = e.message
            setEstado(sesionId, 'desconectado')
          })
        }, espera)
      }
    })

    sock.ev.on('messages.upsert', ({ messages, type }) => {
      if (type !== 'notify') return
      for (const msg of messages) {
        const jid = msg.key.remoteJid
        // UN MENSAJE QUE NO SE PUDO DESCIFRAR · 16-12-2026. Llega sin contenido
        // (stub CIPHERTEXT) y esMensajeDeSistema lo descartaba EN SILENCIO: así
        // se perdieron todos los entrantes del 1 al 16-12 sin una línea en el
        // log. Ahora se cuenta y se registra (Baileys pide el reenvío solo; si
        // llega, se guarda como cualquier otro).
        if (msg.messageStubType === 2 && !msg.message) {
          r.fallosDescifrado = (r.fallosDescifrado || 0) + 1
          r.ultimoFallo = { at: new Date().toISOString(), motivo: String(msg.messageStubParameters?.[0] || 'sin detalle').slice(0, 120) }
          if (r.fallosDescifrado <= 5 || r.fallosDescifrado % 50 === 0) {
            console.warn(`🔐 [WA:${sesionId.slice(0, 8)}] Mensaje sin descifrar (${r.fallosDescifrado} desde que conectó): ${r.ultimoFallo.motivo}`)
          }
          continue
        }
        // Procesamos también los fromMe: son mensajes que el dueño escribió
        // desde su propio teléfono; hay que reflejarlos en el panel.
        if (!esConversacion(jid)) continue
        encolar(`${sesionId}:${jid}`, () => procesarEntrante(sesionId, msg, jid))
      }
    })

    // RF-06: recibos de entrega. WhatsApp avisa por aquí cuando un mensaje
    // nuestro fue entregado o leído; sin esto el doble check nunca cambiaba.
    sock.ev.on('messages.update', (updates) => {
      for (const u of updates) {
        const estado = ESTADO_POR_STATUS[u.update?.status]
        if (!estado || !u.key?.id) continue
        repo.actualizarEstadoMensaje(u.key.id, estado).catch((e) =>
          console.error('[WA] No se pudo actualizar el estado del mensaje:', e.message)
        )
      }
    })
  } catch (e) {
    r.error = e.message
    await setEstado(sesionId, 'desconectado')
    console.error(`❌ [WA:${sesionId.slice(0, 8)}] Error al arrancar:`, e.message)
  } finally {
    r.arrancando = false
  }
}

async function procesarEntrante(sesionId, msg, jid) {
  const r = rt(sesionId)
  const fromMe = !!msg.key.fromMe
  const nombre = msg.pushName || null
  const texto = textoDe(msg)
  const media = texto ? null : mediaDe(msg)
  // Sin contenido que mostrar no se abre conversación: un eco propio sin
  // texto o un aviso de sistema dejaba un chat vacío en el panel.
  if (esMensajeDeSistema(msg)) return
  if (fromMe && !texto && !media) return
  const telefono = await telefonoReal(r.sock, msg, jid)
  // En un fromMe el pushName es el del dueño, no el del contacto: no lo usamos
  // para nombrar la conversación.
  const conv = await repo.obtenerOCrearConversacion(sesionId, jid, fromMe ? null : nombre, telefono)

  // Mensaje escrito desde el propio teléfono (o eco de uno enviado por el CRM):
  // se guarda como saliente para que el panel muestre la conversación completa.
  // Es idempotente (mismo wa_message_id) y NUNCA dispara la IA.
  if (fromMe) {
    if (texto) {
      await repo.guardarMensaje({
        conversacionId: conv.id, direccion: 'out', cuerpo: texto, waMessageId: msg.key.id,
      })
    } else if (media) {
      await guardarConArchivo(r, conv, msg, media, 'out')
    }
    return
  }

  // Guardamos el entrante (sea texto o no) para que el panel muestre la
  // conversación completa, INDEPENDIENTE de si la IA está activa.
  const guardado = media
    ? await guardarConArchivo(r, conv, msg, media, 'in')
    : await repo.guardarMensaje({
      conversacionId: conv.id, direccion: 'in',
      cuerpo: texto || '[mensaje no de texto]',
      tipo: texto ? 'text' : 'otro',
      waMessageId: msg.key.id,
    })
  // null = ya lo teníamos (mismo wa_message_id): no procesar dos veces.
  if (!guardado) return
  r.ultimoEntranteAt = new Date().toISOString()

  const sesion = await repo.obtenerSesion(sesionId)
  // El número de verdad del contacto (null si llegó oculto como @lid).
  const telUtil = telefono || (jid.endsWith('@s.whatsapp.net') ? jid.split('@')[0].split(':')[0] : null)

  // ¿ES PROSPECTO? · 23-10-2026. Un número nuevo ya NO es prospecto por
  // escribir: la IA califica la conversación (también con la IA de respuestas
  // apagada) y solo el interés real pasa a prospecto, o queda «por confirmar»
  // para el dueño del WhatsApp. Ver services/whatsapp/calificacion.js.
  // No se espera: calificar no puede atrasar la respuesta al cliente.
  calificarSiCorresponde({ sesion, conv, nombre, telefono: telUtil, texto: texto || '' })
    .then((r) => {
      if (r.personaId) console.log(`🌱 [WA:${String(sesionId).slice(0, 8)}] Prospecto nuevo (la IA lo calificó como interés).`)
      else if (r.estado === 'por_confirmar') console.log(`🤔 [WA:${String(sesionId).slice(0, 8)}] Posible prospecto: queda por confirmar.`)
    })
    .catch(() => {})

  // RESPONDIÓ UN PROSPECTO · 08-12-2026. Si el número es de un prospecto o de
  // un perdido, aviso a su ejecutivo (máximo uno cada 12 h). Sin esperar.
  avisarRespuesta({ sesion, telefono: telUtil }).catch(() => {})

  // RESPONDIÓ UN DEUDOR · 21-12-2026: aviso a quien le cobra, y si parece un
  // comprobante queda «por revisar» en Cobranza. Sin esperar.
  import('../cobranza/whatsapp.js')
    .then((m) => m.alRecibirWhatsapp({ sesion, conv, texto: texto || '', tipo: media?.tipo || 'text' }))
    .catch((e) => console.error('[WA] Aviso de cobranza:', e.message))

  // PUERTA ÚNICA para toda respuesta automática. Si la IA está apagada (a nivel
  // de número o de este chat), el bot no envía NADA — ni el aviso de "solo
  // texto" ni una respuesta de IA. Así, al desactivar la IA, el humano toma el
  // control de verdad y el cliente no recibe mensajes automáticos inesperados.
  //
  // INTERESADOS DE LA OFICINA VIRTUAL · 17-12-2026 (Felipe: «si es por WhatsApp
  // la IA debería generar la venta»). Quien dejó este WhatsApp al contratar en
  // la página, o escribió desde su botón, lo atiende la IA aunque esté apagada
  // en el número: el personal de Matías vende a los de la página y sigue sin
  // contestarle a nadie más. Si alguien apaga la IA en ESTE chat, se respeta.
  if (!sesion || !iaDisponible() || !conv.auto_ia) return
  let leadOv = null
  if (!sesion.empresa_id) {
    leadOv = await import('../ov/seguimiento.js')
      .then((m) => m.leadOficinaVirtual({ sesion, conv, telefono: telUtil, texto: texto || '' }))
      .catch(() => null)
  }
  if (!sesion.auto_ia && !leadOv) return

  // Mensaje que no es texto (solo con IA on).
  if (!texto) {
    // Un sticker no pide respuesta: contestarle «solo leo texto» era raro.
    if (media?.tipo === 'sticker') return
    // Foto o documento: se acusa recibo y queda la tarea para revisarlo.
    if (media?.tipo === 'imagen' || media?.tipo === 'documento') {
      // EL COMPROBANTE DE PAGO · 06-10-2026 (cierre de Mati, paso 3). Si en este
      // chat ya se mandaron los datos de pago, lo que llega es el comprobante:
      // la tarea dice «verificar», no «revisar la foto», para que quien la
      // abra sepa que hay plata de por medio.
      const esComprobante = await repo.seEnviaronDatosDePago(conv.id, HUELLAS_DE_PAGO).catch(() => false)
      await enviarTexto(sesionId, conv, esComprobante ? COMPROBANTE_RECIBIDO : ARCHIVO_RECIBIDO).catch(() => {})
      await pasarAPersona(sesion, conv, esComprobante
        ? 'verificar comprobante de pago y hacer el ticket'
        : `revisar ${media.tipo === 'imagen' ? 'la foto' : `el documento «${media.nombre}»`} que envió`)
      return
    }
    await enviarTexto(sesionId, conv, media?.tipo === 'audio' ? SIN_AUDIO : SIN_TEXTO).catch(() => {})
    return
  }

  // RF-14: el cliente puede reiniciar el hilo de la IA. No borra el chat (el
  // humano necesita verlo): solo marca desde dónde vuelve a leer la IA.
  if (texto.trim().toLowerCase() === '/reiniciar') {
    await repo.reiniciarHilaIA(conv.id)
    await enviarTexto(sesionId, conv, REINICIADO).catch(() => {})
    return
  }

  try {
    const llegada = Date.now()
    const [historial, filasConoc, cfg, precios, contacto, agenda] = await Promise.all([
      repo.historialParaIA(conv.id),
      repo.obtenerConocimiento(sesion.organizacion_id, sesionId),
      repo.obtenerIaConfig(sesion.organizacion_id),
      repo.textoPreciosPlanes(sesion.organizacion_id).catch(() => ''),
      // Quién es: cliente, prospecto o nuevo, y qué datos ya tenemos.
      repo.contextoContacto({ sesion, conv, telefono: telUtil }).catch(() => ''),
      // Las horas libres de quien atiende (16-12-2026). Si falla, la IA
      // sigue vendiendo y la reunión queda como solicitud (PASAR).
      agendaParaIA(sesion, telUtil).catch(() => ({ texto: '', opciones: [] })),
    ])

    if (cfg && cfg.activo === false) return
    // «Escribiendo…» recién cuando de verdad se va a responder. Antes se
    // mandaba antes de leer la configuración: con la IA apagada en la
    // configuración, el cliente veía «escribiendo…» y nunca llegaba nada.
    await r.sock?.sendPresenceUpdate('composing', jid).catch(() => {})

    // El historial ya incluye el mensaje recién guardado: lo sacamos para
    // pasarlo aparte y no duplicar el último turno.
    historial.pop()

    const respuesta = await responder({
      historial,
      mensaje: texto,
      // «Este contacto» va PRIMERO: al final de un texto largo el modelo lo
      // pasaba por alto y le cotizaba la contabilidad a un cliente que ya la tiene.
      conocimiento: [contacto, leadOv?.contexto, agenda.texto, construirConocimiento(filasConoc, precios)].filter(Boolean).join('\n\n'),
      instrucciones: cfg?.instrucciones || undefined,
      modelo: cfg?.modelo || MODELO_POR_DEFECTO,
    })

    const { texto: paraEnviar, motivo: marcado, servicios, cotizado: marcoPrecio, datos, ficha, pago, noContrata, agendar } = extraerTraspaso(respuesta)
    // [[COTIZADO]] faltó en 1 de 3 respuestas con precio (06-10-2026): un monto en
    // pesos en el texto también cuenta como cotización.
    const cotizado = marcoPrecio || dioPrecio(paraEnviar)
    // «Dejé tu solicitud de reunión» sin [[PASAR]] igual crea la tarea (ver ia.js).
    // Si la IA agendó, la reunión ya es la tarea: no se pasa además el caso.
    const motivoCrudo = marcado || motivoDeReunion(paraEnviar, { ficha, mensaje: texto })
    const motivo = agendar && /reuni/i.test(motivoCrudo || '') ? null : motivoCrudo
    const espera = esperaParaResponder(Date.now() - llegada)
    if (espera) await new Promise((ok) => setTimeout(ok, espera))
    await enviarTexto(sesionId, conv, paraEnviar, { esIA: true })
    // La gráfica del servicio que se acaba de cotizar, una vez por chat.
    for (const clave of graficasPara({ texto: paraEnviar, servicios, cotizado })) {
      await enviarGrafica(sesionId, conv, clave)
        .catch((e) => console.error(`[WA] No se pudo enviar la gráfica ${clave}:`, e.message))
    }
    // Lo que avanzó la venta queda en la ficha del prospecto: qué necesita,
    // datos del contrato, etapa y seguimiento. Va ANTES del traspaso, para que
    // quien reciba la tarea ya vea la ficha al día. Si falla, la respuesta ya
    // salió: al cliente no le pasa nada.
    if (servicios.length || cotizado || Object.keys(datos).length || Object.keys(ficha).length) {
      // La IA de ventas detectó interés de verdad: el prospecto se crea ahora
      // (si no existía), para que la ficha quede donde guardar lo que avanzó.
      await prospectoPorVenta({ sesion, conv, nombre, telefono: telUtil, servicios })
      await repo.registrarVentaDesdeWhatsapp({ sesion, telefono: telUtil, servicios, cotizado, datos, ficha })
        .catch((e) => console.error('[WA] No se pudo registrar el avance de la venta:', e.message))
    }
    if (motivo) await pasarAPersona(sesion, conv, motivo)
    // LA HORA QUE ELIGIÓ · 16-12-2026: se agenda en Octopus y se confirma.
    if (agendar) await agendarDesdeChat({ sesion, sesionId, conv, nombre, telUtil, agendar, servicios })
    // Solo la línea «Ya preguntó por»: el resto de «Este contacto» (razón social,
    // ficha) podría nombrar un servicio sin que el cliente lo esté pidiendo.
    const preguntoPor = String(contacto || '').match(/Ya preguntó por: (.*)/)?.[1] || ''

    // DATOS DE PAGO · 06-10-2026 (cierre de Mati, paso 2). El modelo marca el
    // medio y acá se manda el texto EXACTO de cierre.js: el modelo nunca copia
    // la cuenta ni el enlace. Una vez por medio y por chat.
    // El medio sale de lo que ESCRIBIÓ EL CLIENTE, no de la marca (ver cierre.js).
    let medio = medioElegido({ marca: pago, mensajeCliente: texto })
    let pagoEnviado = false
    // LA OFICINA VIRTUAL DE LA PÁGINA SE PAGA EN SU ENLACE · 17-12-2026. El
    // tarifario del bot la cobra a $70.000 + IVA y la página más barato: a quien
    // viene de la página no se le arma otro cobro, se le manda su enlace.
    const items = medio ? itemsDeMarca(pago) : []
    if (medio && leadOv?.enlace && (!items.length || items.every((i) => /oficina/.test(i.codigo)))) {
      const transferencia = medio !== 'tarjeta'
      await enviarTexto(sesionId, conv, `Para pagar tu oficina virtual entra aquí: ${leadOv.enlace}\n\nPagas con débito o crédito (Flow), después completas los datos de tu empresa y firmas el contrato en línea.${transferencia ? ' Si de todas formas prefieres transferencia, avísame y lo coordinamos.' : ''}`, { esIA: true })
        .then(() => { pagoEnviado = true })
        .catch((e) => console.error('[WA] No se pudo enviar el enlace de la oficina virtual:', e.message))
      if (transferencia) await pasarAPersona(sesion, conv, `quiere pagar la oficina virtual de la página por transferencia${leadOv.solicitud ? ` (solicitud ${leadOv.solicitud.codigo}, ${leadOv.solicitud.total})` : ''}`)
      medio = null
    }
    if (medio) {
      // EL MONTO LO PONE EL SERVIDOR · 06-10-2026 (D5). La IA dejó qué contrató
      // («débito | formaliza, firma x2»); el tarifario pone los precios. Si no
      // se puede cotizar (servicio «desde», código raro), se usa lo de antes:
      // el total que dijo el bot, solo como texto informativo.
      const cotizacion = await cotizar(itemsDeMarca(pago), sesion.organizacion_id).catch(() => ({ ok: false }))
      if (medio === 'tarjeta' && cotizacion.ok && flowConfigurado()) {
        const correo = [datos?.correo, await repo.correoDelContacto({ sesion, telefono: telUtil }).catch(() => null)]
          .find((c) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(c || '').trim()))
        if (!correo) {
          // Flow exige el correo de quien paga (D6). Se guarda lo cotizado y se
          // pide: el enlace sale cuando lo escriba (ver «correo pendiente» abajo).
          esperandoCorreo.set(conv.id, { cotizacion, items: itemsDeMarca(pago), desde: Date.now() })
          await enviarTexto(sesionId, conv, PIDE_CORREO, { esIA: true }).catch(() => {})
        } else {
          pagoEnviado = await enviarEnlacePersonalizado({ sesion, sesionId, conv, telUtil, correo, cotizacion })
        }
      } else if (!(await repo.seEnviaronDatosDePago(conv.id, HUELLA_DEL_MEDIO[medio]).catch(() => false))) {
        const monto = cotizacion.ok ? `$${cotizacion.total.toLocaleString('es-CL')}` : montoDe(paraEnviar)
        await enviarTexto(sesionId, conv, datosDePago(medio, monto), { esIA: true })
          .then(() => { pagoEnviado = true })
          .catch((e) => console.error('[WA] No se pudieron enviar los datos de pago:', e.message))
      }
      await repo.registrarVentaDesdeWhatsapp({ sesion, telefono: telUtil, ficha: {
        pago: medio === 'tarjeta' ? `débito o crédito (Flow): «${String(texto).slice(0, 60)}»` : 'transferencia',
        ...(cotizacion.ok ? { valor: `${cotizacion.asunto}: $${cotizacion.total.toLocaleString('es-CL')} (calculado por el sistema)` } : {}),
      } }).catch(() => {})
    }
    // EL CORREO QUE FALTABA PARA EL ENLACE · si se le pidió y lo escribió ahora.
    const pendienteCorreo = esperandoCorreo.get(conv.id)
    const correoEscrito = String(texto).match(/[^@\s]+@[^@\s]+\.[^@\s]+/)?.[0]
    if (pendienteCorreo && correoEscrito && !medio) {
      esperandoCorreo.delete(conv.id)
      if (Date.now() - pendienteCorreo.desde < 24 * 3600_000) {
        pagoEnviado = await enviarEnlacePersonalizado({ sesion, sesionId, conv, telUtil, correo: correoEscrito.replace(/[.,;:]+$/, ''), cotizacion: pendienteCorreo.cotizacion })
      }
    }

    // VENTA CRUZADA AL CERRAR UNA CREACIÓN · 05-10-2026 (decisión de Felipe:
    // se ofrece, y el cliente decide). El modelo la mencionó en 2 de 3 cierres;
    // una decisión comercial no se deja al azar. Si cerró una creación sin
    // nombrar la contabilidad, se manda esta línea fija, una vez por chat.
    // 06-10-2026 · el cierre ya no pasa por «cerrar venta»: se ofrece al mandar
    // los datos de pago de una creación.
    const yaOfrecida = historial.some((h) => /contabilidad desde el primer mes/i.test(h.parts?.[0]?.text || ''))
    const esCreacion = servicios.some((s) => /creaci/i.test(s)) || /creaci/i.test(preguntoPor)
      || historial.some((h) => /creaci[oó]n de (tu |la )?empresa|formaliza tu pyme/i.test(h.parts?.[0]?.text || ''))
    const cerroCreacion = (/cerrar venta/i.test(motivo || '') && /creaci/i.test(motivo || '')) || (pagoEnviado && esCreacion)
    if (cerroCreacion && !/contabilidad/i.test(paraEnviar) && !yaOfrecida) {
      await enviarTexto(sesionId, conv, OFERTA_CONTABILIDAD, { esIA: true }).catch(() => {})
    }

    // NO QUISO CONTRATAR · cierre de Mati, paso 5: el prospecto pasa a inactivo.
    if (noContrata) {
      await repo.marcarNoContrata({ sesion, telefono: telUtil, motivo: noContrata })
        .then((r) => r.cambiado && console.log(`🚪 [WA:${String(sesionId).slice(0, 8)}] Prospecto inactivo: ${noContrata}`))
        .catch((e) => console.error('[WA] No se pudo marcar el prospecto como inactivo:', e.message))
    }
    // LA FICHA DE UNA CREACIÓN DE EMPRESA sale de una segunda llamada (ver
    // extraerFicha): el modelo no deja la marca mientras conversa. Corre SIN
    // await y fuera de la cola del chat: con el modelo saturado tardó 21 s, y
    // esperarla atrasaría la respuesta al próximo mensaje del mismo cliente.
    // La nota se completa sola (guardarFicha une con lo anterior).
    // 06-10-2026 · el manual v3.0 pide ficha también para contabilidad (compras,
    // ventas, plan), oficina virtual y los demás servicios que se diagnostican.
    const DIAGNOSTICABLE = /creaci|contabilidad|oficina virtual|patente|remuneraciones|rrhh|marca|auditor|modificaci|p[aá]gina web/i
    if (servicios.some((s) => DIAGNOSTICABLE.test(s)) || DIAGNOSTICABLE.test(preguntoPor)) {
      extraerFicha({ historial: [...historial], mensaje: texto, respuesta: paraEnviar })
        .then((f) => Object.keys(f).length
          ? repo.registrarVentaDesdeWhatsapp({ sesion, telefono: telUtil, ficha: f }) : null)
        .catch((e) => console.error('[WA] No se pudo extraer la ficha:', e.message))
    }
  } catch (e) {
    // Que falle la IA no puede romper el chat ni tumbar el proceso.
    console.error(`[WA:${sesionId.slice(0, 8)}] IA falló:`, e.message)

    // EL CLIENTE NO PUEDE QUEDARSE SIN RESPUESTA · 24-09-2026
    //
    // Antes esto solo escribía en el log: el cliente mandaba un mensaje y no
    // recibía NADA, sin saber si alguien lo estaba leyendo. Medido con
    // preguntas reales, el modelo de la capa gratuita devuelve 503 («high
    // demand») bastante seguido, así que no es un caso raro.
    //
    // El silencio es la peor salida: el cliente repite el mensaje, se molesta,
    // o se va. Un aviso corto y honesto mantiene la conversación viva y deja el
    // caso a la vista de una persona en el panel.
    await enviarTexto(sesionId, conv, IA_CAIDA).catch(() => {})
    // IA_CAIDA promete que alguien lo contacta: tiene que ser verdad.
    await pasarAPersona(sesion, conv, 'la IA no pudo responder')
  }
}

// ----------------------------------------------------------------
// Arranque del servidor: reconecta las sesiones que ya tienen credenciales.
// Las que nunca se vincularon quedan esperando a que alguien pulse "Conectar".
// ----------------------------------------------------------------
export async function reconectarSesionesGuardadas() {
  try {
    const sesiones = await repo.listarSesionesActivas()
    for (const s of sesiones) {
      const { state } = await usePostgresAuthState(s.id)
      // La señal de que la sesión ya se vinculó es tener la cuenta (creds.me).
      // OJO: no usar creds.registered — queda en false aunque el dispositivo
      // esté perfectamente vinculado, y entonces nunca reconectaría.
      if (!state.creds?.me?.id) continue // nunca se escaneó el QR
      console.log(`🔄 [WA] Reconectando sesión "${s.nombre}"…`)
      iniciar(s.id).catch((e) => console.error('[WA] Falló reconexión:', e.message))
    }
  } catch (e) {
    console.error('[WA] No se pudieron reconectar sesiones:', e.message)
  }
}
