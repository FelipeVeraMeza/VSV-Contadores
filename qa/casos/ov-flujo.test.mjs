// ============================================================================
// OFICINA VIRTUAL · FASES 2 Y 6 · EL FLUJO COMPLETO CONTRA LA BASE · 20-10-2026
// ----------------------------------------------------------------------------
// Del correo al contrato firmado, con la base real y SIN dejar rastro: todo
// corre dentro de una transacción que se deshace al final (qa/ovArnes.mjs).
// Flow, el robot del SII y el correo son de mentira; la base, los estados, los
// documentos, las tareas y el cifrado son los de verdad.
//
// Lo que se cuida (los casos que rompen una venta real):
//   · el monto lo pone el servidor; el token no se guarda en claro
//   · volver o recargar no duplica el expediente ni el contrato (RF-06)
//   · una confirmación de Flow repetida deja «pagada» una sola vez
//   · un correo que ya compró NO recibe el token de esa compra
//   · aceptar dos veces no deja dos contratos ni dos facturas
//   · el robot que falla NO se reintenta solo (podría emitir dos facturas)
//   · el correo final sale solo desde «firmada», con el firmado y los anexos
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import {
  abrirTransaccion, orgVyO, flowDeMentira, flowConfirma, robotDeMentira, rutLibres,
  CANDADO_LIBRE, CANDADO_OCUPADO, CREDENCIALES, DATOS_EMPRESA, DATOS_PERSONA, RUT_EMPRESA, rutPrueba,
} from '../ovArnes.mjs';
import * as sol from '../../src/services/ov/solicitudes.js';
import * as adm from '../../src/services/ov/admin.js';
import { emitirDocumento } from '../../src/services/ov/documentoTributario.js';
import { envioDePrueba } from '../../src/services/ov/correos.js';
import { hoyChile, sumarDias } from '../../src/lib/hoyChile.js';

let tx; let q; let org; let flow;
const enviados = [];
const hoy = hoyChile();
const ayer = sumarDias(hoy, -1);
const PDF_FIRMADO = Buffer.from('%PDF-1.4\n% contrato firmado de prueba\n%%EOF');
const PDF_ANEXO = Buffer.from('%PDF-1.4\n% anexo de prueba\n%%EOF');
const EQUIPO = { usuarioId: null, nombre: 'QA oficina virtual' };

const fila = async (token) => (await q('SELECT * FROM ov_solicitud WHERE token_hash = $1', [sol.hashToken(token)])).rows[0];
const eventos = async (id, a) => (await q('SELECT * FROM ov_evento WHERE solicitud_id = $1 AND a = $2', [id, a])).rows;
const documentos = async (id, tipo) => (await q('SELECT * FROM ov_documento WHERE solicitud_id = $1 AND tipo = $2 ORDER BY version', [id, tipo])).rows;
const tareas = async (patron) => (await q('SELECT * FROM tarea WHERE titulo ILIKE $1 ORDER BY created_at', [patron])).rows;
const falla = async (promesa, status, patron) => {
  await assert.rejects(promesa, (e) => {
    assert.ok(e instanceof sol.ErrorOv, `no es ErrorOv: ${e.message}`);
    if (status) assert.equal(e.status, status, e.message);
    if (patron) assert.match(e.message, patron);
    return true;
  });
};
/** Una solicitud nueva, pagada, para los casos que parten de ahí. */
async function pagada(correo) {
  const r = await sol.crearSolicitud({ correo }, { crearEnlace: flow.crearEnlace });
  const s = await fila(r.token);
  await flowConfirma(q, s.pago_flow_id, 'pagado');
  await sol.verSolicitud(r.token);
  return r.token;
}
const robotDeps = (extra = {}) => ({ credenciales: CREDENCIALES, puedeUsarCuenta: async () => true, candado: CANDADO_LIBRE, ...extra });
// UNA FACTURA POR OFICINA Y PERÍODO (11-12-2026): con el RUT de F33, que ya
// quedó facturado, el robot (bien) no emite otra. Cada caso que llega a emitir
// usa su propio cliente (77.993.0xx: libres en el CRM al 11-12-2026).
let rutN = 0;
const otraEmpresa = (extra = {}) => ({ ...DATOS_EMPRESA, rutEmpresa: rutPrueba(77993000 + ++rutN), ...extra });

before(async () => {
  tx = await abrirTransaccion();
  q = tx.q;
  org = await orgVyO(q);
  process.env.OV_ORGANIZACION_ID = org;
  flow = flowDeMentira(q);
  envioDePrueba.fn = async (m) => {
    enviados.push({ ...m, adjuntos: (m.attachments || []).map((a) => ({ nombre: a.filename, bytes: readFileSync(a.path) })) });
    return true;
  };
  assert.equal(await rutLibres(q), true, 'los RUT de prueba ya existen en el CRM');
});
after(async () => { envioDePrueba.fn = null; await tx?.cerrar(); });

describe('Paso 2 · crear la solicitud y pagar', () => {
  let r;
  test('F01 P · crea la solicitud: token de 43 caracteres, código OV-AAAA-NNNN y enlace de pago', async () => {
    r = await sol.crearSolicitud({ correo: 'QA-Flujo@Ejemplo.invalid', utm: { utm_source: 'google', gclid: 'abc', basura: 'x' } }, { crearEnlace: flow.crearEnlace });
    assert.match(r.token, /^[A-Za-z0-9_-]{43}$/);
    assert.match(r.codigo, /^OV-\d{4}-\d{4,}$/);
    assert.match(r.urlPago, /^https:\/\//);
  });
  test('F02 P · el monto del enlace lo pone el servidor: $53.550, origen oficina_virtual', () => {
    const l = flow.llamadas.at(-1);
    assert.equal(l.monto, 53550); assert.equal(l.origen, 'oficina_virtual'); assert.equal(l.email, 'qa-flujo@ejemplo.invalid');
  });
  test('F03 C · el token no está en claro en la base: solo su sha256 y cifrado', async () => {
    const s = await fila(r.token);
    assert.equal(s.token_hash, createHash('sha256').update(r.token).digest('hex'));
    assert.ok(!JSON.stringify(s).includes(r.token));
  });
  test('F04 P · queda en «pago pendiente», con sus dos eventos', async () => {
    const s = await fila(r.token);
    assert.equal(s.estado, 'pago_pendiente');
    assert.equal((await eventos(s.id, 'iniciada')).length, 1);
    assert.equal((await eventos(s.id, 'pago_pendiente')).length, 1);
  });
  test('F05 P · el origen (UTM) queda guardado, solo con las claves conocidas', async () => {
    const s = await fila(r.token);
    assert.deepEqual(s.utm, { utm_source: 'google', gclid: 'abc' });
  });
  test('F06 P · volver con el mismo token no crea otro expediente (RF-06)', async () => {
    const { rows: [a] } = await q('SELECT count(*)::int AS n FROM ov_solicitud');
    const r2 = await sol.crearSolicitud({ correo: 'qa-flujo@ejemplo.invalid', tokenPrevio: r.token }, { crearEnlace: flow.crearEnlace });
    const { rows: [b] } = await q('SELECT count(*)::int AS n FROM ov_solicitud');
    assert.equal(b.n, a.n); assert.equal(r2.token, r.token); assert.equal(r2.codigo, r.codigo);
  });
  test('F07 C · un correo inválido no crea nada', async () => falla(sol.crearSolicitud({ correo: 'no-es-correo' }, { crearEnlace: flow.crearEnlace }), 400, /correo válido/));
  test('F08 C · un token inexistente y uno mal formado responden lo mismo (404)', async () => {
    await falla(sol.verSolicitud('A'.repeat(43)), 404, /No encontramos/);
    await falla(sol.verSolicitud('../../etc'), 404, /No encontramos/);
  });
  test('F09 C · la vista del cliente no trae el id ni el hash del token', async () => {
    const v = await sol.verSolicitud(r.token);
    assert.equal(v.id, undefined); assert.equal(v.token_hash, undefined); assert.equal(v.paso, 'pago');
  });
  test('F10 P · pago rechazado → «pago rechazado»; reintentar no duplica el expediente', async () => {
    const s = await fila(r.token);
    await flowConfirma(q, s.pago_flow_id, 'rechazado');
    assert.equal((await sol.verSolicitud(r.token)).estado, 'pago_rechazado');
    const r2 = await sol.crearSolicitud({ correo: 'qa-flujo@ejemplo.invalid', tokenPrevio: r.token }, { crearEnlace: flow.crearEnlace });
    const s2 = await fila(r.token);
    assert.equal(r2.codigo, r.codigo); assert.equal(s2.estado, 'pago_pendiente'); assert.notEqual(s2.pago_flow_id, s.pago_flow_id);
  });
  test('F11 P · Flow confirma → «pagada», y el correo con el enlace para seguir', async () => {
    const s = await fila(r.token);
    await flowConfirma(q, s.pago_flow_id, 'pagado');
    const antes = enviados.length;
    const v = await sol.verSolicitud(r.token);
    assert.equal(v.estado, 'pagada'); assert.equal(v.paso, 'datos');
    const correo = enviados.slice(antes).find((m) => /Recibimos tu pago/.test(m.subject));
    assert.ok(correo, 'no salió el correo de pago recibido');
    assert.ok(correo.html.includes(encodeURIComponent(r.token)));
  });
  test('F12 C · una confirmación repetida (aviso + retorno + barrido) deja una sola «pagada»', async () => {
    const s = await fila(r.token);
    const { rows: [p] } = await q('SELECT * FROM pago_flow WHERE id = $1', [s.pago_flow_id]);
    await sol.alConfirmarPagoFlow(p); await sol.alConfirmarPagoFlow(p); await sol.verSolicitud(r.token); await sol.barridoPagos();
    assert.equal((await eventos(s.id, 'pagada')).length, 1);
  });
  test('F13 P · la vuelta de Flow lleva a SU solicitud', async () => {
    const s = await fila(r.token);
    const { rows: [p] } = await q('SELECT * FROM pago_flow WHERE id = $1', [s.pago_flow_id]);
    const url = await sol.urlDeRetorno(p);
    assert.ok(url.endsWith(`/oficina-virtual/solicitud/${encodeURIComponent(r.token)}?pago=pagado`), url);
  });
  test('F14 C · un correo que ya pagó NO recibe el token: se le manda el enlace a su correo', async () => {
    const antes = enviados.length;
    await assert.rejects(sol.crearSolicitud({ correo: 'qa-flujo@ejemplo.invalid' }, { crearEnlace: flow.crearEnlace }), (e) => {
      assert.equal(e.status, 409); assert.equal(e.extra.yaExiste, true); assert.equal(e.extra.token, undefined); return true;
    });
    assert.ok(enviados.slice(antes).some((m) => m.to === 'qa-flujo@ejemplo.invalid' && m.html.includes(encodeURIComponent(r.token))));
  });
  test('F15 P · con «otra» el mismo correo puede comprar otra oficina', async () => {
    const r3 = await sol.crearSolicitud({ correo: 'qa-flujo@ejemplo.invalid', otra: true }, { crearEnlace: flow.crearEnlace });
    assert.notEqual(r3.codigo, r.codigo);
  });
  test('F16 C · si Flow informa otro monto, el expediente NO avanza', async () => {
    const r4 = await sol.crearSolicitud({ correo: 'qa-monto@ejemplo.invalid' }, { crearEnlace: flow.crearEnlace });
    const s = await fila(r4.token);
    await q(`UPDATE pago_flow SET estado = 'pagado', monto = 1000, fecha_pago = now() WHERE id = $1`, [s.pago_flow_id]);
    assert.equal((await sol.verSolicitud(r4.token)).estado, 'pago_pendiente');
    const { rows } = await q(`SELECT detalle FROM ov_evento WHERE solicitud_id = $1 AND detalle ILIKE '%revisar antes de continuar%'`, [s.id]);
    assert.equal(rows.length >= 1, true);
  });
  test('F17 C · Flow caído: 502, la solicitud queda y el token vuelve para reintentar', async () => {
    await assert.rejects(sol.crearSolicitud({ correo: 'qa-caido@ejemplo.invalid' }, { crearEnlace: async () => { throw new Error('Flow 500'); } }), (e) => {
      assert.equal(e.status, 502); assert.match(e.extra.token, /^[A-Za-z0-9_-]{43}$/); return true;
    });
  });
});

describe('Paso 3 y 4 · datos, borrador y aceptación', () => {
  let token;
  before(async () => { token = await pagada('qa-datos@ejemplo.invalid'); });
  test('F18 C · antes de pagar no se pueden guardar datos', async () => {
    const r = await sol.crearSolicitud({ correo: 'qa-sinpagar@ejemplo.invalid' }, { crearEnlace: flow.crearEnlace });
    await falla(sol.guardarDatos(r.token, DATOS_EMPRESA), 409, /confirmación del pago/);
  });
  test('F19 C · datos inválidos: 400 con el error de cada campo', async () => {
    await assert.rejects(sol.guardarDatos(token, { ...DATOS_EMPRESA, repDireccion: 'Padre Mariano 103', codigoActividad: '12' }), (e) => {
      assert.equal(e.status, 400); assert.ok(e.extra.errores.repDireccion); assert.ok(e.extra.errores.actividades); return true;
    });
  });
  test('F20 P · datos correctos → borrador listo, versión 1 vigente', async () => {
    const v = await sol.guardarDatos(token, DATOS_EMPRESA, { hoy });
    assert.equal(v.estado, 'borrador_generado'); assert.equal(v.paso, 'contrato');
    assert.equal(v.borrador.version, 1); assert.equal(v.borrador.fechaContrato, hoy);
    assert.equal(v.contrato.fin, (await import('../../src/lib/ovSolicitud.js')).finDeVigencia(hoy));
  });
  test('F20b P · el historial queda en el orden en que pasó (aunque sea en una misma transacción)', async () => {
    const s = await fila(token);
    const { rows } = await q(`SELECT a FROM ov_evento WHERE solicitud_id = $1 ORDER BY created_at, id`, [s.id]);
    assert.deepEqual(rows.map((r) => r.a), ['iniciada', 'pago_pendiente', 'pagada', 'datos_completos', 'borrador_generado']);
  });
  test('F21 C · los RUT van cifrados (con su hash), no en claro', async () => {
    const s = await fila(token);
    assert.ok(!JSON.stringify(s).includes(RUT_EMPRESA.replace(/\./g, '')));
    assert.equal(s.rut_empresa_hash, createHash('sha256').update(RUT_EMPRESA).digest('hex'));
  });
  test('F22 P · reenviar los mismos datos no crea otro contrato (RF-06)', async () => {
    const s = await fila(token);
    await sol.guardarDatos(token, DATOS_EMPRESA, { hoy });
    assert.equal((await documentos(s.id, 'borrador')).length, 1);
  });
  test('F23 P · corregir genera la versión 2; la 1 deja de estar vigente', async () => {
    const s = await fila(token);
    // Corrige agregando un segundo giro de la lista del SII.
    await sol.guardarDatos(token, { ...DATOS_EMPRESA, actividades: ['620200', '702000'] }, { hoy });
    const docs = await documentos(s.id, 'borrador');
    assert.equal(docs.length, 2); assert.deepEqual(docs.map((d) => d.vigente), [false, true]);
  });
  test('F23b P · los dos giros quedan guardados, con la glosa oficial, y en el contrato', async () => {
    const s = await fila(token);
    assert.deepEqual(s.actividades.map((a) => a.codigo), ['620200', '702000']);
    assert.equal(s.codigo_actividad, '620200');
    const v = await sol.verSolicitud(token);
    assert.equal(v.datos.actividades.length, 2);
    const { default: pdfParse } = await import('pdf-parse/lib/pdf-parse.js');
    const texto = (await pdfParse((await sol.contratoPublico(token)).contenido)).text.replace(/\s+/g, ' ');
    // Contrato nuevo (16-11-2026): los giros van en el ANEXO A, cada uno con su código.
    assert.match(texto, /620200 · .+; 702000 · /);
  });
  test('F24 P · el PDF que ve el cliente es el borrador vigente', async () => {
    const s = await fila(token);
    const d = await sol.contratoPublico(token);
    assert.equal(d.tipo, 'borrador'); assert.equal(d.sha256, (await documentos(s.id, 'borrador')).at(-1).sha256);
  });
  test('F25 C · aceptar sin decir qué versión vio', async () => falla(sol.aceptar(token, {}, { hoy, emitir: async () => {} }), 409, /cambió/));
  test('F26 C · aceptar la versión vieja (la 1) se rechaza', async () => {
    const s = await fila(token);
    const v1 = (await documentos(s.id, 'borrador'))[0];
    await falla(sol.aceptar(token, { sha256: v1.sha256 }, { hoy, emitir: async () => {} }), 409, /cambió/);
  });
  test('F27 P · si el borrador es de otro día, se regenera con la fecha de hoy antes de aceptar (RF-09)', async () => {
    const s = await fila(token);
    const vigente = (await documentos(s.id, 'borrador')).at(-1);
    // El cliente abrió el contrato «ayer» y lo acepta «hoy»: se simula con la fecha del borrador.
    await q(`UPDATE ov_documento SET fecha_contrato = $2::date WHERE id = $1`, [vigente.id, ayer]);
    const r = await sol.aceptar(token, { sha256: vigente.sha256 }, { hoy, emitir: async () => {} });
    assert.equal(r.regenerado, true); assert.equal(r.solicitud.estado, 'borrador_generado');
    assert.equal(r.solicitud.borrador.fechaContrato, hoy);
  });
  let emitidos = [];
  test('F28 P · aceptar: contrato congelado con IP, navegador, versión y sha256; tarea de MiGrup', async () => {
    const s = await fila(token);
    const vigente = (await documentos(s.id, 'borrador')).at(-1);
    const antes = enviados.length;
    const r = await sol.aceptar(token, { sha256: vigente.sha256, ip: '200.1.2.3', ua: 'QA navegador' }, { hoy, emitir: async (id) => { emitidos.push(id); } });
    assert.equal(r.regenerado, false); assert.equal(r.solicitud.estado, 'aceptada');
    const x = await fila(token);
    assert.equal(x.aceptado_ip, '200.1.2.3'); assert.equal(x.aceptado_ua, 'QA navegador'); assert.equal(x.contrato_version, 'OV-2026-11-16');
    const [aceptado] = await documentos(s.id, 'aceptado');
    assert.equal(aceptado.sha256, vigente.sha256);
    assert.equal(x.doc_tipo, 'factura'); assert.equal(x.doc_estado, 'pendiente');
    assert.ok(x.tarea_id); assert.match((await q('SELECT titulo FROM tarea WHERE id = $1', [x.tarea_id])).rows[0].titulo, /MiGrup/);
    // 23-10-2026: cuelga de la tarea madre «Oficina virtual · ventas online».
    const { rows: [madre] } = await q(
      `SELECT m.titulo, m.origen, m.estado FROM tarea t JOIN tarea m ON m.id = t.parent_id WHERE t.id = $1`, [x.tarea_id]);
    assert.deepEqual([madre?.titulo, madre?.origen, madre?.estado], ['Oficina virtual · ventas online', 'oficina_virtual', 'en_proceso']);
    const correo = enviados.slice(antes).find((m) => /Aceptaste tu contrato/.test(m.subject));
    assert.ok(correo && correo.adjuntos.length === 1 && correo.adjuntos[0].bytes.subarray(0, 5).toString() === '%PDF-');
  });
  test('F29 P · la emisión de la factura se lanza después de aceptar', async () => {
    await new Promise((r) => setImmediate(r));
    assert.equal(emitidos.length, 1);
  });
  test('F30 C · aceptar dos veces: 409, y un solo contrato aceptado y un solo evento', async () => {
    const s = await fila(token);
    await falla(sol.aceptar(token, { sha256: s.token_hash }, { hoy, emitir: async () => {} }), 409, /Ya aceptaste/);
    assert.equal((await documentos(s.id, 'aceptado')).length, 1);
    assert.equal((await eventos(s.id, 'aceptada')).length, 1);
  });
  test('F31 C · aceptado, los datos ya no se cambian', async () => falla(sol.guardarDatos(token, DATOS_EMPRESA, { hoy }), 409, /ya fue aceptado/));
  test('F32 C · el contrato aceptado no se puede modificar en la base', async () => {
    const s = await fila(token);
    const [a] = await documentos(s.id, 'aceptado');
    await assert.rejects(q(`UPDATE ov_documento SET contenido = '\\x00' WHERE id = $1`, [a.id]), /inmutable/);
  });

  describe('La factura (RF-18)', () => {
    test('F33 P · el robot emite la factura: tipo 33, $45.000 neto, RUT separado en cuerpo y dígito', async () => {
      const s = await fila(token);
      const r = robotDeMentira(q);
      const res = await emitirDocumento(s.id, robotDeps({ robot: r.robot }));
      assert.equal(res.ok, true);
      const d = r.llamadas[0].datos;
      assert.equal(d.tipo_documento, '33'); assert.equal(d.producto.precio, '45000'); assert.equal(d.empresa_id, 'EXTERNO');
      assert.equal(`${d.rutReceptor}-${d.dvReceptor}`, RUT_EMPRESA);
      const x = await fila(token);
      assert.equal(x.doc_estado, 'emitido'); assert.equal(x.doc_folio, res.folio);
    });
    test('F34 P · la empresa queda con el plan OFICINA VIRTUAL ONLINE, sin honorario propio', async () => {
      const x = await fila(token);
      const { rows: [e] } = await q(`SELECT e.precio_mensual, e.giro, p.nombre FROM empresa e LEFT JOIN plan p ON p.id = e.plan_id WHERE e.id = $1`, [x.empresa_id]);
      assert.equal(e.nombre, 'OFICINA VIRTUAL ONLINE'); assert.equal(e.precio_mensual, null); assert.notEqual(e.giro, 'Por definir');
    });
    test('F35 P · el pago de Flow queda ligado al cobro de la factura (para aprobarlo en la bandeja)', async () => {
      const x = await fila(token);
      const { rows: [p] } = await q(`SELECT p.cobro_id, c.folio FROM pago_flow p JOIN cobro_mensual c ON c.id = p.cobro_id WHERE p.id = $1`, [x.pago_flow_id]);
      assert.equal(p.folio, x.doc_folio);
    });
    test('F35b P · la factura nace PAGADA y el pago de Flow queda aprobado y conciliado (sin pasar por la bandeja)', async () => {
      const x = await fila(token);
      const { rows: [c] } = await q(`SELECT estado, medio_pago FROM cobro_mensual WHERE TRIM(folio) = $1`, [x.doc_folio]);
      assert.equal(c.estado, 'PAGADA');
      const { rows: [p] } = await q(`SELECT revision, revisado_nombre FROM pago_flow WHERE id = $1`, [x.pago_flow_id]);
      assert.equal(p.revision, 'aprobado'); assert.match(p.revisado_nombre, /oficina virtual/);
      const { rows: conc } = await q(`SELECT via, marco_pagada FROM conciliacion_pago WHERE pago_flow_id = $1`, [x.pago_flow_id]);
      assert.equal(conc.length, 1); assert.equal(conc[0].marco_pagada, true);
    });
    test('F35c P · los datos son los de «Emitir DTE → Factura Única»: plan, mes del servicio, mes de pago y teléfono del emisor', async () => {
      const s = await fila(token);
      // Se vuelve a armar lo que recibió el robot en F33 (misma función).
      const { datosParaRobot } = await import('../../src/services/ov/documentoTributario.js');
      const d = datosParaRobot(s, sol.datosDe(s), org, null);
      assert.equal(d.producto.nombre, 'OFICINA VIRTUAL ONLINE');
      assert.equal(d.periodoServicio, hoy.slice(0, 7));
      assert.match(d.mesPago, /^\d{4}-\d{2}$/); assert.notEqual(d.mesPago, d.periodoServicio);
      assert.equal(d.telefonoEmisor, '56978278733'); assert.match(d.producto.descripcion, /^OFICINA VIRTUAL ANUAL · VIGENCIA/);
    });
    test('F36 C · volver a emitir no emite otra factura', async () => {
      const s = await fila(token);
      const r = robotDeMentira(q);
      const res = await emitirDocumento(s.id, robotDeps({ robot: r.robot }));
      assert.equal(res.omitida, true); assert.equal(r.llamadas.length, 0);
    });
  });
});

describe('Factura como en el Facturador (22-10-2026)', () => {
  async function aceptadaCon(correo, datos = DATOS_EMPRESA, { prueba = false } = {}) {
    const r = await sol.crearSolicitud({ correo }, { crearEnlace: flow.crearEnlace, modoPrueba: prueba });
    const s0 = await fila(r.token);
    if (!prueba) { await flowConfirma(q, s0.pago_flow_id, 'pagado'); await sol.verSolicitud(r.token); }
    const v = await sol.guardarDatos(r.token, datos, { hoy });
    await sol.aceptar(r.token, { sha256: v.borrador.sha256 }, { hoy, emitir: async () => {} });
    return fila(r.token);
  }
  test('F36b P · si la empresa ya está en el Búnker, se le factura por su RUT (no como EXTERNO)', async () => {
    // Una empresa que ya está en el Búnker (antes era la de F33; desde el 11-12
    // esa ya tiene su factura y el candado no emite otra por el mismo período).
    const datos = otraEmpresa();
    const { generateHash, encrypt } = await import('../../src/utils/crypto.js');
    await q(`INSERT INTO empresa (razon_social, rut_hash, rut_encrypted, organizacion_id) VALUES ('BUNKER QA SPA', $1, $2, $3)`, [generateHash(datos.rutEmpresa), encrypt(datos.rutEmpresa), org]);
    const s = await aceptadaCon('qa-busca-rut@ejemplo.invalid', datos);
    const r = robotDeMentira(q);
    await emitirDocumento(s.id, robotDeps({ robot: r.robot }));
    const { rows: [e] } = await q(`SELECT id FROM empresa WHERE rut_hash = $1 AND organizacion_id = $2`, [s.rut_empresa_hash, org]);
    assert.equal(r.llamadas[0].datos.empresa_id, e.id);
  });
  test('F36c C · sin pago confirmado en Flow NO se emite factura (y no se abre el robot)', async () => {
    const s = await aceptadaCon('qa-sinpagoflow@ejemplo.invalid', otraEmpresa());
    await q(`UPDATE pago_flow SET estado = 'pendiente' WHERE id = $1`, [s.pago_flow_id]);
    const r = robotDeMentira(q);
    const res = await emitirDocumento(s.id, robotDeps({ robot: r.robot }));
    assert.equal(res.ok, false); assert.equal(r.llamadas.length, 0);
    const x = await q('SELECT doc_estado, doc_error FROM ov_solicitud WHERE id = $1', [s.id]);
    assert.equal(x.rows[0].doc_estado, 'tarea_manual'); assert.match(x.rows[0].doc_error, /pago confirmado/);
  });
  test('F36d C · modo prueba NO reutiliza una solicitud normal (lo que pasó con la OV-2026-0092)', async () => {
    const normal = await sol.crearSolicitud({ correo: 'qa-0092@ejemplo.invalid' }, { crearEnlace: flow.crearEnlace, modoPrueba: false });
    const r = await sol.crearSolicitud({ correo: 'qa-0092@ejemplo.invalid', tokenPrevio: normal.token }, { crearEnlace: flow.crearEnlace, modoPrueba: true });
    assert.notEqual(r.token, normal.token); assert.match(r.codigo, /^PRUEBA-/);
    assert.equal((await fila(normal.token)).estado, 'pago_pendiente', 'la normal no se marca pagada');
  });
  test('F36e C · reintentar sin confirmar que se revisó el SII', async () => {
    const { reintentarFactura } = await import('../../src/services/ov/documentoTributario.js');
    const s = await aceptadaCon('qa-reintento@ejemplo.invalid');
    await emitirDocumento(s.id, robotDeps({ robot: robotDeMentira(q, { falla: 'ERR_CONNECTION_RESET' }).robot }));
    await falla(reintentarFactura(org, s.id, EQUIPO, { revisadoSii: false }), 400, /revisa en el SII/);
  });
  test('F36f P · reintentar con el SII revisado: vuelve a «pendiente», queda anotado y lanza el robot', async () => {
    const { reintentarFactura } = await import('../../src/services/ov/documentoTributario.js');
    const { rows: [s] } = await q(`SELECT * FROM ov_solicitud WHERE correo = 'qa-reintento@ejemplo.invalid'`);
    let lanzado = null;
    await reintentarFactura(org, s.id, EQUIPO, { revisadoSii: true, emitir: async (id) => { lanzado = id; } });
    await new Promise((x) => setImmediate(x));
    assert.equal(lanzado, s.id);
    assert.equal((await q('SELECT doc_estado FROM ov_solicitud WHERE id = $1', [s.id])).rows[0].doc_estado, 'pendiente');
    assert.equal((await q(`SELECT 1 FROM ov_evento WHERE solicitud_id = $1 AND detalle LIKE 'Reintento de la factura%'`, [s.id])).rows.length, 1);
  });
  test('F36g C · no se reintenta una factura ya emitida ni la de una prueba', async () => {
    const { reintentarFactura } = await import('../../src/services/ov/documentoTributario.js');
    // 05-11-2026: solo una NO de prueba (las de esta misma suite). Antes tomaba la
    // primera de la base y, sin solicitudes reales, caía en una PRUEBA-… (otro mensaje).
    const { rows: [emitida] } = await q(`SELECT id FROM ov_solicitud WHERE doc_estado = 'emitido' AND codigo NOT LIKE 'PRUEBA-%' ORDER BY created_at DESC LIMIT 1`);
    await falla(reintentarFactura(org, emitida.id, EQUIPO, { revisadoSii: true, emitir: async () => {} }), 409, /Ya tiene la factura/);
    const p = await aceptadaCon('qa-prueba-reintento@ejemplo.invalid', DATOS_EMPRESA, { prueba: true });
    await falla(reintentarFactura(org, p.id, EQUIPO, { revisadoSii: true, emitir: async () => {} }), 409, /prueba/);
  });
});

describe('Factura: lo que puede salir mal', () => {
  async function aceptada(correo, datos = DATOS_EMPRESA) {
    const t = await pagada(correo);
    const v = await sol.guardarDatos(t, datos, { hoy });
    await sol.aceptar(t, { sha256: v.borrador.sha256 }, { hoy, emitir: async () => {} });
    return t;
  }
  test('F37 C · el robot falla: queda «error» y una tarea para revisar el SII; NO se reintenta solo', async () => {
    const t = await aceptada('qa-robot@ejemplo.invalid', otraEmpresa());
    const s = await fila(t);
    const r = robotDeMentira(q, { falla: 'El SII no respondió' });
    const res = await emitirDocumento(s.id, robotDeps({ robot: r.robot }));
    assert.equal(res.ok, false);
    assert.equal((await fila(t)).doc_estado, 'error');
    assert.ok((await tareas(`%${s.codigo}: revisar el SII%`)).length === 1);
    const otra = robotDeMentira(q);
    assert.equal((await emitirDocumento(s.id, robotDeps({ robot: otra.robot }))).omitida, true);
    assert.equal(otra.llamadas.length, 0);
  });
  test('F38 P · la cuenta del SII ocupada: queda pendiente para el barrido, sin abrir el robot', async () => {
    const t = await aceptada('qa-ocupada@ejemplo.invalid', otraEmpresa());
    const s = await fila(t);
    const r = robotDeMentira(q);
    const res = await emitirDocumento(s.id, robotDeps({ robot: r.robot, candado: CANDADO_OCUPADO }));
    assert.equal(res.reintentar, true); assert.equal(r.llamadas.length, 0); assert.equal((await fila(t)).doc_estado, 'pendiente');
  });
  test('F39 C · sin la cuenta del SII del sistema: tarea «emitir a mano»', async () => {
    const t = await aceptada('qa-sincuenta@ejemplo.invalid', otraEmpresa());
    const s = await fila(t);
    const res = await emitirDocumento(s.id, robotDeps({ robot: robotDeMentira(q).robot, puedeUsarCuenta: async () => false }));
    assert.equal(res.ok, false);
    assert.equal((await tareas(`%${s.codigo}: emitir la factura a mano%`)).length, 1);
  });
  test('F40 P · persona de 2ª categoría: boleta como tarea, sin robot', async () => {
    const t = await aceptada('qa-segunda@ejemplo.invalid', DATOS_PERSONA('segunda'));
    const s = await fila(t);
    assert.equal(s.doc_tipo, 'boleta'); assert.equal(s.doc_estado, 'tarea_manual');
    assert.equal((await tareas(`%${s.codigo}: emitir boleta%`)).length, 1);
    assert.equal((await emitirDocumento(s.id, robotDeps({ robot: robotDeMentira(q).robot }))).omitida, true);
  });
  test('F41 P · persona sin inicio de actividades: nada ahora, recordatorio para facturar después', async () => {
    const t = await aceptada('qa-sininicio@ejemplo.invalid', DATOS_PERSONA('sin_inicio'));
    const s = await fila(t);
    assert.equal(s.doc_tipo, 'ninguno');
    assert.equal((await tareas(`%${s.codigo}: facturar cuando%`)).length, 1);
  });
  test('F42 P · persona de 1ª categoría: factura', async () => {
    const t = await aceptada('qa-primera@ejemplo.invalid', DATOS_PERSONA('primera'));
    const s = await fila(t);
    assert.equal(s.doc_tipo, 'factura'); assert.equal(s.doc_estado, 'pendiente');
  });
  test('F43 C · emisión colgada más de 20 minutos: error y tarea, sin reintento', async () => {
    const t = await aceptada('qa-colgada@ejemplo.invalid');
    const s = await fila(t);
    await q(`UPDATE ov_solicitud SET doc_estado = 'emitiendo', doc_tomado_at = now() - interval '30 minutes' WHERE id = $1`, [s.id]);
    const { barridoDocumentos } = await import('../../src/services/ov/documentoTributario.js');
    await barridoDocumentos(robotDeps({ robot: robotDeMentira(q).robot, candado: CANDADO_OCUPADO }));
    assert.equal((await fila(t)).doc_estado, 'error');
    assert.equal((await tareas(`%${s.codigo}: revisar el SII (emisión interrumpida)%`)).length, 1);
  });
});

describe('Devolución (RF-12)', () => {
  test('F44 P · 10 días hábiles: del viernes 23-10-2026 al viernes 06-11-2026', () => assert.equal(sol.sumarDiasHabiles('2026-10-23', 10), '2026-11-06'));
  test('F45 P · un feriado corre el plazo un día', () => assert.equal(sol.sumarDiasHabiles('2026-10-23', 10, new Set(['2026-10-30'])), '2026-11-09'));
  const CUENTA = { banco: 'BancoEstado', tipoCuenta: 'rut', numero: '15990111', titular: 'Juana Prueba Soto', rutTitular: '15990111-' };
  let token;
  before(async () => {
    const { calcularDv } = await import('../../src/lib/rut.js');
    CUENTA.rutTitular += calcularDv('15990111');
    token = await pagada('qa-devolucion@ejemplo.invalid');
    await sol.guardarDatos(token, DATOS_EMPRESA, { hoy });
  });
  test('F46 C · cuenta incompleta: 400', async () => falla(sol.solicitarDevolucion(token, { banco: 'X' }, { hoy, festivos: new Set() }), 400));
  test('F47 P · se pide: estado, ticket con plazo, datos cifrados y correo al cliente', async () => {
    const antes = enviados.length;
    const r = await sol.solicitarDevolucion(token, CUENTA, { hoy, festivos: new Set() });
    assert.equal(r.solicitud.estado, 'devolucion_solicitada');
    const s = await fila(token);
    assert.ok(s.devolucion_datos_enc && !JSON.stringify(s).includes('BancoEstado')); // la cuenta no queda en claro
    assert.ok((await tareas(`Devolver%${s.codigo}%`)).length === 1);
    assert.ok(enviados.slice(antes).some((m) => /devolución/i.test(m.subject)));
  });
  test('F48 C · pedirla dos veces: 409', async () => falla(sol.solicitarDevolucion(token, CUENTA, { hoy, festivos: new Set() }), 409, /Ya pediste/));
  // 16-12-2026: el robot lo anula solo; si no puede (acá, sin claves de MiGrup), queda la tarea.
  test('F49 P · en firma: se intenta anular en MiGrup y, si no se puede, queda la tarea', async () => {
    const t = await pagada('qa-devfirma@ejemplo.invalid');
    const v = await sol.guardarDatos(t, DATOS_EMPRESA, { hoy });
    await sol.aceptar(t, { sha256: v.borrador.sha256 }, { hoy, emitir: async () => {} });
    const s = await fila(t);
    await adm.migrupEnviado(org, s.id, EQUIPO);
    const { anularContratoEnMigrup } = await import('../../src/services/ov/firmaMigrup.js');
    let intento = null;
    await sol.solicitarDevolucion(t, CUENTA, { hoy, festivos: new Set(), anularMigrup: (sid, o) => { intento = anularContratoEnMigrup(sid, o, { credenciales: () => ({}), modoPrueba: false }); return intento; } });
    await new Promise((r) => setImmediate(r)); await intento;
    assert.equal((await tareas(`%${s.codigo}: anular el documento en MiGrup%`)).length, 1);
    // Y la factura que no alcanzó a salir ya no sale.
    assert.equal((await fila(t)).doc_estado, 'tarea_manual');
  });
  test('F50 P · con factura emitida: la tarea de nota de crédito', async () => {
    const t = await pagada('qa-devnc@ejemplo.invalid');
    const v = await sol.guardarDatos(t, otraEmpresa(), { hoy });
    await sol.aceptar(t, { sha256: v.borrador.sha256 }, { hoy, emitir: async () => {} });
    const s = await fila(t);
    await emitirDocumento(s.id, robotDeps({ robot: robotDeMentira(q).robot }));
    await sol.solicitarDevolucion(t, CUENTA, { hoy, festivos: new Set() });
    assert.equal((await tareas(`%${s.codigo}: nota de crédito por la factura%`)).length, 1);
  });
  test('F51 P · Simple Pyme marca la devolución hecha', async () => {
    const s = await fila(token);
    const x = await adm.devolucionHecha(org, s.id, EQUIPO);
    assert.equal(x.estado, 'devuelta');
  });
});

describe('Firma (modo guiado) y correo final (RF-10, RF-11)', () => {
  let token; let id;
  before(async () => {
    token = await pagada('qa-firma@ejemplo.invalid');
    const v = await sol.guardarDatos(token, DATOS_EMPRESA, { hoy });
    await sol.aceptar(token, { sha256: v.borrador.sha256 }, { hoy, emitir: async () => {} });
    id = (await fila(token)).id;
    await adm.subirAnexo(org, { nombre: 'Dominio Vigente QA.pdf', pdf: PDF_ANEXO }, EQUIPO);
    const inactivo = await adm.subirAnexo(org, { nombre: 'Anexo inactivo QA.pdf', pdf: PDF_ANEXO }, EQUIPO);
    await adm.editarAnexo(org, inactivo.id, { activo: false });
  });
  test('F52 C · el correo final no sale de un contrato que no está firmado', async () => falla(adm.enviarCorreoFinal(org, id, EQUIPO), 409, /firmado por las dos partes/));
  test('F53 P · marcar enviado a MiGrup → «en firma»', async () => assert.equal((await adm.migrupEnviado(org, id, EQUIPO)).estado, 'en_firma'));
  test('F54 C · un archivo que no es PDF no se acepta como firmado', async () => falla(adm.subirFirmado(org, id, { pdf: Buffer.from('hola') }, EQUIPO), 400, /no es un PDF/));
  test('F55 P · subir el firmado → correo final con el firmado y SOLO los anexos activos → «entregada»', async () => {
    const antes = enviados.length;
    const x = await adm.subirFirmado(org, id, { pdf: PDF_FIRMADO }, EQUIPO);
    assert.equal(x.estado, 'entregada');
    const correo = enviados.slice(antes).find((m) => /está firmado/.test(m.subject));
    assert.ok(correo);
    const nombres = correo.adjuntos.map((a) => a.nombre);
    assert.ok(nombres.some((n) => /firmado/.test(n))); assert.ok(nombres.includes('Dominio Vigente QA.pdf')); assert.ok(!nombres.includes('Anexo inactivo QA.pdf'));
    assert.ok(correo.adjuntos.find((a) => /firmado/.test(a.nombre)).bytes.equals(PDF_FIRMADO));
  });
  test('F56 P · el cliente ahora descarga el firmado', async () => assert.equal((await sol.contratoPublico(token)).tipo, 'firmado'));
  test('F57 P · reenviar el correo no crea otro contrato', async () => {
    await adm.enviarCorreoFinal(org, id, EQUIPO);
    assert.equal((await documentos(id, 'firmado')).length, 1);
  });
  test('F58 C · un reenvío que falla no le quita la entrega: queda anotado', async () => {
    const x = await adm.enviarCorreoFinal(org, id, EQUIPO, { correoFinal: async () => { throw new Error('Resend 500'); } });
    assert.equal(x.estado, 'entregada'); assert.match(x.correo_resultado, /Resend 500/);
  });
  test('F58b C · si el correo final falla al subir el firmado: «error» con el motivo; el reenvío lo arregla', async () => {
    const t = await pagada('qa-correofalla@ejemplo.invalid');
    const v = await sol.guardarDatos(t, DATOS_EMPRESA, { hoy });
    await sol.aceptar(t, { sha256: v.borrador.sha256 }, { hoy, emitir: async () => {} });
    const otro = (await fila(t)).id;
    const x = await adm.subirFirmado(org, otro, { pdf: PDF_FIRMADO }, EQUIPO, { correoFinal: async () => { throw new Error('Resend 500'); } });
    assert.equal(x.estado, 'error'); assert.match(x.correo_resultado, /Resend 500/);
    assert.equal((await adm.enviarCorreoFinal(org, otro, EQUIPO)).estado, 'entregada');
  });
  test('F59 C · una firmada ya no se puede rechazar', async () => falla(adm.rechazar(org, id, 'motivo de prueba', EQUIPO), 409));
});

describe('Módulo interno y accesos (RF-13, RF-17)', () => {
  test('F60 C · otra organización no ve el expediente', async () => {
    const { rows: [s] } = await q(`SELECT id FROM ov_solicitud LIMIT 1`);
    const { rows: [otra] } = await q(`SELECT id FROM organizacion WHERE id <> $1 LIMIT 1`, [org]);
    await falla(adm.detalle(otra.id, s.id), 404);
  });
  test('F61 C · un id mal formado no llega a la base', async () => falla(adm.detalle(org, "1' OR '1'='1"), 400));
  test('F62 P · la lista trae campaña, estado y conteos', async () => {
    const r = await adm.listar(org, {});
    assert.ok(r.solicitudes.length >= 5);
    assert.ok(r.solicitudes.every((s) => s.canal && s.etiqueta_estado));
    assert.ok(Object.values(r.conteos).reduce((a, b) => a + b, 0) === r.solicitudes.length);
  });
  test('F63 P · el detalle trae eventos, documentos y pagos, sin el token', async () => {
    // La que entregó esta suite, no una real: desde el 20-11-2026 hay una
    // entregada en producción (OV-2026-1639, contrato del equipo pagado por
    // transferencia, sin pago de Flow) y el LIMIT 1 sin orden a veces la elegía.
    const { rows: [s] } = await q(`SELECT id FROM ov_solicitud WHERE estado = 'entregada' AND correo LIKE '%@ejemplo.invalid' ORDER BY created_at DESC LIMIT 1`);
    const d = await adm.detalle(org, s.id);
    assert.ok(d.eventos.length >= 6); assert.ok(d.documentos.length >= 3); assert.ok(d.pagos.length >= 1);
    assert.equal(d.solicitud.token_hash, undefined); assert.equal(d.solicitud.token_enc, undefined);
  });
  test('F64 C · rechazar sin motivo', async () => {
    const r = await sol.crearSolicitud({ correo: 'qa-rechazo@ejemplo.invalid' }, { crearEnlace: flow.crearEnlace });
    await falla(adm.rechazar(org, (await fila(r.token)).id, '', EQUIPO), 400, /motivo/);
  });
  test('F65 P · rechazar una pagada deja la tarea de devolver el pago', async () => {
    const t = await pagada('qa-rechazopagada@ejemplo.invalid');
    const s = await fila(t);
    assert.equal((await adm.rechazar(org, s.id, 'Datos falsos', EQUIPO)).estado, 'rechazada');
    assert.equal((await tareas(`Devolver%${s.codigo} (rechazada)%`)).length, 1);
  });
  test('F66 P · las visitas y el embudo por canal', async () => {
    const { registrarVisita } = sol;
    await registrarVisita({ sesion: 'qa-visita-0000000001', utm: { gclid: 'g1' } });
    await registrarVisita({ sesion: 'qa-visita-0000000001', utm: { gclid: 'g1' } }); // misma sesión: una sola
    await registrarVisita({ sesion: 'qa-visita-0000000002', utm: { fbclid: 'f1' } });
    const e = await adm.embudo(org, {});
    assert.ok(e.total.visitas >= 2); assert.ok(e.total.iniciadas >= e.total.pagadas); assert.ok(e.total.pagadas >= e.total.entregadas);
    assert.ok(e.porCanal.some((c) => c.canal === 'Google'));
  });
});

describe('Modo prueba total (23-10-2026): sin pago, factura simulada, todo marcado PRUEBA', () => {
  let r; let id;
  test('F67 P · crea la solicitud ya pagada, sin pasar por Flow', async () => {
    const antes = flow.llamadas.length;
    r = await sol.crearSolicitud({ correo: 'qa-prueba@ejemplo.invalid' }, { crearEnlace: flow.crearEnlace, modoPrueba: true });
    assert.equal(flow.llamadas.length, antes, 'no debe llamar a Flow');
    assert.equal(r.prueba, true);
    assert.match(r.codigo, /^PRUEBA-\d{4}-\d{4,}$/);
    assert.equal(r.urlPago, `/oficina-virtual/solicitud/${encodeURIComponent(r.token)}?pago=prueba`);
    const s = await fila(r.token);
    id = s.id;
    assert.equal(s.estado, 'pagada'); assert.equal(s.pago_flow_id, null); assert.ok(s.pagado_at);
  });
  test('F68 P · la vista del cliente dice que es de prueba', async () => assert.equal((await sol.verSolicitud(r.token)).prueba, true));
  test('F69 P · al aceptar, la factura se SIMULA: folio P-NNNN, el robot del SII nunca se abre, correo con [PRUEBA]', async () => {
    const v = await sol.guardarDatos(r.token, DATOS_EMPRESA, { hoy });
    const robot = robotDeMentira(q);
    const antes = enviados.length;
    await sol.aceptar(r.token, { sha256: v.borrador.sha256 }, { hoy, emitir: (sid) => emitirDocumento(sid, robotDeps({ robot: robot.robot })) });
    // La factura simulada sale después (setImmediate): se espera hasta 5 s, no un tiempo fijo.
    for (let i = 0; i < 50 && enviados.length - antes < 2; i++) await new Promise((x) => setTimeout(x, 100));
    const s = await fila(r.token);
    assert.equal(s.doc_estado, 'emitido'); assert.match(s.doc_folio, /^P-\d{4}$/);
    assert.equal(robot.llamadas.length, 0, 'el robot del SII no se abre en una prueba');
    const correos = enviados.slice(antes);
    assert.ok(correos.length >= 2, 'aceptación + factura simulada');
    assert.ok(correos.every((m) => m.subject.startsWith('[PRUEBA] ')), correos.map((m) => m.subject).join(' | '));
    assert.ok(correos.every((m) => /PRUEBA · Este correo es de una solicitud de prueba/.test(m.html)));
    const factura = correos.find((m) => /Factura N° P-/.test(m.subject));
    assert.ok(factura, 'sale el correo de la factura simulada');
    assert.match(factura.adjuntos[0].nombre, /PRUEBA, sin validez/);
    assert.equal(String(factura.adjuntos[0].bytes.slice(0, 5)), '%PDF-');
    assert.equal((await tareas(`%${s.codigo}: emitir boleta%`)).length, 0);
  });
  test('F70 C · aunque alguien la deje «pendiente», el robot no la emite', async () => {
    await q(`UPDATE ov_solicitud SET doc_estado = 'pendiente' WHERE id = $1`, [id]);
    const robot = robotDeMentira(q);
    await emitirDocumento(id, robotDeps({ robot: robot.robot }));
    assert.equal(robot.llamadas.length, 0);
    assert.equal((await q('SELECT doc_estado FROM ov_solicitud WHERE id = $1', [id])).rows[0].doc_estado, 'emitido');
  });
  test('F71 P · firmada: se da de alta en el CRM MARCADA como prueba, sin tocar nada real', async () => {
    await adm.subirFirmado(org, id, { pdf: PDF_FIRMADO }, EQUIPO);
    const s = (await q('SELECT * FROM ov_solicitud WHERE id = $1', [id])).rows[0];
    assert.ok(s.alta_at, 'se dio de alta sola');
    const { rows: [e] } = await q('SELECT razon_social, es_prueba, rut_hash FROM empresa WHERE id = $1', [s.empresa_id]);
    assert.equal(e.es_prueba, true); assert.match(e.razon_social, /^\[PRUEBA\] /);
    const { rows: [pe] } = await q('SELECT nombre, es_prueba FROM persona WHERE id = $1', [s.persona_id]);
    assert.equal(pe.es_prueba, true); assert.match(pe.nombre, /^\[PRUEBA\] /);
    const { rows: cobros } = await q('SELECT estado, es_prueba, folio, medio_pago FROM cobro_mensual WHERE empresa_id = $1', [s.empresa_id]);
    assert.equal(cobros.length, 1);
    assert.deepEqual([cobros[0].estado, cobros[0].es_prueba, cobros[0].folio, cobros[0].medio_pago], ['PAGADA', true, s.doc_folio, 'flow']);
    const t = await tareas(`%${s.codigo}%`);
    assert.ok(t.length > 0 && t.every((x) => x.es_prueba && x.titulo.startsWith('[PRUEBA] ')), t.map((x) => x.titulo).join(' | '));
    const { rows: madres } = await q(`SELECT DISTINCT m.titulo FROM tarea t JOIN tarea m ON m.id = t.parent_id WHERE t.id = ANY($1::uuid[])`, [t.map((x) => x.id)]);
    assert.deepEqual(madres.map((m) => m.titulo), ['[PRUEBA] Oficina virtual · pruebas'], 'las de prueba cuelgan de la madre de pruebas');
  });
  test('F71c C · la huella del RUT de la prueba no es la del RUT real (no choca con un cliente)', async () => {
    const s = (await q('SELECT empresa_id FROM ov_solicitud WHERE id = $1', [id])).rows[0];
    const { rows: [e] } = await q('SELECT rut_hash FROM empresa WHERE id = $1', [s.empresa_id]);
    const { generateHash } = await import('../../src/utils/crypto.js');
    assert.notEqual(e.rut_hash, generateHash(DATOS_EMPRESA.rutEmpresa));
  });
  test('F71d P · «Borrar datos de prueba» deja todo como antes', async () => {
    const antes = await adm.datosDePrueba(org);
    assert.ok(antes.solicitudes >= 1 && antes.empresas >= 1 && antes.cobros >= 1 && antes.tareas >= 1, JSON.stringify(antes));
    await falla(adm.borrarDatosDePrueba(org, EQUIPO, {}), 400, /Confirma/);
    const r2 = await adm.borrarDatosDePrueba(org, EQUIPO, { confirmar: true });
    assert.deepEqual(r2, antes);
    assert.deepEqual(await adm.datosDePrueba(org), { solicitudes: 0, empresas: 0, personas: 0, cobros: 0, tareas: 0 });
    // Lo normal (OV-…) sigue ahí.
    assert.ok((await q(`SELECT count(*)::int AS n FROM ov_solicitud WHERE codigo LIKE 'OV-%'`)).rows[0].n > 0);
  });
  test('F71e C · el contrato aceptado de una solicitud REAL sigue inmutable, aunque se encienda la marca de borrado', async () => {
    const { rows: [d] } = await q(
      `SELECT d.id FROM ov_documento d JOIN ov_solicitud s ON s.id = d.solicitud_id
        WHERE d.tipo = 'aceptado' AND s.codigo LIKE 'OV-%' LIMIT 1`);
    assert.ok(d, 'hay un contrato aceptado de una OV- en esta corrida');
    await q(`SELECT set_config('ov.borrar_pruebas', 'on', false)`);
    try {
      await assert.rejects(q('DELETE FROM ov_documento WHERE id = $1', [d.id]), /inmutable/);
    } finally {
      await q(`SELECT set_config('ov.borrar_pruebas', 'off', false)`);
    }
  });
  test('F71b P · en modo prueba, el mismo correo puede repetir la compra (no bloquea «ya tienes una pagada»)', async () => {
    const otra = await sol.crearSolicitud({ correo: 'qa-prueba@ejemplo.invalid' }, { crearEnlace: flow.crearEnlace, modoPrueba: true });
    assert.notEqual(otra.codigo, r.codigo); assert.equal(otra.prueba, true);
  });
  test('F72 P · sin el modo prueba, la solicitud es normal y va a Flow', async () => {
    const antes = flow.llamadas.length;
    const n = await sol.crearSolicitud({ correo: 'qa-normal@ejemplo.invalid' }, { crearEnlace: flow.crearEnlace, modoPrueba: false });
    assert.equal(flow.llamadas.length, antes + 1); assert.match(n.codigo, /^OV-/); assert.equal(n.prueba, undefined);
  });
  test('F73 P · el modo prueba se prende solo con OV_MODO_PRUEBA=1', () => {
    assert.equal(sol.modoPrueba({ OV_MODO_PRUEBA: '1' }), true);
    assert.equal(sol.modoPrueba({ OV_MODO_PRUEBA: 'true' }), false);
    assert.equal(sol.modoPrueba({}), false);
  });
});
