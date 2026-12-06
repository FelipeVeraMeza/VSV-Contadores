// Los abonos del banco en «Pagos por aprobar» · 05-12-2026
// Qué factura proponer y qué advertir, ahora que la cartola dice quién paga.
import { pool } from '../../database/db.js'
import { proponer } from '../conciliacion/motor.js'
import { EN_LINEA } from '../../lib/cartola.js'
import { identidadDeGlosa, identificarPagador } from '../../lib/pagadores.js'
import { esFlow, glosaConNombre } from './pagadores.js'

const FRASE = {
  aprendido: 'ya se le aprobó antes un pago a ese cliente',
  rut: 'el RUT de la transferencia es del cliente',
  nombre: 'el nombre de la transferencia calza con el cliente',
}
const VIA_BAJA = { exacta: 'media', alta: 'media' }
const dias = (a, b) => Math.abs(new Date(`${a}T12:00:00Z`) - new Date(`${b}T12:00:00Z`)) / 864e5
const pesos = (n) => `$${Math.round(n).toLocaleString('es-CL')}`
const dma = (f) => String(f).split('-').reverse().join('-')

/** { propuesta, pagador } para un abono de la cartola. */
export function proponerBanco(a, datos, pagadores) {
  const nada = (motivo) => ({ confianza: null, motivo, aplicaciones: [], excedente: 0, candidatas: [] })
  if (esFlow(a.descripcion)) {
    return { pagador: null, propuesta: nada('Es un depósito de Flow, pero sus pagos no suman este monto todavía: usa «Traer pagos de Flow».') }
  }
  const glosa = glosaConNombre(a, pagadores?.directorio)
  const r = identificarPagador(glosa, pagadores || {})
  // EL NOMBRE LLEGA MAÑANA. El mismo día el banco dice «Abono Trf Desde Otro
  // Banco»; aprobar por monto sería adivinar.
  if (!r.identidad && a.oficina === EN_LINEA) {
    const p = proponer({ monto: a.abono, fecha: a.fecha }, datos)
    return {
      pagador: null, espera: true,
      propuesta: { ...p, confianza: p.confianza && 'baja', aplicaciones: [], candidatas: p.candidatas.length ? p.candidatas : p.aplicaciones.map((x) => x.cobroId), motivo: 'Espera el nombre: el banco dice quién pagó recién al día siguiente.' },
    }
  }
  // El N° de documento es un serial del banco, no un folio: solo se lee si trae texto.
  const doc = /[^\d\s]/.test(a.documento || '') ? a.documento : ''
  const p = proponer({ monto: a.abono, fecha: a.fecha, texto: `${a.descripcion || ''} ${doc}`, empresasPista: r.empresaIds }, datos)
  const propuesta = { ...p }
  if (r.via) {
    if (r.via === 'nombre' && !r.seguro && VIA_BAJA[p.confianza]) propuesta.confianza = VIA_BAJA[p.confianza]
    propuesta.motivo = `${r.identidad.nombre}: ${FRASE[r.via]}. ${p.motivo}`
  } else if (r.identidad) {
    propuesta.motivo = p.motivo.replace('No se sabe quién pagó', `${r.identidad.nombre} no está ligado a ningún cliente`)
  }
  return { pagador: r.identidad && { ...r.identidad, via: r.via, empresaIds: r.empresaIds }, propuesta }
}

/**
 * Lo que conviene saber antes de aprobar cada abono. Map id → { avisosBanco, anteriores }.
 * @param sueltos [{ a, pagador, propuesta, espera }]
 */
export async function avisosDelAbono(organizacionId, sueltos, { historia = [] } = {}) {
  const salida = new Map()
  const ids = [...new Set(sueltos.flatMap((s) => (s.pagador?.empresaIds?.length === 1 ? s.pagador.empresaIds : [])))]
  let flow = []; let fuera = new Set(); let precios = []
  if (ids.length) {
    const q = [ids, organizacionId || null]
    ;({ rows: flow } = await pool.query(
      `SELECT COALESCE(p.empresa_id, cm.empresa_id) AS empresa_id, p.monto::float8 AS monto,
              to_char(COALESCE(p.fecha_pago, p.created_at) AT TIME ZONE 'America/Santiago', 'YYYY-MM-DD') AS fecha
         FROM pago_flow p LEFT JOIN cobro_mensual cm ON cm.id = p.cobro_id
        WHERE p.organizacion_id IS NOT DISTINCT FROM $2::uuid AND p.estado = 'pagado' AND p.revision <> 'descartado'
          AND COALESCE(p.fecha_pago, p.created_at) > now() - interval '120 days'
          AND COALESCE(p.empresa_id, cm.empresa_id) = ANY($1::uuid[])`, q))
    const { rows: e } = await pool.query(
      `SELECT id FROM empresa WHERE id = ANY($1::uuid[]) AND organizacion_id IS NOT DISTINCT FROM $2::uuid
          AND (activo IS FALSE OR en_cartera IS FALSE)`, q)
    fuera = new Set(e.map((x) => x.id))
    ;({ rows: precios } = await pool.query(
      `SELECT empresa_id, round(COALESCE(monto_facturado, monto_esperado) * 1.19)::float8 AS total, to_char(periodo, 'YYYY-MM') AS periodo
         FROM cobro_mensual WHERE empresa_id = ANY($1::uuid[]) AND organizacion_id IS NOT DISTINCT FROM $2::uuid
          AND es_prueba IS NOT TRUE AND folio IS NOT NULL ORDER BY periodo DESC`, q))
  }
  const porLlave = new Map()
  for (const h of historia) {
    if (!(h.abono > 0)) continue
    const k = identidadDeGlosa(h.descripcion)?.llave
    if (k) { if (!porLlave.has(k)) porLlave.set(k, []); porLlave.get(k).push(h) }
  }
  for (const { a, pagador, espera } of sueltos) {
    const avisosBanco = []
    const suyos = (pagador && porLlave.get(pagador.llave)) || []
    const otros = suyos.filter((h) => h.id !== a.id)
    if (espera) avisosBanco.push({ texto: 'Espera el nombre', tono: 'slate', titulo: 'El banco dice quién pagó al día siguiente. Conviene esperar.' })
    const doble = otros.find((h) => Math.round(h.abono) === Math.round(a.abono) && dias(h.fecha, a.fecha) <= 3)
    if (doble) avisosBanco.push({ texto: 'Posible pago doble', tono: 'amber', titulo: `${pagador.nombre} transfirió otros ${pesos(doble.abono)} el ${dma(doble.fecha)}.` })
    const empresa = pagador?.empresaIds?.length === 1 ? pagador.empresaIds[0] : null
    if (empresa) {
      const f = flow.find((x) => x.empresa_id === empresa && Math.round(x.monto) === Math.round(a.abono) && dias(x.fecha, a.fecha) <= 10)
      if (f) avisosBanco.push({ texto: 'También pagó por Flow', tono: 'amber', titulo: `El mismo monto entró por Flow el ${dma(f.fecha)}: puede ser un pago doble.` })
      if (fuera.has(empresa)) avisosBanco.push({ texto: 'Cliente de baja', tono: 'amber', titulo: 'Está pagando un cliente que no está en cartera: revisa si vuelve o si hay que devolver.' })
      const suyosPrecios = precios.filter((x) => x.empresa_id === empresa)
      const viejo = suyosPrecios.slice(1).find((x) => Math.abs(x.total - a.abono) <= 1)
      if (suyosPrecios[0] && suyosPrecios[0].total - a.abono > 1 && viejo) {
        avisosBanco.push({ texto: 'Pagó el precio antiguo', tono: 'amber', titulo: `Pagó ${pesos(a.abono)}, como en ${viejo.periodo}; su última factura es de ${pesos(suyosPrecios[0].total)}.` })
      }
    }
    salida.set(a.id, {
      avisosBanco,
      anteriores: otros.sort((x, y) => y.fecha.localeCompare(x.fecha)).slice(0, 4).map((h) => ({ fecha: h.fecha, monto: h.abono, revisado: h.estado !== 'PENDIENTE' })),
    })
  }
  return salida
}
