// EL MOTOR DE IDENTIFICACIÓN DE PAGOS · 06-10-2026
//
// Dado un pago (de Flow o un abono del banco), propone a qué factura(s)
// corresponde, con qué confianza y por qué. NO aplica nada: la factura queda
// pagada recién cuando una persona da el visto bueno (decisión de Felipe).
//
// Función pura, sin base ni red: los casos D01–D50 de
// docs/plan-pagos-flow-conciliacion.md se prueban contra ella tal cual
// (qa/casos/conciliacion-motor.test.mjs).
//
// POR QUÉ ESTAS REGLAS, CON LOS DATOS DEL 06-10-2026
//   · 31 de 38 pagos de Flow traen el correo de un cliente conocido: el correo
//     es la mejor pista que hay después de la orden.
//   · las 53 facturas pendientes tienen solo 13 montos distintos ($11.900 se
//     repite 13 veces): el monto SOLO nunca puede ser «alta».
//   · el banco no dice quién transfiere («Abono Cuenta BCI»): una transferencia
//     sin otra pista queda en «media» o «baja», y se elige a mano.
//
// NIVELES
//   exacta  la orden de Flow nombra la factura y el monto es su saldo
//   alta    una sola empresa identificada y su(s) factura(s) calzan con el monto
//   media   hay propuesta, pero conviene mirar (parcial, excedente, otra factura
//           que la más antigua, correo compartido, monto único sin empresa)
//   baja    solo calza el monto y hay varias facturas posibles: se elige
//   registrado  el cliente no debe nada, pero una factura suya YA PAGADA (a
//           mano, con la planilla) tiene ese monto: el pago se liga a ella
//           sin cambiarla. Medido el 06-10: ~20 de 38 pagos de Flow son así.
//   null    nada calza
// Solo «exacta» y «alta» entran en la aprobación en bloque; «registrado» se
// archiva en bloque aparte (no cambia ninguna factura).
//
// UN PAGO ANTERIOR A LA FACTURA · 04-11-2026
// Cualquier propuesta a una factura emitida después del pago baja un nivel y lo
// avisa, salvo que la orden de Flow la nombre: ahí la orden es la prueba. Y si
// la factura del mes de ese pago ya figura pagada a mano, se propone esa: con 16
// casos en la bandeja, 11 tenían una factura ya pagada que calzaba por monto.
//
// UN PAGO POSTERIOR A LA MARCA · 04-11-2026
// Flow no deja anular una orden por API: el enlace sigue abierto después de
// marcar pagada su factura. Un pago que llega más de un día después de la marca
// no es el que la pagó: puede ser un cobro doble. No se liga solo, se avisa y se
// deja elegir. Medido el 04-11: en 24 de 26 el pago no es posterior a la marca.

export const TOLERANCIA = 1 // pesos: redondeo del IVA ($59.499 vs $59.500)
export const EN_BLOQUE = new Set(['exacta', 'alta'])
const MAX_CANDIDATAS = 8
const MAX_COMBINAR = 8 // facturas de una empresa que se prueban en combinaciones
// Entre el pago y el día en que se marcó pagada a mano su factura. Medido el
// 04-11: 1 a 4 días. Con facturas mensuales, 15 días no alcanzan a otro mes.
const DIAS_PAGO_CERCANO = 15
const DIAS_TRAS_LA_MARCA = 1

const redondo = (n) => Math.round(Number(n) || 0)
const igual = (a, b) => Math.abs(redondo(a) - redondo(b)) <= TOLERANCIA
const pesos = (n) => `$${redondo(n).toLocaleString('es-CL')}`
const masAntigua = (a, b) =>
  String(a.periodo || '').localeCompare(String(b.periodo || '')) ||
  String(a.emision || '').localeCompare(String(b.emision || '')) ||
  String(a.folio || '').localeCompare(String(b.folio || ''), 'es', { numeric: true })
const etiqueta = (c) => `factura ${c.folio || 's/folio'} (${c.periodo || 's/período'}, ${pesos(c.saldo)})`

// Correos que no identifican a una empresa aunque estén cargados en una ficha.
const GENERICOS = /^(contacto|info|pagos|facturacion|administracion|admin|ventas)@(gmail|hotmail|outlook|yahoo|live)\./i

/** Números de 3 a 7 dígitos que aparecen en una glosa: posibles folios. */
export const foliosEnTexto = (texto = '') =>
  [...new Set([...String(texto).matchAll(/(?<![\d.])(\d{3,7})(?![\d.])/g)].map((m) => m[1]))]

/** Empresas que delata el correo del pagador (correo → Set de empresaId). */
export function empresasDelCorreo(pagador, correos) {
  const c = String(pagador || '').trim().toLowerCase()
  if (!c || !correos?.get || GENERICOS.test(c)) return new Set()
  return new Set(correos.get(c) || [])
}

function aplicarTodo(cobros) {
  return cobros.map((c) => ({ cobroId: c.id, monto: redondo(c.saldo) }))
}

function combinacion(cobros, monto) {
  const lista = cobros.slice(0, MAX_COMBINAR)
  for (let a = 0; a < lista.length; a++) {
    for (let b = a + 1; b < lista.length; b++) {
      if (igual(lista[a].saldo + lista[b].saldo, monto)) return [lista[a], lista[b]]
      for (let c = b + 1; c < lista.length; c++) {
        if (igual(lista[a].saldo + lista[b].saldo + lista[c].saldo, monto)) return [lista[a], lista[b], lista[c]]
      }
    }
  }
  return null
}

const bajar = { exacta: 'alta', alta: 'media', media: 'baja', baja: 'baja' }

/**
 * @param {object} pago   { monto, fecha?, pagador?, cobroOrdenId?, texto?, empresasPista? }
 * @param {object} datos  { cobros: [{ id, empresaId, empresa, folio, periodo, emision, saldo }], correos: Map }
 * @returns {{ confianza, motivo, aplicaciones, excedente, candidatas }}
 */
export function proponer(pago = {}, { cobros = [], correos = new Map(), yaPagadas = [] } = {}) {
  const monto = redondo(pago.monto)
  const pendientes = cobros.filter((c) => redondo(c.saldo) > 0)
  const porId = new Map(pendientes.map((c) => [c.id, c]))
  const res = (confianza, motivo, aplicar = [], { excedente = 0, candidatas = [] } = {}) => ({
    confianza, motivo,
    aplicaciones: aplicar,
    excedente: redondo(excedente),
    candidatas: candidatas.slice(0, MAX_CANDIDATAS).map((c) => c.id),
  })
  if (monto <= 0) return res(null, 'El pago no tiene monto.')

  // Un pago anterior a la emisión de una factura no la pagó (salvo anticipo).
  const posterior = (c) => !pago.fecha || !c.emision || String(pago.fecha).slice(0, 10) >= String(c.emision).slice(0, 10)
  const ojoFecha = (lista) => (lista.every(posterior) ? '' : ' · ojo: el pago es anterior a la factura')
  const porFecha = (conf, lista) => (lista.every(posterior) ? conf : bajar[conf])
  // Facturas ya pagadas a mano que explican este pago: ya existían cuando se
  // pagó, son por ese monto y se marcaron pagadas por esos mismos días.
  const distancia = (c) => Math.abs(new Date(c.fechaPago) - new Date(pago.fecha)) / 864e5
  const trasLaMarca = (c) => Boolean(pago.fecha && c.fechaPago)
    && (new Date(String(pago.fecha).slice(0, 10)) - new Date(c.fechaPago)) / 864e5 > DIAS_TRAS_LA_MARCA
  const pagoDoble = (c) => `la factura ${c.folio || 's/folio'} (${c.periodo || ''}, ${pesos(c.monto)}) ya figuraba pagada el ${c.fechaPago}, antes de este pago: posible pago doble. Revisa antes de ligarlo.`
  const pagadasDelMomento = (deEmpresas) => (!pago.fecha ? [] : yaPagadas
    .filter((c) => deEmpresas.has(c.empresaId) && igual(c.monto, monto) && c.fechaPago && posterior(c) && !trasLaMarca(c) && distancia(c) <= DIAS_PAGO_CERCANO)
    .sort((a, b) => distancia(a) - distancia(b)))
  const pagadaLaExplica = (r, futura) => `su factura ${r.folio || 's/folio'} (${r.periodo || ''}, ${pesos(r.monto)}) ya figura pagada el ${r.fechaPago} y la ${futura.folio || 's/folio'} se emitió después (${futura.emision}): se liga a la pagada. Revisa si no era para otra.`

  // 1 · LA ORDEN DE FLOW NOMBRA LA FACTURA
  let avisoOrden = ''
  if (pago.cobroOrdenId) {
    const c = porId.get(pago.cobroOrdenId)
    if (c) {
      if (igual(monto, c.saldo)) return res('exacta', `La orden de Flow es de la ${etiqueta(c)} y el monto es su saldo.`, aplicarTodo([c]))
      if (monto < c.saldo) {
        return res('media', `La orden es de la ${etiqueta(c)}, pero paga ${pesos(monto)}: abono parcial, quedan ${pesos(c.saldo - monto)}.`,
          [{ cobroId: c.id, monto }])
      }
      return res('media', `La orden es de la ${etiqueta(c)}, pero paga ${pesos(monto)}: sobran ${pesos(monto - c.saldo)} por revisar.`,
        aplicarTodo([c]), { excedente: monto - c.saldo })
    }
    // Si esa factura se marcó pagada a mano, este pago es de ella: proponer otra
    // pendiente daría por pagada una factura que el cliente sigue debiendo.
    const pagadaDeLaOrden = yaPagadas.find((y) => y.id === pago.cobroOrdenId)
    if (pagadaDeLaOrden && igual(pagadaDeLaOrden.monto, monto)) {
      const r = pagadaDeLaOrden
      if (trasLaMarca(r)) return res('media', `La orden de Flow nombra una factura ya pagada: ${pagoDoble(r)}`, [], { candidatas: [r] })
      return res('registrado', `La orden de Flow es de la factura ${r.folio || 's/folio'} (${r.periodo || ''}, ${pesos(r.monto)}), que ya figura pagada${r.fechaPago ? ` el ${r.fechaPago}` : ''}: se liga a ella sin cambiarla.`,
        [{ cobroId: r.id, monto }])
    }
    avisoOrden = 'La factura de la orden ya no está pendiente. '
  }

  // 2 · EL N° DE FACTURA ESCRITO EN LA GLOSA O EL COMENTARIO
  const folios = foliosEnTexto(pago.texto)
  if (folios.length) {
    const conFolio = pendientes.filter((c) => c.folio && folios.includes(String(c.folio)) && igual(c.saldo, monto))
    if (conFolio.length === 1) {
      return res(porFecha(avisoOrden ? 'media' : 'alta', conFolio), `${avisoOrden}El pago menciona el N° ${conFolio[0].folio} y el monto es el saldo de esa ${etiqueta(conFolio[0])}${ojoFecha(conFolio)}.`,
        aplicarTodo(conFolio))
    }
  }

  // 3 · EL CLIENTE QUE PAGÓ (por correo, comprobante o persona del CRM)
  const empresas = new Set([...(pago.empresasPista || []), ...empresasDelCorreo(pago.pagador, correos)])
  const tope = (conf) => (avisoOrden && conf !== 'baja' ? bajar[conf] : conf)

  if (empresas.size === 1) {
    const [empresaId] = empresas
    const propias = pendientes.filter((c) => c.empresaId === empresaId).sort(masAntigua)
    const nombre = propias[0]?.empresa || cobros.find((c) => c.empresaId === empresaId)?.empresa
      || yaPagadas.find((c) => c.empresaId === empresaId)?.empresa || 'esa empresa'
    const quien = pago.pagador ? `El correo ${pago.pagador} es de ${nombre}` : `El pago es de ${nombre}`
    // ¿Ya figura pagada una factura suya por ese monto? (registrada a mano)
    const registrada = () => {
      const delMonto = yaPagadas
        .filter((c) => c.empresaId === empresaId && igual(c.monto, monto) && !trasLaMarca(c))
        .sort((a, b) => Math.abs(new Date(a.fechaPago || a.emision || 0) - new Date(pago.fecha || 0))
          - Math.abs(new Date(b.fechaPago || b.emision || 0) - new Date(pago.fecha || 0)))
      return delMonto[0] || null
    }
    if (!propias.length) {
      const r = registrada()
      if (r) {
        return res('registrado', `${quien} y su factura ${r.folio || 's/folio'} (${r.periodo || ''}, ${pesos(r.monto)}) ya figura pagada${r.fechaPago ? ` el ${r.fechaPago}` : ''}: se liga a ella sin cambiarla.`,
          [{ cobroId: r.id, monto }])
      }
      const anteriores = yaPagadas.filter((c) => c.empresaId === empresaId && igual(c.monto, monto))
      if (anteriores.length) return res('media', `${avisoOrden}${quien}; ${pagoDoble(anteriores[0])}`, [], { candidatas: anteriores })
      return res(null, `${avisoOrden}${quien}, pero no tiene facturas pendientes ni pagadas por ese monto (¿pago adelantado?).`)
    }

    const exactas = propias.filter((c) => igual(c.saldo, monto))
    if (exactas.length) {
      const c = exactas[0]
      if (!posterior(c)) {
        const [r] = pagadasDelMomento(new Set([empresaId]))
        if (r) return res('registrado', `${avisoOrden}${quien}; ${pagadaLaExplica(r, c)}`, [{ cobroId: r.id, monto }], { candidatas: propias })
      }
      // 22-12-2026 (un cliente, dos pagos del 29-10 a una factura del 28-11): si
      // ya había facturas suyas por ese monto, pagadas a mano y sin pago ligado, se
      // ofrecen para elegir. No se liga sola: no se sabe cuál es.
      const sinPagoLigado = posterior(c) ? [] : yaPagadas
        .filter((y) => y.empresaId === empresaId && igual(y.monto, monto) && posterior(y))
        .sort(masAntigua)
      const ofrece = sinPagoLigado.length
        ? ` Antes de ese pago ya tenía ${sinPagoLigado.length === 1 ? 'esta factura' : 'estas facturas'} por el mismo monto, marcada${sinPagoLigado.length === 1 ? '' : 's'} a mano y sin pago asociado: ${sinPagoLigado.map((y) => y.folio || 's/folio').join(', ')}. Puede ser de ahí.`
        : ''
      const laMasAntigua = c.id === propias[0].id
      let conf = laMasAntigua ? 'alta' : 'media'
      if (!posterior(c)) conf = bajar[conf]
      return res(tope(conf),
        `${avisoOrden}${quien} y su ${etiqueta(c)} tiene ese saldo${laMasAntigua ? '' : ' (no es la más antigua: revisa)'}${posterior(c) ? '' : ' · ojo: el pago es anterior a la factura'}.${ofrece}`,
        aplicarTodo([c]), { candidatas: [...sinPagoLigado, ...propias] })
    }

    // Varias facturas seguidas, de la más antigua en adelante.
    let suma = 0
    for (let i = 0; i < propias.length; i++) {
      suma += redondo(propias[i].saldo)
      if (i > 0 && igual(suma, monto)) {
        const pagadas = propias.slice(0, i + 1)
        return res(tope(porFecha('alta', pagadas)), `${avisoOrden}${quien} y el pago suma exacto sus ${pagadas.length} facturas más antiguas (${pagadas.map((c) => c.folio).join(', ')})${ojoFecha(pagadas)}.`,
          aplicarTodo(pagadas), { candidatas: propias })
      }
    }
    const combo = combinacion(propias, monto)
    if (combo) {
      return res(tope(porFecha('media', combo)), `${avisoOrden}${quien} y el pago suma exacto las facturas ${combo.map((c) => c.folio).join(', ')} (no son las más antiguas: revisa)${ojoFecha(combo)}.`,
        aplicarTodo(combo), { candidatas: propias })
    }
    // Debe otra cosa, pero el pago calza con una que ya figura pagada.
    const yaReg = registrada()
    if (yaReg) {
      return res('registrado', `${quien}; su factura ${yaReg.folio || 's/folio'} (${yaReg.periodo || ''}, ${pesos(yaReg.monto)}) ya figura pagada${yaReg.fechaPago ? ` el ${yaReg.fechaPago}` : ''} por ese monto: se liga a ella. Revisa si no era para otra.`,
        [{ cobroId: yaReg.id, monto }], { candidatas: propias })
    }
    if (monto < propias[0].saldo) {
      return res(tope(porFecha('media', [propias[0]])), `${avisoOrden}${quien}; paga ${pesos(monto)} y su factura más antigua es de ${pesos(propias[0].saldo)}: abono parcial${ojoFecha([propias[0]])}.`,
        [{ cobroId: propias[0].id, monto }], { candidatas: propias })
    }
    const total = propias.reduce((s, c) => s + redondo(c.saldo), 0)
    if (monto > total) {
      return res(tope(porFecha('media', propias)), `${avisoOrden}${quien}; paga ${pesos(monto)}, más que todo lo que debe (${pesos(total)}): sobran ${pesos(monto - total)}${ojoFecha(propias)}.`,
        aplicarTodo(propias), { excedente: monto - total, candidatas: propias })
    }
    return res(tope('media'), `${avisoOrden}${quien}, pero ninguna combinación de sus facturas da ${pesos(monto)}: elige a cuál(es) aplicarlo.`,
      [], { candidatas: propias })
  }

  if (empresas.size > 1) {
    const deEllas = pendientes.filter((c) => empresas.has(c.empresaId)).sort(masAntigua)
    const exactas = deEllas.filter((c) => igual(c.saldo, monto))
    const motivo = `${avisoOrden}El ${pago.pagador ? `correo ${pago.pagador}` : 'pagador'} está en ${empresas.size} empresas`
    if (exactas.length === 1) {
      if (!posterior(exactas[0])) {
        const delMomento = pagadasDelMomento(empresas)
        // Si hay dos empresas con una pagada posible, no se adivina cuál.
        if (delMomento.length === 1) {
          return res('registrado', `${motivo}; ${pagadaLaExplica(delMomento[0], exactas[0])}`, [{ cobroId: delMomento[0].id, monto }], { candidatas: deEllas })
        }
      }
      return res(tope(porFecha('media', exactas)), `${motivo}; solo una tiene una factura con ese saldo: ${exactas[0].empresa}, ${etiqueta(exactas[0])}${ojoFecha(exactas)}.`,
        aplicarTodo(exactas), { candidatas: deEllas })
    }
    // Visto en la revisión visual del 06-10: «está en 2 empresas: elige» sin
    // ninguna factura que elegir. Si ninguna de las dos debe nada, se dice.
    if (!deEllas.length && !yaPagadas.some((c) => empresas.has(c.empresaId) && igual(c.monto, monto))) {
      return res(null, `${motivo} y ninguna tiene facturas pendientes ni pagadas por ${pesos(monto)} (¿pago adelantado o de otra cosa?).`)
    }
    if (!exactas.length) {
      const pagadas = yaPagadas.filter((c) => empresas.has(c.empresaId) && igual(c.monto, monto))
      if (pagadas.length === 1) {
        const r = pagadas[0]
        if (trasLaMarca(r)) return res('media', `${motivo}; ${pagoDoble(r)}`, [], { candidatas: [r] })
        return res('registrado', `${motivo}; la factura ${r.folio || 's/folio'} de ${r.empresa} (${r.periodo || ''}, ${pesos(r.monto)}) ya figura pagada por ese monto: se liga a ella.`,
          [{ cobroId: r.id, monto }], { candidatas: deEllas })
      }
      // 07-10-2026: ninguna debe nada y VARIAS facturas suyas ya figuran
      // pagadas por ese monto (PARTY CARS, J. JARA). Antes caía en «elige» sin
      // ninguna factura que elegir; ahora se ofrecen esas, para ligar a una.
      if (!deEllas.length && pagadas.length > 1) {
        // La más cercana a la fecha del pago primero: es la más probable.
        const cerca = (c) => Math.abs(new Date(c.fechaPago || c.emision || 0) - new Date(pago.fecha || 0))
        pagadas.sort((x, y) => cerca(x) - cerca(y))
        return res('media', `${motivo} y ${pagadas.length} facturas suyas ya figuran pagadas por ${pesos(monto)} (${pagadas.map((c) => c.folio || 's/folio').join(', ')}): elige a cuál ligarlo.`,
          [], { candidatas: pagadas })
      }
    }
    // PAGADOR CON VARIAS EMPRESAS · 05-12-2026: una sola transferencia por las
    // cuotas de sus empresas. Si la suma calza exacta, se propone el reparto.
    const reparto = exactas.length ? null : combinacion(deEllas, monto)
    if (reparto) {
      return res(tope(porFecha('media', reparto)), `${motivo}; el pago suma exacto ${reparto.map((c) => `la ${c.folio || 's/folio'} de ${c.empresa}`).join(' y ')}${ojoFecha(reparto)}.`,
        aplicarTodo(reparto), { candidatas: deEllas })
    }
    return res(exactas.length ? 'baja' : tope('media'),
      `${motivo}${exactas.length ? ` y ${exactas.length} facturas tienen ese saldo` : ''}: elige.`,
      [], { candidatas: exactas.length ? exactas : deEllas })
  }

  // 4 · SOLO EL MONTO
  const delMonto = pendientes.filter((c) => igual(c.saldo, monto)).sort(masAntigua)
  if (delMonto.length === 1) {
    const c = delMonto[0]
    // 27-11-2026 (tarea «REVISAR CONCILIACIÓN FLOW», Matías): un pago de alguien
    // desconocido, ANTERIOR a la única factura que calza por monto, no es una
    // sugerencia: es coincidencia. franyerson pagó $238.000 el 21-10 desde el
    // botón de la web y aparecía en «Sugeridos» para la 1672 de MAESTRANZA CVM,
    // emitida el 28-10. Se ofrece para elegir, sin aplicarla.
    if (!posterior(c)) {
      return res('baja',
        `${avisoOrden}No se sabe quién pagó; la única factura pendiente con ese saldo es de ${c.empresa}: ${etiqueta(c)}, pero el pago es anterior a la factura. Elige solo si sabes que es de esa empresa.`,
        [], { candidatas: delMonto })
    }
    return res(tope('media'),
      `${avisoOrden}No se sabe quién pagó, pero la única factura pendiente con ese saldo es de ${c.empresa}: ${etiqueta(c)}${ojoFecha([c])}.`,
      aplicarTodo([c]), { candidatas: delMonto })
  }
  if (delMonto.length > 1) {
    return res('baja', `${avisoOrden}No se sabe quién pagó y ${delMonto.length} facturas tienen ese saldo (${pesos(monto)}): elige.`,
      [], { candidatas: delMonto })
  }
  return res(null, `${avisoOrden}Ninguna factura pendiente calza con ${pesos(monto)}${pago.pagador ? ` ni con el correo ${pago.pagador}` : ''}.`)
}

/**
 * ¿Qué abonos del banco son depósitos de Flow? Flow junta los netos de los
 * pagos con la misma fecha de depósito en un abono. Se busca, para cada abono,
 * una fecha de depósito entre `ventanaDias` antes y el mismo día cuya suma de
 * netos dé el monto. Devuelve Map abonoId → { fechaDeposito, pagoIds, suma }.
 */
//
// DOS DEPÓSITOS EL MISMO DÍA · 05-12-2026. Flow parte los pagos de una fecha según
// el medio (Khipu y cuotas llegan como «FLOW PAGOS CH»; Webpay y Mach como «FLOW
// SPA») y redondea cada uno: de 17 depósitos se explicaban 11. Se prueban las
// combinaciones de medios de la fecha, con $1 de holgura por pago.
export const holguraDeposito = (pagos) => Math.max(TOLERANCIA, Math.min(5, pagos))
export function detectarDepositosFlow(abonos = [], pagosFlow = [], { ventanaDias = 4 } = {}) {
  const fechas = new Map()                 // fecha → [{ medio, pagoIds, suma }]
  for (const p of pagosFlow) {
    if (p.estado !== 'pagado' || !p.fechaDeposito || !(Number(p.neto) > 0)) continue
    if (!fechas.has(p.fechaDeposito)) fechas.set(p.fechaDeposito, [])
    const partes = fechas.get(p.fechaDeposito)
    let g = partes.find((x) => x.medio === (p.medio || ''))
    if (!g) partes.push(g = { medio: p.medio || '', pagoIds: [], suma: 0 })
    g.pagoIds.push(p.id)
    g.suma += redondo(p.neto)
  }
  const resultado = new Map()
  const dias = (a, b) => Math.round((new Date(`${a}T12:00:00Z`) - new Date(`${b}T12:00:00Z`)) / 864e5)
  for (const a of [...abonos].sort((x, y) => String(x.fecha).localeCompare(String(y.fecha)))) {
    let mejor = null
    for (const [fechaDeposito, partes] of fechas) {
      const d = dias(a.fecha, fechaDeposito)
      if (d < 0 || d > ventanaDias || partes.length > 8) continue
      for (let m = 1; m < 2 ** partes.length; m++) {
        const usa = partes.filter((_, i) => m & (2 ** i))
        const suma = usa.reduce((s, x) => s + x.suma, 0)
        const pagoIds = usa.flatMap((x) => x.pagoIds)
        const dif = Math.abs(suma - redondo(a.monto))
        if (dif > holguraDeposito(pagoIds.length)) continue
        if (!mejor || d < mejor.d || (d === mejor.d && dif < mejor.dif)) mejor = { d, dif, usa, r: { fechaDeposito, pagoIds, suma } }
      }
    }
    if (mejor) {
      fechas.set(mejor.r.fechaDeposito, fechas.get(mejor.r.fechaDeposito).filter((x) => !mejor.usa.includes(x)))
      resultado.set(a.id, mejor.r)
    }
  }
  return resultado
}
