// EL TARIFARIO DEL SERVIDOR · 06-10-2026 (decisión D5 del plan)
//
// El monto de un enlace de pago lo pone el SERVIDOR, no la IA. La IA solo dice
// QUÉ contrató el cliente, con códigos: [[PAGO: débito | formaliza, firma x2]].
// Un modelo liviano sumando o copiando montos se equivoca, y un enlace que cobra
// mal es un cliente molesto o plata que no llega.
//
// Precios del manual de ventas v3.0 (docs/wa-manual-v3.md). La contabilidad se
// lee de `plan_precio_tramo`, la misma tabla que usa el Cobro del Mes. Los
// servicios «desde» (web, auditoría) no tienen precio fijo: no hay enlace
// automático, los cotiza el equipo (caso C28).
import { pool } from '../../database/db.js'

const IVA = 0.19

export const SERVICIOS = {
  formaliza: { nombre: 'Formaliza tu Pyme (creación de empresa)', neto: 100000 },
  giro_extra: { nombre: 'Giro adicional', neto: 30000 },
  creacion_tradicional: { nombre: 'Creación tradicional', neto: 300000 },
  oficina_virtual: { nombre: 'Oficina virtual (12 meses)', neto: 70000 },
  patente: { nombre: 'Tramitación de patente en Providencia', neto: 60000 },
  paquete_oficina_patente: { nombre: 'Paquete oficina virtual + patente', neto: 100000 },
  rrhh: { nombre: 'Recursos Humanos (por trabajador)', neto: 10000 },
  firma: { nombre: 'Firma digital de escritura', neto: 500, sinIva: true },
  marca: { nombre: 'Registro de marca', neto: 199000 },
  modificacion_eirl_ltda: { nombre: 'Modificación de EIRL o Limitada', neto: 70000 },
  modificacion_spa: { nombre: 'Modificación de SpA', neto: 150000 },
}
// La contabilidad: emprendedor, go_1..go_5, executive_1..executive_5 (tramo).
const CONTABLE = /^(emprendedor|go|executive)(?:_(\d))?$/

// SINÓNIMOS · probado contra Gemini el 06-10: escribió «creacion» en vez de
// «formaliza». Se aceptan los nombres evidentes de un mismo servicio; lo que no
// calza con nada sigue sin cotizarse (mejor que cobrar de menos).
const SINONIMOS = {
  creacion: 'formaliza', creacion_empresa: 'formaliza', creacion_de_empresa: 'formaliza', formaliza_tu_pyme: 'formaliza',
  giro: 'giro_extra', giro_adicional: 'giro_extra', giros_extra: 'giro_extra',
  oficina: 'oficina_virtual', domicilio: 'oficina_virtual',
  patente_comercial: 'patente', tramitacion_patente: 'patente',
  paquete: 'paquete_oficina_patente', oficina_patente: 'paquete_oficina_patente', oficina_virtual_patente: 'paquete_oficina_patente',
  firmas: 'firma', firma_digital: 'firma', firma_escritura: 'firma',
  remuneraciones: 'rrhh', recursos_humanos: 'rrhh',
  registro_marca: 'marca', registro_de_marca: 'marca',
  modificacion_eirl: 'modificacion_eirl_ltda', modificacion_ltda: 'modificacion_eirl_ltda', modificacion_limitada: 'modificacion_eirl_ltda',
  plan_emprendedor: 'emprendedor',
}
const normalizar = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[\s-]+/g, '_')

/** Lo que la IA dejó después del «|» en la marca PAGO → [{ codigo, cantidad }]. */
export function itemsDeMarca(marca = '') {
  const despues = String(marca || '').split('|').slice(1).join('|')
  if (!despues.trim()) return []
  return despues.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean).map((s) => {
    const m = s.match(/^(.+?)(?:\s*[x×*]\s*(\d{1,3}))?$/)
    const base = normalizar(m ? m[1].trim() : s)
    const codigo = SINONIMOS[base] || base
    return /^[a-z_0-9]+$/.test(codigo)
      ? { codigo, cantidad: Math.max(1, Number(m?.[2] || 1)) }
      : { codigo: s, cantidad: 1, invalido: true }
  })
}

async function precioContable(organizacionId, plan, tramo) {
  const { rows } = await pool.query(
    `SELECT t.tramo_orden, t.precio_neto::float8 AS neto
       FROM plan p JOIN plan_precio_tramo t ON t.plan_id = p.id AND t.activo
      WHERE upper(p.nombre) = upper($1) AND p.organizacion_id IS NOT DISTINCT FROM $2::uuid
      ORDER BY t.tramo_orden`, [plan, organizacionId || null])
  if (!rows.length) return null
  if (plan === 'emprendedor') return rows[0].neto
  return rows.find((r) => Number(r.tramo_orden) === Number(tramo))?.neto ?? null
}

/**
 * Convierte los códigos en líneas con precio. Si algún código no existe, no se
 * cotiza nada: mejor que el equipo lo vea a que el enlace cobre de menos.
 */
export async function cotizar(items = [], organizacionId = null) {
  if (!items.length) return { ok: false, motivo: 'sin servicios' }
  const lineas = []
  for (const { codigo, cantidad, invalido } of items) {
    if (invalido) return { ok: false, motivo: `código inválido: ${codigo}` }
    let neto = null; let nombre = null; let sinIva = false
    if (SERVICIOS[codigo]) ({ neto, nombre, sinIva = false } = SERVICIOS[codigo])
    else {
      const m = codigo.match(CONTABLE)
      if (m) {
        if (m[1] !== 'emprendedor' && !m[2]) return { ok: false, motivo: `falta el tramo de ${m[1]}` }
        neto = await precioContable(organizacionId, m[1], m[2])
        nombre = m[1] === 'emprendedor' ? 'Contabilidad Emprendedor (primer mes)' : `Contabilidad ${m[1] === 'go' ? 'Go' : 'Executive'} tramo ${m[2]} (primer mes)`
      }
    }
    if (!(neto > 0)) return { ok: false, motivo: `sin precio fijo: ${codigo}` }
    const totalLinea = Math.round(neto * cantidad * (sinIva ? 1 : 1 + IVA))
    lineas.push({ codigo, cantidad, nombre, neto: neto * cantidad, total: totalLinea })
  }
  const total = lineas.reduce((s, l) => s + l.total, 0)
  const neto = lineas.reduce((s, l) => s + l.neto, 0)
  return {
    ok: true, lineas, neto, total,
    asunto: lineas.map((l) => `${l.nombre}${l.cantidad > 1 ? ` x${l.cantidad}` : ''}`).join(' + ').slice(0, 240),
    texto: lineas.map((l) => `${l.nombre}${l.cantidad > 1 ? ` x${l.cantidad}` : ''}: $${l.total.toLocaleString('es-CL')}`).join('\n'),
  }
}

/** Los códigos que la IA puede usar, para las instrucciones. */
export const CODIGOS_PARA_IA = [
  ...Object.keys(SERVICIOS),
  'emprendedor', 'go_1…go_5', 'executive_1…executive_5 (el número es el tramo)',
].join(', ')
