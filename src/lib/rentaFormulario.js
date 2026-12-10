// ============================================================================
// FORMULARIO DE OPERACIÓN RENTA · 04-12-2026
// ----------------------------------------------------------------------------
// Las reglas que comparten la página pública (avisa antes de enviar) y el
// servidor (que es quien manda). Puro, para poder probarlo
// (qa/casos/renta-formulario.test.mjs).
// ============================================================================
import { cleanRut, validateRut } from './rut.js';
import { hoyChile } from './hoyChile.js';

export const MAX_SOCIOS = 10;

// La renta se declara en abril por el año anterior: desde septiembre ya se
// prepara la siguiente. En octubre de 2026 toca el año tributario 2027.
export const anioTributarioActual = (hoy = hoyChile()) => {
  const [anio, mes] = hoy.split('-').map(Number);
  return mes >= 9 ? anio + 1 : anio;
};

// CÓMO SE LLAMA EN PANTALLA · 04-12-2026
// Por dentro se guarda el AÑO TRIBUTARIO (el del SII: 2027 se declara en abril
// de 2027). El equipo y los clientes la llaman por el año de los datos: «Renta
// 2026» son las cifras de enero a diciembre de 2026. Todo lo visible usa esto.
export const anioDeLaRenta = (anioTributario) => anioTributario - 1;

/**
 * 'felipe@gmail.com' → 'fe•••@gmail.com'. La ficha a veces trae varios
 * correos ('a@x.cl; b@y.cl'): se tapa cada uno (hasta tres) y se descarta lo
 * que no es un correo.
 */
export const taparCorreo = (correo) => {
  const lista = String(correo || '').split(/[;,\s]+/).filter((c) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(c));
  return lista.length
    ? lista.slice(0, 3).map((c) => { const [u, d] = c.split('@'); return `${u.slice(0, 2)}•••@${d}`; }).join(', ')
    : null;
};

/** '12345678-5' → '12.•••.•••-5' */
export const taparRut = (rut) => {
  const limpio = cleanRut(String(rut || ''));
  if (!validateRut(limpio)) return null;
  const [cuerpo, dv] = limpio.split('-');
  return `${cuerpo.slice(0, -6) || '•'}.•••.•••-${dv}`;
};

/** Pesos enteros: '1.250.000', '$0', 5000. null si viene vacío o no es un monto. */
export const leerMonto = (v) => {
  const t = String(v ?? '').replace(/[$\s]/g, '');
  if (!/^(\d+|\d{1,3}(\.\d{3})+)$/.test(t)) return null;
  const n = Number(t.replace(/\./g, ''));
  return n <= 1e12 ? n : null;
};

const texto = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const clave = (v) => texto(v, 100) || null;

/**
 * Revisa las respuestas. `ficha` dice qué datos ya tiene la oficina: esos se
 * pueden dejar en blanco («sigue igual»).
 * Devuelve { errores, datos, claves }; `errores` usa el nombre de cada campo.
 */
export const validarRenta = (entrada = {}, ficha = {}) => {
  const e = {};
  const f = entrada && typeof entrada === 'object' ? entrada : {};
  const monto = (campo, valor) => {
    const n = leerMonto(valor);
    if (n === null) e[campo] = 'Escribe el monto en pesos. Si no hubo, pon 0.';
    return n;
  };
  const rut = (campo, valor) => {
    if (!validateRut(texto(valor, 20))) { e[campo] = 'Revisa el RUT: el dígito verificador no calza.'; return null; }
    return cleanRut(texto(valor, 20));
  };
  const siNo = (campo) => {
    if (typeof f[campo] !== 'boolean') e[campo] = 'Elige una opción.';
    return f[campo] === true;
  };

  const correo = texto(f.correo, 200).toLowerCase();
  if (correo ? !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(correo) : !ficha.tieneCorreo) e.correo = 'Escribe un correo válido.';

  const rutRepresentante = texto(f.rutRepresentante, 20) || !ficha.tieneRutRep
    ? rut('rutRepresentante', f.rutRepresentante) : null;

  const cantidadSocios = Number(f.cantidadSocios);
  const sociosOk = Number.isInteger(cantidadSocios) && cantidadSocios >= 1 && cantidadSocios <= MAX_SOCIOS;
  if (!sociosOk) e.cantidadSocios = 'Elige cuántos socios tiene la empresa.';

  // Si el representante legal es socio, es el socio 1: su RUT y su clave van
  // arriba. Si no lo es (un gerente, 09-12-2026), el socio 1 lleva los suyos.
  // Sin la respuesta (envíos anteriores) se entiende que sí.
  const repEsSocio = f.repEsSocio !== false;
  const socios = [];
  const clavesSocios = {};
  for (let i = 1; i <= (sociosOk ? cantidadSocios : 0); i++) {
    const s = (Array.isArray(f.socios) ? f.socios[i - 1] : null) || {};
    const fila = { retiros: monto(`retiros${i}`, s.retiros) };
    if (i > 1 || !repEsSocio) {
      fila.rut = rut(`rutSocio${i}`, s.rut);
      if (clave(s.clave)) clavesSocios[`socio${i}`] = clave(s.clave);
    }
    socios.push(fila);
  }

  const participaOtras = siNo('participaOtras');
  const otrosIngresos = siNo('otrosIngresos');
  const detalleOtrosIngresos = otrosIngresos ? texto(f.detalleOtrosIngresos, 1000) : '';
  if (otrosIngresos && !detalleOtrosIngresos) e.detalleOtrosIngresos = 'Indica qué socio y cuánto recibió en el año.';

  const trabajadores = leerMonto(f.trabajadores);
  if (trabajadores === null || trabajadores > 10000) e.trabajadores = 'Escribe cuántos trabajadores tuvo. Si no hubo, pon 0.';
  const remuneraciones = trabajadores ? monto('remuneraciones', f.remuneraciones) : 0;

  const pagaArriendo = siNo('pagaArriendo');
  const arriendo = pagaArriendo ? monto('arriendo', f.arriendo) : 0;
  const rolPropiedad = pagaArriendo ? texto(f.rolPropiedad, 40) : '';
  if (pagaArriendo && !rolPropiedad) e.rolPropiedad = 'Escribe el ROL. Sale en el contrato o en la contribución.';
  const rutPropietario = pagaArriendo ? rut('rutPropietario', f.rutPropietario) : null;

  const gastosNoFacturados = monto('gastosNoFacturados', f.gastosNoFacturados);

  const claves = { ...clavesSocios };
  if (clave(f.claveEmpresa)) claves.empresa = clave(f.claveEmpresa);
  if (clave(f.claveRepresentante)) claves.representante = clave(f.claveRepresentante);

  return {
    errores: e,
    datos: {
      correo: correo || null, rutRepresentante, repEsSocio, cantidadSocios, socios,
      participaOtras, otrosIngresos, detalleOtrosIngresos,
      trabajadores, remuneraciones, pagaArriendo, arriendo, rolPropiedad, rutPropietario,
      gastosNoFacturados, clavesEnviadas: Object.keys(claves),
    },
    claves,
  };
};

// Cómo se ve cada cliente en el panel.
export const ESTADO_RENTA = {
  sin_abrir: { label: 'Sin abrir', punto: 'bg-slate-300',   badge: 'bg-white text-slate-500 ring-slate-200' },
  // Desde el 09-12-2026 «abierto» = EMPEZÓ a llenarlo (escribió algo). Buscar
  // el RUT ya no cuenta: lo hace cualquiera, también el equipo probando.
  abierto:   { label: 'Lo empezó', punto: 'bg-amber-500',  badge: 'bg-amber-50 text-amber-700 ring-amber-200' },
  recibido:  { label: 'Recibido',  punto: 'bg-sky-500',     badge: 'bg-sky-50 text-sky-700 ring-sky-200' },
  revisado:  { label: 'Revisado',  punto: 'bg-emerald-500', badge: 'bg-emerald-50 text-emerald-700 ring-emerald-200' },
};

export const estadoRenta = ({ version, revisadoAt, aperturas }) => {
  if (version) return revisadoAt ? 'revisado' : 'recibido';
  return aperturas ? 'abierto' : 'sin_abrir';
};

// A QUIÉN SE LE HACE LA RENTA · 04-12-2026
// No toda la cartera la contrata. Manda «Contrato renta» de la ficha del CRM
// (empresa.contrato_renta):
//   · interna       la contrató y es cliente mensual (en cartera y activa);
//   · externa       la contrató pero no es cliente mensual (solo renta, o de baja);
//   · sin_contrato  no la contrató, pero abrió o envió el formulario igual.
export const GRUPO_RENTA = {
  interna: { label: 'Internas', corto: 'Interna' },
  externa: { label: 'Externas', corto: 'Externa' },
  sin_contrato: { label: 'Sin contrato', corto: 'Sin contrato de renta' },
};

export const grupoRenta = ({ contratoRenta, enCartera, activo }) => {
  if (contratoRenta !== true) return 'sin_contrato';
  return enCartera !== false && activo !== false ? 'interna' : 'externa';
};

export const TIPO_EVENTO_RENTA = {
  apertura: 'Empezó a llenar el formulario', envio: 'Envió el formulario', reenvio: 'Lo envió de nuevo',
  revisado: 'Revisión', novedad: 'Novedad',
};

// ---------------------------------------------------------------------------
// LO QUE SE LE MANDA AL CLIENTE
// ---------------------------------------------------------------------------
/** El texto para WhatsApp o correo. Sin el nombre de la empresa si es el general. */
export const mensajeRenta = ({ anio, enlace, razonSocial = null }) => [
  'Hola, ¿cómo estás?',
  `Estamos preparando la Operación Renta ${anio - 1}${razonSocial ? ` de ${razonSocial}` : ''}. Para hacerla necesitamos que completes este formulario con los datos de enero a diciembre de ${anio - 1}:`,
  enlace,
  'Toma unos 5 minutos. Si tienes dudas, respóndenos por aquí.',
  'Equipo Simple Pyme',
].join('\n\n');

// ---------------------------------------------------------------------------
// EXCEL · las mismas columnas de la planilla de Google Forms que se usaba
// ---------------------------------------------------------------------------
const siNoTexto = (v) => (v ? 'Sí' : 'No');
const estadoClave = (enviada, enFicha) => (enviada ? 'La envió' : enFicha ? 'En la ficha' : 'Falta');

/** El socio 1: el representante legal (si es socio) o el que se escribió aparte. */
export const socioUno = (d = {}) => (d.repEsSocio === false
  ? { rut: d.socios?.[0]?.rut || '', esRepresentante: false }
  : { rut: d.rutRepresentante || '', esRepresentante: true });

/** Una fila por cliente (su último envío). Las claves NUNCA van: solo si están. */
export const filaExcelRenta = (r, maxSocios = 4) => {
  const d = r.datos || {};
  const env = d.clavesEnviadas || [];
  const socios = d.socios || [];
  const fila = {
    'Marca Temporal': r.createdAt ? new Date(r.createdAt).toLocaleString('es-CL', { timeZone: 'America/Santiago' }) : '',
    'Período': r.anio - 1,
    'RUT Empresa': r.rut || '',
    'Razón Social': r.razonSocial,
    'Clave SII Empresa': estadoClave(env.includes('empresa'), r.tieneClaveEmpresa),
    'Correo Electrónico': d.correo || '',
    'Cantidad de Socios': d.cantidadSocios ?? '',
    'RUT Representante Legal': d.rutRepresentante || '',
    'Clave SII Representante Legal': estadoClave(env.includes('representante'), r.tieneClaveRep),
    '¿Rep. Legal es Socio?': siNoTexto(d.repEsSocio !== false),
  };
  const uno = socioUno(d);
  fila['RUT Socio 1'] = d.socios?.length ? uno.rut : '';
  fila['Clave SII Socio 1'] = !d.socios?.length ? '' : uno.esRepresentante ? 'La del representante' : estadoClave(env.includes('socio1'), false);
  for (let i = 2; i <= maxSocios; i++) {
    fila[`RUT Socio ${i}`] = socios[i - 1]?.rut || '';
    fila[`Clave SII Socio ${i}`] = socios[i - 1] ? estadoClave(env.includes(`socio${i}`), false) : '';
  }
  Object.assign(fila, {
    '¿Participación en otras empresas?': siNoTexto(d.participaOtras),
    '¿Socios tienen otros ingresos?': siNoTexto(d.otrosIngresos),
    'Detalle Socio(s) y Monto Otros Ingresos Anual': d.detalleOtrosIngresos || '',
    'Cantidad de Trabajadores': d.trabajadores ?? '',
    'Total Pagado Remuneraciones ($)': d.remuneraciones ?? 0,
    'Total Pagado Arriendo ($)': d.arriendo ?? 0,
    'ROL Propiedad': d.rolPropiedad || '',
    'RUT Propietario': d.rutPropietario || '',
    'Gastos No Facturados ($)': d.gastosNoFacturados ?? 0,
  });
  for (let i = 1; i <= maxSocios; i++) fila[`Total Retiros Socio ${i} ($)`] = socios[i - 1] ? socios[i - 1].retiros : '';
  fila['Envío N°'] = r.version;
  fila['Revisado'] = r.revisadoAt ? `Sí${r.revisadoPor ? ` · ${r.revisadoPor}` : ''}` : 'No';
  return fila;
};
