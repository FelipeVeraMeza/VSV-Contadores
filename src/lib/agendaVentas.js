// ============================================================================
// AGENDA DE VENTAS · LO PURO · 16-12-2026
// ----------------------------------------------------------------------------
// Pedido de Felipe (16-12-2026): «que la IA venda, que pueda agendar una
// reunión con el sistema Octopus, y una landing para que la persona se meta».
//
// Hasta hoy la IA de WhatsApp decía «No hay agenda conectada» y solo dejaba
// una SOLICITUD de reunión: alguien tenía que escribirle después para ponerse
// de acuerdo en la hora, y en ese ida y vuelta se enfriaba la venta. Ahora:
//
//   1. el servidor calcula las horas LIBRES de quien atiende (su agenda de
//      reuniones en Octopus), con las mismas reglas que el portal del cliente;
//   2. la IA ofrece dos o tres de esas horas, exactas, y el cliente elige;
//   3. la IA deja [[AGENDAR: AAAA-MM-DD HH:MM | motivo]] y el SERVIDOR crea la
//      reunión (videollamada de Octopus), revisa que siga libre y manda la
//      confirmación con el enlace. La IA nunca escribe el enlace ni confirma.
//
// La landing pública (/agendar) usa estas mismas reglas.
//
// Decisiones (16-12-2026, como jefe de proyecto):
//   · Reunión de venta: 15 minutos, cada 15 (Felipe, 16-12-2026), POR VIDEOLLAMADA. La dirección de Padre
//     Mariano es una oficina virtual sin salas ni atención de público: no se
//     ofrece reunión presencial; si el cliente la pide, la coordina el equipo.
//   · Horario: el del portal (lunes a viernes, 9:30 a 17:00, 2 horas de aviso).
//   · A la IA se le ofrecen máximo 3 horas, en días distintos, mañana y tarde.
//
// Todo lo de acá es puro (sin base ni red): lo prueba
// qa/casos/agenda-ventas.test.mjs.
// ============================================================================
import { instanteChile, sumarDias, hoyChile } from './hoyChile.js';

export const REGLAS_AGENDA = {
  desdeMin: 570,        // 9:30
  hastaMin: 1020,       // la reunión termina a las 17:00
  pasoMin: 15,
  duracionMin: 15,
  avisoMinHoras: 2,
  diasHabiles: 10,      // cuántos días hábiles se muestran
};

const hhmm = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

// Feriados nacionales que caen en días hábiles cercanos. Solo los que la
// agenda puede llegar a mostrar (diciembre 2026 a marzo 2027); se agregan al
// actualizar el año. Un feriado que falte solo ofrece una hora que el equipo
// rechaza: nada se rompe.
export const FERIADOS = new Set(['2026-12-08', '2026-12-25', '2027-01-01']);

/** Día de la semana (0 = domingo) de «AAAA-MM-DD», sin depender de la zona. */
const diaSemana = (dia) => new Date(`${dia}T12:00:00Z`).getUTCDay();
export const esDiaHabil = (dia) => { const d = diaSemana(dia); return d !== 0 && d !== 6 && !FERIADOS.has(dia); };

/** Los próximos `n` días hábiles desde `hoy` (incluido si es hábil). */
export function diasHabiles(hoy, n = REGLAS_AGENDA.diasHabiles) {
  const out = [];
  for (let i = 0; out.length < n && i < n * 3; i++) {
    const d = sumarDias(hoy, i);
    if (esDiaHabil(d)) out.push(d);
  }
  return out;
}

/**
 * Todas las horas en que se PODRÍA agendar (sin mirar la agenda de nadie):
 * días hábiles, de 9:30 a 17:00 (la última empieza a las 16:45), con al menos
 * 2 horas de aviso.
 * @returns {Array<{ dia: string, hora: string, iniciaAt: string }>}
 */
export function horasPosibles(ahora = new Date(), reglas = REGLAS_AGENDA) {
  const hoy = ahora.toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
  const limite = ahora.getTime() + reglas.avisoMinHoras * 3600e3;
  const out = [];
  for (const dia of diasHabiles(hoy, reglas.diasHabiles)) {
    for (let m = reglas.desdeMin; m + reglas.duracionMin <= reglas.hastaMin; m += reglas.pasoMin) {
      const t = instanteChile(dia, Math.floor(m / 60), m % 60);
      if (t && t.getTime() >= limite) out.push({ dia, hora: hhmm(m), iniciaAt: t.toISOString() });
    }
  }
  return out;
}

/**
 * Las posibles menos las que chocan con una reunión ya tomada.
 * @param ocupados  [{ inicio: Date|string, fin: Date|string }]
 */
export function horasLibres(posibles = [], ocupados = [], duracionMin = REGLAS_AGENDA.duracionMin) {
  const tramos = ocupados.map((o) => [new Date(o.inicio).getTime(), new Date(o.fin).getTime()]);
  return posibles.filter((p) => {
    const a = new Date(p.iniciaAt).getTime();
    const b = a + duracionMin * 60e3;
    return !tramos.some(([x, y]) => a < y && b > x);
  });
}

/**
 * Las que se le ofrecen en el chat: hasta `n`, en días distintos, alternando
 * mañana y tarde (a uno le acomoda temprano, a otro después de almuerzo). Se
 * prefieren las 10:00, 12:00, 15:00 y 16:00 por sobre las horas raras.
 */
const PREFERIDAS_MANANA = ['10:00', '11:00', '10:30', '12:00', '09:30', '11:30', '12:30'];
const PREFERIDAS_TARDE = ['15:00', '16:00', '15:30', '14:30', '16:30', '14:00', '13:00', '13:30'];
export function opcionesParaChat(libres = [], n = 3) {
  const porDia = new Map();
  for (const h of libres) {
    if (!porDia.has(h.dia)) porDia.set(h.dia, []);
    porDia.get(h.dia).push(h);
  }
  const out = [];
  let manana = true;
  for (const [, horas] of porDia) {
    if (out.length >= n) break;
    const orden = manana ? [...PREFERIDAS_MANANA, ...PREFERIDAS_TARDE] : [...PREFERIDAS_TARDE, ...PREFERIDAS_MANANA];
    const elegida = orden.map((x) => horas.find((h) => h.hora === x)).find(Boolean) || horas[0];
    // La próxima, en el otro tramo de la que se eligió de verdad (si hoy solo
    // quedaba la tarde, mañana se ofrece en la mañana).
    if (elegida) { out.push(elegida); manana = elegida.hora >= '13:00'; }
  }
  return out;
}

const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

/** «martes 17 de diciembre». */
export function fechaLarga(dia) {
  const [, m, d] = dia.split('-').map(Number);
  return `${DIAS[diaSemana(dia)]} ${d} de ${MESES[m - 1]}`;
}

/** «mañana miércoles 17 de diciembre a las 10:00», como lo diría una persona. */
export function etiquetaHorario({ dia, hora }, hoy = hoyChile()) {
  const antes = dia === hoy ? 'hoy ' : dia === sumarDias(hoy, 1) ? 'mañana ' : '';
  return `${antes}${fechaLarga(dia)} a las ${hora}`;
}

/**
 * El bloque que lee la IA antes de responder. Las horas van con su CÓDIGO
 * exacto (AAAA-MM-DD HH:MM): la IA lo copia en la marca y el servidor no
 * tiene que adivinar qué quiso decir «el martes en la mañana».
 */
export function textoAgendaParaIA(opciones = [], { conQuien = null, hoy = hoyChile() } = {}) {
  if (!opciones.length) {
    return 'AGENDA DE REUNIONES: no hay horas libres en los próximos días. Si quiere una reunión, deja la solicitud con [[PASAR: reunión: <motivo>]].';
  }
  return [
    `AGENDA DE REUNIONES (horas libres reales${conQuien ? ` de ${conQuien}` : ''}, videollamada de ${REGLAS_AGENDA.duracionMin} minutos). Hoy es ${fechaLarga(hoy)}.`,
    ...opciones.map((o) => `- ${etiquetaHorario(o, hoy)} → código ${o.dia} ${o.hora}`),
    'Ofrece solo estas horas. Si ninguna le sirve, pregunta qué día y si prefiere mañana o tarde; el sistema te mostrará otras.',
  ].join('\n');
}

/**
 * [[AGENDAR: 2026-12-17 10:00 | quiere revisar contabilidad de su SpA]]
 * @returns {{ dia: string, hora: string, motivo: string } | null}
 */
export function leerMarcaAgendar(texto = '') {
  const m = String(texto).match(/\[\[\s*AGENDAR\s*:\s*(\d{4}-\d{2}-\d{2})[ T](\d{1,2}):(\d{2})\s*(?:\|\s*([^\]]*?))?\s*\]\]/i);
  if (!m) return null;
  const hora = `${m[2].padStart(2, '0')}:${m[3]}`;
  return { dia: m[1], hora, motivo: String(m[4] || '').replace(/\s+/g, ' ').trim().slice(0, 200) || 'conocer los servicios' };
}

/** Por qué no se puede agendar esa hora, o null. Las mismas reglas de arriba. */
export function problemaDeHora({ dia, hora }, ahora = new Date(), reglas = REGLAS_AGENDA) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dia)) || !/^\d{2}:\d{2}$/.test(String(hora))) return 'La fecha no es válida.';
  const [hh, mm] = hora.split(':').map(Number);
  const t = instanteChile(dia, hh, mm);
  if (!t) return 'La fecha no es válida.';
  if (!esDiaHabil(dia)) return 'Las reuniones son de lunes a viernes hábiles.';
  const min = hh * 60 + mm;
  if (min < reglas.desdeMin || min + reglas.duracionMin > reglas.hastaMin || (min - reglas.desdeMin) % reglas.pasoMin) {
    return `El horario es de ${hhmm(reglas.desdeMin)} a ${hhmm(reglas.hastaMin)}, cada ${reglas.pasoMin} minutos.`;
  }
  if (t.getTime() < ahora.getTime() + reglas.avisoMinHoras * 3600e3) return `Se agenda con al menos ${reglas.avisoMinHoras} horas de aviso.`;
  const hoy = ahora.toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
  if (dia > sumarDias(hoy, 60)) return 'Se puede agendar hasta 60 días adelante.';
  return null;
}

// ---------------------------------------------------------------------------
// LA LANDING
// ---------------------------------------------------------------------------
export const SERVICIOS_AGENDA = [
  { id: 'contabilidad', nombre: 'Contabilidad mensual', resumen: 'IVA, F29, libros y renta al día, con un contador que conoce tu empresa.' },
  { id: 'creacion', nombre: 'Crear mi empresa', resumen: 'Constitución, inicio de actividades y lo necesario para empezar a facturar.' },
  { id: 'oficina_virtual', nombre: 'Oficina virtual', resumen: 'Domicilio tributario y comercial en Providencia, con recepción de correspondencia.' },
  { id: 'rrhh', nombre: 'Remuneraciones', resumen: 'Contratos, liquidaciones y Previred de tus trabajadores.' },
  { id: 'otro', nombre: 'Otra consulta', resumen: 'Renta, regularizar atrasos con el SII, marca, auditoría u otro tema.' },
];
const SERVICIO_POR_ID = Object.fromEntries(SERVICIOS_AGENDA.map((s) => [s.id, s]));

const CORREO = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Teléfono móvil chileno → 9 dígitos que empiezan con 9, o null. */
export function movilChileno(texto) {
  let d = String(texto || '').replace(/\D/g, '');
  if (d.startsWith('56') && d.length === 11) d = d.slice(2);
  return d.length === 9 && d.startsWith('9') ? d : null;
}

/**
 * Lo que manda la landing, limpio. Devuelve { ok, datos } o { ok:false, error }.
 * `sitio` es la trampa para robots (un campo oculto que una persona no llena).
 */
export function validarReservaPublica(c = {}) {
  if (String(c.sitio || '').trim()) return { ok: false, error: 'No se pudo enviar.' };
  const nombre = String(c.nombre || '').replace(/\s+/g, ' ').trim();
  if (nombre.length < 3 || nombre.length > 100 || !/[a-záéíóúñ]/i.test(nombre)) return { ok: false, error: 'Escribe tu nombre.' };
  const telefono = movilChileno(c.telefono);
  if (!telefono) return { ok: false, error: 'Escribe un celular chileno de 9 dígitos (9 XXXX XXXX).' };
  const correo = String(c.correo || '').trim().toLowerCase();
  if (correo && (!CORREO.test(correo) || correo.length > 120)) return { ok: false, error: 'El correo no es válido.' };
  const servicio = SERVICIO_POR_ID[c.servicio];
  if (!servicio) return { ok: false, error: 'Elige de qué quieres hablar.' };
  const mensaje = String(c.mensaje || '').replace(/\s+/g, ' ').trim().slice(0, 500);
  const m = String(c.iniciaAt || '').match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})$/);
  if (!m) return { ok: false, error: 'Elige un día y una hora.' };
  return { ok: true, datos: { nombre, telefono, correo: correo || null, servicio, mensaje, dia: m[1], hora: m[2] } };
}

/** Los días con sus horas, para la grilla de la landing. */
export function agruparPorDia(libres = [], hoy = hoyChile()) {
  const out = [];
  for (const h of libres) {
    let d = out.find((x) => x.dia === h.dia);
    if (!d) {
      const [, m, n] = h.dia.split('-').map(Number);
      const nombre = h.dia === hoy ? 'Hoy' : h.dia === sumarDias(hoy, 1) ? 'Mañana' : DIAS[diaSemana(h.dia)].replace(/^./, (c) => c.toUpperCase());
      d = { dia: h.dia, nombre, fecha: `${n} de ${MESES[m - 1]}`, horas: [] };
      out.push(d);
    }
    d.horas.push(h.hora);
  }
  return out;
}

// ---------------------------------------------------------------------------
// LA SALA DE LA REUNIÓN (/reunion/:token) · 16-12-2026
// ---------------------------------------------------------------------------
/** El día y la hora de Chile de un instante: { dia: 'AAAA-MM-DD', hora: 'HH:MM' }. */
export function diaHoraChile(instante) {
  const t = new Date(instante);
  if (Number.isNaN(t.getTime())) return null;
  const [dia, hora] = t.toLocaleString('sv-SE', { timeZone: 'America/Santiago', hour12: false }).split(' ');
  return { dia, hora: hora.slice(0, 5) };
}

// La sala se abre 10 minutos antes (para probar cámara y micrófono) y se
// cierra una hora después del término (las reuniones se alargan).
export const SALA_ABRE_MIN = 10;
export const SALA_CIERRA_MIN = 60;

/**
 * En qué momento está la sala para el cliente:
 *   'cancelada' | 'terminada' | 'antes' (todavía no abre) | 'abierta'.
 */
export function momentoSala({ iniciaAt, duracionMin, estado }, ahora = new Date()) {
  if (estado === 'cancelada') return 'cancelada';
  if (estado === 'terminada') return 'terminada';
  const a = new Date(iniciaAt).getTime();
  if (!Number.isFinite(a)) return 'terminada';
  const fin = a + (Number(duracionMin) || REGLAS_AGENDA.duracionMin) * 60e3;
  if (ahora.getTime() > fin + SALA_CIERRA_MIN * 60e3) return 'terminada';
  return ahora.getTime() >= a - SALA_ABRE_MIN * 60e3 ? 'abierta' : 'antes';
}

/**
 * El cliente puede cambiar la hora hasta que la reunión empieza: mejor que la
 * mueva a último momento a que no llegue. La hora NUEVA sí respeta el aviso.
 */
export function puedeCambiarHora({ iniciaAt, estado }, ahora = new Date()) {
  return estado === 'agendada' && new Date(iniciaAt).getTime() > ahora.getTime();
}
