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
    assert.deepEqual(extraerTraspaso('Sí, lo hacemos.'), { texto: 'Sí, lo hacemos.', motivo: null });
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
});
