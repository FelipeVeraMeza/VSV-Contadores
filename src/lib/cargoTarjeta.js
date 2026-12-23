// ============================================================================
// ¿SE LE COBRA HOY A LA TARJETA? · 09-12-2026
// ----------------------------------------------------------------------------
// Las reglas del cargo automático, sin base ni Flow, para poder probarlas caso
// por caso (qa/casos/cargo-tarjeta.test.mjs). Plan: docs/plan-flow-cargo-
// automatico.md. Lo decidió Felipe el 09-12-2026:
//
//   · Se factura a fin de mes (ej. el 28) y el cliente paga como quiera.
//   · El DÍA 3 del mes de pago se carga la tarjeta SOLO a quien sigue impago.
//     Quien pagó antes —tarjeta, transferencia o Flow— no recibe ningún cargo.
//   · Una factura emitida después del 3 se cobra al día siguiente de emitida.
//   · Si rechaza, un reintento desde el vencimiento (día 5). Después, cobranza
//     normal. Nunca más de dos intentos automáticos por factura.
//   · La deuda de meses anteriores no se cobra sola: la decide una persona.
//
// «Impago» es estricto: tampoco se cobra si ya pagó por Flow o transfirió y
// solo falta el visto bueno (si no, al que transfirió el día 1 se le cobraría
// dos veces).
// ============================================================================

export const DIA_CARGO = 3
export const MONTO_MINIMO = 350          // el mínimo de Flow (flowApi.MONTO_MINIMO_FLOW)
// Flow, por omisión, no deja cargar más de $250.000 de una vez (ni $500.000 al día
// por cliente): https://web.flow.cl/en-cl/preguntas-frecuentes/cargo-automatico/
// Si Flow sube el límite, FLOW_CARGO_TOPE lo sube acá, nunca sobre TOPE_MAXIMO.
export const TOPE_ABSOLUTO = 250_000     // sobre esto, nunca sin una persona (RQ-15)
export const TOPE_MAXIMO = 500_000
export const topeDeCargo = (pedido) => {
  const n = Math.round(Number(pedido) || 0)
  return n > 0 ? Math.min(n, TOPE_MAXIMO) : TOPE_ABSOLUTO
}
export const VECES_REFERENCIA = 2        // ni sobre el doble de lo que paga normalmente
export const INTENTOS_AUTOMATICOS = [1, 2]

const ES_DIA = /^\d{4}-\d{2}-\d{2}$/
const dosDigitos = (n) => String(n).padStart(2, '0')

export const sumarDias = (dia, n) => {
  const [a, m, d] = dia.split('-').map(Number)
  return new Date(Date.UTC(a, m - 1, d + n)).toISOString().slice(0, 10)
}
const mayor = (a, b) => (a > b ? a : b)

/** El vencimiento de la factura; sin él, el 5 del mes siguiente al servicio. */
export const vencimientoDe = ({ vence = null, periodo = null } = {}) => {
  if (ES_DIA.test(String(vence || ''))) return vence
  if (!/^\d{4}-\d{2}/.test(String(periodo || ''))) return null
  const [a, m] = String(periodo).split('-').map(Number)
  return new Date(Date.UTC(a, m, 5)).toISOString().slice(0, 10)
}

/** Nuestro número de orden del cargo: fijo por factura e intento (máx. 45). */
export const ordenDeCargo = (cobroId, intento) =>
  `TJ-${String(cobroId).replace(/-/g, '').toUpperCase()}-${Number(intento)}`

const saltar = (motivo) => ({ accion: 'saltar', motivo })
const esperar = (motivo) => ({ accion: 'esperar', motivo })
const revisar = (motivo) => ({ accion: 'revisar', motivo })

/**
 * Qué hacer hoy con un cobro de una empresa.
 *
 * @param {object} c
 *   estado, folio, esPrueba, saldo (con IVA), referencia (lo que paga normalmente,
 *   con IVA), vence 'AAAA-MM-DD', periodo 'AAAA-MM', emitida 'AAAA-MM-DD',
 *   pagadoPorFlow, transferido, enCartera,
 *   pagoSinLigar: { monto, dia, origen } | null  (pago del cliente aún sin factura),
 *   puntual: true si no es la factura de su plan mensual,
 *   tarjeta: { estado, pausaMes 'AAAA-MM' | null },
 *   intentos: [{ intento, estado, dia 'AAAA-MM-DD' }]
 * @param {string} hoy 'AAAA-MM-DD' en Chile
 * @returns {{accion: 'cobrar'|'saltar'|'esperar'|'revisar', motivo: string, intento?: number}}
 *   saltar  = no corresponde (y está bien así)
 *   esperar = todavía no, pero sí más adelante
 *   revisar = no se cobra solo: lo tiene que mirar una persona
 */
/**
 * Las razones de ESTADO para no cobrar (sin fechas ni topes): las comparten el
 * día 3 y el cargo inmediato al inscribir la tarjeta. null = nada lo impide.
 */
export function bloqueoPorEstado(c) {
  if (c.estado === 'PAGADA' || c.estado === 'PENDIENTE_RECIBO') return saltar('ya está pagada')
  if (c.estado === 'ANULADA') return saltar('está anulada')
  if (c.estado === 'POR_EMITIR' || !c.folio) return esperar('la factura todavía no se emite')
  if (c.estado !== 'PENDIENTE_PAGO') return saltar(`su cobro está ${String(c.estado).toLowerCase()}`)
  if (c.esPrueba) return saltar('es un cobro de prueba')
  if (c.pagadoPorFlow) return saltar('ya pagó por Flow; falta el visto bueno')
  if (c.transferido) return saltar('ya transfirió; falta el visto bueno')
  // Pagó por el botón de la web o transfirió, y el pago todavía no se liga a una
  // factura (23-12-2026): podría ser esta. Cobrarle sería cobrar dos veces.
  if (c.pagoSinLigar) {
    return revisar(`tiene un pago sin ligar por $${Math.round(Number(c.pagoSinLigar.monto) || 0).toLocaleString('es-CL')} en «Pagos por aprobar»`)
  }
  const intentos = Array.isArray(c.intentos) ? c.intentos : []
  if (intentos.some((i) => i.estado === 'pagado')) return saltar('ya se cobró con la tarjeta; falta el visto bueno')
  if (intentos.some((i) => i.estado === 'creando' || i.estado === 'dudoso')) {
    return revisar('hay un cargo anterior sin confirmar en Flow')
  }
  if (Math.round(Number(c.saldo) || 0) <= 0) return saltar('no tiene saldo por pagar')
  return null
}

export function decidirCargo(c, hoy, { topeAbsoluto = TOPE_ABSOLUTO } = {}) {
  if (c?.tarjeta?.estado !== 'inscrita') return saltar('no tiene tarjeta inscrita')
  const bloqueo = bloqueoPorEstado(c)
  if (bloqueo) return bloqueo

  const intentos = Array.isArray(c.intentos) ? c.intentos : []
  const saldo = Math.round(Number(c.saldo) || 0)

  const vence = vencimientoDe(c)
  if (!vence) return revisar('no se sabe a qué mes corresponde la factura')
  const mesPago = vence.slice(0, 7)
  if (c.tarjeta.pausaMes && String(c.tarjeta.pausaMes).slice(0, 7) === mesPago) return saltar('cargo pausado este mes')

  const mesHoy = hoy.slice(0, 7)
  if (mesHoy < mesPago) return esperar(`se cobra desde el ${DIA_CARGO} de ${mesPago}`)
  if (mesHoy > mesPago) return saltar('es deuda de un mes anterior: se cobra a mano')

  // Desde cuándo: el día 3, o el día siguiente a la emisión si salió después.
  const dia3 = `${mesPago}-${dosDigitos(DIA_CARGO)}`
  const desde = ES_DIA.test(String(c.emitida || '')) ? mayor(dia3, sumarDias(c.emitida, 1)) : dia3

  const auto = intentos.filter((i) => INTENTOS_AUTOMATICOS.includes(Number(i.intento)))
  const primero = auto.find((i) => Number(i.intento) === 1)
  const segundo = auto.find((i) => Number(i.intento) === 2)

  let intento
  if (!primero) {
    if (hoy < desde) return esperar(`se cobra el ${desde}`)
    intento = 1
  } else if (!segundo) {
    // El primero falló (rechazado o error): reintento desde el vencimiento, y
    // nunca el mismo día del primero.
    const reintento = mayor(vence, sumarDias(primero.dia || hoy, 1))
    if (hoy < reintento) return esperar(`la tarjeta rechazó; se reintenta el ${reintento}`)
    intento = 2
  } else {
    return saltar('la tarjeta rechazó dos veces: pasa a la cobranza normal')
  }

  // Los topes van al final: solo importan si de verdad se iba a cobrar.
  if (saldo < MONTO_MINIMO) return revisar(`el saldo ($${saldo}) es menor al mínimo de Flow`)
  if (c.enCartera === false) return revisar('la empresa está fuera de cartera')
  // El cliente autorizó su mensualidad, no un trámite suelto (23-12-2026).
  if (c.puntual) return revisar('es una factura puntual, no la de su plan mensual')
  if (saldo > topeAbsoluto) return revisar(`el monto supera el tope de $${topeAbsoluto.toLocaleString('es-CL')}`)
  const referencia = Math.round(Number(c.referencia) || 0)
  if (referencia > 0 && saldo > referencia * VECES_REFERENCIA) {
    return revisar(`el monto es más del doble de lo que paga normalmente ($${referencia.toLocaleString('es-CL')})`)
  }
  return { accion: 'cobrar', motivo: intento === 1 ? 'cargo del mes' : 'reintento', intento }
}
