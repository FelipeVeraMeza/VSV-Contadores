// «PLAN / CONCEPTO» DE LA FACTURA MANUAL · 23-10-2026
// ----------------------------------------------------------------------------
// «Cuando se crea una factura manual, Plan / Concepto me debe indicar qué
// planes tengo, y a esa empresa se le queda establecida esa elección si es
// nueva; si es antigua debe salir altiro el plan que tiene. Si tiene GO y
// añade otro nuevo se le debe sumar ese plan; también puede ser que cambió de
// plan. A prueba de tontos» (Felipe, 22-10-2026).
//
// Lo puro va acá (lo usan la pantalla y el servidor, y lo prueba
// qa/casos/plan-de-factura.test.mjs). Lo que toca la base:
// src/services/planDeFactura.js.
// ----------------------------------------------------------------------------

// Qué pasa con la ficha de la empresa al emitir:
//   asignar   → no tenía plan (o solo FREE): este queda como su plan.
//   adicional → se SUMA al que tiene (GO + Oficina Virtual).
//   cambiar   → REEMPLAZA al principal desde el mes del servicio.
//   puntual   → solo esta factura; la ficha no cambia.
//   ya_tiene  → es uno de sus planes vigentes; nada que cambiar.
//   libre     → concepto escrito a mano, sin plan del catálogo (cobro puntual).
export const ACCIONES_PLAN = ['asignar', 'adicional', 'cambiar', 'puntual', 'ya_tiene', 'libre'];

// FREE es «sin plan» a efectos de facturar: quien lo tiene no paga nada.
export const esPlanVacio = (nombre) => /^\s*free\s*$/i.test(String(nombre || ''));

/** Los planes vigentes que cuentan (sin FREE), el principal primero. */
export const planesQueCuentan = (planes = []) => (planes || [])
  .filter((p) => p && p.planId && !esPlanVacio(p.nombre))
  .sort((a, b) => Number(!!b.principal) - Number(!!a.principal));

/**
 * Decide qué hacer con la ficha. `accion` es lo que eligió la persona cuando
 * la pantalla le preguntó (solo hace falta si la empresa ya tiene otro plan).
 * @returns {{ ok: boolean, accion?: string, error?: string, pregunta?: boolean }}
 */
export function decidirPlan({ planesActuales = [], planId = null, accion = null, concepto = '' } = {}) {
  if (!planId) {
    return String(concepto || '').trim()
      ? { ok: true, accion: 'libre' }
      : { ok: false, error: 'Elige el plan que se factura (o escribe el concepto si es un cobro puntual).' };
  }
  const vigentes = planesQueCuentan(planesActuales);
  if (vigentes.some((p) => p.planId === planId)) return { ok: true, accion: 'ya_tiene' };
  if (!vigentes.length) return { ok: true, accion: 'asignar' };
  if (!['adicional', 'cambiar', 'puntual'].includes(accion)) {
    return {
      ok: false, pregunta: true,
      error: `La empresa ya tiene ${vigentes.map((p) => p.nombre).join(' + ')}. Elige si este plan se agrega, reemplaza al actual o es solo para esta factura.`,
    };
  }
  return { ok: true, accion };
}

/** Lo que la pantalla dice antes de emitir, en una línea. */
export function textoDecision(accion, { planNuevo = '', planActual = '' } = {}) {
  switch (accion) {
    case 'asignar': return `«${planNuevo}» quedará como el plan de esta empresa.`;
    case 'adicional': return `«${planNuevo}» se suma a ${planActual}: el cobro del mes los incluirá a los dos.`;
    case 'cambiar': return `«${planNuevo}» reemplaza a ${planActual} desde el mes del servicio (queda en el historial).`;
    case 'puntual': return 'Solo esta factura: la ficha de la empresa no cambia.';
    case 'ya_tiene': return `Es uno de sus planes (${planNuevo}).`;
    case 'libre': return 'Concepto libre: cobro puntual, la ficha no cambia.';
    default: return '';
  }
}

/** El precio sugerido del plan para esta empresa: el pactado si ya lo tiene, si no el de lista. */
export function precioSugerido(plan, planesActuales = []) {
  if (!plan) return null;
  const propio = (planesActuales || []).find((p) => p.planId === plan.id);
  const pactado = propio?.precioPactado ?? propio?.precio;
  return Math.round(Number(pactado ?? plan.precioBase ?? 0)) || null;
}

/** «2026-10» → «2026-10-01»; el mes siguiente → «2026-11-01». */
export const primerDia = (periodo) => (/^\d{4}-\d{2}$/.test(String(periodo || '')) ? `${periodo}-01` : null);
export const mesSiguiente = (periodo) => {
  const [a, m] = String(periodo).split('-').map(Number);
  const d = new Date(Date.UTC(a, m, 1));
  return d.toISOString().slice(0, 7);
};
