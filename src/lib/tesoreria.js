// ============================================================================
// CAJA Y COBRANZA, EN NÚMEROS · 05-12-2026
// ----------------------------------------------------------------------------
// Puro: sin base ni red (qa/casos/tesoreria.test.mjs). Fechas 'AAAA-MM-DD'.
// ============================================================================
import { ordenarCartola } from './cartola.js';
import { sumarDias } from './hoyChile.js';

const num = (v) => Number(v) || 0;
const dia = (f) => String(f || '').slice(0, 10);
const entre = (a, b) => Math.round((new Date(`${dia(b)}T12:00:00Z`) - new Date(`${dia(a)}T12:00:00Z`)) / 864e5);
export const mediana = (l) => {
  if (!l.length) return null;
  const o = [...l].sort((a, b) => a - b);
  const m = Math.floor(o.length / 2);
  return o.length % 2 ? o[m] : Math.round((o[m - 1] + o[m]) / 2);
};

/** El saldo con que cerró cada día y el más bajo que tocó. */
export const saldoPorDia = (movs = []) => {
  const d = new Map();
  for (const m of ordenarCartola(movs)) {
    const f = dia(m.fecha);
    const x = d.get(f) || { fecha: f, minimo: Infinity, abonos: 0, cargos: 0 };
    x.cierre = num(m.saldo); x.minimo = Math.min(x.minimo, num(m.saldo));
    x.abonos += num(m.abono); x.cargos += num(m.cargo);
    d.set(f, x);
  }
  return [...d.values()];
};

/** Las fechas en que toca un compromiso mensual dentro del tramo. Día 31 → el último del mes. */
export const fechasDeCompromiso = (diaMes, desde, hasta) => {
  const out = [];
  let [a, m] = desde.split('-').map(Number);
  for (let i = 0; i < 14; i++) {
    const ultimo = new Date(Date.UTC(a, m, 0)).getUTCDate();
    const f = `${a}-${String(m).padStart(2, '0')}-${String(Math.min(diaMes, ultimo)).padStart(2, '0')}`;
    if (f > hasta) break;
    if (f >= desde) out.push(f);
    m += 1; if (m > 12) { m = 1; a += 1; }
  }
  return out;
};

/**
 * Cómo va a estar la caja los próximos `dias`.
 *   ingresos: [{ empresaId, saldo, vence }] facturas pendientes
 *   demoras:  Map(empresaId → días que suele tardar tras vencer)
 * Lo ya vencido NO se cuenta como ingreso seguro: va aparte en `porRecuperar`.
 */
export const proyectarCaja = ({ saldo = 0, hoy, dias = 30, ingresos = [], demoras = new Map(), compromisos = [], egresos = [] }) => {
  const hasta = sumarDias(hoy, dias);
  const eventos = [];
  let porRecuperar = 0;
  for (const i of ingresos) {
    if (!(num(i.saldo) > 0)) continue;
    if (!i.vence || dia(i.vence) < hoy) { porRecuperar += num(i.saldo); continue; }
    const f = sumarDias(dia(i.vence), Math.max(0, demoras.get(i.empresaId) ?? 0));
    if (f <= hasta) eventos.push({ fecha: f, monto: num(i.saldo), nombre: i.empresa || 'Factura', tipo: 'ingreso' });
  }
  for (const c of compromisos) {
    for (const f of fechasDeCompromiso(num(c.dia), hoy, hasta)) eventos.push({ fecha: f, monto: -num(c.monto), nombre: c.nombre, tipo: 'compromiso' });
  }
  for (const e of egresos) {
    if (num(e.monto) > 0 && e.fecha >= hoy && e.fecha <= hasta) eventos.push({ fecha: e.fecha, monto: -num(e.monto), nombre: e.nombre, tipo: e.tipo || 'compromiso' });
  }
  const serie = [];
  let s = num(saldo);
  let minimo = { fecha: hoy, saldo: s };
  for (let i = 0; i <= dias; i++) {
    const f = sumarDias(hoy, i);
    s += eventos.filter((e) => e.fecha === f).reduce((t, e) => t + e.monto, 0);
    serie.push({ fecha: f, saldo: Math.round(s) });
    if (s < minimo.saldo) minimo = { fecha: f, saldo: Math.round(s) };
  }
  eventos.sort((a, b) => a.fecha.localeCompare(b.fecha));
  return {
    serie, eventos, minimo, final: serie.at(-1).saldo, porRecuperar: Math.round(porRecuperar),
    entra: Math.round(eventos.filter((e) => e.monto > 0).reduce((t, e) => t + e.monto, 0)),
    sale: Math.round(eventos.filter((e) => e.monto < 0).reduce((t, e) => t - e.monto, 0)),
  };
};

/**
 * Cómo paga cada cliente: mediana de días entre emisión y pago, y de días tras
 * el vencimiento. Con menos de 2 facturas pagadas no se dice nada.
 *   cobros: [{ empresaId, empresa, emision, vence, pago }]
 */
export const habitosDePago = (cobros = []) => {
  const g = new Map();
  for (const c of cobros) {
    if (!c.pago || !c.emision || entre(c.emision, c.pago) < 0) continue;
    if (!g.has(c.empresaId)) g.set(c.empresaId, { empresaId: c.empresaId, empresa: c.empresa, demora: [], atraso: [] });
    g.get(c.empresaId).demora.push(entre(c.emision, c.pago));
    if (c.vence) g.get(c.empresaId).atraso.push(entre(c.vence, c.pago));
  }
  return [...g.values()].filter((x) => x.demora.length >= 2)
    .map((x) => ({ empresaId: x.empresaId, empresa: x.empresa, facturas: x.demora.length, demora: mediana(x.demora), atraso: mediana(x.atraso) }));
};

/**
 * Clientes que ya deberían haber pagado según SU costumbre (3 días de margen) y
 * no lo han hecho. El que siempre paga a los 40 días no aparece al día 10.
 */
export const atrasadosRespectoDeSuCostumbre = (pendientes = [], habitos = [], hoy) => {
  const h = new Map(habitos.map((x) => [x.empresaId, x]));
  return pendientes.filter((p) => h.has(p.empresaId) && p.emision)
    .map((p) => ({ ...p, suele: h.get(p.empresaId).demora, lleva: entre(p.emision, hoy) }))
    .filter((p) => p.lleva > p.suele + 3)
    .map((p) => ({ ...p, dias: p.lleva - p.suele }))
    .sort((a, b) => b.dias - a.dias);
};
