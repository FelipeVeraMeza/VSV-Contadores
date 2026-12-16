// ============================================================================
// CUANDO LA IA PASA EL CASO, ALGUIEN SE ENTERA · 28-09-2026
// ----------------------------------------------------------------------------
// La IA le decía al cliente «le pido a alguien del equipo que lo llame mañana»
// y nada en el sistema lo registraba: nadie llamaba. Ahora la IA marca el
// traspaso con [[PASAR: motivo]], el bot quita la marca antes de enviar y crea
// una tarea de llamada en el CRM.
// ============================================================================
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { pool, cerrar } from '../arnes.mjs';
import { extraerTraspaso, construirConocimiento } from '../../src/services/whatsapp/ia.js';
import { crearTareaDeTraspaso, armarTextoPrecios } from '../../src/services/whatsapp/whatsappRepo.js';
import { INSTRUCCIONES, CONOCIMIENTO, MANUAL_VENTAS } from '../../src/services/whatsapp/conocimiento.js';

after(cerrar);

describe('La marca de traspaso', () => {
  test('se lee el motivo y el cliente NO ve la marca', () => {
    const r = extraerTraspaso('Alguien del equipo lo va a contactar.\n[[PASAR: quiere configurar la facturación]]');
    assert.equal(r.motivo, 'quiere configurar la facturación');
    assert.equal(r.texto, 'Alguien del equipo lo va a contactar.');
  });
  test('sin marca no hay traspaso', () => {
    assert.deepEqual(extraerTraspaso('Sí, lo hacemos.'), { texto: 'Sí, lo hacemos.', motivo: null, servicios: [], cotizado: false, datos: {}, ficha: {}, pago: null, noContrata: null, agendar: null });
  });
  // 05-10-2026: «¿cuáles son los valores?» se contestaba preguntando cuánto
  // factura, sin saber si buscaba contabilidad u oficina virtual.
  test('la marca de SERVICIO se lee, se suma a la de PASAR y el cliente no la ve', () => {
    const r = extraerTraspaso('Se cotiza según el caso, lo llama un contador.\n[[SERVICIO: Creación de Empresa]]\n[[PASAR: cotizar creación de empresa]]');
    assert.deepEqual(r.servicios, ['Creación de Empresa']);
    assert.equal(r.motivo, 'cotizar creación de empresa');
    assert.equal(r.texto, 'Se cotiza según el caso, lo llama un contador.');
  });
  test('las marcas COTIZADO y DATOS se leen y el cliente no las ve', () => {
    const r = extraerTraspaso('Listo, un ejecutivo le envía el contrato.\n[[COTIZADO]]\n[[DATOS: nombre=Juan Pérez Soto; rut=76.123.456-7; correo=juan@correo.cl; clave=1234]]');
    assert.equal(r.cotizado, true);
    assert.deepEqual(r.datos, { nombre: 'Juan Pérez Soto', rut: '76.123.456-7', correo: 'juan@correo.cl' },
      'solo se aceptan nombre, rut y correo: una «clave» nunca se guarda');
    assert.equal(r.texto, 'Listo, un ejecutivo le envía el contrato.');
  });
  test('al modelo de respaldo NO se le manda thinkingBudget (los 3.5 responden 400)', async () => {
    const { aceptaSinRazonar, MODELO_RESPALDO, MODELO_POR_DEFECTO } = await import('../../src/services/whatsapp/ia.js');
    assert.equal(aceptaSinRazonar(MODELO_POR_DEFECTO), true);
    assert.equal(aceptaSinRazonar(MODELO_RESPALDO), false, `${MODELO_RESPALDO} rechaza thinkingBudget: el respaldo fallaría siempre`);
  });
  // 05-10-2026 · manual de creación de empresas + decisiones de Felipe.
  test('la oficina virtual es ANUAL ($70.000 + IVA), no «$10.000 al mes»', () => {
    const t = armarTextoPrecios([{ nombre: 'OFICINA VIRTUAL', precio_base: 10000, tramo_orden: 1,
      tramo_min: 0, tramo_max: null, precio_neto: 10000, rrhh_gratis: 0 }]);
    assert.doesNotMatch(t, /OFICINA VIRTUAL: \$10\.000/, 'la tabla de precios vuelve a ofrecer la OV a $10.000 mensual');
    assert.match(t, /\$70\.000 \+ IVA por 12 meses/);
    assert.match(CONOCIMIENTO, /\$70\.000 \+ IVA \(\$83\.300 en total\)\s+cubre 12 meses/);
  });
  test('la marca FICHA solo acepta las claves del manual (nunca una «clave»)', () => {
    const r = extraerTraspaso('Gracias.\n[[FICHA: actividad=venta de ropa; stock=sí, en su casa; clave=Perro123; socios=2]]');
    assert.deepEqual(r.ficha, { actividad: 'venta de ropa', stock: 'sí, en su casa', socios: '2' });
    assert.equal(r.texto, 'Gracias.');
  });
  test('la ficha extraída NUNCA guarda una contraseña, pero sí que «tiene» la clave', async () => {
    const { sinClaves } = await import('../../src/services/whatsapp/ia.js');
    assert.doesNotMatch(sinClaves('cédula vigente, mi clave del sii es Perro123'), /Perro123/);
    assert.doesNotMatch(sinClaves('contraseña: abc.456'), /abc\.456/);
    assert.equal(sinClaves('tiene ClaveÚnica y clave del SII'), 'tiene ClaveÚnica y clave del SII');
  });
  test('tono: tutea, se presenta como Matías (pedido de Mati, 06-10), ofrece la contabilidad como opción', () => {
    assert.match(INSTRUCCIONES, /Te llamas Matías/);
    assert.match(INSTRUCCIONES, /«Hola, soy\s+Matías, de Simple Pyme»/);
    // Un nombre no es permiso para mentir: si le preguntan, no dice que es humano.
    assert.match(INSTRUCCIONES, /NO\s+lo niegues ni digas que eres humano/);
    assert.match(INSTRUCCIONES, /Tuteas/);
    assert.match(INSTRUCCIONES, /VENTA CRUZADA, UNA SOLA VEZ/);
    assert.match(INSTRUCCIONES, /No la sumes al total ni la des por\s+aceptada/);
  });
  test('el modelo nunca escribe los datos de pago: los manda el sistema', () => {
    // Desde el 06-10 hay medios de pago reales (Flow y cuenta BCI), pero el
    // modelo solo marca [[PAGO]]: un dígito mal copiado manda la plata a otro lado.
    assert.match(INSTRUCCIONES, /NUNCA escribas tú el enlace, la cuenta, el banco ni el RUT/);
    assert.doesNotMatch(INSTRUCCIONES, /70809538|flow\.cl/, 'los datos de pago no van en el prompt');
  });
  test('las instrucciones prohíben pedir claves y prometer «contratado»', () => {
    assert.match(INSTRUCCIONES, /NUNCA pidas claves/);
    assert.match(INSTRUCCIONES, /NUNCA digas que quedó contratado/);
    assert.match(INSTRUCCIONES, /\[\[COTIZADO\]\]/);
    assert.match(INSTRUCCIONES, /\[\[DATOS:/);
  });
  test('las instrucciones piden el SERVICIO antes que la facturación', () => {
    assert.match(INSTRUCCIONES, /1 · DESCUBRIR QUÉ NECESITA/);
    assert.match(INSTRUCCIONES, /\[\[SERVICIO:/);
    assert.match(INSTRUCCIONES, /No preguntes la facturación/);
  });
  test('una marca vacía igual crea la tarea, con motivo genérico', () => {
    assert.equal(extraerTraspaso('Lo contactamos. [[PASAR: ]]').motivo, 'lo pidió el cliente');
  });
  test('cualquier [[...]] se borra antes de llegar al cliente', () => {
    assert.equal(extraerTraspaso('Listo [[OTRA COSA]]').texto, 'Listo');
  });
  test('las instrucciones piden la marca y prohíben prometer «mañana»', () => {
    assert.match(INSTRUCCIONES, /\[\[PASAR:/);
    assert.match(INSTRUCCIONES, /NUNCA prometas un momento/);
  });
});

describe('Los precios', () => {
  test('el conocimiento ya no dice que el tramo es anual', () => {
    assert.doesNotMatch(CONOCIMIENTO, /al año, y sube por tramos|facturación anual/i);
  });
  test('la tabla sale de la base y se agrega aunque no haya conocimiento cargado', () => {
    const t = armarTextoPrecios([
      { nombre: 'GO', precio_base: 30000, tramo_orden: 1, tramo_min: 0, tramo_max: 3000000, precio_neto: 30000, rrhh_gratis: 0 },
      { nombre: 'GO', precio_base: 30000, tramo_orden: 2, tramo_min: 3000000, tramo_max: null, precio_neto: 40000, rrhh_gratis: 0 },
    ]);
    // Manual v3.0 (06-10-2026): el tramo se busca con compras + ventas del mes.
    assert.match(t, /COMPRAS MÁS VENTAS DEL MES/);
    assert.doesNotMatch(t, /FACTURA LA EMPRESA/);
    // Neto y, entre paréntesis, el total con IVA ya calculado.
    assert.match(t, /\$0 a \$3\.000\.000: \$30\.000 \(\$35\.700\)/);
    // Un último tramo sin techo se dice «sobre».
    assert.match(t, /sobre \$3\.000\.000: \$40\.000 \(\$47\.600\)/);
    assert.ok(construirConocimiento([], t).endsWith(t));
  });
  test('el último tramo con techo dice hasta dónde llega (sobre eso lo ve el equipo)', () => {
    const t = armarTextoPrecios([
      { nombre: 'EXECUTIVE', precio_base: 50000, tramo_orden: 4, tramo_min: 50000000, tramo_max: 100000000, precio_neto: 200000 },
      { nombre: 'EXECUTIVE', precio_base: 50000, tramo_orden: 5, tramo_min: 100000000, tramo_max: 300000000, precio_neto: 350000 },
    ]);
    assert.match(t, /\$100\.000\.000 a \$300\.000\.000: \$350\.000 \(\$416\.500\)/);
    assert.doesNotMatch(t, /sobre \$100\.000\.000/);
  });
  test('FULL EMPRENDEDOR no se cotiza y EMPRENDEDOR es solo sin movimientos', () => {
    const t = armarTextoPrecios([
      { nombre: 'EMPRENDEDOR', precio_base: 10000, tramo_orden: 0, tramo_min: 0, tramo_max: 300000000, precio_neto: 10000 },
      { nombre: 'FULL EMPRENDEDOR', precio_base: 60500, tramo_orden: 1, tramo_min: 0, tramo_max: 3000000, precio_neto: 60500, rrhh_gratis: 2 },
      { nombre: 'FULL EMPRENDEDOR', precio_base: 60500, tramo_orden: 2, tramo_min: 3000000, tramo_max: 10000000, precio_neto: 85000, rrhh_gratis: 3 },
    ]);
    assert.match(t, /EMPRENDEDOR: \$10\.000 \+ IVA \(\$11\.900\), tarifa plana SOLO sin compras ni ventas/);
    assert.match(t, /FULL EMPRENDEDOR: NO se ofrece/);
    assert.doesNotMatch(t, /\$60\.500|RRHH gratis/, 'el bot volvería a ofrecer Full Emprendedor o RRHH gratis');
  });
});

// MANUAL DE ATENCIÓN Y VENTAS v3.0 · 06-10-2026
// Las «comprobaciones de comportamiento» del capítulo 28 del manual, sobre el
// texto que recibe el modelo. No prueban lo que responde Gemini (cambia en cada
// corrida): prueban que la regla esté escrita y que no vuelva la anterior.
describe('El manual v3.0 está en lo que lee el bot', () => {
  const todo = `${INSTRUCCIONES}\n${CONOCIMIENTO}\n${MANUAL_VENTAS}`;
  test('compra sin venta: pasa de Emprendedor a Go', () => {
    assert.match(MANUAL_VENTAS, /UNA compra, aunque sea chica, ya\s+saca al cliente de Emprendedor/);
  });
  test('el tramo es compras + ventas: $2M + $2M = base de $4M', () => {
    assert.match(MANUAL_VENTAS, /compras \$2\.000\.000 \+ ventas \$2\.000\.000 = \$4\.000\.000/);
    assert.match(INSTRUCCIONES, /cuánto suman sus compras más sus ventas del mes/);
    assert.doesNotMatch(INSTRUCCIONES, /cuánto factura la empresa al mes/);
  });
  test('solo tres planes: nunca ofrece Full Emprendedor ni Advance', () => {
    assert.match(INSTRUCCIONES, /Nunca ofrezcas FULL EMPRENDEDOR ni ADVANCE/);
    assert.doesNotMatch(INSTRUCCIONES, /con trabajadores →\s+FULL EMPRENDEDOR/);
  });
  test('la oficina virtual es solo para servicios', () => {
    assert.match(MANUAL_VENTAS, /SOLO para empresas de servicios/);
  });
  test('oficina + patente usa el paquete de $100.000 + IVA, sin duplicar', () => {
    assert.match(MANUAL_VENTAS, /Paquete oficina virtual \+ patente \| \$100\.000 \| \$119\.000/);
    assert.match(MANUAL_VENTAS, /Creación \+ paquete oficina y patente: \$200\.000 \+ IVA = \$238\.000/);
    assert.doesNotMatch(todo, /\$230\.000|\$273\.700/, 'vuelve la suma vieja creación + oficina + patente sin paquete');
  });
  test('firma digital de la escritura: $500 por firma, aparte', () => {
    assert.match(MANUAL_VENTAS, /firma digital \$500 por\s+cada firma/);
  });
  test('marca a $199.000 + IVA, no el afiche de $199.990', () => {
    assert.match(MANUAL_VENTAS, /Registro de marca \| \$199\.000 \| \$236\.810/);
    assert.doesNotMatch(todo, /199\.990|199\.290/);
  });
  // 16-12-2026: la agenda quedó conectada. La IA ofrece SOLO horas reales y
  // deja la marca; la confirmación con el enlace la manda el sistema.
  test('agenda conectada: solo horas de la agenda, la confirmación es del sistema', () => {
    assert.doesNotMatch(MANUAL_VENTAS, /No hay agenda conectada/);
    assert.match(MANUAL_VENTAS, /ofrece SOLO\s+esas/);
    assert.match(INSTRUCCIONES, /\[\[AGENDAR: AAAA-MM-DD HH:MM \| motivo\]\]/);
    assert.match(INSTRUCCIONES, /Nunca inventes una hora que no esté en la lista/);
    assert.match(INSTRUCCIONES, /La reunión la confirma el sistema/);
  });
  test('la patente municipal no se presenta con un rango en pesos', () => {
    assert.doesNotMatch(todo, /\$30\.000 y \$60\.000 semestrales/);
  });
  test('«Dejé tu solicitud de reunión» sin [[PASAR]] igual pasa el caso', async () => {
    // Medido contra Gemini el 06-10-2026: 3 de 3 veces lo dijo sin la marca.
    const { motivoDeReunion } = await import('../../src/services/whatsapp/ia.js');
    assert.equal(
      motivoDeReunion('Perfecto. Dejé tu solicitud de reunión online; alguien del equipo te escribe.',
        { mensaje: 'Para revisar si me conviene SpA o Limitada, online' }),
      'reunión: Para revisar si me conviene SpA o Limitada, online');
    assert.equal(motivoDeReunion('Ok', { ficha: { reunion: 'x' } }), null, 'sin la frase no se inventa una reunión');
    assert.equal(motivoDeReunion('¿La prefieres online o presencial?'), null, 'preguntar no es dejar la solicitud');
  });
  test('la ficha guarda compras, ventas y plan, nunca una clave', () => {
    assert.deepEqual(extraerTraspaso('[[FICHA: apto=sí; compatible=no, se propuso anexo; pago=transferencia]]').ficha,
      { apto: 'sí', compatible: 'no, se propuso anexo', pago: 'transferencia' });
    const r = extraerTraspaso('Ok.\n[[FICHA: compras=$100.000; ventas=sin ventas; plan=Go; clave=abc]]');
    assert.deepEqual(r.ficha, { compras: '$100.000', ventas: 'sin ventas', plan: 'Go' });
  });
});

describe('La tarea de llamada', () => {
  async function enTransaccion(fn) {
    const c = await pool.connect();
    try { await c.query('BEGIN'); return await fn(c); }
    finally { await c.query('ROLLBACK'); c.release(); }
  }

  test('se crea una sola por conversación mientras siga abierta', async () => {
    await enTransaccion(async (c) => {
      const { rows: [s] } = await c.query(`SELECT * FROM whatsapp_sesion WHERE creado_por IS NOT NULL LIMIT 1`);
      const { rows: [conv] } = await c.query(
        `INSERT INTO whatsapp_conversacion (sesion_id, jid, telefono, nombre_contacto)
         VALUES ($1, '56900000000@s.whatsapp.net', '56900000000', 'QA traspaso') RETURNING *`, [s.id]);
      const ultimos = [{ direccion: 'in', cuerpo: 'Quiero facturar' }];
      const a = await crearTareaDeTraspaso({ sesion: s, conv, motivo: 'quiere facturar', ultimos }, c);
      assert.equal(a.creada, true);
      const { rows: [t] } = await c.query(
        `SELECT tipo, prioridad, estado, origen, responsable_id, titulo, descripcion FROM tarea WHERE id = $1`, [a.tareaId]);
      assert.equal(t.tipo, 'llamada');
      assert.equal(t.origen, 'ia');
      assert.equal(t.responsable_id, s.creado_por, 'la tarea no quedó a nombre de quien administra el número');
      assert.match(t.titulo, /QA traspaso: quiere facturar/);
      assert.match(t.descripcion, /Cliente: Quiero facturar/);

      const b = await crearTareaDeTraspaso({ sesion: s, conv, motivo: 'otra vez', ultimos }, c);
      assert.equal(b.creada, false, 'se apiló una segunda tarea para la misma conversación');
      assert.equal(b.tareaId, a.tareaId);
    });
  });

  // 05-10-2026: la IA pasaba el caso al ofrecer el cierre, y el nombre, RUT y
  // correo que el cliente mandaba después no quedaban en la tarea.
  test('la tarea abierta se ACTUALIZA con los mensajes que llegan después', async () => {
    await enTransaccion(async (c) => {
      const { rows: [s] } = await c.query(`SELECT * FROM whatsapp_sesion WHERE creado_por IS NOT NULL LIMIT 1`);
      const { rows: [conv] } = await c.query(
        `INSERT INTO whatsapp_conversacion (sesion_id, jid, telefono, nombre_contacto)
         VALUES ($1, '56900000001@s.whatsapp.net', '56900000001', 'QA cierre') RETURNING *`, [s.id]);
      const a = await crearTareaDeTraspaso({ sesion: s, conv, motivo: 'cerrar venta: Oficina Virtual',
        ultimos: [{ direccion: 'in', cuerpo: 'si' }] }, c);
      const b = await crearTareaDeTraspaso({ sesion: s, conv, motivo: 'cerrar venta: Oficina Virtual',
        ultimos: [{ direccion: 'in', cuerpo: 'si' }, { direccion: 'in', cuerpo: 'Juan Pérez, RUT 76.123.456-7, juan@correo.cl' }] }, c);
      assert.equal(b.tareaId, a.tareaId);
      const { rows: [t] } = await c.query('SELECT descripcion FROM tarea WHERE id = $1', [a.tareaId]);
      assert.match(t.descripcion, /juan@correo\.cl/, 'los datos para el contrato no llegaron a la tarea');
    });
  });
});

// COMENTARIOS DE MATI · 06-10-2026 (tarea «IA WHATSAPP · Operaciones»)
describe('Los comentarios de Mati del 06-10', () => {
  test('pausa: entre 2 y 3 segundos desde que llegó el mensaje, nada si la IA ya tardó', async () => {
    const { esperaParaResponder } = await import('../../src/services/whatsapp/whatsappBot.js');
    assert.equal(esperaParaResponder(500, 0), 1500);
    assert.equal(esperaParaResponder(500, 1), 2500);
    assert.equal(esperaParaResponder(4000, 1), 0);
  });
  test('una pregunta, un tema: el ejemplo malo de Mati está prohibido', () => {
    assert.match(INSTRUCCIONES, /UNA pregunta por mensaje, sobre UN solo tema/);
    assert.match(INSTRUCCIONES, /MAL: «¿Tendrás stock o fabricarás\s+productos, y cuántos socios/);
  });
  test('diagnóstico: qué hará y cómo → domicilio compatible → representante apto, al final', () => {
    const i = (re) => MANUAL_VENTAS.search(re);
    assert.ok(i(/A\) QUÉ HARÁ Y CÓMO/) < i(/B\) DÓNDE LO HARÁ/), 'el domicilio va después de la actividad');
    assert.ok(i(/B\) DÓNDE LO HARÁ/) < i(/C\) REPRESENTANTE LEGAL APTO/), 'el representante va al final');
    assert.match(MANUAL_VENTAS, /¿Arrendarás un local comercial,\s+lo harás desde tu casa/);
    assert.match(MANUAL_VENTAS, /anexo de contrato/);
    assert.match(MANUAL_VENTAS, /poder o un contrato que permita el\s+uso comercial/);
    assert.match(MANUAL_VENTAS, /propón una solución compatible/);
    assert.match(MANUAL_VENTAS, /Concluye en voz alta/);
  });
  test('apto: nacionalidad, 18 años y cédula, y claves; si no es apto, el otro socio', () => {
    // Probado con clientes simulados el 06-10: sin estas preguntas dejó contratar
    // a un menor de 17 y no preguntó la nacionalidad a una extranjera.
    assert.match(MANUAL_VENTAS, /«¿Eres chileno o extranjero\?»/);
    assert.match(MANUAL_VENTAS, /«¿Tienes 18 años o más y tu cédula vigente\?»/);
    assert.match(MANUAL_VENTAS, /propón que el otro sea el\s+representante/);
    assert.match(MANUAL_VENTAS, /la venta no se cierra/);
  });
  test('la actividad con permiso sanitario se advierte (alimentos, peluquería)', () => {
    assert.match(MANUAL_VENTAS, /permiso sanitario, que no está incluido en la creación/);
  });
  test('cierre de Mati (20:43): ¿contratar? → débito, crédito o transferencia → comprobante', () => {
    assert.match(INSTRUCCIONES, /«¿Te gustaría contratar el servicio\?»/);
    assert.match(INSTRUCCIONES, /«¿Cómo prefieres pagar: débito, crédito o transferencia\?»/);
    // 06-10: la marca lleva los CÓDIGOS de lo contratado; el servidor pone los precios.
    assert.match(INSTRUCCIONES, /\[\[PAGO: débito \| formaliza, paquete_oficina_patente, firma x2\]\]/);
    assert.match(INSTRUCCIONES, /Códigos para la marca PAGO/);
    assert.match(INSTRUCCIONES, /\[\[NO_CONTRATA:/);
    assert.match(INSTRUCCIONES, /«Lo voy a pensar» NO es un no/);
  });
  test('los datos de pago son EXACTAMENTE los de Mati', async () => {
    const { DATOS_DE_PAGO, ENLACE_FLOW, medioDePago } = await import('../../src/services/whatsapp/cierre.js');
    assert.equal(ENLACE_FLOW, 'https://www.flow.cl/btn.php?token=xe78c9acb73c3eff5e917d5c932a4a2f7f971abe');
    assert.match(DATOS_DE_PAGO.tarjeta, /flow\.cl\/btn\.php\?token=xe78c9acb73c3eff5e917d5c932a4a2f7f971abe/);
    for (const dato of ['VOLLAIRE & OLIVOS SIMPLE PYME LTDA', 'Banco BCI', 'Cuenta corriente',
      'RUT 78.306.207-0', '70809538', 'matias.olivos@vsvconsultores.com']) {
      assert.ok(DATOS_DE_PAGO.transferencia.includes(dato), `falta «${dato}» en los datos de transferencia`);
    }
    for (const t of Object.values(DATOS_DE_PAGO)) assert.match(t, /comprobante/, 'no pide el comprobante');
    assert.equal(medioDePago('débito'), 'tarjeta');
    assert.equal(medioDePago('crédito'), 'tarjeta');
    assert.equal(medioDePago('transferencia'), 'transferencia');
    assert.equal(medioDePago('efectivo'), null, 'un medio que no existe no manda datos');
    assert.equal(medioDePago('débito o transferencia'), null, 'nombrar dos medios no es elegir');
  });
  test('el mensaje de pago dice el monto (el enlace de Flow es uno para todo)', async () => {
    const { montoDe, datosDePago } = await import('../../src/services/whatsapp/cierre.js');
    assert.equal(montoDe('Perfecto, son $83.300 en total.'), '$83.300');
    assert.equal(montoDe('$70.000 + IVA, $83.300 en total'), '$83.300', 'el total, no el neto');
    assert.equal(montoDe('Go $40.000 o Executive $70.000'), null, 'con dos montos y sin total no adivina');
    assert.match(datosDePago('tarjeta', '$83.300'), /Al pagar, ingresa el monto: \$83\.300\./);
    assert.match(datosDePago('transferencia', '$119.000'), /Monto a transferir: \$119\.000/);
    assert.match(datosDePago('tarjeta', null), /ingresa el monto total que te indiqué/);
  });
  test('LOS DATOS DE PAGO SALEN SOLO CUANDO EL CLIENTE ELIGIÓ (no por la marca del modelo)', async () => {
    // Medido contra Gemini el 06-10: al PREGUNTAR el medio dejó la marca con
    // las tres opciones. Con la regla vieja, la cuenta salía antes de elegir.
    const { medioElegido } = await import('../../src/services/whatsapp/cierre.js');
    assert.equal(medioElegido({ marca: 'débito | crédito | transferencia', mensajeCliente: 'Sí, dale, contratemos' }), null);
    assert.equal(medioElegido({ marca: 'transferencia', mensajeCliente: 'por transferencia' }), 'transferencia');
    assert.equal(medioElegido({ marca: 'transferencia', mensajeCliente: 'con débito mejor' }), 'tarjeta',
      'manda lo que dijo el cliente, aunque el modelo marque otra cosa');
    assert.equal(medioElegido({ marca: null, mensajeCliente: 'transferencia' }), null, 'sin marca no se manda');
  });
  test('las marcas de cierre se leen y no llegan al cliente', () => {
    const r = extraerTraspaso('Perfecto, son $119.000 en total.\n[[PAGO: transferencia]]');
    assert.equal(r.pago, 'transferencia');
    assert.equal(r.texto, 'Perfecto, son $119.000 en total.');
    const n = extraerTraspaso('Gracias, quedo atento.\n[[NO_CONTRATA: encontró otra oficina]]');
    assert.equal(n.noContrata, 'encontró otra oficina');
    assert.equal(n.texto, 'Gracias, quedo atento.');
  });
  test('NO CONTRATA: el prospecto pasa a inactivo con historial; un cliente no se toca', async () => {
    const { marcarNoContrata } = await import('../../src/services/whatsapp/whatsappRepo.js');
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      const { rows: [s] } = await c.query(`SELECT * FROM whatsapp_sesion WHERE organizacion_id IS NOT NULL LIMIT 1`);
      const nueva = async (estado, tel) => {
        const { rows: [p] } = await c.query(
          `INSERT INTO persona (nombre, estado, organizacion_id, activo) VALUES ('QA cierre', $1, $2, true) RETURNING id`,
          [estado, s.organizacion_id]);
        await c.query(`INSERT INTO persona_telefono (persona_id, telefono, telefono_norm) VALUES ($1, $2, $2)`, [p.id, tel]);
        return p.id;
      };
      const prospecto = await nueva('prospecto', '56911112222');
      const r = await marcarNoContrata({ sesion: s, telefono: '56911112222', motivo: 'no le interesa' }, c);
      assert.equal(r.cambiado, true);
      const { rows: [p] } = await c.query(`SELECT estado FROM persona WHERE id = $1`, [prospecto]);
      assert.equal(p.estado, 'inactivo');
      const { rows: [h] } = await c.query(`SELECT motivo FROM persona_estado_historial WHERE persona_id = $1`, [prospecto]);
      assert.match(h.motivo, /No quiso contratar por WhatsApp: no le interesa/);
      await nueva('activo', '56933334444');
      assert.equal((await marcarNoContrata({ sesion: s, telefono: '56933334444', motivo: 'x' }, c)).cambiado, false,
        'un cliente que dice que no a un servicio extra sigue siendo cliente');
    } finally { await c.query('ROLLBACK'); c.release(); }
  });
});

describe('Las gráficas de apoyo', () => {
  test('acompañan a una cotización, con la lámina del servicio', async () => {
    const { graficasPara } = await import('../../src/services/whatsapp/graficas.js');
    const g = (texto, servicios = []) => graficasPara({ texto, servicios, cotizado: true });
    assert.deepEqual(g('La oficina virtual cuesta $70.000 + IVA por 12 meses.'), ['oficina-virtual']);
    assert.deepEqual(g('La creación de empresa más el paquete de oficina virtual y patente suman $200.000 + IVA.'),
      ['formaliza-tu-pyme', 'oficina-virtual-patente']);
    assert.deepEqual(g('Executive cuesta $100.000 + IVA e incluye reunión mensual.'), ['contabilidad-executive']);
    assert.deepEqual(g('RRHH: $30.000 + IVA por tus 3 trabajadores.', ['Remuneraciones (RRHH)']), ['recursos-humanos']);
  });
  test('NO manda las láminas que el manual prohíbe ni adivina el plan', async () => {
    const { graficasPara } = await import('../../src/services/whatsapp/graficas.js');
    const g = (texto) => graficasPara({ texto, servicios: [], cotizado: true });
    assert.deepEqual(g('El registro de marca cuesta $199.000 + IVA.'), [], 'la de marca dice $199.990');
    assert.deepEqual(g('La patente en Providencia cuesta $60.000 + IVA.'), [], 'la de patente dice Las Condes');
    assert.deepEqual(g('Go cuesta $40.000 + IVA; Executive, $70.000 + IVA.'), [], 'Go no tiene lámina aprobada');
    assert.deepEqual(graficasPara({ texto: 'La oficina virtual sirve para servicios.', cotizado: false }), [],
      'sin precio no hay lámina');
  });
  test('todas las láminas del catálogo existen en disco', async () => {
    const { GRAFICAS, leerGrafica } = await import('../../src/services/whatsapp/graficas.js');
    for (const clave of Object.keys(GRAFICAS)) {
      const png = await leerGrafica(clave);
      assert.ok(png.length > 10_000, `${clave}.png falta o está vacía`);
    }
  });
  test('un monto en pesos cuenta como cotización; «$500» por firma no', async () => {
    const { dioPrecio } = await import('../../src/services/whatsapp/graficas.js');
    assert.equal(dioPrecio('cuesta $70.000 + IVA'), true);
    assert.equal(dioPrecio('cada firma cuesta $500'), false);
  });
});

describe('El tarifario del servidor (D5: el monto no lo pone la IA)', () => {
  const ORG = 'e5815fad-7ecb-4903-a28c-0c2188583e24';
  test('C05 creación + paquete oficina y patente + 2 firmas = $239.000', async () => {
    const { cotizar, itemsDeMarca } = await import('../../src/services/whatsapp/tarifario.js');
    const c = await cotizar(itemsDeMarca('débito | formaliza, paquete_oficina_patente, firma x2'), ORG);
    assert.equal(c.ok, true);
    assert.equal(c.total, 239000);
  });
  test('C06/C08 oficina virtual $83.300; RRHH x3 $35.700', async () => {
    const { cotizar, itemsDeMarca } = await import('../../src/services/whatsapp/tarifario.js');
    assert.equal((await cotizar(itemsDeMarca('débito | oficina_virtual'), ORG)).total, 83300);
    assert.equal((await cotizar(itemsDeMarca('débito | rrhh x3'), ORG)).total, 35700);
  });
  test('C07 Go tramo 2 sale de la tabla oficial: $47.600', async () => {
    const { cotizar, itemsDeMarca } = await import('../../src/services/whatsapp/tarifario.js');
    assert.equal((await cotizar(itemsDeMarca('crédito | go_2'), ORG)).total, 47600);
  });
  test('C28 lo que no tiene precio fijo no se cotiza (lo ve el equipo)', async () => {
    const { cotizar, itemsDeMarca } = await import('../../src/services/whatsapp/tarifario.js');
    assert.equal((await cotizar(itemsDeMarca('débito | web'), ORG)).ok, false);
    assert.equal((await cotizar(itemsDeMarca('débito | go'), ORG)).ok, false, 'Go sin tramo no se puede cotizar');
    assert.equal((await cotizar(itemsDeMarca('débito'), ORG)).ok, false);
    assert.equal((await cotizar(itemsDeMarca('débito | formaliza, inventado'), ORG)).ok, false, 'un código raro no cobra de menos');
  });
  test('C09 la firma va sin IVA', async () => {
    const { cotizar, itemsDeMarca } = await import('../../src/services/whatsapp/tarifario.js');
    assert.equal((await cotizar(itemsDeMarca('débito | firma x2'), ORG)).total, 1000);
  });
});
