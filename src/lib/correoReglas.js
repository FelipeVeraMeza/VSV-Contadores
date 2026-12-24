// ============================================================================
// AUTOMATIZACIONES DE CORREO · las reglas puras · 05-12-2026
// El motor está en services/correo/reglas.js. Todas parten APAGADAS.
// ============================================================================

import { separarImagenes, tieneImagen } from './correoImagenes.js';

// cliente: true = le escribe a un cliente sola.
export const REGLAS = [
  { clave: 'ov_seguimiento', grupo: 'Ventas', cliente: true, nombre: 'Seguimiento de la oficina virtual por correo y WhatsApp', que: 'A quien no terminó de pagar: correo y WhatsApp a las 2 horas y después cada 2 días, máximo 3 veces. Incluye a quienes quedaron sin pagar en los últimos 14 días. La IA contesta si responde por WhatsApp. Reemplaza a «Invitar a terminar».' },
  { clave: 'ov_invitar', grupo: 'Ventas', cliente: true, nombre: 'Invitar a terminar la oficina virtual', que: 'A las 24 horas, a quien llegó al pago y no pagó.' },
  { clave: 'ov_llamar', grupo: 'Ventas', nombre: 'Recordar llamarlo', que: 'Al tercer día sin pagar, crea una tarea para contactarlo.' },
  { clave: 'ov_volvio', grupo: 'Ventas', nombre: 'Avisar si vuelve', que: 'Te avisa cuando alguien invitado abre de nuevo su solicitud.' },
  { clave: 'bienvenida', grupo: 'Ventas', cliente: true, nombre: 'Bienvenida a clientes nuevos', que: 'Tres correos: día 1, 7 y 30.' },
  { clave: 'ov_contabilidad', grupo: 'Ventas', cliente: true, nombre: 'Ofrecer contabilidad tras la oficina virtual', que: 'A los 15 días de contratarla.' },
  { clave: 'empresa_contabilidad', grupo: 'Ventas', cliente: true, nombre: 'Ofrecer contabilidad tras crear la empresa', que: 'A los 7 días, si el servicio está en su ficha.' },
  { clave: 'aniversario', grupo: 'Ventas', cliente: true, nombre: 'Saludo de aniversario', que: 'Cada año, en la fecha de su primera factura.' },
  { clave: 'clic_tarea', grupo: 'Ventas', nombre: 'Tarea si hizo clic y no respondió', que: 'A los 2 días. Necesita las métricas de Resend.' },
  { clave: 'flow_aprobar', grupo: 'Cobranza', nombre: 'Aprobar pagos de Flow exactos', que: 'Solo los que calzan justo con su factura. El resto queda en la bandeja.' },
  { clave: 'correo_nuevo', grupo: 'Control', nombre: 'Revisar correos de clientes nuevos', que: 'Te avisa si la dirección está mal escrita o su dominio no recibe correos.' },
  { clave: 'resend_vigila', grupo: 'Control', nombre: 'Vigilar los envíos', que: 'Te avisa si fallan varios correos o Resend deja de informar entregas.' },
  { clave: 'prueba_diaria', grupo: 'Control', nombre: 'Correo de prueba diario', que: 'A las 9:00 envía uno a tu casilla de respuesta y avisa si no llega.' },
  { clave: 'tope_mensual', grupo: 'Control', nombre: 'Máximo de correos al mes', que: 'No ofrece servicios a quien ya recibió esa cantidad en 30 días.', numero: { campo: 'max', defecto: 8, min: 1, max: 60 } },
  { clave: 'doble_aprobacion', grupo: 'Control', nombre: 'Segunda aprobación', que: 'Otro administrador aprueba los avisos de suspensión y los envíos a más de esta cantidad.', numero: { campo: 'desde', defecto: 50, min: 1, max: 1000 } },
  { clave: 'permiso_masivo', grupo: 'Control', nombre: 'Limitar quién envía masivos', que: 'Solo las personas elegidas pueden enviar.', personas: true },
];
export const reglaDe = (clave) => REGLAS.find((r) => r.clave === clave) || null;
export const numeroDe = (clave, config = {}) => {
  const n = reglaDe(clave)?.numero;
  if (!n) return null;
  const v = Number(config?.[n.campo]);
  return Number.isInteger(v) && v >= n.min && v <= n.max ? v : n.defecto;
};

// «FERNANDA LUCIA COLPIANTE» → «Fernanda»
export const primerNombre = (nombre) => {
  const p = String(nombre || '').trim().split(/\s+/)[0] || '';
  return /^[\p{L}'’-]{2,}$/u.test(p) ? p[0].toUpperCase() + p.slice(1).toLowerCase() : '';
};

// ---- Direcciones mal escritas ------------------------------------------------
const DOMINIOS = ['gmail.com', 'hotmail.com', 'outlook.com', 'yahoo.com', 'icloud.com', 'live.com', 'hotmail.es', 'outlook.es', 'yahoo.es', 'live.cl'];
// Distancia con intercambio: «gmial» está a un paso de «gmail».
const distancia = (a, b) => {
  const m = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) m[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    m[i][j] = Math.min(m[i - 1][j] + 1, m[i][j - 1] + 1, m[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) m[i][j] = Math.min(m[i][j], m[i - 2][j - 2] + 1);
  }
  return m[a.length][b.length];
};
/** Devuelve la dirección corregida si parece un error de tipeo, o null. */
export function sugerirCorreo(correo) {
  const [usuario, dominio] = String(correo || '').trim().toLowerCase().split('@');
  if (!usuario || !dominio || DOMINIOS.includes(dominio)) return null;
  const cerca = DOMINIOS.find((d) => distancia(dominio, d) === 1);
  return cerca ? `${usuario}@${cerca}` : null;
}

// ---- Revisión antes de enviar ------------------------------------------------
export function revisarCorreo(asunto = '', crudo = '') {
  const avisos = [];
  // Las imágenes viajan aparte: su peso no cuenta para el corte de Gmail.
  const html = separarImagenes(crudo).cuerpo;
  const texto = String(html).replace(/<[^>]+>/g, ' ');
  const letras = asunto.replace(/\{\{.*?\}\}/g, '').replace(/[^\p{L}]/gu, '');
  if (letras.length > 8 && letras === letras.toUpperCase()) avisos.push('El asunto está todo en mayúsculas.');
  if (asunto.length > 80) avisos.push('El asunto es largo: en el celular se corta.');
  if ((`${asunto} ${texto}`.match(/!/g) || []).length > 3) avisos.push('Tiene muchos signos de exclamación.');
  const spam = `${asunto} ${texto}`.match(/gratis|100%|oferta imperdible|gana dinero|haz clic aquí|urgente|última oportunidad/gi);
  if (spam) avisos.push(`Suena a spam: ${[...new Set(spam.map((s) => s.toLowerCase()))].join(', ')}.`);
  const enlaces = [...String(html).matchAll(/href=["']([^"']*)["']/gi)].map((m) => m[1]);
  if (enlaces.some((u) => /^http:\/\//i.test(u))) avisos.push('Hay un enlace sin https.');
  if (enlaces.some((u) => !u.trim() || u === '#' || /localhost|127\.0\.0\.1/i.test(u) || /^https?:\/\/?$/i.test(u))) avisos.push('Hay un enlace que no lleva a ninguna parte.');
  if (html.length > 100000) avisos.push('El correo es muy pesado: Gmail lo va a cortar.');
  if (tieneImagen(html) && texto.replace(/&nbsp;|\s/g, '').length < 20) avisos.push('Es solo una imagen. Agrega una línea de texto: baja el riesgo de caer en spam.');
  return avisos;
}

// ---- Recordatorios por etapa --------------------------------------------------
/** 1 = primer aviso, 2 = segundo, 3 = último. `previos` = avisos ya enviados de ESA factura. */
export const etapaRecordatorio = (previos, vencida) => (!vencida || !previos ? 1 : previos === 1 ? 2 : 3);
// El CORREO del recordatorio ya no cambia por etapa (08-12-2026, Felipe:
// «siempre un mismo correo»). Antes el 2.º y 3.º aviso tenían otro asunto y
// otra entrada; el texto único vive en recordatorio_pago.mjs. La etapa queda
// solo como dato de cuántas veces se avisó.

// ---- Un solo diseño -----------------------------------------------------------
const MARCA = 'border-bottom:3px solid #1fa34a';
const CON_MARCA = new Set(['campana', 'recordatorio', 'factura', 'aviso_pago', 'aviso_f29', 'aviso_declaracion', 'suspension', 'cotizacion', 'reunion', 'automatico']);
/** La misma cabecera que ya usa la oficina virtual. Las respuestas personales van sin ella. */
export function conMarca(html, tipo) {
  if (!html || !CON_MARCA.has(tipo) || html.includes(MARCA)) return html;
  return `<div style="max-width:600px;font-family:system-ui,-apple-system,'Segoe UI',Arial,sans-serif"><div style="${MARCA};padding:10px 0;margin-bottom:18px;font-size:17px;font-weight:600;color:#2f3a40">Oficinas Tributarias <span style="color:#1fa34a">Simple Pyme</span></div>${html}</div>`;
}

// ---- La hora en que suele abrir -------------------------------------------------
/** Próxima vez que sean las `hora`:00 en Chile (entre 8 y 20), al menos en 5 minutos. */
export function proximaHora(hora, ahora = new Date()) {
  const h = Math.min(20, Math.max(8, Number.isFinite(hora) ? hora : 10));
  const enChile = (d) => Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Santiago', hour: '2-digit', hourCycle: 'h23' }).format(d));
  const d = new Date(ahora); d.setUTCMinutes(0, 0, 0);
  for (let i = 0; i < 49; i++, d.setTime(d.getTime() + 36e5)) if (enChile(d) === h && d - ahora > 5 * 60e3) return d.toISOString();
  return null;
}

/** Cuánto interés muestra un cliente: «me interesa» pesa más que un clic, y un clic más que abrir. */
export const puntajeInteres = ({ intereses = 0, clics = 0, abiertos = 0 }) => intereses * 10 + clics * 3 + abiertos;
