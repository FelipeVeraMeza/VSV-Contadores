// ============================================================================
// LOS ASIENTOS DEL BANCO · 05-12-2026
// ----------------------------------------------------------------------------
// Nacen APAGADOS (tesoreria_config.asiento_automatico): escriben en los libros
// de la firma y las cuentas las valida el contador antes de encenderlo.
//   Transferencia aprobada  Banco               / Deudores clientes (por RUT)
//   Pago de Flow aprobado   Flow por depositar  / Deudores clientes
//   Depósito de Flow        Banco + comisión + IVA de la comisión / Flow por depositar
//   Egreso clasificado      la cuenta de su categoría / Banco
// La glosa nunca lleva «#» (ver asientosAuxiliares.js).
// ============================================================================
import { crearAsientoAuxiliar, borrarAsientoAuxiliar } from '../../utils/asientosAuxiliares.js'

export const BANCO = '1101-02'
export const CLIENTES = '1104-01'
export const FLOW_POR_DEPOSITAR = '1106-02'
export const ANTICIPOS = '2110-04'
export const COMISIONES = '4201-10'
export const IVA_CREDITO = '1108-02'
export const PROVEEDORES = '2116-01'

// Cómo se encuentra después el asiento de un pago: la marca va en la glosa.
const marca = (origen, id) => `[${origen}:${id}]`

export async function asientoDePago(c, { usuario, origen, id, pago, aplicado, sobra, empresaPropia }) {
  if (!empresaPropia?.id) return null
  const lineas = [{ cuenta: origen === 'flow' ? FLOW_POR_DEPOSITAR : BANCO, debe: Math.round(pago.monto), haber: 0 }]
  for (const a of aplicado) lineas.push({ cuenta: CLIENTES, debe: 0, haber: a.monto })
  // Diferencias de $1 por redondeo del IVA van a la última factura.
  if (sobra > 1) lineas.push({ cuenta: ANTICIPOS, debe: 0, haber: sobra })
  else if (sobra) lineas.at(-1).haber += sobra
  return crearAsientoAuxiliar(c, {
    empId: empresaPropia.id, fecha: pago.fecha, tipo: 'INGRESO', rut: null, lineas,
    glosa: `Cobro ${origen === 'flow' ? 'por Flow' : 'por transferencia'} · factura ${aplicado.map((a) => `N° ${a.folio || 's/folio'}`).join(', ')} ${marca(origen, id)}`,
    usuario: { nombre: usuario?.nombre, usuarioId: usuario?.id },
  })
}

export async function deshacerAsientoDePago(c, origen, id) {
  const { rows } = await c.query(`SELECT id FROM comprobantes WHERE clase = 'auxiliar' AND glosa LIKE '%' || $1`, [marca(origen, id)])
  for (const r of rows) await borrarAsientoAuxiliar(c, r.id)
}

/** El depósito de Flow: entra el neto y la comisión queda como gasto. */
export async function asientoDeDeposito(c, { usuario, movimiento, pagos, empresaPropia }) {
  const suma = (k) => Math.round(pagos.reduce((s, p) => s + (Number(p[k]) || 0), 0))
  const bruto = suma('monto')
  const iva = suma('impuesto')
  const neto = Math.round(movimiento.abono)
  const comision = bruto - neto - iva
  if (!empresaPropia?.id || bruto <= 0 || comision < 0) return null
  return crearAsientoAuxiliar(c, {
    empId: empresaPropia.id, fecha: movimiento.fecha, tipo: 'TRASPASO', rut: null,
    glosa: `Depósito de Flow · ${pagos.length} pago(s) ${marca('banco', movimiento.id)}`,
    lineas: [
      { cuenta: BANCO, debe: neto, haber: 0 },
      ...(comision ? [{ cuenta: COMISIONES, debe: comision, haber: 0 }] : []),
      ...(iva ? [{ cuenta: IVA_CREDITO, debe: iva, haber: 0 }] : []),
      { cuenta: FLOW_POR_DEPOSITAR, debe: 0, haber: bruto },
    ],
    usuario: { nombre: usuario?.nombre, usuarioId: usuario?.id },
  })
}
