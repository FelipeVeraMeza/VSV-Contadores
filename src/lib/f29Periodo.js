// src/lib/f29Periodo.js
//
// F29 CON PERÍODO · 30-09-2026
//
// El estado del F29 era un texto suelto: «DECLARADO» no decía de qué mes, y en
// octubre iba a seguir diciendo «declarado» aunque faltara declarar septiembre.
// Ahora cada estado trae su período (`estado_f29_periodo`, ver la migración
// 2026-09-30_f29_periodo.sql) y esta es la ÚNICA regla para leerlo: la usan la
// lista del CRM y sus contadores, para que no puedan contradecirse.
//
// El mes que toca declarar es el ANTERIOR al actual (el F29 de septiembre se
// declara en octubre). Un estado de un mes más viejo ya no dice nada del que
// toca: se muestra como PENDIENTE de ese mes.

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio',
  'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

/** 'YYYY-MM' del mes que toca declarar hoy (el anterior, en hora de Chile). */
export const periodoF29QueToca = (hoy = new Date()) => {
  const [a, m] = hoy.toLocaleDateString('en-CA', { timeZone: 'America/Santiago' }).split('-').map(Number);
  const d = new Date(Date.UTC(a, m - 2, 1));
  return d.toISOString().slice(0, 7);
};

export const nombreMesF29 = (ym) => (ym ? MESES[Number(String(ym).slice(5, 7)) - 1] : '');

/**
 * Estado del F29 que corresponde mostrar.
 * @returns {{ estado: string, periodo: string, viejo: boolean }}
 */
export const estadoF29 = (cliente = {}, hoy = new Date()) => {
  const toca = periodoF29QueToca(hoy);
  const crudo = String(cliente.estado_f29 || cliente.estadoFormulario || 'PENDIENTE').trim().toUpperCase();
  const periodo = cliente.f29Periodo ? String(cliente.f29Periodo).slice(0, 7) : null;
  // Sin período (dato anterior a este cambio que no se migró) se respeta el
  // estado tal cual: no hay con qué decir que es viejo.
  if (periodo && periodo < toca) return { estado: 'PENDIENTE', periodo: toca, viejo: true };
  return { estado: crudo, periodo: periodo || toca, viejo: false };
};
