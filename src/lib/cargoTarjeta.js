// ============================================================================
// ¿SE LE COBRA HOY A LA TARJETA? · 09-12-2026, regla nueva el 23-12-2026
// ----------------------------------------------------------------------------
// Las reglas del cobro con tarjeta guardada, sin base ni Flow, para poder
// probarlas caso por caso (qa/casos/cargo-tarjeta-reglas.test.mjs).
//
// LO QUE DECIDIÓ FELIPE EL 23-12-2026 (reemplaza el «día 3 automático»):
//   · NUNCA se carga una tarjeta sin que una persona lo pida, factura por factura,
//     viendo el monto.
//   · Entre el pedido y el cargo pasan 1 o 2 días, para corregir o cancelar.
//   · El monto pedido queda FIJO: si el saldo cambia, no se cobra y se pide de nuevo.
//   · Registrar la tarjeta solo la guarda: no paga ninguna factura.
//
// Sigue igual: si rechaza, un reintento (dentro del mismo pedido) y nunca más de
// dos. Tampoco se cobra si ya pagó por Flow o transfirió y solo falta el visto
// bueno: al que transfirió ayer se le cobraría dos veces.
// ============================================================================

export const ESPERAS = [1, 2]            // días entre el pedido y el cargo
export const ESPERA_DIAS = 2             // si no se elige
export const REINTENTO_DIAS = 2          // después de un rechazo
// Un pedido que no se pudo cobrar en su día (servidor o banco caído) sirve unos
// días más y después se cae: nadie espera un cargo pedido hace semanas.
export const MARGEN_DIAS = 3
export const HORA_CARGO = '09:00'        // utils/cargoTarjetaAutomatico.js
export const HORAS_REINTENTO = ['12:00', '15:00']   // si la de la mañana no corrió
export const MONTO_MINIMO = 350          // el mínimo de Flow (flowApi.MONTO_MINIMO_FLOW)
// Flow, por omisión, no deja cargar más de $250.000 de una vez (ni $500.000 al día
// por cliente): https://web.flow.cl/en-cl/preguntas-frecuentes/cargo-automatico/
// Si Flow sube el límite, FLOW_CARGO_TOPE lo sube acá, nunca sobre TOPE_MAXIMO.
export const TOPE_ABSOLUTO = 250_000
export const TOPE_MAXIMO = 500_000
export const topeDeCargo = (pedido) => {
  const n = Math.round(Number(pedido) || 0)
  return n > 0 ? Math.min(n, TOPE_MAXIMO) : TOPE_ABSOLUTO
}
export const VECES_REFERENCIA = 2        // sobre el doble de lo habitual, se avisa
export const VUELTAS = 2                 // el cargo y un reintento, por pedido

// LO QUE AUTORIZA EL CLIENTE (D5 del plan, puntos 57 y 72). Se muestra en la
// página que lo lleva a Flow y queda guardado en flow_inscripcion con su versión.
// Si cambia una letra, cambia la versión.
// PENDIENTE: que Matías apruebe el texto antes de prender el cobro con tarjeta.
export const VERSION_AUTORIZACION = '2026-12-23.2'
export const TEXTO_AUTORIZACION = 'Tu tarjeta queda guardada en Flow para pagar tus facturas de Simple Pyme. Al registrarla no se cobra ninguna. Después, cada cargo es por el monto de una factura emitida y te llega el comprobante por correo. Puedes darla de baja cuando quieras respondiendo cualquiera de nuestros correos.'

const ES_DIA = /^\d{4}-\d{2}-\d{2}$/
const pesos = (n) => `$${Math.round(Number(n) || 0).toLocaleString('es-CL')}`
const dma = (dia) => String(dia).split('-').reverse().join('-')

export const sumarDias = (dia, n) => {
  const [a, m, d] = dia.split('-').map(Number)
  return new Date(Date.UTC(a, m - 1, d + n)).toISOString().slice(0, 10)
}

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

/** Los días de espera que se pidieron, o 2 si no es una de las opciones. */
export const esperaDe = (dias) => (ESPERAS.includes(Number(dias)) ? Number(dias) : ESPERA_DIAS)

const saltar = (motivo) => ({ accion: 'saltar', motivo })
// `dia`: cuándo se va a cobrar, si se sabe.
const esperar = (motivo, dia = null, vuelta = null) => ({ accion: 'esperar', motivo, ...(dia ? { dia } : {}), ...(vuelta ? { vuelta } : {}) })
const revisar = (motivo) => ({ accion: 'revisar', motivo })
// El pedido ya no sirve: se cierra sin cobrar y, si corresponde, se pide de nuevo.
const detener = (motivo) => ({ accion: 'revisar', motivo, detener: true })

const enCurso = (c) => (c.intentos || []).some((i) => i.estado === 'creando' || i.estado === 'dudoso')

/**
 * Las razones de ESTADO para no cobrar (sin fechas ni topes). null = nada lo
 * impide. Las usan el pedido y el cargo: entre uno y otro el cliente pudo pagar.
 */
export function bloqueoPorEstado(c) {
  if (c.estado === 'PAGADA' || c.estado === 'PENDIENTE_RECIBO') return saltar('ya está pagada')
  if (c.estado === 'ANULADA') return saltar('está anulada')
  if (c.estado === 'POR_EMITIR' || !c.folio) return esperar('la factura todavía no se emite')
  if (c.estado !== 'PENDIENTE_PAGO') return saltar(`su cobro está ${String(c.estado).toLowerCase()}`)
  if (c.esPrueba) return saltar('es un cobro de prueba')
  if (c.pagadoPorFlow) return saltar('ya pagó por Flow; falta el visto bueno')
  if (c.transferido) return saltar('ya transfirió o pagó por la web; falta el visto bueno')
  // Pagó por el botón de la web o transfirió, y el pago todavía no se liga a una
  // factura (23-12-2026): podría ser esta. Cobrarle sería cobrar dos veces.
  if (c.pagoSinLigar) return revisar(`tiene un pago sin ligar por ${pesos(c.pagoSinLigar.monto)} en «Pagos por aprobar»`)
  const intentos = Array.isArray(c.intentos) ? c.intentos : []
  if (intentos.some((i) => i.estado === 'pagado')) return saltar('ya se cobró con la tarjeta; falta el visto bueno')
  if (enCurso(c)) return revisar('hay un cargo anterior sin confirmar en Flow')
  if (Math.round(Number(c.saldo) || 0) <= 0) return saltar('no tiene saldo por pagar')
  return null
}

/** Lo que Flow no deja cobrar, lo pida quien lo pida. null = nada lo impide. */
export function bloqueoPorMonto(c, { topeAbsoluto = TOPE_ABSOLUTO } = {}) {
  const saldo = Math.round(Number(c.saldo) || 0)
  if (saldo < MONTO_MINIMO) return revisar(`el saldo (${pesos(saldo)}) es menor al mínimo de Flow`)
  if (saldo > topeAbsoluto) return revisar(`el monto supera el tope de ${pesos(topeAbsoluto)}`)
  return null
}

/**
 * Lo raro que tiene que ver una persona ANTES de pedir el cobro. No lo impide:
 * la pantalla lo muestra y esa factura no entra en «elegir todas».
 */
export function avisosDeCargo(c, hoy) {
  const saldo = Math.round(Number(c.saldo) || 0)
  const referencia = Math.round(Number(c.referencia) || 0)
  const vence = vencimientoDe(c)
  const rechazo = (c.intentos || []).filter((i) => i.estado === 'rechazado' || i.estado === 'error').at(-1)
  return [
    referencia > 0 && saldo > referencia * VECES_REFERENCIA ? `es más del doble de lo que paga normalmente (${pesos(referencia)})` : null,
    c.puntual ? 'es una factura puntual, no la de su plan mensual' : null,
    c.enCartera === false ? 'la empresa está fuera de cartera' : null,
    vence && vence.slice(0, 7) < hoy.slice(0, 7) ? 'es deuda de un mes anterior' : null,
    rechazo ? `la tarjeta ya rechazó el ${dma(rechazo.dia)}` : null,
  ].filter(Boolean)
}

/**
 * Qué hacer hoy con una factura de una empresa.
 *
 * @param {object} c
 *   estado, folio, esPrueba, saldo (con IVA), referencia (lo que paga normalmente,
 *   con IVA), vence 'AAAA-MM-DD', periodo 'AAAA-MM',
 *   pagadoPorFlow, transferido, enCartera, puntual,
 *   pagoSinLigar: { monto, dia, origen } | null  (pago del cliente aún sin factura),
 *   tarjeta: { estado, pausaMes 'AAAA-MM' | null },
 *   solicitud: { id, monto, dia 'AAAA-MM-DD' } | null  (el pedido vigente),
 *   intentos: [{ intento, vuelta, solicitudId, estado, dia 'AAAA-MM-DD' }]
 * @param {string} hoy 'AAAA-MM-DD' en Chile
 * @returns {{accion: 'pedir'|'esperar'|'cobrar'|'saltar'|'revisar', motivo: string}}
 *   pedir   = se puede pedir el cobro; mientras nadie lo pida, no se cobra
 *   esperar = ya está pedida: se cobra el `dia` (o la factura aún no se emite)
 *   cobrar  = pedida, y hoy es su día (`vuelta` 1 = el cargo, 2 = el reintento)
 *   saltar  = no corresponde (y está bien así)
 *   revisar = la tiene que mirar una persona; con `detener`, el pedido se cierra
 */
export function decidirCargo(c, hoy, { topeAbsoluto = TOPE_ABSOLUTO } = {}) {
  if (c?.tarjeta?.estado !== 'inscrita') return saltar('no tiene tarjeta registrada')
  const bloqueo = bloqueoPorEstado(c) || bloqueoPorMonto(c, { topeAbsoluto })
  if (bloqueo) {
    // Trabado varios días después del que tocaba: se cierra, para no avisar siempre lo mismo.
    const vencido = c.solicitud && hoy > sumarDias(c.solicitud.dia, MARGEN_DIAS)
    return vencido && bloqueo.accion === 'revisar' && !enCurso(c) ? detener(bloqueo.motivo) : bloqueo
  }
  if (c.tarjeta.pausaMes && String(c.tarjeta.pausaMes).slice(0, 7) === hoy.slice(0, 7)) return saltar('en pausa este mes')

  const s = c.solicitud
  if (!s) return { accion: 'pedir', motivo: 'nadie ha pedido el cobro' }

  const saldo = Math.round(Number(c.saldo) || 0)
  if (Math.round(Number(s.monto) || 0) !== saldo) {
    return detener(`se pidió cobrar ${pesos(s.monto)} y ahora debe ${pesos(saldo)}: hay que pedirlo de nuevo`)
  }

  const propios = (Array.isArray(c.intentos) ? c.intentos : []).filter((i) => i.solicitudId === s.id)
  if (propios.length >= VUELTAS) return saltar('la tarjeta rechazó dos veces: sigue la cobranza normal')
  const vuelta = propios.length + 1
  const dia = vuelta === 1 ? s.dia : sumarDias(propios.at(-1).dia || hoy, REINTENTO_DIAS)
  if (hoy < dia) return esperar(vuelta === 1 ? `se cobra el ${dma(dia)}` : `la tarjeta rechazó; se reintenta el ${dma(dia)}`, dia, vuelta)
  if (hoy > sumarDias(dia, MARGEN_DIAS)) {
    return detener(`era para el ${dma(dia)} y no se pudo cobrar a tiempo: hay que pedirlo de nuevo`)
  }
  return { accion: 'cobrar', motivo: vuelta === 1 ? 'pedido' : 'reintento', vuelta }
}

/**
 * El cargo que viene de esta factura: { dia, reintento } o null si nadie lo ha
 * pedido o no va a pasar. Es lo que dice el correo («el 3 de enero se cargará…»)
 * y lo que la deja fuera de los recordatorios.
 */
export function cargoProgramado(c, hoy, { topeAbsoluto = TOPE_ABSOLUTO } = {}) {
  const d = decidirCargo(c, hoy, { topeAbsoluto })
  const dia = d.accion === 'cobrar' ? hoy : d.accion === 'esperar' ? d.dia || null : null
  return dia ? { dia, reintento: d.vuelta === 2 } : null
}

/**
 * ¿Por qué NO mandarle un recordatorio ni un aviso de suspensión de esta
 * factura? (punto 40). null = se le manda como siempre: nadie pidió el cobro, o
 * la tarjeta ya rechazó dos veces.
 */
export function frenoPorTarjeta(c, hoy, { topeAbsoluto = TOPE_ABSOLUTO } = {}) {
  if (c?.tarjeta?.estado !== 'inscrita') return null
  if (enCurso(c)) return 'hay un cargo a su tarjeta sin confirmar en Flow'
  const p = cargoProgramado(c, hoy, { topeAbsoluto })
  return p && `se carga a su tarjeta${c.tarjeta.ultimos ? ` ···${c.tarjeta.ultimos}` : ''} el ${dma(p.dia)}${p.reintento ? ' (reintento)' : ''}`
}

/**
 * La marca «Tarjeta ···1234» de una factura en Cobranza (punto 45), desde una fila
 * de la vista previa. `cobro` = qué día se le carga, o null; el resto va en el texto.
 */
export function marcaDeTarjeta(v, hoy) {
  const tarjeta = `Tarjeta${v.ultimos ? ` ···${v.ultimos}` : ' guardada'}`
  const dia = v.accion === 'cobrar' ? hoy : v.accion === 'esperar' ? v.dia || null : null
  if (dia) {
    return { tarjeta, cobro: dia, texto: `${v.vuelta === 2 ? 'La tarjeta rechazó: se reintenta' : 'Se cargan'} ${pesos(v.solicitud?.monto ?? v.monto)} el ${dma(dia)}`
      + `${v.solicitud?.por ? ` (lo pidió ${v.solicitud.por})` : ''}. No hace falta llamar a cobrar.` }
  }
  return { tarjeta, cobro: null, texto: v.accion === 'pedir' ? 'Tiene su tarjeta guardada. Nadie ha pedido este cobro.' : `Tiene su tarjeta guardada. Este cobro no se le carga: ${v.motivo}.` }
}

/**
 * ¿Se le ofrece registrar la tarjeta en el correo de esta factura? Solo si una
 * factura así se le podría cobrar: de su plan, por pagar y dentro del tope.
 */
export function puedeOfrecerse(c, { topeAbsoluto = TOPE_ABSOLUTO } = {}) {
  if (c?.tarjeta?.estado === 'inscrita' || bloqueoPorEstado(c)) return false
  return !c.puntual && c.enCartera !== false && !bloqueoPorMonto(c, { topeAbsoluto })
}

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
/** '2027-01-03' → «3 de enero». */
export const diaEnPalabras = (dia) => (ES_DIA.test(String(dia || '')) ? `${Number(dia.slice(8, 10))} de ${MESES[Number(dia.slice(5, 7)) - 1]}` : '')
/** La línea del correo cuando ya hay un cargo pedido (puntos 22 y 37). */
export const textoCargoProgramado = ({ dia, ultimos }) =>
  `Si no la pagan antes, el ${diaEnPalabras(dia)} se cargará a la tarjeta${ultimos ? ` terminada en ${ultimos}` : ' registrada'}, aunque sea feriado o fin de semana.`
