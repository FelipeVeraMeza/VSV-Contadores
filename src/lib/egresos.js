// ============================================================================
// EN QUÉ SE VA LA PLATA · 05-12-2026
// ----------------------------------------------------------------------------
// Desde noviembre, $7,3 de $11 millones salían sin decir a quién («Cargo por
// transf de fondos autoservicio»). El N° de documento de esas filas trae la
// CUENTA de destino (9 primeros dígitos): «951389631» es «Transfer a V.VOLLAIRE
// SIL» y «95138963100» el cargo genérico a la misma persona. Con eso se completa
// el destinatario. «Traspaso a otro banco» no la trae: hay que preguntarla.
// Puro: sin base ni red (qa/casos/egresos.test.mjs).
// ============================================================================
import { normalizarNombre } from './pagadores.js';

// Cada categoría con la cuenta del plan que le toca al contabilizar.
export const CATEGORIAS = [
  { id: 'retiro_socio', nombre: 'Retiro de socio', cuenta: '1111-01', gasto: false },
  { id: 'proveedor', nombre: 'Proveedor (con factura)', cuenta: '2116-01', gasto: true },
  { id: 'honorarios', nombre: 'Honorarios', cuenta: '2105-04', gasto: true },
  { id: 'sueldos', nombre: 'Sueldos', cuenta: '2105-02', gasto: true },
  { id: 'cotizaciones', nombre: 'Cotizaciones', cuenta: '2108-07', gasto: true },
  { id: 'impuestos', nombre: 'Impuestos (F29, renta)', cuenta: '4201-05', gasto: true },
  { id: 'arriendo', nombre: 'Arriendo', cuenta: '4201-30', gasto: true },
  { id: 'servicios', nombre: 'Luz, agua, teléfono', cuenta: '4201-25', gasto: true },
  { id: 'software', nombre: 'Software y sistemas', cuenta: '4201-37', gasto: true },
  { id: 'publicidad', nombre: 'Publicidad', cuenta: '4301-03', gasto: true },
  { id: 'comision', nombre: 'Comisión del banco', cuenta: '4201-10', gasto: true },
  { id: 'devolucion', nombre: 'Devolución a cliente', cuenta: '1104-01', gasto: false },
  { id: 'traspaso', nombre: 'Traspaso entre cuentas propias', cuenta: '2111-55', gasto: false },
  { id: 'otro', nombre: 'Otro gasto', cuenta: '4201-08', gasto: true },
];
const POR_ID = new Map(CATEGORIAS.map((c) => [c.id, c]));
export const categoriaValida = (id) => POR_ID.has(id);
export const nombreCategoria = (id) => POR_ID.get(id)?.nombre || 'Sin clasificar';
export const cuentaDeCategoria = (id) => POR_ID.get(id)?.cuenta || null;

const mayus = (t) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
// En «TRANSFER DE…» el número es el de la operación, no una cuenta.
const traeCuenta = (g) => /FONDOS AUTOSERVICIO|^TRANSFER A /.test(g);

/** La cuenta BCI de la contraparte que viene en el documento, o null. */
export const cuentaContraparte = (m) => {
  const doc = String(m.documento ?? '').replace(/\D/g, '');
  return traeCuenta(mayus(m.descripcion)) && /^\d{9}(00)?$/.test(doc) ? doc.slice(0, 9) : null;
};

const nombreEnGlosa = (g) => (mayus(g).match(/^TRANSFER A (.+)$/) || [])[1] || null;

/** cuenta de destino → nombre, aprendido de las filas que sí lo dicen. */
export const directorioDeCuentas = (movs = []) => {
  const d = new Map();
  for (const m of movs) {
    const cta = cuentaContraparte(m);
    const n = nombreEnGlosa(m.descripcion);
    if (cta && n) d.set(cta, n);
  }
  return d;
};

/** A quién se le pagó: { nombre, llave } o null si el banco no lo dice. */
export const destinatarioDe = (m, directorio = new Map()) => {
  if (/^COMISION|MANTENCION/.test(mayus(m.descripcion))) return { nombre: 'El banco', llave: 'EL BANCO' };
  const nombre = nombreEnGlosa(m.descripcion) || directorio.get(cuentaContraparte(m)) || null;
  if (nombre) return { nombre, llave: normalizarNombre(nombre) };
  const cta = cuentaContraparte(m);
  return cta ? { nombre: `Cuenta BCI ${cta}`, llave: `CTA ${cta}` } : null;
};

/**
 * La categoría propuesta: { categoria, motivo } o null. Manda lo que alguien ya
 * eligió para ese destinatario; después, lo que la glosa dice sola.
 */
export const proponerCategoria = (m, { directorio = new Map(), reglas = new Map(), socios = [] } = {}) => {
  const d = destinatarioDe(m, directorio);
  if (d && reglas.has(d.llave)) return { categoria: reglas.get(d.llave), motivo: 'Así se clasificó antes a este destinatario' };
  const g = mayus(m.descripcion);
  if (/COMISION|MANTENCION/.test(g)) return { categoria: 'comision', motivo: 'Es un cobro del banco' };
  if (/PREVIRED|COTIZACION/.test(g)) return { categoria: 'cotizaciones', motivo: 'La glosa nombra Previred' };
  if (/\bSII\b|TESORERIA|IMPUESTO/.test(g)) return { categoria: 'impuestos', motivo: 'La glosa nombra impuestos' };
  if (/REMUNERACION|SUELDO/.test(g)) return { categoria: 'sueldos', motivo: 'La glosa nombra sueldos' };
  if (d && socios.some((s) => s(d.nombre))) return { categoria: 'retiro_socio', motivo: 'El destinatario es socio: confirma que sea un retiro' };
  return null;
};

const mesDe = (f) => String(f || '').slice(0, 7);
const dias = (a, b) => Math.abs(new Date(`${a}T12:00:00Z`) - new Date(`${b}T12:00:00Z`)) / 864e5;

/** Mismo destinatario y monto en 5 días: ¿se pagó dos veces? Map id → id del otro. */
export const pagosRepetidos = (egresos = []) => {
  const r = new Map();
  const conLlave = egresos.filter((e) => e.llave && e.cargo >= 10000 && e.categoria !== 'traspaso' && e.categoria !== 'retiro_socio');
  for (const a of conLlave) {
    const b = conLlave.find((x) => x.id !== a.id && x.llave === a.llave && Math.round(x.cargo) === Math.round(a.cargo) && dias(x.fecha, a.fecha) <= 5);
    if (b) r.set(a.id, b.id);
  }
  return r;
};

/**
 * Totales por categoría y mes, y lo que se salió de lo normal: una categoría que
 * en el último mes superó en 50 % (y en $50.000) el promedio de los anteriores.
 */
export const compararMeses = (egresos = []) => {
  const meses = [...new Set(egresos.map((e) => mesDe(e.fecha)))].sort();
  const filas = new Map();
  for (const e of egresos) {
    const k = e.categoria || 'sin';
    if (!filas.has(k)) filas.set(k, { categoria: k, nombre: nombreCategoria(k), total: 0, porMes: {} });
    const f = filas.get(k);
    f.total += e.cargo;
    f.porMes[mesDe(e.fecha)] = (f.porMes[mesDe(e.fecha)] || 0) + e.cargo;
  }
  const ultimo = meses.at(-1);
  const previos = meses.slice(0, -1);
  const salida = [...filas.values()].sort((a, b) => b.total - a.total);
  for (const f of salida) {
    const promedio = previos.length ? previos.reduce((s, m) => s + (f.porMes[m] || 0), 0) / previos.length : 0;
    const actual = f.porMes[ultimo] || 0;
    f.fueraDeLoNormal = f.categoria !== 'sin' && previos.length > 0 && promedio > 0 && actual > promedio * 1.5 && actual - promedio > 50000;
    f.promedio = Math.round(promedio);
  }
  return { meses, filas: salida };
};
