// EL MECANISMO DE CIERRE · 06-10-2026
//
// Definido por Mati (comentario de las 20:43 en «IA WHATSAPP · Operaciones»):
//   1. se pregunta si quiere contratar
//   2. si dice que sí, con qué medio quiere pagar: débito, crédito o transferencia
//      → débito o crédito: el enlace de Flow; transferencia: la cuenta BCI
//   3. se pide el comprobante y se verifica (por ahora a mano)
//   4. verificado el pago, se hace el ticket
//   5. si no quiere contratar, el prospecto pasa a inactivo
//   6. si no responde, sigue la prospección (el seguimiento que deja [[COTIZADO]])
//
// LOS DATOS DE PAGO NO LOS ESCRIBE EL MODELO. Un número de cuenta o un enlace
// con un carácter cambiado manda la plata a otro lado, y un modelo liviano
// copiando textos largos se equivoca. El modelo solo marca [[PAGO: medio]] y el
// bot envía ESTE texto, exacto.
export const ENLACE_FLOW = 'https://www.flow.cl/btn.php?token=xe78c9acb73c3eff5e917d5c932a4a2f7f971abe'

const PIDE_COMPROBANTE = 'Cuando pagues, mándame por acá el comprobante y, para la factura, tu nombre completo, RUT y correo.'

// EL MONTO VA EN EL MENSAJE · 06-10-2026
// El enlace de Flow es UNO para todos los servicios y el cliente escribe el
// monto (confirmado por Felipe). Así que el mensaje dice cuánto pagar: se toma
// del total que el bot acaba de decir («Perfecto, son $83.300 en total»). Si no
// se encuentra un total claro, el mensaje no inventa uno.
export function montoDe(texto = '') {
  const t = String(texto)
  const conTotal = [...t.matchAll(/\$\s?(\d{1,3}(?:\.\d{3})+)(?=[^$]{0,25}\btotal\b)/gi)]
  if (conTotal.length) return `$${conTotal.at(-1)[1]}`
  const todos = [...t.matchAll(/\$\s?(\d{1,3}(?:\.\d{3})+)/g)]
  return todos.length === 1 ? `$${todos[0][1]}` : null
}

export function datosDePago(medio, monto = null) {
  if (medio === 'tarjeta') {
    return [
      'Puedes pagar con débito o crédito en este enlace:',
      ENLACE_FLOW,
      monto ? `Al pagar, ingresa el monto: ${monto}.` : 'Al pagar, ingresa el monto total que te indiqué.',
      '',
      PIDE_COMPROBANTE,
    ].join('\n')
  }
  if (medio === 'transferencia') {
    return [
      'Estos son los datos para la transferencia:',
      'VOLLAIRE & OLIVOS SIMPLE PYME LTDA',
      'Banco BCI · Cuenta corriente',
      'RUT 78.306.207-0',
      'N° de cuenta 70809538',
      'Correo: matias.olivos@vsvconsultores.com',
      ...(monto ? [`Monto a transferir: ${monto}`] : []),
      '',
      PIDE_COMPROBANTE,
    ].join('\n')
  }
  return null
}

export const DATOS_DE_PAGO = {
  tarjeta: datosDePago('tarjeta'),
  transferencia: datosDePago('transferencia'),
}

// Lo que identifica, en el chat, que ya se mandaron los datos de ESE medio. El
// enlace personalizado de Flow (06-10-2026) es flow.cl/app/web/pay.php.
export const HUELLA_DEL_MEDIO = {
  tarjeta: ['flow.cl/btn.php', 'flow.cl/app/web/pay.php'],
  transferencia: ['N° de cuenta 70809538'],
}

// EL ENLACE PERSONALIZADO · 06-10-2026
// Con los servicios que marcó la IA, el servidor calcula el total (tarifario.js)
// y crea en Flow un enlace con ESE monto: el cliente no escribe nada y el pago
// llega a «Pagos por aprobar» ligado a la conversación.
export const PIDE_CORREO = 'Para generarte el enlace de pago necesito tu correo: ahí te llega el comprobante de Flow. ¿Me lo escribes?'

export function mensajeEnlace(enlace, cotizacion) {
  return [
    `Este es tu enlace de pago (débito o crédito) por $${Math.round(cotizacion.total).toLocaleString('es-CL')}:`,
    enlace,
    '',
    'Incluye:',
    cotizacion.texto,
    '',
    'Si algo no calza, avísame antes de pagar. Cuando pagues, Flow nos avisa solo y te confirmo por acá.',
  ].join('\n')
}

// Lo que dice el cliente → qué datos se le mandan. Débito y crédito van por el
// mismo enlace. Si nombra los dos caminos («débito o transferencia») no es una
// elección: null, y no se manda nada.
export function medioDePago(texto = '') {
  const t = String(texto).toLowerCase()
  const transferencia = /transfer/.test(t)
  const tarjeta = /d[eé]bito|cr[eé]dito|tarjeta|flow|webpay/.test(t)
  if (transferencia === tarjeta) return null
  return transferencia ? 'transferencia' : 'tarjeta'
}

// QUIÉN DECIDE EL MEDIO: EL CLIENTE, NO EL MODELO · 06-10-2026
// Probado contra Gemini: al PREGUNTAR el medio, el modelo dejó
// «[[PAGO: débito | crédito | transferencia]]» copiando la plantilla, y la
// cuenta habría salido antes de que el cliente eligiera. Por eso los datos
// salen solo si el modelo marcó [[PAGO]] Y el mensaje del cliente nombra un
// medio, y se usa el medio que dijo el cliente.
export function medioElegido({ marca = null, mensajeCliente = '' } = {}) {
  if (!marca) return null
  return medioDePago(mensajeCliente)
}

// Para saber si en un chat ya se mandaron los datos de pago (y entonces una
// foto o un PDF que llega es, casi seguro, el comprobante).
export const HUELLAS_DE_PAGO = Object.values(HUELLA_DEL_MEDIO).flat()

export const COMPROBANTE_RECIBIDO = 'Recibido, gracias. Verificamos el pago y te confirmamos por acá.'
