// EXCEL DE REVISIÓN ANTES DE FACTURAR · 23-10-2026
// ----------------------------------------------------------------------------
// «Necesito saber si los que se van a emitir están todos bien: créame un Excel
// con los nombres y valores; si hay algo que modificar te lo edito en el Excel,
// te lo mando y me lo arreglas de manera interna» (Felipe, 22-10-2026).
//
// El Excel sale del Cobro del Mes con una fila por cobro «por emitir». Felipe
// cambia solo cuatro columnas (Acción, Neto nuevo, Correo de envío,
// Observación), lo sube y el sistema muestra antes → después ANTES de aplicar.
// No emite nada: después se factura con el botón de siempre.
//
// Lo puro va acá (qa/casos/revision-excel.test.mjs); lo que toca la base y arma
// el archivo, en src/services/revisionCobros.js.
// ----------------------------------------------------------------------------

export const ACCIONES_EXCEL = ['facturar', 'no facturar este mes', 'cambiar monto'];

// El orden de las columnas del Excel. `id` va primero y la pantalla avisa que
// no se toca: es lo que liga la fila con su cobro.
export const COLUMNAS = [
  { clave: 'id', titulo: 'ID (no tocar)', ancho: 38 },
  { clave: 'empresa', titulo: 'Empresa', ancho: 42 },
  { clave: 'rut', titulo: 'RUT', ancho: 13 },
  { clave: 'plan', titulo: 'Plan', ancho: 26 },
  { clave: 'neto', titulo: 'Neto', ancho: 11 },
  { clave: 'iva', titulo: 'IVA', ancho: 10 },
  { clave: 'total', titulo: 'Total', ancho: 11 },
  { clave: 'mes', titulo: 'Mes de servicio', ancho: 14 },
  { clave: 'vence', titulo: 'Vence', ancho: 11 },
  { clave: 'estado', titulo: 'Estado', ancho: 18 },
  { clave: 'alertas', titulo: 'Alertas', ancho: 46 },
  { clave: 'accion', titulo: 'Acción', ancho: 20, editable: true },
  { clave: 'netoNuevo', titulo: 'Neto nuevo', ancho: 12, editable: true },
  { clave: 'correo', titulo: 'Correo de envío', ancho: 32, editable: true },
  { clave: 'representante', titulo: 'Representante', ancho: 30 },
  { clave: 'observacion', titulo: 'Observación', ancho: 50, editable: true },
];

const normal = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();
const CORREO = /^[^@\s,;]+@[^@\s,;]+\.[^@\s,;]+$/;

/** Las alertas de un cobro, en palabras (las que hacen dudar antes de facturar). */
export function alertasDe(c = {}) {
  const a = [];
  if (Number(c.moraMonto) > 0) a.push(`debe $${Math.round(c.moraMonto).toLocaleString('es-CL')} vencidos: no entra al lote`);
  if (!(Number(c.montoEsperado) > 0)) a.push('en $0: este mes no se factura');
  if (!String(c.correo || '').split(/[;,\s]+/).some((x) => CORREO.test(x))) a.push('sin correo válido');
  if (!c.plan || /^sin plan$/i.test(c.plan) || /^free$/i.test(c.plan)) a.push('sin plan');
  if (!c.rut) a.push('sin RUT');
  if (c.precioPlan && Number(c.montoEsperado) > 0 && Math.round(c.precioPlan) !== Math.round(c.montoEsperado)) {
    a.push(`distinto al precio del plan ($${Math.round(c.precioPlan).toLocaleString('es-CL')})`);
  }
  if (c.duplicado) a.push('la empresa tiene más de un cobro este mes');
  return a;
}

/** Lee la columna «Acción» con tolerancia: «No facturar», «NO FACTURAR ESTE MES»… */
export function leerAccion(valor) {
  const v = normal(valor);
  if (!v || v === 'facturar') return 'facturar';
  if (v.startsWith('no')) return 'no facturar este mes';
  if (v.includes('monto') || v.includes('cambiar')) return 'cambiar monto';
  return null;
}

/** «$45.000», «45000», «45.000» → 45000. Vacío → null. Texto → NaN. */
export function leerMonto(valor) {
  if (valor === null || valor === undefined || String(valor).trim() === '') return null;
  if (typeof valor === 'number') return Number.isFinite(valor) ? Math.round(valor) : NaN;
  const limpio = String(valor).replace(/[$\s.]/g, '').replace(',', '.');
  if (!/^-?\d+(\.\d+)?$/.test(limpio)) return NaN;
  return Math.round(Number(limpio));
}

/**
 * Compara lo que vino en el Excel con lo que hay ahora en la base.
 * @param filas   las filas del Excel (objetos con las claves de COLUMNAS)
 * @param actuales Map id → { id, empresa, estado, montoEsperado, correo, observacion, organizacionOk }
 * @returns {{ cambios: Array, rechazos: Array, sinCambios: number }}
 *   cambio  = { id, empresa, campo, antes, despues }
 *   rechazo = { id, empresa, motivo }
 */
export function compararRevision(filas = [], actuales = new Map()) {
  const cambios = []; const rechazos = []; let sinCambios = 0;
  const vistos = new Set();
  for (const f of filas) {
    const id = String(f.id || '').trim();
    if (!id && !String(f.empresa || '').trim()) continue;            // fila vacía
    const actual = actuales.get(id);
    const empresa = actual?.empresa || String(f.empresa || '').trim() || '(sin nombre)';
    if (!/^[0-9a-f-]{36}$/i.test(id) || !actual) { rechazos.push({ id, empresa, motivo: 'El ID no corresponde a un cobro de tu organización (¿se borró o se cambió la columna ID?).' }); continue; }
    if (vistos.has(id)) { rechazos.push({ id, empresa, motivo: 'La fila está repetida en el Excel.' }); continue; }
    vistos.add(id);

    const propios = [];
    const accion = leerAccion(f.accion);
    if (!accion) { rechazos.push({ id, empresa, motivo: `Acción «${f.accion}» no reconocida: usa ${ACCIONES_EXCEL.join(', ')}.` }); continue; }
    const nuevo = leerMonto(f.netoNuevo);
    if (Number.isNaN(nuevo)) { rechazos.push({ id, empresa, motivo: `«${f.netoNuevo}» no es un monto.` }); continue; }
    if (nuevo !== null && nuevo < 0) { rechazos.push({ id, empresa, motivo: 'El monto no puede ser negativo.' }); continue; }

    const antes = Math.round(Number(actual.montoEsperado) || 0);
    if (accion === 'no facturar este mes') {
      if (antes !== 0) propios.push({ campo: 'monto', antes, despues: 0, texto: 'No se factura este mes ($0)' });
    } else if (accion === 'cambiar monto' || nuevo !== null) {
      if (nuevo === null) { rechazos.push({ id, empresa, motivo: '«Cambiar monto» sin «Neto nuevo».' }); continue; }
      if (nuevo === 0) { rechazos.push({ id, empresa, motivo: 'Para no facturar usa la acción «no facturar este mes», no un monto en 0.' }); continue; }
      if (nuevo !== antes) propios.push({ campo: 'monto', antes, despues: nuevo });
    }

    const correoNuevo = String(f.correo ?? '').trim();
    if (correoNuevo !== String(actual.correo || '').trim()) {
      const malos = correoNuevo.split(/[;,\s]+/).filter(Boolean).filter((x) => !CORREO.test(x));
      if (!correoNuevo || malos.length) { rechazos.push({ id, empresa, motivo: `Correo no válido: «${correoNuevo || '(vacío)'}».` }); continue; }
      propios.push({ campo: 'correo', antes: actual.correo || '', despues: correoNuevo });
    }
    const obs = String(f.observacion ?? '').trim();
    if (obs !== String(actual.observacion || '').trim()) propios.push({ campo: 'observacion', antes: actual.observacion || '', despues: obs });

    if (!propios.length) { sinCambios++; continue; }
    // Lo que ya se emitió no se toca: el Excel es de antes de facturar.
    if (actual.estado !== 'POR_EMITIR') { rechazos.push({ id, empresa, motivo: `Ya no está por emitir (${actual.estado}): no se cambia.` }); continue; }
    for (const p of propios) cambios.push({ id, empresa, ...p });
  }
  return { cambios, rechazos, sinCambios };
}
