// ¿ESTE WHATSAPP NUEVO ES UN PROSPECTO? · el orquestador · 23-10-2026
// La regla está en src/lib/calificacionWhatsapp.js; esto la aplica a un
// mensaje que llegó. Nunca lanza: un error acá no puede dejar sin chat a nadie.
import * as repoReal from './whatsappRepo.js'
import { iaDisponible, calificarConversacion } from './ia.js'
import {
  debeCalificar, normalizarCalificacion, calificacionHeuristica, decidirProspecto, proximoContacto, transcripcion,
  MODOS_PROSPECTOS,
} from '../../lib/calificacionWhatsapp.js'
import { hoyChile } from '../../lib/hoyChile.js'
import { notificar } from '../../utils/notificaciones.js'

/**
 * Se llama con cada mensaje ENTRANTE de un número que podría ser nuevo.
 * @returns {Promise<{ calificado: boolean, tipo?, estado?, personaId? }>}
 */
export async function calificarSiCorresponde({ sesion, conv, nombre = null, telefono, texto = '' }, deps = {}) {
  const repo = deps.repo || repoReal
  const ia = deps.ia || (iaDisponible() ? calificarConversacion : null)
  try {
    const digitos = String(telefono || '').replace(/\D/g, '')
    // Solo números de verdad, en sesiones de la oficina, que no son de un cliente.
    if (!sesion || sesion.empresa_id || conv?.empresa_id || digitos.length < 8) return { calificado: false }
    const modo = MODOS_PROSPECTOS.includes(sesion.prospectos_modo) ? sesion.prospectos_modo : 'aprobacion'
    if (modo === 'nunca') return { calificado: false }
    if (await repo.estaExcluido(sesion.organizacion_id, digitos)) return { calificado: false }
    if (await repo.numeroEnCrm(sesion.organizacion_id, digitos)) return { calificado: false }

    // EL NÚMERO DE VENTAS · 16-12-2026 (Felipe: «un prospecto es cuando manda
    // un mensaje»). Un número con la IA de ventas encendida es de ventas: quien
    // le escribe viene a comprar, así que es prospecto desde el primer mensaje,
    // sin esperar la calificación. En un número personal (IA apagada) sigue la
    // calificación de abajo: ahí escriben la familia y los amigos.
    if (sesion.auto_ia) {
      const r = await repo.asegurarProspectoDesdeWhatsapp({
        sesion, conv, nombre, telefono: digitos,
        motivo: `Escribió al número de ventas «${sesion.nombre || 'WhatsApp'}»`,
      })
      if (r.creado && conv?.id) {
        await repo.guardarCalificacion(conv.id, {
          tipo: 'interes', confianza: 'alta', necesidad: null,
          razon: 'Escribió al número de ventas', proximo: null,
        }, 'confirmado')
      }
      return { calificado: Boolean(r.personaId), tipo: 'interes', estado: 'confirmado', personaId: r.creado ? r.personaId : null }
    }

    const estado = await repo.contarMensajeParaCalificar(conv.id)
    if (!estado || !debeCalificar(estado, texto, deps.ahora || Date.now())) return { calificado: false }

    const mensajes = await repo.mensajesParaCalificar(conv.id)
    let cal
    if (ia) {
      try {
        cal = normalizarCalificacion(await ia({ texto: transcripcion(mensajes) }))
      } catch (e) {
        console.warn('[WA] La IA no pudo calificar; se usa la regla simple:', e.message)
        cal = calificacionHeuristica(mensajes)
      }
    } else {
      cal = calificacionHeuristica(mensajes)
    }
    cal.proximo = proximoContacto(cal.proximoDias, deps.hoy || hoyChile())

    const d = decidirProspecto(cal, modo)
    await repo.guardarCalificacion(conv.id, cal, d.estado)

    if (d.crearProspecto) {
      const r = await repo.asegurarProspectoDesdeWhatsapp({
        sesion, conv, nombre: cal.nombre || nombre, telefono: digitos,
        necesidad: cal.necesidad, razon: cal.razon, proximo: cal.proximo,
        motivo: `La IA lo calificó como interés comercial (${cal.confianza})`,
      })
      return { calificado: true, tipo: cal.tipo, estado: d.estado, personaId: r.personaId || null }
    }
    if (d.estado === 'por_confirmar' && sesion.creado_por && estado.calif_estado !== 'por_confirmar') {
      // Un aviso al dueño del WhatsApp, una vez por conversación.
      await (deps.notificar || notificar)({
        para: sesion.creado_por, actor: { nombre: 'WhatsApp' }, tipo: 'whatsapp',
        titulo: `¿Es prospecto? ${cal.nombre || nombre || conv.telefono || 'Un número nuevo'}`,
        descripcion: [cal.necesidad, cal.razon].filter(Boolean).join(' · ') || null,
        entidad: 'whatsapp_conversacion', entidadId: conv.id, organizacionId: sesion.organizacion_id, prioridad: 'media',
      }).catch(() => {})
    }
    return { calificado: true, tipo: cal.tipo, estado: d.estado }
  } catch (e) {
    console.error('[WA] No se pudo calificar la conversación:', e.message)
    return { calificado: false, error: e.message }
  }
}

/**
 * La IA de ventas (sesión con IA encendida) ya detectó interés: marcó un
 * servicio, cotizó o tomó datos. Eso es «va en serio»: se crea el prospecto
 * sin esperar a la calificación (salvo modo «nunca» o número excluido).
 */
export async function prospectoPorVenta({ sesion, conv, nombre, telefono, servicios = [] }, deps = {}) {
  const repo = deps.repo || repoReal
  try {
    if (!sesion || sesion.prospectos_modo === 'nunca') return { creado: false }
    const r = await repo.asegurarProspectoDesdeWhatsapp({
      sesion, conv, nombre, telefono,
      necesidad: servicios.length ? servicios.join(', ') : null,
      razon: 'La IA de ventas registró interés (preguntó por un servicio o recibió una cotización).',
      motivo: 'Interés comercial detectado por la IA de ventas',
    })
    if (r.creado && conv?.id) await repo.guardarCalificacion(conv.id, {
      tipo: 'interes', confianza: 'alta', necesidad: servicios.join(', ') || null,
      razon: 'Conversación de venta con la IA', proximo: null,
    }, 'confirmado')
    return r
  } catch (e) {
    console.error('[WA] No se pudo crear el prospecto desde la venta:', e.message)
    return { creado: false }
  }
}
