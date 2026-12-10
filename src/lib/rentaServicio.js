// ============================================================================
// OPERACIÓN RENTA COMO SERVICIO · 04-12-2026
// ----------------------------------------------------------------------------
// Las reglas que comparten la pantalla del equipo, la página pública y el
// servidor. Puro, para poder probarlo (qa/casos/renta-servicio.test.mjs).
//
// Decisiones de Felipe (04-12-2026):
//   · el precio varía: se escribe por cliente al mandar el link, NETO; el link
//     cobra neto + IVA y la factura afecta sale por el neto;
//   · sugerido: el precio pactado del año anterior, si lo hay; si no, vacío;
//   · al pagar el link, la factura sale sola y la renta queda contratada;
//   · una externa primero se da de alta (botón del equipo) y después se le
//     manda el link;
//   · recordatorios con un botón, prueba primero; quien envió o pagó sale solo.
// ============================================================================
import { leerMonto, socioUno, validarRenta } from './rentaFormulario.js';

// ---------------------------------------------------------------------------
// EL PRECIO
// ---------------------------------------------------------------------------
// El IVA se calcula IGUAL que el robot de la factura (factura_manual.mjs:
// montoIva = Math.round(neto * 0.19)): si no, el link cobraría un peso distinto
// del total de la factura y la conciliación no calzaría.
export const totalConIva = (neto) => Number(neto) + Math.round(Number(neto) * 0.19);

export const PRECIO_MINIMO = 1000;
export const PRECIO_MAXIMO = 50_000_000;

/** '$80.000', '80000', 80000 → 80000. null si no es un precio neto válido. */
export const leerPrecioNeto = (v) => {
  const n = typeof v === 'number' ? v : leerMonto(v);
  return Number.isInteger(n) && n >= PRECIO_MINIMO && n <= PRECIO_MAXIMO ? n : null;
};

/** El sugerido: el pactado del año anterior. Sin historia, vacío. */
export const precioSugerido = (anterior) => leerPrecioNeto(anterior?.precioNeto ?? anterior?.precio_neto ?? null);

// ---------------------------------------------------------------------------
// EL ESTADO DEL SERVICIO
// ---------------------------------------------------------------------------
export const ESTADO_SERVICIO = {
  por_contratar: { label: 'Por contratar', punto: 'bg-slate-300',   badge: 'bg-white text-slate-600 ring-slate-200' },
  link_enviado:  { label: 'Link enviado',  punto: 'bg-amber-500',   badge: 'bg-amber-50 text-amber-800 ring-amber-200' },
  pagada:        { label: 'Pagada',        punto: 'bg-emerald-600', badge: 'bg-emerald-50 text-emerald-700 ring-emerald-200' },
  contratada:    { label: 'Contratada',    punto: 'bg-emerald-500', badge: 'bg-emerald-50 text-emerald-700 ring-emerald-200' },
  cancelada:     { label: 'Cancelada',     punto: 'bg-slate-300',   badge: 'bg-white text-slate-400 ring-slate-200' },
};

export const VIA_CONTRATO = { lista: 'Lista inicial', manual: 'Marcada a mano', flow: 'Pagó el link' };

/** ¿La renta de ese año ya es nuestra? */
export const servicioContratado = (estado) => estado === 'pagada' || estado === 'contratada';

/**
 * El estado que se muestra: el del contrato del año; si no hay contrato pero
 * la ficha del CRM dice «Contrato renta» (marcado a mano en el CRM), contratada.
 */
export const estadoServicio = ({ estado = null, contratoRentaFicha = false } = {}) =>
  estado || (contratoRentaFicha ? 'contratada' : null);

// A QUIÉN SE LE HACE LA RENTA · 04-12-2026
//   · interna       la renta contratada y es cliente MENSUAL (tiene un plan
//                   mensual vigente). Antes era «en cartera y activa», pero una
//                   externa dada de alta queda activa y sin plan: con la regla
//                   vieja pasaba a «interna». Con los datos del 04-12 las dos
//                   reglas dan las mismas 63.
//   · externa       la renta contratada sin ser cliente mensual;
//   · sin_contrato  todavía no la contrató (por contratar, link enviado) pero
//                   está en el panel: la agregó el equipo o abrió el formulario.
export const grupoServicio = ({ estado, clienteMensual }) => {
  if (!servicioContratado(estado)) return 'sin_contrato';
  return clienteMensual ? 'interna' : 'externa';
};

// ---------------------------------------------------------------------------
// LA FACTURA
// ---------------------------------------------------------------------------
// Sin tildes ni eñes: va al SII tal cual («AÑO» sin eñe se leería «ANO»).
export const glosaRenta = (anioTributario) =>
  `OPERACION RENTA AT ${anioTributario} - EJERCICIO COMERCIAL ${anioTributario - 1}`;

/**
 * Lo que recibe el robot de la factura (el mismo de «Emitir DTE → Factura
 * única»). SIN periodoServicio a propósito: con el mes del servicio, el robot
 * salda el cobro POR_EMITIR del mes que tenga el MISMO monto
 * (cobroDeFactura.js). Si la renta de un cliente mensual costara lo mismo que
 * su mensualidad, la factura de la renta le taparía la mensualidad.
 */
export const datosFacturaRenta = ({ empresaId, organizacionId, rut, razonSocial, correo, anioTributario, neto }) => {
  const [cuerpo, dv] = String(rut || '').replace(/\./g, '').toUpperCase().split('-');
  return {
    empresa_id: empresaId,
    periodoServicio: null,
    mesPago: null,
    razonSocial,
    rutReceptor: cuerpo,
    dvReceptor: dv,
    ciudadEmisor: 'Santiago',
    telefonoEmisor: '56978278733',
    ciudadReceptor: 'Santiago',
    contactoReceptor: correo || '',
    producto: {
      nombre: 'OPERACION RENTA',
      cantidad: '1',
      unidad: '1',
      precio: String(neto),
      descripcion: glosaRenta(anioTributario),
    },
    tipo_documento: '33',
    organizacion_id: organizacionId,
    // Ya está pagada por Flow: el correo de la factura no la cobra.
    pagada: true,
  };
};

// ---------------------------------------------------------------------------
// LO QUE SE LE MANDA AL CLIENTE
// ---------------------------------------------------------------------------
const pesos = (n) => `$${Math.round(Number(n) || 0).toLocaleString('es-CL')}`;

export const mensajeLinkPago = ({ anio, enlace, razonSocial, neto }) => [
  'Hola, ¿cómo estás?',
  `Te enviamos el link para contratar la Operación Renta ${anio - 1}${razonSocial ? ` de ${razonSocial}` : ''}: ${pesos(totalConIva(neto))} (${pesos(neto)} + IVA).`,
  enlace,
  'Al pagar te llega la factura al correo y empezamos con tu declaración.',
  'Equipo Simple Pyme',
].join('\n\n');

// Los dos recordatorios. Quien ya cumplió sale SOLO de la lista.
export const TIPO_RECORDATORIO = {
  formulario: { label: 'Completar el formulario', detalle: 'A quien tiene la renta contratada y todavía no envía el formulario.' },
  pago: { label: 'Pagar el link', detalle: 'A quien se le mandó el link de pago y todavía no paga.' },
};

/**
 * ¿Le toca recordatorio a este cliente? Devuelve null si sí, o el motivo por
 * el que no. `c` es una fila del panel.
 */
export const motivoSinRecordatorio = (c, tipo) => {
  if (!correosDe(c.correo).length) return 'No tiene correo en la ficha';
  if (tipo === 'formulario') {
    if (!servicioContratado(c.servicio)) return 'No tiene la renta contratada';
    if (c.version) return 'Ya envió el formulario';
    return null;
  }
  if (tipo === 'pago') {
    if (servicioContratado(c.servicio)) return 'Ya pagó o está contratada';
    if (c.servicio !== 'link_enviado') return 'No tiene un link de pago enviado';
    if (!c.linkVigente) return 'Su link venció: genera uno nuevo';
    return null;
  }
  return 'Recordatorio desconocido';
};

/** Hasta tres correos de la ficha ('a@x.cl; b@y.cl'). */
export const correosDe = (texto) => String(texto || '').split(/[;,\s]+/)
  .map((c) => c.trim().toLowerCase()).filter((c) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(c)).slice(0, 3);

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

/** El correo del recordatorio, en HTML simple. `enlace` es el del formulario o el de pago. */
export const correoRecordatorio = ({ tipo, anio, razonSocial, enlace, neto = null }) => {
  const renta = `Operación Renta ${anio - 1}`;
  const boton = (texto) => `<p style="margin:20px 0"><a href="${esc(enlace)}" style="background:#199b4d;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:600">${esc(texto)}</a></p>
<p style="font-size:13px;color:#64748b">Si el botón no funciona, copia este link: ${esc(enlace)}</p>`;
  if (tipo === 'pago') {
    return {
      asunto: `${renta} · tu link de pago — ${razonSocial}`,
      cuerpo: `<p>Hola,</p>
<p>Te recordamos que la ${esc(renta)} de <strong>${esc(razonSocial)}</strong> está pendiente de pago${neto ? ` (${esc(pesos(totalConIva(neto)))}, IVA incluido)` : ''}.</p>
${boton('Pagar la Operación Renta')}
<p>Al pagar te llega la factura al correo y empezamos con tu declaración. Si ya pagaste, no consideres este mensaje.</p>`,
    };
  }
  return {
    asunto: `${renta} · completa el formulario — ${razonSocial}`,
    cuerpo: `<p>Hola,</p>
<p>Para preparar la ${esc(renta)} de <strong>${esc(razonSocial)}</strong> necesitamos que completes un formulario con los datos de enero a diciembre de ${anio - 1}. Toma unos 5 minutos.</p>
${boton('Completar el formulario')}
<p>Si tienes dudas, responde este correo.</p>`,
  };
};

// Tope por envío: Resend permite 100 correos al día y el día corta a las 20:00
// de Chile. Un recordatorio no puede comerse el cupo de todo lo demás.
export const MAX_RECORDATORIOS = 60;

// ---------------------------------------------------------------------------
// EXTERNAS · el formulario largo (RUT que no está en el CRM)
// ---------------------------------------------------------------------------
export const TIPOS_CONTABILIDAD = ['Completa', 'Simplificada', 'Sin contabilidad', 'No sé'];
export const REGIMENES = [
  'Pro Pyme General (14 D N°3)',
  'Pro Pyme Transparente (14 D N°8)',
  'Régimen General (14 A)',
  'Renta presunta',
  'No sé',
];

const texto = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** El régimen que contestó la externa, para su ficha al darla de alta. «No sé» o nada → «Por definir». */
export const regimenParaFicha = (r) => (REGIMENES.includes(r) && r !== 'No sé' ? r : 'Por definir');

/** 'AAAA-MM-DD' real, entre 1900 y hoy. */
const fechaValida = (v, hoy) => {
  const t = texto(v, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) return null;
  const d = new Date(`${t}T12:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== t) return null;
  return t >= '1900-01-01' && t <= hoy ? t : null;
};

/**
 * Lo mismo que validarRenta (sin ficha: correo y RUT del representante son
 * obligatorios) más lo que solo se le pregunta a una externa.
 */
export const validarExterna = (entrada = {}, hoy = new Date().toISOString().slice(0, 10)) => {
  const f = entrada && typeof entrada === 'object' ? entrada : {};
  const base = validarRenta(f, { tieneCorreo: false, tieneRutRep: false });
  const e = { ...base.errores };

  const razonSocial = texto(f.razonSocial, 200);
  if (razonSocial.length < 3) e.razonSocial = 'Escribe la razón social de la empresa.';
  const siNo = (campo) => {
    if (typeof f[campo] !== 'boolean') e[campo] = 'Elige una opción.';
    return f[campo] === true;
  };
  const contabilidadSimplePyme = siNo('contabilidadSimplePyme');
  const fechaInicioActividades = fechaValida(f.fechaInicioActividades, hoy);
  if (!fechaInicioActividades) e.fechaInicioActividades = 'Escribe la fecha de inicio de actividades (no puede ser futura).';
  const tipoContabilidad = TIPOS_CONTABILIDAD.includes(f.tipoContabilidad) ? f.tipoContabilidad : null;
  if (!tipoContabilidad) e.tipoContabilidad = 'Elige el tipo de contabilidad.';
  const tieneBalance = siNo('tieneBalance');
  const regimenTributario = REGIMENES.includes(f.regimenTributario) ? f.regimenTributario : null;
  if (!regimenTributario) e.regimenTributario = 'Elige el régimen tributario.';
  const detallePendientes = texto(f.detallePendientes, 2000);

  return {
    errores: e,
    datos: {
      ...base.datos,
      razonSocial, contabilidadSimplePyme, fechaInicioActividades, tipoContabilidad, tieneBalance,
      regimenTributario, detallePendientes,
    },
    claves: base.claves,
  };
};

export const ALTA_EXTERNA = {
  por_dar_de_alta: { label: 'Por dar de alta', badge: 'bg-amber-50 text-amber-800 ring-amber-200' },
  dada_de_alta: { label: 'Dada de alta', badge: 'bg-emerald-50 text-emerald-700 ring-emerald-200' },
  descartada: { label: 'Descartada', badge: 'bg-white text-slate-400 ring-slate-200' },
};

const siNoTexto = (v) => (v ? 'Sí' : 'No');
const estadoClave = (enviada) => (enviada ? 'La envió' : 'Falta');

/**
 * Una fila del Excel de externas, con las columnas de la planilla de Google
 * Forms de las externas. Las claves NUNCA van: solo si las envió.
 */
export const filaExcelExterna = (r, maxSocios = 4) => {
  const d = r.datos || {};
  const env = d.clavesEnviadas || [];
  const socios = d.socios || [];
  const fila = {
    'Marca Temporal (Día y Hora)': r.createdAt ? new Date(r.createdAt).toLocaleString('es-CL', { timeZone: 'America/Santiago' }) : '',
    'Período / Año Tributario': `${r.anio - 1} (AT ${r.anio})`,
    'RUT Empresa': r.rut || '',
    'Razón Social': r.razonSocial || d.razonSocial || '',
    'Clave SII Empresa': estadoClave(env.includes('empresa')),
    'Correo Electrónico': d.correo || '',
    '¿Contabilidad con Simple Pyme?': siNoTexto(d.contabilidadSimplePyme),
    'Fecha Inicio Actividades': d.fechaInicioActividades || '',
    'Tipo de Contabilidad': d.tipoContabilidad || '',
    '¿Tiene Balance?': siNoTexto(d.tieneBalance),
    'Régimen Tributario': d.regimenTributario || '',
    'Cantidad de Socios': d.cantidadSocios ?? '',
    'RUT Representante Legal': d.rutRepresentante || '',
    'Clave SII Representante Legal': estadoClave(env.includes('representante')),
    '¿Rep. Legal es Socio?': siNoTexto(d.repEsSocio !== false),
  };
  const uno = socioUno(d);
  fila['RUT y Clave SII Socio 1'] = !socios.length ? ''
    : uno.esRepresentante ? `${uno.rut} · la del representante` : `${uno.rut} · clave: ${estadoClave(env.includes('socio1'))}`;
  for (let i = 2; i <= maxSocios; i++) {
    const s = socios[i - 1];
    fila[`RUT y Clave SII Socio ${i}`] = s ? `${s.rut || ''} · clave: ${estadoClave(env.includes(`socio${i}`))}` : '';
  }
  Object.assign(fila, {
    '¿Participación en otras empresas?': siNoTexto(d.participaOtras),
    '¿Socios tienen otros ingresos?': siNoTexto(d.otrosIngresos),
    'Detalle Socio(s) y Monto Otros Ingresos Anual': d.detalleOtrosIngresos || '',
    'Detalle Pendientes, Convenios o Multas SII': d.detallePendientes || '',
    'Cantidad de Trabajadores': d.trabajadores ?? '',
    'Total Pagado Remuneraciones ($)': d.remuneraciones ?? 0,
    'Total Pagado Arriendo ($)': d.arriendo ?? 0,
    'ROL Propiedad': d.rolPropiedad || '',
    'RUT Propietario': d.rutPropietario || '',
    'Gastos No Facturados ($)': d.gastosNoFacturados ?? 0,
  });
  for (let i = 1; i <= maxSocios; i++) fila[`Total Retiros Socio ${i} ($)`] = socios[i - 1] ? socios[i - 1].retiros : '';
  fila['Envío N°'] = r.version;
  fila['Alta en el CRM'] = ALTA_EXTERNA[r.altaEstado]?.label || '';
  return fila;
};
