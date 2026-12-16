import { GoogleGenAI } from '@google/genai'
import { CONOCIMIENTO, INSTRUCCIONES, MANUAL_VENTAS } from './conocimiento.js'
import { leerMarcaAgendar } from '../../lib/agendaVentas.js'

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
  // El manual de atención y ventas va SIEMPRE, cargue o no la oficina su
  // propio conocimiento: son condiciones comerciales autorizadas (v3.0,
  // 06-10-2026; antes, el de creación de empresas del 05-10-2026).
  const cola = `\n\n${MANUAL_VENTAS}` + (precios ? `\n\n${precios}` : '')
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
// [[FICHA: actividad=…; stock=…; …]] → el diagnóstico de una creación de
//                 empresa (manual del 05-10-2026). Va a una nota en la ficha.
//
// Solo se aceptan claves conocidas: lo que no está en la lista se descarta,
// para que una «clave=…» o una contraseña nunca terminen guardadas.
//
// 06-10-2026 · el manual v3.0 (cap. 27) pide guardar también el diagnóstico
// de contabilidad: compras y ventas del mes (con eso se busca el tramo), si
// tiene trabajadores, el plan propuesto y la reunión que pidió.
// Y por los comentarios de Mati del mismo día: si el domicilio es compatible
// (y qué solución se propuso si no), si el representante es apto, y el medio
// de pago que prefiere al cerrar.
export const CLAVES_FICHA = ['actividad', 'venta', 'stock', 'fabrica', 'domicilio', 'compatible',
  'socios', 'representante', 'requisitos', 'apto', 'compras', 'ventas', 'trabajadores', 'plan',
  'servicios', 'valor', 'pago', 'reunion', 'pendientes']

const pares = (s, re, permitidas, largo) => {
  const out = {}
  for (const x of s.matchAll(re)) {
    for (const par of String(x[1] || '').split(';')) {
      const i = par.indexOf('=')
      if (i < 0) continue
      const clave = par.slice(0, i).trim().toLowerCase()
      const valor = par.slice(i + 1).trim().slice(0, largo)
      if (permitidas.includes(clave) && valor) out[clave] = valor
    }
  }
  return out
}

export function extraerTraspaso(texto = '') {
  const s = String(texto)
  const m = s.match(/\[\[\s*PASAR\s*:\s*([^\]]*?)\s*\]\]/i)
  const servicios = [...s.matchAll(/\[\[\s*SERVICIO\s*:\s*([^\]]*?)\s*\]\]/gi)]
    .map((x) => (x[1] || '').trim().slice(0, 80)).filter(Boolean)
  const cotizado = /\[\[\s*COTIZADO\s*\]\]/i.test(s)
  const datos = pares(s, /\[\[\s*DATOS\s*:\s*([^\]]*?)\s*\]\]/gi, ['nombre', 'rut', 'correo'], 120)
  const ficha = pares(s, /\[\[\s*FICHA\s*:\s*([^\]]*?)\s*\]\]/gi, CLAVES_FICHA, 200)
  // CIERRE · 06-10-2026 (ver cierre.js): el medio de pago que eligió el cliente
  // y, si no quiso contratar, el motivo.
  const pago = s.match(/\[\[\s*PAGO\s*:\s*([^\]]*?)\s*\]\]/i)
  const noContrata = s.match(/\[\[\s*NO_CONTRATA\s*:?\s*([^\]]*?)\s*\]\]/i)
  const limpio = s.replace(/\[\[[^\]]*\]\]/g, '').replace(/[ \t]+\n/g, '\n').trim()
  return {
    texto: limpio,
    motivo: m ? ((m[1] || '').trim() || 'lo pidió el cliente') : null,
    servicios,
    cotizado,
    datos,
    ficha,
    pago: pago ? (pago[1] || '').trim().slice(0, 40) : null,
    noContrata: noContrata ? ((noContrata[1] || '').trim().slice(0, 200) || 'no quiso contratar') : null,
    // AGENDA · 16-12-2026: la hora que eligió el cliente (ver lib/agendaVentas.js).
    agendar: leerMarcaAgendar(s),
  }
}

// SOLICITUD DE REUNIÓN SIN MARCA · 06-10-2026
// Probado contra Gemini con el manual v3.0: en 3 de 3 conversaciones el modelo
// le dijo al cliente «Dejé tu solicitud de reunión» y NO dejó [[PASAR]]. Sin la
// marca no se crea la tarea y nadie coordina la reunión: la frase sería
// mentira. Si la dijo, el caso se pasa igual. Devuelve el motivo o null.
export function motivoDeReunion(texto = '', { ficha = {}, mensaje = '' } = {}) {
  if (!/(dej[eé]|qued[oó]|registr[eé]).{0,30}solicitud de reuni[oó]n/i.test(String(texto))) return null
  const detalle = String(ficha.reunion || mensaje || '').replace(/\s+/g, ' ').trim().slice(0, 120)
  return `reunión: ${detalle || 'ver el chat'}`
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

// ---------------------------------------------------------------------------
// LA FICHA DE UNA CREACIÓN DE EMPRESA, EXTRAÍDA APARTE · 05-10-2026
// ---------------------------------------------------------------------------
// El manual de creación de empresas pide entregarle al equipo una ficha
// (actividad, stock, socios, representante, domicilio…). Se le pidió al modelo
// que la dejara como marca [[FICHA: …]] mientras conversa, y en las pruebas NO
// la dejó nunca, ni con el ejemplo al lado: conversar y llenar una ficha a la
// vez es demasiado para un modelo liviano.
//
// Así que es una segunda llamada, corta, que solo lee la conversación y
// devuelve JSON con un esquema fijo. Un modelo con salida estructurada no
// puede «olvidarse» de un campo ni inventar uno nuevo.
//
// Nunca guarda contraseñas: el esquema no tiene dónde ponerlas, la instrucción
// lo prohíbe y `sinClaves` borra cualquier «clave … es X» que se cuele.
const ESQUEMA_FICHA = {
  type: 'object',
  properties: Object.fromEntries(CLAVES_FICHA.map((k) => [k, { type: 'string', nullable: true }])),
}

const INSTRUCCION_FICHA = `
Lees una conversación de WhatsApp entre un cliente y Simple Pyme (crear una
empresa, contabilidad, oficina virtual u otro servicio). Devuelve SOLO lo que
el CLIENTE dijo (salvo apto, compatible, plan y valor, que son lo que Simple
Pyme le respondió), en pocas palabras, en estas claves: actividad (qué vende o qué
servicio presta), venta (cómo vende: local, internet, Instagram…), stock (si
guardará mercadería y dónde), fabrica (si fabricará o producirá), socios
(cuántos y quiénes), representante (quién será y si es chileno o extranjero),
requisitos (cédula vigente, residencia, si tiene ClaveÚnica y clave del SII:
SOLO si las TIENE, nunca el valor), apto (si el representante cumple los
requisitos, qué le falta o si lo revisa el equipo, según lo que concluyó Simple
Pyme), domicilio (qué dirección usará, de quién es y con qué respaldo:
escritura, contrato a su nombre, uso comercial, poder, anexo), compatible (si
Simple Pyme dijo que el domicilio es compatible con la actividad y, si no, qué
solución propuso), compras (cuánto compra al mes, o «sin compras»), ventas
(cuánto vende al mes, o «sin ventas»), trabajadores (cuántos), plan (el plan
contable que se le propuso), servicios (qué servicios pidió o aceptó), valor (el
valor que se le informó, con neto, IVA y total si se dijo), pago (el medio de
pago que prefiere el cliente), reunion (si pidió una reunión: motivo y si
online o presencial), pendientes (lo que falta aclarar).
Si un dato no se dijo, déjalo en null. No supongas nada. NUNCA copies una
contraseña, clave o código, aunque el cliente la haya escrito.
`.trim()

export const sinClaves = (v) => String(v || '')
  .replace(/(clave|contrase(ñ|n)a|password|c[oó]digo)[^,;.]*?\b(es|:|=)\s*\S+/gi, '$1 (no se guarda)')
  .trim()

export async function extraerFicha({ historial = [], mensaje = '', respuesta = '', modelo = MODELO_POR_DEFECTO } = {}) {
  const linea = (rol, t) => `${rol}: ${String(t || '').replace(/\[\[[^\]]*\]\]/g, '').trim()}`
  const transcripcion = [
    ...historial.map((h) => linea(h.role === 'model' ? 'Simple Pyme' : 'Cliente', h.parts?.[0]?.text)),
    linea('Cliente', mensaje),
    respuesta ? linea('Simple Pyme', respuesta) : '',
  ].filter(Boolean).join('\n')
  const pedir = (m) => cliente().models.generateContent({
    model: m,
    contents: [{ role: 'user', parts: [{ text: transcripcion }] }],
    config: {
      systemInstruction: INSTRUCCION_FICHA,
      responseMimeType: 'application/json',
      responseSchema: ESQUEMA_FICHA,
      maxOutputTokens: 512,
      ...(aceptaSinRazonar(m) ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
    },
  })
  const respaldo = process.env.GEMINI_MODELO_RESPALDO || MODELO_RESPALDO
  const res = await pedir(modelo).catch((e) =>
    (/\b(503|429)\b|UNAVAILABLE|high demand|overloaded|RESOURCE_EXHAUSTED/i.test(String(e?.message)) && respaldo !== modelo)
      ? pedir(respaldo) : Promise.reject(e))
  let crudo = {}
  try { crudo = JSON.parse(res.text || '{}') } catch { return {} }
  const ficha = {}
  for (const k of CLAVES_FICHA) {
    const v = sinClaves(crudo?.[k])
    if (v && !/^(null|no informado|n\/a|-)$/i.test(v)) ficha[k] = v.slice(0, 200)
  }
  return ficha
}

// ---------------------------------------------------------------------------
// ¿ES UN PROSPECTO? · 23-10-2026
// ---------------------------------------------------------------------------
// Una segunda llamada, aparte de la conversación: lee el chat y dice qué es el
// contacto. La regla de qué se hace con eso está en src/lib/calificacionWhatsapp.js.
// Corre también en las sesiones con la IA apagada (el WhatsApp personal):
// ahí no contesta nada, solo califica.
const ESQUEMA_CALIFICACION = {
  type: 'object',
  properties: {
    tipo: { type: 'string', enum: ['personal', 'cliente', 'proveedor', 'interes', 'spam', 'sin_datos'] },
    confianza: { type: 'string', enum: ['alta', 'media', 'baja'] },
    necesidad: { type: 'string', nullable: true },
    razon: { type: 'string' },
    proximo_contacto_dias: { type: 'integer', nullable: true },
    nombre: { type: 'string', nullable: true },
  },
  required: ['tipo', 'confianza', 'razon'],
}

const INSTRUCCION_CALIFICACION = `
Eres el asistente comercial de Simple Pyme, una oficina contable chilena
(contabilidad mensual, creación de empresas, oficina virtual / domicilio
tributario, remuneraciones y Previred, F29, renta, patentes, marcas).
Te paso una conversación de WhatsApp con un número que NO está en el CRM.
Algunos números son de la oficina y otros son personales del ejecutivo:
muchos contactos son amigos, familia o conocidos.

Clasifica al contacto:
- interes: pregunta por un servicio, un precio o una cotización, quiere
  crear una empresa, contratar contabilidad u oficina virtual, pide una
  reunión o llamada para eso, o dice que sí a una propuesta.
- cliente: ya es cliente y escribe por algo de su cuenta.
- proveedor: vende algo, es un banco, un trámite, un repartidor, un colega.
- personal: conversación personal o social (saludos de amigos, familia,
  coordinar algo que no es un servicio contable).
- spam: publicidad, cadenas, estafas.
- sin_datos: todavía no hay suficiente para saber (por ejemplo, solo «hola»).

confianza: alta solo si la conversación lo deja claro; media si hay indicios;
baja si es una suposición.
necesidad: si es interes, en UNA línea y en español de Chile, qué necesita
(ej. «Crear una SpA y llevar la contabilidad desde el primer mes»). Si no, null.
razon: en una línea, por qué lo clasificaste así.
proximo_contacto_dias: si es interes, en cuántos días conviene volver a
escribirle según lo conversado (0 = hoy, 1 = mañana; si pidió una fecha,
respétala). Si no, null.
nombre: el nombre completo de la persona si lo dijo; si no, null.
No inventes nada que no esté en la conversación. Nunca copies claves.
`.trim()

export async function calificarConversacion({ texto = '', modelo = MODELO_POR_DEFECTO } = {}) {
  const pedir = (m) => cliente().models.generateContent({
    model: m,
    contents: [{ role: 'user', parts: [{ text: texto || '(sin mensajes)' }] }],
    config: {
      systemInstruction: INSTRUCCION_CALIFICACION,
      responseMimeType: 'application/json',
      responseSchema: ESQUEMA_CALIFICACION,
      maxOutputTokens: 400,
      ...(aceptaSinRazonar(m) ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
    },
  })
  const respaldo = process.env.GEMINI_MODELO_RESPALDO || MODELO_RESPALDO
  const res = await pedir(modelo).catch((e) =>
    (/\b(503|429)\b|UNAVAILABLE|high demand|overloaded|RESOURCE_EXHAUSTED/i.test(String(e?.message)) && respaldo !== modelo)
      ? pedir(respaldo) : Promise.reject(e))
  try { return JSON.parse(res.text || '{}') } catch { return {} }
}
