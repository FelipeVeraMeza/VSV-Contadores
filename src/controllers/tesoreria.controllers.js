// TESORERÍA · controladores · 05-12-2026 (servicios en src/services/bancos)
import { pool } from '../database/db.js'
import { registrar } from '../utils/bitacora.js'
import { empresaPermitida, empresaEsValida } from '../utils/scope.js'
import { cuentaPermitida } from './bancos.controllers.js'
import { empresaPropia, ErrorPago, ligarDepositos } from '../services/flow/pagosFlow.js'
import { ErrorTesoreria, guardarConfig } from '../services/bancos/comun.js'
import * as egresos from '../services/bancos/egresos.js'
import * as caja from '../services/bancos/caja.js'
import * as cierre from '../services/bancos/cierre.js'
import * as conc from '../services/bancos/conciliacionEmpresa.js'
import { asignarPagador, pagadoresSinCliente } from '../services/bancos/pagadores.js'

const ES_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const usuarioDe = (req) => ({ id: req.user?.usuarioId || null, nombre: req.user?.nombre || null })
const org = (req) => req.user?.organizacionId || null
const uuid = (v, que) => { if (!ES_UUID.test(String(v || ''))) throw new ErrorTesoreria(`Falta ${que}.`); return v }

// Toda respuesta pasa por acá: un error conocido dice qué pasó; uno interno, no.
const ruta = (fn) => async (req, res) => {
  try {
    const r = await fn(req, res)
    if (!res.headersSent) res.json({ success: true, ...r })
  } catch (e) {
    if (e instanceof ErrorTesoreria || e instanceof ErrorPago || e.status === 409) return res.status(e.status || 400).json({ success: false, message: e.message })
    if (e.code === '23505') return res.status(409).json({ success: false, message: 'Ese documento ya está unido a otro egreso.' })
    console.error('❌ [TESORERÍA]', e)
    res.status(500).json({ success: false, message: 'No se pudo completar la operación.' })
  }
}
// La empresa pedida, si quien pregunta la puede ver. Sin empresa: la oficina.
const empresaDe = async (req) => {
  const id = req.query.empresaId || req.body?.empresaId
  if (!empresaEsValida(id)) {
    const propia = await empresaPropia(org(req))
    if (!propia || !await empresaPermitida(req, propia.id)) throw new ErrorTesoreria('Elige una empresa.')
    return propia.id
  }
  uuid(id, 'la empresa')
  if (!await empresaPermitida(req, id)) throw new ErrorTesoreria('No tienes acceso a esa empresa.', 403)
  return id
}
const cuentaDe = async (req) => {
  const c = await cuentaPermitida(req, req.params.id)
  if (!c) throw new ErrorTesoreria('La cuenta no existe.', 404)
  return c
}

export const verCaja = ruta(async (req) => ({ caja: await caja.resumenCaja(org(req)) }))
export const configurar = ruta(async (req) => {
  const config = await guardarConfig(org(req), usuarioDe(req), req.body || {})
  await registrar(req, { modulo: 'bancos', accion: 'configurar', descripcion: `Tesorería: saldo mínimo $${config.saldoMinimo}, avisos ${config.avisos ? 'sí' : 'no'}, asiento automático ${config.asientoAutomatico ? 'sí' : 'no'}, pagos por link de Flow ${config.flowAutoEnlace ? 'se aprueban solos' : 'esperan el visto bueno'}.` })
  return { config }
})
export const guardarCompromiso = ruta(async (req) => {
  if (req.params.id) uuid(req.params.id, 'el pago')
  return caja.guardarCompromiso({ ...req.body, organizacionId: org(req), usuario: usuarioDe(req), id: req.params.id })
})
export const quitarCompromiso = ruta(async (req) => caja.quitarCompromiso({ organizacionId: org(req), id: uuid(req.params.id, 'el pago') }))

export const verEgresos = ruta(async (req) => {
  const desde = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.desde || '')) ? req.query.desde : null
  return egresos.listarEgresos({ organizacionId: org(req), empresaId: await empresaDe(req), desde })
})
export const clasificar = ruta(async (req) => {
  const b = req.body || {}
  const ids = Array.isArray(b.ids) ? b.ids.map((i) => uuid(i, 'el egreso')) : []
  const documento = b.documento?.id ? { tipo: String(b.documento.tipo), id: uuid(b.documento.id, 'el documento') } : null
  const r = await egresos.clasificar({ ...b, ids, documento, empresaId: await empresaDe(req), organizacionId: org(req), usuario: usuarioDe(req) })
  await registrar(req, { modulo: 'bancos', accion: 'clasificar_egreso', descripcion: `${r.clasificados} egreso(s) como ${b.categoria}.`, detalle: { ids } })
  return r
})
export const respaldos = ruta(async (req) => ({
  documentos: await egresos.respaldosDe({ organizacionId: org(req), empresaId: await empresaDe(req), id: uuid(req.params.id, 'el egreso') }),
}))

export const verPagadores = ruta(async (req) => ({ pagadores: await pagadoresSinCliente(org(req), (await empresaPropia(org(req)))?.id) }))
export const asignar = ruta(async (req) => {
  const empresaIds = (req.body?.empresaIds || []).map((i) => uuid(i, 'la empresa'))
  const r = await asignarPagador({ organizacionId: org(req), llave: req.body?.llave, empresaIds, usuario: usuarioDe(req) })
  await registrar(req, { modulo: 'bancos', accion: 'asignar_pagador', descripcion: `Pagador «${r.llave}» asignado a ${r.empresas} empresa(s).`, detalle: { empresaIds } })
  return r
})
export const ligarFlow = ruta(async (req) => ligarDepositos({ organizacionId: org(req), usuario: usuarioDe(req) }))

export const verMes = ruta(async (req) => {
  const { detalle, ...mes } = await cierre.estadoDelMes(await cuentaDe(req), req.params.periodo)
  // ?detalle=1 (21-12-2026): con los movimientos, para «Conciliación del mes» y su Excel.
  return { mes: req.query.detalle === '1' ? { ...mes, detalle } : mes }
})
export const cerrarMes = ruta(async (req) => {
  const cuenta = await cuentaDe(req)
  const r = await cierre.cerrarMes({ cuenta, periodo: req.params.periodo, usuario: usuarioDe(req), aunque: req.body?.aunque === true })
  await registrar(req, { modulo: 'bancos', accion: 'cerrar_mes', entidad: 'cuenta_bancaria', entidadId: cuenta.id, descripcion: `Banco: mes ${req.params.periodo} cerrado.` })
  return r
})
export const reabrirMes = ruta(async (req) => {
  const cuenta = await cuentaDe(req)
  const r = await cierre.reabrirMes({ cuenta, periodo: req.params.periodo })
  await registrar(req, { modulo: 'bancos', accion: 'reabrir_mes', entidad: 'cuenta_bancaria', entidadId: cuenta.id, descripcion: `Banco: mes ${req.params.periodo} reabierto.` })
  return r
})
export const informe = ruta(async (req, res) => {
  const cuenta = await cuentaDe(req)
  const { rows: [e] } = await pool.query('SELECT razon_social FROM empresa WHERE id = $1::uuid', [cuenta.empresa_id])
  const pdf = await cierre.informeDelMes({ cuenta, periodo: req.params.periodo, empresa: e?.razon_social })
  res.setHeader('Content-Type', 'application/pdf')
  res.setHeader('Content-Disposition', `attachment; filename="conciliacion-${req.params.periodo}.pdf"`)
  res.end(pdf)
})

export const verConciliacion = ruta(async (req) => conc.propuestas(await empresaDe(req)))
export const conciliar = ruta(async (req) => {
  const pares = (req.body?.pares || []).map((p) => ({ movimientoId: uuid(p?.movimientoId, 'el pago'), documentoId: uuid(p?.documentoId, 'la factura') }))
  const empresaId = await empresaDe(req)
  const r = await conc.conciliar({ empresaId, usuario: usuarioDe(req), pares })
  await registrar(req, { modulo: 'bancos', accion: 'conciliar', entidad: 'empresa', entidadId: empresaId, descripcion: `${r.conciliados} pago(s) conciliados con sus facturas.` })
  return r
})
export const deshacerConciliacion = ruta(async (req) => conc.deshacerConciliacion({ empresaId: await empresaDe(req), movimientoId: uuid(req.body?.movimientoId, 'el pago') }))
