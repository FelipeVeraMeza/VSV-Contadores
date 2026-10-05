import { GoogleGenAI } from '@google/genai'
import { CONOCIMIENTO, INSTRUCCIONES } from './conocimiento.js'

// Modelo por defecto. Se puede sobreescribir por organización desde
// whatsapp_ia_config.modelo. Los flash-lite entran en la capa gratis.
export const MODELO_POR_DEFECTO = 'gemini-3.1-flash-lite'
// Otro modelo de la capa gratis, con capacidad aparte: se usa cuando el
// principal responde «high demand» (ver responder). Se cambia con
// GEMINI_MODELO_RESPALDO en el .env.
//
// Elegido el 05-10-2026 probando los casos difíciles de venta: 2.5-flash-lite
// y 2.5-flash INVENTABAN medios de pago («transferencia o Webpay») y tuteaban;
// 3.5-flash-lite respetó las tres reglas y respondió en menos de 2 s.
export const MODELO_RESPALDO = 'gemini-3.5-flash-lite'

// Los modelos 3.5 rechazan con un 400 «invalid argument» el thinkingBudget: 0
// que sí aceptan los 2.5 y 3.1. A esos se les pide sin esa opción.
export const aceptaSinRazonar = (m) => /^gemini-(2.5|3.1)-/.test(String(m || ''))

// El cliente de Gemini se construye de forma perezosa (lazy): así el servidor
// puede arrancar aunque no exista GEMINI_API_KEY. La key solo hace falta cuando
// la IA tiene que responder de verdad.
let ia = null

function cliente() {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error('Falta GEMINI_API_KEY en el .env para que la IA responda.')
  }
  if (!ia) ia = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY })
  return ia
}

export function iaDisponible() {
  return !!process.env.GEMINI_API_KEY
}

// Cuánto esperar antes del único reintento. 2,5 segundos alcanzó en las pruebas
// y no hace que el cliente sienta que nadie le contesta.
const ESPERA_REINTENTO_MS = 2_500

/**
 * Ejecuta `fn` y, si falla con un error que `esTransitorio` reconoce, la vuelve
 * a intentar UNA vez. Si el segundo intento también falla, propaga ese error
 * para que el bot pueda avisarle al cliente.
 */
async function conReintento(fn, esTransitorio) {
  try {
    return await fn()
  } catch (e) {
    if (!esTransitorio(e)) throw e
    await new Promise((r) => setTimeout(r, ESPERA_REINTENTO_MS))
    return fn()
  }
}

// Arma el texto de conocimiento a partir de las filas de whatsapp_conocimiento.
// Si la organización todavía no cargó nada, cae al archivo conocimiento.js para
// no dejar a la IA sin contexto.
// La tabla de precios vigentes (desde la base) se agrega SIEMPRE, se cargue o
// no conocimiento propio: los precios no se escriben a mano en ningún lado.
export function construirConocimiento(filas = [], precios = '') {
  const cola = precios ? `\n\n${precios}` : ''
  if (!filas.length) return CONOCIMIENTO + cola

  const porSeccion = new Map()
  for (const f of filas) {
    if (!porSeccion.has(f.seccion)) porSeccion.set(f.seccion, [])
    porSeccion.get(f.seccion).push(f)
  }

  const partes = []
  for (const [seccion, items] of porSeccion) {
    partes.push(`## ${seccion}`)
    for (const it of items) {
      partes.push(it.titulo ? `- **${it.titulo}**: ${it.contenido}` : `- ${it.contenido}`)
    }
    partes.push('')
  }
  return partes.join('\n').trim() + cola
}

// MARCA DE TRASPASO · 28-09-2026
// Cuando la IA pasa el caso a una persona, termina su respuesta con
// [[PASAR: motivo]]. El bot la quita antes de enviar (el cliente nunca la ve) y
// con el motivo crea la tarea de llamada. Cualquier otro [[...]] también se
// borra: un corchete doble que se escape al cliente no tiene arreglo.
//
// MARCA DE SERVICIO · 05-10-2026
// [[SERVICIO: Oficina Virtual]] = qué busca el cliente. Se anota en «Qué
// necesita» del prospecto, para que quien lo llame no tenga que preguntarlo de
// nuevo. Se devuelve en `servicios` (puede haber más de una).
//
// MARCAS DE VENTA · 05-10-2026
// [[COTIZADO]]  → la IA dio un precio: el prospecto pasa a «Propuesta enviada»
//                 y queda con seguimiento para el día hábil siguiente.
// [[DATOS: nombre=…; rut=…; correo=…]] → lo que el cliente entregó para el
//                 contrato. Se valida en el repositorio antes de guardar.
export function extraerTraspaso(texto = '') {
  const s = String(texto)
  const m = s.match(/\[\[\s*PASAR\s*:\s*([^\]]*?)\s*\]\]/i)
  const servicios = [...s.matchAll(/\[\[\s*SERVICIO\s*:\s*([^\]]*?)\s*\]\]/gi)]
    .map((x) => (x[1] || '').trim().slice(0, 80)).filter(Boolean)
  const cotizado = /\[\[\s*COTIZADO\s*\]\]/i.test(s)
  const datos = {}
  for (const x of s.matchAll(/\[\[\s*DATOS\s*:\s*([^\]]*?)\s*\]\]/gi)) {
    for (const par of String(x[1] || '').split(';')) {
      const i = par.indexOf('=')
      if (i < 0) continue
      const clave = par.slice(0, i).trim().toLowerCase()
      const valor = par.slice(i + 1).trim().slice(0, 120)
      if (['nombre', 'rut', 'correo'].includes(clave) && valor) datos[clave] = valor
    }
  }
  const limpio = s.replace(/\[\[[^\]]*\]\]/g, '').replace(/[ \t]+\n/g, '\n').trim()
  return {
    texto: limpio,
    motivo: m ? ((m[1] || '').trim() || 'lo pidió el cliente') : null,
    servicios,
    cotizado,
    datos,
  }
}

/**
 * Genera una respuesta. No guarda historial: se lo pasan ya armado (lo
 * reconstruye whatsappRepo desde los mensajes de la BD), así sobrevive a
 * reinicios y no hay dos fuentes de verdad.
 *
 * @param {object}   opts
 * @param {Array}    opts.historial      turnos previos [{role:'user'|'model', parts:[{text}]}]
 * @param {string}   opts.mensaje        mensaje nuevo del cliente
 * @param {string}   [opts.conocimiento] contexto (de la BD o del archivo)
 * @param {string}   [opts.instrucciones] cómo debe comportarse
 * @param {string}   [opts.modelo]
 * @returns {Promise<string>} texto de la respuesta
 */
export async function responder({
  historial = [],
  mensaje,
  conocimiento = CONOCIMIENTO,
  instrucciones = INSTRUCCIONES,
  modelo = MODELO_POR_DEFECTO,
}) {
  const contents = [...historial, { role: 'user', parts: [{ text: mensaje }] }]

  // UN REINTENTO ANTE SATURACIÓN DEL MODELO · 24-09-2026
  //
  // Los modelos de la capa gratuita devuelven 503 «high demand» con bastante
  // frecuencia: probando 10 preguntas seguidas, 4 fallaron así, y a los pocos
  // segundos las mismas respondían bien.
  //
  // Es un error transitorio, no un problema del pedido, así que se reintenta una
  // vez. Solo ante saturación: un 400 por prompt inválido o un 401 por API key
  // mala no mejoran esperando, y reintentarlos solo agrega demora.
  //
  // Un reintento y no más: al otro lado hay una persona esperando en WhatsApp.
  const esSaturacion = (e) =>
    /\b(503|429)\b|UNAVAILABLE|high demand|overloaded|RESOURCE_EXHAUSTED/i.test(String(e?.message))

  const pedir = (m) => cliente().models.generateContent({
    model: m,
    contents,
    config: {
      systemInstruction: `${instrucciones}\n\n${conocimiento}`,
      maxOutputTokens: 1024,
      // Contestar con lo que ya está en el conocimiento no requiere razonar:
      // pensar solo suma latencia y costo por token.
      ...(aceptaSinRazonar(m) ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
    },
  })

  // MODELO DE RESPALDO · 05-10-2026
  // El reintento sobre el MISMO modelo no alcanzaba: el 05-10, con el número de
  // ventas recién conectado, 2 de 2 «Hola» reales y 2 de 11 mensajes de prueba
  // terminaron en «Disculpe, no puedo responderle». Cuando el principal está
  // saturado se le pide al de respaldo ENSEGUIDA (tiene su propia capacidad), y
  // solo si los dos fallan se espera y se reintenta el principal.
  const respaldo = process.env.GEMINI_MODELO_RESPALDO || MODELO_RESPALDO
  const res = await pedir(modelo).catch(async (e) => {
    if (!esSaturacion(e) || !respaldo || respaldo === modelo) return conReintento(() => pedir(modelo), esSaturacion)
    console.warn(`[IA] ${modelo} saturado; respondo con ${respaldo}.`)
    return pedir(respaldo).catch(async (e2) => {
      if (!esSaturacion(e2)) throw e2
      await new Promise((r) => setTimeout(r, ESPERA_REINTENTO_MS))
      return pedir(modelo)
    })
  })

  const texto = res.text?.trim()

  // Gemini puede no devolver texto: filtro de seguridad, o corte por tokens.
  if (!texto) {
    const razon = res.candidates?.[0]?.finishReason ?? 'desconocida'
    throw new Error(`Gemini no devolvió texto (finishReason: ${razon})`)
  }

  return texto
}
