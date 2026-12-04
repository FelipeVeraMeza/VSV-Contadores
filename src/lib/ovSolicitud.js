// OFICINA VIRTUAL · LAS REGLAS DEL EXPEDIENTE · 20-10-2026
// ----------------------------------------------------------------------------
// Venta online de la oficina virtual anual (docs/prompt-oficina-virtual.md,
// decisiones de Matías del 19 y 20-10-2026). Este archivo es PURO: lo usan el
// servidor (que es el que decide) y la pantalla (que avisa antes de enviar), así
// que una regla que cambia, cambia en los dos lados a la vez.
//
//   · el precio y la vigencia
//   · los estados del expediente y qué transición se permite
//   · la validación del formulario (paso 3)
//   · qué documento tributario corresponde
//   · el origen de la visita (UTM)
// ============================================================================
import { cleanRut, validateRut, formatRut } from './rut.js';
import { buscarComuna, normalizarNombre } from './comunasChile.js';
import { actividadPorCodigo } from './actividadesSii.js';

export const MAX_ACTIVIDADES = 10;

// ---------------------------------------------------------------------------
// PRECIO · «$45.000 + IVA por 12 meses, para siempre» (Matías, 20-10-2026).
// La «promo hasta el 31-12-2026» del documento de requerimientos ya no corre:
// no se anuncia ninguna fecha límite. El monto lo pone SIEMPRE el servidor.
// ---------------------------------------------------------------------------
export const PRECIO_NETO = 45000;
export const TASA_IVA = 0.19;
export const PRECIO_IVA = Math.round(PRECIO_NETO * TASA_IVA);      // 8.550
export const PRECIO_TOTAL = PRECIO_NETO + PRECIO_IVA;               // 53.550
export const EQUIVALENTE_MENSUAL = Math.round(PRECIO_NETO / 12);   // 3.750 (referencia, no es un pago mensual)
// El plan del catálogo para la venta nueva. NO es el «OFICINA VIRTUAL» de
// $70.000: los clientes actuales conservan su precio (Matías, 20-10-2026).
export const PLAN_OV_ONLINE = 'OFICINA VIRTUAL ONLINE';

export const DIRECCION_OV = 'Padre Mariano 103, oficina 201, Providencia, Región Metropolitana';
export const pesos = (n) => `$${Math.round(Number(n) || 0).toLocaleString('es-CL')}`;

// ---------------------------------------------------------------------------
// PLANES DE 1, 3 Y 5 AÑOS · 12-11-2026
// «Que como primera opción salgan los $45.000 + IVA anuales, con valor a uno y
// a tres años» (Matías, 12-11-2026). La campaña de Meta anuncia «desde $2.000
// mensuales»: es el de 5 años ($120.000 / 60 meses). Un solo pago anticipado
// por todo el período; en el contrato cambian solo el plazo y el valor, y no
// hay devolución por salir antes («no hay devoluciones», Matías, 12-11-2026).
//
// El anual queda PRIMERO y sus constantes (PRECIO_NETO y compañía) siguen
// siendo las de arriba: lo que ya existía no cambia.
// Cada plan tiene su plan del catálogo con su periodicidad, para que el Cobro
// del Mes no le vuelva a facturar al año a quien pagó 5
// (src/lib/periodicidades.js · trienal y quinquenal).
// ---------------------------------------------------------------------------
const armarPlan = (p) => {
  const iva = Math.round(p.neto * TASA_IVA);
  const anualSinDescuento = PRECIO_NETO * (p.meses / 12);
  return {
    ...p,
    iva,
    total: p.neto + iva,
    mensual: Math.round(p.neto / p.meses),          // referencia, no es un pago mensual
    porAno: Math.round(p.neto / (p.meses / 12)),    // referencia
    ahorro: Math.round((1 - p.neto / anualSinDescuento) * 100),   // % frente a pagar el anual cada año
  };
};
export const PLANES_OV = [
  { id: 'anual', meses: 12, neto: PRECIO_NETO, nombre: 'Anual', plazo: '1 año', plazoLargo: '12 meses',
    plan: PLAN_OV_ONLINE, periodicidad: 'anual',
    netoEnPalabras: 'cuarenta y cinco mil pesos', mesesEnPalabras: 'doce meses' },
  { id: '3anos', meses: 36, neto: 105000, nombre: '3 años', plazo: '3 años', plazoLargo: '36 meses',
    plan: `${PLAN_OV_ONLINE} 3 AÑOS`, periodicidad: 'trienal',
    netoEnPalabras: 'ciento cinco mil pesos', mesesEnPalabras: 'treinta y seis meses' },
  { id: '5anos', meses: 60, neto: 120000, nombre: '5 años', plazo: '5 años', plazoLargo: '60 meses',
    plan: `${PLAN_OV_ONLINE} 5 AÑOS`, periodicidad: 'quinquenal',
    netoEnPalabras: 'ciento veinte mil pesos', mesesEnPalabras: 'sesenta meses' },
].map(armarPlan);
export const PLAN_ANUAL = PLANES_OV[0];
export const MESES_PLANES = PLANES_OV.map((p) => p.meses);

/** El plan por su id («anual», «3anos», «5anos») o sus meses. Desconocido → null. */
export function planOv(clave) {
  if (clave === undefined || clave === null || clave === '') return null;
  const t = String(clave).trim().toLowerCase();
  return PLANES_OV.find((p) => p.id === t || String(p.meses) === t) || null;
}

/**
 * El plan de una solicitud. Las de antes del 12-11-2026 (o sin la columna
 * `plan_meses`) son anuales; si falta la columna, el monto cobrado lo dice.
 */
export function planDeSolicitud(s) {
  if (!s) return PLAN_ANUAL;
  const base = planOv(s.plan_meses ?? s.planMeses)
    || PLANES_OV.find((p) => p.total === Math.round(Number(s.monto))) || PLAN_ANUAL;
  return conPrecioPactado(base, s.precio_neto ?? s.precioNeto);
}

/**
 * PRECIO PACTADO (contratos del equipo, 14-11-2026): el mismo plan con otro
 * valor neto. Lo usan la factura, el cobro del CRM y los correos; el monto de
 * Flow es `ov_solicitud.monto`, que ya es este total.
 */
export function conPrecioPactado(plan, precioNeto) {
  const neto = Math.round(Number(precioNeto));
  if (!precioNeto || !(neto > 0) || neto === plan.neto) return plan;
  const iva = Math.round(neto * 0.19);
  return { ...plan, neto, iva, total: neto + iva, mensual: Math.round(neto / plan.meses), porAno: Math.round((neto * 12) / plan.meses), pactado: true };
}

// ---------------------------------------------------------------------------
// VIGENCIA · empieza el día del contrato y dura los meses del plan (12, 36 o
// 60): el último día es el inicio + N meses − 1 día. Un inicio el 29-02 cae al
// 01-03 del año en que ese día no existe y el último día queda el 28-02.
// ---------------------------------------------------------------------------
const ES_DIA = /^\d{4}-\d{2}-\d{2}$/;
const sumarDiasIso = (dia, n) => {
  const d = new Date(`${dia}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
export function finDeVigencia(inicio, meses = 12) {
  if (!ES_DIA.test(String(inicio || ''))) return null;
  const n = Number(meses);
  if (!Number.isInteger(n) || n <= 0) return null;
  const [a, m, d] = inicio.split('-').map(Number);
  const siguiente = new Date(Date.UTC(a, m - 1 + n, d, 12));   // 29-02 → 01-03 solo
  return sumarDiasIso(siguiente.toISOString().slice(0, 10), -1);
}

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
// pg entrega las columnas `date` como Date a medianoche LOCAL: sin esto el
// correo de aceptación decía «aceptaste el .» (22-10-2026).
const aDia = (v) => {
  if (v instanceof Date && !Number.isNaN(v.getTime())) {
    return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`;
  }
  return String(v || '').slice(0, 10);
};
/** «2026-10-20» → «20 de octubre de 2026», el formato del contrato. */
export function fechaEnPalabras(valor) {
  const dia = aDia(valor);
  if (!ES_DIA.test(dia)) return '';
  const [a, m, d] = dia.split('-').map(Number);
  return `${d} de ${MESES[m - 1]} de ${a}`;
}
/** «2026-10-20» → «20-10-2026». */
export const fechaCorta = (valor) => {
  const dia = aDia(valor);
  return ES_DIA.test(dia) ? dia.split('-').reverse().join('-') : '';
};

// ---------------------------------------------------------------------------
// ESTADOS
// ---------------------------------------------------------------------------
export const ESTADOS = [
  'iniciada', 'pago_pendiente', 'pago_rechazado', 'pagada', 'datos_completos', 'borrador_generado',
  'aceptada', 'en_firma', 'firmada', 'entregada', 'error',
  'devolucion_solicitada', 'devuelta', 'rechazada',
];

export const ETIQUETA_ESTADO = {
  iniciada: 'Iniciada',
  pago_pendiente: 'Pago pendiente',
  pago_rechazado: 'Pago rechazado',
  pagada: 'Pagada',
  datos_completos: 'Datos completos',
  borrador_generado: 'Borrador listo',
  aceptada: 'Aceptada',
  en_firma: 'En firma (MiGrup)',
  firmada: 'Firmada',
  entregada: 'Entregada',
  error: 'Error en la entrega',
  devolucion_solicitada: 'Devolución solicitada',
  devuelta: 'Devuelta',
  rechazada: 'Rechazada',
};

// Lo que no está acá se rechaza. La función que cambia el estado en el
// servidor (src/services/ov/solicitudes.js · transicionar) consulta esta tabla,
// y las pruebas la recorren entera.
const ANTES_DE_FIRMADA = ['iniciada', 'pago_pendiente', 'pago_rechazado', 'pagada', 'datos_completos', 'borrador_generado', 'aceptada', 'en_firma'];
export const TRANSICIONES = {
  iniciada: ['pago_pendiente', 'rechazada'],
  pago_pendiente: ['pagada', 'pago_rechazado', 'rechazada'],
  pago_rechazado: ['pago_pendiente', 'pagada', 'rechazada'],
  pagada: ['datos_completos', 'devolucion_solicitada', 'rechazada'],
  datos_completos: ['borrador_generado', 'devolucion_solicitada', 'rechazada'],
  borrador_generado: ['borrador_generado', 'aceptada', 'devolucion_solicitada', 'rechazada'],
  aceptada: ['en_firma', 'devolucion_solicitada', 'rechazada'],
  // en_firma → aceptada: un contrato del equipo corregido antes de que el cliente
  // firme (04-12-2026, contratosEquipo.js · corregirContrato).
  en_firma: ['firmada', 'aceptada', 'devolucion_solicitada', 'rechazada'],
  firmada: ['entregada', 'error'],
  error: ['entregada', 'error'],
  entregada: ['entregada'],                 // reenviar el correo final no cambia nada
  devolucion_solicitada: ['devuelta'],
  // Si Simple Pyme rechaza un expediente ya pagado, la plata se devuelve igual.
  rechazada: ['devuelta'],
  devuelta: [],
};
export const puedeTransicionar = (de, a) => Boolean(TRANSICIONES[de]?.includes(a));

/** Pagó y todavía no firmó: puede pedir la devolución (RF-12). */
export const ESTADOS_CON_DEVOLUCION = ['pagada', 'datos_completos', 'borrador_generado', 'aceptada', 'en_firma'];
export const puedePedirDevolucion = (estado) => ESTADOS_CON_DEVOLUCION.includes(estado);
/** Puede escribir o corregir sus datos: después de pagar y antes de aceptar. */
export const ESTADOS_EDITABLES = ['pagada', 'datos_completos', 'borrador_generado'];
export const esEstadoActivo = (estado) => ANTES_DE_FIRMADA.includes(estado);
export const ESTADOS_PAGADOS = ['pagada', 'datos_completos', 'borrador_generado', 'aceptada', 'en_firma', 'firmada', 'entregada', 'error', 'devolucion_solicitada', 'devuelta'];

/** El paso que ve el cliente en /oficina-virtual/solicitud/:token. */
export function pasoDelCliente(estado) {
  if (['iniciada', 'pago_pendiente', 'pago_rechazado'].includes(estado)) return 'pago';
  if (['pagada', 'datos_completos'].includes(estado)) return 'datos';
  if (estado === 'borrador_generado') return 'contrato';
  if (['aceptada', 'en_firma', 'firmada', 'error'].includes(estado)) return 'firma';
  if (estado === 'entregada') return 'entregado';
  if (['devolucion_solicitada', 'devuelta'].includes(estado)) return 'devolucion';
  if (estado === 'rechazada') return 'rechazada';
  return 'pago';
}
export const PASOS_VISIBLES = [
  { id: 'pago', nombre: 'Pago' },
  { id: 'datos', nombre: 'Datos' },
  { id: 'contrato', nombre: 'Contrato' },
  { id: 'firma', nombre: 'Firma' },
];

// ---------------------------------------------------------------------------
// DOCUMENTO TRIBUTARIO (Matías, 20-10-2026, 18:44–18:53)
//   empresa                      → factura automática
//   persona natural, 1ª categoría → factura automática
//   persona natural, 2ª categoría → boleta (tarea manual en la etapa 1: el
//                                   sistema no emite la boleta de venta 39)
//   persona sin inicio            → nada; se le factura cuando tenga RUT de empresa
// Se decide con lo que el cliente declaró (`categoria_sii`), no se deduce del
// código de actividad.
// ---------------------------------------------------------------------------
export function documentoTributario({ tipoCliente, categoriaSii } = {}) {
  if (tipoCliente === 'empresa') return 'factura';
  if (tipoCliente === 'persona' && categoriaSii === 'primera') return 'factura';
  if (tipoCliente === 'persona' && categoriaSii === 'segunda') return 'boleta';
  return 'ninguno';
}

// ---------------------------------------------------------------------------
// VALIDACIONES DEL FORMULARIO (paso 3)
// ---------------------------------------------------------------------------
export const CORREO_VALIDO = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
export const validarCorreo = (c) => {
  const v = String(c ?? '').trim().toLowerCase();
  return v.length <= 200 && CORREO_VALIDO.test(v) ? v : null;
};

/** +56 por defecto; entre 8 y 12 dígitos. Devuelve «+56912345678» o null. */
export function normalizarTelefono(t) {
  let d = String(t ?? '').replace(/\D/g, '');
  if (!d) return null;
  if (d.startsWith('00')) d = d.slice(2);
  if (d.length === 8) d = `569${d}`;                 // 1234 5678 → celular sin el 9
  else if (d.length === 9) d = `56${d}`;             // 9 1234 5678
  if (d.length < 8 || d.length > 12) return null;
  return `+${d}`;
}

// «Padre Mariano 103» es la oficina virtual: el domicilio de la comparecencia es
// donde VIVE el representante, nunca ahí («si lo embargan, ¿van a embargar a
// nuestra oficina o a su casa?», Matías, 20-10-2026, 18:35).
export function esDireccionOficinaVirtual(direccion, comuna = '') {
  let s = String(direccion ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  s = s.replace(/n\s*[°º]\s*/g, ' ').replace(/#/g, ' ').replace(/\b(numero|nro|num)\b\.?/g, ' ');
  s = s.replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (/\b(padre|pdre|p)\s+mariano\s+(n\s+)?0*103\b/.test(s)) return true;
  // «Mariano 103» a secas, solo si además dice Providencia (en la dirección o la comuna).
  const enProvidencia = /providencia/.test(s) || normalizarNombre(comuna) === 'providencia';
  return enProvidencia && /\bmariano\s+(n\s+)?0*103\b/.test(s);
}

export const TIPOS_CLIENTE = ['empresa', 'persona'];
export const CATEGORIAS_SII = ['primera', 'segunda', 'sin_inicio'];
export const SITUACIONES = ['nueva', 'traslado'];
export const ETIQUETA_CATEGORIA = {
  primera: 'Sí, en primera categoría (empresa / comercio)',
  segunda: 'Sí, en segunda categoría (boleta de honorarios)',
  sin_inicio: 'No tengo inicio de actividades',
};

const texto = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

// 05-11-2026, Felipe: «felipe vera» salía así en el contrato. Si el nombre viene
// TODO en minúsculas o TODO en mayúsculas, se pasa a mayúscula inicial, con las
// partículas en minúscula («María José de la Fuente»). Si viene mezclado se
// respeta: el cliente sabe cómo se escribe su nombre («McKay», «D'Alessandro»).
const PARTICULAS_NOMBRE = new Set(['de', 'del', 'la', 'las', 'los', 'y', 'e', 'da', 'van', 'von']);
export function nombrePropio(nombre) {
  const s = String(nombre ?? '');
  if (s !== s.toLocaleLowerCase('es-CL') && s !== s.toLocaleUpperCase('es-CL')) return s;
  return s.toLocaleLowerCase('es-CL').split(' ').map((p, i) => (
    i > 0 && PARTICULAS_NOMBRE.has(p) ? p
      : p.replace(/(^|[-'])(\p{L})/gu, (_, sep, letra) => sep + letra.toLocaleUpperCase('es-CL'))
  )).join(' ');
}

/**
 * Valida y normaliza los datos del paso 3. Devuelve { ok, datos, errores }:
 * `errores` es { campo: mensaje } para mostrarlo al lado de cada campo.
 * Para una persona natural no hay representante aparte: el nombre y el RUT son
 * los suyos, y la razón social es su nombre (Matías, 20-10-2026, 18:41).
 */
export function validarDatos(entrada = {}) {
  const e = {};
  const tipoCliente = TIPOS_CLIENTE.includes(entrada.tipoCliente) ? entrada.tipoCliente : null;
  if (!tipoCliente) e.tipoCliente = 'Indica si contratas como empresa o como persona natural.';

  const categoriaSii = tipoCliente === 'persona' ? (CATEGORIAS_SII.includes(entrada.categoriaSii) ? entrada.categoriaSii : null) : null;
  if (tipoCliente === 'persona' && !categoriaSii) e.categoriaSii = 'Indica si tienes inicio de actividades y en qué categoría.';

  const repNombre = nombrePropio(texto(entrada.repNombre, 200));
  if (repNombre.length < 5 || repNombre.split(' ').length < 2) {
    e.repNombre = tipoCliente === 'persona' ? 'Escribe tu nombre completo.' : 'Escribe el nombre completo del representante legal.';
  }

  const repRutLimpio = cleanRut(String(entrada.repRut ?? ''));
  if (!validateRut(repRutLimpio)) e.repRut = 'El RUT no es válido (revisa el dígito verificador).';

  let razonSocial = texto(entrada.razonSocial, 255);
  let rutEmpresaLimpio = cleanRut(String(entrada.rutEmpresa ?? ''));
  if (tipoCliente === 'persona') {
    razonSocial = repNombre;
    rutEmpresaLimpio = repRutLimpio;
  } else {
    if (razonSocial.length < 2) e.razonSocial = 'Escribe la razón social de la empresa.';
    if (!validateRut(rutEmpresaLimpio)) e.rutEmpresa = 'El RUT de la empresa no es válido (revisa el dígito verificador).';
    // Una empresa tiene su propio RUT. Con el mismo del representante, el
    // contrato salía «qsdqs, RUT 20.724.432-5, representada por Felipe Vera
    // Meza, cédula 20.724.432-5» (prueba del 22-10-2026): quien contrata a su
    // nombre es una persona natural.
    else if (rutEmpresaLimpio === repRutLimpio) {
      e.rutEmpresa = 'El RUT de la empresa no puede ser el mismo del representante. Si contratas a tu nombre, elige «Una persona natural».';
    }
  }

  const repDireccion = texto(entrada.repDireccion, 255);
  const comuna = buscarComuna(entrada.repComuna);
  if (repDireccion.length < 4) e.repDireccion = 'Escribe la dirección donde vive el representante (calle y número).';
  else if (esDireccionOficinaVirtual(repDireccion, comuna?.comuna)) {
    e.repDireccion = 'Debe ser la dirección donde vive el representante, no la de la oficina virtual (Padre Mariano 103).';
  }
  if (!comuna) e.repComuna = 'Elige una comuna de la lista.';

  const repCorreo = validarCorreo(entrada.repCorreo);
  if (!repCorreo) e.repCorreo = 'El correo no es válido.';
  const repTelefono = normalizarTelefono(entrada.repTelefono);
  if (!repTelefono) e.repTelefono = 'El teléfono debe tener entre 8 y 12 dígitos (por ejemplo +56 9 1234 5678).';

  // GIROS DE LA LISTA DEL SII (Matías, 22-10-2026): se eligen de la lista,
  // el código va solo y puede haber más de uno. La glosa es la OFICIAL del
  // SII (actividadesSii.js), nunca la que escriba el cliente. El primero es el
  // principal. `codigoActividad` suelto sigue sirviendo (un solo giro).
  const pedidas = Array.isArray(entrada.actividades) && entrada.actividades.length
    ? entrada.actividades.map((a) => (a && typeof a === 'object' ? a.codigo : a))
    : (entrada.codigoActividad ? [entrada.codigoActividad] : []);
  const actividades = [];
  const desconocidos = [];
  for (const c of pedidas) {
    const a = actividadPorCodigo(c);
    if (!a) { desconocidos.push(String(c ?? '').slice(0, 10)); continue; }
    if (!actividades.some((x) => x.codigo === a.codigo)) actividades.push({ codigo: a.codigo, glosa: a.glosa });
  }
  if (desconocidos.length) e.actividades = `El código ${desconocidos[0]} no está en la lista del SII.`;
  else if (!actividades.length) e.actividades = 'Busca y elige al menos un giro de la lista del SII.';
  else if (actividades.length > MAX_ACTIVIDADES) e.actividades = `Puedes elegir hasta ${MAX_ACTIVIDADES} giros.`;
  const giro = actividades.map((a) => a.glosa).join('; ').slice(0, 2000);
  const codigoActividad = actividades[0]?.codigo || '';

  const situacion = SITUACIONES.includes(entrada.situacion) ? entrada.situacion : null;
  if (!situacion) e.situacion = 'Indica si es una empresa nueva o un traslado.';
  const domicilioActual = situacion === 'traslado' ? texto(entrada.domicilioActual, 255) : null;
  if (situacion === 'traslado' && (domicilioActual || '').length < 4) e.domicilioActual = 'Escribe el domicilio actual de la empresa.';

  // CONTRATO NUEVO (16-11-2026): el ANEXO A pide «Actividad principal /
  // operación»: qué hace y dónde opera de verdad (la oficina virtual no es un
  // lugar de operación). Obligatorio en la landing y en el editor del equipo.
  const operacion = texto(entrada.operacion, 600);
  if (operacion.length < 15) e.operacion = 'Cuéntanos qué hace tu empresa y dónde trabaja realmente (por ejemplo: «Asesorías contables; trabajo desde mi casa en Ñuñoa»).';

  const datos = {
    tipoCliente, categoriaSii, razonSocial,
    rutEmpresa: rutEmpresaLimpio, repNombre, repRut: repRutLimpio,
    repDireccion, repComuna: comuna?.comuna || null, repRegion: comuna?.region || null,
    repCorreo, repTelefono, giro, codigoActividad, actividades, situacion, domicilioActual, operacion,
  };
  return { ok: Object.keys(e).length === 0, datos, errores: e };
}

export const rutParaMostrar = (r) => (r ? formatRut(r) : '');

// ---------------------------------------------------------------------------
// DEVOLUCIÓN · cuenta bancaria (RF-12)
// ---------------------------------------------------------------------------
export const TIPOS_CUENTA = ['corriente', 'vista', 'ahorro', 'rut'];
export function validarDevolucion(entrada = {}) {
  const e = {};
  const banco = texto(entrada.banco, 80);
  if (banco.length < 2) e.banco = 'Indica el banco.';
  const tipoCuenta = TIPOS_CUENTA.includes(entrada.tipoCuenta) ? entrada.tipoCuenta : null;
  if (!tipoCuenta) e.tipoCuenta = 'Elige el tipo de cuenta.';
  const numero = String(entrada.numero ?? '').replace(/[^\dkK-]/g, '').slice(0, 30);
  if (numero.replace(/\D/g, '').length < 4) e.numero = 'El número de cuenta no es válido.';
  const titular = texto(entrada.titular, 150);
  if (titular.length < 3) e.titular = 'Escribe el nombre del titular.';
  const rutTitular = cleanRut(String(entrada.rutTitular ?? ''));
  if (!validateRut(rutTitular)) e.rutTitular = 'El RUT del titular no es válido.';
  return { ok: Object.keys(e).length === 0, datos: { banco, tipoCuenta, numero, titular, rutTitular }, errores: e };
}

// ---------------------------------------------------------------------------
// ORIGEN DE LA VISITA (RF-01)
// ---------------------------------------------------------------------------
export const CLAVES_UTM = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'gclid', 'fbclid', 'gad_source', 'referrer', 'landing_url'];
/** Solo las claves conocidas, como texto corto. Nada más entra a la base. */
export function limpiarUtm(utm) {
  const salida = {};
  if (!utm || typeof utm !== 'object') return salida;
  for (const k of CLAVES_UTM) {
    const v = utm[k];
    if (v === undefined || v === null || v === '') continue;
    const max = k === 'landing_url' || k === 'referrer' ? 500 : 200;
    salida[k] = String(v).replace(/[\u0000-\u001f]/g, '').slice(0, max);
  }
  return salida;
}
// Meta pone en utm_source la ubicación donde se vio el anuncio ({{site_source_name}}):
// fb, ig, an (Audience Network: apps y juegos de terceros), msg (Messenger), th (Threads).
// 20-11-2026: «an» salía como una campaña aparte, y la búsqueda por pedazos
// («fb»/«ig» en cualquier parte) mandaba a Meta fuentes como «digital».
const UBICACIONES_META = { fb: 'Facebook', facebook: 'Facebook', ig: 'Instagram', instagram: 'Instagram', an: 'Audience Network', audience_network: 'Audience Network', msg: 'Messenger', messenger: 'Messenger', th: 'Threads', threads: 'Threads' };
const fuenteDe = (utm) => String(utm?.utm_source || '').trim().toLowerCase();
const esFuenteMeta = (f) => Boolean(UBICACIONES_META[f]) || f === 'meta' || /facebook|instagram/.test(f);

/** Para agrupar el embudo: «Google», «Meta», «Directo» o la fuente tal cual. */
export function canalDeUtm(utm = {}) {
  const fuente = fuenteDe(utm);
  if (utm.gclid || utm.gad_source || /google/.test(fuente)) return 'Google';
  if (utm.fbclid || esFuenteMeta(fuente)) return 'Meta';
  if (fuente) return fuente.slice(0, 40);
  return 'Directo';
}

/** Dónde vio el anuncio quien llegó por Meta: Facebook, Instagram, Audience Network… */
export function ubicacionMeta(utm = {}) {
  const f = fuenteDe(utm);
  if (UBICACIONES_META[f]) return UBICACIONES_META[f];
  const ref = String(utm.referrer || '').toLowerCase();
  if (/instagram\./.test(ref) || /instagram/.test(f)) return 'Instagram';
  if (/facebook\.|fb\.com/.test(ref) || /facebook/.test(f)) return 'Facebook';
  return 'Sin dato';
}

/**
 * Tráfico del equipo, que no cuenta en el embudo: un navegador con sesión en
 * Octopus (`equipo`), las pruebas del píxel desde el Administrador de eventos
 * de Meta, y las entradas desde el computador o por la dirección de Vercel
 * (ningún anuncio apunta ahí).
 */
export function esVisitaInterna(utm = {}, equipo = false) {
  if (equipo === true) return true;
  if (/^https?:\/\/([^/]*\.)?eventsmanager\.facebook\.com/i.test(String(utm.referrer || ''))) return true;
  return /^https?:\/\/(localhost|127\.0\.0\.1|[^/?#]*\.vercel\.app)([:/?#]|$)/i.test(String(utm.landing_url || ''));
}

// ---------------------------------------------------------------------------
// ANEXOS Y PDF
// ---------------------------------------------------------------------------
export const MAX_PDF_BYTES = 10 * 1024 * 1024;
/** Un PDF de verdad empieza con «%PDF-». El nombre o el tipo que diga el navegador no basta. */
export const esPdf = (buf) => Boolean(buf && buf.length > 5 && String.fromCharCode(...buf.subarray(0, 5)) === '%PDF-');
