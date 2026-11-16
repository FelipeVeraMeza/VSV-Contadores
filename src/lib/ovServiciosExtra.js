// OFICINA VIRTUAL · SERVICIOS EXTRA («PERSONALIZA TU CONTRATACIÓN») · 12-11-2026
// ----------------------------------------------------------------------------
// Al contratar la oficina virtual, el cliente puede marcar otros servicios:
// creación de empresa, contabilidad, página web y registro de marca (maqueta de
// Matías, 12-11-2026).
//
// SE COTIZAN, NO SE COBRAN EN EL PAGO DE FLOW. Casi todos los precios son
// «desde», el registro de marca está «sujeto a evaluación» y la contabilidad es
// mensual con contrato aparte. Lo que se paga en línea es solo la oficina
// virtual; lo marcado acá llega al equipo como una tarea para cotizar.
// Falta (Matías, 12-11-2026): filtrar por giro lo que no se puede hacer con
// oficina virtual (una maestranza, por ejemplo). Primera versión.
//
// Archivo puro: lo usan la pantalla y el servidor (que valida contra esta lista).
// ============================================================================
import { pesos } from './ovSolicitud.js';

export const SERVICIOS_EXTRA = [
  {
    id: 'creacion', nombre: 'Creación de empresa', icono: 'rocket',
    descripcion: 'Constitución, tramitación en el SII y cuenta bancaria.',
    precio: 60000, desde: false,
    opciones: [],
  },
  {
    id: 'contabilidad', nombre: 'Contabilidad mensual', icono: 'calculator',
    descripcion: 'Planes según el tamaño y movimiento de tu empresa.',
    precio: 10000, desde: true, mensual: true,
    nota: 'Las contabilidades fluctúan según el nivel de facturación de la empresa y se formalizan mediante contrato de servicio.',
    opciones: [
      { id: 'emprendedor', nombre: 'Plan Emprendedor', precio: 10000, desde: false, mensual: true,
        detalle: ['Para empresas sin movimiento.'] },
      { id: 'go', nombre: 'Plan GO', precio: 30000, desde: true, mensual: true,
        detalle: ['Contabilización de compras', 'Contabilización de ventas', 'Declaración mensual de impuesto F29'],
        aviso: 'Sin consulta ni asesoría.' },
      { id: 'executive', nombre: 'Plan Executive', precio: 50000, desde: true, mensual: true, recomendado: true,
        destacado: 'Reunión mensual con el contador',
        detalle: ['Incluye todo lo del plan GO', 'Balance anual', 'Tres prebalances durante el año', 'Ajustes contables',
          'Conciliación bancaria', 'Registro de gastos no facturables'] },
    ],
  },
  {
    id: 'web', nombre: 'Página web', icono: 'monitor',
    descripcion: 'Presencia profesional en internet con servidores propios.',
    precio: 60000, desde: true,
    nota: 'Todas las opciones pueden alojarse en servidores propios.',
    opciones: [
      { id: 'landing', nombre: 'Landing page', precio: 60000, desde: true, plazo: '2 días', detalle: ['Una sola plana'] },
      { id: 'empresarial', nombre: 'Página web empresarial', precio: 150000, desde: true, plazo: '5 días',
        detalle: ['Hasta 5 secciones', 'Incluye botón de WhatsApp'] },
      { id: 'ecommerce', nombre: 'E-commerce', precio: 250000, desde: true, detalle: ['Pasarela de pago', 'Hasta 50 productos'] },
    ],
  },
  // TRAMITACIÓN DE PATENTE (16-11-2026): quien la marca recibe el contrato
  // «con poder» (mandato para tramitarla en la Municipalidad de Providencia).
  // Precio del manual de ventas ($60.000 + IVA, gestión); se cotiza aparte.
  {
    id: 'patente', nombre: 'Tramitación de patente municipal', icono: 'landmark',
    descripcion: 'Solicitamos tu patente en la Municipalidad de Providencia. Tu contrato incluye el poder para hacer el trámite.',
    precio: 60000, desde: false,
    nota: 'No incluye el pago municipal de la patente ni la resolución sanitaria. La aprobación depende del municipio.',
    opciones: [],
  },
  {
    id: 'marca', nombre: 'Registro de marca', icono: 'registered',
    descripcion: 'Registro en INAPI para 1 clase.',
    precio: 150000, desde: true,
    nota: 'Clase adicional: $100.000 + IVA. Incluye estudio de evaluación de marca. Sujeto a evaluación.',
    opciones: [],
  },
];

const porId = (lista, id) => lista.find((x) => x.id === id) || null;

/**
 * Lo que manda el navegador → la lista limpia [{ servicio, opcion }].
 * Un servicio con opciones necesita una opción válida; lo desconocido se ignora.
 * Como máximo uno por servicio.
 */
export function validarExtras(entrada) {
  if (!Array.isArray(entrada)) return [];
  const salida = [];
  for (const x of entrada.slice(0, 10)) {
    const servicio = porId(SERVICIOS_EXTRA, String(x?.servicio ?? x ?? ''));
    if (!servicio || salida.some((y) => y.servicio === servicio.id)) continue;
    if (servicio.opciones.length) {
      const opcion = porId(servicio.opciones, String(x?.opcion ?? ''));
      if (!opcion) continue;
      salida.push({ servicio: servicio.id, opcion: opcion.id });
    } else {
      salida.push({ servicio: servicio.id, opcion: null });
    }
  }
  return salida;
}

/** «$60.000 + IVA», «desde $30.000 + IVA al mes». */
export function precioExtra(x) {
  return `${x.desde ? 'desde ' : ''}${pesos(x.precio)} + IVA${x.mensual ? ' al mes' : ''}`;
}

/** Una línea por servicio pedido: «Contabilidad mensual · Plan GO (desde $30.000 + IVA al mes)». */
export function textoExtras(extras = []) {
  return validarExtras(extras).map(({ servicio, opcion }) => {
    const s = porId(SERVICIOS_EXTRA, servicio);
    const o = opcion ? porId(s.opciones, opcion) : null;
    return `${s.nombre}${o ? ` · ${o.nombre}` : ''} (${precioExtra(o || s)})`;
  });
}
