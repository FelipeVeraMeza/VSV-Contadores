// FLOW Y CONCILIACIÓN · controladores · 06-10-2026
// Ver src/services/flow/pagosFlow.js y docs/plan-pagos-flow-conciliacion.md.
import * as pf from '../services/flow/pagosFlow.js'
import * as ct from '../services/flow/cargoTarjeta.js'
import { ErrorFlow } from '../services/flow/flowApi.js'
import { ErrorTesoreria } from '../services/bancos/comun.js'
import { registrar } from '../utils/bitacora.js'
import { estadoSincronizacionFlow, anotarPasada } from '../utils/sincronizacionFlow.js'
import { avisarPagoAlCliente } from '../utils/avisoPagoCliente.js'
import { hoyChile } from '../lib/hoyChile.js'
import { abonoEnEmision } from '../utils/abonosEnEmision.js'

const ES_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const usuarioDe = (req) => ({ id: req.user?.usuarioId || null, nombre: req.user?.nombre || null })
const org = (req) => req.user?.organizacionId || null

const responderError = (res, e, contexto) => {
  if (e instanceof pf.ErrorPago || e instanceof ErrorTesoreria) return res.status(e.status || 400).json({ success: false, message: e.message })
  if (e instanceof ErrorFlow) return res.status(502).json({ success: false, message: e.message })
  console.error(`❌ [FLOW] ${contexto}:`, e.message)
  return res.status(500).json({ success: false, message: 'No se pudo completar la operación.' })
}

// Avisa al cliente por WhatsApp cuando paga una venta del chat. Import perezoso:
// el bot arrastra Baileys y no hace falta para el resto de las rutas.
async function efectosDePago(pago) {
  // La venta de la oficina virtual (20-10-2026): el expediente pasa a pagado.
  if (pago?.origen === 'oficina_virtual') {
    try {
      const ov = await import('../services/ov/solicitudes.js')
      await ov.alConfirmarPagoFlow(pago)
    } catch (e) {
      console.error('⚠️ [FLOW] No se pudo marcar pagada la solicitud de oficina virtual:', e.message)
    }
    return
  }
  // La Operación Renta (04-12-2026): la renta queda pagada y sale su factura.
  if (pago?.origen === 'renta') {
    try {
      const renta = await import('../services/renta/servicio.js')
      await renta.alConfirmarPagoFlow(pago)
    } catch (e) {
      console.error('⚠️ [FLOW] No se pudo marcar pagada la Operación Renta:', e.message)
    }
    return
  }
  // El link de una factura (21-12-2026): la factura queda pagada sola si el monto
  // es su saldo. Si no calza, queda en «Pagos por aprobar» con el motivo.
  if (pago?.origen === 'cobro') {
    try {
      const auto = await import('../services/flow/pagoPorEnlace.js')
      await auto.aplicarPagosPorLink({ organizacionId: pago.organizacion_id, ids: [pago.id], origen: 'aviso de Flow' })
    } catch (e) {
      console.error('⚠️ [FLOW] No se pudo aprobar solo el pago por link:', e.message)
    }
    return
  }
  if (pago?.origen !== 'whatsapp' || !pago.conversacion_id) return
  try {
    const bot = await import('../services/whatsapp/whatsappBot.js')
    await bot.avisarPagoRecibido?.(pago)
  } catch (e) {
    console.error('⚠️ [FLOW] No se pudo avisar el pago por WhatsApp:', e.message)
  }
}

// ---------------------------------------------------------------------------
// PÚBLICAS (las llama Flow o el navegador del cliente, sin sesión)
// ---------------------------------------------------------------------------

/**
 * POST /api/flow/confirmacion  { token }
 * Flow avisa que un pago cambió. NO se confía en nada de lo que llega: con el
 * token se le pregunta a Flow el estado, firmado con nuestra clave (caso A26).
 * Si Flow no responde, se contesta 500 para que reintente (A29).
 */
export const confirmacion = async (req, res) => {
  const token = req.body?.token || req.query?.token
  try {
    const r = await pf.confirmarPorToken(token)
    if (r.recienPagado) await efectosDePago(r.pago)
    await pf.avisarSiRevirtio(r)
    return res.status(200).send('OK')
  } catch (e) {
    if (e instanceof pf.ErrorPago) return res.status(400).send('Token inválido')
    if (e instanceof ErrorFlow && e.status && e.status < 500) {
      console.warn(`⚠️ [FLOW] Aviso con token que Flow no reconoce: ${e.message}`)
      return res.status(400).send('Token desconocido')
    }
    console.error('❌ [FLOW] No se pudo procesar el aviso:', e.message)
    return res.status(500).send('Reintentar')
  }
}

/**
 * POST|GET /api/flow/retorno  { token }
 * El cliente vuelve de pagar. Se consulta el estado y se lo manda a la página
 * pública /pago con lo justo para mostrar: estado, monto y asunto (A05, A24, A42).
 */
export const retorno = async (req, res) => {
  const token = req.body?.token || req.query?.token
  const ir = (q) => res.redirect(303, `${pf.FRONT}/pago?${new URLSearchParams(q)}`)
  try {
    const confirmado = await pf.confirmarPorToken(token)
    const { pago, recienPagado } = confirmado
    if (recienPagado) await efectosDePago(pago)
    await pf.avisarSiRevirtio(confirmado)
    // La oficina virtual vuelve a SU solicitud (/oficina-virtual/solicitud/…), no a /pago
    // del CRM: ahí sigue con los datos del contrato (20-10-2026).
    if (pago.origen === 'oficina_virtual') {
      const ov = await import('../services/ov/solicitudes.js')
      const destino = await ov.urlDeRetorno(pago)
      if (destino) return res.redirect(303, destino)
    }
    return ir({ estado: pago.estado, monto: String(Math.round(Number(pago.monto) || 0)), asunto: String(pago.asunto || '').slice(0, 120) })
  } catch {
    return ir({ estado: 'desconocido' })
  }
}

/**
 * POST /api/flow/renta/:token  (PÚBLICA) · 21-12-2026
 * El link de pago de la Operación Renta que va en el correo
 * (services/renta/enlacePago.js). La página /pagar/:token lo llama y manda al
 * cliente a donde diga: el link de Flow vivo (o uno nuevo si Flow anuló el
 * anterior) o el estado para mostrar. Solo trae un token firmado; el estado se
 * le pregunta a Flow con nuestra firma.
 */
export const rentaAbrir = async (req, res) => {
  try {
    const renta = await import('../services/renta/servicio.js')
    const r = await renta.abrirPagoRenta(req.params.token)
    if (r.ir) return res.json({ success: true, ir: r.ir })
    return res.json({ success: true, estado: r.estado, asunto: r.asunto || null })
  } catch (e) {
    console.error('❌ [FLOW] No se pudo abrir el link de pago de la renta:', e.message)
    return res.status(502).json({ success: false, estado: 'error' })
  }
}

// ---------------------------------------------------------------------------
// TARJETA INSCRITA · 09-12-2026 (services/flow/cargoTarjeta.js)
// ---------------------------------------------------------------------------

// Quién abre el enlace, para la constancia de la autorización (punto 72).
const desdeDe = (req) => ({ ip: req.ip || null, agente: req.get?.('user-agent') || null })

/**
 * POST /api/flow/tarjeta/:token  (PÚBLICA)
 * Lo llama la página /tarjeta/:token (el botón «Pagar con tarjeta» del correo)
 * después de mostrar lo que se autoriza. Responde { ir }: la página de Flow para
 * poner la tarjeta, o /pago con el motivo si el enlace ya no sirve.
 */
export const tarjetaAbrir = async (req, res) => {
  try {
    return res.json({ success: true, ir: await ct.abrirEnlaceTarjeta(req.params.token, { desde: desdeDe(req) }) })
  } catch (e) {
    console.error('❌ [TARJETA] No se pudo abrir el enlace:', e.message)
    return res.status(502).json({ success: false, estado: 'error' })
  }
}
/** GET del mismo enlace: solo lleva a la página. No crea nada en Flow. */
export const tarjetaPagina = (req, res) => res.redirect(303, ct.urlEnlaceTarjeta(encodeURIComponent(String(req.params.token || '').slice(0, 100))))

// «MI TARJETA» · 23-12-2026 (services/flow/miTarjeta.js). PÚBLICAS, con el enlace firmado.
const enMiTarjeta = (fn) => async (req, res) => {
  try {
    const r = await fn(await import('../services/flow/miTarjeta.js'), req)
    if (!r) return res.status(404).json({ success: false, estado: 'invalido' })
    return res.json({ success: true, ...r })
  } catch (e) {
    if (e instanceof pf.ErrorPago) return res.status(e.status || 400).json({ success: false, message: 'Por ahora no se puede registrar una tarjeta. Escríbenos y te ayudamos.' })
    console.error('❌ [MI TARJETA]', e.message)
    return res.status(502).json({ success: false, estado: 'error' })
  }
}
export const miTarjetaVer = enMiTarjeta((m, req) => m.verMiTarjeta(req.params.token))
export const miTarjetaCambiar = enMiTarjeta((m, req) => m.cambiarMiTarjeta(req.params.token, { desde: desdeDe(req) }))
export const miTarjetaBaja = enMiTarjeta((m, req) => m.bajaMiTarjeta(req.params.token, {
  avisarEquipo: async ({ organizacionId, ...aviso }) => {
    const [{ administradores }, { notificarA }] = await Promise.all([import('../services/bancos/avisos.js'), import('../utils/notificaciones.js')])
    await notificarA(await administradores(organizacionId), { tipo: 'cargo_tarjeta', organizacionId, ...aviso })
  },
}))

/**
 * POST|GET /api/flow/tarjeta-retorno  { token }  (PÚBLICA)
 * Vuelta de Flow después de poner la tarjeta. El resultado se le pregunta a Flow
 * con nuestra firma; del navegador solo se toma el token.
 */
export const tarjetaRetorno = async (req, res) => {
  try {
    return res.redirect(303, await ct.retornoTarjeta(req.body?.token || req.query?.token))
  } catch (e) {
    console.error('❌ [TARJETA] No se pudo procesar la vuelta de Flow:', e.message)
    return res.redirect(303, `${pf.FRONT}/pago?${new URLSearchParams({ tarjeta: '1', estado: 'error' })}`)
  }
}

export const verTarjetas = async (req, res) => {
  try {
    return res.json({
      success: true, tarjetas: await ct.tarjetas(org(req)), corridas: await ct.ultimasCorridas(org(req)),
      cargos: await ct.ultimosCargos(org(req)), sinTarjeta: await ct.sinTarjeta(org(req)),
      automatico: {
        encendido: ct.cargoEncendido(), modoPrueba: ct.modoPrueba(), limiteDiario: ct.limiteDiario(), tope: ct.tope(),
        constancia: await ct.hayConstancia(),
      },
    })
  } catch (e) { return responderError(res, e, 'tarjetas') }
}

// Las facturas de quienes tienen tarjeta: por pedir, pedidas y las que no. No cobra nada.
export const vistaPreviaTarjetas = async (req, res) => {
  try {
    // Se muestran TODOS (23-12-2026), también en modo prueba: la pantalla marca a
    // quiénes no se les cobraría. Antes en modo prueba salía vacía.
    const items = await ct.vistaPrevia({ organizacionId: org(req), soloPrincipal: false })
    return res.json({ success: true, dia: hoyChile(), items: items.map((i) => ({ ...i, fueraPorPrueba: ct.modoPrueba() && !i.esPrincipal })) })
  } catch (e) { return responderError(res, e, 'vista previa de tarjetas') }
}

/** GET /api/conciliacion/tarjetas/marcas · la marca «Tarjeta ···1234» de cada factura en Cobranza. */
export const marcasTarjetas = async (req, res) => {
  try {
    return res.json({ success: true, porCobro: await ct.marcas({ organizacionId: org(req) }) })
  } catch (e) { return responderError(res, e, 'marcas de tarjeta') }
}

export const enlaceTarjeta = async (req, res) => {
  try {
    if (!ES_UUID.test(String(req.params.empresaId || ''))) throw new pf.ErrorPago('Empresa inválida.')
    const { rows: [e] } = await (await import('../database/db.js')).pool.query(
      'SELECT id FROM empresa WHERE id = $1::uuid AND organizacion_id IS NOT DISTINCT FROM $2::uuid', [req.params.empresaId, org(req)])
    if (!e) throw new pf.ErrorPago('No existe esa empresa.', 404)
    return res.json({ success: true, ...await ct.crearEnlaceTarjeta({ organizacionId: org(req), empresaId: e.id }) })
  } catch (e) { return responderError(res, e, 'enlace de tarjeta') }
}

async function avisarPedidos(ids) {
  try {
    const { avisarPedido } = await import('../services/flow/tarjetaCorreos.js')
    for (const id of ids) await avisarPedido(id)
  } catch (e) { console.warn('⚠️ [TARJETA] Sin avisar los pedidos:', e.message) }
}

/**
 * POST /api/conciliacion/tarjetas/pedir  { cobros: [{ cobroId, monto, revisado }], espera, avisar }
 * No cobra: deja el cargo programado para dentro de 1 o 2 días.
 */
export const pedirCobrosTarjeta = async (req, res) => {
  try {
    const { cobros, espera, avisar } = req.body || {}
    if (!Array.isArray(cobros) || cobros.some((c) => !ES_UUID.test(String(c?.cobroId || '')))) throw new pf.ErrorPago('Factura inválida.')
    const r = await ct.pedirCobros({ organizacionId: org(req), cobros, espera, usuario: usuarioDe(req) })
    const total = r.programadas.reduce((s, x) => s + x.monto, 0)
    if (r.programadas.length) {
      await registrar(req, { modulo: 'cobros', accion: 'tarjeta_pedido', entidad: 'cobro', entidadId: r.programadas[0].cobroId,
        descripcion: `Pidió cobrar ${r.programadas.length} factura(s) a la tarjeta el ${r.dia}, por $${total.toLocaleString('es-CL')}.`, detalle: { ...r, avisar: Boolean(avisar) } })
    }
    // Los correos salen solos después de responder: con muchas facturas tardan.
    if (avisar === true) avisarPedidos(r.programadas.map((p) => p.solicitudId))
    return res.json({ success: true, ...r })
  } catch (e) { return responderError(res, e, 'pedir cobros a la tarjeta') }
}

export const cancelarCobroTarjeta = async (req, res) => {
  try {
    if (!ES_UUID.test(String(req.params.id || ''))) throw new pf.ErrorPago('Pedido inválido.')
    const r = await ct.cancelarCobro({ organizacionId: org(req), solicitudId: req.params.id, usuario: usuarioDe(req) })
    await registrar(req, { modulo: 'cobros', accion: 'tarjeta_pedido_cancelado', entidad: 'cargo_solicitud', entidadId: req.params.id,
      descripcion: `Canceló el cobro a la tarjeta de ${r.empresa}, factura ${r.folio}, por $${Math.round(r.monto).toLocaleString('es-CL')}.` })
    const avisado = r.avisada ? await (await import('../services/flow/tarjetaCorreos.js')).avisarPedido(req.params.id) : false
    return res.json({ success: true, avisado })
  } catch (e) { return responderError(res, e, 'cancelar el cobro a la tarjeta') }
}

export const pausarTarjeta = async (req, res) => {
  try {
    if (!ES_UUID.test(String(req.params.empresaId || ''))) throw new pf.ErrorPago('Empresa inválida.')
    const mes = req.body?.mes ?? null
    await ct.pausar({ organizacionId: org(req), empresaId: req.params.empresaId, mes, motivo: req.body?.motivo, usuario: usuarioDe(req) })
    await registrar(req, { modulo: 'cobros', accion: 'tarjeta_pausa', entidad: 'empresa', entidadId: req.params.empresaId,
      descripcion: mes ? `Cargo a la tarjeta pausado en ${mes}: ${String(req.body?.motivo || '').slice(0, 200)}` : 'Se quitó la pausa del cargo a la tarjeta.' })
    return res.json({ success: true })
  } catch (e) { return responderError(res, e, 'pausar tarjeta') }
}

export const bajaTarjeta = async (req, res) => {
  try {
    if (!ES_UUID.test(String(req.params.empresaId || ''))) throw new pf.ErrorPago('Empresa inválida.')
    const r = await ct.darDeBaja({ organizacionId: org(req), empresaId: req.params.empresaId, usuario: usuarioDe(req) })
    await registrar(req, { modulo: 'cobros', accion: 'tarjeta_baja', entidad: 'empresa', entidadId: req.params.empresaId,
      descripcion: r.pendienteEnFlow
        ? 'Tarjeta dada de baja: no se le cobra más. Flow no respondió: FALTA borrarla en su portal.'
        : 'Tarjeta dada de baja: se borró en Flow y no se le cobra más.' })
    return res.json({ success: true, pendienteEnFlow: r.pendienteEnFlow })
  } catch (e) { return responderError(res, e, 'dar de baja la tarjeta') }
}

// ---------------------------------------------------------------------------
// CON SESIÓN Y MÓDULO FACTURACIÓN
// ---------------------------------------------------------------------------

export const verBandeja = async (req, res) => {
  try {
    // `automatico`: si Flow se trae solo y cuándo fue la última vez (19-10-2026).
    return res.json({ success: true, ...(await pf.bandeja(org(req), { desde: req.query.desde || null })), automatico: estadoSincronizacionFlow() })
  } catch (e) { return responderError(res, e, 'bandeja') }
}

// PAGO POR LINK APROBADO SOLO · 21-12-2026 (services/flow/pagoPorEnlace.js)
export const verAutomaticos = async (req, res) => {
  try {
    const auto = await import('../services/flow/pagoPorEnlace.js')
    const { leerConfig } = await import('../services/bancos/comun.js')
    const [r, config] = await Promise.all([auto.automaticosRecientes(org(req), { dias: Number(req.query.dias) || 30 }), leerConfig(org(req))])
    return res.json({ success: true, activo: config.flowAutoEnlace !== false, ...r })
  } catch (e) { return responderError(res, e, 'pagos aprobados solos') }
}
export const aplicarAutomaticos = async (req, res) => {
  try {
    const auto = await import('../services/flow/pagoPorEnlace.js')
    const r = await auto.aplicarPagosPorLink({ organizacionId: org(req), origen: `a pedido de ${req.user?.nombre || 'una persona'}` })
    if (r.error) return res.status(500).json({ success: false, message: 'No se pudo revisar los pagos por link.' })
    return res.json({ success: true, ...r })
  } catch (e) { return responderError(res, e, 'aprobar pagos por link') }
}
export const verSalud = async (req, res) => {
  try {
    const { saludConciliacion } = await import('../services/bancos/salud.js')
    return res.json({ success: true, ...(await saludConciliacion(org(req))) })
  } catch (e) { return responderError(res, e, 'revisión de la conciliación') }
}

export const sincronizar = async (req, res) => {
  try {
    const { desde, hasta } = req.body || {}
    const r = await pf.sincronizar({ organizacionId: org(req), desde, hasta })
    // Lo que trajo y es pago por link de una factura se aprueba solo (21-12-2026).
    const auto = await (await import('../services/flow/pagoPorEnlace.js')).aplicarPagosPorLink({ organizacionId: org(req), origen: 'Traer pagos de Flow' })
    r.automaticos = auto.aprobados.length + auto.ligados.length
    anotarPasada({ desde, hasta, ...r })
    // «Marcar pagada» lo pide solo al abrir con Flow (11-11-2026): esa llamada
    // deja huella únicamente si trajo algo, para no llenar la bitácora.
    if (!req.body?.desdeMarcarPagada || r.nuevos || r.pagados) {
      await registrar(req, {
        modulo: 'cobros', accion: 'flow_sincronizar', descripcion: `Pagos de Flow del ${desde} al ${hasta}: ${r.leidos} leídos, ${r.nuevos} nuevos.`, detalle: r,
      })
    }
    return res.json({ success: true, ...r })
  } catch (e) { return responderError(res, e, 'sincronizar') }
}

const validarOrigen = (b) => {
  if (!['flow', 'banco'].includes(b?.origen) || !ES_UUID.test(String(b?.id || ''))) {
    throw new pf.ErrorPago('Falta el pago (origen e id).')
  }
}

export const aprobar = async (req, res) => {
  try {
    const b = req.body || {}
    validarOrigen(b)
    const aplicaciones = Array.isArray(b.aplicaciones) ? b.aplicaciones : []
    if (aplicaciones.some((a) => !ES_UUID.test(String(a?.cobroId || '')))) throw new pf.ErrorPago('Factura inválida.')
    const via = ['orden', 'sugerida', 'manual'].includes(b.via) ? b.via : 'manual'
    const r = await pf.aprobar({
      organizacionId: org(req), usuario: usuarioDe(req), origen: b.origen, id: b.id,
      aplicaciones, via, confianza: b.confianza || null, nota: b.nota ? String(b.nota).slice(0, 500) : null,
    })
    await registrar(req, {
      modulo: 'cobros', accion: 'pago_aprobado', entidad: b.origen === 'flow' ? 'pago_flow' : 'movimiento', entidadId: b.id,
      descripcion: r.ventaNueva
        ? 'Pago de venta nueva verificado (sin factura todavía).'
        : `Pago aplicado a ${r.aplicado.map((a) => `factura ${a.folio} ($${a.monto.toLocaleString('es-CL')}${a.pagada ? ', pagada' : ', abono'})`).join(', ')}`,
      detalle: { ...r, via },
    })
    return res.json({ success: true, ...r })
  } catch (e) { return responderError(res, e, 'aprobar') }
}

// Contratos de trabajo (16-12-2026): el abono de la cartola paga contratos de
// RRHH en vez de una factura. Visto bueno acá, en Pagos por aprobar.
export const aprobarContratos = async (req, res) => {
  try {
    const b = req.body || {}
    if (!ES_UUID.test(String(b.id || ''))) throw new pf.ErrorPago('Falta el abono.')
    const ids = Array.isArray(b.ids) ? b.ids.filter((x) => ES_UUID.test(String(x))) : []
    if (!ids.length) throw new pf.ErrorPago('Faltan los contratos que paga.')
    const { registrarPago } = await import('../services/rrhh/solicitudesContrato.js')
    const r = await registrarPago({ organizacionId: org(req), ids, movimientoId: b.id, medio: 'transferencia', via: 'manual', usuario: usuarioDe(req) })
    await registrar(req, {
      modulo: 'cobros', accion: 'pago_contratos_aprobado', entidad: 'movimiento', entidadId: b.id,
      descripcion: `Abono aplicado a ${r.pagadas} contrato(s) de trabajo de ${r.empresa}: ${r.total.toLocaleString('es-CL')}`,
      detalle: { ids, ...r },
    })
    return res.json({ success: true, ...r })
  } catch (e) {
    // Los errores del servicio de contratos (monto que no calza, mes cerrado) traen su status.
    if (e?.status && e.status < 500 && e?.message) return res.status(e.status).json({ success: false, message: e.message })
    return responderError(res, e, 'aprobar el pago de contratos')
  }
}

export const aprobarEnBloque = async (req, res) => {
  try {
    const tipo = req.body?.tipo === 'registrados' ? 'registrados' : 'aprobables'
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.filter((x) => ES_UUID.test(String(x))) : null
    const r = await pf.aprobarEnBloque({ organizacionId: org(req), usuario: usuarioDe(req), ids, tipo })
    await registrar(req, {
      modulo: 'cobros', accion: tipo === 'registrados' ? 'pagos_ligados_en_bloque' : 'pagos_aprobados_en_bloque',
      descripcion: `${r.aprobados} pago(s) ${tipo === 'registrados' ? 'ligados a facturas ya pagadas' : `aprobados por $${Math.round(r.monto).toLocaleString('es-CL')}`}; ${r.saltados.length} saltados.`,
      detalle: r,
    })
    return res.json({ success: true, ...r })
  } catch (e) { return responderError(res, e, 'aprobar en bloque') }
}

export const vincularYaPagada = async (req, res) => {
  try {
    const b = req.body || {}
    validarOrigen(b)
    if (!ES_UUID.test(String(b.cobroId || ''))) throw new pf.ErrorPago('Factura inválida.')
    const r = await pf.vincularYaPagada({ organizacionId: org(req), usuario: usuarioDe(req), origen: b.origen, id: b.id, cobroId: b.cobroId })
    await registrar(req, { modulo: 'cobros', accion: 'pago_ligado', entidadId: b.id, descripcion: `Pago ligado a la factura ${r.folio}, que ya figuraba pagada.` })
    return res.json({ success: true, ...r })
  } catch (e) { return responderError(res, e, 'ligar pago') }
}

export const deshacer = async (req, res) => {
  try {
    const b = req.body || {}
    validarOrigen(b)
    const r = await pf.deshacer({ organizacionId: org(req), origen: b.origen, id: b.id })
    await registrar(req, { modulo: 'cobros', accion: 'pago_deshecho', entidadId: b.id, descripcion: `Se deshizo la aprobación de un pago (${r.facturasRevertidas} factura(s)).`, detalle: r })
    return res.json({ success: true, ...r })
  } catch (e) { return responderError(res, e, 'deshacer') }
}

export const descartar = async (req, res) => {
  try {
    const b = req.body || {}
    validarOrigen(b)
    const r = await pf.descartar({ organizacionId: org(req), usuario: usuarioDe(req), origen: b.origen, id: b.id, nota: b.nota })
    await registrar(req, { modulo: 'cobros', accion: 'pago_descartado', entidadId: b.id, descripcion: `Pago descartado: ${String(b.nota || '').slice(0, 200)}` })
    return res.json({ success: true, ...r })
  } catch (e) { return responderError(res, e, 'descartar') }
}

export const marcarDeposito = async (req, res) => {
  try {
    const { movimientoId, pagoIds } = req.body || {}
    if (!ES_UUID.test(String(movimientoId || '')) || !Array.isArray(pagoIds) || !pagoIds.every((x) => ES_UUID.test(String(x)))) {
      throw new pf.ErrorPago('Faltan el movimiento y sus pagos.')
    }
    const r = await pf.marcarDeposito({ organizacionId: org(req), usuario: usuarioDe(req), movimientoId, pagoIds })
    await registrar(req, { modulo: 'cobros', accion: 'deposito_flow', entidadId: movimientoId, descripcion: `Depósito de Flow explicado: ${r.pagos} pago(s), $${r.suma.toLocaleString('es-CL')}.` })
    return res.json({ success: true, ...r })
  } catch (e) { return responderError(res, e, 'depósito') }
}

export const archivarAnteriores = async (req, res) => {
  try {
    const r = await pf.archivarAnteriores({ organizacionId: org(req), usuario: usuarioDe(req), hasta: req.body?.hasta })
    await registrar(req, { modulo: 'cobros', accion: 'cartola_historica', descripcion: `${r.archivados} abono(s) anteriores al ${req.body?.hasta} archivados como históricos.` })
    return res.json({ success: true, ...r })
  } catch (e) { return responderError(res, e, 'archivar') }
}

export const enlaceDeCobro = async (req, res) => {
  try {
    if (!ES_UUID.test(String(req.params.cobroId || ''))) throw new pf.ErrorPago('Factura inválida.')
    const r = await pf.enlaceDeCobro({ organizacionId: org(req), cobroId: req.params.cobroId, creadoPor: req.user?.usuarioId || null })
    if (!r.reutilizado) {
      await registrar(req, { modulo: 'cobros', accion: 'enlace_flow', entidad: 'cobro', entidadId: req.params.cobroId, descripcion: `Enlace de pago Flow por $${Math.round(Number(r.pago.monto)).toLocaleString('es-CL')}.` })
    }
    return res.json({ success: true, enlace: r.enlace, monto: Number(r.pago.monto), reutilizado: r.reutilizado, vence: r.pago.vence_at })
  } catch (e) { return responderError(res, e, 'enlace de cobro') }
}

// «Marcar pagada» desde el Cobro del Mes (23-10-2026): los pagos sin dueño que
// pueden ser de esta factura, con la sugerencia «¿es este?».
export const candidatosDeCobro = async (req, res) => {
  try {
    if (!ES_UUID.test(String(req.params.cobroId || ''))) throw new pf.ErrorPago('Factura inválida.')
    const r = await pf.candidatosDeCobro({ organizacionId: org(req), cobroId: req.params.cobroId })
    return res.json({ success: true, ...r })
  } catch (e) { return responderError(res, e, 'candidatos de cobro') }
}

// «El cliente ya pagó» en Facturación › Factura Única · 11-12-2026: los abonos
// sin conciliar de la cartola de la oficina que pueden ser el pago de la
// factura que se va a emitir. Vive en /api/conciliacion (sesión + módulo
// Facturación): el rol Cliente no entra y nunca ve la cartola.
export const abonosParaEmitir = async (req, res) => {
  try {
    const q = req.query || {}
    const empresaId = String(q.empresaId || '').trim()
    if (empresaId && empresaId !== 'EXTERNO' && !ES_UUID.test(empresaId)) throw new pf.ErrorPago('Empresa inválida.')
    const neto = Number(String(q.neto || '').replace(/[^0-9]/g, ''))
    if (!Number.isInteger(neto) || neto < 1 || neto > 9_999_999_999) throw new pf.ErrorPago('Escribe el valor neto de la factura.')
    const razonSocial = String(q.razonSocial || '').trim().slice(0, 150) || null
    const r = await pf.candidatosAntesDeEmitir({
      organizacionId: org(req), empresaId: empresaId && empresaId !== 'EXTERNO' ? empresaId : null, razonSocial, neto,
    })
    // Uno que se está usando en otra emisión en este momento se muestra, pero avisado.
    const marcar = (c) => (c ? { ...c, enUso: abonoEnEmision(c.id) } : null)
    return res.json({ success: true, ...r, candidatos: r.candidatos.map(marcar), sugerido: marcar(r.sugerido) })
  } catch (e) { return responderError(res, e, 'abonos para emitir') }
}

export const pagarCobro = async (req, res) => {
  try {
    if (!ES_UUID.test(String(req.params.cobroId || ''))) throw new pf.ErrorPago('Factura inválida.')
    const b = req.body || {}
    const r = await pf.pagarCobro({
      organizacionId: org(req), usuario: usuarioDe(req), cobroId: req.params.cobroId,
      medio: b.medio, pago: b.pago || null, fecha: b.fecha || null, pagadoPor: b.pagadoPor || null,
      nota: b.nota || null, aceptarDiferencia: b.aceptarDiferencia === true, otrasFacturas: b.otrasFacturas || [],
    })
    // Un pago repartido deja una línea por factura en la bitácora (04-11-2026).
    const lineas = r.ligado
      ? r.aplicado.map((a) => ({ cobroId: a.cobroId, folio: a.folio, quePaso: a.pagada ? 'Marcó pagada' : 'Abonó' }))
      : [{ cobroId: req.params.cobroId, folio: r.folio }]
    const repartido = lineas.length > 1 ? ` (un mismo pago para ${lineas.length} facturas: ${lineas.map((l) => l.folio).join(', ')})` : ''
    for (const l of lineas) {
      const quePaso = r.ligado
        ? `${l.quePaso} la factura ${l.folio || '(sin folio)'} de ${r.empresa} ligándola a un pago de ${b.pago.origen === 'flow' ? 'Flow' : 'la cartola'}${repartido}`
        : `Marcó pagada la factura ${l.folio || '(sin folio)'} de ${r.empresa} · medio: ${r.medio}`
      await registrar(req, {
        modulo: 'cobros', accion: 'registrar_pago', entidad: 'cobro', entidadId: l.cobroId,
        descripcion: `${quePaso}${b.nota ? ` · nota: ${String(b.nota).slice(0, 120)}` : ''}.`,
        detalle: { medio: b.medio, pago: b.pago || null, fecha: b.fecha || null, pagadoPor: b.pagadoPor || null, aceptarDiferencia: b.aceptarDiferencia === true },
      })
    }
    // «Avisar al cliente» (10-11-2026): solo si quien registra lo deja marcado.
    // El pago ya está guardado: si el aviso falla, se informa y nada más.
    // Un pago repartido avisa una vez por factura (cada una tiene su folio).
    let aviso = null
    if (b.avisarCliente === true) {
      const usuario = { usuarioId: req.user?.usuarioId || null, nombre: req.user?.nombre || null, organizacionId: org(req) }
      const avisos = []
      const porFactura = r.ligado ? r.aplicado.map((a) => ({ cobroId: a.cobroId, monto: a.monto })) : [{ cobroId: req.params.cobroId, monto: r.monto }]
      for (const f of porFactura) {
        avisos.push(await avisarPagoAlCliente({
          usuario, cobroId: f.cobroId, monto: f.monto, medio: b.medio,
          fecha: r.ligado ? null : (b.fecha || hoyChile()),
        }))
      }
      aviso = avisos.find((a) => !a.enviado) || avisos[0] || null
    }
    return res.json({ success: true, ...r, aviso })
  } catch (e) {
    if (e instanceof pf.ErrorPago && e.diferencia) {
      return res.status(409).json({ success: false, message: e.message, diferencia: e.diferencia })
    }
    return responderError(res, e, 'pagar cobro')
  }
}
