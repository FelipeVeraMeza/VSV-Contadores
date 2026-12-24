// src/lib/declaraciones.js
//
// ESTADOS Y VENCIMIENTOS DE LAS DECLARACIONES MENSUALES · 20-10-2026
//
// Una sola definición para el F29 y para Previred, que la usan el servidor
// (qué transición se permite, qué estado se refleja en la empresa) y la
// pantalla (cómo se dibuja cada estado, qué botones ofrecer). Si cada lado
// tuviera su copia, el día que se agregue un estado la pantalla ofrecería un
// botón que el servidor rechaza.
//
// Los estados del F29 son los que el equipo ya usaba de palabra —pendiente,
// guardado, notificado, declarado— más tres que faltaban: «datos listos»
// (ya se juntaron las cifras), «vencido» (pasó la fecha sin pago) y «no
// declarar». Ver el documento de requerimientos, sección de estados.

// ---------------------------------------------------------------------------
// F29
// ---------------------------------------------------------------------------
export const ESTADOS_F29 = ['pendiente', 'datos_listos', 'guardado', 'notificado', 'declarado', 'vencido', 'no_declarar'];

export const ESTADO_F29 = {
    pendiente:    { label: 'Pendiente',    punto: 'bg-slate-400',   texto: 'text-slate-600',  badge: 'bg-slate-100 text-slate-700 ring-slate-200' },
    datos_listos: { label: 'Datos listos', punto: 'bg-sky-500',     texto: 'text-slate-700',  badge: 'bg-sky-50 text-sky-700 ring-sky-200' },
    guardado:     { label: 'Guardado',     punto: 'bg-sky-500',  texto: 'text-slate-700',  badge: 'bg-sky-50 text-sky-700 ring-sky-200' },
    notificado:   { label: 'Notificado',   punto: 'bg-amber-500',   texto: 'text-slate-700',  badge: 'bg-amber-50 text-amber-700 ring-amber-200' },
    declarado:    { label: 'Declarado',    punto: 'bg-emerald-500', texto: 'text-slate-600',  badge: 'bg-emerald-50 text-emerald-700 ring-emerald-200' },
    vencido:      { label: 'Vencido',      punto: 'bg-red-500',     texto: 'text-red-600 font-medium', badge: 'bg-red-50 text-red-700 ring-red-200' },
    no_declarar:  { label: 'No declarar',  punto: 'bg-slate-300',   texto: 'text-slate-400',  badge: 'bg-white text-slate-400 ring-slate-200' },
};

// Desde cada estado, a cuáles se puede ir. Lo que no está acá, no se puede.
// «vencido» no se elige a mano: lo pone la revisión diaria (y se sale de él
// pagando o volviendo atrás).
export const TRANSICIONES_F29 = {
    pendiente:    ['datos_listos', 'no_declarar'],
    datos_listos: ['guardado', 'pendiente', 'no_declarar'],
    guardado:     ['notificado', 'declarado', 'datos_listos'],
    notificado:   ['declarado', 'guardado', 'datos_listos'],
    vencido:      ['declarado', 'notificado', 'guardado'],
    declarado:    ['notificado', 'guardado', 'datos_listos'],
    no_declarar:  ['pendiente'],
};

// El orden del camino normal. Ir hacia atrás exige motivo.
const ORDEN_F29 = { pendiente: 0, no_declarar: 0, datos_listos: 1, guardado: 2, notificado: 3, vencido: 3, declarado: 4 };

export const esRetrocesoF29 = (desde, hasta) => (ORDEN_F29[hasta] ?? 0) < (ORDEN_F29[desde] ?? 0)
    || (desde === 'no_declarar' && hasta === 'pendiente');

export const puedeIrF29 = (desde, hasta) => (TRANSICIONES_F29[desde] || []).includes(hasta);

// Lo que se refleja en empresa.estado_f29, que leen el CRM, el score y el bot.
export const ESTADO_EMPRESA_DE_F29 = {
    pendiente: 'PENDIENTE', datos_listos: 'PENDIENTE', guardado: 'GUARDADO',
    notificado: 'NOTIFICADO', declarado: 'DECLARADO', vencido: 'VENCIDO', no_declarar: 'NO DECLARAR',
};

// Y al revés: cuando alguien cambia el F29 desde la ficha del CRM.
export const ESTADO_F29_DE_EMPRESA = {
    PENDIENTE: 'pendiente', GUARDADO: 'guardado', NOTIFICADO: 'notificado',
    DECLARADO: 'declarado', VENCIDO: 'vencido', 'NO DECLARAR': 'no_declarar',
};

// Estados en los que la declaración ya no espera nada de nadie.
export const F29_CERRADO = new Set(['declarado', 'no_declarar']);

// ---------------------------------------------------------------------------
// PREVIRED
// ---------------------------------------------------------------------------
export const ESTADOS_PREVIRED = ['pendiente', 'datos_listos', 'validada', 'cargada', 'notificada', 'pagada', 'sin_trabajadores', 'dnp', 'vencida'];

export const ESTADO_PREVIRED = {
    pendiente:        { label: 'Pendiente',           punto: 'bg-slate-400',   texto: 'text-slate-600', badge: 'bg-slate-100 text-slate-700 ring-slate-200' },
    datos_listos:     { label: 'Datos listos',        punto: 'bg-sky-500',     texto: 'text-slate-700', badge: 'bg-sky-50 text-sky-700 ring-sky-200' },
    validada:         { label: 'Validada',            punto: 'bg-sky-500',  texto: 'text-slate-700', badge: 'bg-sky-50 text-sky-700 ring-sky-200' },
    cargada:          { label: 'Cargada en Previred', punto: 'bg-sky-500',  texto: 'text-slate-700', badge: 'bg-sky-50 text-sky-700 ring-sky-200' },
    notificada:       { label: 'Notificada',          punto: 'bg-amber-500',   texto: 'text-slate-700', badge: 'bg-amber-50 text-amber-700 ring-amber-200' },
    pagada:           { label: 'Pagada',              punto: 'bg-emerald-500', texto: 'text-slate-600', badge: 'bg-emerald-50 text-emerald-700 ring-emerald-200' },
    sin_trabajadores: { label: 'Sin trabajadores',    punto: 'bg-slate-300',   texto: 'text-slate-400', badge: 'bg-white text-slate-400 ring-slate-200' },
    dnp:              { label: 'Declarada sin pago',  punto: 'bg-orange-500',  texto: 'text-orange-700', badge: 'bg-orange-50 text-orange-700 ring-orange-200' },
    vencida:          { label: 'Vencida',             punto: 'bg-red-500',     texto: 'text-red-600 font-medium', badge: 'bg-red-50 text-red-700 ring-red-200' },
};

export const TRANSICIONES_PREVIRED = {
    pendiente:        ['datos_listos', 'sin_trabajadores'],
    datos_listos:     ['validada', 'pendiente', 'sin_trabajadores'],
    validada:         ['cargada', 'datos_listos'],
    cargada:          ['notificada', 'pagada', 'dnp', 'validada'],
    notificada:       ['pagada', 'dnp', 'cargada'],
    dnp:              ['pagada', 'notificada'],
    vencida:          ['pagada', 'dnp', 'notificada'],
    pagada:           ['notificada', 'cargada'],
    sin_trabajadores: ['pendiente'],
};

const ORDEN_PREVIRED = { pendiente: 0, sin_trabajadores: 0, datos_listos: 1, validada: 2, cargada: 3, notificada: 4, dnp: 4, vencida: 4, pagada: 5 };

export const esRetrocesoPrevired = (desde, hasta) => (ORDEN_PREVIRED[hasta] ?? 0) < (ORDEN_PREVIRED[desde] ?? 0)
    || (desde === 'sin_trabajadores' && hasta === 'pendiente');

export const puedeIrPrevired = (desde, hasta) => (TRANSICIONES_PREVIRED[desde] || []).includes(hasta);

export const PREVIRED_CERRADO = new Set(['pagada', 'sin_trabajadores']);

// ---------------------------------------------------------------------------
// POR QUÉ FALLÓ UNA EXTRACCIÓN DEL SII · 16-11-2026
// ---------------------------------------------------------------------------
// «Necesitamos una extracción masiva y decir cuáles tienen problemas de clave.»
// Los mensajes ya existían (sincronizador_sii.mjs y credencialesSii.js); esto
// los ordena en cuatro grupos para que la pantalla ofrezca la salida correcta:
//   clave     → el SII rechazó el ingreso (clave mala, bloqueada, RUT sin
//               representación): «Colocar nueva clave».
//   sin_clave → no hay clave guardada: «Colocar clave».
//   datos     → falta el RUT de la empresa o del representante: la ficha.
//   otro      → el portal se cayó, cambió, no apareció la empresa, etc.
// Se clasifica por el TEXTO del motivo, así sirve también para los eventos
// anotados antes de esta fecha.
//   servidor  → (15-12-2026) el servidor no tuvo recursos para abrir el
//               navegador del robot: no es el SII ni la clave. Con 10 a la vez
//               en Railway, Chrome murió al arrancar («spawn … EAGAIN»,
//               «pthread_create: Resource temporarily unavailable»): 55 F29 de
//               noviembre marcados con error sin haber entrado al SII.
export const SIN_RECURSOS_NAVEGADOR = 'El servidor no tuvo recursos para abrir el navegador del robot (demasiados a la vez). No se entró al SII.';
const MARCA_SIN_RECURSOS = /no tuvo recursos para abrir el navegador|EAGAIN|Resource temporarily unavailable|pthread_create|Cannot allocate memory|ENOMEM/i;
export const esFallaServidor = (motivo) => MARCA_SIN_RECURSOS.test(String(motivo || ''));

// «Ha superado el máximo de sesiones autenticadas» llega con el mismo «El SII
// respondió:» que una clave mala, pero la clave está bien: hay que esperar a que
// venzan. Tratarla como clave mandaba a cambiar una correcta (24-12-2026).
export const esMaximoDeSesiones = (motivo) => /m[aá]ximo de sesiones/i.test(String(motivo || ''));

export const tipoFallaExtraccion = (motivo) => {
    const t = String(motivo || '');
    if (esMaximoDeSesiones(t)) return 'otro';
    if (/No se puede extraer de/i.test(t)) return /la clave del SII/i.test(t) ? 'sin_clave' : 'datos';
    if (/El SII respondi[óo]|no complet[óo] el ingreso|no permiti[óo] el ingreso/i.test(t)) return 'clave';
    if (esFallaServidor(t)) return 'servidor';
    return 'otro';
};

/**
 * El error del navegador en una línea (15-12-2026). Puppeteer devuelve al no
 * poder abrir Chrome todo su stderr y una traza de 15 líneas: el panel quedaba
 * ilegible. Se cambia cada bloque «Failed to launch the browser process …
 * TROUBLESHOOTING: <url>» por una frase; el resto del texto queda igual (no se
 * recorta: un aviso como «NO la vuelvas a enviar» nunca se pierde).
 */
export const resumirFallaNavegador = (texto) => {
    if (texto == null) return texto;
    return String(texto)
        .replace(/Failed to launch the browser process[\s\S]*?(?:TROUBLESHOOTING:\s*https?:\/\/[^\s();]+|$)/g,
            (bloque) => (esFallaServidor(bloque) ? SIN_RECURSOS_NAVEGADOR : 'El navegador del robot no pudo abrir.'))
        .replace(/\s*stderr:[\s\S]*?TROUBLESHOOTING:\s*https?:\/\/[^\s();]+/g, '')
        .replace(/\s{2,}/g, ' ')
        .trim();
};

export const FALLA_EXTRACCION = {
    clave: { t: 'Clave rechazada por el SII', corto: 'Clave rechazada', boton: 'Colocar nueva clave' },
    sin_clave: { t: 'Sin clave del SII guardada', corto: 'Sin clave', boton: 'Colocar clave' },
    datos: { t: 'Faltan RUT en la ficha', corto: 'Faltan datos', boton: null },
    servidor: { t: 'El servidor no pudo abrir el navegador', corto: 'Servidor', boton: null },
    otro: { t: 'Otro error del SII', corto: 'Error', boton: null },
};

// ---------------------------------------------------------------------------
// PERIODOS Y VENCIMIENTOS
// ---------------------------------------------------------------------------
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio',
    'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

/** 'YYYY-MM' válido o null. Acepta también 'YYYY-MM-DD' y fechas. */
export const periodoValido = (p) => {
    const s = p instanceof Date ? p.toISOString().slice(0, 7) : String(p || '').slice(0, 7);
    return /^\d{4}-(0[1-9]|1[0-2])$/.test(s) ? s : null;
};

/** '2026-09' + 1 → '2026-10'. Se calcula en UTC para no depender de la zona. */
export const sumarMesesPeriodo = (periodo, n) => {
    const [a, m] = periodo.split('-').map(Number);
    const d = new Date(Date.UTC(a, m - 1 + n, 1));
    return d.toISOString().slice(0, 7);
};

export const nombrePeriodo = (periodo) => {
    const p = periodoValido(periodo);
    if (!p) return '';
    return `${MESES[Number(p.slice(5, 7)) - 1]} ${p.slice(0, 4)}`;
};

const diaSemanaUtc = (iso) => new Date(`${iso}T12:00:00Z`).getUTCDay(); // 0 domingo, 6 sábado

const sumarDiasIso = (iso, n) => {
    const d = new Date(`${iso}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
};

/**
 * Corre una fecha al siguiente día hábil si cae en sábado, domingo o feriado.
 * `feriados` es un Set de 'YYYY-MM-DD'.
 */
export const diaHabil = (iso, feriados = new Set()) => {
    let f = iso;
    for (let i = 0; i < 10; i++) {
        const dow = diaSemanaUtc(f);
        if (dow !== 0 && dow !== 6 && !feriados.has(f)) return f;
        f = sumarDiasIso(f, 1);
    }
    return f;
};

/**
 * Vencimiento de una declaración del `periodo` ('YYYY-MM'): el `dia` del mes
 * SIGUIENTE, corrido al día hábil. El F29 de septiembre vence en octubre.
 */
export const vencimientoDelPeriodo = (periodo, dia, feriados = new Set()) => {
    const siguiente = sumarMesesPeriodo(periodo, 1);
    return diaHabil(`${siguiente}-${String(dia).padStart(2, '0')}`, feriados);
};

/** El mes que toca declarar hoy: el anterior al actual, en hora de Chile. */
export const periodoQueToca = (hoy = new Date()) => {
    const [a, m] = hoy.toLocaleDateString('en-CA', { timeZone: 'America/Santiago' }).split('-').map(Number);
    return new Date(Date.UTC(a, m - 2, 1)).toISOString().slice(0, 7);
};

/** Días que faltan para una fecha 'YYYY-MM-DD', contados desde hoy en Chile. */
export const diasHasta = (iso, hoy = new Date()) => {
    if (!iso) return null;
    const hoyIso = hoy.toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
    const ms = new Date(`${String(iso).slice(0, 10)}T12:00:00Z`) - new Date(`${hoyIso}T12:00:00Z`);
    return Math.round(ms / 86400000);
};
