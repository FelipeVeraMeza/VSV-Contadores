// «MARCAR PAGADA» CON EL MEDIO DE PAGO · 23-10-2026
// ----------------------------------------------------------------------------
// «Cuando diga que está pagada debe indicar cómo se pagó: Flow, transferencia
// u otro medio. Si es por Flow debe vincular el pago con los que ya están
// registrados, y debería haber una automatización que diga “oye, ¿es este?”, o
// se busca de manera manual» (Felipe, 22-10-2026).
//
// Lo puro va acá (lo prueba qa/casos/pago-de-cobro.test.mjs); lo que toca la
// base, en src/services/flow/pagosFlow.js · candidatosDeCobro y pagarCobro.
// ----------------------------------------------------------------------------

// El orden es el del diálogo. 'flow' va primero: es como paga la mayoría.
export const MEDIOS_PAGO = ['flow', 'transferencia', 'efectivo', 'cheque', 'tarjeta', 'otro'];

export const NOMBRE_MEDIO = {
  flow: 'Flow',
  transferencia: 'Transferencia',
  efectivo: 'Efectivo',
  cheque: 'Cheque',
  tarjeta: 'Tarjeta',
  otro: 'Otro',
};

// Con estos medios el pago puede (o debe) ligarse a algo que ya está en el
// sistema: Flow, a un pago de Flow; la transferencia, a un abono de la cartola.
export const MEDIO_CON_VINCULO = { flow: 'flow', transferencia: 'banco' };

const redondo = (n) => Math.round(Number(n) || 0);
const pesos = (n) => `$${redondo(n).toLocaleString('es-CL')}`;
const diasEntre = (a, b) => {
  const x = Date.parse(`${String(a).slice(0, 10)}T12:00:00Z`);
  const y = Date.parse(`${String(b).slice(0, 10)}T12:00:00Z`);
  return Number.isFinite(x) && Number.isFinite(y) ? Math.round(Math.abs(x - y) / 864e5) : null;
};

/**
 * Qué tan probable es que `pago` sea el de `cobro`.
 * @param pago   { monto, fecha, pagador, cobroOrdenId, texto }
 * @param cobro  { id, empresaId, empresa, folio, emision, saldo }
 * @param empresasDelPagador  ids de empresa donde está el correo del pagador
 * @returns {{ puntos: number, razones: string[], cuadra: 'exacto'|'parcial'|'sobra' }}
 */
export function puntajePago(pago = {}, cobro = {}, { empresasDelPagador = [] } = {}) {
  let puntos = 0;
  const razones = [];
  const monto = redondo(pago.monto);
  const saldo = redondo(cobro.saldo);

  if (pago.cobroOrdenId && pago.cobroOrdenId === cobro.id) {
    puntos += 100;
    razones.push('El enlace de pago era de esta factura');
  }
  const folio = String(cobro.folio || '').trim();
  if (folio && new RegExp(`(^|\\D)${folio}(\\D|$)`).test(String(pago.texto || ''))) {
    puntos += 60;
    razones.push(`Menciona la factura N° ${folio}`);
  }
  if (cobro.empresaId && empresasDelPagador.includes(cobro.empresaId)) {
    puntos += 50;
    razones.push(pago.pagador ? `El correo ${pago.pagador} es de ${cobro.empresa || 'esta empresa'}` : 'El pagador es de esta empresa');
  }

  let cuadra = 'exacto';
  if (Math.abs(monto - saldo) <= 1) {
    puntos += 40;
    razones.push('El monto es justo lo que debe');
  } else if (monto < saldo) {
    cuadra = 'parcial';
    puntos += 5;
    razones.push(`Abono parcial: quedarían ${pesos(saldo - monto)}`);
  } else {
    cuadra = 'sobra';
    puntos -= 10;
    razones.push(`Sobran ${pesos(monto - saldo)}`);
  }

  if (pago.fecha && cobro.emision) {
    if (String(pago.fecha).slice(0, 10) < String(cobro.emision).slice(0, 10)) {
      puntos -= 15;
      razones.push('El pago es anterior a la factura');
    } else {
      puntos += 5;
    }
    const d = diasEntre(pago.fecha, cobro.emision);
    if (d !== null) puntos -= Math.min(20, Math.floor(d / 7));
  }
  return { puntos, razones, cuadra };
}

/**
 * La sugerencia «¿es este?»: el mejor candidato si es claro. Claro = el motor
 * de la bandeja lo propone para esta factura, o tiene una pista fuerte (orden,
 * folio o correo del cliente) Y el monto calza. Solo el monto no alcanza: dos
 * clientes con el mismo plan pagan lo mismo.
 */
export function sugerido(candidatos = []) {
  const [mejor, segundo] = candidatos;
  if (!mejor) return null;
  const fuerte = mejor.propuesto || (mejor.puntos >= 90);
  if (!fuerte) return null;
  // Dos candidatos igual de buenos: que elija una persona.
  if (segundo && !mejor.propuesto && segundo.puntos >= mejor.puntos - 5) return null;
  return mejor;
}

/** Ordena: primero lo que propone el motor, después por puntaje y fecha más nueva. */
export const ordenarCandidatos = (lista = []) => [...lista].sort((a, b) =>
  (Number(!!b.propuesto) - Number(!!a.propuesto))
  || (b.puntos - a.puntos)
  || String(b.fecha || '').localeCompare(String(a.fecha || '')));

// UN PAGO PARA VARIAS FACTURAS · 04-11-2026
// KEOA GROUP pagó $35.700 por tres facturas de $11.900. Ligarlo a una sola dejaba
// $23.800 como saldo a favor y el pago ya no se podía ligar a las otras dos.
const igual = (a, b) => Math.abs(redondo(a) - redondo(b)) <= 1;
const masAntigua = (a, b) =>
  String(a.periodo || '').localeCompare(String(b.periodo || ''))
  || String(a.emision || '').localeCompare(String(b.emision || ''))
  || String(a.folio || '').localeCompare(String(b.folio || ''), 'es', { numeric: true });
const MAX_COMBINAR = 11; // otras facturas de la empresa que se prueban en combinaciones

/**
 * Qué facturas de la empresa paga un pago, partiendo de la que se abrió. Si
 * ninguna combinación calza exacto no adivina: queda solo la abierta y elige una
 * persona. Una factura emitida después del pago no se suma sola.
 * @returns {{ ids: string[], exacto: boolean }} ids de la más antigua a la más nueva
 */
export function facturasQueCubre(monto, facturas = [], cobroId, fechaPago = null) {
  const abierta = facturas.find((f) => f.id === cobroId);
  if (!abierta) return { ids: [cobroId], exacto: false };
  if (igual(monto, abierta.saldo)) return { ids: [cobroId], exacto: true };
  const dia = String(fechaPago || '').slice(0, 10);
  const otras = facturas
    .filter((f) => f.id !== cobroId && redondo(f.saldo) > 0 && (!dia || !f.emision || String(f.emision).slice(0, 10) <= dia))
    .sort(masAntigua)
    .slice(0, MAX_COMBINAR);
  let mejor = null;
  for (let marca = 1; marca < (1 << otras.length); marca++) {
    const indices = otras.map((_, i) => i).filter((i) => marca & (1 << i));
    const suma = indices.reduce((s, i) => s + redondo(otras[i].saldo), redondo(abierta.saldo));
    if (!igual(suma, monto)) continue;
    // Las menos facturas posibles y, entre esas, las más antiguas.
    const peso = indices.reduce((s, i) => s + i, 0);
    if (!mejor || indices.length < mejor.indices.length || (indices.length === mejor.indices.length && peso < mejor.peso)) {
      mejor = { indices, peso };
    }
  }
  if (!mejor) return { ids: [cobroId], exacto: false };
  const elegidas = [abierta, ...mejor.indices.map((i) => otras[i])].sort(masAntigua);
  return { ids: elegidas.map((f) => f.id), exacto: true };
}

/**
 * Reparte el pago: a cada factura su saldo, de la más antigua a la más nueva.
 * `sinPlata` son las elegidas a las que ya no les llega nada.
 * @returns {{ aplicaciones: {cobroId, monto}[], sobra: number, falta: number, sinPlata: string[] }}
 */
export function repartirPago(monto, facturas = []) {
  let queda = redondo(monto);
  const aplicaciones = [];
  const sinPlata = [];
  const total = facturas.reduce((s, f) => s + redondo(f.saldo), 0);
  for (const f of [...facturas].sort(masAntigua)) {
    const aplicar = Math.min(redondo(f.saldo), queda);
    if (aplicar > 1) aplicaciones.push({ cobroId: f.id, monto: aplicar });
    else sinPlata.push(f.id);
    queda -= Math.max(aplicar, 0);
  }
  const dif = redondo(monto) - total;
  return { aplicaciones, sobra: dif > 1 ? dif : 0, falta: dif < -1 ? -dif : 0, sinPlata };
}

/** Filtro de la búsqueda manual: monto, nombre, correo, orden de Flow o glosa. */
export function coincideBusqueda(c = {}, texto = '') {
  const t = String(texto || '').trim().toLowerCase();
  if (!t) return true;
  const digitos = t.replace(/[.$\s]/g, '');
  if (/^\d+$/.test(digitos) && digitos.length >= 3) {
    if (String(redondo(c.monto)).includes(digitos)) return true;
  }
  return [c.pagador, c.pagadorNombre, c.detalle, c.orden, ...(c.empresasPagador || [])]
    .some((v) => String(v || '').toLowerCase().includes(t));
}

/**
 * Lo que dice la fila cuando el cobro está pagado: «Flow · orden SP12…»,
 * «Transferencia · registró Matías». Vacío si no se sabe.
 */
// 23-12-2026: un cargo a la tarjeta inscrita (orden TJ-…, services/flow/cargoTarjeta.js)
// se lee «Tarjeta (automático)», para no confundirlo con una tarjeta pasada a mano.
export const esCargoATarjeta = (orden) => /^TJ-/.test(String(orden || ''));
export function comoSePago(c = {}) {
  const partes = [];
  if (c.medioPago) partes.push(c.medioPago === 'tarjeta' && esCargoATarjeta(c.flowOrden) ? 'Tarjeta (automático)' : NOMBRE_MEDIO[c.medioPago] || c.medioPago);
  if (c.flowOrden) partes.push(`orden ${c.flowOrden}`);
  if (c.pagoRegistradoPor) partes.push(`registró ${c.pagoRegistradoPor}`);
  return partes.join(' · ');
}

/**
 * Valida lo que llega para marcar pagada sin vínculo. Devuelve el texto del
 * error o null. `hoy` es 'AAAA-MM-DD' de Chile.
 */
export function errorDePagoManual({ medio, fecha, nota }, hoy) {
  if (!MEDIOS_PAGO.includes(medio)) return 'Elige cómo se pagó.';
  if (medio === 'flow') {
    return 'Un pago por Flow se elige de la lista de pagos de Flow. Si no aparece, tráelos desde Bancos («Traer pagos de Flow») o regístralo como «Otro» con una nota.';
  }
  if (medio === 'otro' && !String(nota || '').trim()) return 'Escribe cuál fue el medio de pago.';
  if (fecha !== undefined && fecha !== null && fecha !== '') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(fecha)) || Number.isNaN(Date.parse(`${fecha}T12:00:00Z`))) return 'La fecha de pago no es válida.';
    if (hoy && String(fecha) > hoy) return 'La fecha de pago no puede ser futura.';
  }
  return null;
}

// MONTO MENOR AL DE LA FACTURA AL MARCAR PAGADA · 10-11-2026
// «En cobros del mes intenté ingresar un monto menor al de la factura y solo
// puedo marcar el total» (Víctor, vía Felipe, 10-11-2026). El registro «a mano»
// marcaba la factura entera; el abono existía, pero en otro botón («Pagos»).
// Ahora el mismo diálogo pide el monto: igual al saldo → pagada; menor → abono
// (la factura sigue pendiente por la diferencia); mayor → se rechaza acá, porque
// el saldo a favor tiene su propio camino en «Pagos».
//
// El monto llega como texto de pantalla: «59.500» son cincuenta y nueve mil
// quinientos (el punto es separador de miles), y el signo se mira ANTES de
// limpiar, igual que en registrarAbono.
export function decidirPagoManual(texto, saldo) {
  const debe = redondo(saldo);
  const crudo = String(texto ?? '').trim();
  if (!crudo) return { tipo: 'total', monto: debe };
  if (/-/.test(crudo)) return { tipo: 'error', mensaje: 'El monto no puede ser negativo.' };
  const monto = redondo(crudo.replace(/[^0-9]/g, ''));
  if (monto <= 0) return { tipo: 'error', mensaje: 'El monto tiene que ser mayor que cero.' };
  if (monto > debe + 1) {
    return { tipo: 'error', mensaje: `El monto supera lo que debe (${pesos(debe)}). Si pagó de más, regístralo en «Pagos» como saldo a favor.` };
  }
  if (monto >= debe - 1) return { tipo: 'total', monto: debe };
  return { tipo: 'abono', monto, falta: debe - monto };
}

// POSIBLE PAGO DOBLE · 11-11-2026
// claudioponce.l@gmail.com pagó $11.900 por el botón de la web a las 10:03 y otra
// vez a las 10:07, por una sola factura de $11.900. Nada lo advertía: el que
// marcaba pagada elegía uno y el otro quedaba suelto en la bandeja como «sin
// factura». Dos pagos del MISMO correo, por el MISMO monto y con poco tiempo
// entre ellos casi siempre son un reintento que sí pasó.
//
// `pagos`: [{ id, pagador, monto, at (fecha y hora), orden, ligado }]. Devuelve
// un Map id → { orden, at, minutos, ligado } con el gemelo más cercano en el
// tiempo. Sin correo no se juzga: «sin datos» no es la misma persona.
export const HORAS_PAGO_DOBLE = 48;
export function pagosGemelos(pagos = [], horas = HORAS_PAGO_DOBLE) {
  const grupos = new Map();
  for (const p of pagos) {
    const correo = String(p?.pagador || '').trim().toLowerCase();
    const monto = redondo(p?.monto);
    const t = Date.parse(p?.at);
    if (!correo || !(monto > 0) || Number.isNaN(t)) continue;
    const clave = `${correo}|${monto}`;
    if (!grupos.has(clave)) grupos.set(clave, []);
    grupos.get(clave).push({ ...p, t });
  }
  const tope = horas * 3600e3;
  const gemelos = new Map();
  for (const lista of grupos.values()) {
    if (lista.length < 2) continue;
    for (const p of lista) {
      let mejor = null;
      for (const o of lista) {
        if (o.id === p.id) continue;
        const d = Math.abs(o.t - p.t);
        if (d <= tope && (!mejor || d < mejor.d)) mejor = { d, o };
      }
      if (mejor) {
        gemelos.set(p.id, {
          orden: mejor.o.orden || null, at: mejor.o.at, minutos: Math.round(mejor.d / 60e3), ligado: !!mejor.o.ligado,
        });
      }
    }
  }
  return gemelos;
}

/** La línea del aviso: «Misma persona y mismo monto 4 min antes (orden 188107599): posible pago doble». */
export function textoPagoDoble(g) {
  if (!g) return '';
  const m = Number(g.minutos) || 0;
  const cuando = m < 60 ? `${m} min` : m < 48 * 60 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} días`;
  const yaLigado = g.ligado ? ', ese ya está ligado a una factura' : '';
  return `Otro pago igual de la misma persona con ${cuando} de diferencia${g.orden ? ` (orden ${g.orden})` : ''}${yaLigado}: posible pago doble`;
}
