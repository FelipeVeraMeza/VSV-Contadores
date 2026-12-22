// ============================================================================
// LAS FECHAS QUE VIENEN · 22-12-2026
// ----------------------------------------------------------------------------
// Los plazos se corren al día hábil siguiente si caen en fin de semana o
// feriado (tabla `feriado`), con la misma regla que IVA y Previred. Puro.
// ============================================================================
import { diaHabil } from './declaraciones.js';
import { alzasRenta, MESES_DE_ALZA } from './rentaServicio.js';

const dos = (n) => String(n).padStart(2, '0');
const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const mesMas = (hoy, n) => { const [a, m] = hoy.split('-').map(Number); return new Date(Date.UTC(a, m - 1 + n, 1)).toISOString().slice(0, 7); };

/** Corre una fecha fija y cuenta por qué: { fecha, corrida: 'el 20 cae domingo' | null }. */
export const correr = (iso, feriados) => {
  const fecha = diaHabil(iso, feriados);
  if (fecha === iso) return { fecha, corrida: null };
  const dow = new Date(`${iso}T12:00:00Z`).getUTCDay();
  return { fecha, corrida: `el ${Number(iso.slice(8))} es ${dow === 0 || dow === 6 ? DIAS[dow] : 'feriado'}` };
};

/** La próxima vez que toca el día `dia`, ya corrida. El 21 todavía es «hoy» si el 20 fue domingo. */
export const proximaDelMes = (dia, hoy, feriados = new Set()) => {
  const este = correr(`${hoy.slice(0, 7)}-${dos(dia)}`, feriados);
  return este.fecha >= hoy ? este : correr(`${mesMas(hoy, 1)}-${dos(dia)}`, feriados);
};

/** Los plazos de la Operación Renta del año tributario: la próxima alza del precio y la declaración. */
export const fechasDeRenta = (hoy, anioTributario, feriados = new Set()) => {
  const f22 = correr(`${anioTributario}-04-30`, feriados);
  if (f22.fecha < hoy) return [];
  const alza = alzasRenta(hoy, anioTributario) < MESES_DE_ALZA
    ? { clave: 'renta_precio', fecha: Number(hoy.slice(0, 4)) < anioTributario ? `${anioTributario}-01-01` : `${mesMas(hoy, 1)}-01`, corrida: null } : null;
  return [...(alza ? [alza] : []), { clave: 'renta', ...f22 }];
};
