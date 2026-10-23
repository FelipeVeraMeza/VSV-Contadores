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
export function comoSePago(c = {}) {
  const partes = [];
  if (c.medioPago) partes.push(NOMBRE_MEDIO[c.medioPago] || c.medioPago);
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
