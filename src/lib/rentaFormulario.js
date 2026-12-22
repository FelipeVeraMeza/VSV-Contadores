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

// OTROS INGRESOS DE CADA SOCIO · 10-12-2026
export const TIPOS_INGRESO = ['Sueldo', 'Honorarios', 'Arriendos', 'Pensión', 'Inversiones o dividendos', 'Otro'];
export const MAX_INGRESOS = 6;
export const MAX_ARRIENDOS = 6;
// DATOS BANCARIOS DE LA EMPRESA · 21-12-2026 (pedido de Simple Pyme): la
// cuenta a nombre de la empresa donde el SII deposita la devolución de la renta.
export const BANCOS = [
  'Banco de Chile / Edwards', 'BancoEstado', 'Santander', 'BCI / MACH', 'Scotiabank', 'Itaú', 'BICE', 'Security',
  'Falabella', 'Ripley', 'Internacional', 'Consorcio', 'Coopeuch', 'Tenpo', 'Mercado Pago', 'Otro',
];
export const TIPOS_CUENTA = ['Cuenta corriente', 'Cuenta vista / CuentaRUT', 'Cuenta de ahorro'];
/** La cuenta sola: la usan el formulario entero, el cliente que solo debe la cuenta y el equipo. */
export const validarCuenta = (f) => {
  const x = f && typeof f === 'object' ? f : {};
  const errores = {};
  const banco = BANCOS.includes(x.banco) ? x.banco : null;
  if (!banco) errores.banco = 'Elige el banco.';
  const tipoCuenta = TIPOS_CUENTA.includes(x.tipoCuenta) ? x.tipoCuenta : null;
  if (!tipoCuenta) errores.tipoCuenta = 'Elige el tipo de cuenta.';
  const numeroCuenta = String(x.numeroCuenta ?? '').replace(/[\s.\-]/g, '');
  if (!/^\d{4,20}$/.test(numeroCuenta)) errores.numeroCuenta = 'Escribe el número de cuenta (solo números).';
  return { errores, datosBancarios: { banco, tipoCuenta, numeroCuenta: numeroCuenta || null } };
};
const pesosCL = (n) => `$${Number(n || 0).toLocaleString('es-CL')}`;
/** El texto para el Excel y el equipo: «Socio 2 (12345678-5): Sueldo $9.600.000, Arriendos $2.400.000». */
export const detalleIngresos = (socios = []) => socios
  .map((s, k) => (s?.otrosIngresos && s.ingresos?.length
    ? `Socio ${k + 1}${s.rut ? ` (${s.rut})` : ''}: ${s.ingresos.map((x) => `${x.tipo || 'Sin tipo'} ${pesosCL(x.monto)}`).join(', ')}`
    : null))
  .filter(Boolean).join('; ');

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

// LOS AÑOS QUE SE PUEDEN DECLARAR · 15-12-2026
// Pedido de Simple Pyme: se contrata el F22 de UN año tributario, y puede ser
// uno atrasado (2026, 2025, 2024…). El del año en curso y los 5 anteriores.
// Un pago = un año: el cliente del CRM entra al año de la clave que le llegó
// al pagar; la externa elige uno y deja pendiente uno solo.
export const ANIOS_ATRAS = 5;
export const aniosTributarios = (hoy = hoyChile()) => {
  const actual = anioTributarioActual(hoy);
  return Array.from({ length: ANIOS_ATRAS + 1 }, (_, i) => actual - i);
};
/** El año si es uno de los que se pueden declarar; si no, null. */
export const anioTributarioValido = (v, hoy = hoyChile()) => {
  const n = Number(v);
  return Number.isInteger(n) && aniosTributarios(hoy).includes(n) ? n : null;
};
/** «Año tributario 2027 (renta 2026)»: como se nombra un año en una lista. */
export const nombreAnioTributario = (anioTributario) => `Año tributario ${anioTributario} (renta ${anioDeLaRenta(anioTributario)})`;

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
  // OTROS INGRESOS · 10-12-2026: cada socio dice si tuvo y cuáles (tipo y
  // monto del año). El formulario anterior (sin `formato: 2`) mandaba un texto
  // libre para todos: se sigue aceptando. Con el nuevo, el texto se arma solo.
  let otrosIngresos;
  let detalleOtrosIngresos;
  if (f.formato === 2) {
    socios.forEach((fila, k) => {
      const i = k + 1;
      const s = (Array.isArray(f.socios) ? f.socios[k] : null) || {};
      fila.ingresos = [];
      if (typeof s.otrosIngresos !== 'boolean') { e[`otrosIngresosSocio${i}`] = 'Elige una opción.'; fila.otrosIngresos = null; return; }
      fila.otrosIngresos = s.otrosIngresos;
      if (!s.otrosIngresos) return;
      const lista = (Array.isArray(s.ingresos) ? s.ingresos : []).slice(0, MAX_INGRESOS);
      if (!lista.length) e[`ingresosSocio${i}`] = 'Agrega al menos un ingreso.';
      lista.forEach((x, j) => {
        const tipo = TIPOS_INGRESO.includes(x?.tipo) ? x.tipo : null;
        if (!tipo) e[`tipoIngreso${i}_${j + 1}`] = 'Elige de qué es.';
        fila.ingresos.push({ tipo, monto: monto(`montoIngreso${i}_${j + 1}`, x?.monto) });
      });
    });
    otrosIngresos = socios.some((x) => x.otrosIngresos === true);
    detalleOtrosIngresos = detalleIngresos(socios);
  } else {
    otrosIngresos = siNo('otrosIngresos');
    detalleOtrosIngresos = otrosIngresos ? texto(f.detalleOtrosIngresos, 1000) : '';
    if (otrosIngresos && !detalleOtrosIngresos) e.detalleOtrosIngresos = 'Indica qué socio y cuánto recibió en el año.';
  }

  const trabajadores = leerMonto(f.trabajadores);
  if (trabajadores === null || trabajadores > 10000) e.trabajadores = 'Escribe cuántos trabajadores tuvo. Si no hubo, pon 0.';
  const remuneraciones = trabajadores ? monto('remuneraciones', f.remuneraciones) : 0;

  // HONORARIOS · 10-12-2026: solo Sí o No (sin monto). Un envío del
  // formulario anterior (sin la pregunta) se acepta como antes y queda sin dato.
  const pagaHonorarios = 'pagaHonorarios' in f ? siNo('pagaHonorarios') : null;

  // VARIOS ARRIENDOS · 10-12-2026: con la lista `arriendos`, cada propiedad
  // lleva su total, ROL y propietario. Sin la lista (un solo arriendo, como
  // antes) se lee igual que siempre. `arriendo`, `rolPropiedad` y
  // `rutPropietario` quedan con el total y lo de cada uno, para el Excel.
  const pagaArriendo = siNo('pagaArriendo');
  let arriendos = null;
  let arriendo = 0;
  let rolPropiedad = '';
  let rutPropietario = null;
  if (Array.isArray(f.arriendos)) {
    arriendos = [];
    if (pagaArriendo) {
      const lista = f.arriendos.slice(0, MAX_ARRIENDOS);
      if (!lista.length) e.arriendos = 'Agrega al menos un arriendo.';
      lista.forEach((a, j) => {
        const n = j + 1;
        const rol = texto(a?.rol, 40);
        if (!rol) e[`rolPropiedad${n}`] = 'Escribe el ROL. Sale en el contrato o en la contribución.';
        arriendos.push({ monto: monto(`arriendo${n}`, a?.monto), rol, rutPropietario: rut(`rutPropietario${n}`, a?.rutPropietario) });
      });
      arriendo = arriendos.reduce((t, a) => t + (a.monto || 0), 0);
      rolPropiedad = arriendos.map((a) => a.rol).filter(Boolean).join('; ');
      rutPropietario = arriendos.map((a) => a.rutPropietario).filter(Boolean).join('; ') || null;
    }
  } else if (pagaArriendo) {
    arriendo = monto('arriendo', f.arriendo);
    rolPropiedad = texto(f.rolPropiedad, 40);
    if (!rolPropiedad) e.rolPropiedad = 'Escribe el ROL. Sale en el contrato o en la contribución.';
    rutPropietario = rut('rutPropietario', f.rutPropietario);
  }

  const gastosNoFacturados = monto('gastosNoFacturados', f.gastosNoFacturados);

  // DATOS BANCARIOS · 21-12-2026: obligatorios en el formulario nuevo. Un envío
  // de la página anterior (sin la pregunta) se acepta como antes, sin el dato.
  let datosBancarios = null;
  if ('banco' in f || 'tipoCuenta' in f || 'numeroCuenta' in f) {
    const cuenta = validarCuenta(f);
    Object.assign(e, cuenta.errores);
    ({ datosBancarios } = cuenta);
  }

  const claves = { ...clavesSocios };
  if (clave(f.claveEmpresa)) claves.empresa = clave(f.claveEmpresa);
  if (clave(f.claveRepresentante)) claves.representante = clave(f.claveRepresentante);

  return {
    errores: e,
    datos: {
      correo: correo || null, rutRepresentante, repEsSocio, cantidadSocios, socios,
      participaOtras, otrosIngresos, detalleOtrosIngresos,
      trabajadores, remuneraciones, pagaHonorarios, pagaArriendo, arriendo, rolPropiedad, rutPropietario, ...(arriendos ? { arriendos } : {}),
      gastosNoFacturados, ...(datosBancarios ? { datosBancarios } : {}), clavesEnviadas: Object.keys(claves),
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
  // 16-12-2026: un cliente sin clave en el link no entra; que sepa cuál es.
  ...(/[?&]clave=/.test(String(enlace)) ? [] : ['Si ya contrataste tu renta con nosotros, te pedirá la clave de acceso que te llegó por correo. Si no la encuentras, respóndenos por aquí y te la mandamos.']),
  'Toma unos 5 minutos. Si tienes dudas, respóndenos por aquí.',
  'Equipo Simple Pyme',
].join('\n\n');

/** A quien ya respondió y solo le falta la cuenta (21-12-2026): no se le pide llenar todo de nuevo. */
export const mensajeCuentaRenta = ({ anio, enlace, razonSocial = null }) => [
  'Hola, ¿cómo estás?',
  `Ya recibimos tus respuestas de la Operación Renta ${anio - 1}${razonSocial ? ` de ${razonSocial}` : ''}. Solo nos falta la cuenta bancaria de la empresa, donde el SII deposita la devolución si corresponde.`,
  'Entra a este link y completa el banco, el tipo y el número de cuenta. No tienes que llenar el formulario de nuevo:',
  enlace,
  'La cuenta tiene que estar a nombre de la empresa. Si tienes dudas, respóndenos por aquí.',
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
    '¿Pagó Boletas de Honorarios?': d.pagaHonorarios == null ? '' : siNoTexto(d.pagaHonorarios),
    'Total Pagado Arriendo ($)': d.arriendo ?? 0,
    'ROL Propiedad': d.rolPropiedad || '',
    'RUT Propietario': d.rutPropietario || '',
    'Gastos No Facturados ($)': d.gastosNoFacturados ?? 0,
    'Banco (devolución)': d.datosBancarios?.banco || '',
    'Tipo de Cuenta': d.datosBancarios?.tipoCuenta || '',
    'N° de Cuenta': d.datosBancarios?.numeroCuenta || '',
  });
  for (let i = 1; i <= maxSocios; i++) fila[`Total Retiros Socio ${i} ($)`] = socios[i - 1] ? socios[i - 1].retiros : '';
  fila['Envío N°'] = r.version;
  fila['Revisado'] = r.revisadoAt ? `Sí${r.revisadoPor ? ` · ${r.revisadoPor}` : ''}` : 'No';
  return fila;
};

// ---------------------------------------------------------------------------
// LA AYUDA DE CADA PREGUNTA · 10-12-2026
// ---------------------------------------------------------------------------
// El «?» al lado de cada pregunta de la página pública: qué es, qué poner y un
// ejemplo, para que el cliente no se pierda. La llave es el id del campo sin el
// número del socio (retiros1 → retiros). El equipo corrige los textos ACÁ.
export const AYUDA_RENTA = {
  anioTributario: { que: 'El año de los datos que declaras. La Renta 2026 son las cifras de enero a diciembre de 2026 y se presenta al SII en abril de 2027 (año tributario 2027).', poner: 'Uno o varios años. Por cada año llenas un formulario aparte, con las cifras de ese año.', ejemplo: 'Renta 2026 y Renta 2025 → dos formularios' },
  razonSocial: { que: 'El nombre legal de la empresa, tal como aparece en el SII.', poner: 'El nombre completo, con SpA, Ltda. o EIRL al final.', ejemplo: 'Constructora Los Andes SpA' },
  correo: { que: 'El correo donde te escribimos sobre tu renta.', poner: 'Uno que revises seguido. Puede ser personal o de la empresa.', ejemplo: 'contacto@miempresa.cl' },
  claveEmpresa: { que: 'La clave con que la empresa entra a sii.cl (no la del banco).', poner: 'La usamos para revisar sus documentos y presentar la declaración. Se guarda cifrada.' },
  rutRepresentante: { que: 'El RUT de la persona que firma por la empresa ante el SII.', poner: 'Su RUT con dígito verificador.', ejemplo: '12.345.678-5' },
  claveRepresentante: { que: 'La clave personal del SII del representante legal (la que usa con su propio RUT).', poner: 'Se guarda cifrada y solo la usa el equipo para tu declaración.' },
  contabilidadSimplePyme: { que: 'Si durante el año Simple Pyme llevó la contabilidad de la empresa.', poner: 'Sí, si somos tus contadores. No, si la llevó otra persona o nadie.' },
  fechaInicioActividades: { que: 'El día en que la empresa dio inicio de actividades en el SII.', poner: 'Sale en la carpeta tributaria o en Mi SII. Si no la sabes exacta, pon la más cercana.' },
  tipoContabilidad: { que: 'Cómo se llevan las cuentas de la empresa.', poner: 'Completa: con libros contables y balance. Simplificada: solo compras, ventas, ingresos y gastos. Si no sabes, elige «No sé».' },
  tieneBalance: { que: 'Si alguien preparó el balance de la empresa al 31 de diciembre.', poner: 'Sí, si tu contador te entregó un balance del año. Si no sabes, marca No.' },
  regimenTributario: { que: 'Las reglas con que la empresa paga impuestos. Lo eligió al iniciar actividades.', poner: 'Sale en la carpeta tributaria o en Mi SII. El más común en pymes es Pro Pyme Transparente. Si no sabes, elige «No sé» y lo revisamos.' },
  detallePendientes: { que: 'Deudas, convenios de pago o multas que la empresa tenga con el SII.', poner: 'Qué es y de cuándo. Si no tiene, déjalo en blanco.', ejemplo: 'Convenio de pago del IVA de marzo, 6 cuotas' },
  cantidadSocios: { que: 'Las personas o empresas dueñas de la empresa (salen en la escritura).', poner: 'Cuántas son. Si eres el único dueño, es 1.' },
  repEsSocio: { que: 'Si quien firma por la empresa también es dueño.', poner: 'Sí, si es socio. No, si es un gerente o administrador sin participación: ahí te pedimos el RUT de cada socio.' },
  rutSocio: { que: 'El RUT del socio (persona o empresa).', poner: 'El RUT con dígito verificador.', ejemplo: '12.345.678-5' },
  claveSocio: { que: 'La clave personal del SII del socio.', poner: 'La necesitamos para su declaración personal. Si no la tienes, déjala en blanco.' },
  retiros: { que: 'Todo el dinero que el socio sacó de la empresa para él durante el año: transferencias a su cuenta o gastos personales pagados con plata de la empresa.', poner: 'El total del año. No incluye su sueldo si tiene contrato. Si no sacó nada, pon 0.', ejemplo: '$400.000 al mes → 4.800.000' },
  participaOtras: { que: 'Si algún socio es dueño o accionista de otra empresa.', poner: 'Sí o No. Cambia cómo se calcula su impuesto personal.' },
  otrosIngresos: { que: 'Plata que los socios ganaron fuera de esta empresa: sueldos, honorarios, arriendos, pensiones o inversiones.', poner: 'Sí o No. Si es Sí, te preguntamos quién y cuánto.' },
  detalleOtrosIngresos: { que: 'Quién recibió esos otros ingresos y cuánto en el año.', poner: 'El socio, de qué es y el total del año.', ejemplo: 'Ana Soto, sueldo, $9.600.000' },
  otrosIngresosSocio: { que: 'Plata que este socio ganó fuera de esta empresa durante el año: sueldo, honorarios, arriendos, pensión o inversiones.', poner: 'Sí o No. Si es Sí, agrega cada ingreso con su monto del año.' },
  tipoIngreso: { que: 'De dónde viene ese ingreso.', poner: 'Sueldo (con contrato), Honorarios (boletas), Arriendos, Pensión, Inversiones o dividendos, u Otro.' },
  montoIngreso: { que: 'Cuánto recibió el socio por ese ingreso en todo el año.', poner: 'El total bruto del año. Si es un sueldo, el «total haberes» de las liquidaciones sumadas.', ejemplo: '$800.000 al mes → 9.600.000' },
  trabajadores: { que: 'Personas con contrato de trabajo en la empresa durante el año, aunque haya sido solo unos meses.', poner: 'Cuántas fueron. No cuentes a quienes te dieron boleta de honorarios: van más abajo. Si no hubo, pon 0.' },
  remuneraciones: { que: 'Lo que la empresa pagó en sueldos durante el año.', poner: 'La suma de los sueldos brutos (el «total haberes» de las liquidaciones).', ejemplo: '1 trabajador de $600.000 al mes → 7.200.000' },
  pagaHonorarios: { que: 'Si la empresa le pagó a alguien que trabajó sin contrato y le dio boleta de honorarios.', poner: 'Sí, si la empresa recibió al menos una boleta de honorarios en el año. No, si no hubo.' },
  pagaArriendo: { que: 'Si la empresa arrienda un inmueble (oficina, local o bodega) donde funciona.', poner: 'Sí o No. Si es Sí, te pedimos el monto y los datos de cada propiedad. La oficina virtual NO cuenta: es un servicio, no el arriendo de un inmueble.' },
  arriendo: { que: 'Lo que la empresa pagó de arriendo por esta propiedad en el año.', poner: 'El total del año. Si arrienda más de una propiedad, agrega cada una con «+ Agregar otro arriendo». No incluyas la oficina virtual.', ejemplo: '$300.000 al mes → 3.600.000' },
  rolPropiedad: { que: 'El número con que el SII identifica la propiedad.', poner: 'Sale en el contrato de arriendo o en el aviso de contribuciones.', ejemplo: '1234-56' },
  rutPropietario: { que: 'El RUT del dueño de la propiedad (a quien le pagas el arriendo).', poner: 'El RUT con dígito verificador.', ejemplo: '12.345.678-5' },
  gastosNoFacturados: { que: 'Gastos de la empresa que pagaste sin recibir factura.', poner: 'El total del año. Si no hubo, pon 0.', ejemplo: 'Compras en la feria o pagos a personas sin boleta' },
  banco: { que: 'El banco de la cuenta de la EMPRESA (a nombre de la empresa, con su RUT). Si la renta tiene devolución de impuestos, el SII la deposita en esa cuenta.', poner: 'El banco de la cuenta de la empresa. No pongas una cuenta personal de un socio.' },
  tipoCuenta: { que: 'El tipo de la cuenta de la empresa.', poner: 'Corriente, vista o CuentaRUT, o de ahorro. Sale en la cartola o en la app del banco.' },
  numeroCuenta: { que: 'El número de la cuenta de la empresa donde se deposita la devolución de la renta.', poner: 'Solo los números, sin puntos ni guiones.', ejemplo: '12345678' },
};
/** La ayuda de un campo por su id (retiros2 → retiros, repEsSocio-si → repEsSocio). */
export const ayudaRenta = (id) => AYUDA_RENTA[String(id || '').replace(/-si$/, '').replace(/[\d_]+$/, '')] || null;
