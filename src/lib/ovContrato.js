// OFICINA VIRTUAL · PLANTILLA DEL CONTRATO · versión OV-2026-10-20
// ----------------------------------------------------------------------------
// FUENTE: «BORRADOR_ CONTRATO_Oficinas_Tributaria_Comercial.docx» de Matías
// (20-10-2026, 13:57), con las correcciones que él pidió o confirmó ese día:
//
//   1. Fuera la cláusula 17ª (poder especial para patente) y la frase de la 5ª
//      que la nombraba. La 18ª pasa a ser la 17ª (Matías, 20-10).
//   2. El domicilio de la comparecencia es donde VIVE el representante, no
//      «CALLE Y NUMERO DE LA EMPRESA» (Matías, 20-10, 18:35).
//   3. «don(ña)» → redacción neutra («representada legalmente por NOMBRE»), y
//      «de la representante» (9ª) → «del representante».
//   4. La segunda línea del encabezado es la razón social del cliente.
//   5. Los textos de relleno («RAZON SOCIAL», «RAZÓN SOCIAL EMPRESA», «RUT RUT
//      EMPRESA», «xxxxxx@gmail.com») pasan a ser variables.
//   6. Fechas en palabras: «20 de octubre de 2026».
//   7. Persona natural: el contrato es con la persona, sin «representada por»
//      («Juan Pérez no puede representar a Juan Pérez, es Juan Pérez», 18:41).
//
// OJO, LA CLÁUSULA 3ª: el .docx de las 13:57 todavía dice «$53.550 (setenta
// mil pesos) más IVA… total $83.300». Matías la corrigió en el Drive y la
// confirmó a las 15:03: «$45.000 (cuarenta y cinco mil pesos) más IVA… total
// $53.550». Va esa.
//
// EL TEXTO NO SE REDACTA POR CUENTA PROPIA. Un cambio de texto es una versión
// nueva (otra constante VERSION_…): los contratos ya generados conservan la
// suya en `ov_solicitud.contrato_version` y en el PDF guardado.
// Archivo puro: arma los párrafos; el PDF lo hace src/services/ov/contratoPdf.js.
// ============================================================================
import { fechaEnPalabras, planOv, PLAN_ANUAL, pesos } from './ovSolicitud.js';
import { formatRut } from './rut.js';
import { regionOficial } from './comunasChile.js';

export const VERSION_CONTRATO = 'OV-2026-10-20';

// PLANES DE 3 Y 5 AÑOS (12-11-2026). «Plazo y valor»: Matías pidió que en el
// contrato cambien solo el plazo (cláusula 7ª) y el precio (3ª). Las otras dos
// menciones del «año» (13ª y 15ª) pasan a decir «del período». El anual sigue
// con su texto y su versión de siempre, letra por letra.
export const VERSION_CONTRATO_PLURIANUAL = 'OV-2026-11-12';
/** La versión de la plantilla para un plan de `meses`. */
export const versionDelContrato = (meses = 12) => (Number(meses) === 12 ? VERSION_CONTRATO : VERSION_CONTRATO_PLURIANUAL);

export const SIMPLE_PYME = {
  razonSocial: 'VOLLAIRE & OLIVOS SIMPLE PYME LTDA',
  rut: '78.306.207-0',
  representante: 'MATÍAS IGNACIO OLIVOS BUSTAMANTE',
  rutRepresentante: '18.358.147-3',
  correo: 'matias.olivos@vsvconsultores.com',
};

const VARIABLES = [
  'tipoCliente', 'razonSocial', 'rutEmpresa', 'repNombre', 'repRut', 'repDireccion', 'repComuna', 'repRegion',
  'repCorreo', 'repTelefono', 'giro', 'codigoActividad', 'fechaContrato', 'inicioVigencia', 'finVigencia',
];

/** Los datos del contrato, ya con formato. Lanza si falta alguno. */
export function variablesDelContrato(d = {}) {
  const faltan = VARIABLES.filter((k) => k !== 'tipoCliente' && !String(d[k] ?? '').trim());
  if (!['empresa', 'persona'].includes(d.tipoCliente)) faltan.unshift('tipoCliente');
  if (faltan.length) throw new Error(`Faltan datos para el contrato: ${faltan.join(', ')}.`);
  const persona = d.tipoCliente === 'persona';
  return {
    persona,
    // Persona natural: la «razón social» es su nombre (Matías, 20-10-2026).
    razonSocial: (persona ? d.repNombre : d.razonSocial).trim(),
    rutEmpresa: formatRut(persona ? d.repRut : d.rutEmpresa),
    repNombre: d.repNombre.trim(),
    repRut: formatRut(d.repRut),
    repDireccion: d.repDireccion.trim(),
    repComuna: d.repComuna.trim(),
    repRegion: regionOficial(d.repRegion),
    repCorreo: d.repCorreo.trim(),
    repTelefono: formatearTelefono(d.repTelefono),
    // Varios giros (Matías, 22-10-2026): las dos líneas de la 4ª los listan
    // todos, en el mismo orden. El texto de la plantilla no cambia.
    giro: Array.isArray(d.actividades) && d.actividades.length ? d.actividades.map((a) => a.glosa).join('; ') : d.giro.trim(),
    codigoActividad: Array.isArray(d.actividades) && d.actividades.length ? d.actividades.map((a) => a.codigo).join(', ') : String(d.codigoActividad).trim(),
    fecha: fechaEnPalabras(d.fechaContrato),
    inicio: fechaEnPalabras(d.inicioVigencia),
    fin: fechaEnPalabras(d.finVigencia),
    // Sin `meses` es el anual (todo lo generado antes del 12-11-2026).
    plan: d.meses === undefined || d.meses === null ? PLAN_ANUAL : planOv(d.meses) || (() => { throw new Error(`Plan de ${d.meses} meses desconocido.`); })(),
  };
}

/** «+56912345678» → «+56 9 1234 5678», como en el contrato modelo. */
export function formatearTelefono(t) {
  const d = String(t ?? '').replace(/\D/g, '');
  if (/^569\d{8}$/.test(d)) return `+56 9 ${d.slice(3, 7)} ${d.slice(7)}`;
  if (/^56\d{9}$/.test(d)) return `+56 ${d.slice(2, 3)} ${d.slice(3, 7)} ${d.slice(7)}`;
  return d ? `+${d}` : '';
}

/**
 * El contrato como estructura: título, encabezado, comparecencia, cláusulas y
 * firmas. Cada párrafo es texto plano (el PDF decide la tipografía).
 */
export function armarContrato(datos) {
  const v = variablesDelContrato(datos);
  const sp = SIMPLE_PYME;

  const comparecenciaCliente = v.persona
    ? `Por la otra, ${v.repNombre}, RUT ${v.repRut}, con domicilio para fines judiciales en ${v.repDireccion}, comuna de ${v.repComuna}, ${v.repRegion}, correo ${v.repCorreo} y teléfono ${v.repTelefono}, en adelante “el cliente” o “la subarrendataria”. Las partes convienen las siguientes estipulaciones.`
    : `Por la otra, ${v.razonSocial}, RUT ${v.rutEmpresa}, representada legalmente por ${v.repNombre}, cédula de identidad N° ${v.repRut}, con domicilio para fines judiciales en ${v.repDireccion}, comuna de ${v.repComuna}, ${v.repRegion}, correo ${v.repCorreo} y teléfono ${v.repTelefono}, en adelante “el cliente” o “la subarrendataria”. Las partes convienen las siguientes estipulaciones.`;

  // 9ª: en la persona natural no hay representante; el contacto es el suyo.
  const contactoReal = v.persona ? 'del cliente' : 'del representante';
  const anual = v.plan.meses === 12;

  const clausulas = [
    {
      numero: 'PRIMERO', titulo: 'Título de Simple Pyme y objeto', parrafos: [
        'SIMPLE PYME declara que ocupa como arrendataria el inmueble de Padre Mariano 103, oficina 201, Providencia, y que su contrato principal le confiere autorización expresa para subarrendar para oficina virtual. Se obliga a mantener durante la vigencia un título y una autorización suficientes para el objeto aquí pactado y a exhibir su respaldo cuando sea necesario para acreditar el uso autorizado.',
        'Por este contrato subarrienda al cliente, de manera no exclusiva, el uso limitado de dicha dirección para domicilio tributario, con recepción accesoria de correspondencia ordinaria. El subarriendo no entrega tenencia material, puestos de trabajo, llaves ni uso de mobiliario. La autorización del arriendo principal para otras modalidades no incorpora tales servicios a este contrato.',
      ],
    },
    {
      numero: 'SEGUNDO', titulo: 'Destino exclusivo y ausencia de ocupación física', parrafos: [
        'El domicilio podrá acreditarse ante el SII y, únicamente en lo compatible con esta modalidad, ante la Municipalidad de Providencia para la patente vinculada al domicilio tributario. No se autoriza, oficina administrativa física, atención de público, bodega, local de ventas, sucursal operativa, residencia, producción, almacenamiento ni instalación de trabajadores o bienes del cliente.',
        'El cliente no podrá publicitar la dirección como lugar de atención o retiro de productos. La ausencia de ocupación física podrá acreditarse ante el municipio para lo que corresponda; este contrato no garantiza exención de derechos de aseo, aprobación de patente ni liberación de tributos o permisos que determine la autoridad competente.',
      ],
    },
    {
      numero: 'TERCERO', titulo: 'Precio y forma de pago', parrafos: [
        `${anual ? 'El precio anual es de' : `El precio del período de ${v.plan.plazo} es de`} ${pesos(v.plan.neto)} (${v.plan.netoEnPalabras}) más IVA. Con una tasa de IVA del 19%, el total asciende a ${pesos(v.plan.total)}. Se pagará íntegramente por anticipado, a más tardar al inicio de la vigencia, por un medio informado por SIMPLE PYME. Esta emitirá el documento tributario correspondiente.`,
        'El precio comprende exclusivamente las prestaciones pactadas. No contempla cuotas ni prorrateo por decisión unilateral del cliente. La habilitación inicial exige contrato firmado por ambas partes y pago íntegro. La renovación se rige por la cláusula séptima.',
      ],
    },
    {
      numero: 'CUARTO', titulo: 'Declaración del giro y requisitos del cliente', parrafos: [
        'El cliente declara que la actividad para la cual usará el domicilio es la siguiente:',
        { sangria: true, texto: `Giro o actividad económica: ${v.giro}` },
        { sangria: true, texto: `Código de actividad SII: ${v.codigoActividad}` },
        'El cliente entregará antecedentes veraces de su actividad y representación, e informará por escrito cualquier cambio de giro antes de utilizar el domicilio para la nueva actividad. SIMPLE PYME podrá rechazar usos incompatibles con el contrato o con la autorización del inmueble.',
        'La operación efectiva del negocio se desarrollará fuera de la oficina virtual, en los lugares que el cliente habilite legítimamente. Si su giro exige instalaciones, permisos sanitarios, bodegas u otras condiciones materiales, deberá obtenerlas por su cuenta en el lugar correspondiente. La mera declaración de domicilio no acredita esos requisitos.',
      ],
    },
    {
      numero: 'QUINTO', titulo: 'Servicios excluidos', parrafos: [
        // Corrección 1: sin «El poder de la cláusula décimo séptima no incorpora
        // tales gestiones al precio anual», porque esa cláusula ya no existe.
        'No se incluyen contabilidad, declaraciones tributarias, defensa judicial, custodia de archivos o bienes, uso de salas, atención de clientes ni representación general. La tramitación de patente, sus derechos y cualquier otra gestión se contratarán y cobrarán separadamente.',
        'No se reciben encomiendas, paquetes, mercaderías, dinero, cheques, tarjetas, llaves ni especies valoradas. SIMPLE PYME no responderá por obligaciones propias del cliente ni actuará como su representante por el solo hecho de recibir correspondencia, sin perjuicio de las responsabilidades que legalmente le correspondan por sus propios actos.',
      ],
    },
    {
      numero: 'SEXTO', titulo: 'Recepción y trazabilidad de correspondencia', parrafos: [
        'Durante la vigencia se recibirán únicamente cartas y sobres ordinarios dirigidos al cliente. SIMPLE PYME avisará al correo registrado dentro de un día hábil desde su recepción. Para este plazo se consideran hábiles los días lunes a viernes, excluidos los feriados en Chile.',
        'SIMPLE PYME mantendrá un registro de fecha de recepción, destinatario, remitente visible, aviso enviado, instrucciones y entrega o destino final. El registro y la correspondencia se mantendrán con acceso restringido. La entrega se efectuará al representante legal o a un tercero autorizado por escrito, previa identificación y constancia de recepción.',
        'La correspondencia permanecerá cerrada, salvo autorización expresa y escrita del cliente para abrir y digitalizar un envío determinado. La apertura autorizada no implica tramitar su contenido, contestarlo ni controlar sus plazos. El cliente deberá coordinar el retiro dentro del horario de atención comunicado por SIMPLE PYME.',
        'Los sobres recibidos se conservarán por tres meses desde el aviso de recepción. Antes de vencer ese plazo se enviará un recordatorio con al menos diez días hábiles para retiro. Si no se retiran, se intentará su devolución al remitente. Solo cuando esta no sea posible podrá efectuarse su eliminación segura y documentada, conforme a la ley; se exceptúan documentos cuya conservación sea legalmente exigible o necesaria para una controversia conocida.',
        'Las notificaciones y actuaciones de autoridades se sujetan a la cláusula décimo segunda. El fin del contrato no autoriza destruir automáticamente documentos ya recibidos ni desconocer las formalidades legales de una diligencia.',
      ],
    },
    {
      numero: 'SÉPTIMO', titulo: 'Vigencia y renovación expresa con pago anticipado', parrafos: [
        `El período contratado tendrá una duración de ${v.plan.mesesEnPalabras}. Las partes completarán las siguientes fechas de forma concordante antes de firmar:`,
        { sangria: true, texto: `Inicio de vigencia: ${v.inicio}` },
        { sangria: true, texto: `Último día de vigencia: ${v.fin}` },
        'Al finalizar el último día de vigencia, el contrato terminará por vencimiento del plazo, sin renovación automática o tácita y sin días de gracia. Para continuar sin interrupción, antes de ese momento deberán concurrir conjuntamente: a) acuerdo escrito de renovación aceptado expresamente por ambas partes, mediante nuevo contrato o anexo firmado; y b) pago íntegro del precio del nuevo período.',
        'La propuesta de renovación deberá indicar precio, impuestos y nuevas fechas. El silencio, el solo envío de una cotización, un abono, un pago aislado o el uso continuado de la dirección no reemplazan la aceptación escrita de ambas partes. La ausencia de recordatorio no extiende la vigencia.',
        'Un pago recibido sin acuerdo de renovación no habilita el domicilio. SIMPLE PYME informará su situación y, si no se formaliza un nuevo contrato, lo restituirá dentro de cinco días hábiles desde la identificación del pago y del medio para devolverlo. No podrá retenerlo como precio de una renovación inexistente.',
        'Si el acuerdo y pago se completan después del vencimiento, la nueva autorización comenzará en la fecha que se pacte, sin cobertura retroactiva del período intermedio. Estas reglas se aplican sin perjuicio de las normas imperativas que correspondan.',
      ],
    },
    {
      numero: 'OCTAVO', titulo: 'Prohibición de ceder o subarrendar', parrafos: [
        `El cliente no podrá subarrendar, ceder, transferir, prestar ni compartir este domicilio o los derechos del contrato con terceros, sean personas naturales, empresas relacionadas u otras entidades. La autorización se otorga exclusivamente a ${v.razonSocial}, RUT ${v.rutEmpresa}. La facultad de subarrendar que tiene SIMPLE PYME no se transmite al cliente.`,
      ],
    },
    {
      numero: 'NOVENO', titulo: 'Obligaciones de información y colaboración', parrafos: [
        'El cliente mantendrá actualizados su representante, giro, correo, teléfono y domicilio real de contacto, e informará cambios dentro de cinco días hábiles de producidos. Deberá revisar el correo registrado, responder requerimientos y mantener sus permisos y registros conforme a la ley.',
        `El domicilio judicial informado en la comparecencia corresponde al contacto real ${contactoReal}. Su indicación no lo convierte por sí sola en domicilio tributario de ${v.razonSocial} ni sustituye las reglas de notificación judicial. El cliente deberá mantener una dirección real de contacto distinta del domicilio virtual.`,
        'El cliente avisará inmediatamente a SIMPLE PYME al conocer una demanda, cobranza, fiscalización o medida que pueda afectar las dependencias o bienes allí existentes. No podrá atribuir a SIMPLE PYME la calidad de socio, aval, fiador, codeudor o representante general. Mantendrá trato respetuoso con quienes trabajen o concurran a la oficina.',
      ],
    },
    {
      numero: 'DÉCIMO', titulo: 'Bienes de Simple Pyme y de terceros', parrafos: [
        'El cliente declara que este contrato no le entrega muebles, equipos, inventario ni otros bienes situados en la oficina y que no tiene autorización para depositar bienes propios en ella. Los bienes existentes no pasan a su propiedad ni posesión por contratar el domicilio y pertenecen a quienes acrediten su titularidad. El cliente no podrá inventariarlos como activos propios ni ofrecerlos en garantía.',
        'SIMPLE PYME podrá conservar inventarios, fotografías, facturas y demás antecedentes de propiedad o posesión, y exhibirlos a las autoridades o tribunales. El cliente deberá colaborar para aclarar cualquier confusión originada por el uso de la dirección y proporcionar antecedentes veraces de su lugar real de operación.',
        'Esta estipulación rige entre las partes y no impide por sí sola una diligencia ni vincula a acreedores o tribunales. SIMPLE PYME y los propietarios afectados podrán ejercer las acciones de defensa que correspondan. El cliente responderá por perjuicios directos y gastos de defensa razonables, necesarios y acreditados que deriven de su incumplimiento imputable, sin que ello constituya cobro automático de cualquier gasto o deuda ajena.',
      ],
    },
    {
      numero: 'DÉCIMO PRIMERO', titulo: 'Comunicaciones y domicilio de contacto', parrafos: [
        'Se utilizarán los siguientes correos para comunicaciones contractuales y avisos de correspondencia:',
        { sangria: true, texto: `SIMPLE PYME: ${sp.correo}` },
        { sangria: true, texto: `${v.razonSocial}: ${v.repCorreo}` },
        'Toda modificación se informará por escrito mediante un canal previamente verificado. Las partes conservarán constancia del envío y, cuando esté disponible, de entrega o recepción. Si se recibe aviso de rechazo, se intentará otro medio trazable; un correo conocido como fallido no bastará por sí solo para acreditar la comunicación.',
        'Para avisos de término o incumplimiento se enviará una comunicación que identifique causa y fecha. Podrá complementarse con carta certificada al domicilio real registrado u otro medio verificable. WhatsApp tendrá carácter complementario. Estas reglas no sustituyen las formalidades de notificaciones judiciales o administrativas.',
      ],
    },
    {
      numero: 'DÉCIMO SEGUNDO', titulo: 'Fiscalizaciones y diligencias', parrafos: [
        'Ante la concurrencia de una autoridad o receptor judicial, SIMPLE PYME informará verazmente el alcance del servicio y su estado de vigencia, exhibirá los antecedentes que procedan y cumplirá las obligaciones legales aplicables. Podrá dejar constancia de que el cliente no ocupa físicamente la oficina ni tiene bienes en ella, cuando ello sea efectivo.',
        'Si recibe una comunicación vinculada al cliente durante la vigencia, le informará dentro de un día hábil. Si advierte una urgencia manifiesta, procurará además contacto inmediato por teléfono. No asume la defensa, contestación, comparecencia ni vigilancia de plazos del cliente, salvo encargo separado aceptado expresamente.',
        'El término contractual o la negativa a firmar una recepción no aseguran que una notificación sea inválida. Ninguna cláusula autoriza impedir una actuación legal, ocultar bienes o entregar información falsa. Si, después del término, se deja documentación, SIMPLE PYME registrará el hecho y procurará avisar al excliente sin que esto renueve el servicio.',
      ],
    },
    {
      numero: 'DÉCIMO TERCERO', titulo: 'Término anticipado y continuidad del título', parrafos: [
        `El cliente podrá terminar anticipadamente mediante aviso escrito con treinta días corridos de anticipación. La salida voluntaria no genera por sí sola devolución proporcional del precio ${anual ? 'anual' : 'del período'}, salvo acuerdo escrito o derecho legal aplicable. El incumplimiento de SIMPLE PYME se regirá por los remedios que correspondan conforme a la ley.`,
        'SIMPLE PYME podrá comunicar término anticipado por incumplimiento grave, indicando los hechos y la fecha efectiva, especialmente por uso ilícito o engañoso, cesión o subarriendo prohibidos, ocupación física no autorizada, datos falsos esenciales, falta de pago exigible o amenazas y actos graves contra personas o bienes. La sola existencia de una deuda, demanda o fiscalización del cliente no bastará para imputarle un uso ilícito.',
        'Si SIMPLE PYME pierde el título o autorización necesarios, o no puede mantener el domicilio por una causa que afecte al inmueble, lo informará sin demora, precisando la fecha de cese. No impondrá otro domicilio sin consentimiento del cliente. Restituirá el precio correspondiente al período no prestado, proporcional a sus días, sin perjuicio de las responsabilidades legales que correspondan.',
      ],
    },
    {
      numero: 'DÉCIMO CUARTO', titulo: 'Obligaciones al finalizar el servicio', parrafos: [
        'Desde el término cesa la autorización contractual para utilizar la dirección. El cliente deberá dejar de usarla y gestionar el cambio o cierre de los registros vinculados, especialmente ante el SII y la municipalidad, dentro de los plazos legales que correspondan. En caso de vencimiento conocido, deberá preparar oportunamente la regularización para evitar uso posterior no autorizado.',
        'El cliente entregará a SIMPLE PYME los comprobantes de las gestiones dentro de cinco días hábiles de su obtención. Este plazo documental no prorroga el contrato. El término del servicio no equivale a término de giro ni elimina automáticamente una patente o domicilio registrado.',
        'SIMPLE PYME podrá informar a las autoridades y terceros pertinentes, en nombre propio, que la autorización terminó, acompañando los antecedentes estrictamente necesarios. No podrá declarar unilateralmente un nuevo domicilio del cliente ni su término de giro. Para actuar en su nombre requerirá facultades suficientes y vigentes.',
        'Después del término podrá rechazar o devolver correspondencia ordinaria nueva, sujeto a las obligaciones legales aplicables. Los sobres anteriores se gestionarán conforme a la cláusula sexta. El retiro de documentos, una comunicación de cierre o la colaboración frente a una autoridad no constituyen renovación.',
      ],
    },
    {
      numero: 'DÉCIMO QUINTO', titulo: 'Saldos y responsabilidad', parrafos: [
        `El término no extingue sumas legítimamente devengadas ni responsabilidades pendientes. Sin renovación aceptada y pagada no se generará automáticamente la deuda del precio de un nuevo ${anual ? 'año' : 'período'}. Cualquier cobro por servicios adicionales deberá contar con respaldo del encargo; los perjuicios deberán acreditarse conforme a derecho.`,
        'Cada parte responde por su propio incumplimiento en los términos legales. Las exclusiones de servicios delimitan el encargo y no liberan a SIMPLE PYME de responsabilidad por dolo, culpa grave u otras responsabilidades irrenunciables. La cobranza y el eventual tratamiento de información comercial deberán ajustarse a la normativa, sin habilitación genérica para publicar deudas o datos personales.',
      ],
    },
    {
      numero: 'DÉCIMO SEXTO', titulo: 'Confidencialidad y datos personales', parrafos: [
        'SIMPLE PYME tratará los datos de identificación, representación, contacto, pagos y correspondencia solo en lo necesario para ejecutar, administrar y cerrar el contrato, cumplir obligaciones legales y defender derechos. Mantendrá medidas de seguridad y confidencialidad y limitará el acceso a personal y proveedores que necesiten intervenir, sujetos a deberes de reserva.',
        'Los datos se comunicarán a autoridades o terceros únicamente cuando exista base legal o autorización válida y en la medida necesaria. No se autoriza publicidad ni venta de datos. Se conservarán durante los plazos justificados por obligaciones o responsabilidades y luego se eliminarán o anonimizarán cuando proceda. Los titulares podrán ejercer sus derechos legales mediante el correo de SIMPLE PYME de la cláusula décimo primera. Se aplicará la normativa de protección de datos vigente en cada momento.',
      ],
    },
    {
      // Era la 18ª: la 17ª (poder de patente) salió del contrato.
      numero: 'DÉCIMO SÉPTIMO', titulo: 'Integridad y firma', parrafos: [
        'Las modificaciones deberán constar por escrito y ser aceptadas por ambas partes. Las partes fijan domicilio en Santiago y se someten a sus tribunales ordinarios, sin perjuicio de normas imperativas de competencia. Podrán firmar en ejemplares equivalentes o mediante firma electrónica conforme a la Ley N° 19.799. Declaran haber completado las fechas, giro y correos antes de suscribir.',
      ],
    },
  ];

  const firmas = [
    [sp.representante, `C.I. ${sp.rutRepresentante}`, `Por ${sp.razonSocial}`, `RUT ${sp.rut}`],
    v.persona
      ? [v.repNombre, `RUT ${v.repRut}`]
      : [v.repNombre, `C.I. ${v.repRut}`, `Por ${v.razonSocial}`, `RUT: ${v.rutEmpresa}`],
  ];

  return {
    version: versionDelContrato(v.plan.meses),
    titulo: 'Contrato de subarriendo de oficina virtual para domicilio tributario comercial',
    encabezado: [sp.razonSocial, v.razonSocial],
    lugarFecha: `En Providencia, a ${v.fecha}, comparecen:`,
    comparecencia: [
      `Por una parte, ${sp.razonSocial}, RUT ${sp.rut}, representada legalmente por don ${sp.representante}, cédula de identidad N° ${sp.rutRepresentante}, ambos domiciliados en Padre Mariano 103, oficina 201, comuna de Providencia, Región Metropolitana, en adelante “SIMPLE PYME” o “la subarrendadora”.`,
      comparecenciaCliente,
    ],
    clausulas,
    firmas,
    pie: `SIMPLE PYME  ·  ${v.razonSocial}`,
  };
}

/** Todo el contrato como texto corrido (para las pruebas y para buscar en él). */
export function textoDelContrato(c) {
  const p = (x) => (typeof x === 'string' ? x : x.texto);
  return [
    c.titulo, ...c.encabezado, c.lugarFecha, ...c.comparecencia,
    ...c.clausulas.flatMap((cl) => [`${cl.numero}  ${cl.titulo}`, ...cl.parrafos.map(p)]),
    ...c.firmas.flat(),
  ].join('\n');
}
