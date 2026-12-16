// ============================================================================
// DESPUÉS DEL PAGO · QUÉ SIGUE EN CADA SERVICIO · 16-12-2026
// ----------------------------------------------------------------------------
// Felipe: «un prospecto es cuando manda un mensaje y cuando paga pasa a ser
// cliente, pasa al CRM», y después del pago se le agenda la reunión.
//
// Cuando Flow confirma el pago de una venta del chat (src/services/whatsapp/
// ventaPagada.js), el prospecto pasa a cliente y:
//   · al CLIENTE le llega qué sigue con lo que compró y las horas para la
//     videollamada de inicio (15 minutos);
//   · al EQUIPO le queda una tarea con lo que hay que hacer, servicio por
//     servicio, y una nota en la ficha.
//
// Lo de acá es puro (sin base): los textos por servicio y el mensaje. Lo que se
// le dice al cliente no promete plazos ni costos que el equipo no definió
// (docs/wa-manual-creacion-empresas.md, punto 5).
// ============================================================================

// Los códigos del tarifario (src/services/whatsapp/tarifario.js) por grupo.
const GRUPO = {
  formaliza: 'creacion', creacion_tradicional: 'creacion', giro_extra: 'creacion', firma: 'creacion',
  oficina_virtual: 'oficina_virtual', paquete_oficina_patente: 'oficina_virtual', patente: 'patente',
  rrhh: 'rrhh', marca: 'marca', modificacion_eirl_ltda: 'modificacion', modificacion_spa: 'modificacion',
};
export const grupoDeCodigo = (codigo = '') => GRUPO[codigo]
  || (/^(emprendedor|go|executive)(_\d)?$/.test(codigo) ? 'contabilidad' : 'otro');

// El orden importa: lo primero que se hace va primero (sin empresa no hay
// contabilidad ni patente).
export const QUE_SIGUE = {
  creacion: {
    nombre: 'Creación de empresa',
    cliente: 'Creación de tu empresa: en la reunión revisamos socios, nombre, giro y domicilio. Después preparamos la escritura, te acompañamos a firmarla y hacemos el inicio de actividades para que quedes facturando.',
    equipo: 'Creación: confirmar giros y forma jurídica, escritura y firma, inicio de actividades, habilitar facturación, solicitud de cuenta en 5 bancos e inscripciones (DT, ISL, Registro de Pymes, Mercado Público).',
  },
  oficina_virtual: {
    nombre: 'Oficina virtual',
    cliente: 'Oficina virtual: te mandamos el contrato para firmarlo en línea; firmado, puedes registrar la dirección de Providencia en el SII.',
    equipo: 'Oficina virtual: contrato de 12 meses para firmar, alta en Contratos de oficina virtual y, si tiene paquete, la patente.',
  },
  patente: {
    nombre: 'Patente en Providencia',
    cliente: 'Patente: te pedimos los documentos de la empresa y hacemos el trámite en la Municipalidad de Providencia. El pago municipal de la patente es aparte.',
    equipo: 'Patente: pedir documentos y presentar la solicitud en Providencia; recordarle el pago municipal.',
  },
  contabilidad: {
    nombre: 'Contabilidad mensual',
    cliente: 'Contabilidad: en la reunión vemos tu situación con el SII y cómo nos mandas la información cada mes. Las claves se piden por un canal seguro, nunca por este chat. Desde ahí llevamos tu IVA mensual (F29) y tus libros.',
    equipo: 'Contabilidad: crear la empresa en el CRM con su RUT (botón «Crear empresa» de la ficha), contrato del plan, pedir claves por canal seguro, asignar contador y dejarla en el Cobro del Mes.',
  },
  rrhh: {
    nombre: 'Remuneraciones',
    cliente: 'Remuneraciones: te pedimos los datos de tus trabajadores para los contratos, las liquidaciones y Previred.',
    equipo: 'RRHH: datos de los trabajadores, contratos, liquidaciones del mes y Previred.',
  },
  marca: {
    nombre: 'Registro de marca',
    cliente: 'Marca: revisamos que esté disponible y presentamos la solicitud en INAPI.',
    equipo: 'Marca: búsqueda de disponibilidad y solicitud en INAPI.',
  },
  modificacion: {
    nombre: 'Modificación de sociedad',
    cliente: 'Modificación: revisamos el cambio que necesitas y preparamos la escritura para firmarla.',
    equipo: 'Modificación: definir el cambio, escritura de modificación, firma e inscripción.',
  },
  otro: {
    nombre: 'Servicio',
    cliente: 'En la reunión revisamos contigo lo que contrataste y los siguientes pasos.',
    equipo: 'Revisar qué contrató y coordinar el servicio.',
  },
};
const ORDEN = Object.keys(QUE_SIGUE);

/**
 * Los grupos de lo que se pagó, sin repetir y en el orden en que se hacen.
 * @param items  [{ codigo }] (pago_flow.detalle.items)
 */
export function gruposPagados(items = []) {
  const g = new Set((items || []).map((i) => grupoDeCodigo(String(i?.codigo || '').toLowerCase())));
  if (!g.size) g.add('otro');
  if (g.size > 1) g.delete('otro');
  return ORDEN.filter((k) => g.has(k));
}

const pesos = (n) => `$${Math.round(Number(n) || 0).toLocaleString('es-CL')}`;

/**
 * El mensaje al cliente cuando Flow confirma su pago.
 * @param opciones  [{ dia, hora, etiqueta }] horas para la videollamada de inicio (puede venir vacío)
 */
export function mensajePagoRecibido({ monto, grupos = ['otro'], opciones = [], conQuien = null, duracionMin = 15, enlaceAgendar = null }) {
  const pasos = grupos.map((g) => `• ${QUE_SIGUE[g]?.cliente || QUE_SIGUE.otro.cliente}`);
  const lineas = [
    `¡Recibimos tu pago de ${pesos(monto)}! Gracias, ya eres cliente de Simple Pyme.`,
    '',
    'Lo que sigue:',
    ...pasos,
    '',
  ];
  if (opciones.length) {
    lineas.push(
      `Partimos con una videollamada de inicio de ${duracionMin} minutos${conQuien ? ` con ${conQuien}` : ''}. ¿Te acomoda alguna de estas horas?`,
      ...opciones.map((o) => `- ${o.etiqueta}`),
    );
    if (enlaceAgendar) lineas.push(`Si prefieres otra, elígela acá: ${enlaceAgendar}`);
  } else {
    lineas.push(`Te escribimos para coordinar la videollamada de inicio${enlaceAgendar ? `, o si prefieres elige la hora acá: ${enlaceAgendar}` : '.'}`);
  }
  return lineas.join('\n');
}

/** La nota que queda en la ficha del nuevo cliente: qué compró y qué hay que hacer. */
export function notaClienteNuevo({ monto, asunto, orden, grupos = ['otro'] }) {
  return [
    `💳 Pagó ${pesos(monto)} por Flow${orden ? ` (orden ${orden})` : ''} desde WhatsApp y pasó a cliente.`,
    asunto ? `Compró: ${asunto}` : null,
    '',
    'Qué hay que hacer:',
    ...grupos.map((g) => `• ${QUE_SIGUE[g]?.equipo || QUE_SIGUE.otro.equipo}`),
    '• Aprobar el pago en «Pagos por aprobar» y emitir la factura.',
  ].filter((l) => l !== null).join('\n');
}

/** El motivo corto de la tarea al equipo (va en el título, 200 caracteres). */
export function motivoTareaPago({ monto, grupos = ['otro'] }) {
  const que = grupos.map((g) => QUE_SIGUE[g]?.nombre || 'servicio').join(' + ');
  return `pagó ${pesos(monto)} por Flow y ya es cliente: aprobar el pago, agendar el inicio y empezar ${que}`;
}
