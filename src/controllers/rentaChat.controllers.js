// ============================================================================
// EL ASISTENTE DEL FORMULARIO DE RENTA · 10-12-2026
// ----------------------------------------------------------------------------
// POST /api/renta/publico/ayuda  { mensaje, historial?, campo? }  (PÚBLICA)
//   → { success, respuesta, whatsapp }
//
// Sin sesión, como el formulario. Responde con lo que sabe (lib/rentaChat.js)
// usando el mismo modelo del bot de WhatsApp (services/whatsapp/ia.js). Nunca
// ve datos de la empresa: solo la pregunta, el historial del chat y en qué
// campo estaba la persona. Lo que parezca una clave se tapa antes de mandarlo.
// Cada pregunta queda en la bitácora (sin RUT) para que el equipo vea qué
// pregunta la gente y lo agregue a las preguntas frecuentes.
// ============================================================================
import {
  CHAT_LIMITES, INSTRUCCIONES_CHAT_RENTA, WHATSAPP_RENTA, conocimientoChatRenta, derivaAWhatsapp, historialChat,
  preguntaConContexto, taparClaves,
} from '../lib/rentaChat.js';
import { anioTributarioValido } from '../lib/rentaFormulario.js';
import { registrarComo } from '../utils/bitacora.js';
import { organizacionDelSistema } from '../utils/credencialesFacturacion.js';

const SIN_RESPUESTA = `Ahora no pude responder. Escríbenos por WhatsApp al ${WHATSAPP_RENTA.legible} y te ayudamos.`;

/** Para las pruebas: reemplazan el modelo y la bitácora (qa/casos/renta-chat.test.mjs). */
export const modeloChat = { fn: null, anotar: null };

const anotar = async (evento) => {
  if (modeloChat.anotar) return modeloChat.anotar(evento);
  const organizacionId = await organizacionDelSistema().catch(() => null);
  await registrarComo({ nombre: 'Asistente del formulario', organizacionId })({ modulo: 'renta', ...evento }).catch(() => {});
};

export const chatRenta = async (req, res) => {
  const mensaje = taparClaves(String(req.body?.mensaje || '').trim().slice(0, CHAT_LIMITES.mensaje));
  if (!mensaje) return res.status(400).json({ success: false, message: 'Escribe tu pregunta.' });
  const campo = typeof req.body?.campo === 'string' ? req.body.campo.slice(0, 60) : null;
  try {
    let responder = modeloChat.fn;
    if (!responder) {
      const ia = await import('../services/whatsapp/ia.js');
      if (!ia.iaDisponible()) return res.status(503).json({ success: false, respuesta: SIN_RESPUESTA, whatsapp: true });
      responder = ia.responder;
    }
    const texto = await responder({
      historial: historialChat(req.body?.historial),
      mensaje: preguntaConContexto(mensaje, campo),
      // El año que está llenando (15-12-2026); si no viene o no sirve, el año en curso.
      conocimiento: conocimientoChatRenta(anioTributarioValido(req.body?.anio) || undefined),
      instrucciones: INSTRUCCIONES_CHAT_RENTA,
    });
    // Texto simple: sin asteriscos ni títulos de markdown, y nunca una clave de vuelta.
    const respuesta = taparClaves(String(texto || '').replace(/\*\*?|^#+\s*/gm, '')).slice(0, CHAT_LIMITES.respuesta) || SIN_RESPUESTA;
    const whatsapp = derivaAWhatsapp(respuesta);
    anotar({ accion: 'chat_formulario', descripcion: mensaje.slice(0, 300), detalle: { campo, respuesta, whatsapp } });
    return res.json({ success: true, respuesta, whatsapp });
  } catch (e) {
    console.warn('⚠️ [RENTA · ASISTENTE]', e.message);
    anotar({ accion: 'chat_formulario', resultado: 'error', descripcion: mensaje.slice(0, 300), detalle: { campo, error: String(e.message).slice(0, 300) } });
    return res.status(502).json({ success: false, respuesta: SIN_RESPUESTA, whatsapp: true });
  }
};
