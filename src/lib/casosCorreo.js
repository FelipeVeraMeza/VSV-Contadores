// ============================================================================
// CASOS DE CORREO · a quién va cada uno y qué le dice · 05-12-2026
// ----------------------------------------------------------------------------
// «Correos específicos a clientes con X plan, u ofrecer servicios a quienes no
// los tienen». Elegir un caso marca a los clientes que calzan y carga el texto;
// enviar sigue siendo un botón aparte, después de revisar.
//
// QUÉ TIENE CADA CLIENTE se deduce del plan y, si está anotado, del servicio en
// su ficha. Casi ninguna ficha tiene servicios anotados: «no tiene Página Web»
// quiere decir «no figura con nosotros».
//
// LAS OFERTAS (venta: true) no van a quien tiene facturas vencidas ni a quien
// recibió otra campaña en los últimos 7 días.
//
// Los textos no llevan precios, descuentos ni plazos propios: se ofrecen a
// conversar y la persona que envía los completa si quiere.
// ============================================================================

// ---- Qué tiene un cliente ----------------------------------------------------
const tienePlan = (f, re) => (f.planes || []).some((p) => re.test(p));
const facturado = (f, re) => (f.facturado || []).some((p) => re.test(p));
export const tieneOv = (f) => tienePlan(f, /OFICINA VIRTUAL/i) || facturado(f, /OFICINA VIRTUAL/) || f.servicios?.includes('Oficina Virtual');
export const tieneRrhh = (f) => tienePlan(f, /RRHH/i) || f.servicios?.includes('Remuneraciones (RRHH)');
export const tieneContabilidad = (f) => (f.planes || []).some((p) => !/OFICINA VIRTUAL|RRHH|FREE/i.test(p)) || f.servicios?.includes('Contabilidad Mensual');

const DEDUCIDOS = {
  'Oficina Virtual': tieneOv,
  'Remuneraciones (RRHH)': tieneRrhh,
  'Contabilidad Mensual': tieneContabilidad,
  'Declaración F29 (IVA mensual)': tieneContabilidad,
  'Operación Renta (F22 anual)': (f) => f.renta || f.servicios?.includes('Operación Renta (F22 anual)'),
};
const PALABRA = { 'Página Web': /P[ÁA]GINA WEB/, Marketing: /MARKETING/, 'Creación de Empresa': /CREACI[ÓO]N/, 'Modificación de Sociedad': /MODIFICACI[ÓO]N/, 'Bloqueo de Factura': /BLOQUEO/ };
export const tieneServicio = (f, s) => Boolean(DEDUCIDOS[s] ? DEDUCIDOS[s](f) : f.servicios?.includes(s) || (PALABRA[s] && facturado(f, PALABRA[s])));

const plan = (nombre) => [`Clientes con plan ${nombre}`, (f) => (f.planes || []).some((p) => p.toUpperCase() === nombre)];
const sin = (servicio, extra = () => true, texto = 'Clientes') => [`${texto} sin «${servicio}»`, (f) => !tieneServicio(f, servicio) && extra(f)];
const CONTA = tieneContabilidad;

// ---- Los casos ----------------------------------------------------------------
// [nombre, [a quién, regla] , asunto, párrafos, { venta, imagen, alt }]
// Con `imagen` los párrafos van tal cual (HTML) debajo de ella: lib/plantillasListas.js.
const GRUPOS = {
  'Según su plan': [
    ['GO: ¿te sigue calzando tu plan?', plan('GO'), '¿Tu plan sigue siendo el que necesitas?', ['Hoy tienes el plan {{plan}} para {{empresa}}. Si tu empresa creció o cambió, puede que otro te sirva más.', 'Responde este correo y lo revisamos juntos en unos minutos.'], { venta: 1 }],
    ['EMPRENDEDOR: tu empresa creció', plan('EMPRENDEDOR'), '¿{{empresa}} está creciendo?', ['Cuando aumentan las ventas o los documentos, conviene revisar si el plan {{plan}} sigue siendo suficiente.', '¿Lo conversamos? Responde este correo y coordinamos una llamada corta.'], { venta: 1 }],
    ['FULL EMPRENDEDOR: reunión de revisión', plan('FULL EMPRENDEDOR'), 'Agendemos tu reunión de revisión', ['Queremos revisar contigo cómo va {{empresa}} y resolver tus dudas contables.', 'Responde con un día y una hora que te acomoden.']],
    ['EXECUTIVE: reunión de planificación', plan('EXECUTIVE'), 'Planifiquemos el próximo año de {{empresa}}', ['Antes de cerrar el año conviene mirar juntos los resultados y lo que viene.', 'Responde con un día y una hora que te acomoden y lo dejamos agendado.']],
    ['FREE: conoce los planes', plan('FREE'), 'Conoce lo que podemos hacer por {{empresa}}', ['Hoy estás en el plan {{plan}}. Si necesitas que llevemos la contabilidad o tus declaraciones, tenemos planes para empresas de distintos tamaños.', 'Cuéntanos qué necesitas y te proponemos uno.'], { venta: 1 }],
    ['Oficina virtual: sácale provecho', ['Clientes con oficina virtual', tieneOv], 'Tu oficina virtual: ¿necesitas algo?', ['Gracias por tener tu oficina virtual con nosotros.', 'Si cambió algún dato de {{empresa}} o tienes dudas sobre tu dirección, responde este correo.']],
    ['Oficina virtual mensual: pasa a anual', plan('OFICINA VIRTUAL MENSUAL'), 'Simplifica el pago de tu oficina virtual', ['Hoy pagas tu oficina virtual mes a mes. También puedes contratarla por un año y hacer un solo pago.', '¿Te enviamos la información? Responde este correo.'], { venta: 1 }],
    ['Remuneraciones: novedades del mes', ['Clientes con remuneraciones', tieneRrhh], 'Envíanos las novedades de tus trabajadores', ['Para preparar las remuneraciones de {{mes}}, envíanos contratos nuevos, renuncias, licencias, vacaciones, horas extra y bonos.', 'Si no hubo cambios, responde «sin novedades».']],
    ['Contabilidad: cómo aprovechar tu plan', ['Clientes con contabilidad', CONTA], 'Aprovecha mejor tu plan {{plan}}', ['Con tu plan puedes escribirnos cuando tengas una duda contable o tributaria, antes de tomar la decisión.', '¿Hay algo que quieras resolver este mes? Responde este correo.']],
    ['Con más de un plan: resumen', ['Clientes con 2 o más planes', (f) => (f.planes || []).length > 1], 'Revisemos tus servicios con Simple Pyme', ['{{empresa}} tiene más de un servicio contratado con nosotros. Queremos confirmar que todos te estén sirviendo.', 'Responde este correo si quieres ajustar alguno.']],
  ],
  'Ofrecer lo que no tienen': [
    ['Oficina virtual', sin('Oficina Virtual', CONTA, 'Con contabilidad,'), '¿{{empresa}} necesita un domicilio tributario?', ['Si trabajas desde tu casa o no tienes oficina, puedes usar nuestro domicilio en Providencia para tu empresa.', '¿Te contamos cómo funciona? Responde este correo.'], { venta: 1 }],
    ['Contabilidad mensual', ['Con oficina virtual, sin contabilidad', (f) => tieneOv(f) && !CONTA(f)], '¿Quién lleva la contabilidad de {{empresa}}?', ['Ya tienes tu oficina virtual con nosotros. También podemos encargarnos de tu contabilidad y tus declaraciones mensuales.', 'Responde este correo y te proponemos un plan.'], { venta: 1 }],
    ['Remuneraciones', sin('Remuneraciones (RRHH)', CONTA, 'Con contabilidad,'), '¿Tienes trabajadores o vas a contratar?', ['Podemos encargarnos de los contratos, las liquidaciones de sueldo y las cotizaciones de tus trabajadores.', 'Cuéntanos cuántas personas trabajan en {{empresa}} y te cotizamos.'], { venta: 1 }],
    ['Operación Renta', sin('Operación Renta (F22 anual)'), 'Prepara con tiempo la Renta de {{empresa}}', ['La declaración anual de renta se presenta en abril. Si la preparamos antes, hay tiempo para revisar todo con calma.', '¿Quieres que la hagamos nosotros? Responde este correo y te cotizamos.'], { venta: 1 }],
    ['Página web', sin('Página Web'), '¿{{empresa}} ya tiene página web?', ['Muchos clientes buscan en internet antes de comprar. Podemos ayudarte a tener una página simple con tus datos y servicios.', '¿Te interesa? Responde este correo.'], { venta: 1 }],
    ['Marketing', sin('Marketing'), '¿Quieres que más clientes conozcan {{empresa}}?', ['Además de la contabilidad, podemos ayudarte a dar a conocer tu negocio.', 'Cuéntanos qué vendes y a quién, y lo conversamos.'], { venta: 1 }],
    ['Facturación electrónica', sin('Facturación Electrónica'), '¿Te ayudamos a emitir tus facturas?', ['Si emitir facturas o boletas te quita tiempo, podemos ayudarte a dejarlo ordenado.', 'Responde este correo y vemos tu caso.'], { venta: 1 }],
    ['Modificación de sociedad', sin('Modificación de Sociedad'), '¿Cambió algo en tu sociedad?', ['Entrada o salida de socios, cambio de domicilio, de giro o de administrador: todos esos cambios se deben formalizar.', 'Si {{empresa}} tiene uno pendiente, responde este correo y te orientamos.'], { venta: 1 }],
    ['Creación de otra empresa', sin('Creación de Empresa'), '¿Estás pensando en un nuevo negocio?', ['Si vas a abrir otra empresa, te ayudamos a crearla y a partir con todo en regla.', 'Responde este correo y te explicamos los pasos.'], { venta: 1 }],
    ['Trámites en la Dirección del Trabajo', sin('Trámites Dirección del Trabajo'), '¿Tienes un trámite laboral pendiente?', ['Te ayudamos con los trámites de tus trabajadores ante la Dirección del Trabajo.', 'Cuéntanos tu caso respondiendo este correo.'], { venta: 1 }],
    ['Auditoría contable', sin('Auditorías Contables', (f) => tienePlan(f, /EXECUTIVE|FULL/i), 'EXECUTIVE y FULL,'), '¿Revisamos a fondo la contabilidad de {{empresa}}?', ['Una auditoría ayuda a encontrar errores antes de que se transformen en un problema, por ejemplo si vas a pedir un crédito o a sumar un socio.', '¿Lo conversamos? Responde este correo.'], { venta: 1 }],
    ['Normalización tributaria', ['Con F29 pendiente, sin «Normalización Tributaria»', (f) => f.f29 === 'PENDIENTE' && !tieneServicio(f, 'Normalización Tributaria')], 'Pongamos al día a {{empresa}} en el SII', ['Vemos una declaración mensual pendiente. Podemos revisar tu situación y ayudarte a ponerla al día.', 'Responde este correo y te explicamos cómo partir.'], { venta: 1 }],
    ['Bloqueo de facturas', sin('Bloqueo de Factura'), '¿El SII te bloqueó la emisión de facturas?', ['Si no puedes emitir facturas o tienes restricciones en el SII, podemos revisar el motivo y ayudarte a solucionarlo.', 'Si es tu caso, responde este correo.'], { venta: 1 }],
    ['Prescripción de deudas', sin('Prescripción de Deudas'), '¿Tienes deudas tributarias antiguas?', ['Algunas deudas antiguas pueden estar prescritas. Hay que revisarlas una por una.', 'Si quieres que miremos tu caso, responde este correo.'], { venta: 1 }],
  ],
  'Cobranza y pagos': [
    ['Factura por vencer', ['Con factura impaga, todavía en plazo', (f) => f.impagas > 0 && f.vencidas === 0], 'Tu factura N° {{factura}} vence el {{vencimiento}}', ['Te recordamos que la factura N° {{factura}} de {{empresa}}, por {{saldo}}, vence el {{vencimiento}}.', 'Puedes pagarla aquí: {{enlace_pago}}', 'Si ya pagaste, no tienes que hacer nada.']],
    ['Una factura vencida', ['Con 1 factura vencida', (f) => f.vencidas === 1], 'Factura N° {{factura}} pendiente de pago', ['La factura N° {{factura}} de {{empresa}} venció el {{vencimiento}} y tiene un saldo de {{saldo}}.', 'Puedes pagarla aquí: {{enlace_pago}}', 'Si ya pagaste, responde con el comprobante.']],
    ['Dos o más vencidas: acordemos', ['Con 2 o más facturas vencidas', (f) => f.vencidas >= 2], 'Conversemos sobre tus facturas pendientes', ['{{empresa}} tiene estas facturas pendientes: {{estado_cuenta}}.', 'Responde este correo y buscamos juntos una forma de ponerte al día.']],
    ['¿Ya pagaste? Envía el comprobante', ['Con facturas vencidas que pagan por transferencia', (f) => f.vencidas > 0 && f.transfiere], '¿Ya pagaste la factura N° {{factura}}?', ['No encontramos el pago de la factura N° {{factura}}, por {{saldo}}.', 'Si ya transferiste, responde este correo con el comprobante y lo registramos.']],
    ['Paga en línea', ['Pagan por transferencia', (f) => f.transfiere && f.vencidas === 0], 'También puedes pagar en línea', ['Además de la transferencia, tus facturas se pueden pagar con el botón que viene en el correo.', 'Así el pago queda identificado con tu factura y no tienes que enviar el comprobante.']],
    ['Gracias por pagar a tiempo', ['Pagaron a tiempo sus últimas 3 facturas o más', (f) => f.puntual], 'Gracias por estar siempre al día', ['Queremos agradecerte: {{empresa}} paga sus facturas a tiempo y eso nos ayuda mucho.', 'Si hay algo que podamos mejorar, cuéntanos.']],
    ['Confirma a quién enviamos las facturas', ['Todos los clientes', () => true], '¿A qué correo enviamos las facturas de {{empresa}}?', ['Hoy enviamos tus facturas a {{correo}}.', 'Si deben llegar a otra persona o a más de una, responde con los correos.']],
  ],
  'Impuestos y fechas': [
    ['F29 pendiente', ['Con F29 pendiente', (f) => f.f29 === 'PENDIENTE'], 'Nos falta información para tu F29', ['Todavía no podemos cerrar la declaración mensual de {{empresa}}.', 'Responde este correo con tus ventas, compras y boletas pendientes, o para confirmar que no hay más documentos.']],
    ['Documentos del mes', ['Clientes con contabilidad', CONTA], 'Envíanos los documentos de {{mes}}', ['Para llevar al día la contabilidad de {{empresa}}, envíanos la cartola del banco, las boletas de honorarios y los gastos del mes.', 'Puedes responder este correo con los archivos.']],
    ['Cierre de año', ['Clientes con contabilidad', CONTA], 'Cerremos el año de {{empresa}} en orden', ['Antes del 31 de diciembre revisa que estén emitidas todas tus facturas del año y guarda los respaldos de tus gastos.', 'Si tienes dudas sobre algún documento, responde este correo.']],
    ['Antecedentes para la Renta', ['Con Operación Renta contratada', (f) => tieneServicio(f, 'Operación Renta (F22 anual)')], 'Antecedentes para tu declaración de Renta', ['Para preparar la Renta de {{empresa}} necesitamos tus cartolas, créditos, inversiones y retiros del año.', 'Responde este correo con lo que ya tengas.']],
    ['Declaraciones juradas', ['Clientes con contabilidad', CONTA], 'Se acercan las declaraciones juradas', ['En marzo se informan al SII datos como sueldos, honorarios y retiros del año anterior.', 'Si pagaste honorarios o hiciste retiros que no nos informaste, responde este correo.']],
    ['Patente municipal', ['Clientes con contabilidad', CONTA], 'Revisa la patente municipal de {{empresa}}', ['La patente comercial se paga en enero y en julio.', 'Revisa si tu municipalidad ya tiene el cobro disponible. Si necesitas algún documento contable, responde este correo.']],
    ['Reunión contable', ['Clientes con contabilidad', CONTA], 'Agenda tu reunión contable', ['Queremos revisar contigo los números de {{empresa}} y resolver tus dudas.', 'Responde con un día y una hora que te acomoden.']],
    ['Feliz Navidad', ['Todos los clientes, con la imagen de Navidad', () => true], '¡Feliz Navidad! Un saludo de Simple Pyme', [
      '<p style="text-align:center; font-size:20px; font-weight:700; color:#178a3d">¡Felices fiestas!</p>',
      '<p style="text-align:center; font-size:15px; color:#374151">Ha sido un gusto acompañarte este año. Que tengas una linda Navidad y un muy buen año nuevo. ¡Nos vemos pronto!</p>',
    ], { imagen: 'navidad', alt: '¡Feliz Navidad! En Simple Pyme queremos desearte una muy Feliz Navidad. ¡Gracias por confiar en nosotros durante todo el año!' }],
    ['Saludo de fin de año', ['Todos los clientes', () => true], 'Gracias por este año, {{empresa}}', ['Gracias por confiar en Simple Pyme durante este año.', 'Te deseamos felices fiestas y un próximo año con buenos resultados.']],
  ],
  'Datos y relación': [
    ['Falta la clave del SII', ['Con contabilidad, sin clave del SII guardada', (f) => CONTA(f) && f.sinClaveSii], 'Necesitamos actualizar tu acceso al SII', ['Para declarar por {{empresa}} necesitamos actualizar tu acceso al SII.', 'Por seguridad, no envíes tu clave por correo. Responde con un horario y te llamamos.']],
    ['Completa los datos de tu empresa', ['Sin giro o sin teléfono en la ficha', (f) => f.faltanDatos], 'Ayúdanos a completar los datos de {{empresa}}', ['Nos faltan algunos datos en tu ficha.', 'Responde este correo con tu giro, dirección y un teléfono de contacto.']],
    ['Crea tu acceso a Octopus', ['Clientes sin cuenta en Octopus', (f) => !f.cuenta], '¿Quieres ver los números de {{empresa}} en línea?', ['Podemos crearte un acceso para ver tus declaraciones y ventas cuando quieras.', 'Responde este correo si lo quieres activar.']],
    ['¿Cómo lo estamos haciendo?', ['Todos los clientes', () => true], '¿Cómo lo estamos haciendo?', ['Tu opinión nos ayuda a mejorar.', 'Del 1 al 7, ¿qué nota le pones a nuestro servicio y qué cambiarías? Responde este correo, lo leemos nosotros.']],
    ['Recomiéndanos', ['Pagan a tiempo', (f) => f.puntual], '¿Conoces a alguien que necesite un contador?', ['Si te ha servido trabajar con nosotros, recomiéndanos a otro emprendedor.', 'Responde con su nombre y cuéntale que lo vamos a contactar.'], { venta: 1 }],
  ],
  'Recuperar contactos': [
    ['Ex clientes: ¿volvemos a trabajar?', ['Ex clientes sin deuda', 'ex'], '¿Cómo está tu empresa, {{nombre}}?', ['Hace un tiempo trabajamos juntos y nos gustaría saber cómo te ha ido.', 'Si necesitas apoyo contable o tributario, responde este correo y lo vemos.'], { venta: 1 }],
    ['Ex clientes: solo la Renta', ['Ex clientes sin deuda', 'ex'], '¿Quién hará tu Renta este año?', ['Aunque ya no tengas un plan mensual con nosotros, podemos ayudarte con la declaración anual de renta de {{nombre}}.', 'Responde este correo y te cotizamos.'], { venta: 1 }],
    ['Ex clientes: oficina virtual', ['Ex clientes sin deuda', 'ex'], '¿{{nombre}} necesita un domicilio tributario?', ['Puedes usar nuestro domicilio en Providencia para tu empresa, sin contratar contabilidad.', '¿Te contamos cómo funciona? Responde este correo.'], { venta: 1 }],
    ['Cotizaron y no siguieron', ['Contactos con propuesta enviada o reunión', 'propuesta'], '¿Retomamos la conversación?', ['Hola, {{nombre}}. Hace un tiempo conversamos sobre los servicios de Simple Pyme.', 'Si todavía lo necesitas, responde este correo y actualizamos la propuesta.'], { venta: 1 }],
    ['Preguntaron y no contrataron', ['Contactos que preguntaron y no contrataron', 'perdido'], '¿Pudiste resolver lo que necesitabas?', ['Hola, {{nombre}}. Nos escribiste hace un tiempo por un tema de tu empresa.', 'Si aún lo tienes pendiente, responde este correo y te orientamos.'], { venta: 1 }],
    ['Invitar a emprender en regla', ['Contactos que preguntaron y no contrataron', 'perdido'], '¿Sigues con la idea de tu empresa?', ['Hola, {{nombre}}. Si todavía quieres formalizar tu negocio, te explicamos los pasos y te acompañamos.', 'Responde este correo con tu idea.'], { venta: 1 }],
  ],
};

export const CASOS = Object.entries(GRUPOS).flatMap(([grupo, lista]) => lista.map(([nombre, [aQuien, regla], asunto, parrafos, op = {}]) => ({
  grupo, nombre, aQuien, asunto, venta: Boolean(op.venta),
  ...(op.imagen ? { imagen: op.imagen, alt: op.alt } : {}),
  // Texto = viene de fuera de la cartera (ex clientes o contactos).
  ...(typeof regla === 'string' ? { lista: regla } : { regla }),
  cuerpo: op.imagen ? parrafos.join('') : [typeof regla === 'string' ? 'Hola:' : 'Hola {{nombre|equipo}}:', ...parrafos].slice(/^Hola/.test(parrafos[0]) ? 1 : 0).map((p) => `<p>${p}</p>`).join(''),
}))).map((c, i) => ({ id: i + 1, ...c }));

/** A quién le toca un caso. `frenados` = los que calzan pero no conviene ofrecerles ahora. */
export function destinatariosDe(caso, { fichas = [], contactos = [], tope = null } = {}) {
  if (caso.lista) return { filas: contactos.filter((c) => c.lista === caso.lista), frenados: 0 };
  const calzan = fichas.filter((f) => f.conCorreo && caso.regla(f));
  const vistos = new Set();
  const van = caso.venta ? calzan.filter((f) => !f.vencidas && !f.campanaReciente && !f.sinOfertas && !(tope && f.correos30 >= tope)
    // Varias empresas con el mismo correo: una sola oferta.
    && (!f.correo || (!vistos.has(f.correo) && vistos.add(f.correo)))) : calzan;
  return { ids: van.map((f) => f.id), frenados: calzan.length - van.length };
}

/** El grupo libre: con este plan y/o sin este servicio. Se trata como oferta. */
export const grupoLibre = ({ plan: p, sinServicio }, datos) => destinatariosDe({
  venta: true, regla: (f) => (!p || (f.planes || []).includes(p)) && (!sinServicio || !tieneServicio(f, sinServicio)),
}, datos);
