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
// LA LISTA DE PRECIOS · 10-12-2026
// ---------------------------------------------------------------------------
// Cada cliente tiene un precio BASE (el de diciembre). Mientras más tarde paga,
// más caro: cada mes vale 1,5 veces el anterior, hasta mayo.
//   AT 2027 · hasta dic 2026: base · ene ×1,5 · feb ×2,25 · mar ×3,375 ·
//   abr ×5,0625 · may 2027 en adelante ×7,59375. Redondeo al peso (la lista de
//   Felipe: $50.000 → $379.688).
// El mes es el del PAGO (hora Chile). Un link vale el precio del mes en que se
// creó y vence al terminar ese mes.
export const ALZA_MENSUAL_RENTA = 1.5;
export const MESES_DE_ALZA = 5;
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

/** 'YYYY-MM-DD' o Date (se lee en hora Chile) → { y, m } con m = 1..12. */
const anioMes = (fecha = new Date()) => {
  const s = typeof fecha === 'string' ? fecha : new Date(fecha).toLocaleDateString('sv-SE', { timeZone: 'America/Santiago' });
  const [y, m] = s.split('-').map(Number);
  return { y, m };
};

/** Cuántas alzas lleva el precio en esa fecha: 0 (hasta diciembre) … 5 (mayo en adelante). */
export const alzasRenta = (fecha, anioTributario) => {
  const { y, m } = anioMes(fecha);
  const anio = Number(anioTributario);
  if (y < anio) return 0;
  if (y > anio) return MESES_DE_ALZA;
  return Math.min(m, MESES_DE_ALZA);
};

/** El precio neto que corresponde pagando en esa fecha. null sin base. */
export const precioRentaDelMes = (base, fecha, anioTributario) => {
  const b = leerPrecioNeto(base);
  return b ? Math.round(b * ALZA_MENSUAL_RENTA ** alzasRenta(fecha, anioTributario)) : null;
};

/** La tabla completa, para mostrarla: [{ mes: 'diciembre 2026', neto }, …, { mes: 'mayo 2027 en adelante', neto }]. */
export const tablaPreciosRenta = (base, anioTributario) => {
  const b = leerPrecioNeto(base);
  if (!b) return [];
  const anio = Number(anioTributario);
  return Array.from({ length: MESES_DE_ALZA + 1 }, (_, k) => ({
    k,
    mes: k === 0 ? `diciembre ${anio - 1}` : `${MESES[k - 1]} ${anio}${k === MESES_DE_ALZA ? ' en adelante' : ''}`,
    neto: Math.round(b * ALZA_MENSUAL_RENTA ** k),
  }));
};

/**
 * Hasta cuándo vale el precio de esa fecha: el último día del mes (o null si
 * ya no sube más). Con el precio que viene después.
 */
export const proximaAlzaRenta = (base, fecha, anioTributario) => {
  const b = leerPrecioNeto(base);
  const k = alzasRenta(fecha, anioTributario);
  if (!b || k >= MESES_DE_ALZA) return null;
  const { y, m } = anioMes(fecha);
  // Antes de diciembre el precio base vale hasta el 31 de diciembre.
  const [yy, mm] = Number(y) < Number(anioTributario) ? [Number(anioTributario) - 1, 12] : [y, m];
  const ultimo = new Date(Date.UTC(yy, mm, 0)).getUTCDate();
  return {
    hasta: `${yy}-${String(mm).padStart(2, '0')}-${String(ultimo).padStart(2, '0')}`,
    hastaTexto: `${ultimo} de ${MESES[mm - 1]}`,
    desdeTexto: `1 de ${MESES[mm % 12]}`,
    siguiente: Math.round(b * ALZA_MENSUAL_RENTA ** (k + 1)),
  };
};

/**
 * Cuántos segundos vive el link creado `ahora`: hasta el fin del mes del
 * precio (medianoche de Chile, con holgura de horario de verano), mínimo un
 * día. null = sin lista o ya en el último precio: la vigencia normal.
 */
export const segundosLinkRenta = (base, ahora, anioTributario) => {
  const alza = proximaAlzaRenta(base, ahora, anioTributario);
  if (!alza) return null;
  const fin = new Date(`${alza.hasta}T23:59:59-04:00`).getTime();
  return Math.max(86_400, Math.round((fin - new Date(ahora).getTime()) / 1000));
};

/**
 * Un externo (sin plan mensual de contabilidad) parte en $100.000 neto, con la
 * misma alza mensual (pedido de Felipe, 10-12-2026). Si tiene su precio en la
 * lista, manda la lista.
 */
export const PRECIO_BASE_EXTERNA = 100_000;
export const precioBaseRenta = ({ precioBase = null, clienteMensual = true } = {}) =>
  leerPrecioNeto(precioBase) ?? (clienteMensual ? null : PRECIO_BASE_EXTERNA);

/**
 * El precio para el link de hoy: el de la lista si la hay (al mes de hoy); si
 * no, el pactado de este año o el del año anterior.
 */
export const precioRentaSugerido = ({ precioBase = null, precioNeto = null, anterior = null, fecha = new Date(), anioTributario }) =>
  precioRentaDelMes(precioBase, fecha, anioTributario) ?? precioSugerido({ precioNeto: precioNeto ?? anterior });

/**
 * EL PRECIO AL RENOVAR EL LINK · 21-12-2026. Flow anula links antes de su
 * vencimiento (Constructora AJV, link del 10-12 muerto el 21-12). Cuando hay
 * que crear otro (el cliente lo abre, o se le reenvía en bloque):
 *   · si el link anterior era el de la LISTA de su mes, el de la lista de hoy
 *     (en diciembre, el mismo; en enero ya sube, como dice el correo);
 *   · si era un precio escrito a mano (un descuento), ese mismo precio;
 *   · sin link anterior, el de la lista de hoy.
 * null si no hay con qué.
 */
export const netoParaRenovar = ({ base = null, precioNeto = null, linkEnviadoAt = null, ahora = new Date(), anioTributario }) => {
  const b = leerPrecioNeto(base);
  const n = leerPrecioNeto(precioNeto);
  const eraDeLista = b && (!n || (linkEnviadoAt && precioRentaDelMes(b, linkEnviadoAt, anioTributario) === n));
  return eraDeLista ? precioRentaDelMes(b, ahora, anioTributario) : n;
};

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

/** «Este valor es hasta el 31 de diciembre; desde el 1 de enero sube a $89.250 con IVA.» */
export const textoAlzaRenta = (alza) => (alza
  ? `Este valor es hasta el ${alza.hastaTexto}; desde el ${alza.desdeTexto || 'mes siguiente'} sube a ${pesos(totalConIva(alza.siguiente))} (${pesos(alza.siguiente)} + IVA).`
  : null);

export const mensajeLinkPago = ({ anio, enlace, razonSocial, neto, alza = null }) => [
  'Hola, ¿cómo estás?',
  `Te enviamos el link para contratar la Operación Renta ${anio - 1}${razonSocial ? ` de ${razonSocial}` : ''}: ${pesos(totalConIva(neto))} (${pesos(neto)} + IVA).`,
  enlace,
  textoAlzaRenta(alza),
  'Al pagar te llega la factura al correo y empezamos con tu declaración.',
  'Equipo Simple Pyme',
].filter(Boolean).join('\n\n');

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

/**
 * Links de pago EN BLOQUE (10-12-2026): a quién de los seleccionados se le
 * puede mandar el link con el precio de lista del mes. null = sí.
 * Acepta la fila del panel en snake_case (servidor) o camelCase (pantalla).
 */
export const MAX_LINKS_BLOQUE = 100;
// REENVÍO · 21-12-2026: a quien ya se le mandó el link también se le puede
// mandar otra vez (Flow anuló links antes de tiempo). El reenvío revisa en
// Flow: si el link sigue vivo lo reutiliza, si murió crea otro. Solo se salta
// a quien lo recibió hace poco, para no mandarle dos correos el mismo día.
export const HORAS_SIN_REENVIO = 12;
export const motivoSinLinkBloque = (c, { anioTributario, fecha = new Date() } = {}) => {
  if (servicioContratado(c.servicio)) return 'Ya pagó o está contratada';
  if (!correosDe(c.correo).length) return 'No tiene correo en la ficha';
  if (c.servicio === 'link_enviado') {
    const enviado = c.linkEnviadoAt ?? c.link_enviado_at;
    if (enviado && new Date(fecha).getTime() - new Date(enviado).getTime() < HORAS_SIN_REENVIO * 3600_000) {
      return `Le llegó el link hace menos de ${HORAS_SIN_REENVIO} horas`;
    }
    if (!netoBloque(c, { anioTributario, fecha })) return 'Sin precio: mándale el link desde su ficha';
    return null;
  }
  if (!precioRentaDelMes(c.precioBase ?? c.precio_base, fecha, anioTributario)) return 'Sin precio de lista: mándale el link desde su ficha';
  return null;
};

/** El precio neto con que sale el link en bloque: el de la lista del mes, o el de la renovación si ya tenía link. */
export const netoBloque = (c, { anioTributario, fecha = new Date() } = {}) => (c.servicio === 'link_enviado'
  ? netoParaRenovar({
    base: c.precioBase ?? c.precio_base, precioNeto: c.precioNeto ?? c.precio_neto,
    linkEnviadoAt: c.linkEnviadoAt ?? c.link_enviado_at, ahora: fecha, anioTributario,
  })
  : precioRentaDelMes(c.precioBase ?? c.precio_base, fecha, anioTributario));

/** Hasta tres correos de la ficha ('a@x.cl; b@y.cl'). */
export const correosDe = (texto) => String(texto || '').split(/[;,\s]+/)
  .map((c) => c.trim().toLowerCase()).filter((c) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(c)).slice(0, 3);

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

/** El correo del recordatorio, en HTML simple. `enlace` es el del formulario o el de pago. */
export const correoRecordatorio = ({ tipo, anio, razonSocial, enlace, neto = null, clave = null }) => {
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
${bloqueClave(clave)}
<p>Si tienes dudas, responde este correo.</p>`,
  };
};

// Tope por envío: Resend permite 100 correos al día y el día corta a las 20:00
// de Chile. Un recordatorio no puede comerse el cupo de todo lo demás.
export const MAX_RECORDATORIOS = 60;

// ---------------------------------------------------------------------------
// EL FLUJO POR CORREO · 10-12-2026 (pedido de Felipe por WhatsApp)
// ---------------------------------------------------------------------------
//   1. Al crear el link de pago, el link le llega al cliente por correo.
//   2. Al pagar: queda contratada, la factura le llega del SII (la manda el
//      robot) y le llega OTRO correo con el link del formulario y el de la
//      reunión. Lo mismo al registrar un pago por transferencia.
//   3. Si en una semana no envía el formulario, se le insiste: cada 7 días,
//      como mucho 3 veces. Solo a quien recibió la bienvenida (no a la lista
//      vieja) y solo con RENTA_INSISTIR_AUTOMATICO=1.
// Las marcas van al inicio del texto del historial (renta_evento): así se sabe
// a quién ya se le mandó, sin columnas nuevas.
export const MARCA_BIENVENIDA = 'Correo de bienvenida';

// LA CLAVE DE ACCESO DEL CLIENTE · 10-12-2026 (pedido de Felipe): al pagar le
// llega en el correo; el link entra directo y, si se sale, vuelve con su RUT y
// esta clave. 8 letras y números sin los que se confunden (0/O, 1/I/L).
export const ALFABETO_CLAVE = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const leerClaveAcceso = (v) => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 16);
export const claveLegible = (c) => { const x = leerClaveAcceso(c); return x.length === 8 ? `${x.slice(0, 4)}-${x.slice(4)}` : x; };
const bloqueClave = (clave) => (clave
  ? `<p style="background:#f8fafc;border-radius:8px;padding:10px 14px">Tu clave de acceso: <strong style="font-size:17px;letter-spacing:2px">${esc(claveLegible(clave))}</strong><br><span style="font-size:13px;color:#64748b">El botón entra directo. Si te sales, vuelve a entrar con el RUT de tu empresa y esta clave. Guárdala y no la compartas.</span></p>`
  : '');
export const MARCA_INSISTENCIA = 'Insistencia automática';
export const INSISTENCIA = { dias: 7, maximo: 3, porCorrida: 30 };

const DIA_MS = 24 * 3600_000;

const envolver = (html) => `<div style="font-family:system-ui,-apple-system,'Segoe UI',Arial,sans-serif;font-size:15px;line-height:1.6;color:#1f2937;max-width:560px">
${html}
<p style="font-size:13px;color:#64748b">Equipo Simple Pyme</p>
</div>`;
const botonCorreo = (enlace, texto) => `<p style="margin:20px 0"><a href="${esc(enlace)}" style="background:#199b4d;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:600">${esc(texto)}</a></p>
<p style="font-size:13px;color:#64748b">Si el botón no funciona, copia este link: ${esc(enlace)}</p>`;

/** 1 · El link de pago, la primera vez. */
/**
 * Descuento del cliente con precio de lista frente al precio del externo
 * ($100.000): 50.000 → 50 %, 70.000 → 30 %. Sin lista, o desde $100.000: null.
 */
export const descuentoRenta = ({ precioBase = null, deLista = false } = {}) => {
  const b = leerPrecioNeto(precioBase);
  if (!deLista || !b || b >= PRECIO_BASE_EXTERNA) return null;
  return Math.round((1 - b / PRECIO_BASE_EXTERNA) * 100);
};

/**
 * 1 · El link de pago CON la lista de precios: el texto que aprobó Felipe
 * (10-12-2026). Va cuando el link lleva el precio de lista del mes; con otro
 * precio (un descuento a mano) sale el correo corto de siempre.
 */
const correoCampanaRenta = ({ anio, enlace, neto, base, deLista, ahora }) => {
  const k = alzasRenta(ahora, anio);
  const alza = proximaAlzaRenta(base, ahora, anio);
  const descuento = descuentoRenta({ precioBase: base, deLista });
  const siguienteMes = alza ? alza.desdeTexto.replace(/^1 de /, '') : null;
  const intro = k === 0
    ? `Diciembre es el mes en que podemos darte el mejor servicio: todavía alcanzamos a tener una reunión de planificación, estimar el impuesto que te tocaría pagar y optimizarlo para que no pagues de más. Hoy aún hay margen de acción; si esperas hasta marzo o abril, algunas de esas opciones dejan de estar disponibles.`
    : `Mientras antes contrates, mejor servicio podemos darte: alcanzamos a tener una reunión de planificación, estimar el impuesto que te tocaría pagar y optimizarlo para que no pagues de más. Si esperas, algunas de esas opciones dejan de estar disponibles.`;
  const precio = `<strong>${esc(pesos(neto))} + IVA (${esc(pesos(totalConIva(neto)))} en total)</strong>`;
  const frase = `${descuento ? `Por tu plan contable tienes un ${descuento}&nbsp;% de descuento: ` : ''}${
    alza ? `${descuento ? 'h' : 'H'}asta el ${esc(alza.hastaTexto)} pagas ${precio}.` : `${descuento ? 'p' : 'P'}agas ${precio}.`}`;
  const celda = (hoy, pasado) => `padding:6px 12px;border-bottom:1px solid #e5e7eb;${
    hoy ? 'font-weight:600;color:#166534;background:#f0fdf4;' : pasado ? 'color:#9ca3af;text-decoration:line-through;' : ''}`;
  const filas = tablaPreciosRenta(base, anio).map((f) => {
    const mes = f.k === MESES_DE_ALZA ? 'Mayo en adelante' : f.mes.charAt(0).toUpperCase() + f.mes.slice(1).split(' ')[0];
    const hoy = f.k === k; const pasado = f.k < k;
    return `<tr><td style="${celda(hoy, pasado)}">${mes}${hoy ? ' (hoy)' : ''}</td><td style="${celda(hoy, pasado)}text-align:right;white-space:nowrap">${esc(pesos(f.neto))} + IVA</td></tr>`;
  }).join('\n');
  return {
    asunto: siguienteMes
      ? `Contrata ahora tu Operación Renta ${anio - 1}: ${siguienteMes} puede no ser el mejor mes`
      : `Contrata ahora tu Operación Renta ${anio - 1}`,
    cuerpo: envolver(`<p>Hola,</p>
<p>Contrata hoy tu Operación Renta ${anio - 1}. ${intro}</p>
<p>${frase} Contrata hoy y coordinamos tu reunión.</p>
${botonCorreo(enlace, 'Contratar la Operación Renta')}
<p style="margin-bottom:6px"><strong>Tarifa según el mes en que contrates</strong></p>
<table style="border-collapse:collapse;width:100%;max-width:360px;font-size:14px">
${filas}
</table>
<p style="margin-top:20px">No esperes más: pulsa el botón y contrata hoy tu Operación Renta ${anio - 1} con Simple Pyme.</p>`),
  };
};

export const correoLinkPago = ({ anio, razonSocial, enlace, neto, alza = null, base = null, deLista = false, ahora = new Date() }) => (
  base && precioRentaDelMes(base, ahora, anio) === neto
    ? correoCampanaRenta({ anio, enlace, neto, base, deLista, ahora })
    : correoLinkPagoCorto({ anio, razonSocial, enlace, neto, alza }));

const correoLinkPagoCorto = ({ anio, razonSocial, enlace, neto, alza = null }) => ({
  asunto: `Operación Renta ${anio - 1} · link de pago — ${razonSocial}`,
  cuerpo: envolver(`<p>Hola, ¿cómo estás?</p>
<p>Te enviamos el link para contratar la Operación Renta ${anio - 1} de <strong>${esc(razonSocial)}</strong>: <strong>${esc(pesos(totalConIva(neto)))}</strong> (${esc(pesos(neto))} + IVA).</p>
${botonCorreo(enlace, 'Pagar la Operación Renta')}
${alza ? `<p><strong>${esc(textoAlzaRenta(alza))}</strong></p>\n` : ''}<p>Al pagar te llega la factura al correo y, en otro correo, el formulario para empezar con tu declaración.</p>`),
});

/**
 * 2 · Ya pagó: el formulario y la reunión. Sin link de reunión configurado
 * (RENTA_LINK_REUNION), se le dice que lo vamos a contactar para agendarla.
 */
export const correoBienvenida = ({ anio, razonSocial, enlaceFormulario, enlaceReunion = null, facturaAparte = true, clave = null }) => ({
  asunto: `Operación Renta ${anio - 1} · ¡gracias! El siguiente paso — ${razonSocial}`,
  cuerpo: envolver(`<p>Hola,</p>
<p>Recibimos el pago de la Operación Renta ${anio - 1} de <strong>${esc(razonSocial)}</strong>: tu renta ya quedó contratada.${facturaAparte ? ' La factura te llega en un correo aparte.' : ''}</p>
<p><strong>1. Completa el formulario.</strong> Son los datos de enero a diciembre de ${anio - 1} que necesitamos para preparar la declaración. Toma unos 5 minutos.</p>
${botonCorreo(enlaceFormulario, 'Completar el formulario')}
${bloqueClave(clave)}
<p><strong>2. Agenda la reunión.</strong> ${enlaceReunion
    ? `Revisamos juntos tu situación y resolvemos las dudas.</p>
${botonCorreo(enlaceReunion, 'Agendar la reunión')}`
    : 'Te vamos a escribir para coordinar una reunión y revisar juntos tu situación.</p>'}
<p>Si tienes dudas, responde este correo.</p>`),
});

/** 3 · No ha enviado el formulario. `numero` = 1, 2 o 3. */
export const correoInsistencia = ({ anio, razonSocial, enlace, numero = 1, clave = null }) => ({
  asunto: `Operación Renta ${anio - 1} · te falta el formulario — ${razonSocial}`,
  cuerpo: envolver(`<p>Hola,</p>
<p>${numero > 1 ? 'Te escribimos de nuevo porque todavía' : 'Todavía'} no recibimos el formulario de la Operación Renta ${anio - 1} de <strong>${esc(razonSocial)}</strong>. Sin esos datos no podemos empezar con tu declaración.</p>
${botonCorreo(enlace, 'Completar el formulario')}
${bloqueClave(clave)}
<p>Toma unos 5 minutos. Si lo dejaste a medias, al abrirlo sigue donde quedaste. Si ya lo enviaste, no consideres este mensaje.</p>`),
});

// ---------------------------------------------------------------------------
// CON QUÉ PAGÓ · 10-12-2026
// ---------------------------------------------------------------------------
// El pago lo registra el equipo, pero queda dicho con qué pagó: el link de Flow,
// una transferencia (el abono de la cartola, que queda ligado a la factura) u
// otro medio. Y si la factura salió ahora o ya existía.
export const MEDIO_PAGO = { flow: 'Flow', transferencia: 'Transferencia', otro: 'Otro medio' };

const sinTildes = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();
const PALABRAS_VACIAS = new Set(['SPA', 'LTDA', 'LIMITADA', 'SA', 'EIRL', 'SOCIEDAD', 'COMERCIAL', 'Y', 'DE', 'LA', 'EL', 'LOS', 'LAS', 'E', 'CIA']);

/** ¿La glosa del banco nombra a la empresa? («TRANSFER DE VISION ARTE C» ↔ «VISIÓN ARTE CONSTRUCTORA SPA»). */
export const glosaNombraA = (glosa, razonSocial) => {
  const g = sinTildes(glosa).replace(/[^A-Z0-9 ]/g, ' ');
  const palabras = sinTildes(razonSocial).replace(/[^A-Z0-9 ]/g, ' ').split(/\s+/).filter((p) => p.length >= 3 && !PALABRAS_VACIAS.has(p));
  return palabras.length > 0 && g.includes(palabras[0]);
};

/** Del abono al precio neto: solo si el total calza peso a peso con neto + IVA. */
export const netoDeTotal = (total) => {
  const t = Math.round(Number(total) || 0);
  const neto = Math.round(t / 1.19);
  for (const n of [neto - 1, neto, neto + 1]) if (n > 0 && totalConIva(n) === t) return n;
  return null;
};

// ---------------------------------------------------------------------------
// LAS ETAPAS DE LA DECLARACIÓN · 10-12-2026 (diagrama de Felipe)
// ---------------------------------------------------------------------------
// Después del formulario: balance → declaraciones juradas → F22 → pago o
// devolución → terminada. Cada cambio queda en el historial y, si el equipo
// quiere, le llega un correo al cliente con cómo va.
export const ETAPAS_RENTA = [
  { id: 'balance', label: 'Balance', cliente: 'Estamos preparando el balance de tu empresa con la información del año.' },
  { id: 'declaraciones', label: 'Declaraciones juradas', cliente: 'Estamos presentando al SII las declaraciones juradas que le corresponden a tu empresa.' },
  { id: 'f22', label: 'Presentación del F22', cliente: 'Presentamos tu declaración de renta (Formulario 22) al SII.' },
  { id: 'pago_devolucion', label: 'Pago o devolución', cliente: 'Tu declaración ya tiene resultado: te contamos si corresponde pagar impuestos o recibir una devolución.' },
  { id: 'terminada', label: 'Terminada', cliente: 'Tu Operación Renta quedó terminada. ¡Gracias por confiar en nosotros!' },
];
export const etapaRenta = (id) => ETAPAS_RENTA.find((e) => e.id === id) || null;

/** El correo de una etapa: en qué va, el mensaje del equipo (opcional) y el avance. */
export const correoEtapa = ({ anio, razonSocial, etapa, mensaje = null }) => {
  const e = etapaRenta(etapa);
  const i = ETAPAS_RENTA.indexOf(e);
  const avance = ETAPAS_RENTA.map((x, j) => `<li style="color:${j <= i ? '#166534' : '#94a3b8'}">${j < i || (j === i && x.id === 'terminada') ? '✔' : j === i ? '➜' : '○'} ${esc(x.label)}</li>`).join('');
  const nota = String(mensaje || '').trim();
  return {
    asunto: `Operación Renta ${anio - 1} · ${e.label} — ${razonSocial}`,
    cuerpo: envolver(`<p>Hola,</p>
<p>Te contamos cómo va la Operación Renta ${anio - 1} de <strong>${esc(razonSocial)}</strong>.</p>
<p><strong>${esc(e.label)}.</strong> ${esc(e.cliente)}</p>
${nota ? `<p style="white-space:pre-line;background:#f8fafc;border-radius:8px;padding:10px 14px">${esc(nota)}</p>` : ''}
<ul style="list-style:none;padding:0;margin:16px 0;line-height:1.9">${avance}</ul>
<p>Si tienes dudas, responde este correo.</p>`),
  };
};

/**
 * ¿Hay que insistirle hoy? null si sí; si no, el motivo.
 * @param c { servicio, version, correo, bienvenidaAt, ultimoContactoAt, insistencias }
 *   ultimoContactoAt = el último correo que recibió (bienvenida, recordatorio o insistencia).
 */
export const motivoSinInsistir = (c, ahora = new Date()) => {
  if (!servicioContratado(c.servicio)) return 'No tiene la renta contratada';
  if (c.version) return 'Ya envió el formulario';
  if (!c.bienvenidaAt) return 'No recibió el correo de bienvenida';
  if (!correosDe(c.correo).length) return 'No tiene correo en la ficha';
  if ((c.insistencias || 0) >= INSISTENCIA.maximo) return `Ya se le insistió ${INSISTENCIA.maximo} veces`;
  const ultimo = new Date(c.ultimoContactoAt || c.bienvenidaAt).getTime();
  if (ahora.getTime() - ultimo < INSISTENCIA.dias * DIA_MS) return 'Recibió un correo hace menos de una semana';
  return null;
};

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
    '¿Pagó Boletas de Honorarios?': d.pagaHonorarios == null ? '' : siNoTexto(d.pagaHonorarios),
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
