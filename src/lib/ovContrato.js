// OFICINA VIRTUAL · PLANTILLA DEL CONTRATO · versión OV-2026-11-16
// ----------------------------------------------------------------------------
// FUENTE (16-11-2026): «Simple_Pyme_Contrato_Domicilio.pdf» y
// «Simple_Pyme_Contrato_Con_Poder.pdf» de Matías, que REEMPLAZAN en todas
// partes (landing y contratos del equipo) al contrato de 17 cláusulas del
// 20-10-2026 (OV-2026-10-20 / OV-2026-11-12, decisión de Felipe del 16-11).
//
// Son el mismo contrato: 18 cláusulas + «Integridad, anexos, jurisdicción y
// firmas» + el ANEXO A (giros y datos del plan) con la suscripción. El «Con
// Poder» suma al título «Y PODER ESPECIAL PARA TRÁMITES MUNICIPALES Y
// NOTARIALES», la cláusula 19ª «Mandato especial para gestiones municipales y
// notariales» (la de integridad pasa a 20ª) y la nota final de formalización.
// Va con poder cuando el cliente contrata la tramitación de la patente (la casilla
// del editor del equipo o el servicio extra «Tramitación de patente» de la landing).
//
// Los {{CAMPOS}} del modelo salen de los datos del expediente:
//   RAZON_SOCIAL_CLIENTE, RUT_CLIENTE, NOMBRE/RUT_REPRESENTANTE, DOMICILIO_REAL
//   (calle, comuna y región de donde vive el representante), EMAIL, TELEFONO,
//   FOLIO_CONTRATO (el código OV-…), FECHA_FIRMA (la del contrato), PLAN,
//   PLAZO_MESES, PRECIO_NETO/MONTO_IVA/PRECIO_TOTAL, FECHA_INICIO/TERMINO,
//   EMAIL_SIMPLE_PYME, LISTADO DE GIROS (lista del SII) y DESCRIPCION_OPERACION_
//   Y_LUGAR_REAL (dato nuevo y obligatorio desde el 16-11: `operacion`).
//
// Persona natural (decisión de Matías del 20-10-2026, «Juan Pérez no puede
// representar a Juan Pérez»): sin «representada, si corresponde, por…» en la
// comparecencia ni «debidamente representada por…» en el mandato; firma con
// su nombre y su C.I.
//
// EL TEXTO NO SE REDACTA POR CUENTA PROPIA. Un cambio de texto es una versión
// nueva: los contratos ya generados conservan la suya en
// `ov_solicitud.contrato_version` y en el PDF guardado.
// Archivo puro: arma los párrafos; el PDF lo hace src/services/ov/contratoPdf.js.
// ============================================================================
import { fechaEnPalabras, planOv, PLAN_ANUAL, pesos } from './ovSolicitud.js';
import { formatRut } from './rut.js';
import { regionOficial } from './comunasChile.js';

// Las plantillas anteriores (solo para leer lo ya generado: no se usan más).
export const VERSION_CONTRATO = 'OV-2026-10-20';
export const VERSION_CONTRATO_PLURIANUAL = 'OV-2026-11-12';

export const VERSION_CONTRATO_DOMICILIO = 'OV-2026-11-16';
export const VERSION_CONTRATO_PODER = 'OV-2026-11-16-P';
// CONTRATOS HECHOS POR EL EQUIPO (14-11-2026): se puede agregar una cláusula de
// «acuerdos especiales»; con ella el texto cambia y la versión lleva «+AE».
export const SUFIJO_ACUERDOS = '+AE';

/** La versión de la plantilla vigente para ese contrato. */
export const versionDelContrato = ({ conPoder = false, acuerdos = '' } = {}) =>
  `${conPoder ? VERSION_CONTRATO_PODER : VERSION_CONTRATO_DOMICILIO}${String(acuerdos || '').trim() ? SUFIJO_ACUERDOS : ''}`;
/** ¿Esa versión es de la plantilla vigente? (la página la puede mostrar como texto) */
export const esPlantillaVigente = (version) => String(version || '').startsWith(VERSION_CONTRATO_DOMICILIO);

export const SIMPLE_PYME = {
  razonSocial: 'VOLLAIRE & OLIVOS SIMPLE PYME LTDA',
  rut: '78.306.207-0',
  representante: 'MATÍAS IGNACIO OLIVOS BUSTAMANTE',
  rutRepresentante: '18.358.147-3',
  correo: 'matias.olivos@vsvconsultores.com',
};

const VARIABLES = [
  'tipoCliente', 'razonSocial', 'rutEmpresa', 'repNombre', 'repRut', 'repDireccion', 'repComuna', 'repRegion',
  'repCorreo', 'repTelefono', 'giro', 'codigoActividad', 'operacion', 'folio', 'fechaContrato', 'inicioVigencia', 'finVigencia',
];

/** Cómo se llama cada dato cuando falta (la vista previa lo muestra en su lugar). */
export const ETIQUETAS_CONTRATO = {
  tipoCliente: 'tipo de cliente', razonSocial: 'razón social', rutEmpresa: 'RUT de la empresa', repNombre: 'nombre del representante',
  repRut: 'RUT del representante', repDireccion: 'domicilio del representante', repComuna: 'comuna', repRegion: 'región',
  repCorreo: 'correo', repTelefono: 'teléfono', giro: 'giro', codigoActividad: 'código de actividad',
  operacion: 'actividad y lugar real de operación', folio: 'folio: se asigna al guardar',
  fechaContrato: 'fecha del contrato', inicioVigencia: 'inicio de vigencia', finVigencia: 'último día',
};
const hueco = (k) => `[${ETIQUETAS_CONTRATO[k] || k}]`;

/** Un precio pactado distinto al de lista: el mismo plan con otro valor. */
function conPrecio(plan, precioNeto) {
  const neto = Math.round(Number(precioNeto));
  if (!precioNeto || !(neto > 0) || neto === plan.neto) return plan;
  const iva = Math.round(neto * 0.19);
  return { ...plan, neto, iva, total: neto + iva, pactado: true };
}

/**
 * Los datos del contrato, ya con formato. Lanza si falta alguno.
 * `tolerante`: para la vista previa del editor. No lanza: pone «[razón social]»
 * en lo que falta y lo devuelve en `faltan`.
 */
export function variablesDelContrato(d = {}, { tolerante = false } = {}) {
  const giros = Array.isArray(d.actividades) && d.actividades.length ? d.actividades : null;
  const faltan = VARIABLES.filter((k) => k !== 'tipoCliente' && !String(d[k] ?? '').trim()
    && !(giros && (k === 'giro' || k === 'codigoActividad')));
  if (!['empresa', 'persona'].includes(d.tipoCliente)) faltan.unshift('tipoCliente');
  const persona = d.tipoCliente === 'persona';
  if (persona) for (const k of ['razonSocial', 'rutEmpresa']) { const i = faltan.indexOf(k); if (i >= 0) faltan.splice(i, 1); }
  if (faltan.length && !tolerante) throw new Error(`Faltan datos para el contrato: ${faltan.join(', ')}.`);
  const val = (k, fmt = (x) => String(x).trim()) => (faltan.includes(k) ? hueco(k) : fmt(d[k]));
  const plan = d.meses === undefined || d.meses === null ? PLAN_ANUAL : planOv(d.meses) || (() => { throw new Error(`Plan de ${d.meses} meses desconocido.`); })();
  const region = val('repRegion', regionOficial);
  return {
    persona,
    conPoder: Boolean(d.conPoder),
    // Persona natural: la «razón social» es su nombre (Matías, 20-10-2026).
    razonSocial: persona ? val('repNombre') : val('razonSocial'),
    rutEmpresa: persona ? val('repRut', formatRut) : val('rutEmpresa', formatRut),
    repNombre: val('repNombre'),
    repRut: val('repRut', formatRut),
    repDireccion: val('repDireccion'),
    repComuna: val('repComuna'),
    repRegion: region,
    repCorreo: val('repCorreo'),
    repTelefono: val('repTelefono', formatearTelefono),
    // El ANEXO A lista TODOS los giros con su código del SII, en orden.
    giros: giros ? giros.map((a) => `${a.codigo} · ${a.glosa}`).join('; ')
      : (faltan.includes('giro') || faltan.includes('codigoActividad') ? hueco('giro') : `${String(d.codigoActividad).trim()} · ${String(d.giro).trim()}`),
    operacion: val('operacion'),
    folio: val('folio'),
    fecha: val('fechaContrato', fechaEnPalabras),
    inicio: val('inicioVigencia', fechaEnPalabras),
    fin: val('finVigencia', fechaEnPalabras),
    plan: conPrecio(plan, d.precioNeto),
    acuerdos: String(d.acuerdos ?? '').replace(/\r/g, '').trim().slice(0, 4000),
    faltan,
  };
}

/** «+56912345678» → «+56 9 1234 5678», como en el contrato modelo. */
export function formatearTelefono(t) {
  const d = String(t ?? '').replace(/\D/g, '');
  if (/^569\d{8}$/.test(d)) return `+56 9 ${d.slice(3, 7)} ${d.slice(7)}`;
  if (/^56\d{9}$/.test(d)) return `+56 ${d.slice(2, 3)} ${d.slice(3, 7)} ${d.slice(7)}`;
  return d ? `+${d}` : '';
}

const ORDINALES = ['PRIMERO', 'SEGUNDO', 'TERCERO', 'CUARTO', 'QUINTO', 'SEXTO', 'SÉPTIMO', 'OCTAVO', 'NOVENO', 'DÉCIMO',
  'DÉCIMO PRIMERO', 'DÉCIMO SEGUNDO', 'DÉCIMO TERCERO', 'DÉCIMO CUARTO', 'DÉCIMO QUINTO', 'DÉCIMO SEXTO', 'DÉCIMO SÉPTIMO',
  'DÉCIMO OCTAVO', 'DÉCIMO NOVENO', 'VIGÉSIMO', 'VIGÉSIMO PRIMERO'];

/**
 * El contrato como estructura: título, encabezado, comparecencia, cláusulas,
 * anexo, firmas y notas. Cada párrafo es texto plano (el PDF decide la tipografía).
 */
export function armarContrato(datos, { tolerante = false } = {}) {
  const v = variablesDelContrato(datos, { tolerante });
  const sp = SIMPLE_PYME;
  const plan = v.plan;
  const domicilioReal = `${v.repDireccion}, comuna de ${v.repComuna}, ${v.repRegion}`;

  const comparecencia = `En Providencia, Región Metropolitana, a ${v.fecha}, comparecen, por una parte, ${sp.razonSocial}, RUT N° ${sp.rut}, representada por don ${sp.representante}, cédula de identidad N° ${sp.rutRepresentante}, domiciliada para estos efectos en Padre Mariano N° 103, oficina 201, comuna de Providencia, en adelante «SIMPLE PYME» o «la prestadora»; y, por la otra, ${v.razonSocial}, RUT N° ${v.rutEmpresa}, ${v.persona ? '' : `representada, si corresponde, por ${v.repNombre}, cédula de identidad N° ${v.repRut}, `}con domicilio real de contacto en ${domicilioReal}, correo ${v.repCorreo} y teléfono ${v.repTelefono}, en adelante «el cliente». Las partes acuerdan lo siguiente:`;

  const cuerpo = [
    ['Título habilitante de SIMPLE PYME y objeto del contrato', [
      'SIMPLE PYME declara contar con derechos de uso y facultad de celebrar contratos de domicilio tributario y comercial sobre el inmueble ubicado en Padre Mariano N° 103, oficina 201, Providencia, Región Metropolitana, Rol de Avalúo N° 00022-606, en virtud de un subarrendamiento celebrado con VICTOR VOLLAIRE VSV CONSULTORIA E.I.R.L., RUT N° 77.397.024-6, entidad que declara tener título derivado del contrato de arriendo con la propietaria. SIMPLE PYME no comparece en este instrumento como arrendataria directa de la propietaria.',
      'El servicio habilita al cliente, de manera personal, temporal y no exclusiva, para utilizar la dirección señalada como domicilio tributario y, en lo compatible con el giro y la regulación aplicable, domicilio comercial, con recepción accesoria de correspondencia ordinaria. SIMPLE PYME mantendrá un título y autorizaciones suficientes durante la prestación y exhibirá los respaldos que legalmente procedan cuando sean requeridos.',
    ]],
    ['Alcance del domicilio y prohibición de ocupación física', [
      'La contratación no comprende entrega material, posesión, llaves, estaciones de trabajo, mobiliario, salas, bodegas ni derecho a atender público, recibir o entregar mercaderías, instalar trabajadores o ejecutar operaciones productivas en la oficina. El cliente no podrá publicitar esta dirección como punto de atención, retiro o almacenamiento.',
      'La habilitación de este domicilio no garantiza la aprobación de patentes, permisos, verificaciones de actividad, facturación u otras gestiones ante el SII, la Municipalidad de Providencia o terceros. El cliente deberá disponer de las instalaciones físicas adicionales que su giro exija y cumplir por su cuenta las condiciones legales, sanitarias, municipales y tributarias respectivas.',
    ]],
    ['Giros declarados y antecedentes del cliente', [
      'El cliente declara, bajo su responsabilidad, que los datos ingresados en la plataforma son exactos, completos y vigentes. Para esta contratación identifica todos los giros económicos que pretende vincular al domicilio, con descripción y código SII, conforme a ANEXO A - GIROS DECLARADOS, que forma parte integrante del contrato.',
      'También declara la naturaleza de su operación, la existencia de sucursales, bodegas, instalaciones o lugares reales de ejecución de las actividades y los antecedentes de representación legal. SIMPLE PYME podrá requerir documentación adicional y rehusar la habilitación de giros manifiestamente incompatibles con la modalidad contratada o con las autorizaciones del inmueble.',
    ]],
    ['Ampliaciones de giro y verificación de actividades', [
      'El cliente deberá informar por escrito y antes de asociar al domicilio contratado cualquier giro nuevo o ampliación de actividades. La autorización original no se extiende automáticamente a actividades no declaradas. Corresponde al cliente verificar la compatibilidad del nuevo giro y obtener las verificaciones, permisos, domicilios adicionales o sucursales que exija el SII u otra autoridad.',
      'SIMPLE PYME no responderá por bloqueos de facturación, observaciones o rechazos que provengan de giros incorporados unilateralmente por el cliente, de requisitos materiales propios de su actividad o de antecedentes falsos o incompletos, salvo cuando la consecuencia sea imputable a un incumplimiento de SIMPLE PYME. Las autoridades conservan íntegramente sus facultades de fiscalización y decisión.',
    ]],
    ['Plan, precio y pago anticipado', [
      `El cliente selecciona el plan ${plan.plan}, de ${plan.meses} meses, con precio neto de ${pesos(plan.neto)}, IVA aplicable de ${pesos(plan.iva)} y precio total de ${pesos(plan.total)}. El precio se paga íntegramente por anticipado, mediante el medio informado por SIMPLE PYME. Esta emitirá el documento tributario correspondiente conforme a la naturaleza de la operación.`,
      'La habilitación inicial exige la correcta identificación del cliente, los antecedentes requeridos, la aceptación y firma del contrato por ambas partes y el pago total acreditado. El importe corresponde al período completo contratado; no se pactan cuotas ni devengo mensual por mera decisión unilateral del cliente.',
    ]],
    ['Vigencia y renovación expresa', [
      `La vigencia comenzará el ${v.inicio} y finalizará el ${v.fin}, último día del período de ${plan.meses} meses. Terminará al vencer el plazo, sin renovación tácita o automática. Toda continuidad requerirá acuerdo escrito y firmado por ambas partes y pago íntegro anticipado del nuevo período.`,
      'SIMPLE PYME podrá enviar recordatorios, pero su omisión no prorrogará el contrato. Un abono aislado, la permanencia del domicilio en registros públicos o el uso continuado de la dirección no constituyen renovación; todo pago recibido sin acuerdo se regularizará o restituirá conforme a la ley, sin entenderse habilitado un nuevo período.',
    ]],
    ['Plazo fijo y ausencia de devolución por desuso', [
      'El cliente contrata el servicio por un período fijo y reconoce que el precio remunera la puesta a disposición de la autorización contractual de domicilio durante todo ese período. No podrá exigir término anticipado por mera voluntad o conveniencia, inactividad, falta de ventas, cambios de planes, contratación de otro proveedor, cierre voluntario, modificación de giro o no utilización del servicio.',
      'Por esas causas no procederá restitución total ni proporcional del precio pagado. Esta regla no excluye los derechos irrenunciables ni los remedios legales que correspondan por incumplimiento de SIMPLE PYME, imposibilidad imputable de prestar el servicio u otras causas previstas en normas imperativas. Si se excluye el derecho a retracto en contratación electrónica, ello deberá informarse expresamente antes del pago y solo en los casos legalmente permitidos.',
    ]],
    ['Rechazo administrativo y subsanación', [
      'Cuando el SII, una municipalidad u otra autoridad formule una observación o rechace el uso del domicilio, el cliente entregará oportunamente los antecedentes y comunicaciones recibidos para que las partes determinen la causa y colaboren razonablemente en su subsanación.',
      'La incompatibilidad del giro, falta de permisos, ausencia de instalaciones reales exigibles o datos erróneos aportados por el cliente serán de su cargo. Si la imposibilidad de prestar el servicio se debe a inexistencia o insuficiencia del título o a otro incumplimiento imputable a SIMPLE PYME, se aplicarán los remedios, restituciones y responsabilidades que correspondan conforme a la ley.',
    ]],
    ['Servicios no incluidos', [
      'Salvo contratación adicional y escrita, quedan excluidos contabilidad, declaraciones tributarias, representación judicial, gestión de patentes, pagos municipales, defensa ante autoridades, custodia de bienes, atención de público, uso de salas, trámites SII, apertura de sobres y asistencia notarial. Las eventuales gestiones complementarias y sus honorarios se contratarán separadamente.',
      'No se reciben encomiendas, paquetes, mercaderías, dinero, cheques, tarjetas, llaves ni otras especies valoradas. La sola recepción de correspondencia no convierte a SIMPLE PYME en representante, aval, fiador, socio o codeudor del cliente.',
    ]],
    ['Recepción, aviso y destino de correspondencia', [
      'Durante la vigencia SIMPLE PYME recibirá únicamente cartas y sobres ordinarios dirigidos al cliente y avisará al correo registrado dentro de un día hábil desde su recepción (lunes a viernes, excluidos feriados en Chile). Podrá adjuntar fotografía exterior del sobre, sin abrirlo. Mantendrá constancia de recepción, aviso y retiro o destino final.',
      'La correspondencia permanecerá cerrada salvo autorización expresa y escrita para abrir y digitalizar un envío específico. La entrega se hará al representante o persona autorizada, previa identificación. Los sobres permanecerán disponibles para retiro durante tres meses desde el aviso; se comunicará un recordatorio con al menos diez días hábiles antes del vencimiento. Transcurrido dicho plazo, se procurará devolución al remitente y, solo cuando ello no sea posible, gestión o eliminación segura documentada, respetando deberes legales de conservación.',
    ]],
    ['Datos de contacto y deber de colaboración', [
      'El cliente mantendrá actualizado su correo, teléfono, domicilio real distinto del virtual, representante y giros, e informará cambios dentro de cinco días hábiles. Es su deber revisar los avisos, responder requerimientos, conservar sus propios antecedentes y cumplir plazos tributarios, municipales, administrativos y judiciales.',
      'Deberá informar sin demora cualquier fiscalización, diligencia, cobranza o actuación vinculada al uso de la dirección que pueda exigir aclaraciones y colaborar de buena fe para acreditar su lugar efectivo de operación.',
    ]],
    ['Bienes, cobranzas y actuaciones de autoridades', [
      'El cliente reconoce que la oficina no contiene bienes de su propiedad ni le otorga posesión sobre equipos, mobiliario, archivos o inventarios allí existentes. No podrá declarar, inventariar, ofrecer en garantía o atribuirse bienes ajenos. SIMPLE PYME podrá mantener respaldos de titularidad y exhibirlos ante quien legalmente corresponda.',
      'En caso de fiscalización o diligencia, SIMPLE PYME informará verazmente el alcance del servicio y colaborará conforme a la ley, sin impedir actuaciones legales. El cliente responderá por daños directos y gastos de defensa razonables, necesarios y acreditados que deriven de un incumplimiento imputable a él. Ninguna cláusula puede impedir por sí sola una actuación judicial ni vincular a terceros ajenos al contrato.',
    ]],
    ['Prohibición de cesión y uso por terceros', [
      `El cliente no podrá ceder, subarrendar, prestar, compartir o transferir esta dirección o sus derechos contractuales a terceros, sociedades relacionadas u otros contribuyentes. La autorización pertenece exclusivamente a ${v.razonSocial}, RUT ${v.rutEmpresa}, dentro de los giros y el plazo acordados.`,
    ]],
    ['Incumplimientos graves y continuidad del título', [
      'SIMPLE PYME podrá ejercer los remedios y solicitar o comunicar el término conforme al contrato y la ley en caso de incumplimiento grave del cliente, en especial uso ilícito o engañoso, cesión no autorizada, ocupación física prohibida, documentación falsa esencial, agresiones o amenazas graves o incumplimiento de obligaciones exigibles. Si el incumplimiento admite subsanación, se comunicará por escrito otorgando un plazo razonable.',
      'Si SIMPLE PYME pierde el título o la autorización necesarios para mantener el domicilio, informará sin demora la fecha estimada de cese. No impondrá otra dirección sin aceptación expresa del cliente y deberá efectuar las restituciones del período no prestado y asumir las demás responsabilidades que legalmente correspondan. La pérdida del título superior no debe ocultarse ni presentarse como continuidad garantizada.',
    ]],
    ['Obligaciones del cliente al finalizar el servicio', [
      'Desde el vencimiento o término legalmente procedente cesa la autorización para utilizar la dirección. El cliente deberá dejar de emplearla y gestionar el cambio o baja de los registros ante SII, municipalidad, bancos, proveedores y demás organismos competentes, dentro de los plazos legales, entregando comprobantes a SIMPLE PYME dentro de cinco días hábiles desde su obtención.',
      'Las sanciones, multas, intereses, recargos u otras consecuencias causadas por el incumplimiento de estas obligaciones del cliente serán de su cargo, sin que esta estipulación exima a SIMPLE PYME por infracciones que le sean propias. SIMPLE PYME podrá informar, en nombre propio y con antecedentes necesarios, que la autorización terminó, pero no declarará unilateralmente un nuevo domicilio ni el término de giro del cliente.',
    ]],
    ['Obligaciones y responsabilidad de las partes', [
      'Cada parte responderá por sus actos e incumplimientos en los términos legales. SIMPLE PYME no asumirá deudas comerciales, tributarias, previsionales, laborales, multas o patentes propias del cliente por el solo hecho de autorizar un domicilio. Los servicios adicionales requerirán encargo y precio documentados.',
      'No se pacta exoneración por dolo, culpa grave u otras responsabilidades irrenunciables; cualquier perjuicio o gasto que se solicite indemnizar deberá estar debidamente justificado y acreditado.',
    ]],
    ['Comunicaciones', [
      `Los avisos se enviarán a ${sp.correo} y ${v.repCorreo}, o a nuevos correos informados por un medio previamente verificado. Se conservarán constancias de envío y, cuando sea posible, recepción. Si se detecta error de entrega, se procurará otro medio trazable. WhatsApp tendrá carácter complementario y no reemplazará formalidades legales de notificación.`,
    ]],
    ['Confidencialidad y datos personales', [
      'SIMPLE PYME tratará datos de identificación, contacto, representación, pagos, giros y correspondencia en lo necesario para celebrar, ejecutar, administrar y cerrar el servicio, cumplir obligaciones legales y ejercer derechos. Adoptará medidas de confidencialidad y seguridad adecuadas, restringirá accesos y atenderá los derechos que reconozca la normativa de protección de datos vigente en cada momento.',
    ]],
  ];

  // 19ª del contrato con poder (patente): el mandato especial.
  const mandato = ['Mandato especial para gestiones municipales y notariales', [
    `En este acto, ${v.razonSocial}, RUT ${v.rutEmpresa}, ${v.persona ? '' : `debidamente representada por ${v.repNombre}, `}confiere mandato especial a ${sp.razonSocial}, RUT ${sp.rut}, y habilita expresamente para ejecutar el mandato, indistintamente, a las siguientes personas naturales: (i) VÍCTOR IGNACIO VOLLAIRE SILVA, C.I. N° 16.717.867-7, y (ii) ${sp.representante}, C.I. N° ${sp.rutRepresentante}.`,
    'Las facultades se circunscriben a gestiones administrativas relacionadas con el domicilio ubicado en Padre Mariano N° 103, oficina 201, Providencia, y con la solicitud, obtención, modificación, renovación, seguimiento, subsanación, actualización o cierre de patentes y autorizaciones municipales del cliente ante la Municipalidad de Providencia y sus unidades competentes. Los mandatarios podrán presentar y suscribir formularios y solicitudes, acompañar y retirar documentos, recibir comunicaciones administrativas, responder observaciones, solicitar certificaciones y comparecer en trámites y audiencias administrativas no contenciosas relacionadas con dicho objeto, siempre sobre la base de antecedentes verdaderos proporcionados por el cliente.',
    'Asimismo, para formalizar estos mismos trámites, podrán concurrir a notarías, solicitar autorizaciones de firmas, copias autorizadas y protocolizaciones, y suscribir o presentar instrumentos accesorios estrictamente necesarios para las gestiones señaladas, cuando la ley y la notaría lo permitan. Este poder no incluye representación judicial, disposición de bienes, contratación de créditos, constitución de garantías, apertura o manejo de cuentas bancarias, término de giro ni administración general del negocio. Tampoco autoriza acceso a claves tributarias, delegación de poderes electrónicos del SII ni firma de actos que exijan facultades o formalidades adicionales.',
    'El cliente reconoce que la Municipalidad de Providencia puede exigir que este poder se otorgue o autorice ante notario público y que se acredite la personería vigente del otorgante. La firma electrónica avanzada del contrato no sustituye automáticamente cualquier formalidad especial exigible: antes de usar este mandato, las partes deberán cumplir la forma requerida por el organismo receptor. El personal de SIMPLE PYME podrá colaborar materialmente; para ejercer representación distinta de las personas individualizadas se requerirá designación y habilitación escrita suficiente.',
    'El mandato se mantendrá vigente mientras dure este contrato, sin perjuicio de su revocación conforme a la ley, la que deberá notificarse por escrito a los mandatarios y, cuando proceda, a la municipalidad. La revocación del poder no extinguirá ni dará derecho a devolución del precio del servicio de domicilio. El otorgamiento del poder no implica que el servicio de tramitación o sus gastos notariales y municipales estén incluidos en el precio de la oficina virtual: requerirán encargo y presupuesto aceptados cuando correspondan.',
  ]];

  const integridad = ['Integridad, anexos, jurisdicción y firmas', [
    'Forman parte del contrato el ANEXO A - GIROS DECLARADOS y el registro de selección de plan, precios, identidad y aceptación generado por la plataforma. Los cambios requerirán aceptación escrita de ambas partes. Para los efectos contractuales fijan domicilio en Santiago y se someten a sus tribunales ordinarios, sin perjuicio de normas de competencia imperativas.',
    'Las partes aceptan la suscripción mediante firma electrónica avanzada conforme a la Ley N° 19.799 o por otro medio de suscripción legalmente procedente. Antes de firmar declaran haber verificado sus datos, los giros declarados, la duración y el precio total. La fecha efectiva de firma y la evidencia de suscripción serán las que consten en el documento firmado y sus registros verificables.',
  ]];

  // Acuerdos especiales (contratos del equipo): van antes de la de integridad,
  // que se corre un número. Ninguna cláusula cita a la de integridad por número.
  const acuerdos = v.acuerdos ? [['Acuerdos especiales', v.acuerdos.split(/\n\s*\n/).map((p) => p.replace(/\s*\n\s*/g, ' ').trim()).filter(Boolean), true]] : [];
  const todas = [...cuerpo, ...(v.conPoder ? [mandato] : []), ...acuerdos, integridad];
  const clausulas = todas.map(([titulo, parrafos, especial], i) => ({ numero: ORDINALES[i], titulo, parrafos, ...(especial ? { especial: true } : {}) }));

  const firmas = [
    [sp.representante, `C.I. ${sp.rutRepresentante}`, `Por ${sp.razonSocial}`, `RUT ${sp.rut}`],
    v.persona ? [v.repNombre, `C.I. ${v.repRut}`] : [v.repNombre, `C.I. ${v.repRut}`, `Por ${v.razonSocial}`, `RUT ${v.rutEmpresa}`],
  ];

  return {
    version: versionDelContrato({ conPoder: v.conPoder, acuerdos: v.acuerdos }),
    conPoder: v.conPoder,
    // Para la vista previa del editor: qué falta y qué valores resaltar.
    faltan: v.faltan,
    marcas: [v.razonSocial, v.rutEmpresa, v.repNombre, v.repRut, v.repDireccion, v.repComuna, v.repRegion, v.repCorreo,
      v.repTelefono, v.giros, v.operacion, v.folio, v.fecha, v.inicio, v.fin, pesos(plan.neto), pesos(plan.iva), pesos(plan.total), plan.plan]
      .filter((x) => x && String(x).length > 2),
    titulo: v.conPoder
      ? 'CONTRATO COMERCIAL PARA DOMICILIO TRIBUTARIO\nY PODER ESPECIAL PARA TRÁMITES MUNICIPALES Y NOTARIALES'
      : 'CONTRATO COMERCIAL PARA DOMICILIO TRIBUTARIO',
    encabezado: [sp.razonSocial, v.razonSocial],
    folio: `Folio contractual: ${v.folio} | Fecha de firma: ${v.fecha}`,
    comparecencia: [comparecencia],
    clausulas,
    anexo: {
      titulo: 'ANEXO A. GIROS DECLARADOS Y DATOS DEL PLAN',
      intro: 'Este anexo se completa automáticamente con todos los giros declarados por el cliente en la plataforma al momento de contratar; forma parte íntegra del contrato.',
      filas: [
        ['Razón social del cliente', v.razonSocial],
        ['RUT del cliente', v.rutEmpresa],
        ['Giros y códigos SII', v.giros],
        ['Actividad principal / operación', v.operacion],
        ['Plan y duración', `${plan.plan} / ${plan.meses} meses`],
        ['Inicio y término', `${v.inicio} al ${v.fin}`],
        ['Precio neto / IVA / total', `${pesos(plan.neto)} / ${pesos(plan.iva)} / ${pesos(plan.total)}`],
      ],
    },
    suscripcion: 'SUSCRIPCIÓN DE LAS PARTES',
    firmas,
    notas: [
      'Documento preparado para completar con los datos reales del cliente y suscribir por las partes. No constituye un contrato firmado hasta la efectiva suscripción.',
      ...(v.conPoder ? ['Formalización del mandato: para su presentación en la Municipalidad de Providencia, verificar que la firma y el poder cumplan la exigencia municipal de poder ante notario público.'] : []),
    ],
    pie: `SIMPLE PYME · ${v.razonSocial}`,
  };
}

/** Todo el contrato como texto corrido (para las pruebas y para buscar en él). */
export function textoDelContrato(c) {
  const p = (x) => (typeof x === 'string' ? x : x.texto);
  return [
    c.titulo, ...c.encabezado, c.folio, ...c.comparecencia,
    ...c.clausulas.flatMap((cl) => [`${cl.numero}. ${cl.titulo}`, ...cl.parrafos.map(p)]),
    ...(c.anexo ? [c.anexo.titulo, c.anexo.intro, ...c.anexo.filas.map(([k, x]) => `${k} ${x}`)] : []),
    c.suscripcion, ...c.firmas.flat(), ...(c.notas || []),
  ].filter(Boolean).join('\n');
}
