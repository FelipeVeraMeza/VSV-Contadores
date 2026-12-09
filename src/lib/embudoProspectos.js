// =============================================================================
// EL EMBUDO DE PROSPECTOS · 08-12-2026
// -----------------------------------------------------------------------------
// Una sola regla, la misma en la pantalla y en el servidor (docs/prospectos-
// requerimientos.md). Funciones puras: sin base, sin red, sin fecha del reloj
// salvo la que se pase.
//
// Decisiones de Felipe del 08-12-2026 («si dale full»):
//   · Etapas: Nuevo · Contactado · Propuesta enviada · Negociando · Ganado · Perdido.
//   · Tope de reactivación por WhatsApp: 25 por día y por persona.
//   · 3 intentos sin respuesta en 14 días → se PROPONE perder (no se pierde solo).
//   · Activo e Inactivo salen de Prospectos (son clientes).
// =============================================================================

export const ETAPAS = ['Nuevo', 'Contactado', 'Propuesta enviada', 'Negociando', 'Ganado', 'Perdido'];
export const ETAPAS_ABIERTAS = ['Nuevo', 'Contactado', 'Propuesta enviada', 'Negociando'];

// Los nombres que ya están escritos en la base (lista del 31-08-2026, el
// importador y el bot de WhatsApp). No se reescriben: se leen así.
const ETAPA_ANTIGUA = {
  'por contactar': 'Nuevo',
  'en conversación': 'Contactado',
  'en conversacion': 'Contactado',
  'reunión': 'Negociando',
  'reunion': 'Negociando',
  'en pausa': 'Contactado',
};

const norm = (v) => String(v ?? '').trim().toLowerCase();

/** La etapa del embudo de una persona, con los nombres nuevos. */
export function etapaDe(p = {}) {
  const estado = norm(p.estado);
  if (estado === 'activo') return 'Ganado';
  if (estado === 'perdido' || estado === 'inactivo') return 'Perdido';
  const crudo = norm(p.estadoComercial ?? p.estado_comercial);
  const nueva = ETAPAS.find((e) => norm(e) === crudo);
  if (nueva) return nueva;
  return ETAPA_ANTIGUA[crudo] || 'Nuevo';
}

/**
 * ¿Pasar de `actual` a `nueva` es avanzar? Solo dentro de las etapas abiertas:
 * Ganado y Perdido los decide una persona y nada automático los mueve.
 */
export function avanza(actual, nueva) {
  const a = ETAPAS_ABIERTAS.indexOf(etapaDe({ estadoComercial: actual }));
  const n = ETAPAS_ABIERTAS.indexOf(etapaDe({ estadoComercial: nueva }));
  return a >= 0 && n > a;
}

// ---- Por qué se pierde ---------------------------------------------------------
// Lista cerrada: con texto libre quedaron 132 «Cambio manual» y nadie aprende nada.
export const MOTIVOS_PERDIDA = [
  'No responde', 'Precio', 'Eligió a otro', 'No califica',
  'Solo consultaba', 'Ya tiene contador', 'Otro',
];

/** «Precio · le pareció caro el plan» → { motivo: 'Precio', detalle: '…' } */
export function leerMotivo(texto = '') {
  const t = String(texto || '').trim();
  const [cabeza, ...resto] = t.split(' · ');
  const motivo = MOTIVOS_PERDIDA.find((m) => norm(m) === norm(cabeza));
  if (motivo) return { motivo, detalle: resto.join(' · ') || null };
  if (/dejaron de contestar|no contesta|no respond/i.test(t)) return { motivo: 'No responde', detalle: t };
  if (!t || /^cambio manual/i.test(t)) return { motivo: 'Sin motivo', detalle: null };
  return { motivo: 'Otro', detalle: t };
}

export const textoMotivo = (motivo, detalle) =>
  [MOTIVOS_PERDIDA.includes(motivo) ? motivo : 'Otro', String(detalle || '').trim()].filter(Boolean).join(' · ');

// ---- Intentos de contacto ------------------------------------------------------
export const CANALES = { whatsapp: 'WhatsApp', llamada: 'Llamada', correo: 'Correo' };
export const RESULTADOS = {
  respondio: 'Respondió',
  agendado: 'Agendó una reunión',
  no_contesta: 'No contesta',
  no_interesa: 'No le interesa',
  numero_malo: 'Número equivocado',
  enviado: 'Mensaje enviado',
};
// El resultado que dice «hubo conversación» (mueve a Contactado).
export const RESULTADO_CON_RESPUESTA = new Set(['respondio', 'agendado']);

export const TOPE_REACTIVACION_DIA = 25;
export const INTENTOS_PARA_PROPONER = 3;
export const DIAS_VENTANA_INTENTOS = 14;

// Los intentos se guardan como acciones completadas con este título, así el
// historial los muestra solos y no hace falta una tabla nueva.
export const PREFIJO_INTENTO = 'Intento · ';
export const tituloIntento = (canal, resultado) =>
  `${PREFIJO_INTENTO}${CANALES[canal] || 'Contacto'} · ${RESULTADOS[resultado] || 'Contacto'}`;
export function leerIntento(titulo = '') {
  const t = String(titulo || '');
  if (!t.startsWith(PREFIJO_INTENTO)) return null;
  const [, canalTxt, resTxt] = t.split(' · ');
  const canal = Object.keys(CANALES).find((k) => CANALES[k] === canalTxt) || null;
  const resultado = Object.keys(RESULTADOS).find((k) => RESULTADOS[k] === resTxt) || null;
  return { canal, resultado };
}

/**
 * ¿Se propone perderlo? 3 intentos sin respuesta en la ventana y sin que haya
 * escrito después del primero de ellos.
 * @param {{intentosSinRespuesta:number, primerIntentoAt?:string, ultimaRespuestaAt?:string}} x
 */
export function proponerPerdida({ intentosSinRespuesta = 0, primerIntentoAt = null, ultimaRespuestaAt = null } = {}) {
  if (intentosSinRespuesta < INTENTOS_PARA_PROPONER) return false;
  if (ultimaRespuestaAt && primerIntentoAt && new Date(ultimaRespuestaAt) > new Date(primerIntentoAt)) return false;
  return true;
}

// ---- Qué necesita --------------------------------------------------------------
// El texto que deja el sistema al crear el prospecto desde WhatsApp. No es una
// necesidad: mostrarlo en «Qué necesita» llenaba la columna con 80 frases iguales.
const AUTOMATICO = /^(escribió por primera vez|escribio por primera vez|creado desde whatsapp|contacto nuevo de whatsapp)/i;
export const esTextoAutomatico = (t) => AUTOMATICO.test(String(t || '').trim());

/** Lo que de verdad pidió, o '' si no se sabe. */
export function necesidadVisible(p = {}) {
  const nec = String(p.necesidad || '').trim();
  if (nec && !esTextoAutomatico(nec)) return nec;
  const obs = String(p.observaciones || '').trim().split('\n')[0].replace(/^necesita:\s*/i, '').trim();
  if (obs && !esTextoAutomatico(obs)) return obs;
  return '';
}

// ---- Nombre ----------------------------------------------------------------------
const EMOJI = /\p{Extended_Pictographic}/u;
/** El nombre parece un apodo de WhatsApp («MAS», «La Pam! 💜», «.», vacío). */
export function pareceApodo(nombre) {
  const n = String(nombre || '').trim();
  if (!n || /^\(sin nombre\)$/i.test(n)) return true;
  if (EMOJI.test(n)) return true;
  if (/[!?*★☆@#_/\\|<>{}[\]~^=+0-9]/.test(n)) return true;
  const palabras = n.split(/\s+/).filter(Boolean);
  if (palabras.length === 1 && palabras[0].replace(/[^\p{L}]/gu, '').length <= 3) return true;
  return false;
}

export function iniciales(nombre) {
  const limpio = String(nombre || '').replace(EMOJI, '').replace(/[^\p{L}\s]/gu, ' ').trim();
  const p = limpio.split(/\s+/).filter(Boolean);
  if (!p.length) return '?';
  return ((p[0][0] || '') + (p.length > 1 ? p[p.length - 1][0] : (p[0][1] || ''))).toUpperCase();
}

// Un color estable por persona (mismo nombre → mismo color), de una paleta suave.
const PALETA = ['#e0f2e9', '#e3ecfb', '#fdeedd', '#f3e5f5', '#e6f4f1', '#fff4cc', '#fde7e7', '#e8eaf6'];
const TINTA = ['#13703a', '#1f4f99', '#a0521a', '#6a2a80', '#1d6b5f', '#7a5b00', '#9b2c2c', '#36408f'];
export function colorDe(clave) {
  let h = 0;
  for (const ch of String(clave || '')) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  const i = h % PALETA.length;
  return { fondo: PALETA[i], tinta: TINTA[i] };
}

// ---- Teléfono -----------------------------------------------------------------
/** 56998916410 → «+56 9 9891 6410». Lo que no se reconoce se devuelve tal cual. */
export function formatearTelefono(t) {
  const d = String(t || '').replace(/\D/g, '');
  if (/^569\d{8}$/.test(d)) return `+56 9 ${d.slice(3, 7)} ${d.slice(7)}`;
  if (/^9\d{8}$/.test(d)) return `+56 9 ${d.slice(1, 5)} ${d.slice(5)}`;
  if (/^562\d{8}$/.test(d)) return `+56 2 ${d.slice(3, 7)} ${d.slice(7)}`;
  if (/^56\d{9}$/.test(d)) return `+56 ${d.slice(2, 4)} ${d.slice(4, 7)} ${d.slice(7)}`;
  return String(t || '').trim();
}

// ---- Días ------------------------------------------------------------------------
const MS_DIA = 86_400_000;
const aDia = (v) => {
  if (!v) return null;
  const m = String(v).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return Date.UTC(+m[1], +m[2] - 1, +m[3]);
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
};
/** Días desde `desde` hasta `hasta` (AAAA-MM-DD o fechas). */
export const diasEntre = (desde, hasta) => {
  const a = aDia(desde); const b = aDia(hasta);
  return a === null || b === null ? null : Math.round((b - a) / MS_DIA);
};

/**
 * Grupo de la columna «Contactar»: hoy · atrasado · semana · despues · sin_fecha.
 * `hoy` = 'AAAA-MM-DD' de Chile.
 */
export function grupoContacto(proximo, hoy) {
  const d = diasEntre(hoy, proximo);
  if (d === null) return 'sin_fecha';
  if (d < 0) return 'atrasado';
  if (d === 0) return 'hoy';
  if (d <= 7) return 'semana';
  return 'despues';
}
export const GRUPOS_CONTACTO = [
  ['hoy', 'Para hoy'], ['atrasado', 'Atrasados'], ['semana', 'Esta semana'],
  ['despues', 'Más adelante'], ['sin_fecha', 'Sin fecha'],
];

const sumarDias = (dia, n) => new Date(aDia(dia) + n * MS_DIA).toISOString().slice(0, 10);
const esFinDeSemana = (dia) => { const w = new Date(aDia(dia)).getUTCDay(); return w === 0 || w === 6; };

/** El siguiente día hábil desde `dia` (incluido si ya es hábil), saltando feriados. */
export function diaHabil(dia, feriados = []) {
  let d = dia;
  const f = new Set(feriados);
  while (esFinDeSemana(d) || f.has(d)) d = sumarDias(d, 1);
  return d;
}

/** «hoy» · «manana» · «3d» · «semana» → AAAA-MM-DD hábil. Un AAAA-MM-DD pasa tal cual. */
export function fechaRapida(clave, hoy, feriados = []) {
  if (/^\d{4}-\d{2}-\d{2}/.test(String(clave || ''))) return String(clave).slice(0, 10);
  const n = { hoy: 0, manana: 1, '3d': 3, semana: 7 }[clave];
  if (n === undefined) return null;
  return diaHabil(sumarDias(hoy, n), feriados);
}

/**
 * Reparte `n` contactos en días hábiles desde `desde`, `porDia` por día.
 * @returns {string[]} n fechas AAAA-MM-DD
 */
export function repartirFechas(n, desde, porDia = 8, feriados = []) {
  const out = [];
  let dia = diaHabil(desde, feriados);
  let usados = 0;
  for (let i = 0; i < n; i++) {
    if (usados >= Math.max(1, porDia)) { dia = diaHabil(sumarDias(dia, 1), feriados); usados = 0; }
    out.push(dia);
    usados++;
  }
  return out;
}

// ---- Temperatura -----------------------------------------------------------------
/**
 * caliente · tibio · frio, según cuándo escribió por última vez y la etapa.
 * @param {{ultimaRespuestaAt?:string, etapa?:string, creadoAt?:string}} p
 */
export function temperatura({ ultimaRespuestaAt = null, etapa = 'Nuevo', creadoAt = null } = {}, hoy) {
  const e = etapaDe({ estadoComercial: etapa });
  if (e === 'Ganado' || e === 'Perdido') return null;
  const dias = diasEntre(ultimaRespuestaAt || creadoAt, hoy);
  if (dias === null) return 'frio';
  if (dias <= 2 || ((e === 'Negociando' || e === 'Propuesta enviada') && dias <= 7)) return 'caliente';
  if (dias <= 14) return 'tibio';
  return 'frio';
}
export const TEMPERATURAS = { caliente: 'Caliente', tibio: 'Tibio', frio: 'Frío' };

// ---- Revivir ------------------------------------------------------------------------
/**
 * Puntaje para ordenar la bandeja «Revivir»: primero quien escribió después de
 * entrar (y más reciente), luego quien dijo qué necesita y tiene nombre real.
 */
export function prioridadRevivir(p = {}, hoy) {
  let s = 0;
  const resp = p.ultimaRespuestaAt && p.createdAt && new Date(p.ultimaRespuestaAt) > new Date(p.createdAt);
  if (resp) s += 60 - Math.min(50, Math.max(0, diasEntre(p.ultimaRespuestaAt, hoy) ?? 50));
  if (necesidadVisible(p)) s += 15;
  if (!pareceApodo(p.nombreCompleto ?? p.nombre)) s += 5;
  if (etapaDe(p) === 'Perdido') s -= 10;
  s -= Math.min(15, (Number(p.intentos14d) || 0) * 5);
  return s;
}

/** ¿Este prospecto está para revivir? Nadie lo trabajó o se perdió por no responder. */
export function paraRevivir(p = {}, hoy) {
  const e = etapaDe(p);
  if (e === 'Ganado') return false;
  if (e === 'Perdido') return leerMotivo(p.motivoPerdida || '').motivo === 'No responde';
  const sinTrabajo = !Number(p.intentosTotal) && !Number(p.notasHumanas);
  const vencido = grupoContacto(p.proximoContacto, hoy) === 'atrasado';
  return sinTrabajo || vencido;
}

// ---- Resumen ----------------------------------------------------------------------
/** Las cifras de las tarjetas de arriba. */
export function resumen(personas = [], hoy) {
  const r = { abiertos: 0, hoy: 0, atrasados: 0, respondieron: 0, propuestas: 0, montoPropuestas: 0, ganadosMes: 0, perdidosMes: 0, porEtapa: {} };
  for (const e of ETAPAS) r.porEtapa[e] = { n: 0, monto: 0 };
  const mes = String(hoy || '').slice(0, 7);
  for (const p of personas) {
    const e = etapaDe(p);
    r.porEtapa[e].n++;
    r.porEtapa[e].monto += Number(p.valorEstimado) || 0;
    if (!ETAPAS_ABIERTAS.includes(e)) {
      if (e === 'Ganado' && String(p.ganadoAt || '').slice(0, 7) === mes) r.ganadosMes++;
      if (e === 'Perdido' && String(p.perdidoAt || '').slice(0, 7) === mes) r.perdidosMes++;
      continue;
    }
    r.abiertos++;
    const g = grupoContacto(p.proximoContacto, hoy);
    if (g === 'hoy') r.hoy++;
    if (g === 'atrasado') r.atrasados++;
    if (p.respondioSinAtender) r.respondieron++;
    if (e === 'Propuesta enviada' || e === 'Negociando') { r.propuestas++; r.montoPropuestas += Number(p.valorEstimado) || 0; }
  }
  const cerrados = r.ganadosMes + r.perdidosMes;
  r.conversionMes = cerrados ? Math.round((r.ganadosMes / cerrados) * 100) : null;
  return r;
}

// ---- Calificación y plan sugerido (#54, #55) ------------------------------------------
export const TIPOS_CLIENTE = {
  persona: 'Persona sin inicio de actividades',
  empresa_nueva: 'Empresa nueva (sin ventas aún)',
  empresa_movimiento: 'Empresa con ventas',
};
export const URGENCIAS = { alta: 'Lo necesita ya', media: 'Este mes', baja: 'Más adelante' };

/**
 * El plan que conviene ofrecer, con la misma tabla de tramos del Cobro del Mes.
 * @param {{tipo?:string, ventas?:number, trabajadores?:number}} cal
 * @param {{plan:string, tramo:number, min:number, max:number|null, neto:number}[]} tramos  filas de plan_precio_tramo
 * @returns {{plan:string, tramo:number|null, neto:number|null, extra:string|null, motivo:string}|null}
 */
export function planSugerido(cal = {}, tramos = []) {
  const tipo = cal?.tipo;
  if (!tipo) return null;
  const trabajadores = Math.max(0, Number(cal.trabajadores) || 0);
  const extra = trabajadores ? `+ Recursos Humanos por ${trabajadores} trabajador${trabajadores === 1 ? '' : 'es'}` : null;
  if (tipo === 'persona') return { plan: 'Formaliza tu Pyme', tramo: null, neto: 100000, extra, motivo: 'Todavía no tiene empresa: primero hay que crearla.' };
  const de = (p) => tramos.filter((t) => String(t.plan).toLowerCase() === p).sort((a, b) => a.tramo - b.tramo);
  if (tipo === 'empresa_nueva') {
    const e = de('emprendedor')[0];
    return { plan: 'Emprendedor', tramo: null, neto: e ? Number(e.neto) : null, extra, motivo: 'Empresa recién creada, sin ventas.' };
  }
  const ventas = Math.max(0, Number(cal.ventas) || 0);
  const go = de('go');
  const t = go.find((x) => ventas >= Number(x.min || 0) && (x.max === null || x.max === undefined || ventas <= Number(x.max))) || go[go.length - 1];
  if (!t) return { plan: 'Go', tramo: null, neto: null, extra, motivo: 'No hay tramos cargados para Go.' };
  return { plan: 'Go', tramo: Number(t.tramo), neto: Number(t.neto), extra, motivo: `Vende unos $${Math.round(ventas).toLocaleString('es-CL')} al mes: tramo ${t.tramo}.` };
}

// ---- @menciones en notas -----------------------------------------------------------
/** Los usuarios mencionados con @Nombre (por el primer nombre o el nombre completo). */
export function mencionados(texto = '', usuarios = []) {
  const t = String(texto || '');
  if (!t.includes('@')) return [];
  const out = new Set();
  for (const u of usuarios) {
    const nombre = String(u.nombre || '').trim();
    if (!nombre) continue;
    const primero = nombre.split(/\s+/)[0];
    const re = (s) => new RegExp(`@${s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}])`, 'iu');
    if (re(nombre).test(t) || re(primero).test(t)) out.add(u.id);
  }
  return [...out];
}
