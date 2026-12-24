// ============================================================================
// CONTRATOS CON FIRMA PROPIA · las reglas (servidor y pantalla) · 24-12-2026
// ----------------------------------------------------------------------------
// Plantilla: texto simple. «# » al principio de la línea es un título, «- » un
// punto de lista y una línea en blanco separa párrafos. Los datos del cliente
// van como {{razon_social}}. Lo que esté sin definir se escribe [COMPLETAR: …]
// y mientras exista no se puede aprobar.
// ============================================================================
export const TIPO = 'contabilidad';

export const ESTADOS = {
  datos_pendientes: 'Datos pendientes', sin_contrato: 'Sin contrato', por_revisar: 'Pendiente de revisión',
  generado: 'Listo para enviar', enviado: 'Enviado', visto: 'Pendiente de firma', por_validar: 'Por validar',
  observado: 'Observado', error_envio: 'Error de envío', firmado: 'Firmado', rechazado: 'Rechazado', anulado: 'Anulado',
};
/** En curso: mientras haya uno así no se genera otro. */
export const VIVOS = ['por_revisar', 'generado', 'enviado', 'visto', 'por_validar', 'observado', 'error_envio'];
/** El cliente puede abrirlo y firmarlo. */
export const FIRMABLES = ['enviado', 'visto'];
const DESDE = {
  aprobar: ['por_revisar'],
  enviar: ['generado', 'enviado', 'visto', 'error_envio'],
  revocar: ['enviado', 'visto'],
  anular: VIVOS,
  regenerar: ['por_revisar', 'generado', 'observado', 'error_envio', 'enviado', 'visto'],
  validar: ['por_validar'],
  devolver: ['por_validar'],
};
export const puede = (accion, estado) => Boolean(DESDE[accion]?.includes(estado));

/** Planes que no son de contabilidad (se pueden elegir otros en Ajustes). */
export const NO_ES_CONTABILIDAD = /^(OFICINA VIRTUAL|RRHH|FREE|QA-)/i;

export const VARIABLES = [
  ['razon_social', 'Razón social', 'COMERCIAL EJEMPLO SPA'],
  ['rut_empresa', 'RUT de la empresa', '76.123.456-0'],
  ['domicilio', 'Domicilio tributario', 'Avenida Ejemplo 123'],
  ['comuna', 'Comuna', 'Providencia'],
  ['representante', 'Representante legal', 'María Pérez Soto'],
  ['rut_representante', 'RUT del representante', '11.111.111-1'],
  ['correo', 'Correo del firmante', 'maria@ejemplo.cl'],
  ['plan', 'Plan', 'GO'],
  ['valor', 'Valor base del plan, sin IVA', '$30.000'],
  ['fecha', 'Fecha del contrato', '24 de diciembre de 2026'],
  ['inicio_servicio', 'Inicio del servicio', '1 de enero de 2027'],
  ['firmante_empresa', 'Quién firma por nosotros', 'Nombre Apellido'],
  ['rut_firmante_empresa', 'Su RUT', '22.222.222-2'],
].map(([clave, etiqueta, ejemplo]) => ({ clave, etiqueta, ejemplo }));
const CONOCIDAS = new Set(VARIABLES.map((v) => v.clave));
/** Sin esto no se genera, aunque la plantilla no lo use. */
export const OBLIGATORIAS = ['razon_social', 'rut_empresa', 'domicilio', 'comuna', 'representante', 'rut_representante', 'correo', 'plan', 'valor'];
export const nombreVariable = (clave) => VARIABLES.find((v) => v.clave === clave)?.etiqueta || clave;
export const EJEMPLO = Object.fromEntries(VARIABLES.map((v) => [v.clave, v.ejemplo]));

const RE_VAR = /\{\{\s*([a-z_]+)\s*\}\}/gi;
export const variablesUsadas = (texto) => [...new Set([...String(texto || '').matchAll(RE_VAR)].map((m) => m[1].toLowerCase()))];

/** Lo que impide aprobar una plantilla. Vacío = se puede. */
export function problemasDePlantilla({ titulo, cuerpo, precioBase } = {}) {
  const p = [];
  const t = String(cuerpo || '');
  if (!String(titulo || '').trim()) p.push('Falta el título.');
  if (t.trim().length < 200) p.push('El texto es muy corto para ser un contrato.');
  if (t.length > 60_000) p.push('El texto pasa de 60.000 letras.');
  const malas = variablesUsadas(`${titulo} ${t}`).filter((v) => !CONOCIDAS.has(v));
  if (malas.length) p.push(`No existe el dato: ${malas.map((v) => `{{${v}}}`).join(', ')}.`);
  if (/\{\{(?!\s*[a-z_]+\s*\}\})/i.test(t)) p.push('Hay un dato mal escrito: revisa las llaves {{ }}.');
  const sinCompletar = (t.match(/\[COMPLETAR/gi) || []).length;
  if (sinCompletar) p.push(`Quedan ${sinCompletar} partes marcadas [COMPLETAR].`);
  for (const v of ['razon_social', 'rut_empresa', 'representante', 'valor']) if (!variablesUsadas(t).includes(v)) p.push(`El texto no usa {{${v}}} (${nombreVariable(v)}).`);
  if (!(Number(precioBase) > 0)) p.push('Falta el valor base del plan.');
  return p;
}

const vacio = (v) => v === null || v === undefined || !String(v).trim() || /^(sin[ _](direcci[oó]n|especificar|nombre|comuna|dato|registro)|-+|n\/?a)$/i.test(String(v).trim());
export const faltantes = (valores = {}, cuerpo = '') =>
  [...new Set([...OBLIGATORIAS, ...variablesUsadas(cuerpo).filter((v) => CONOCIDAS.has(v))])].filter((v) => vacio(valores[v]));

/** El texto con los datos puestos, en bloques. `tolerante` deja lo que falta entre corchetes. */
export function renderizar(texto, valores = {}, { tolerante = false } = {}) {
  const poner = (t) => t.replace(RE_VAR, (_m, v) => {
    const clave = v.toLowerCase();
    if (!vacio(valores[clave])) return String(valores[clave]).trim();
    if (tolerante) return `[${nombreVariable(clave)}]`;
    throw new Error(`Falta el dato: ${nombreVariable(clave)}`);
  });
  const bloques = [];
  let parrafo = [];
  const cerrar = () => { if (parrafo.length) bloques.push({ tipo: 'parrafo', texto: poner(parrafo.join(' ')) }); parrafo = []; };
  for (const cruda of String(texto || '').replace(/\r\n?/g, '\n').split('\n')) {
    const l = cruda.trim();
    if (!l) cerrar();
    else if (/^#+\s+/.test(l)) { cerrar(); bloques.push({ tipo: 'titulo', texto: poner(l.replace(/^#+\s+/, '')) }); }
    else if (/^[-•]\s+/.test(l)) { cerrar(); bloques.push({ tipo: 'punto', texto: poner(l.replace(/^[-•]\s+/, '')) }); }
    else parrafo.push(l);
  }
  cerrar();
  return bloques;
}

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
export const fechaLarga = (ymd) => { const [a, m, d] = String(ymd || '').slice(0, 10).split('-').map(Number); return a && m && d ? `${d} de ${MESES[m - 1]} de ${a}` : ''; };
export const pesos = (n) => `$${Math.round(Number(n) || 0).toLocaleString('es-CL')}`;

/** m***a@gmail.com: para que el cliente reconozca su correo sin mostrarlo entero. */
export const taparCorreo = (c) => { const [u, d] = String(c || '').split('@'); return d ? `${u.slice(0, 1)}${'•'.repeat(Math.max(2, Math.min(6, u.length - 2)))}${u.length > 2 ? u.slice(-1) : ''}@${d}` : ''; };
/** El primero de los correos de la ficha: a ese se le manda el código. */
export const primerCorreo = (t) => String(t || '').split(/[;,\s]+/).map((x) => x.trim().toLowerCase()).find((x) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x)) || null;

const dias = (desde, hasta) => Math.round((Date.parse(`${hasta}T12:00:00Z`) - Date.parse(`${desde}T12:00:00Z`)) / 86_400_000);
/** Qué toca hoy con un contrato sin firmar: 'recordar', 'alertar' o null. Fechas AAAA-MM-DD de Chile. */
export function loQueToca({ enviadoEl, hoy, plazos = [3, 7, 15], enviados = 0, ultimoEl = null, alertaDias = 30, alertado = false }) {
  if (!enviadoEl || !hoy) return null;
  const van = dias(enviadoEl, hoy);
  if (!alertado && van >= alertaDias) return 'alertar';
  const orden = [...plazos].sort((a, b) => a - b);
  // Si el servidor estuvo caído y vencieron varios plazos, sale UNO, no todos juntos.
  return enviados < orden.length && van >= orden[enviados] && ultimoEl !== hoy && van < alertaDias ? 'recordar' : null;
}
export const leerPlazos = (v) => {
  const n = (Array.isArray(v) ? v : String(v || '').split(/[^\d]+/)).map(Number).filter((x) => Number.isInteger(x) && x >= 1 && x <= 180);
  return [...new Set(n)].sort((a, b) => a - b).slice(0, 6);
};

/**
 * Un punto de partida para gerencia. NO es un contrato aprobado: trae marcas
 * [COMPLETAR] a propósito, para que nadie lo apruebe sin leerlo.
 */
export const MODELO_BASE = `En Santiago, a {{fecha}}, entre [COMPLETAR: razón social y RUT de nuestra empresa], representada por {{firmante_empresa}}, RUT {{rut_firmante_empresa}}, en adelante «Simple Pyme», y {{razon_social}}, RUT {{rut_empresa}}, representada por {{representante}}, RUT {{rut_representante}}, con domicilio en {{domicilio}}, comuna de {{comuna}}, en adelante «el cliente», se acuerda lo siguiente:

# PRIMERO. Servicio
Simple Pyme prestará al cliente el servicio de contabilidad del plan {{plan}}, que incluye:
- [COMPLETAR: qué incluye este plan]

# SEGUNDO. Lo que no incluye
[COMPLETAR: servicios que se cobran aparte]

# TERCERO. Valor y forma de pago
El valor base del plan es de {{valor}} más IVA al mes. [COMPLETAR: cómo cambia según el tramo, plazo de pago y qué pasa si no se paga]

# CUARTO. Obligaciones del cliente
[COMPLETAR: entrega de documentos y plazos]

# QUINTO. Duración y término
El servicio comienza el {{inicio_servicio}}. [COMPLETAR: duración, renovación y aviso para terminar]

# SEXTO. Confidencialidad y datos
[COMPLETAR: uso de las claves y de la información del cliente]

# SÉPTIMO. Firma electrónica
Las partes aceptan firmar este documento con firma electrónica simple, según la Ley 19.799. La identidad del firmante se comprueba con un código enviado a su correo {{correo}}.`;
