// CONTRATOS DE CONTABILIDAD CON FIRMA PROPIA · 24-12-2026
// Corre en un Postgres desechable (PGlite): nunca toca producción ni manda correos.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { abrirPostgres, ORG, OTRA_ORG } from '../rentaPostgres.mjs';

process.env.ENCRYPTION_KEY ||= '0123456789abcdef0123456789abcdef';
process.env.ENLACES_SECRETO = 'secreto-de-prueba';
const MIGRACION = '../src/DatabaseThings/migrations/2026-12-24_contratos_firma.sql';
let pg, S, P, A, D, B, C, X, plan, planCaro, planOV;
const correos = [];
let fallaCorreo = false;
const U = { nombre: 'Gerencia QA', usuarioId: null };
const O = { ip: '10.0.0.1', agente: 'Navegador QA' };

// Un PNG de verdad de 200×60.
const crc = (b) => { let c, r = 0xffffffff; for (const x of b) { c = (r ^ x) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; r = (r >>> 8) ^ c; } return (r ^ 0xffffffff) >>> 0; };
const trozo = (t, d) => { const h = Buffer.concat([Buffer.from(t), d]); const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const c = Buffer.alloc(4); c.writeUInt32BE(crc(h)); return Buffer.concat([l, h, c]); };
const PNG = (() => { const w = 200, h = 60, i = Buffer.alloc(13); i.writeUInt32BE(w, 0); i.writeUInt32BE(h, 4); i[8] = 8; const f = Buffer.alloc((w + 1) * h, 0).map((_, n) => (n % (w + 1) ? (n * 37) % 251 : 0)); return `data:image/png;base64,${Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), trozo('IHDR', i), trozo('IDAT', deflateSync(f)), trozo('IEND', Buffer.alloc(0))]).toString('base64')}`; })();
const PDF = `data:application/pdf;base64,${Buffer.from(`%PDF-1.4\n${'x'.repeat(300)}`).toString('base64')}`;
const TEXTO = `Entre {{firmante_empresa}} y {{razon_social}}, RUT {{rut_empresa}}, representada por {{representante}}, RUT {{rut_representante}}.\n\n# PRIMERO. Servicio\nPlan {{plan}} por {{valor}} más IVA.\n- Contabilidad del mes\n\n# SEGUNDO. Domicilio\n{{domicilio}}, comuna de {{comuna}}. ${'Condiciones del servicio de prueba. '.repeat(8)}`;

let n = 0;
async function cliente({ planId = plan, org = ORG, completo = true, ...x } = {}) {
  n += 1; const rut = X.cleanRut(['76086428-5', '96790240-3', '76192083-9'][n % 3]);
  const [e] = await pg.sql(`INSERT INTO empresa (organizacion_id, razon_social, rut_encrypted, rut_hash, nombre_rep, rut_rep_encrypted, email_corporativo, activo, en_cartera) VALUES ($1,$2,$3,$4,$5,$6,$7,true,true) RETURNING id`,
    [org, x.nombre || `CLIENTE ${n} SPA`, C.encrypt(rut), `h${n}`, completo ? 'Rosa Prueba Soto' : null, completo ? C.encrypt('11111111-1') : null, `rosa${n}@ejemplo.cl; otro@ejemplo.cl`]);
  await pg.sql('INSERT INTO empresa_plan (empresa_id, plan_id, principal, precio_pactado) VALUES ($1,$2,true,99000)', [e.id, planId]);
  if (completo) await pg.sql(`INSERT INTO sucursal (empresa_id, direccion, comuna, ciudad) VALUES ($1,'Calle Uno 123','Providencia','Santiago')`, [e.id]);
  return e.id;
}
const doc = async (id) => (await pg.sql('SELECT * FROM firma_documento WHERE id = $1', [id]))[0];
const tokenDe = async (id) => B.enlaceDe(await doc(id)).split('/firmar/')[1];
const falla = (p, re, status) => assert.rejects(p, (e) => { assert.match(e.message, re); if (status) assert.equal(e.status, status); return true; });
const enviado = async (x) => { const d = await S.generar(ORG, x || await cliente(), U); await S.aprobar(ORG, d.id, U); await S.enviar(ORG, d.id, U); return d; };
const codigoDelCorreo = () => />(\d{6})<\/p>/.exec(correos.at(-1).html)[1];
const datosFirma = (codigo, x = {}) => ({ nombre: 'Rosa Prueba Soto', rut: '11.111.111-1', codigo, firma: PNG, acepta: true, ...x });
const envejecerCodigo = (id) => pg.sql(`UPDATE firma_codigo SET created_at = created_at - interval '2 minutes' WHERE documento_id = $1`, [id]);

before(async () => {
  pg = await abrirPostgres({ migraciones: ['./fixtures/contratos-firma-extra.sql'] });
  [S, P, A, D, B, C, X] = await Promise.all(['services/documentos/contratos.js', 'services/documentos/firmaPublica.js', 'utils/contratosAutomaticos.js', 'lib/documentoFirma.js', 'services/documentos/base.js', 'utils/crypto.js', 'lib/rut.js'].map((f) => import(`../../src/${f}`)));
  (await import('../../src/services/documentos/correos.js')).via.fn = async (o) => { if (fallaCorreo) throw new Error('correo caído'); correos.push(o); return { id: 'x' }; };
  const crea = async (nombre, precio, org = ORG) => (await pg.sql('INSERT INTO plan (nombre, precio_base, organizacion_id) VALUES ($1,$2,$3) RETURNING id', [nombre, precio, org]))[0].id;
  plan = await crea('GO', 30000); planCaro = await crea('EXECUTIVE', 50000); planOV = await crea('OFICINA VIRTUAL', 45000);
});
after(() => pg.cerrar());

test('sin la migración la página responde «falta» y nada se cae', async () => {
  assert.equal(await B.hayFirma(), false);
  await falla(S.listar(ORG), /migración/, 503);
  assert.equal(await B.documentoDeToken('11111111-1111-4111-8111-111111111111.x'), null);
  assert.deepEqual(await A.pasadaContratos(), { omitida: 'sin migración' });
  await pg.db.exec(readFileSync(new URL(`../${MIGRACION}`, import.meta.url), 'utf8'));
  await pg.db.exec(readFileSync(new URL(`../${MIGRACION}`, import.meta.url), 'utf8')); // dos veces no rompe
  const ahora = Date.now; Date.now = () => ahora() + 120_000; assert.equal(await B.hayFirma(), true); Date.now = ahora;
});

test('la lista: solo contabilidad, solo mi oficina, y dice qué falta', async () => {
  const listo = await cliente(); const sin = await cliente({ completo: false }); await cliente({ planId: planOV });
  const ajeno = (await pg.sql('INSERT INTO plan (nombre, precio_base, organizacion_id) VALUES ($1,1,$2) RETURNING id', ['GO de otra oficina', OTRA_ORG]))[0].id;
  await cliente({ org: OTRA_ORG, planId: ajeno });
  const r = await S.listar(ORG);
  assert.equal(r.items.length, 2);
  assert.equal(r.items.find((i) => i.empresaId === listo).estado, 'sin_contrato');
  const f = r.items.find((i) => i.empresaId === sin);
  assert.equal(f.estado, 'datos_pendientes');
  assert.deepEqual(f.faltan.sort(), ['Comuna', 'Domicilio tributario', 'Representante legal', 'RUT del representante'].sort());
  assert.equal(r.resumen.completos, 1);
  assert.equal(r.planes.find((p) => p.nombre === 'OFICINA VIRTUAL').incluido, false);
});

test('sin plantilla aprobada o con [COMPLETAR] no sale ningún contrato', async () => {
  const e = await cliente();
  await falla(S.generar(ORG, e, U), /no tiene una plantilla aprobada/, 409);
  const b = await S.guardarPlantilla(ORG, { planId: plan, titulo: 'Contrato', cuerpo: D.MODELO_BASE, precioBase: 30000 }, U);
  assert.ok(b.problemas.some((p) => /COMPLETAR/.test(p)));
  await falla(S.aprobarPlantilla(ORG, b.id, U), /Todavía no/, 409);
  await falla(S.aprobarPlantilla(OTRA_ORG, b.id, U), /No existe/, 404);
  const c = await S.guardarPlantilla(ORG, { planId: plan, titulo: 'Contrato de contabilidad · plan {{plan}}', cuerpo: TEXTO, precioBase: 30000 }, U);
  assert.equal(c.id, b.id); assert.deepEqual(c.problemas, []);
  await S.aprobarPlantilla(ORG, c.id, U);
  await falla(S.generar(ORG, e, U), /Quién firma por nosotros/, 409);
  await falla(S.guardarConfig(ORG, { automatico: true }, U), /quién firma/, 409);
  await S.guardarConfig(ORG, { firmaNombre: 'Gerente Prueba', firmaRut: '12.345.678-5', firmaCargo: 'Gerente', firmaImagen: PNG }, U);
  await falla(S.guardarConfig(ORG, { firmaRut: '1-1' }, U), /RUT/);
  await falla(S.generar(ORG, await cliente({ completo: false }), U), /Faltan datos/, 409);
});

test('generar: valor base (no lo que se factura), sin duplicar, y sin tocar el precio', async () => {
  const e = await cliente(); const d = await S.generar(ORG, e, U);
  assert.equal(d.estado, 'por_revisar'); assert.match(d.codigo, /^CC-\d{4}-\d{8}$/);
  const x = await doc(d.id); assert.equal(Number(x.precio_base), 30000); assert.equal(x.motivo, 'actual'); assert.ok(x.sha256_original);
  assert.ok(!x.datos_encrypted.includes('Rosa'));
  assert.equal(Number((await pg.sql('SELECT precio_pactado p FROM empresa_plan WHERE empresa_id=$1', [e]))[0].p), 99000);
  await falla(S.generar(ORG, e, U), /en curso/, 409);
  const dos = await cliente(); const r = await Promise.allSettled([S.generar(ORG, dos, U), S.generar(ORG, dos, U)]);
  assert.equal(r.filter((y) => y.status === 'fulfilled').length, 1);
  await falla(S.generar(OTRA_ORG, e, U), /No es un cliente/, 404);
  await falla(S.enviar(ORG, d.id, U), /no se puede/, 409); // sin revisar no sale
});

test('enviar: correo con el asunto pedido, y si falla queda «error de envío»', async () => {
  const d = await S.generar(ORG, await cliente(), U); await S.aprobar(ORG, d.id, U);
  fallaCorreo = true; await falla(S.enviar(ORG, d.id, U), /No salió/, 502); fallaCorreo = false;
  assert.equal((await doc(d.id)).estado, 'error_envio');
  await S.enviar(ORG, d.id, U);
  const m = correos.at(-1); assert.equal(m.subject, 'Actualización de tu contrato de contabilidad - Simple Pyme');
  assert.match(m.html, /\/firmar\//); assert.match(m.to, /^rosa\d+@ejemplo\.cl$/);
  const x = await doc(d.id); assert.equal(x.estado, 'enviado'); assert.equal(x.observacion, null);
  await falla(S.enviar(ORG, d.id, U), /acaba de enviar/, 409);
});

test('el cliente: abre, pide código, se equivoca, firma y recibe su copia', async () => {
  const d = await enviado(); const t = await tokenDe(d.id);
  const v = await P.ver(t, O); assert.equal(v.estado, 'firmable'); assert.ok(v.bloques.length > 4 && !JSON.stringify(v).includes('{{')); assert.match(v.correo, /•/);
  assert.equal((await doc(d.id)).estado, 'visto');
  assert.equal((await P.pdf(t)).contenido.subarray(0, 5).toString(), '%PDF-');
  await falla(P.firmar(t, datosFirma('123456'), O), /venció/, 409);
  await P.pedirCodigo(t, O); const codigo = codigoDelCorreo();
  assert.equal(correos.at(-1).registro.guardarCuerpo, false); assert.ok(!correos.at(-1).subject.includes(codigo));
  assert.ok(!JSON.stringify(await pg.sql('SELECT codigo_hash FROM firma_codigo')).includes(codigo));
  await falla(P.pedirCodigo(t, O), /Espera/, 429);
  await falla(P.firmar(t, datosFirma(codigo, { acepta: false }), O), /aceptas/);
  await falla(P.firmar(t, datosFirma(codigo, { firma: '' }), O), /firma/);
  await falla(P.firmar(t, datosFirma(codigo, { rut: '12.345.678-5' }), O), /RUT/, 409);
  await falla(P.firmar(t, datosFirma(codigo === '000000' ? '000001' : '000000'), O), /Te quedan 4/, 409);
  const [r1, r2] = await Promise.allSettled([P.firmar(t, datosFirma(codigo), O), P.firmar(t, datosFirma(codigo), O)]);
  assert.equal([r1, r2].filter((r) => r.status === 'fulfilled').length, 1);
  const x = await doc(d.id); assert.equal(x.estado, 'firmado'); assert.equal(x.sha256_final.length, 64);
  const copia = correos.at(-1); assert.match(copia.subject, /firmado/); assert.equal(copia.attachments[0].content.subarray(0, 5).toString(), '%PDF-');
  assert.match((await P.pdf(t)).nombre, /firmado/);
  const h = await S.ver(ORG, d.id); assert.deepEqual(['firmado', 'visto', 'enviado'].filter((a) => !h.eventos.some((y) => y.accion === a)), []);
  assert.equal(h.eventos.find((y) => y.accion === 'firmado').ip, '10.0.0.1');
  // Nadie lo cambia, ni desde el código.
  await assert.rejects(pg.sql(`UPDATE firma_documento SET estado='anulado' WHERE id=$1`, [d.id]), /firmado/);
  await assert.rejects(pg.sql('DELETE FROM firma_archivo WHERE documento_id=$1', [d.id]), /no se modifican/);
  await falla(S.anular(ORG, d.id, U), /firmado no se anula/, 409);
  await falla(P.pedirCodigo(t, O), /ya está firmado/, 409);
});

test('cinco códigos malos lo bloquean, aunque el sexto sea el bueno', async () => {
  const d = await enviado(); const t = await tokenDe(d.id); await P.pedirCodigo(t, O); const bueno = codigoDelCorreo(); const malo = bueno === '000000' ? '000001' : '000000';
  for (let i = 0; i < 5; i++) await falla(P.firmar(t, datosFirma(malo), O), /código/, 409);
  await falla(P.firmar(t, datosFirma(bueno), O), /Demasiados/, 409);
  await envejecerCodigo(d.id); await P.pedirCodigo(t, O);
  assert.equal((await P.firmar(t, datosFirma(codigoDelCorreo()), O)).estado, 'firmado');
});

test('si falla el correo de la copia, la firma igual vale', async () => {
  const d = await enviado(); const t = await tokenDe(d.id); await P.pedirCodigo(t, O); const c = codigoDelCorreo();
  fallaCorreo = true; const r = await P.firmar(t, datosFirma(c), O); fallaCorreo = false;
  assert.equal(r.copia, false); assert.equal((await doc(d.id)).estado, 'firmado');
});

test('enlaces: alterado, revocado y vencido no sirven', async () => {
  const d = await enviado(); const t = await tokenDe(d.id);
  await falla(P.ver(`${t.slice(0, -1)}${t.at(-1) === 'A' ? 'B' : 'A'}`, O), /no sirve/, 404);
  await falla(P.ver('cualquier-cosa', O), /no sirve/, 404);
  await S.revocar(ORG, d.id, U); await falla(P.ver(t, O), /no sirve/, 404);
  await S.enviar(ORG, d.id, U); const nuevo = await tokenDe(d.id); assert.notEqual(nuevo, t);
  await pg.sql(`UPDATE firma_documento SET enlace_vence_at = now() - interval '1 day' WHERE id=$1`, [d.id]);
  const w = await P.ver(nuevo, O); assert.equal(w.estado, 'vencido'); assert.deepEqual(w.bloques, []); await falla(P.pdf(nuevo), /no sirve/, 404); await falla(P.pedirCodigo(nuevo, O), /venció/, 410);
});

test('observar, corregir los datos y hacer otro; rechazar también lo cierra', async () => {
  const e = await cliente(); const d = await enviado(e); const t = await tokenDe(d.id);
  await falla(P.responder(t, { tipo: 'firmado', texto: 'xxxxxx' }, O), /no válida/);
  await P.responder(t, { tipo: 'observado', texto: 'La dirección cambió' }, O);
  assert.equal((await S.listar(ORG)).items.find((i) => i.empresaId === e).estado, 'observado');
  await falla(P.pedirCodigo(t, O), /ya no se puede/, 409);
  await S.completarDatos(ORG, e, { domicilio: 'Calle Dos 456', correo: 'nueva@ejemplo.cl' });
  const [f] = await pg.sql('SELECT email_corporativo c FROM empresa WHERE id=$1', [e]); assert.match(f.c, /^nueva@ejemplo\.cl, rosa\d+@ejemplo\.cl, otro@ejemplo\.cl$/);
  const d2 = await S.generar(ORG, e, U, { reemplazar: true }); assert.equal((await doc(d.id)).estado, 'anulado');
  assert.equal((await S.ver(ORG, d2.id)).domicilio, 'Calle Dos 456'); assert.equal((await S.ver(ORG, d2.id)).otros.length, 1);
  await S.aprobar(ORG, d2.id, U); await S.enviar(ORG, d2.id, U); await P.responder(await tokenDe(d2.id), { tipo: 'rechazado', texto: 'No voy a seguir' }, O);
  assert.equal((await doc(d2.id)).estado, 'rechazado');
});

test('subir firmado a mano: por validar, devolver y aceptar', async () => {
  const d = await enviado(); const t = await tokenDe(d.id);
  await falla(P.subir(t, 'data:application/pdf;base64,aG9sYQ==', O), /PDF/);
  await falla(P.subir(t, (await P.pdf(t)).contenido.toString('base64'), O), /sin firmar/);
  await P.subir(t, PDF, O); assert.equal((await doc(d.id)).estado, 'por_validar');
  await falla(S.validarManual(ORG, d.id, U, { aceptar: false }), /corregir/);
  await S.validarManual(ORG, d.id, U, { aceptar: false, motivo: 'Falta una hoja' });
  assert.equal((await P.ver(t, O)).observacion, 'Falta una hoja');
  await P.subir(t, PDF, O); await S.validarManual(ORG, d.id, U, { aceptar: true });
  const x = await doc(d.id); assert.equal(x.estado, 'firmado'); assert.equal(x.firma_manual, true);
});

test('cargar uno que ya estaba firmado; cambio de plan pide otro y conserva el anterior', async () => {
  const e = await cliente();
  await falla(S.cargarFirmado(ORG, e, U, { archivo: PDF, fecha: '2099-01-01' }), /fecha/);
  const d = await S.cargarFirmado(ORG, e, U, { archivo: PDF, fecha: '2026-11-10' });
  let i = (await S.listar(ORG)).items.find((x) => x.empresaId === e); assert.equal(i.estado, 'firmado'); assert.equal(i.cambioPlan, false);
  await falla(S.generar(ORG, e, U), /Ya tiene firmado/, 409);
  await pg.sql('UPDATE empresa_plan SET fecha_termino = CURRENT_DATE WHERE empresa_id=$1', [e]); await pg.sql('INSERT INTO empresa_plan (empresa_id, plan_id, principal) VALUES ($1,$2,true)', [e, planCaro]);
  i = (await S.listar(ORG)).items.find((x) => x.empresaId === e); assert.equal(i.cambioPlan, true);
  const b = await S.guardarPlantilla(ORG, { planId: planCaro, titulo: 'Contrato', cuerpo: TEXTO, precioBase: 50000 }, U); await S.aprobarPlantilla(ORG, b.id, U);
  const d2 = await S.generar(ORG, e, U); assert.equal(d2.motivo, 'cambio_plan'); assert.equal((await doc(d.id)).estado, 'firmado');
});

test('una prueba va a mi correo, queda marcada, y un borrador que cambia no altera lo ya mostrado', async () => {
  const b = await S.guardarPlantilla(ORG, { planId: plan, titulo: 'Contrato v2', cuerpo: `${TEXTO}\n\nTexto nuevo.`, precioBase: 30000 }, U); assert.equal(b.version, 2);
  const e = await cliente({ completo: false }); const antes = (await S.listar(ORG)).resumen.total;
  const d = await S.generar(ORG, e, U, { prueba: true, correoPrueba: 'yo@ejemplo.cl' }); await S.enviar(ORG, d.id, U);
  assert.equal(correos.at(-1).to, 'yo@ejemplo.cl'); assert.match(correos.at(-1).subject, /^\[PRUEBA\]/);
  await S.guardarPlantilla(ORG, { planId: plan, titulo: 'Contrato v2', cuerpo: `${TEXTO}\n\nOtro texto.`, precioBase: 30000 }, U);
  const t = await tokenDe(d.id); await P.pedirCodigo(t, O); await P.firmar(t, datosFirma(codigoDelCorreo()), O);
  const r = await S.listar(ORG); assert.equal(r.resumen.total, antes); assert.equal(r.items.find((i) => i.empresaId === e).estado, 'datos_pendientes');
});

test('recordatorios: apagados no hacen nada; encendidos 3, 7 y 15, y al día 30 una alerta', async () => {
  await pg.sql(`UPDATE firma_documento SET estado='anulado' WHERE estado IN ('enviado','visto')`);
  const d = await enviado(); const dia = (k) => pg.sql(`UPDATE firma_documento SET enviado_at = now() - make_interval(days => $2), recordatorio_at = NULL WHERE id=$1`, [d.id, k]);
  await dia(4); assert.equal((await A.pasadaRecordatorios(ORG)).recordados, 0);
  await S.guardarConfig(ORG, { recordatoriosActivos: true, vigenciaDias: 60 }, U);
  const avisos = []; const avisar = async (_q, x) => { avisos.push(x); };
  assert.equal((await A.pasadaRecordatorios(ORG, { avisar })).recordados, 1); assert.match(correos.at(-1).subject, /^Recordatorio/);
  assert.equal((await A.pasadaRecordatorios(ORG, { avisar })).recordados, 0); // el mismo día, uno solo
  await dia(5); assert.equal((await A.pasadaRecordatorios(ORG, { avisar })).recordados, 0);
  await dia(20); assert.equal((await A.pasadaRecordatorios(ORG, { avisar })).recordados, 1);
  await dia(31); const r = await A.pasadaRecordatorios(ORG, { avisar }); assert.equal(r.alertas.length, 1); assert.equal(avisos.length, 1);
  assert.equal((await A.pasadaRecordatorios(ORG, { avisar })).alertas.length, 0);
});

test('automático: solo planes asignados desde que se encendió, y queda por revisar', async () => {
  const viejo = await cliente(); await S.guardarConfig(ORG, { automatico: true }, U);
  await new Promise((ok) => setTimeout(ok, 20));
  const nuevo = await cliente(); const corto = await cliente({ completo: false }); const antes = correos.length;
  const r = await A.pasadaGeneracion(ORG, { avisar: async () => {} }); assert.equal(r.generados.length, 1); assert.equal(r.incompletos.length, 1);
  const i = Object.fromEntries((await S.listar(ORG)).items.map((x) => [x.empresaId, x.estado]));
  assert.equal(i[nuevo], 'por_revisar'); assert.equal(i[viejo], 'sin_contrato'); assert.equal(i[corto], 'datos_pendientes');
  assert.equal(correos.length, antes); assert.equal((await A.pasadaGeneracion(ORG, { avisar: async () => {} })).generados.length, 0);
});

test('mismos datos, mismo archivo: la huella es repetible', async () => {
  const x = { titulo: 'Contrato', cuerpo: TEXTO, precioBase: 30000 }; const [a, b] = await Promise.all([S.vistaPlantilla(ORG, x), S.vistaPlantilla(ORG, x)]);
  assert.equal(a.sha256, b.sha256);
});

test('la vuelta atrás se niega si hay contratos firmados', async () => {
  await assert.rejects(pg.db.exec(readFileSync(new URL('../../src/DatabaseThings/migrations/ROLLBACK_2026-12-24_contratos_firma.sql', import.meta.url), 'utf8')));
  await pg.db.exec('ROLLBACK').catch(() => {}); assert.ok((await pg.sql('SELECT count(*)::int n FROM firma_documento'))[0].n > 5);
});
