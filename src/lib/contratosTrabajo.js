// ============================================================================
// SOLICITUD DE CONTRATO DE TRABAJO · 16-12-2026
// ----------------------------------------------------------------------------
// Reemplaza el Google Form «Contrato de trabajo» y su planilla (PAGADO,
// Realizado, Marca temporal…). El cliente llena un formulario público, ve una
// previsualización de todo y lo envía; el equipo lo ve en RRHH → Trabajadores →
// Solicitudes de contrato.
//
// Decisiones (Felipe, 16-12-2026):
//   · Cualquiera puede pedir: el RUT de la empresa se busca en el CRM. Si no
//     está, la solicitud queda esperando que el equipo la dé de alta.
//   · Cada contrato cuesta $10.000 + IVA por trabajador, a nombre de la empresa.
//     Se marca pagado solo cuando la transferencia aparece en la cartola.
//   · La Clave Única del representante legal se guarda CIFRADA en la ficha de
//     la empresa. Si ya la tenemos, se pregunta si cambió; si no, se pide.
//
// Puro: sin base ni red (qa/casos/contratos-trabajo.test.mjs). Lo usan el
// formulario (front) y el servidor: las reglas son las mismas en los dos lados.
// ============================================================================
import { cleanRut, validateRut, formatRut } from './rut.js';

export const PRECIO_CONTRATO_NETO = 10_000;
export const conIva = (neto) => Number(neto) + Math.round(Number(neto) * 0.19);
/** Lo que se transfiere por N contratos: $11.900 cada uno. */
export const totalContratos = (n, neto = PRECIO_CONTRATO_NETO) => Math.max(0, Math.trunc(Number(n) || 0)) * conIva(neto);
export const pesos = (n) => `$${Math.round(Number(n) || 0).toLocaleString('es-CL')}`;

// La cuenta de la oficina (la misma del estado de cuenta de cobranza).
export const DATOS_TRANSFERENCIA = {
  titular: 'VOLLAIRE & OLIVOS SIMPLE PYME LTDA',
  rut: '78.306.207-0',
  banco: 'Banco BCI',
  tipoCuenta: 'Cuenta corriente',
  numero: '70809538',
};

// Ley 21.561 (40 horas): 44 → 42 horas desde el 26-04-2026, 40 desde el 26-04-2028.
// El Google Form decía «máximo 44»: ya no es la ley.
export const JORNADA_MAXIMA = (dia = new Date().toISOString().slice(0, 10)) => (dia >= '2028-04-26' ? 40 : dia >= '2026-04-26' ? 42 : 44);

export const AFPS = ['Capital', 'Cuprum', 'Habitat', 'Modelo', 'PlanVital', 'Provida', 'Uno'];
export const AFP_PRIMERA_VEZ = 'Primera vez (no tiene AFP)';
export const SALUD = ['Fonasa', 'Banmédica', 'Colmena', 'Consalud', 'Cruz Blanca', 'Esencial', 'Nueva Masvida', 'Vida Tres', 'Isalud', 'Fundación'];
export const ESTADOS_CIVILES = [
  { id: 'soltero', label: 'Soltero/a' }, { id: 'casado', label: 'Casado/a' },
  { id: 'conviviente', label: 'Conviviente civil' }, { id: 'divorciado', label: 'Divorciado/a' },
  { id: 'separado', label: 'Separado/a' }, { id: 'viudo', label: 'Viudo/a' },
];
export const TIPOS_CONTRATO = [
  { id: 'indefinido', label: 'Indefinido' },
  { id: 'plazo_fijo', label: 'Plazo fijo', ayuda: 'Indica hasta qué fecha. Máximo 1 año (2 para gerentes y profesionales).' },
  { id: 'por_obra', label: 'Por obra o faena', ayuda: 'Describe la obra: el contrato termina cuando ella termina.' },
  { id: 'honorarios', label: 'Honorarios (no es contrato de trabajo)', ayuda: 'Boleta de honorarios: sin jornada, sin AFP ni salud por la empresa.' },
];
export const GRATIFICACIONES = [
  { id: 'art50', label: 'Legal mensual: 25% del sueldo, con tope de 4,75 ingresos mínimos al año (Art. 50)', ayuda: 'Lo más común.' },
  { id: 'art47', label: '30% de las utilidades del año (Art. 47)' },
  { id: 'sin', label: 'Sin gratificación' },
  { id: 'no_se', label: 'No sé: que me recomienden' },
];
export const TIPOS_SUELDO = [{ id: 'bruto', label: 'Bruto (antes de descuentos)' }, { id: 'liquido', label: 'Líquido (lo que recibe)' }];
export const DIAS = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
export const nombreTipoContrato = (id) => TIPOS_CONTRATO.find((t) => t.id === id)?.label || id || '—';
export const nombreGratificacion = (id) => GRATIFICACIONES.find((g) => g.id === id)?.label || id || '—';
export const nombreEstadoCivil = (id) => ESTADOS_CIVILES.find((e) => e.id === id)?.label || id || '—';

export const TRABAJADOR_VACIO = {
  nombres: '', apellidoPaterno: '', apellidoMaterno: '', rut: '', fechaNacimiento: '', sexo: '', estadoCivil: '',
  nacionalidad: 'Chilena', direccion: '', comuna: '', correo: '', telefono: '',
  salud: '', afp: '',
  cargo: '', funciones: '', lugarTrabajo: '',
  tipoContrato: '', fechaInicio: '', fechaTermino: '', obra: '',
  art22: false, horasSemanales: '', dias: [], horario: '',
  sueldo: '', tipoSueldo: 'bruto', gratificacion: '', colacion: '', movilizacion: '', quincena: '',
  bonos: '', clausulas: '', mesCotizacion: '',
};

// ---------------------------------------------------------------------------
// Lectura de valores
// ---------------------------------------------------------------------------
const texto = (v, max = 300) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const textoLargo = (v, max = 4000) => String(v ?? '').replace(/\r\n/g, '\n').trim().slice(0, max);
/** «$539.000», «539000», «539.000 líquidos» → 539000. Vacío → null. */
export const leerPesos = (v) => {
  if (v === null || v === undefined || String(v).trim() === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 ? Math.round(v) : null;
  const solo = String(v).replace(/[^0-9]/g, '');
  return solo ? Number(solo) : null;
};
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const fechaValida = (f) => FECHA.test(f || '') && !Number.isNaN(Date.parse(`${f}T12:00:00Z`)) && new Date(`${f}T12:00:00Z`).toISOString().slice(0, 10) === f;
const sumarMeses = (f, m) => { const d = new Date(`${f}T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() + m); return d.toISOString().slice(0, 10); };
const edad = (nac, hoy) => {
  const [a, m, d] = nac.split('-').map(Number); const [ha, hm, hd] = hoy.split('-').map(Number);
  return ha - a - (hm < m || (hm === m && hd < d) ? 1 : 0);
};
const CORREO = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const rutValido = (r) => validateRut(String(r || ''));
export const rutLimpio = (r) => cleanRut(String(r || ''));

// ---------------------------------------------------------------------------
// VALIDAR UN TRABAJADOR. Devuelve { errores: {campo: mensaje}, avisos: [], datos }.
// `errores` frena el envío; `avisos` se muestran en la previsualización.
// ---------------------------------------------------------------------------
export function validarTrabajador(t = {}, { hoy = new Date().toISOString().slice(0, 10) } = {}) {
  const e = {};
  const avisos = [];
  const d = {
    nombres: texto(t.nombres, 120), apellidoPaterno: texto(t.apellidoPaterno, 80), apellidoMaterno: texto(t.apellidoMaterno, 80),
    rut: rutValido(t.rut) ? rutLimpio(t.rut) : texto(t.rut, 20),
    fechaNacimiento: texto(t.fechaNacimiento, 10), sexo: ['M', 'F'].includes(t.sexo) ? t.sexo : '',
    estadoCivil: ESTADOS_CIVILES.some((x) => x.id === t.estadoCivil) ? t.estadoCivil : '',
    nacionalidad: texto(t.nacionalidad, 40), direccion: texto(t.direccion, 200), comuna: texto(t.comuna, 80),
    correo: texto(t.correo, 150).toLowerCase(), telefono: texto(t.telefono, 30),
    salud: SALUD.includes(t.salud) ? t.salud : '', afp: [...AFPS, AFP_PRIMERA_VEZ].includes(t.afp) ? t.afp : '',
    cargo: texto(t.cargo, 120), funciones: textoLargo(t.funciones, 4000), lugarTrabajo: texto(t.lugarTrabajo, 250),
    tipoContrato: TIPOS_CONTRATO.some((x) => x.id === t.tipoContrato) ? t.tipoContrato : '',
    fechaInicio: texto(t.fechaInicio, 10), fechaTermino: texto(t.fechaTermino, 10), obra: texto(t.obra, 300),
    art22: t.art22 === true, horasSemanales: t.horasSemanales === '' || t.horasSemanales === null || t.horasSemanales === undefined ? null : Number(String(t.horasSemanales).replace(',', '.')),
    dias: Array.isArray(t.dias) ? DIAS.filter((x) => t.dias.includes(x)) : [], horario: texto(t.horario, 300),
    sueldo: leerPesos(t.sueldo), tipoSueldo: t.tipoSueldo === 'liquido' ? 'liquido' : 'bruto',
    gratificacion: GRATIFICACIONES.some((x) => x.id === t.gratificacion) ? t.gratificacion : '',
    colacion: leerPesos(t.colacion) || 0, movilizacion: leerPesos(t.movilizacion) || 0, quincena: leerPesos(t.quincena) || 0,
    bonos: textoLargo(t.bonos, 2000), clausulas: textoLargo(t.clausulas, 8000), mesCotizacion: texto(t.mesCotizacion, 7),
  };
  const honorarios = d.tipoContrato === 'honorarios';

  if (d.nombres.length < 2) e.nombres = 'Escribe el o los nombres.';
  if (d.apellidoPaterno.length < 2) e.apellidoPaterno = 'Escribe el primer apellido.';
  if (!rutValido(t.rut)) e.rut = 'El RUT no es válido: revisa el dígito verificador.';
  if (!fechaValida(d.fechaNacimiento)) e.fechaNacimiento = 'Indica la fecha de nacimiento.';
  else {
    const anios = edad(d.fechaNacimiento, hoy);
    if (anios < 15 || anios > 100) e.fechaNacimiento = 'Revisa la fecha de nacimiento.';
    else if (anios < 18) avisos.push(`${d.nombres || 'El trabajador'} es menor de edad (${anios} años): necesita autorización de sus padres y no puede trabajar más de 30 horas.`);
  }
  if (!d.sexo) e.sexo = 'Indica el sexo (lo pide Previred).';
  if (!d.estadoCivil) e.estadoCivil = 'Indica el estado civil.';
  if (d.nacionalidad.length < 3) e.nacionalidad = 'Indica la nacionalidad.';
  if (d.direccion.length < 5) e.direccion = 'Escribe el domicilio (calle y número).';
  if (d.comuna.length < 3) e.comuna = 'Indica la comuna.';
  // Ley 21.327: el contrato lleva el correo del trabajador.
  if (!CORREO.test(d.correo)) e.correo = 'Escribe un correo válido: el contrato lo lleva (Ley 21.327).';
  if (!honorarios) {
    if (!d.salud) e.salud = 'Elige Fonasa o la isapre.';
    if (!d.afp) e.afp = 'Elige la AFP (o «Primera vez»).';
  }
  if (d.cargo.length < 2) e.cargo = 'Escribe el cargo.';
  if (d.funciones.length < 10) e.funciones = 'Cuenta en una o dos frases qué hará: es una cláusula obligatoria del contrato.';
  if (d.lugarTrabajo.length < 3) e.lugarTrabajo = 'Indica dónde trabajará (dirección o «terreno / home office»).';
  if (!d.tipoContrato) e.tipoContrato = 'Elige el tipo de contrato.';
  if (!fechaValida(d.fechaInicio)) e.fechaInicio = 'Indica la fecha de inicio.';
  else {
    if (d.fechaInicio > sumarMeses(hoy, 6)) e.fechaInicio = 'La fecha de inicio es en más de 6 meses: revísala.';
    else if (d.fechaInicio < sumarMeses(hoy, -12)) e.fechaInicio = 'La fecha de inicio es de hace más de un año: revísala.';
    else if (d.fechaInicio < sumarMeses(hoy, -1)) avisos.push(`El contrato de ${d.nombres || 'este trabajador'} empezó hace más de un mes (${d.fechaInicio}): las cotizaciones de esos meses pueden tener multa.`);
  }
  if (d.tipoContrato === 'plazo_fijo') {
    if (!fechaValida(d.fechaTermino)) e.fechaTermino = 'Un plazo fijo necesita la fecha de término.';
    else if (fechaValida(d.fechaInicio) && d.fechaTermino <= d.fechaInicio) e.fechaTermino = 'El término tiene que ser después del inicio.';
    else if (fechaValida(d.fechaInicio) && d.fechaTermino > sumarMeses(d.fechaInicio, 24)) e.fechaTermino = 'Un plazo fijo no puede pasar de 2 años.';
    else if (fechaValida(d.fechaInicio) && d.fechaTermino > sumarMeses(d.fechaInicio, 12)) avisos.push('Más de 1 año a plazo fijo solo vale para gerentes o profesionales; si no, se vuelve indefinido.');
  } else d.fechaTermino = '';
  if (d.tipoContrato === 'por_obra' && d.obra.length < 5) e.obra = 'Describe la obra o faena.';
  if (d.tipoContrato !== 'por_obra') d.obra = '';

  if (!honorarios) {
    const max = JORNADA_MAXIMA(fechaValida(d.fechaInicio) ? d.fechaInicio : hoy);
    if (!d.art22) {
      if (!Number.isFinite(d.horasSemanales) || d.horasSemanales <= 0) e.horasSemanales = 'Indica las horas a la semana (o marca «Artículo 22»).';
      else if (d.horasSemanales > max) e.horasSemanales = `La jornada máxima hoy es de ${max} horas a la semana (Ley 21.561).`;
      if (!d.dias.length) e.dias = 'Marca los días que trabaja.';
    } else { d.horasSemanales = null; }
    if (d.sueldo === null) e.sueldo = 'Escribe el sueldo en pesos.';
    else if (d.sueldo < 20_000) e.sueldo = `¿${pesos(d.sueldo)}? Escribe el monto completo en pesos (por ejemplo 539.000).`;
    if (!d.gratificacion) e.gratificacion = 'Elige cómo se paga la gratificación.';
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(d.mesCotizacion)) e.mesCotizacion = 'Indica desde qué mes se cotiza.';
    if (d.quincena && d.sueldo && d.quincena > d.sueldo / 2) avisos.push(`El anticipo de quincena (${pesos(d.quincena)}) es más de la mitad del sueldo.`);
  } else {
    d.art22 = false; d.horasSemanales = null; d.dias = []; d.gratificacion = ''; d.mesCotizacion = '';
    if (d.sueldo === null && !d.bonos) e.sueldo = 'Indica cuánto se le paga (monto o porcentaje en «Bonos y comisiones»).';
  }
  return { errores: e, avisos, datos: d, ok: Object.keys(e).length === 0 };
}

/** Datos de la empresa que pide. `conocida` = está en el CRM; `claveUnica` = 'tenemos' | 'falta'. */
export function validarEmpresa(x = {}, { conocida = false, claveUnica = 'falta' } = {}) {
  const e = {};
  const d = {
    rut: rutValido(x.rut) ? rutLimpio(x.rut) : texto(x.rut, 20),
    razonSocial: texto(x.razonSocial, 200), correo: texto(x.correo, 150).toLowerCase(), telefono: texto(x.telefono, 30),
    contacto: texto(x.contacto, 120),
    rutRepresentante: rutValido(x.rutRepresentante) ? rutLimpio(x.rutRepresentante) : texto(x.rutRepresentante, 20),
    claveUnica: String(x.claveUnica ?? '').trim().slice(0, 100),
    claveUnicaCambio: x.claveUnicaCambio === true,
  };
  if (!rutValido(x.rut)) e.rut = 'El RUT de la empresa no es válido.';
  if (!conocida && d.razonSocial.length < 3) e.razonSocial = 'Escribe la razón social (o tu nombre, si eres persona natural).';
  if (!CORREO.test(d.correo)) e.correo = 'Escribe un correo para avisarte cuando el contrato esté listo.';
  if (d.contacto.length < 3) e.contacto = 'Escribe tu nombre.';
  if (!rutValido(x.rutRepresentante)) e.rutRepresentante = 'El RUT del representante legal no es válido.';
  // La Clave Única: si no la tenemos, se pide. Si la tenemos, solo si cambió.
  const pide = claveUnica !== 'tenemos' || d.claveUnicaCambio;
  if (pide && d.claveUnica.length < 4) e.claveUnica = claveUnica === 'tenemos' ? 'Escribe la Clave Única nueva.' : 'Escribe la Clave Única del representante legal: la necesitamos para registrar el contrato en la Dirección del Trabajo.';
  if (!pide) d.claveUnica = '';
  return { errores: e, datos: d, ok: Object.keys(e).length === 0 };
}

/** Nombre completo para listas. */
export const nombreTrabajador = (t = {}) => [t.nombres, t.apellidoPaterno, t.apellidoMaterno].map((x) => String(x || '').trim()).filter(Boolean).join(' ');

/** La jornada en una línea: «42 h · Lunes a Viernes · 09:00 a 18:00». */
export const jornadaEnTexto = (t = {}) => {
  if (t.tipoContrato === 'honorarios') return 'Sin jornada (honorarios)';
  if (t.art22) return 'Artículo 22 (sin límite de jornada)';
  const dias = Array.isArray(t.dias) ? t.dias : [];
  const seguidos = dias.length > 2 && DIAS.indexOf(dias[dias.length - 1]) - DIAS.indexOf(dias[0]) === dias.length - 1;
  const d = seguidos ? `${dias[0]} a ${dias[dias.length - 1]}` : dias.join(', ');
  return [t.horasSemanales ? `${String(t.horasSemanales).replace('.', ',')} h semanales` : null, d || null, t.horario || null].filter(Boolean).join(' · ');
};

// ---------------------------------------------------------------------------
// DE LA SOLICITUD A LA FICHA DEL TRABAJADOR (RRHH). Lo que rem_trabajador acepta.
// ---------------------------------------------------------------------------
export function fichaDesdeSolicitud(d = {}) {
  const tipo = { indefinido: 'indefinido', plazo_fijo: 'plazo_fijo', por_obra: 'por_obra' }[d.tipoContrato] || null;
  return {
    nombres: d.nombres || '', apellidoPaterno: d.apellidoPaterno || '', apellidoMaterno: d.apellidoMaterno || '',
    rut: d.rut || '', fechaNacimiento: d.fechaNacimiento || null, estadoCivil: d.estadoCivil || null,
    sexo: d.sexo || null, nacionalidad: d.nacionalidad || null,
    direccion: d.direccion || '', comuna: d.comuna || '', telefono: d.telefono || '', email: d.correo || '',
    salud: d.salud || '', afp: d.afp === AFP_PRIMERA_VEZ ? '' : (d.afp || ''),
    fechaIngreso: d.fechaInicio || null, fechaTermino: d.fechaTermino || null, tipoContrato: tipo,
    cargo: d.cargo || '', sueldoBase: d.tipoSueldo === 'liquido' ? 0 : (d.sueldo || 0),
    gratificacionTipo: d.gratificacion === 'art50' ? 'tope_475' : 'no',
    tipoJornada: d.art22 ? 'art22' : null,
  };
}

// ---------------------------------------------------------------------------
// LA PLANILLA DEL GOOGLE FORM. Se pega tal cual (copiar desde Google Sheets da
// texto separado por tabulaciones, con comillas cuando una celda tiene saltos).
// ---------------------------------------------------------------------------
const sinTildes = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

/** TSV con comillas → filas de celdas. */
export function leerTsv(textoPlanilla) {
  const s = String(textoPlanilla || '').replace(/\r\n?/g, '\n');
  const filas = []; let fila = []; let celda = ''; let comillas = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (comillas) {
      if (c === '"' && s[i + 1] === '"') { celda += '"'; i++; } else if (c === '"') comillas = false; else celda += c;
    } else if (c === '"' && celda === '') comillas = true;
    else if (c === '\t') { fila.push(celda); celda = ''; } else if (c === '\n') { fila.push(celda); filas.push(fila); fila = []; celda = ''; } else celda += c;
  }
  if (celda !== '' || fila.length) { fila.push(celda); filas.push(fila); }
  return filas.filter((f) => f.some((x) => String(x).trim() !== ''));
}

// La columna de la planilla → el campo. Por el comienzo del título (sin tildes).
const COLUMNAS = [
  ['pagado', /^pagado/], ['realizado', /^realizado/], ['marca', /^marca temporal/],
  ['empresaRazon', /^razon social/], ['empresaRut', /^rut de la empresa/],
  ['nombre', /^nombre del trabajador/], ['rut', /^rut del trabajador/], ['fechaNacimiento', /^fecha de nacimiento/],
  ['sexo', /^sexo/], ['estadoCivil', /^estado civil/], ['nacionalidad', /^nacionalidad/], ['direccion', /^domicilio/],
  ['correo', /^mail/], ['salud', /^prevision de salud/], ['afp', /^afp/], ['sueldo', /^sueldo/],
  ['gratificacionLegal', /^gratificacion legal/], ['cargo', /^cargo/], ['lugarTrabajo', /^direccion de donde/],
  ['tipoContrato', /^tipo de contrato/], ['fechaInicio', /^fecha de inicio/], ['telefono', /^telefono/],
  ['puntuacion', /^puntuacion/], ['horas', /^cantidad de horas/], ['distribucion', /^distribucion/],
  ['quincena', /^pago de quincena/], ['bonos', /^bonos/], ['clausulas', /^otras clausulas/],
  ['gratificacionPago', /^pago de gratificaciones/], ['mesCotizacion', /^desde que mes/],
  ['rutRepresentante', /^rut del representante/], ['claveUnica', /^clave unica/],
];

/** «2/7/2024 18:50:03» → «2024-07-02 18:50:03». «1/11/0024» → null. */
export const fechaDePlanilla = (v) => {
  const m = String(v || '').trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  if (!m) return null;
  const [, d, mes, a, h = '12', mi = '00', se = '00'] = m;
  const f = `${a}-${mes.padStart(2, '0')}-${d.padStart(2, '0')}`;
  if (Number(a) < 2000 || !fechaValida(f)) return null;
  return m[4] ? `${f} ${h.padStart(2, '0')}:${mi}:${se}` : f;
};
const siNo = (v) => { const t = sinTildes(v); return t === 'si' ? true : t === 'no' ? false : null; };
const tipoDePlanilla = (v) => {
  const t = sinTildes(v);
  if (!t) return '';
  if (/honorario/.test(t)) return 'honorarios';
  if (/indefinid/.test(t)) return 'indefinido';
  if (/obra|faena/.test(t)) return 'por_obra';
  if (/plazo|dias|mes|fijo|semanal/.test(t)) return 'plazo_fijo';
  return '';
};
const sexoDePlanilla = (v) => { const t = sinTildes(v); return /^(f|mujer|femen)/.test(t) ? 'F' : /^(m|hombre|mascu|mscu)/.test(t) ? 'M' : ''; };
const civilDePlanilla = (v) => {
  const t = sinTildes(v);
  if (/^solt|^solr/.test(t)) return 'soltero';
  if (/^cas/.test(t)) return 'casado';
  if (/^divor/.test(t)) return 'divorciado';
  if (/^viud/.test(t)) return 'viudo';
  if (/^convi/.test(t)) return 'conviviente';
  if (/^separ/.test(t)) return 'separado';
  return '';
};
const afpDePlanilla = (v) => {
  const t = sinTildes(v).replace(/^afp\s+/, '').replace(/\s/g, '');
  if (!t) return '';
  if (/primera/.test(t)) return AFP_PRIMERA_VEZ;
  if (/habita/.test(t)) return 'Habitat';
  if (/vital/.test(t)) return 'PlanVital';
  return AFPS.find((a) => t.startsWith(sinTildes(a).replace(/\s/g, ''))) || '';
};
const saludDePlanilla = (v) => {
  const t = sinTildes(v);
  if (!t) return '';
  if (/fon/.test(t)) return 'Fonasa';
  return SALUD.find((s) => t.includes(sinTildes(s))) || '';
};

/**
 * La planilla pegada → { filas, columnasFaltantes }. Cada fila trae lo que se
 * pudo leer y `original` con TODAS las celdas por título: los formularios
 * viejos tenían otras preguntas y las columnas no siempre calzan, así que nada
 * se pierde. La Clave Única viene aparte (`claveUnica`) y nunca va en `original`.
 */
export function leerPlanillaContratos(textoPlanilla) {
  const filas = leerTsv(textoPlanilla);
  if (!filas.length) return { filas: [], columnasFaltantes: ['todas'] };
  const titulos = filas[0].map((t) => String(t || '').replace(/\s+/g, ' ').trim());
  const indice = {};
  titulos.forEach((t, i) => {
    const n = sinTildes(t);
    const c = COLUMNAS.find(([campo, re]) => indice[campo] === undefined && re.test(n));
    if (c) indice[c[0]] = i;
  });
  const faltan = ['empresaRut', 'nombre', 'rut'].filter((c) => indice[c] === undefined);
  if (faltan.length) return { filas: [], columnasFaltantes: faltan };

  const res = filas.slice(1).map((celdas, n) => {
    const v = (campo) => (indice[campo] === undefined ? '' : String(celdas[indice[campo]] ?? '').trim());
    const original = {};
    titulos.forEach((t, i) => {
      if (!t || i === indice.claveUnica) return;
      const x = String(celdas[i] ?? '').trim();
      if (x) original[t] = x.slice(0, 8000);
    });
    const avisos = [];
    const marca = fechaDePlanilla(v('marca'));
    // En algunas filas la «marca temporal» trae las funciones del cargo.
    const funcionesEnMarca = !marca && v('marca').length > 20 ? v('marca') : '';
    if (!marca) avisos.push('Sin fecha de envío');
    const empresaRut = rutLimpio(v('empresaRut').replace(/^rut:\s*/i, ''));
    if (!rutValido(empresaRut)) avisos.push(`RUT de empresa inválido (${v('empresaRut') || 'vacío'})`);
    const rut = rutLimpio(v('rut'));
    if (!rutValido(rut)) avisos.push(`RUT del trabajador inválido (${v('rut') || 'vacío'})`);
    const nombre = v('nombre').replace(/\s+/g, ' ');
    const partes = nombre.split(' ').filter(Boolean);
    // «Nombre1 Nombre2 Apellido1 Apellido2»: con 4 o más palabras, las dos últimas son apellidos.
    const corte = partes.length >= 4 ? partes.length - 2 : 1;
    const nac = fechaDePlanilla(v('fechaNacimiento'));
    const inicio = fechaDePlanilla(v('fechaInicio'));
    const horas = Number(String(v('horas')).replace(',', '.').replace(/[^0-9.]/g, ''));
    // «500», «848.25», «1»: la planilla vieja pedía el sueldo en miles (y a veces
    // con decimales). No se adivina: queda vacío, con aviso, y el texto en `original`.
    const enMiles = /^\$?\s*\d{1,4}([.,]\d{1,2})?\s*$/.test(v('sueldo'));
    const sueldo = enMiles ? null : leerPesos(v('sueldo'));
    const datos = {
      nombres: partes.slice(0, corte).join(' '), apellidoPaterno: partes[corte] || '', apellidoMaterno: partes.slice(corte + 1).join(' '),
      rut: rutValido(rut) ? rut : v('rut'),
      fechaNacimiento: nac ? nac.slice(0, 10) : '', sexo: sexoDePlanilla(v('sexo')), estadoCivil: civilDePlanilla(v('estadoCivil')),
      nacionalidad: v('nacionalidad'), direccion: v('direccion'), comuna: '', correo: v('correo').toLowerCase(), telefono: v('telefono'),
      salud: saludDePlanilla(v('salud')), afp: afpDePlanilla(v('afp')),
      cargo: v('cargo'), funciones: funcionesEnMarca, lugarTrabajo: v('lugarTrabajo'),
      tipoContrato: tipoDePlanilla(v('tipoContrato')), fechaInicio: inicio ? inicio.slice(0, 10) : '', fechaTermino: '', obra: '',
      art22: /art(iculo)?\.?\s*22/i.test(`${v('horas')} ${v('distribucion')}`),
      horasSemanales: Number.isFinite(horas) && horas > 0 && horas <= 45 ? horas : null, dias: [], horario: v('distribucion'),
      // «500» en la planilla vieja era $500.000: se deja como vino y se avisa.
      sueldo, tipoSueldo: /liquid/i.test(v('sueldo')) ? 'liquido' : 'bruto',
      gratificacion: '', colacion: 0, movilizacion: 0, quincena: leerPesos(v('quincena')) || 0,
      bonos: v('bonos'), clausulas: v('clausulas'), mesCotizacion: '',
    };
    if (enMiles) avisos.push(`Sueldo «${v('sueldo')}»: en la planilla vieja era en miles; revisar`);
    return {
      n: n + 2, // la fila de la planilla (1 = títulos)
      pagado: siNo(v('pagado')), realizado: siNo(v('realizado')), enviadoAt: marca,
      empresa: { rut: rutValido(empresaRut) ? empresaRut : v('empresaRut'), razonSocial: v('empresaRazon').replace(/^raz[oó]n social:\s*/i, '').replace(/\s+/g, ' ').trim() },
      rutRepresentante: rutValido(v('rutRepresentante')) ? rutLimpio(v('rutRepresentante')) : '',
      claveUnica: v('claveUnica'),
      datos, original, avisos,
      // Para no importar dos veces la misma fila.
      llave: [marca || v('marca').slice(0, 40), rutLimpio(v('rut')) || nombre.toUpperCase(), empresaRut].join('|'),
    };
  });
  return { filas: res, columnasFaltantes: [] };
}

export { formatRut };
