// ¿ESTE WHATSAPP NUEVO ES UN PROSPECTO? · 23-10-2026
// ----------------------------------------------------------------------------
// Antes, cualquier número nuevo que escribía a una sesión de la oficina quedaba
// como prospecto, con contacto para «hoy» y «Escribió por primera vez al
// WhatsApp “mati personal”». En la lista había 75 prospectos —«La Pam!»,
// «Profe Javi», «Feña»…— y 74 atrasados. «Debe quedar como prospecto cuando
// logramos que diga que sí, que va en serio; y la IA debe saber cuándo un wsp
// nuevo desconocido realmente es prospecto» (Felipe, 22-10-2026).
//
// Ahora: un número nuevo queda como conversación «por calificar». La IA lee
// la conversación y dice qué es (personal, cliente, proveedor, interés
// comercial, spam). Solo el INTERÉS REAL pasa a prospecto — solo, si la sesión
// está en «automático» y la IA está segura; si no, queda «por confirmar» para
// que el dueño del WhatsApp lo apruebe con un clic.
//
// Lo puro va acá (qa/casos/prospectos-whatsapp.test.mjs). La llamada a la IA,
// en src/services/whatsapp/ia.js · calificarConversacion; lo que toca la base,
// en whatsappRepo.js.
// ----------------------------------------------------------------------------

export const TIPOS = ['personal', 'cliente', 'proveedor', 'interes', 'spam', 'sin_datos'];
export const CONFIANZAS = ['alta', 'media', 'baja'];
export const MODOS_PROSPECTOS = ['automatico', 'aprobacion', 'nunca'];

export const NOMBRE_TIPO = {
  personal: 'Personal', cliente: 'Cliente actual', proveedor: 'Proveedor u otro', interes: 'Interés comercial',
  spam: 'Spam', sin_datos: 'Todavía no se sabe',
};

const sinTildes = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// Palabras que hacen sospechar interés comercial. Solo deciden CUÁNDO vale la
// pena preguntarle a la IA (y sirven de respaldo si la IA no está): nunca
// crean un prospecto por sí solas con confianza alta.
const COMERCIAL = new RegExp([
  'precio', 'cuanto (sale|cuesta|cobran|vale|es)', 'valor(es)?', 'cotiza', 'tarifa', 'planes?\\b',
  'contabilidad', 'contador', 'contable', 'oficina virtual', 'domicilio (tributario|comercial)',
  '(crear|constituir|formalizar|abrir) (una |mi )?(empresa|sociedad|pyme|spa|eirl)', 'sociedad', '\\bspa\\b', '\\beirl\\b',
  '\\biva\\b', '\\bf ?29\\b', '\\bsii\\b', 'factura', 'boleta', 'remuneracion', 'previred', 'liquidacion(es)? de sueldo', 'rrhh',
  'patente', 'inicio de actividades', 'declaracion de renta', '\\brenta\\b', 'auditoria', 'marca', 'asesor',
  'contratar', 'me interesa', 'quiero (el|la|un|una|contratar|saber|informacion)', 'informacion', 'agendar', 'reunion',
  'servicio',
].join('|'));
const PALABRAS_SALUDO = new Set(['hola', 'holi', 'holis', 'buenas', 'buenos', 'buena', 'dias', 'tardes', 'noches', 'alo',
  'que', 'tal', 'ok', 'okey', 'oki', 'dale', 'gracias', 'si', 'no', 'saludos', 'hey', 'wena', 'weena']);
export const pareceComercial = (texto) => COMERCIAL.test(sinTildes(texto));
// «Hola!!», «jajaja», «buenas tardes 😊»: nada que calificar todavía.
export const esSoloSaludo = (texto) => {
  const palabras = sinTildes(texto).replace(/[^a-zñ\s]/g, ' ').split(/\s+/).filter(Boolean);
  return palabras.every((w) => PALABRAS_SALUDO.has(w) || /^(j[aeiou])+j?$/.test(w) || /^hol+a+$/.test(w));
};

// Cuántos mensajes entrantes mira la IA, y en qué momentos se le pregunta
// aunque nada suene comercial (para no dejar pasar al que se explica de a poco).
export const HITOS_MENSAJES = [3, 6, 12, 25];
export const MINUTOS_ENTRE_CALIFICACIONES = 2;

/**
 * ¿Hay que calificar ahora? `conv` trae calif_estado, calif_at y calif_mensajes
 * (ya contando el mensaje que acaba de llegar).
 */
export function debeCalificar(conv = {}, texto = '', ahora = Date.now()) {
  if (['confirmado', 'descartado'].includes(conv.calif_estado)) return false;
  const reciente = conv.calif_at && (ahora - new Date(conv.calif_at).getTime()) < MINUTOS_ENTRE_CALIFICACIONES * 60_000;
  if (pareceComercial(texto)) return !reciente;
  return HITOS_MENSAJES.includes(Number(conv.calif_mensajes) || 0);
}

/** Lo que devuelve la IA, limpio: nunca un tipo o una confianza inventados. */
export function normalizarCalificacion(crudo = {}) {
  const tipo = TIPOS.includes(crudo?.tipo) ? crudo.tipo : 'sin_datos';
  const confianza = CONFIANZAS.includes(crudo?.confianza) ? crudo.confianza : 'baja';
  const texto = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n) || null;
  const dias = Number.parseInt(crudo?.proximo_contacto_dias, 10);
  return {
    tipo, confianza,
    necesidad: tipo === 'interes' ? texto(crudo?.necesidad, 160) : null,
    razon: texto(crudo?.razon, 240),
    proximoDias: Number.isFinite(dias) ? Math.min(30, Math.max(0, dias)) : (tipo === 'interes' ? 1 : null),
    nombre: texto(crudo?.nombre, 100),
  };
}

/** Respaldo sin IA: solo dice «puede ser interés» si algo sonó comercial. */
export function calificacionHeuristica(mensajes = []) {
  const entrantes = mensajes.filter((m) => m.direccion === 'in').map((m) => String(m.cuerpo || ''));
  const pista = entrantes.find((t) => pareceComercial(t));
  if (pista) {
    return {
      tipo: 'interes', confianza: 'media',
      necesidad: pista.replace(/\s+/g, ' ').trim().slice(0, 160),
      razon: 'Mencionó un servicio o un precio (calificado sin IA: revisa la conversación).',
      proximoDias: 1, nombre: null,
    };
  }
  return { tipo: 'sin_datos', confianza: 'baja', necesidad: null, razon: 'Nada en la conversación habla de un servicio.', proximoDias: null, nombre: null };
}

/**
 * Qué hacer con la calificación según cómo está configurada la sesión.
 * @returns {{ estado: 'confirmado'|'por_confirmar'|null, crearProspecto: boolean }}
 */
export function decidirProspecto({ tipo, confianza } = {}, modo = 'aprobacion') {
  if (modo === 'nunca' || tipo !== 'interes') return { estado: null, crearProspecto: false };
  if (confianza === 'alta' && modo === 'automatico') return { estado: 'confirmado', crearProspecto: true };
  if (confianza === 'alta' || confianza === 'media') return { estado: 'por_confirmar', crearProspecto: false };
  return { estado: null, crearProspecto: false };
}

/** El día del próximo contacto (AAAA-MM-DD, Chile): hoy + n días, sin domingos. */
export function proximoContacto(dias, hoy) {
  if (dias === null || dias === undefined) return null;
  const d = new Date(`${hoy}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + Number(dias));
  if (d.getUTCDay() === 0) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/** La conversación como la lee la IA (lo último primero se corta: va en orden). */
export function transcripcion(mensajes = [], max = 20) {
  return mensajes.slice(-max)
    .map((m) => `${m.direccion === 'in' ? 'Contacto' : 'Nosotros'}: ${String(m.cuerpo || '').replace(/\s+/g, ' ').trim().slice(0, 400)}`)
    .join('\n');
}

/**
 * Para los prospectos que ya creó el WhatsApp antes del 23-10 (la limpieza de
 * los 75): qué se le PROPONE a Felipe. Nada se archiva sin su visto bueno.
 *   archivar → personal, spam, proveedor, o solo saludó
 *   vincular → ya es cliente (hay que ligarlo a su empresa)
 *   mantener → interés comercial
 *   revisar  → no se sabe: que lo mire una persona
 */
export function propuestaParaExistente({ tipo, confianza } = {}) {
  if (tipo === 'interes') return 'mantener';
  if (tipo === 'cliente') return 'vincular';
  if (['personal', 'spam', 'proveedor'].includes(tipo)) return 'archivar';
  if (tipo === 'sin_datos' && confianza !== 'baja') return 'archivar';
  return 'revisar';
}
