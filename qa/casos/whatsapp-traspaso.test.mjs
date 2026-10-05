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
import { INSTRUCCIONES, CONOCIMIENTO } from '../../src/services/whatsapp/conocimiento.js';

after(cerrar);

describe('La marca de traspaso', () => {
  test('se lee el motivo y el cliente NO ve la marca', () => {
    const r = extraerTraspaso('Alguien del equipo lo va a contactar.\n[[PASAR: quiere configurar la facturación]]');
    assert.equal(r.motivo, 'quiere configurar la facturación');
    assert.equal(r.texto, 'Alguien del equipo lo va a contactar.');
  });
  test('sin marca no hay traspaso', () => {
    assert.deepEqual(extraerTraspaso('Sí, lo hacemos.'), { texto: 'Sí, lo hacemos.', motivo: null, servicios: [], cotizado: false, datos: {}, ficha: {} });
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
  test('tono del manual: tutea, se presenta como asistente virtual, ofrece la contabilidad como opción', () => {
    assert.match(INSTRUCCIONES, /Eres el asistente virtual de Simple Pyme/);
    assert.match(INSTRUCCIONES, /Tuteas/);
    assert.match(INSTRUCCIONES, /VENTA CRUZADA, UNA SOLA VEZ/);
    assert.match(INSTRUCCIONES, /No la sumes al total ni la des por\s+aceptada/);
  });
  test('las instrucciones no dejan inventar medios de pago', () => {
    assert.match(INSTRUCCIONES, /NO conoces los medios de pago/);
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
      { nombre: 'GO', precio_base: 30000, tramo_orden: 2, tramo_min: 3000000, tramo_max: 10000000, precio_neto: 40000, rrhh_gratis: 0 },
    ]);
    assert.match(t, /FACTURA LA EMPRESA AL MES/);
    assert.match(t, /\$0 a \$3\.000\.000: \$30\.000/);
    // El último tramo no tiene techo: se dice «sobre», no «a $10.000.000».
    assert.match(t, /sobre \$3\.000\.000: \$40\.000/);
    assert.ok(construirConocimiento([], t).endsWith(t));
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
