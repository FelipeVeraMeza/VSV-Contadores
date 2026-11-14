// OFICINA VIRTUAL · TEXTOS DE LA LANDING Y DEL CHATBOT · 20-10-2026
// ----------------------------------------------------------------------------
// Lo que dice la landing y lo que responde el chatbot. Cada clave se puede
// editar desde el módulo (tabla `ov_contenido`) sin desplegar (RF-03): lo que
// está en la base pisa lo de acá, clave por clave. Si la tabla está vacía, la
// landing sale igual con estos textos.
//
// NADA DE TEXTOS INVENTADOS. Cada respuesta sale del contrato (borrador del
// 20-10-2026, cláusulas citadas) o de una decisión de Matías. Lo que no se sabe
// —fotos de la oficina, estación de metro, oficina del SII que corresponde— no
// se escribe: queda vacío hasta que Simple Pyme lo cargue.
//
// El PRECIO no es un texto editable: lo pone el sistema (ovSolicitud.js).
// Archivo puro: lo usan el servidor y la pantalla.
// ============================================================================
import { PRECIO_NETO, PRECIO_TOTAL, EQUIVALENTE_MENSUAL, PLANES_OV, pesos } from './ovSolicitud.js';

// Los tres plazos en una frase (12-11-2026): «anual $45.000 + IVA; 3 años …».
const [, TRES, CINCO] = PLANES_OV;
const PLANES_EN_TEXTO = PLANES_OV.map((p) => `${p.meses === 12 ? 'anual' : p.plazo} ${pesos(p.neto)} + IVA (${pesos(p.total)} en total)`).join('; ');

export const CONTENIDO_POR_DEFECTO = {
  encabezado: 'Oficina virtual en Providencia',
  subtitulo: 'Domicilio tributario y comercial para tu empresa, con recepción de correspondencia. Un solo pago por el período que elijas.',
  direccion: 'Padre Mariano 103, oficina 201',
  comuna: 'Providencia, Región Metropolitana',
  // Datos de la ficha que se completan cuando Simple Pyme los tenga (fotos,
  // metro, oficina del SII). Vacíos no se muestran.
  metro: '',
  oficinaSii: '',
  prestaciones: [
    { titulo: 'Domicilio tributario ante el SII', texto: 'Usas la dirección como domicilio de tu empresa para el inicio de actividades o el cambio de domicilio.' },
    { titulo: 'Recepción de correspondencia', texto: 'Recibimos tus cartas y sobres ordinarios y te avisamos por correo dentro de un día hábil.' },
    { titulo: 'Dirección para solicitar la patente', texto: 'Puedes usar la dirección para solicitar tu patente en la Municipalidad de Providencia. La aprobación depende del municipio.' },
  ],
  exclusiones: [
    'No es una oficina física: no incluye puestos de trabajo, llaves, salas ni atención de público.',
    'No sirve como bodega, local de ventas, sucursal ni para guardar productos.',
    'No recibimos encomiendas, paquetes, mercaderías, dinero, cheques ni tarjetas.',
    'No incluye contabilidad, declaraciones ni la tramitación de la patente (se contratan aparte).',
  ],
  comparacion: {
    activo: true,
    texto: 'Un plan equivalente en el mercado cuesta $59.500 al año con IVA.',
  },
  preguntas: [
    { p: '¿Cuánto cuesta?', r: `Hay tres planes, cada uno con un solo pago anticipado: anual ${pesos(PRECIO_NETO)} + IVA (${pesos(PRECIO_TOTAL)} en total); 3 años ${pesos(TRES.neto)} + IVA (${pesos(TRES.total)}), equivale a ${pesos(TRES.porAno)} + IVA al año; y 5 años ${pesos(CINCO.neto)} + IVA (${pesos(CINCO.total)}), equivale a ${pesos(CINCO.mensual)} + IVA al mes. No se paga mes a mes.` },
    { p: '¿Se renueva sola?', r: 'No. Al terminar el período que contrataste (1, 3 o 5 años) el contrato vence. Para seguir se firma una renovación y se paga el nuevo período.' },
    { p: '¿Puedo terminar antes y que me devuelvan lo que queda?', r: 'Puedes terminar con aviso de 30 días, pero el precio se paga por el período completo y no se devuelve la parte no usada. Elige el plazo que te sirva.' },
    { p: '¿Qué correspondencia reciben?', r: 'Cartas y sobres ordinarios dirigidos a tu empresa. Te avisamos por correo dentro de un día hábil y los guardamos tres meses para que los retires.' },
    { p: '¿Puedo usarla como bodega o para atender clientes?', r: 'No. Es solo domicilio tributario y recepción de correspondencia: no se puede atender público, guardar productos ni instalar trabajadores.' },
    { p: '¿Sirve para la patente municipal?', r: 'Puedes usar la dirección para solicitar la patente en la Municipalidad de Providencia. La aprobación la decide el municipio y la tramitación se contrata aparte.' },
    { p: '¿Cómo se firma el contrato?', r: 'Después de pagar completas tus datos, revisas el contrato y lo aceptas. Te llega un correo de MiGrup para firmarlo electrónicamente; la firma está incluida en el precio. Nunca te pediremos claves.' },
    { p: '¿Y si pago y después no quiero firmar?', r: 'Si lo pides antes de firmar, te devolvemos el dinero en un plazo de 10 días hábiles.' },
    { p: '¿Qué pasa si no me llega el correo?', r: 'Revisa la carpeta de spam o promociones. Si no está, escríbenos con tu código de solicitud y te lo reenviamos.' },
  ],
  soporteCorreo: 'matias.olivos@vsvconsultores.com',
  soporteWhatsapp: '+56 9 2013 4015',
  // Respuestas del chatbot web a las preguntas mínimas (sección 8 del
  // documento de requerimientos). Editables; el precio lo agrega el sistema.
  chat: {
    saludo: '¡Hola! Soy el asistente de Simple Pyme. Te ayudo con la oficina virtual en Providencia. ¿Qué quieres saber?',
    precio: `Hay tres planes, todos con un solo pago anticipado: ${PLANES_EN_TEXTO}. El de 5 años equivale a ${pesos(CINCO.mensual)} + IVA al mes. No se renueva solo.`,
    direccion: 'Queda en Padre Mariano 103, oficina 201, Providencia, Región Metropolitana.',
    bodega: 'No. La oficina virtual es solo domicilio tributario y recepción de correspondencia: no sirve como bodega, local ni para guardar productos.',
    sala: 'No. No incluye secretaria, sala de reuniones ni puestos de trabajo: es un domicilio tributario con recepción de correspondencia ordinaria.',
    patente: 'Puedes usar la dirección para solicitar la patente en la Municipalidad de Providencia. La aprobación depende del municipio y la tramitación se contrata aparte.',
    firma: 'Se firma electrónicamente por MiGrup. Cuando aceptes el contrato te llega un correo de MiGrup con el documento; lo abres desde ahí y firmas. La firma está incluida en el precio y nunca te pediremos claves por este chat.',
    correo: 'Revisa spam o promociones. Si no aparece, escríbenos a matias.olivos@vsvconsultores.com con tu código de solicitud (OV-…) y te lo reenviamos.',
    devolucion: 'Si pagaste y todavía no firmas, puedes pedir la devolución desde tu solicitud. Te devolvemos el dinero en 10 días hábiles.',
    correspondencia: 'Recibimos cartas y sobres ordinarios. No recibimos encomiendas, paquetes, mercaderías, dinero ni cheques. Te avisamos por correo dentro de un día hábil.',
    contratar: 'Puedes contratar desde el botón «Contratar ahora»: pagas con Flow, completas tus datos, revisas el contrato y lo firmas por MiGrup.',
    claves: 'Por seguridad, nunca pedimos claves (ni del SII, ni del banco, ni de MiGrup). No las escribas en este chat.',
    sinRespuesta: 'Estamos verificando los datos, te contactamos. Si quieres, déjame tu correo o WhatsApp para responderte.',
    contactoRecibido: 'Gracias, ya lo anoté. Te contactamos a la brevedad.',
  },
};

export const CLAVES_EDITABLES = Object.keys(CONTENIDO_POR_DEFECTO);

/** Lo de la base pisa lo de acá, clave por clave (y en `chat`, respuesta por respuesta). */
export function mezclarContenido(filas = {}) {
  const salida = { ...CONTENIDO_POR_DEFECTO };
  for (const [k, v] of Object.entries(filas || {})) {
    if (!CLAVES_EDITABLES.includes(k) || v === undefined || v === null) continue;
    salida[k] = k === 'chat' && typeof v === 'object' ? { ...CONTENIDO_POR_DEFECTO.chat, ...v } : v;
  }
  return salida;
}

/** Valida un valor editado según el tipo del valor por defecto. Devuelve el valor limpio o lanza. */
export function validarValorContenido(clave, valor) {
  if (!CLAVES_EDITABLES.includes(clave)) throw new Error(`«${clave}» no es un texto editable.`);
  const base = CONTENIDO_POR_DEFECTO[clave];
  const corto = (t, max = 2000) => String(t ?? '').replace(/\s+$/g, '').slice(0, max);
  if (typeof base === 'string') return corto(valor, 2000);
  if (clave === 'prestaciones') {
    if (!Array.isArray(valor)) throw new Error('Las prestaciones son una lista.');
    return valor.slice(0, 8).map((x) => ({ titulo: corto(x?.titulo, 120), texto: corto(x?.texto, 600) })).filter((x) => x.titulo);
  }
  if (clave === 'exclusiones') {
    if (!Array.isArray(valor)) throw new Error('Las exclusiones son una lista.');
    return valor.slice(0, 12).map((x) => corto(x, 400)).filter(Boolean);
  }
  if (clave === 'preguntas') {
    if (!Array.isArray(valor)) throw new Error('Las preguntas son una lista.');
    return valor.slice(0, 30).map((x) => ({ p: corto(x?.p, 200), r: corto(x?.r, 1500) })).filter((x) => x.p && x.r);
  }
  if (clave === 'comparacion') {
    return { activo: Boolean(valor?.activo), texto: corto(valor?.texto, 300) };
  }
  if (clave === 'chat') {
    if (!valor || typeof valor !== 'object') throw new Error('Las respuestas del chatbot son un objeto.');
    const salida = {};
    for (const k of Object.keys(CONTENIDO_POR_DEFECTO.chat)) if (valor[k] !== undefined) salida[k] = corto(valor[k], 1200);
    return salida;
  }
  throw new Error(`«${clave}» no se puede editar.`);
}

// ---------------------------------------------------------------------------
// CHATBOT · intenciones de las preguntas mínimas
// ---------------------------------------------------------------------------
// Las 7 preguntas obligatorias se contestan SIN la IA, con el texto de arriba:
// así una pregunta de precio nunca recibe un precio inventado. Solo lo que no
// calza con ninguna va al modelo, con el conocimiento de la oficina virtual.
// El orden importa: «¿la firma tiene costo?» es de firma, no de precio.
export const INTENCIONES = [
  { clave: 'claves', patron: /\b(clave|contrase(n|ñ)a|password|pin)\b/ },
  { clave: 'firma', patron: /\b(firm\w*|migrup|firma electronica)\b/ },
  { clave: 'devolucion', patron: /\b(devoluci\w*|devolver|devuelv\w*|reembols\w*|arrepent\w*)\b/ },
  { clave: 'correo', patron: /(no (me )?(ha )?lleg\w*|no recib\w*).*(correo|mail|email)|(correo|mail|email).*(no (me )?(ha )?lleg\w*|no recib\w*)/ },
  { clave: 'bodega', patron: /\b(bodega\w*|almacen\w*|mercader\w*|stock|guardar productos|local)\b/ },
  { clave: 'sala', patron: /\b(secretari\w*|sala\w*|reunion\w*|escritorio|puesto de trabajo|cowork\w*|recepcionista)\b/ },
  { clave: 'patente', patron: /\b(patente\w*|municipal\w*|municipio)\b/ },
  { clave: 'correspondencia', patron: /\b(correspondencia|cartas?|sobres?|encomienda\w*|paquete\w*)\b/ },
  { clave: 'precio', patron: /\b(precio|cuanto (cuesta|vale|sale|es)|valor|costo|cobran|tarifa|\$|iva|pagar|mensual\w*|al mes|planes?|[135] anos?|anual)\b/ },
  { clave: 'direccion', patron: /\b(donde (queda|esta|es)|direccion|ubicaci\w*|ubicad\w*|mapa|calle)\b/ },
  { clave: 'contratar', patron: /\b(contrat\w*|comprar|como (lo )?(hago|empiezo)|quiero (la|una) oficina)\b/ },
];

const sinTildes = (t) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
export function intencionDe(mensaje) {
  const t = sinTildes(mensaje);
  return INTENCIONES.find((i) => i.patron.test(t))?.clave || null;
}

// ---------------------------------------------------------------------------
// RESPUESTA SACADA DE LA PÁGINA, SIN IA · 14-11-2026
// ---------------------------------------------------------------------------
// «Un asistente pequeño solamente con la información rescatable de la página,
// no de IA» (Felipe). Lo que no calza con una intención busca, palabra por
// palabra, en lo que la landing ya dice: las preguntas frecuentes, qué incluye
// y qué no incluye. Devuelve ese texto tal cual, o null (y entonces el chat
// muestra las preguntas que sí sabe contestar). Nunca redacta nada nuevo.
const PALABRAS_VACIAS = new Set(('para como cual cuales cuando donde esta este esto estos estas tiene tienen tengo puedo puede pueden quiero '
  + 'hacer hace sobre desde hasta porque pero entre todo toda todos todas algo alguna alguno mucho muy usted ustedes ellos nosotros '
  + 'oficina virtual simple pyme hola gracias favor necesito saber consulta pregunta sirve sirven servir usar usarla usarlo usarse ocupar ocuparla').split(' '));
const raices = (t) => [...new Set(sinTildes(t).replace(/[^a-z0-9ñ\s]/g, ' ').split(/\s+/)
  .filter((w) => w.length >= 4 && !PALABRAS_VACIAS.has(w)).map((w) => w.slice(0, 5)))];

/** Lo que la página dice, en piezas que se pueden devolver tal cual. */
export function piezasDeLaPagina(contenido = CONTENIDO_POR_DEFECTO) {
  const c = mezclarContenido(contenido);
  return [
    ...c.preguntas.map((q) => ({ titulo: q.p, texto: q.r })),
    ...c.prestaciones.map((p) => ({ titulo: p.titulo, texto: `${p.titulo}: ${p.texto}` })),
    ...c.exclusiones.map((x) => ({ titulo: '', texto: x })),
  ];
}

/** La pieza de la página que mejor responde, o null si ninguna calza bien. */
export function respuestaDeLaPagina(mensaje, contenido = CONTENIDO_POR_DEFECTO) {
  const buscadas = raices(mensaje);
  if (!buscadas.length) return null;
  let mejor = null; let puntaje = 0;
  for (const pieza of piezasDeLaPagina(contenido)) {
    const enTitulo = new Set(raices(pieza.titulo));
    const enTexto = new Set(raices(pieza.texto));
    // Una palabra en la pregunta frecuente vale doble que una en su respuesta.
    const p = buscadas.reduce((s, w) => s + (enTitulo.has(w) ? 2 : enTexto.has(w) ? 1 : 0), 0);
    if (p > puntaje) { mejor = pieza; puntaje = p; }
  }
  // Con una o dos palabras con sentido («¿atienden público?») basta una que
  // calce; con más, se piden dos para no contestar algo que no se preguntó.
  return puntaje >= (buscadas.length <= 2 ? 1 : 2) ? mejor.texto : null;
}

/** «hola», «gracias»: se contestan sin buscar ni alertar a nadie. */
export function cortesiaDe(mensaje) {
  const t = sinTildes(mensaje).replace(/[^a-z\s]/g, ' ').replace(/\s+/g, ' ').trim();
  if (/^(hola|holi|buenas|buen dia|buenos dias|buenas tardes|buenas noches|hola buenas( tardes| noches| dias)?)$/.test(t)) return 'saludo';
  if (/^(gracias|muchas gracias|ok|okay|vale|perfecto|genial|listo|entendido)( gracias)?$/.test(t)) return 'gracias';
  return null;
}

/** Un correo o un teléfono que el visitante deja para que lo contacten. */
export function contactoEnMensaje(mensaje) {
  const t = String(mensaje ?? '');
  const correo = t.match(/[^@\s]+@[^@\s]+\.[^@\s]+/)?.[0]?.replace(/[.,;]+$/, '');
  if (correo) return correo.toLowerCase();
  const tel = t.replace(/[\s.-]/g, '').match(/\+?(56)?9\d{8}/)?.[0];
  return tel || null;
}

/** El texto que recibe el modelo como conocimiento (solo lo de la oficina virtual). */
export function conocimientoParaIa(contenido = CONTENIDO_POR_DEFECTO) {
  const c = mezclarContenido(contenido);
  return [
    'OFICINA VIRTUAL SIMPLE PYME (lo único que vende este chat).',
    `Precios (pago único anticipado por todo el período, sin renovación automática ni devolución por salir antes): ${PLANES_EN_TEXTO}.`,
    `Dirección: ${c.direccion}, ${c.comuna}.`,
    'Incluye: ' + c.prestaciones.map((p) => `${p.titulo}: ${p.texto}`).join(' | '),
    'No incluye: ' + c.exclusiones.join(' | '),
    'Preguntas frecuentes: ' + c.preguntas.map((q) => `${q.p} ${q.r}`).join(' | '),
    `Soporte: ${c.soporteCorreo}.`,
  ].join('\n');
}

export const INSTRUCCIONES_CHAT = `
Eres el asistente web de Simple Pyme y SOLO atiendes consultas sobre la oficina
virtual descrita en el conocimiento. Responde en español de Chile, en dos o tres
frases, tuteando con respeto.
Reglas que no se rompen:
- No escribas precios ni montos: el sistema los agrega.
- No prometas espacios físicos, bodega, sala de reuniones, secretaria ni la
  aprobación de la patente.
- Nunca pidas claves ni contraseñas.
- Si la pregunta no se responde con el conocimiento, o es de otro servicio,
  responde exactamente: [[SIN_RESPUESTA]]
`.trim();

// Montos que el chatbot puede decir: los del sistema. Cualquier otro número con
// signo peso en una respuesta del modelo la invalida.
export const MONTOS_PERMITIDOS = new Set([
  PRECIO_NETO, PRECIO_TOTAL, EQUIVALENTE_MENSUAL, 59500, 6000,
  ...PLANES_OV.flatMap((p) => [p.neto, p.iva, p.total, p.mensual, p.porAno]),
]);
export function respuestaSegura(texto) {
  const t = String(texto ?? '').trim();
  if (!t || /\[\[SIN_RESPUESTA\]\]/.test(t)) return null;
  for (const m of t.matchAll(/\$\s?([\d.]+)/g)) {
    const n = Number(m[1].replace(/\./g, ''));
    if (!MONTOS_PERMITIDOS.has(n)) return null;
  }
  const s = sinTildes(t);
  if (/(te|le) (pido|pedimos|solicito|solicitamos).{0,40}(clave|contrasena)/.test(s)) return null;
  if (/(incluye|tiene|cuenta con|puedes usar).{0,30}(bodega|sala de reuniones|secretaria|escritorio)/.test(s)
      && !/\bno (incluye|tiene|cuenta|puedes)/.test(s)) return null;
  if (/(garantiz|asegur|aprobad).{0,30}patente/.test(s) && !/no (se )?(garantiz|asegur)/.test(s)) return null;
  return t.slice(0, 1200);
}
