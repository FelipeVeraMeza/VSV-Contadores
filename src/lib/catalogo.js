// LÓGICA PURA DEL CATÁLOGO (planes, tramos y servicios) · 19-10-2026
// Felipe: «el catálogo se ve súper feo y desordenado, que se vea más
// profesional». La pantalla (src/components/crm/views/CatalogoPanel.jsx) se
// rehizo; lo que decide qué mostrar y qué avisar vive acá para probarlo sin
// navegador (qa/casos/catalogo-pantalla.test.mjs).

export const IVA = 0.19;

export const pesos = (n) => `$${Math.round(Number(n) || 0).toLocaleString('es-CL')}`;
export const conIva = (n) => Math.round((Number(n) || 0) * (1 + IVA));

/** '3.000.000', '$ 3000000' o 3000000 → 3000000. Vacío o basura → null. */
export const leerMonto = (v) => {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const d = String(v).replace(/[^\d]/g, '');
  return d ? Number(d) : null;
};

/** 3000000 → '3.000.000' (para mostrar dentro de un campo). */
export const montoEnCampo = (v) => {
  const n = leerMonto(v);
  return n === null ? '' : n.toLocaleString('es-CL');
};

/** Montos grandes en corto: 3000000 → '$3M', 1500000 → '$1,5M', 800000 → '$800 mil'. */
export const montoCorto = (n) => {
  const x = Number(n) || 0;
  if (x >= 1e6) return `$${(x / 1e6).toLocaleString('es-CL', { maximumFractionDigits: 1 })}M`;
  if (x >= 1e3) return `$${Math.round(x / 1e3).toLocaleString('es-CL')} mil`;
  return pesos(x);
};

/** Lo que cobra un plan: «$30.000 – $70.000» si tiene tramos, «$70.000» si no. */
export const rangoPlan = (plan) => {
  const precios = (plan?.tramos || []).filter((t) => t.activo !== false).map((t) => Number(t.precioNeto) || 0);
  if (!precios.length) return { min: Number(plan?.precioBase) || 0, max: Number(plan?.precioBase) || 0, porTramos: false };
  return { min: Math.min(...precios), max: Math.max(...precios), porTramos: true };
};
export const textoRango = ({ min, max }) => (min === max ? pesos(min) : `${pesos(min)} – ${pesos(max)}`);

/**
 * Revisa la escalera de tramos ANTES de mandarla. Devuelve una lista de
 * avisos { indice, tipo, grave, texto }:
 *   grave  → el servidor la rechazaría (solape, tope antes del inicio, falta precio)
 *   aviso  → se puede guardar, pero conviene mirar (hueco entre tramos, no
 *            parte en 0, precio que baja al subir de tramo)
 * Mismas reglas que guardarTramos en catalogo.controllers.js.
 */
export const revisarEscalera = (tramos = []) => {
  const avisos = [];
  const filas = (tramos || []).map((t, i) => ({
    i, min: leerMonto(t.min) ?? 0, max: leerMonto(t.max), precio: leerMonto(t.precioNeto),
  }));
  for (const f of filas) {
    if (f.max === null) avisos.push({ indice: f.i, tipo: 'sinTope', grave: true, texto: `Al tramo ${f.i + 1} le falta el tope.` });
    else if (f.max <= f.min) avisos.push({ indice: f.i, tipo: 'invertido', grave: true, texto: `El tramo ${f.i + 1} termina antes de empezar.` });
    if (f.precio === null) avisos.push({ indice: f.i, tipo: 'sinPrecio', grave: true, texto: `Al tramo ${f.i + 1} le falta el precio.` });
  }
  const orden = filas.filter((f) => f.max !== null).sort((a, b) => a.min - b.min);
  if (orden.length && orden[0].min > 0) {
    avisos.push({ indice: orden[0].i, tipo: 'noParteEnCero', grave: false, texto: `Nadie cubre de $0 a ${pesos(orden[0].min)}: esas empresas caen en el precio base.` });
  }
  for (let k = 1; k < orden.length; k++) {
    const a = orden[k - 1]; const b = orden[k];
    if (b.min < a.max) avisos.push({ indice: b.i, tipo: 'solape', grave: true, texto: `Los tramos ${a.i + 1} y ${b.i + 1} se pisan (${pesos(a.max)} y ${pesos(b.min)}).` });
    else if (b.min > a.max) avisos.push({ indice: b.i, tipo: 'hueco', grave: false, texto: `Hueco entre ${pesos(a.max)} y ${pesos(b.min)}: esas empresas no caen en ningún tramo.` });
    if (a.precio !== null && b.precio !== null && b.precio < a.precio) {
      avisos.push({ indice: b.i, tipo: 'bajaPrecio', grave: false, texto: `El tramo ${b.i + 1} cobra menos que el anterior.` });
    }
  }
  return avisos;
};
export const escaleraGuardable = (tramos) => !revisarEscalera(tramos).some((a) => a.grave);

/** Lo que se manda al servidor: montos como números. */
export const tramosParaGuardar = (tramos = []) => tramos.map((t) => ({
  min: leerMonto(t.min) ?? 0,
  max: leerMonto(t.max),
  precioNeto: leerMonto(t.precioNeto),
  rrhhGratis: leerMonto(t.rrhhGratis) ?? 0,
  activo: t.activo !== false,
}));

/** El tramo nuevo arranca donde termina el último (el solape más común, evitado). */
export const tramoSiguiente = (tramos = []) => {
  const ultimo = tramos[tramos.length - 1];
  const desde = ultimo ? (leerMonto(ultimo.max) ?? 0) : 0;
  return { min: desde, max: desde ? desde * 2 : 3000000, precioNeto: ultimo ? leerMonto(ultimo.precioNeto) ?? 0 : 0, rrhhGratis: ultimo ? leerMonto(ultimo.rrhhGratis) ?? 0 : 0, activo: true };
};

/** Servicios filtrados y agrupados por categoría, en el orden de `categorias`. */
export const agruparServicios = (servicios = [], categorias = [], { q = '', categoria = '', inactivos = false } = {}) => {
  const t = String(q).trim().toLowerCase();
  const visibles = servicios.filter((s) => (inactivos || s.activo)
    && (!categoria || s.categoria === categoria)
    && (!t || `${s.nombre} ${s.descripcion || ''}`.toLowerCase().includes(t)));
  const orden = [...categorias, ...new Set(visibles.map((s) => s.categoria).filter((c) => !categorias.includes(c)))];
  return orden
    .map((c) => ({ categoria: c, servicios: visibles.filter((s) => s.categoria === c).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')) }))
    .filter((g) => g.servicios.length);
};

/** Cuántos servicios hay por categoría (para los filtros). */
export const conteoPorCategoria = (servicios = [], inactivos = false) => servicios.reduce((m, s) => {
  if (inactivos || s.activo) m[s.categoria] = (m[s.categoria] || 0) + 1;
  return m;
}, {});
