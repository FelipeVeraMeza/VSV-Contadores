// LAS GRÁFICAS DE APOYO · 06-10-2026
//
// Pedido de Mati (comentario del 06-10 en «IA WHATSAPP · Operaciones»): que la
// conversación venga acompañada de la gráfica del servicio, para que se vea bien
// qué incluye.
//
// Solo están las que el manual v3.0 (cap. 27) deja enviar. Quedan FUERA a
// propósito, aunque existan: patente (anuncia Las Condes y Vitacura), marca
// (dice $199.990), la tabla de valores (trae Full Emprendedor y Advance) y Go
// (dice simplepyme.com; hay que confirmar el dominio). Cuando Simple Pyme las
// corrija, se agregan acá con su archivo.
//
// Los PNG de graficas/ son recortes de las láminas pegadas el 06-10 (~400 px).
// Para mejorar la calidad basta reemplazar el archivo por el original con el
// mismo nombre.
//
// QUIÉN DECIDE CUÁNDO SE ENVÍA: el código, no el modelo. Con marcas el modelo
// liviano falla (no dejó FICHA nunca, ni PASAR en 3 de 3 reuniones), así que la
// gráfica sale cuando la respuesta da un precio ([[COTIZADO]]) de un servicio
// que tiene lámina, y una sola vez por chat (lo controla el bot).
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const CARPETA = path.join(path.dirname(fileURLToPath(import.meta.url)), 'graficas')

export const GRAFICAS = {
  'formaliza-tu-pyme': 'Formaliza tu Pyme',
  'oficina-virtual': 'Oficina virtual',
  'oficina-virtual-patente': 'Oficina virtual + patente comercial',
  'contabilidad-emprendedor': 'Plan Emprendedor',
  'contabilidad-executive': 'Contabilidad Executive',
  'recursos-humanos': 'Recursos Humanos',
  'auditoria-contable': 'Auditoría contable',
  'modificacion-eirl-ltda': 'Modificación de EIRL y Limitada',
}

/**
 * Qué gráficas acompañan a una respuesta. Pura, para probarla sin WhatsApp.
 * Mira el texto que se le envió al cliente y los servicios marcados; solo si
 * se dio un precio. Como mucho dos: una creación con oficina y patente lleva la
 * de Formaliza y la del paquete; más que eso ya es mandar el catálogo.
 */
export function graficasPara({ texto = '', servicios = [], cotizado = false } = {}) {
  if (!cotizado) return []
  const t = `${servicios.join(' ')} ${texto}`.toLowerCase()
  const out = []
  if (/creaci[oó]n de (tu |la )?empresa|crear (tu |la )?empresa|formaliza/.test(t)) out.push('formaliza-tu-pyme')
  if (/oficina virtual/.test(t)) out.push(/patente/.test(t) ? 'oficina-virtual-patente' : 'oficina-virtual')
  // Contabilidad: la lámina del plan que se propuso. Si la respuesta nombra Go
  // (que no tiene lámina aprobada) junto a otro plan, no se adivina cuál es.
  const go = /\bgo\b/.test(t)
  if (/executive/.test(t) && !go) out.push('contabilidad-executive')
  else if (/emprendedor/.test(t) && !go && !/full emprendedor/.test(t)) out.push('contabilidad-emprendedor')
  if (/remuneraciones|recursos humanos|\brrhh\b/.test(t)) out.push('recursos-humanos')
  if (/auditor[ií]a/.test(t)) out.push('auditoria-contable')
  if (/modificaci[oó]n/.test(t) && /\beirl\b|limitada|\bltda\b/.test(t) && !/\bspa\b/.test(t)) out.push('modificacion-eirl-ltda')
  return out.slice(0, 2)
}

// ¿La respuesta da un precio? «$100.000», «$ 35.700». Un monto con separador de
// miles: «$500» por firma no basta para mandar una lámina.
export const dioPrecio = (texto = '') => /\$\s?\d{1,3}(\.\d{3})+/.test(String(texto))

export const leerGrafica = (clave) => readFile(path.join(CARPETA, `${clave}.png`))

// Lo que queda escrito en el chat del panel. Con este texto exacto el bot sabe
// si ya la mandó en esta conversación.
export const cuerpoDeGrafica = (clave) => `[Gráfica: ${GRAFICAS[clave]}]`
