// ============================================================================
// PLAN DE COBRANZA · reglas puras · 21-12-2026
// ----------------------------------------------------------------------------
// Los 50 requerimientos de Felipe. Sin base ni navegador: la pantalla y el
// servidor aplican las mismas (qa/casos/cobranza-plan.test.mjs). Todo lo que
// sale solo nace APAGADO.
// ============================================================================
import { diasEntre } from './cobranza.js';

export const PLAN_POR_DEFECTO = {
  // Tope de contactos por cliente, sumando correo y WhatsApp.
  maxSemana: 2,
  horasEntre: 48,
  // Días respecto del vencimiento en que sale el recordatorio por correo.
  secuencia: { activa: false, dias: [-3, 0, 3, 10, 20] },
  // Tarea «llamar» a quien lleva tantos días vencido sin respuesta.
  llamada: { activa: false, dias: 15 },
  reporteSemanal: false,
  metaPct: 90,
  plantillas: {},
};

const entero = (v, min, max, omision) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= min && n <= max ? n : omision;
};

/** Mezcla lo guardado con lo de siempre; un valor fuera de rango no entra. */
export const normalizarPlan = (g = {}) => {
  const d = PLAN_POR_DEFECTO;
  const x = g && typeof g === 'object' ? g : {};
  const dias = [...new Set((Array.isArray(x.secuencia?.dias) ? x.secuencia.dias : d.secuencia.dias)
    .map(Number).filter((n) => Number.isInteger(n) && n >= -15 && n <= 90))].sort((a, b) => a - b);
  const plantillas = {};
  for (const id of Object.keys(PLANTILLAS)) {
    const t = String(x.plantillas?.[id] || '').trim();
    if (t && !errorDePlantilla(t)) plantillas[id] = t.slice(0, 1500);
  }
  return {
    maxSemana: entero(x.maxSemana, 1, 7, d.maxSemana),
    horasEntre: entero(x.horasEntre, 0, 168, d.horasEntre),
    secuencia: { activa: x.secuencia?.activa === true, dias: dias.length ? dias : d.secuencia.dias },
    llamada: { activa: x.llamada?.activa === true, dias: entero(x.llamada?.dias, 1, 90, d.llamada.dias) },
    reporteSemanal: x.reporteSemanal === true,
    metaPct: entero(x.metaPct, 1, 100, d.metaPct),
    plantillas,
  };
};

// ── MENSAJES DE WHATSAPP ────────────────────────────────────────────────────
export const CAMPOS = ['{nombre}', '{empresa}', '{facturas}', '{total}', '{vence}', '{enlace}'];
export const PLANTILLAS = {
  por_vencer: { nombre: 'Por vencer', texto: 'Hola {nombre}, le escribimos de Simple Pyme.\n\nLe recordamos que {facturas} de {empresa} por {total} (IVA incluido) vence el {vence}.\n\n{enlace}\n\nSi ya la pagó, por favor envíenos el comprobante. ¡Gracias!' },
  vencida: { nombre: 'Vencida', texto: 'Hola {nombre}, le escribimos de Simple Pyme.\n\nLe recordamos que {facturas} de {empresa} por {total} (IVA incluido) se encuentra pendiente de pago.\n\n{enlace}\n\nSi ya la pagó, por favor envíenos el comprobante. ¡Gracias!' },
  segundo: { nombre: 'Segundo aviso', texto: 'Hola {nombre}, le volvemos a escribir de Simple Pyme.\n\nTodavía no registramos el pago de {facturas} de {empresa} por {total} (IVA incluido). ¿Nos puede confirmar qué día la pagará?\n\n{enlace}' },
  ultimo: { nombre: 'Último plazo', texto: 'Hola {nombre}, le escribimos de Simple Pyme.\n\n{facturas} de {empresa} por {total} (IVA incluido) sigue pendiente. Para mantener el servicio al día necesitamos el pago hoy. Si tiene algún problema, respóndanos y buscamos una solución.\n\n{enlace}' },
};

/** null si sirve; si no, qué le falta. */
export const errorDePlantilla = (t) => {
  const s = String(t || '');
  if (!s.trim()) return 'El mensaje está vacío.';
  if (s.length > 1500) return 'El mensaje es demasiado largo (máximo 1.500 letras).';
  const malo = (s.match(/\{[^}]*\}/g) || []).find((x) => !CAMPOS.includes(x));
  if (malo) return `«${malo}» no es un campo. Los que hay: ${CAMPOS.join(' ')}`;
  if (!s.includes('{total}') || !s.includes('{facturas}')) return 'Tiene que incluir {facturas} y {total}: si no, el cliente no sabe qué pagar.';
  return null;
};

/** Qué mensaje corresponde según el atraso. */
export const plantillaQueToca = (diasAtraso, yaContactado = 0) =>
  diasAtraso <= 0 ? 'por_vencer' : diasAtraso >= 20 ? 'ultimo' : yaContactado > 0 ? 'segundo' : 'vencida';

const pesos = (n) => `$${Math.round(Number(n) || 0).toLocaleString('es-CL')}`;
const enLista = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} y ${xs.at(-1)}`);

/**
 * El mensaje de UNA o varias facturas del mismo cliente (un solo mensaje con el
 * total, no uno por factura). `facturas`: [{ folio, falta, fechaVencimiento }].
 */
export const armarMensaje = (texto, { nombre = '', empresa = '', facturas = [], enlace = null }) => {
  const total = facturas.reduce((a, f) => a + (Number(f.falta) || 0), 0);
  const folios = facturas.map((f) => f.folio);
  const vence = facturas.map((f) => String(f.fechaVencimiento || '').slice(0, 10)).filter(Boolean).sort()[0];
  const varias = facturas.length > 1;
  let t = String(texto);
  // En plural la concordancia cambia: «las facturas … se encuentran».
  if (varias) t = t.replace(/\bse encuentra pendiente\b/g, 'se encuentran pendientes').replace(/\bsigue pendiente\b/g, 'siguen pendientes')
    .replace(/\bvence el\b/g, 'vencen desde el').replace(/\bSi ya la pagó\b/g, 'Si ya las pagó').replace(/\bqué día la pagará\b/g, 'qué día las pagará');
  const cuales = varias ? `las facturas N° ${enLista(folios)}` : `la factura N° ${folios[0] || ''}`;
  t = t.replace(/(^|\n)\{facturas\}/g, (m, a) => `${a}${cuales[0].toUpperCase()}${cuales.slice(1)}`)
    .replaceAll('{facturas}', cuales)
    .replaceAll('{nombre}', String(nombre || empresa || '').trim())
    .replaceAll('{empresa}', String(empresa || '').trim())
    .replaceAll('{total}', pesos(total))
    .replaceAll('{vence}', vence ? new Date(`${vence}T12:00:00Z`).toLocaleDateString('es-CL', { day: 'numeric', month: 'long', timeZone: 'UTC' }) : '')
    .replaceAll('{enlace}', enlace ? `Puede pagar aquí: ${enlace}` : '');
  return t.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
};

// ── CUÁNDO SE PUEDE ESCRIBIR ────────────────────────────────────────────────
/**
 * Horario de cobranza por WhatsApp: lunes a viernes de 9 a 20 y sábado de 10 a
 * 14, hora de Chile. Nunca domingo ni feriado. null si se puede; si no, por qué.
 */
export const fueraDeHorario = (ahora = new Date(), feriados = new Set()) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago', hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', weekday: 'short' }).formatToParts(ahora).map((x) => [x.type, x.value]));
  const hora = Number(p.hour);
  if (feriados.has(`${p.year}-${p.month}-${p.day}`)) return 'Hoy es feriado: no se manda cobranza.';
  if (p.weekday === 'Sun') return 'Hoy es domingo: no se manda cobranza.';
  if (p.weekday === 'Sat') return hora >= 10 && hora < 14 ? null : 'Los sábados se escribe solo de 10:00 a 14:00.';
  return hora >= 9 && hora < 20 ? null : 'Se escribe de lunes a viernes de 9:00 a 20:00.';
};

/**
 * El tope por cliente. `contactos`: fechas (ISO) de los últimos avisos por
 * correo o WhatsApp. Avisos de la misma hora son UN contacto (tres facturas en
 * una tanda no son tres molestias). null si se puede; si no, por qué.
 */
export const superaTope = (contactos = [], { maxSemana, horasEntre } = PLAN_POR_DEFECTO, ahora = new Date()) => {
  const t = new Date(ahora).getTime();
  const horas = [...new Set(contactos.map((c) => Math.floor(new Date(c).getTime() / 3600000)))]
    .filter((h) => h * 3600000 <= t && t - h * 3600000 < 7 * 86400000).sort((a, b) => b - a);
  if (!horas.length) return null;
  const haceH = Math.floor(t / 3600000) - horas[0];
  if (haceH < horasEntre) return `ya se le escribió hace ${haceH < 24 ? `${Math.max(1, haceH)} h` : `${Math.floor(haceH / 24)} día(s)`} (mínimo ${horasEntre} h entre avisos)`;
  if (horas.length >= maxSemana) return `ya recibió ${horas.length} avisos esta semana (máximo ${maxSemana})`;
  return null;
};

/** ¿Hoy toca el aviso de esta factura? Devuelve el paso (días) o null. */
export const pasoDeSecuencia = (vence, hoy, dias = PLAN_POR_DEFECTO.secuencia.dias) => {
  if (!vence) return null;
  const n = diasEntre(String(vence).slice(0, 10), hoy);
  return dias.includes(n) ? n : null;
};

// ── ACUERDOS EN CUOTAS ──────────────────────────────────────────────────────
const sumarMes = (dia, n) => {
  const [a, m, d] = dia.split('-').map(Number);
  const fin = new Date(Date.UTC(a, m - 1 + n + 1, 0)).getUTCDate();
  return new Date(Date.UTC(a, m - 1 + n, Math.min(d, fin))).toISOString().slice(0, 10);
};
/** Reparte un total en n cuotas mensuales; la última absorbe el redondeo. */
export const armarCuotas = (total, n, primera) => {
  const t = Math.round(Number(total) || 0); const c = Math.round(Number(n));
  if (t <= 0 || !(c >= 2 && c <= 12) || !/^\d{4}-\d{2}-\d{2}$/.test(String(primera || ''))) return [];
  const base = Math.floor(t / c);
  return Array.from({ length: c }, (_, i) => ({ n: i + 1, fecha: sumarMes(primera, i), monto: i === c - 1 ? t - base * (c - 1) : base }));
};
/**
 * Cómo va el acuerdo con lo que el cliente pagó DESDE que se firmó: nadie tiene
 * que ir marcando cuotas. → { cuotas: [{…, estado}], alDia, terminado, proxima }
 */
export const estadoDeAcuerdo = (cuotas = [], pagadoDesde = 0, hoy) => {
  let queda = Math.max(0, Number(pagadoDesde) || 0);
  const lista = cuotas.map((c) => {
    const pagada = queda >= Number(c.monto) - 1;
    queda = Math.max(0, queda - Number(c.monto));
    return { ...c, estado: pagada ? 'pagada' : c.fecha < hoy ? 'vencida' : c.fecha === hoy ? 'hoy' : 'pendiente' };
  });
  return { cuotas: lista, alDia: !lista.some((c) => c.estado === 'vencida'), terminado: lista.length > 0 && lista.every((c) => c.estado === 'pagada'), proxima: lista.find((c) => c.estado !== 'pagada') || null };
};

// ── LO QUE CONTESTA EL CLIENTE ──────────────────────────────────────────────
/** ¿Parece un comprobante? Una imagen o PDF, o que diga que ya pagó. */
export const pareceComprobante = ({ texto = '', tipo = 'text' } = {}) =>
  ['imagen', 'documento'].includes(tipo)
  || /\b(ya (lo |la |los |las )?(pagu[eé]|pagamos|transfer[ií]|deposit[eé]|cancel[eé])|(adjunto|env[ií]o|mando|aqu[ií] (va|est[aá])) (el |mi )?comprobante|pago (realizado|listo|hecho)|transferencia (realizada|lista|hecha))/i.test(String(texto));
/** Pidió que no le escriban más por aquí. */
export const pideNoEscribir = (texto = '') =>
  /\b(no me (escriban|escriba|manden|mande|env[ií]en) (m[aá]s|por (aqu[ií]|ac[aá]|whats?app))|dejen? de (escribir|mandar)me)/i.test(String(texto));

// ── CONTROL ─────────────────────────────────────────────────────────────────
/**
 * CLIENTES QUE EMPIEZAN A ATRASARSE: pagaban a tiempo y sus últimas dos
 * facturas no. `cobros` del más viejo al más nuevo:
 * [{ empresaId, razonSocial, estado, vence, pago }] (días 'AAAA-MM-DD').
 */
export const empiezanAAtrasarse = (cobros = [], hoy, gracia = 3) => {
  const por = new Map();
  for (const c of cobros) {
    if (!c.vence || ['POR_EMITIR', 'ANULADA'].includes(c.estado)) continue;
    const tarde = c.estado === 'PAGADA' ? (c.pago ? diasEntre(c.vence, c.pago) > gracia : false) : diasEntre(c.vence, hoy) > gracia;
    if (c.estado !== 'PAGADA' && c.vence >= hoy) continue;                 // todavía en plazo: no dice nada
    if (!por.has(c.empresaId)) por.set(c.empresaId, { empresaId: c.empresaId, razonSocial: c.razonSocial, h: [] });
    por.get(c.empresaId).h.push(tarde);
  }
  return [...por.values()].filter(({ h }) => h.length >= 6 && h.at(-1) && h.at(-2) && h.slice(-6, -2).filter(Boolean).length <= 1)
    .map(({ empresaId, razonSocial, h }) => ({ empresaId, razonSocial, aTiempo: h.slice(0, -2).filter((x) => !x).length, tarde: 2 }));
};

/**
 * QUÉ CANAL FUNCIONA: de los avisos que ya cumplieron 7 días, cuántos se
 * pagaron en esos 7 días. `avisos`: [{ tipo, cobroId, fecha, pago }].
 * Es una pista, no una prueba: al que paga solo también se le avisó.
 */
export const eficaciaPorCanal = (avisos = [], hoy) => {
  const r = {};
  const vistos = new Set();
  for (const a of avisos) {
    if (!['correo', 'whatsapp', 'llamada'].includes(a.tipo) || diasEntre(a.fecha, hoy) < 7) continue;
    if (a.pago && a.pago < a.fecha) continue;
    const k = `${a.tipo}|${a.cobroId}|${a.fecha}`;
    if (vistos.has(k)) continue;
    vistos.add(k);
    const x = (r[a.tipo] ||= { avisos: 0, pagaron: 0 });
    x.avisos += 1;
    if (a.pago && diasEntre(a.fecha, a.pago) <= 7) x.pagaron += 1;
  }
  return Object.entries(r).map(([tipo, x]) => ({ tipo, ...x, pct: Math.round((x.pagaron / x.avisos) * 100) })).sort((a, b) => b.pct - a.pct);
};

// ── CASOS (disputa, suspensión, incobrable, no escribir, comprobante, acuerdo) ─
export const CASOS = {
  disputa:      { nombre: 'En disputa',            porFactura: true,  aprueba: false, frena: true },
  suspension:   { nombre: 'Suspensión',            porFactura: false, aprueba: true,  frena: false },
  incobrable:   { nombre: 'Incobrable',            porFactura: true,  aprueba: true,  frena: true },
  sin_whatsapp: { nombre: 'No escribir por WhatsApp', porFactura: false, aprueba: false, frena: false },
  comprobante:  { nombre: 'Comprobante por revisar', porFactura: false, aprueba: false, frena: true },
  acuerdo:      { nombre: 'Acuerdo en cuotas',     porFactura: false, aprueba: false, frena: true },
};
/** Los que necesitan visto bueno parten «pedido»; los demás valen al tiro. */
export const estadoInicialDeCaso = (tipo) => (CASOS[tipo]?.aprueba ? 'pedido' : 'aprobado');

/**
 * POR QUÉ NO SE LE COBRA HOY A ESTA FACTURA, o null. Lo usan el correo, el
 * WhatsApp y la secuencia, para que los tres digan lo mismo.
 */
export const motivoDeFreno = (cobro, { casos = [], promesa = null } = {}, hoy) => {
  for (const c of casos) {
    if (c.estado !== 'aprobado' || !CASOS[c.tipo]?.frena) continue;
    if (c.cobroId && c.cobroId !== cobro.id) continue;
    if (c.tipo === 'disputa') return 'está en disputa: se revisa antes de cobrar';
    if (c.tipo === 'incobrable') return 'se dio por incobrable';
    if (c.tipo === 'comprobante') return 'mandó un comprobante que falta revisar';
    if (c.tipo === 'acuerdo' && c.acuerdo?.alDia !== false) return 'tiene un acuerdo en cuotas al día';
  }
  if (promesa && promesa >= hoy) return `prometió pagar el ${promesa.split('-').reverse().join('-')}`;
  return null;
};
