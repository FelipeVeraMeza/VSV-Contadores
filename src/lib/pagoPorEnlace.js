// ============================================================================
// PAGO POR LINK DE FLOW: ¿SE APRUEBA SOLO? · 21-12-2026
// ----------------------------------------------------------------------------
// Felipe: «necesito que se haga automáticamente la conciliación de Flow, pero
// solo y siempre y cuando el cliente pague por el link».
//
// El link personalizado de una factura (origen 'cobro') lleva la factura en la
// orden: cuando Flow confirma el pago, ya se sabe qué paga. Con eso, y SOLO con
// eso, la factura queda pagada sin que nadie la apruebe. Todo lo demás (botón
// general de la web, transferencias, tarjeta inscrita, WhatsApp, venta manual)
// sigue esperando el visto bueno de una persona, como siempre.
//
// Reglas puras, sin base: las prueba qa/casos/flow-link-automatico.test.mjs.
// ============================================================================

export const TOLERANCIA = 1 // pesos: el redondeo del IVA ($59.499 contra $59.500)
// Entre el pago por link y el día en que alguien anotó a mano la factura como
// pagada: si fue el mismo pago, se anota en estos días (medido el 04-11: 1 a 4).
export const DIAS_MISMO_PAGO = 15
// Si la factura ya figuraba pagada ANTES del pago por link, ese pago es otro:
// posible pago doble (el link de Flow no se puede anular por API).
export const DIAS_ANTES_TOLERADOS = 1

const pesos = (n) => `$${Math.round(Number(n) || 0).toLocaleString('es-CL')}`
const diasEntre = (a, b) => Math.round((new Date(`${b}T12:00:00Z`) - new Date(`${a}T12:00:00Z`)) / 864e5)
const ES_DIA = /^\d{4}-\d{2}-\d{2}$/

/** Las facturas que nombra el link: una (cobro_id) o varias (detalle.cobros, «un link por toda la deuda»). */
export function facturasDelLink(pago = {}) {
  const varias = Array.isArray(pago.detalle?.cobros) ? pago.detalle.cobros.filter(Boolean) : []
  if (varias.length) return [...new Set(varias.map(String))]
  return pago.cobroId ? [String(pago.cobroId)] : []
}

/** ¿Es un pago por link de factura? Lo único que puede aprobarse solo. */
export const esPagoPorLink = (pago = {}) => pago.origen === 'cobro' && facturasDelLink(pago).length > 0

/**
 * Qué hacer con un pago de Flow.
 * @param pago     { origen, estado, revision, monto, fecha (YYYY-MM-DD), cobroId, detalle }
 * @param facturas Map id → { id, folio, estado, saldo, esPrueba, fechaPago, conPagoLigado }
 * @returns { accion: 'aprobar' | 'ligar' | 'revisar' | 'no_aplica', motivo, aplicaciones: [{ cobroId, monto }] }
 *   aprobar   la factura (o las del link) queda pagada con este pago
 *   ligar     la factura ya se anotó pagada a mano con este mismo pago: se liga sin cambiarla
 *   revisar   queda en «Pagos por aprobar», con el motivo
 *   no_aplica no es un pago por link (o no está pagado, o ya se revisó)
 */
export function decidirPagoPorLink(pago = {}, facturas = new Map()) {
  const res = (accion, motivo, aplicaciones = []) => ({ accion, motivo, aplicaciones })
  if (!esPagoPorLink(pago)) return res('no_aplica', 'No es un pago por link de una factura: espera el visto bueno.')
  if (pago.estado !== 'pagado') return res('no_aplica', 'Flow no lo informa pagado.')
  if (pago.revision !== 'por_revisar') return res('no_aplica', 'Ya se revisó.')
  const monto = Math.round(Number(pago.monto) || 0)
  if (monto <= 0) return res('revisar', 'El pago no tiene monto.')

  const ids = facturasDelLink(pago)
  const lista = ids.map((id) => facturas.get(id))
  if (lista.some((f) => !f)) return res('revisar', `${ids.length > 1 ? 'Una de las facturas del link' : 'La factura del link'} ya no existe: revisa a qué corresponde el pago.`)
  const nombre = (f) => `la factura ${f.folio || 's/folio'}`
  const prueba = lista.find((f) => f.esPrueba)
  if (prueba) return res('revisar', `${nombre(prueba)} es de prueba: un pago real no se aplica solo a un cobro de prueba.`)
  const anulada = lista.find((f) => /^ANULAD/i.test(String(f.estado || '')))
  if (anulada) return res('revisar', `${nombre(anulada)} se anuló después de mandar el link: devuelve el pago o déjalo como saldo a favor.`)
  const otra = lista.find((f) => !['PENDIENTE_PAGO', 'PAGADA'].includes(f.estado))
  if (otra) return res('revisar', `${nombre(otra)} está ${String(otra.estado || 'sin estado').toLowerCase().replace(/_/g, ' ')}: no se puede pagar.`)

  const pagadas = lista.filter((f) => f.estado === 'PAGADA')
  if (pagadas.length) {
    if (lista.length > 1) return res('revisar', `El link es de ${lista.length} facturas y ${pagadas.map(nombre).join(', ')} ya figura pagada: elige a cuáles aplicarlo.`)
    const f = lista[0]
    if (f.conPagoLigado) return res('revisar', `${nombre(f)} ya tiene otro pago ligado: posible pago doble. Revisa antes de ligarlo.`)
    // ¿La anotaron a mano con ESTE pago? Solo si la marca es del mismo día o posterior.
    const dias = ES_DIA.test(f.fechaPago || '') && ES_DIA.test(pago.fecha || '') ? diasEntre(pago.fecha, f.fechaPago) : null
    if (dias !== null && dias >= -DIAS_ANTES_TOLERADOS && dias <= DIAS_MISMO_PAGO) {
      return res('ligar', `${nombre(f)} se anotó pagada a mano ${dias <= 0 ? 'el mismo día' : `${dias} día${dias === 1 ? '' : 's'} después`} del pago por link: se liga sin cambiarla.`, [{ cobroId: f.id, monto }])
    }
    if (dias !== null && dias < -DIAS_ANTES_TOLERADOS) {
      return res('revisar', `${nombre(f)} ya figuraba pagada el ${f.fechaPago}, antes de este pago por link: posible pago doble.`)
    }
    return res('revisar', `${nombre(f)} ya figura pagada${f.fechaPago ? ` el ${f.fechaPago}` : ''}: revisa si este pago es el mismo.`)
  }

  const total = lista.reduce((s, f) => s + Math.round(Number(f.saldo) || 0), 0)
  if (lista.some((f) => !(Math.round(Number(f.saldo) || 0) > 0))) return res('revisar', `${nombre(lista.find((f) => !(f.saldo > 0)))} no tiene saldo por pagar.`)
  if (monto < total - TOLERANCIA) return res('revisar', `Paga ${pesos(monto)} y ${lista.length > 1 ? 'las facturas suman' : 'la factura tiene un saldo de'} ${pesos(total)}: abono parcial, elige cómo aplicarlo.`)
  if (monto > total + TOLERANCIA) return res('revisar', `Paga ${pesos(monto)} y ${lista.length > 1 ? 'las facturas suman' : 'la factura tiene un saldo de'} ${pesos(total)}: sobran ${pesos(monto - total)} (¿la factura cambió después del link?).`)

  // Cada factura recibe su saldo; el último ajusta el redondeo para no pasarse del pago.
  const aplicaciones = lista.map((f) => ({ cobroId: f.id, monto: Math.round(Number(f.saldo) || 0) }))
  const suma = aplicaciones.reduce((s, a) => s + a.monto, 0)
  if (suma > monto) aplicaciones[aplicaciones.length - 1].monto -= suma - monto
  if (lista.length === 1) aplicaciones[0].monto = Math.min(monto, aplicaciones[0].monto + TOLERANCIA)
  return res('aprobar', lista.length > 1
    ? `Pagó por link las facturas ${lista.map((f) => f.folio).join(', ')} y el monto es la suma de sus saldos.`
    : `Pagó por link ${nombre(lista[0])} y el monto es su saldo.`, aplicaciones)
}

/** Para la bandeja: «Se aprueba solo», «No se aprobó solo: …» o nada. */
export function textoAutomatico(decision, { activo = true } = {}) {
  if (!decision || decision.accion === 'no_aplica') return null
  if (!activo) return 'La aprobación automática de pagos por link está apagada.'
  if (decision.accion === 'revisar') return `No se aprobó solo: ${decision.motivo}`
  return `Se aprueba solo en la próxima pasada: ${decision.motivo}`
}
