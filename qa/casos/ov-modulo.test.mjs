// ============================================================================
// OFICINA VIRTUAL · FASE 4 · EL MÓDULO INTERNO · 20-10-2026
// ----------------------------------------------------------------------------
// Lo que usa Simple Pyme en la pantalla «Oficina Virtual»: textos editables de
// la landing (RF-03), anexos del correo final, descargas, filtros de la lista,
// el embudo por campaña (RF-14) y el reenvío del enlace al cliente.
// Cada consulta del módulo corre al menos una vez contra Postgres (regla del
// repo: `node --check` no ve los errores dentro del SQL). Todo dentro de una
// transacción que se deshace (qa/ovArnes.mjs).
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { abrirTransaccion, orgVyO, flowDeMentira, flowConfirma, DATOS_EMPRESA } from '../ovArnes.mjs';
import * as sol from '../../src/services/ov/solicitudes.js';
import * as adm from '../../src/services/ov/admin.js';
import { envioDePrueba } from '../../src/services/ov/correos.js';
import { CONTENIDO_POR_DEFECTO, mezclarContenido, validarValorContenido } from '../../src/lib/ovContenido.js';
import { pasadaOficinaVirtual } from '../../src/utils/barridoOficinaVirtual.js';
import { hoyChile } from '../../src/lib/hoyChile.js';

const PDF = Buffer.from('%PDF-1.4\n% anexo QA\n%%EOF');
const EQUIPO = { usuarioId: null, nombre: 'QA oficina virtual' };
const falla = (p, status, patron) => assert.rejects(p, (e) => { assert.equal(e.status, status, e.message); if (patron) assert.match(e.message, patron); return true; });

describe('Textos editables (puro)', () => {
  test('M01 P · sin nada en la base, salen los textos por defecto', () => assert.deepEqual(mezclarContenido({}), CONTENIDO_POR_DEFECTO));
  test('M02 P · lo de la base pisa clave por clave', () => assert.equal(mezclarContenido({ encabezado: 'Otro' }).encabezado, 'Otro'));
  test('M03 P · en «chat» pisa respuesta por respuesta, sin borrar las otras', () => {
    const c = mezclarContenido({ chat: { precio: 'X' } });
    assert.equal(c.chat.precio, 'X'); assert.equal(c.chat.firma, CONTENIDO_POR_DEFECTO.chat.firma);
  });
  test('M04 C · una clave desconocida no entra', () => assert.equal(mezclarContenido({ precioReal: 1 }).precioReal, undefined));
  test('M05 C · el precio no es un texto editable', () => assert.throws(() => validarValorContenido('precio', 10000), /no es un texto editable/));
  test('M06 C · las preguntas tienen que ser una lista', () => assert.throws(() => validarValorContenido('preguntas', 'hola'), /lista/));
  test('M07 P · una pregunta sin respuesta se descarta', () => assert.equal(validarValorContenido('preguntas', [{ p: '¿A?', r: '' }, { p: '¿B?', r: 'Sí' }]).length, 1));
  test('M08 P · un texto muy largo se corta', () => assert.equal(validarValorContenido('encabezado', 'x'.repeat(5000)).length, 2000));
  test('M09 P · la comparación se puede apagar', () => assert.equal(validarValorContenido('comparacion', { activo: false, texto: 'x' }).activo, false));
  test('M10 C · en «chat» solo entran las respuestas conocidas', () => assert.deepEqual(Object.keys(validarValorContenido('chat', { precio: 'a', inventada: 'b' })), ['precio']));
});

describe('El embudo (puro)', () => {
  const visitas = [
    { utm: { gclid: 'a' }, semana: '2026-10-19' }, { utm: { gclid: 'b' }, semana: '2026-10-19' },
    { utm: { fbclid: 'c' }, semana: '2026-10-19' }, { utm: {}, semana: '2026-10-12' },
  ];
  const sols = [
    { utm: { gclid: 'a' }, semana: '2026-10-19', pagado_at: 1, aceptado_at: 1, firmado_at: 1, estado: 'entregada' },
    { utm: { gclid: 'b' }, semana: '2026-10-19', pagado_at: 1, estado: 'pagada' },
    { utm: { fbclid: 'c' }, semana: '2026-10-19', estado: 'pago_pendiente' },
  ];
  const e = adm.armarEmbudo(visitas, sols);
  test('M11 P · total por etapa', () => assert.deepEqual(
    [e.total.visitas, e.total.iniciadas, e.total.pagadas, e.total.aceptadas, e.total.firmadas, e.total.entregadas], [4, 3, 2, 1, 1, 1]));
  test('M12 P · por canal: Google, Meta y Directo', () => {
    const g = e.porCanal.find((c) => c.canal === 'Google');
    assert.equal(g.visitas, 2); assert.equal(g.pagadas, 2); assert.equal(g.conversion, 100);
    assert.equal(e.porCanal.find((c) => c.canal === 'Meta').pagadas, 0);
    assert.equal(e.porCanal.find((c) => c.canal === 'Directo').visitas, 1);
  });
  test('M13 P · por semana, la más reciente primero', () => assert.deepEqual(e.porSemana.map((s) => s.semana), ['2026-10-19', '2026-10-12']));
  test('M14 P · conversión = pagadas / visitas', () => assert.equal(e.total.conversion, 50));
  test('M15 C · sin visitas no hay conversión (no divide por cero)', () => assert.equal(adm.armarEmbudo([], sols).total.conversion, null));
});

describe('Contra la base', () => {
  let tx; let q; let org; let flow; let token; let id;
  const enviados = [];
  before(async () => {
    tx = await abrirTransaccion(); q = tx.q; org = await orgVyO(q);
    process.env.OV_ORGANIZACION_ID = org;
    flow = flowDeMentira(q);
    envioDePrueba.fn = async (m) => { enviados.push(m); return true; };
    const r = await sol.crearSolicitud({ correo: 'qa-modulo@ejemplo.invalid', utm: { utm_source: 'facebook', utm_campaign: 'oficina-oct' } }, { crearEnlace: flow.crearEnlace });
    token = r.token;
    id = (await q('SELECT id, pago_flow_id FROM ov_solicitud WHERE token_hash = $1', [sol.hashToken(token)])).rows[0].id;
  });
  after(async () => { envioDePrueba.fn = null; await tx?.cerrar(); });

  test('M16 P · leer los textos (vacío = por defecto)', async () => assert.equal((await adm.leerContenido(org)).encabezado, CONTENIDO_POR_DEFECTO.encabezado));
  test('M17 P · guardar un texto lo cambia para la landing sin desplegar (RF-03)', async () => {
    const c = await adm.guardarContenido(org, { encabezado: 'Oficina virtual en Providencia · QA' }, EQUIPO);
    assert.equal(c.encabezado, 'Oficina virtual en Providencia · QA');
    assert.equal((await adm.leerContenido(org)).encabezado, 'Oficina virtual en Providencia · QA');
  });
  test('M18 P · guardar otra vez la misma clave la reemplaza (no duplica)', async () => {
    await adm.guardarContenido(org, { encabezado: 'Segunda versión' }, EQUIPO);
    const { rows } = await q(`SELECT count(*)::int AS n FROM ov_contenido WHERE organizacion_id = $1 AND clave = 'encabezado'`, [org]);
    assert.equal(rows[0].n, 1);
  });
  test('M19 C · guardar una clave que no existe: 400', async () => falla(adm.guardarContenido(org, { precio: 1 }, EQUIPO), 400, /no es un texto editable/));
  test('M20 P · restablecer vuelve al texto por defecto', async () => assert.equal((await adm.restablecerContenido(org, 'encabezado')).encabezado, CONTENIDO_POR_DEFECTO.encabezado));
  test('M21 C · otra organización tiene sus propios textos', async () => {
    await adm.guardarContenido(org, { subtitulo: 'Solo de V&O' }, EQUIPO);
    const { rows: [otra] } = await q(`SELECT id FROM organizacion WHERE id <> $1 LIMIT 1`, [org]);
    assert.equal((await adm.leerContenido(otra.id)).subtitulo, CONTENIDO_POR_DEFECTO.subtitulo);
  });

  let anexo;
  test('M22 P · subir un anexo PDF', async () => {
    anexo = await adm.subirAnexo(org, { nombre: 'Recepción final QA.pdf', pdf: PDF }, EQUIPO);
    assert.equal(anexo.activo, true); assert.equal(anexo.tamano, PDF.length); assert.match(anexo.sha256, /^[0-9a-f]{64}$/);
  });
  test('M23 C · un anexo que no es PDF', async () => falla(adm.subirAnexo(org, { nombre: 'x.pdf', pdf: Buffer.from('GIF89a') }, EQUIPO), 400, /no es un PDF/));
  test('M24 C · un anexo sin nombre', async () => falla(adm.subirAnexo(org, { nombre: '  ', pdf: PDF }, EQUIPO), 400, /nombre/));
  test('M25 C · un anexo de más de 10 MB', async () => {
    const grande = Buffer.concat([Buffer.from('%PDF-'), Buffer.alloc(10 * 1024 * 1024)]);
    await falla(adm.subirAnexo(org, { nombre: 'grande.pdf', pdf: grande }, EQUIPO), 400, /10 MB/);
  });
  test('M26 P · el nombre no puede traer barras (no se escapa de la carpeta temporal)', async () => {
    const a = await adm.subirAnexo(org, { nombre: '../../etc/passwd.pdf', pdf: PDF }, EQUIPO);
    assert.ok(!a.nombre.includes('/'));
  });
  test('M27 P · desactivar, ordenar y renombrar un anexo', async () => {
    const a = await adm.editarAnexo(org, anexo.id, { activo: false, orden: 9, nombre: 'Recepción final.pdf' });
    assert.equal(a.activo, false); assert.equal(a.orden, 9); assert.equal(a.nombre, 'Recepción final.pdf');
  });
  test('M28 P · la lista no trae el contenido (solo los datos)', async () => {
    const l = await adm.listarAnexos(org);
    assert.ok(l.length >= 2); assert.equal(l[0].contenido, undefined);
  });
  test('M29 P · descargar el anexo', async () => assert.ok((await adm.anexoPdf(org, anexo.id)).contenido.equals(PDF)));
  test('M30 C · otra organización no ve ni borra el anexo', async () => {
    const { rows: [otra] } = await q(`SELECT id FROM organizacion WHERE id <> $1 LIMIT 1`, [org]);
    await falla(adm.anexoPdf(otra.id, anexo.id), 404);
    await falla(adm.borrarAnexo(otra.id, anexo.id), 404);
  });
  test('M31 P · borrar el anexo', async () => {
    await adm.borrarAnexo(org, anexo.id);
    await falla(adm.anexoPdf(org, anexo.id), 404);
  });

  test('M32 P · filtrar la lista por estado', async () => {
    const r = await adm.listar(org, { estado: 'pago_pendiente' });
    assert.ok(r.solicitudes.length >= 1); assert.ok(r.solicitudes.every((s) => s.estado === 'pago_pendiente'));
  });
  test('M33 P · buscar por código o correo', async () => {
    const { rows: [s] } = await q('SELECT codigo FROM ov_solicitud WHERE id = $1', [id]);
    assert.equal((await adm.listar(org, { q: s.codigo })).solicitudes.length, 1);
    assert.equal((await adm.listar(org, { q: 'qa-modulo@' })).solicitudes.length, 1);
  });
  test('M34 P · filtrar por fecha (hoy) y por campaña', async () => {
    const hoy = hoyChile();
    assert.ok((await adm.listar(org, { desde: hoy, hasta: hoy })).solicitudes.some((s) => s.id === id));
    assert.ok((await adm.listar(org, { canal: 'Meta' })).solicitudes.some((s) => s.id === id));
    assert.ok(!(await adm.listar(org, { canal: 'Google' })).solicitudes.some((s) => s.id === id));
  });
  test('M35 C · un estado inventado no filtra (no rompe la consulta)', async () => assert.ok(Array.isArray((await adm.listar(org, { estado: "x' OR 1=1 --" })).solicitudes)));
  test('M36 C · una búsqueda con comillas no rompe la consulta', async () => assert.equal((await adm.listar(org, { q: "'; DROP TABLE ov_solicitud; --" })).solicitudes.length, 0));
  test('M37 P · el embudo con rango de fechas', async () => {
    const hoy = hoyChile();
    const e = await adm.embudo(org, { desde: hoy, hasta: hoy });
    assert.ok(e.total.iniciadas >= 1); assert.ok(e.porCanal.some((c) => c.canal === 'Meta'));
  });
  test('M38 P · reenviar al cliente el enlace de su solicitud', async () => {
    const antes = enviados.length;
    const r = await adm.reenviarEnlace(org, id);
    assert.equal(r.enviadoA, 'qa-modulo@ejemplo.invalid');
    assert.ok(enviados.slice(antes).some((m) => m.html.includes(encodeURIComponent(token))));
  });
  test('M39 P · «Ya pagué»: consulta a Flow y, si confirmó, avanza', async () => {
    const { rows: [s] } = await q('SELECT pago_flow_id FROM ov_solicitud WHERE id = $1', [id]);
    let consultas = 0;
    const v = await sol.verificarPago(token, { confirmarPorToken: async () => { consultas++; await flowConfirma(q, s.pago_flow_id, 'pagado'); } });
    assert.equal(consultas, 1); assert.equal(v.estado, 'pagada');
  });
  test('M40 C · «Ya pagué» repetido no vuelve a preguntarle a Flow antes de 15 s', async () => {
    const r = await sol.crearSolicitud({ correo: 'qa-modulo-2@ejemplo.invalid' }, { crearEnlace: flow.crearEnlace });
    let consultas = 0;
    const deps = { confirmarPorToken: async () => { consultas++; } };
    await sol.verificarPago(r.token, deps); await sol.verificarPago(r.token, deps); await sol.verificarPago(r.token, deps);
    assert.equal(consultas, 1);
  });
  test('M41 P · descargar un documento del expediente', async () => {
    await sol.guardarDatos(token, DATOS_EMPRESA, { hoy: hoyChile() });
    const { rows: [d] } = await q(`SELECT id FROM ov_documento WHERE solicitud_id = $1 LIMIT 1`, [id]);
    const doc = await adm.documento(org, d.id);
    assert.equal(doc.contenido.subarray(0, 5).toString(), '%PDF-'); assert.equal(doc.tipo, 'borrador');
  });
  test('M42 C · otra organización no descarga el documento', async () => {
    const { rows: [d] } = await q(`SELECT id FROM ov_documento WHERE solicitud_id = $1 LIMIT 1`, [id]);
    const { rows: [otra] } = await q(`SELECT id FROM organizacion WHERE id <> $1 LIMIT 1`, [org]);
    await falla(adm.documento(otra.id, d.id), 404);
  });
  test('M43 P · el barrido marca vencidas las solicitudes sin pagar de más de 7 días', async () => {
    const r = await sol.crearSolicitud({ correo: 'qa-vieja@ejemplo.invalid' }, { crearEnlace: flow.crearEnlace });
    await q(`UPDATE ov_solicitud SET created_at = now() - interval '8 days' WHERE token_hash = $1`, [sol.hashToken(r.token)]);
    const p = await pasadaOficinaVirtual({ documentos: async () => null });
    assert.ok(p.pagos.vencidas >= 1);
    const { rows: [s] } = await q(`SELECT vencida_at FROM ov_solicitud WHERE token_hash = $1`, [sol.hashToken(r.token)]);
    assert.ok(s.vencida_at);
  });
  test('M44 P · las vencidas no aparecen en la lista salvo que se pidan', async () => {
    const sin = await adm.listar(org, { q: 'qa-vieja@' });
    const con = await adm.listar(org, { q: 'qa-vieja@', incluirVencidas: true });
    assert.equal(sin.solicitudes.length, 0); assert.equal(con.solicitudes.length, 1);
  });
  test('M45 P · el barrido toma un pago que Flow confirmó sin avisar', async () => {
    const r = await sol.crearSolicitud({ correo: 'qa-sinaviso@ejemplo.invalid' }, { crearEnlace: flow.crearEnlace });
    const { rows: [s] } = await q(`SELECT pago_flow_id FROM ov_solicitud WHERE token_hash = $1`, [sol.hashToken(r.token)]);
    await flowConfirma(q, s.pago_flow_id, 'pagado');
    const p = await pasadaOficinaVirtual({ documentos: async () => null });
    assert.ok(p.pagos.pagadas >= 1);
    assert.equal((await q(`SELECT estado FROM ov_solicitud WHERE token_hash = $1`, [sol.hashToken(r.token)])).rows[0].estado, 'pagada');
  });
  test('M46 P · con OV_EMISION_AUTO=0 el barrido no toca facturas', async () => {
    let llamado = false;
    await pasadaOficinaVirtual({ pagos: async () => ({}), documentos: async () => { llamado = true; }, env: { OV_EMISION_AUTO: '0' } });
    assert.equal(llamado, false);
  });
  test('M47 C · el barrido nunca lanza, aunque falle una parte', async () => {
    const r = await pasadaOficinaVirtual({ pagos: async () => { throw new Error('caída'); }, documentos: async () => 'ok' });
    assert.equal(r.pagos, null); assert.equal(r.documentos, 'ok');
  });
  test('M48 P · registrar una visita guarda solo el origen limpio', async () => {
    await sol.registrarVisita({ sesion: 'qa-modulo-visita-0001', utm: { utm_source: 'meta', clave: 'x' } });
    const { rows: [v] } = await q(`SELECT utm FROM ov_visita WHERE sesion = 'qa-modulo-visita-0001'`);
    assert.deepEqual(v.utm, { utm_source: 'meta' });
  });
  test('M49 C · una visita con sesión inválida', async () => assert.rejects(sol.registrarVisita({ sesion: '<script>' }), /Sesión inválida/));
  test('M50 C · reenviar el enlace de un expediente de otra organización', async () => {
    const { rows: [otra] } = await q(`SELECT id FROM organizacion WHERE id <> $1 LIMIT 1`, [org]);
    await falla(adm.reenviarEnlace(otra.id, id), 404);
  });
});
