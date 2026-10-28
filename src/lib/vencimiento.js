// EL MES DE PAGO Y EL VENCIMIENTO DE UNA FACTURA · 06-10-2026
//
// Decisión de Felipe (06-10-2026, folio 1607): la factura vence el DÍA 5 DEL
// MES DE PAGO, y el mes de pago se elige al facturar, en la manual y en la
// masiva. Por defecto es el mes siguiente al MES DEL SERVICIO: el servicio de
// septiembre se paga hasta el 5 de octubre, aunque la factura salga el 6.
//
// REEMPLAZA la regla del 29-09-2026, que corría el vencimiento al mes siguiente
// a la EMISIÓN para que una factura atrasada no naciera vencida. Ahora puede
// nacer vencida, y por eso la pantalla lo avisa antes de emitir: un cliente con
// una factura vencida queda fuera del próximo lote masivo (regla «no se factura
// a quien tiene deuda vencida»).
//
// Puro y sin dependencias: lo usan la pantalla y el servidor, así los dos
// calculan exactamente lo mismo. Todo en texto 'YYYY-MM' / 'YYYY-MM-DD': un Date
// viaja con zona horaria y puede correrse un día.

export const DIA_VENCIMIENTO = 5

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio',
  'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']

/** 'YYYY-MM' o 'YYYY-MM-DD' → 'YYYY-MM' si es un mes real; si no, null. */
export function mesDe(valor) {
  const m = String(valor || '').match(/^(\d{4})-(\d{2})/)
  if (!m) return null
  const mes = Number(m[2])
  if (mes < 1 || mes > 12 || Number(m[1]) < 2000 || Number(m[1]) > 2100) return null
  return `${m[1]}-${m[2]}`
}

/** Suma (o resta) meses a 'YYYY-MM'. Diciembre + 1 = enero del año siguiente. */
export function sumarMeses(mes, n = 1) {
  const m = mesDe(mes)
  if (!m) return null
  const [a, mm] = m.split('-').map(Number)
  const total = a * 12 + (mm - 1) + n
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`
}

/** El mes de pago por defecto: el siguiente al mes del servicio. */
export const mesPagoPorDefecto = (mesServicio) => sumarMeses(mesServicio, 1)

/**
 * El mes de pago que SUGIERE la pantalla (27-10-2026): el de por defecto, salvo
 * que su día 5 ya haya pasado; entonces el primer mes cuyo día 5 no pasó. Un
 * servicio de agosto facturado el 27 de octubre sugiere el 5 de noviembre, no
 * el 5 de septiembre. Se puede elegir otro a mano; la factura sigue pudiendo
 * nacer vencida si alguien lo decide (regla del 06-10), pero no por omisión.
 */
export function mesPagoSugerido(mesServicio, hoy) {
  let mes = mesPagoPorDefecto(mesServicio)
  if (!mes || !hoy) return mes
  for (let i = 0; i < 24 && naceVencida(vencimientoDe(mes), hoy); i++) mes = sumarMeses(mes, 1)
  return mes
}

/** El día del vencimiento dentro del mes de pago: 'YYYY-MM-05'. */
export function vencimientoDe(mesPago, dia = DIA_VENCIMIENTO) {
  const m = mesDe(mesPago)
  return m ? `${m}-${String(dia).padStart(2, '0')}` : null
}

/** «5 de octubre de 2026». */
export function textoFecha(fecha) {
  const m = String(fecha || '').match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (!m) return ''
  return `${Number(m[3])} de ${MESES[Number(m[2]) - 1]} de ${m[1]}`
}

/** «octubre de 2026». */
export function textoMes(mes) {
  const m = mesDe(mes)
  if (!m) return ''
  const [a, mm] = m.split('-').map(Number)
  return `${MESES[mm - 1]} de ${a}`
}

/** ¿El vencimiento ya pasó el día de la emisión? (la factura nace vencida) */
export function naceVencida(vencimiento, diaEmision) {
  if (!vencimiento || !diaEmision) return false
  return String(vencimiento).slice(0, 10) < String(diaEmision).slice(0, 10)
}

/**
 * Las opciones del selector «Mes de pago»: desde el mismo mes del servicio
 * (cobro adelantado) hasta tres meses después. La sugerida es la del medio.
 */
export function opcionesMesPago(mesServicio) {
  const base = mesDe(mesServicio)
  if (!base) return []
  return [0, 1, 2, 3].map((n) => {
    const mes = sumarMeses(base, n)
    return {
      valor: mes,
      vence: vencimientoDe(mes),
      texto: `Vence el ${textoFecha(vencimientoDe(mes))}`,
      sugerida: n === 1,
    }
  })
}

/**
 * El vencimiento que corresponde, en orden:
 *   1. el mes de pago elegido al facturar
 *   2. el mes siguiente al del servicio
 *   3. el mes siguiente al de la emisión (sin mes de servicio: como siempre)
 */
export function vencimientoQueCorresponde({ mesPago = null, mesServicio = null, diaEmision = null } = {}) {
  return vencimientoDe(mesPago)
    || vencimientoDe(mesPagoPorDefecto(mesServicio))
    || vencimientoDe(mesPagoPorDefecto(diaEmision))
}
