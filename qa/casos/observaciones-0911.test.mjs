// ============================================================================
// TICKET «OBSERVACIONES 09-11» · Víctor, vía Felipe · 10-11-2026
// ----------------------------------------------------------------------------
// 1. Correo al cliente al marcar pagada        → utils/avisoPagoCliente.js
// 2. Pago por monto menor al de la factura      → lib/pagoDeCobro.decidirPagoManual
// 3. Cartola atrasada («solo depósitos de mayo») → candidatosDeCobro.cartolaHasta
// 4. Cliente: agendar/entrar a reuniones, correos y gastos menores
//                                               → controllers/portalAgenda, utils/avisoReunionCliente,
//                                                 lib/gastosMenores, RUTAS_DEL_CLIENTE
//
// Parte 1 · lógica pura: siempre.
// Parte 2 · contra la base, en UNA transacción que se deshace (qa/ovArnes.mjs).
//           El correo va APAGADO: se borran las variables del proveedor antes de
//           importar, y donde se quiere ver el correo se pasa un `enviar` falso.
//           Nada sale a internet ni queda en la base.
//
// P = caso a favor · C = caso en contra
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import 'dotenv/config';
import { utils, write } from 'xlsx';

// CORREO APAGADO ANTES de importar nada que pueda mandar.
// En VACÍO, no borradas: varios robots del facturador (factura_masiva.mjs, que
// importa cobros.controllers) llaman `dotenv.config()` al cargarse, y eso
// REPONE las claves borradas. Una clave vacía dotenv no la pisa, y vacía no
// cuenta como configurada. Pasó en la primera corrida (10-11-2026): salieron
// intentos reales por SMTP. Y AVISOS_EMAIL=off apaga los avisos de la campana.
for (const k of ['RESEND_API_KEY', 'GMAIL_CLIENT_ID', 'GMAIL_CLIENT_SECRET', 'GMAIL_REFRESH_TOKEN',
  'GMAIL_EMAIL_Masivo', 'GMAIL_PASSWORD_Masivo', 'GMAIL_EMAIL_PRINCIPAL', 'GMAIL_PASSWORD_PRINCIPAL']) process.env[k] = '';
process.env.AVISOS_EMAIL = 'off';

const { decidirPagoManual } = await import('../../src/lib/pagoDeCobro.js');
const { correoPagoRegistrado, correosDeTexto } = await import('../../src/utils/avisoPagoCliente.js');
const { montoDeCelda, fechaDeCelda, leerGastos, bytesDelFormato, COLUMNAS_GASTOS } = await import('../../src/lib/gastosMenores.js');
const { problemaDeHorario, textoTicketGastos } = await import('../../src/controllers/portalAgenda.controllers.js');
const { correoReunionCliente } = await import('../../src/utils/avisoReunionCliente.js');
const { correoCorreccionPago } = await import('../../src/utils/avisoPagoCliente.js');
const { tipoDeRespaldo, huellaDeGastos } = await import('../../src/controllers/portalAgenda.controllers.js');
const { leerPlanillaAislada, pareceXlsx } = await import('../../src/utils/leerPlanillaAislada.js');
const { conceptoDeCelda, cuentaPropuesta, rutDeCelda, asientosDeGastos, CUENTA_SIN_RESPALDO } = await import('../../src/lib/gastosMenores.js');
const { correoRechazoGastos } = await import('../../src/controllers/gastosMenores.controllers.js');
const { clientePuedeEntrar } = await import('../../src/middleware/auth.js');
// Si algo volviera a encender el correo, la suite se corta acá y no manda nada.
await import('../../src/controllers/cobros.controllers.js');
const { correoConfigurado } = await import('../../src/utils/mailer.js');
if (correoConfigurado()) throw new Error('El correo quedó encendido: la suite no corre para no mandar correos reales.');

// Filas cortas [fecha, concepto, detalle, monto, doc, respaldo] → formato del 10-11
// [fecha, proveedor, rut, concepto, detalle, monto, doc, respaldo]. Las de 8 pasan tal cual.
const aNuevo = (f) => (f.length === 8 ? f : [f[0], f.every((x) => x === '') ? '' : 'Proveedor QA', '', f[1], f[2], f[3], f[4], f[5]]);
const planilla = (filas) => {
  const wb = utils.book_new();
  utils.book_append_sheet(wb, utils.aoa_to_sheet([COLUMNAS_GASTOS, ...filas.map(aNuevo)]), 'Gastos');
  return write(wb, { type: 'buffer', bookType: 'xlsx' });
};
const UUID = '0b1c2d3e-4f50-4a61-8b72-9c8d7e6f5a4b';

// ---------------------------------------------------------------------------
// Parte 1 · lógica pura
// ---------------------------------------------------------------------------
describe('2 · Monto menor al marcar pagada (decidirPagoManual)', () => {
  test('P01 · vacío = paga todo lo que debe', () => assert.deepEqual(decidirPagoManual('', 59500), { tipo: 'total', monto: 59500 }));
  test('P02 · «59.500» son cincuenta y nueve mil quinientos: igual al saldo → pagada', () =>
    assert.deepEqual(decidirPagoManual('59.500', 59500), { tipo: 'total', monto: 59500 }));
  test('P03 · menor que el saldo → abono, con lo que falta', () =>
    assert.deepEqual(decidirPagoManual('$30.000', 59500), { tipo: 'abono', monto: 30000, falta: 29500 }));
  test('P04 · un peso de diferencia por redondeo cuenta como pagada', () =>
    assert.equal(decidirPagoManual('59499', 59500).tipo, 'total'));
  test('C01 · negativo se rechaza (no se limpia a positivo)', () => assert.equal(decidirPagoManual('-5000', 59500).tipo, 'error'));
  test('C02 · cero se rechaza', () => assert.equal(decidirPagoManual('0', 59500).tipo, 'error'));
  test('C03 · más que el saldo se rechaza y dice adónde ir', () => {
    const d = decidirPagoManual('70.000', 59500);
    assert.equal(d.tipo, 'error');
    assert.match(d.mensaje, /saldo a favor/);
  });
});

describe('1 · Correo «su pago quedó registrado»', () => {
  test('P05 · pago total: folio, monto, medio y «Pagada»', () => {
    const { asunto, cuerpo } = correoPagoRegistrado({ razonSocial: 'ACME SPA', folio: '1591', periodo: '2026-10', monto: 59500, fecha: '2026-11-10', medio: 'transferencia', falta: 0 });
    assert.match(asunto, /Pago registrado · Factura N° 1591 – ACME SPA/);
    assert.match(cuerpo, /\$59\.500/);
    assert.match(cuerpo, /Transferencia/);
    assert.match(cuerpo, /pagada por completo/);
    assert.match(cuerpo, /10 de noviembre de 2026/);
  });
  test('P06 · abono: dice que es abono y cuánto queda', () => {
    const { cuerpo } = correoPagoRegistrado({ razonSocial: 'ACME SPA', folio: '1591', monto: 30000, falta: 29500 });
    assert.match(cuerpo, /abono/);
    assert.match(cuerpo, /Saldo pendiente/);
    assert.match(cuerpo, /\$29\.500/);
    assert.doesNotMatch(cuerpo, /pagada por completo/);
  });
  test('C04 · la razón social no inyecta HTML', () => {
    const { cuerpo } = correoPagoRegistrado({ razonSocial: '<script>x</script> SPA', folio: '1', monto: 1, falta: 0 });
    assert.doesNotMatch(cuerpo, /<script>/);
  });
  test('P07 · varias direcciones en la ficha, sin repetir ni inválidas', () =>
    assert.deepEqual(correosDeTexto('A@x.cl; b@y.cl, a@x.cl  malo@  '), ['a@x.cl', 'b@y.cl']));
});

describe('4 · Gastos menores: el formato y su lectura', () => {
  test('P08 · montos chilenos', () => {
    assert.equal(montoDeCelda('$ 12.500'), 12500);
    assert.equal(montoDeCelda('12.500,50'), 12501);
    assert.equal(montoDeCelda(2400), 2400);
  });
  test('C05 · montos inválidos', () => {
    assert.equal(montoDeCelda('-500'), null);
    assert.equal(montoDeCelda(''), null);
    assert.equal(montoDeCelda(0), null);
  });
  test('P09 · fechas: texto dd-mm-aaaa, ISO y Date de Excel', () => {
    assert.equal(fechaDeCelda('05-11-2026'), '2026-11-05');
    assert.equal(fechaDeCelda('2026-11-05'), '2026-11-05');
    assert.equal(fechaDeCelda(new Date(2026, 10, 5)), '2026-11-05');
  });
  test('C06 · una fecha que no existe no pasa', () => assert.equal(fechaDeCelda('31-02-2026'), null));
  test('C07 · el formato tal cual se descarga no se acepta: las filas de ejemplo hay que borrarlas', () => {
    const r = leerGastos(bytesDelFormato(), { hoy: '2026-11-10' });
    assert.equal(r.gastos.length, 0);
    assert.equal(r.errores.length, 2);
    assert.match(r.errores[0].motivo, /ejemplo/);
  });
  test('P10 · planilla buena: total, resumen por tipo y «sin respaldo» solo cuando lo dice', () => {
    const r = leerGastos(planilla([
      ['03-11-2026', 'carga bip', 'Bip', 5000, '', 'Comprobante digital'],
      ['04-11-2026', 'Estacionamiento', 'Mall', '2.400', '99', ''],
      ['05-11-2026', 'Estacionamiento', 'Centro', 1600, '', 'Sin respaldo'],
      ['', '', '', '', '', ''],
    ]), { hoy: '2026-11-10' });
    assert.equal(r.errores.length, 0);
    assert.equal(r.gastos.length, 3);
    assert.equal(r.total, 9000);
    assert.deepEqual(r.porConcepto.map((t) => [t.concepto, t.monto, t.cantidad]), [['Carga Bip o transporte público', 5000, 1], ['Estacionamiento', 4000, 2]]);
    assert.equal(r.sinRut, 3);
    assert.equal(r.sinRespaldo, 1);
  });
  test('C08 · fecha futura y monto faltante se informan por fila', () => {
    const r = leerGastos(planilla([['01-12-2026', 'Peaje o TAG', '', 1000, '', ''], ['01-11-2026', 'Peaje o TAG', '', '', '', '']]), { hoy: '2026-11-10' });
    assert.deepEqual(r.errores.map((e) => e.fila), [2, 3]);
    assert.match(r.errores[0].motivo, /futura/);
    assert.match(r.errores[1].motivo, /monto/);
  });
  test('C09 · columnas cambiadas: se pide descargar el formato de nuevo', () => {
    const wb = utils.book_new();
    utils.book_append_sheet(wb, utils.aoa_to_sheet([['Día', 'Plata'], ['01-11-2026', 100]]), 'Gastos');
    const r = leerGastos(write(wb, { type: 'buffer', bookType: 'xlsx' }), { hoy: '2026-11-10' });
    assert.match(r.errores[0].motivo, /descarga el formato/);
  });
  test('P11 · el ticket trae lo que el contador necesita', () => {
    const revision = leerGastos(planilla([['03-11-2026', 'Carga Bip', '', 5000, '', 'Sin respaldo']]), { hoy: '2026-11-10' });
    const t = textoTicketGastos({ empresa: 'ACME SPA', revision, archivo: 'gastos.xlsx', enviadoPor: 'Ana' });
    assert.match(t, /1 gasto por \$5\.000/);
    assert.match(t, /sin separar IVA/);
    assert.match(t, /1 gasto marcado «Sin respaldo»/);
    assert.match(t, /gastos\.xlsx/);
  });
});

describe('4 · Reuniones del cliente: horario, correos y permisos', () => {
  // Martes 17-11-2026, en hora de Chile (UTC-3 en noviembre).
  const AHORA = new Date('2026-11-16T12:00:00-03:00');
  test('P12 · martes 10:00 con días de aviso → se puede', () =>
    assert.equal(problemaDeHorario('2026-11-17T10:00:00-03:00', AHORA), null));
  test('C10 · sábado → no', () => assert.match(problemaDeHorario('2026-11-21T10:00:00-03:00', AHORA), /lunes a viernes/));
  test('C11 · 08:00 → fuera de horario', () => assert.match(problemaDeHorario('2026-11-17T08:00:00-03:00', AHORA), /horario/));
  test('P20 · horario de Víctor: 9:30 y 16:30 se puede; 9:00, 16:45 y 17:00 no (terminaría después de las 17:00)', () => {
    assert.equal(problemaDeHorario('2026-11-17T09:30:00-03:00', AHORA), null);
    assert.equal(problemaDeHorario('2026-11-17T16:30:00-03:00', AHORA), null);
    for (const h of ['09:00', '16:45', '17:00']) assert.match(problemaDeHorario(`2026-11-17T${h}:00-03:00`, AHORA), /9:30 a 17:00/, h);
  });
  test('C12 · en una hora → falta anticipación', () => assert.match(problemaDeHorario('2026-11-16T13:00:00-03:00', AHORA), /anticipación/));
  test('C13 · a 90 días → muy lejos', () => assert.match(problemaDeHorario('2027-02-16T10:00:00-03:00', AHORA), /60 días/));
  test('P13 · correo de agendada y del día: hora de Chile y cómo entrar', () => {
    const r = { nombre: 'Ana', iniciaAt: '2026-11-17T13:30:00Z', duracionMin: 30, conQuien: 'Matías', motivo: 'F29' };
    const a = correoReunionCliente('agendada', r);
    assert.match(a.asunto, /Reunión agendada/);
    assert.match(a.cuerpo, /10:30 h/);
    assert.match(a.cuerpo, /\/login/);
    assert.match(a.cuerpo, /Inicio → Reuniones/);
    const h = correoReunionCliente('hoy', r);
    assert.match(h.asunto, /hoy tienes reunión.*10:30 h/);
  });
  const pide = (method, url) => ({ method, originalUrl: url });
  test('P14 · el cliente puede ENTRAR y SALIR de una reunión', () => {
    assert.equal(clientePuedeEntrar(pide('POST', `/api/reuniones/${UUID}/entrar`)), true);
    assert.equal(clientePuedeEntrar(pide('POST', `/api/reuniones/${UUID}/salir`)), true);
  });
  test('C14 · pero no crear, terminar, cancelar, invitar ni listar las del equipo', () => {
    assert.equal(clientePuedeEntrar(pide('POST', '/api/reuniones')), false);
    assert.equal(clientePuedeEntrar(pide('GET', '/api/reuniones')), false);
    assert.equal(clientePuedeEntrar(pide('POST', `/api/reuniones/${UUID}/terminar`)), false);
    assert.equal(clientePuedeEntrar(pide('POST', `/api/reuniones/${UUID}/cancelar`)), false);
    assert.equal(clientePuedeEntrar(pide('POST', `/api/reuniones/${UUID}/participantes`)), false);
    assert.equal(clientePuedeEntrar(pide('GET', `/api/reuniones/${UUID}/entrar`)), false);
    assert.equal(clientePuedeEntrar(pide('POST', `/api/reuniones/${UUID}/entrar/../terminar`)), false);
  });
});

describe('Gastos menores según Víctor (10-11): proveedor, RUT, concepto → cuenta, asiento', () => {
  test('P21 · el concepto define la cuenta; sinónimos comunes se reconocen', () => {
    assert.equal(conceptoDeCelda('uber'), 'Taxi o app de transporte');
    assert.equal(conceptoDeCelda('Carga BIP'), 'Carga Bip o transporte público');
    assert.equal(conceptoDeCelda('bencina'), 'Combustible');
    assert.equal(conceptoDeCelda('algo raro'), 'Otro');
    assert.equal(cuentaPropuesta('Estacionamiento', 'Foto o boleta'), '4201-26');
    assert.equal(cuentaPropuesta('Artículos de oficina', ''), '4201-04');
    assert.equal(cuentaPropuesta('Otro', ''), '4201-08');
  });
  test('P22 · sin respaldo se propone a gastos rechazados, sea cual sea el concepto', () =>
    assert.equal(cuentaPropuesta('Colación', 'Sin respaldo'), CUENTA_SIN_RESPALDO));
  test('P23 · RUT: vacío se acepta, válido se limpia, mal escrito se rechaza', () => {
    assert.equal(rutDeCelda(''), '');
    assert.equal(rutDeCelda('61.219.000-3'), '61219000-3');
    assert.equal(rutDeCelda('61.219.000-4'), null);
  });
  test('C29 · sin proveedor o con RUT mal escrito: se dice la fila', () => {
    const r = leerGastos(planilla([
      ['03-11-2026', '', '', 'Estacionamiento', '', 2000, '', ''],
      ['03-11-2026', 'Copec', '76.123.456-1', 'Combustible', '', 30000, '', ''],
    ]), { hoy: '2026-11-10' });
    assert.deepEqual(r.errores.map((e) => e.fila), [2, 3]);
    assert.match(r.errores[0].motivo, /proveedor/);
    assert.match(r.errores[1].motivo, /RUT/);
  });
  test('P24 · cada gasto llega con proveedor, RUT y cuenta propuesta', () => {
    const r = leerGastos(planilla([['03-11-2026', 'Metro de Santiago', '61219000-3', 'Carga Bip o transporte público', 'Bip', 5000, '', 'Comprobante digital']]), { hoy: '2026-11-10' });
    assert.deepEqual([r.gastos[0].proveedor, r.gastos[0].rut, r.gastos[0].cuenta], ['Metro de Santiago', '61219000-3', '4201-26']);
  });
  test('P25 · asientos: uno por mes, cuadrados, gasto al debe con su RUT y la contrapartida al haber', () => {
    const a = asientosDeGastos([
      { fecha: '2026-10-30', monto: 1000, cuenta: '4201-26', rut: '61219000-3' },
      { fecha: '2026-11-02', monto: 2500, cuenta: '4201-04', rut: null },
      { fecha: '2026-11-05', monto: 500, cuenta: '4201-26', rut: null },
    ], '1101-01');
    assert.deepEqual(a.map((x) => [x.mes, x.fecha, x.total]), [['2026-10', '2026-10-30', 1000], ['2026-11', '2026-11-05', 3000]]);
    for (const x of a) {
      assert.equal(x.lineas.reduce((s, l) => s + l.debe, 0), x.lineas.reduce((s, l) => s + l.haber, 0));
      assert.deepEqual(x.lineas.at(-1), { cuenta: '1101-01', rut: null, debe: 0, haber: x.total });
    }
    assert.equal(a[0].lineas[0].rut, '61219000-3');
  });
  test('C30 · sin contrapartida válida no se arma el asiento', () =>
    assert.throws(() => asientosDeGastos([{ fecha: '2026-11-01', monto: 1, cuenta: '4201-08' }], '1102-01'), /con qué se pagaron/));
  test('P26 · el correo de rechazo lleva el motivo, sin inyectar HTML', () => {
    const { asunto, cuerpo } = correoRechazoGastos({ razonSocial: 'ACME SPA', archivo: 'g.xlsx', motivo: 'Falta el RUT <b>de la fila 3</b>' });
    assert.match(asunto, /necesita una corrección – ACME SPA/);
    assert.match(cuerpo, /Falta el RUT &lt;b&gt;de la fila 3/);
  });
});

describe('Riesgos y huecos (10-11): lectura aislada, respaldos, duplicados, corrección', () => {
  test('P15 · la planilla se lee en el hilo aislado y vuelve igual que leída directo', async () => {
    const buf = planilla([['03-11-2026', 'Carga Bip', 'x', 5000, '', '']]);
    assert.equal(pareceXlsx(buf), true);
    const r = await leerPlanillaAislada(buf, { hoy: '2026-11-10' });
    assert.deepEqual([r.gastos.length, r.total], [1, 5000]);
  });
  test('C21 · algo que no es un .xlsx no tiene la firma de un ZIP', () => {
    assert.equal(pareceXlsx(Buffer.from('MZ\x90\x00 esto es un exe')), false);
    assert.equal(pareceXlsx(Buffer.from('Fecha;Monto\n01-11;100')), false);
  });
  test('C22 · un archivo que revienta al leerse se rechaza sin tumbar el proceso', async () => {
    await assert.rejects(leerPlanillaAislada(Buffer.from([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4, 5, 6, 7, 8]), { hoy: '2026-11-10' }));
  });
  test('P16 · el tipo de la foto o PDF sale de sus primeros bytes', () => {
    assert.equal(tipoDeRespaldo(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0])), 'image/jpeg');
    assert.equal(tipoDeRespaldo(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0])), 'image/png');
    assert.equal(tipoDeRespaldo(Buffer.from('%PDF-1.7 ...')), 'application/pdf');
    assert.equal(tipoDeRespaldo(Buffer.from('RIFF\x00\x00\x00\x00WEBPVP8 ')), 'image/webp');
  });
  test('C23 · un ejecutable con nombre .jpg no pasa', () => assert.equal(tipoDeRespaldo(Buffer.from('MZ\x90\x00\x03\x00')), null));
  test('P17 · la huella no depende del orden de las filas ni del archivo', () => {
    const g1 = [{ fecha: '2026-11-01', tipo: 'Carga Bip', monto: 5000, documento: '' }, { fecha: '2026-11-02', tipo: 'Peaje o TAG', monto: 900, documento: '1' }];
    assert.equal(huellaDeGastos(g1), huellaDeGastos([...g1].reverse()));
    assert.notEqual(huellaDeGastos(g1), huellaDeGastos([{ ...g1[0], monto: 5001 }, g1[1]]));
  });
  test('P18 · la corrección dice que fue un error y el saldo, sin el motivo interno', () => {
    const { asunto, cuerpo } = correoCorreccionPago({ razonSocial: 'ACME SPA', folio: '1591', falta: 59500 });
    assert.match(asunto, /Corrección: Factura N° 1591 – ACME SPA/);
    assert.match(cuerpo, /por error/);
    assert.match(cuerpo, /\$59\.500/);
    assert.match(cuerpo, /comprobante/);
  });
  test('P19 · correos de reunión cambiada y cancelada', () => {
    const r = { iniciaAt: '2026-11-17T13:30:00Z', duracionMin: 30 };
    assert.match(correoReunionCliente('cambiada', r).asunto, /Cambió la hora/);
    const c = correoReunionCliente('cancelada', r);
    assert.match(c.asunto, /Se canceló/);
    assert.doesNotMatch(c.cuerpo, /presiona <strong>Entrar<\/strong>/);
  });
});

// ---------------------------------------------------------------------------
// Parte 2 · contra la base (transacción que se deshace)
// ---------------------------------------------------------------------------
const { pool } = await import('../../src/database/db.js');
const { rows: [mig] } = await pool.query(
  `SELECT 1 FROM information_schema.columns WHERE table_name = 'empresa' AND column_name = 'es_prueba'`).catch(() => ({ rows: [] }));
if (!mig) await pool.end().catch(() => {});

describe('Contra la base (transacción que se deshace)', { skip: mig ? false : 'falta la migración 2026-10-23_pagos_prueba_prospectos.sql' }, () => {
  let t; let org; let empresaId; let adminId; let clienteId; let cobroId; let req; let reqCliente;
  const enviados = [];
  const enviarFalso = async (m) => { enviados.push(m); return true; };
  const respuesta = () => { const r = { code: 200, status(c) { r.code = c; return r; }, json(j) { r.body = j; return r; } }; return r; };

  before(async () => {
    const { abrirTransaccion, orgVyO } = await import('../ovArnes.mjs');
    const { encrypt, generateHash } = await import('../../src/utils/crypto.js');
    t = await abrirTransaccion();
    org = await orgVyO(t.q);
    ({ rows: [{ id: adminId }] } = await t.q(
      `SELECT id FROM usuario WHERE rol = 'Administrador' AND activo AND organizacion_id = $1 ORDER BY created_at LIMIT 1`, [org]));
    ({ rows: [{ id: empresaId }] } = await t.q(
      `INSERT INTO empresa (razon_social, organizacion_id, activo, en_cartera, email_corporativo, responsable_id)
       VALUES ('QA OBSERVACIONES SPA', $1, true, true, 'cliente.qa@example.com', $2) RETURNING id`, [org, adminId]));
    ({ rows: [{ id: clienteId }] } = await t.q(
      `INSERT INTO usuario (nombre, rol, activo, organizacion_id, clave, email_encrypted, email_hash, rut_encrypted, rut_hash)
       VALUES ('QA Cliente', 'Cliente', true, $1, 'x', $2, $3, $4, $5) RETURNING id`,
      [org, encrypt('cuenta.qa@example.com'), generateHash(`qa-${Date.now()}@example.com`), encrypt('11111111-1'), generateHash(`qa-rut-${Date.now()}`)]));
    await t.q(`INSERT INTO audita (usuario_id, empresa_id) VALUES ($1, $2)`, [clienteId, empresaId]);
    ({ rows: [{ id: cobroId }] } = await t.q(
      `INSERT INTO cobro_mensual (organizacion_id, empresa_id, periodo, monto_esperado, monto_facturado, folio, tipo_dte, estado, fecha_emision)
       VALUES ($1, $2, '2026-10-01', 50000, 50000, '999101', '33', 'PENDIENTE_PAGO', now()) RETURNING id`, [org, empresaId]));
    req = { user: { usuarioId: adminId, nombre: 'QA Admin', rol: 'Administrador', organizacionId: org }, params: {}, body: {}, headers: {}, header: () => null, ip: '127.0.0.1' };
    reqCliente = { user: { usuarioId: clienteId, nombre: 'QA Cliente', rol: 'Cliente', organizacionId: org }, params: {}, body: {}, headers: {}, header: () => null, ip: '127.0.0.1' };
  });
  after(async () => { await t?.cerrar(); });

  test('B01 P · abono desde «Pagos» con avisar: queda el abono, la factura sigue pendiente y el aviso se informa (correo apagado)', async () => {
    const { registrarAbono } = await import('../../src/controllers/cobros.controllers.js');
    const res = respuesta();
    await registrarAbono({ ...req, params: { id: cobroId }, body: { monto: '20.000', medioPago: 'efectivo', avisarCliente: true } }, res);
    assert.equal(res.body.success, true, JSON.stringify(res.body));
    assert.equal(res.body.estado, 'PENDIENTE_PAGO');
    assert.equal(res.body.saldo.falta, 59500 - 20000);
    assert.equal(res.body.aviso.enviado, false, 'sin proveedor no sale');
    assert.match(res.body.aviso.motivo, /proveedor/);
  });
  test('B02 C · sin la casilla no se intenta avisar', async () => {
    const { registrarAbono } = await import('../../src/controllers/cobros.controllers.js');
    const res = respuesta();
    await registrarAbono({ ...req, params: { id: cobroId }, body: { monto: '1000', medioPago: 'efectivo' } }, res);
    assert.equal(res.body.success, true);
    assert.equal(res.body.aviso, null);
  });
  test('B03 P · el aviso sale al correo de la ficha, con el saldo, y queda en la gestión de cobranza', async () => {
    const { avisarPagoAlCliente } = await import('../../src/utils/avisoPagoCliente.js');
    enviados.length = 0;
    const r = await avisarPagoAlCliente({ usuario: req.user, cobroId, monto: 20000, fecha: '2026-11-10', medio: 'efectivo', enviar: enviarFalso });
    assert.deepEqual(r, { enviado: true, para: 'cliente.qa@example.com' });
    assert.equal(enviados.length, 1);
    assert.equal(enviados[0].to, 'cliente.qa@example.com');
    assert.match(enviados[0].html, /Saldo pendiente/);
    assert.match(enviados[0].html, /\$38\.500/);   // 59.500 − 20.000 − 1.000
    const { rows } = await t.q(`SELECT texto FROM cobro_gestion WHERE cobro_id = $1 AND tipo = 'correo'`, [cobroId]);
    assert.equal(rows.length, 1);
    assert.match(rows[0].texto, /Aviso automático de pago registrado/);
    const { rows: env } = await t.q(`SELECT estado FROM correo_envio WHERE empresa_id = $1`, [empresaId]);
    assert.ok(env.some((e) => e.estado === 'enviado'), 'queda en «Enviados»');
  });
  test('B04 P · marcar pagada a mano devuelve el monto pagado (para el aviso)', async () => {
    const pf = await import('../../src/services/flow/pagosFlow.js');
    const r = await pf.pagarCobro({ organizacionId: org, usuario: { id: adminId, nombre: 'QA' }, cobroId, medio: 'transferencia', fecha: '2026-11-10' });
    assert.equal(r.monto, 38500);
  });
  test('C15 · cobro de prueba o empresa sin correo: no se manda', async () => {
    const { avisarPagoAlCliente } = await import('../../src/utils/avisoPagoCliente.js');
    const { rows: [{ id: prueba }] } = await t.q(
      `INSERT INTO cobro_mensual (organizacion_id, empresa_id, periodo, monto_esperado, monto_facturado, folio, tipo_dte, estado, fecha_emision, es_prueba)
       VALUES ($1, $2, '2026-09-01', 1000, 1000, '999102', '33', 'PENDIENTE_PAGO', now(), true) RETURNING id`, [org, empresaId]);
    enviados.length = 0;
    assert.match((await avisarPagoAlCliente({ usuario: req.user, cobroId: prueba, monto: 1, enviar: enviarFalso })).motivo, /prueba/);
    const { rows: [{ id: sinCorreo }] } = await t.q(
      `INSERT INTO empresa (razon_social, organizacion_id, activo, en_cartera) VALUES ('QA SIN CORREO SPA', $1, true, true) RETURNING id`, [org]);
    const { rows: [{ id: c2 }] } = await t.q(
      `INSERT INTO cobro_mensual (organizacion_id, empresa_id, periodo, monto_esperado, monto_facturado, folio, tipo_dte, estado, fecha_emision)
       VALUES ($1, $2, '2026-09-01', 1000, 1000, '999103', '33', 'PENDIENTE_PAGO', now()) RETURNING id`, [org, sinCorreo]);
    assert.match((await avisarPagoAlCliente({ usuario: req.user, cobroId: c2, monto: 1, enviar: enviarFalso })).motivo, /no tiene correo/);
    assert.equal(enviados.length, 0);
  });
  test('B05 P · la cartola dice hasta dónde llega', async () => {
    const pf = await import('../../src/services/flow/pagosFlow.js');
    const { rows: [{ id: otro }] } = await t.q(
      `INSERT INTO cobro_mensual (organizacion_id, empresa_id, periodo, monto_esperado, monto_facturado, folio, tipo_dte, estado, fecha_emision)
       VALUES ($1, $2, '2026-11-01', 1000, 1000, '999104', '33', 'PENDIENTE_PAGO', now()) RETURNING id`, [org, empresaId]);
    const r = await pf.candidatosDeCobro({ organizacionId: org, cobroId: otro });
    assert.match(String(r.cartolaHasta), /^\d{4}-\d{2}-\d{2}$/);
  });

  let reunionId;
  const proximoMartes = () => {
    const d = new Date(Date.now() + 3 * 864e5);
    while (new Intl.DateTimeFormat('en-US', { timeZone: 'America/Santiago', weekday: 'short' }).format(d) !== 'Tue') d.setTime(d.getTime() + 864e5);
    return d.toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
  };
  test('B06 P · el cliente agenda: queda con su responsable, convocada por él, y el cliente invitado', async () => {
    const { agendarReunionCliente } = await import('../../src/controllers/portalAgenda.controllers.js');
    const res = respuesta();
    await agendarReunionCliente({ ...reqCliente, params: { id: empresaId }, body: { iniciaAt: `${proximoMartes()}T10:00`, tema: 'Revisar el F29' } }, res);
    assert.equal(res.code, 201, JSON.stringify(res.body));
    reunionId = res.body.reunion.id;
    const { rows: [r] } = await t.q(`SELECT creado_por, empresa_id, estado FROM reunion WHERE id = $1`, [reunionId]);
    assert.deepEqual([r.creado_por, r.empresa_id, r.estado], [adminId, empresaId, 'agendada']);
    const { rows: ps } = await t.q(`SELECT usuario_id, rol FROM reunion_participante WHERE reunion_id = $1 ORDER BY rol`, [reunionId]);
    assert.deepEqual(ps.map((p) => [p.usuario_id, p.rol]), [[adminId, 'anfitrion'], [clienteId, 'invitado']]);
    assert.equal(res.body.aviso.enviado, false, 'correo apagado en la prueba');
  });
  test('C16 · el mismo horario con la misma persona ya está tomado', async () => {
    const { agendarReunionCliente } = await import('../../src/controllers/portalAgenda.controllers.js');
    const res = respuesta();
    await agendarReunionCliente({ ...reqCliente, params: { id: empresaId }, body: { iniciaAt: `${proximoMartes()}T10:00`, tema: 'Otra cosa' } }, res);
    assert.equal(res.code, 409);
  });
  test('C17 · no puede agendar para una empresa que no es suya', async () => {
    const { agendarReunionCliente } = await import('../../src/controllers/portalAgenda.controllers.js');
    const { rows: [{ id: ajena }] } = await t.q(`INSERT INTO empresa (razon_social, organizacion_id, activo) VALUES ('QA AJENA SPA', $1, true) RETURNING id`, [org]);
    const res = respuesta();
    await agendarReunionCliente({ ...reqCliente, params: { id: ajena }, body: { iniciaAt: `${proximoMartes()}T11:00`, tema: 'Hola hola' } }, res);
    assert.equal(res.code, 404);
  });
  test('B07 P · la lista del cliente la trae, sin la sala ni las notas', async () => {
    const { listarReunionesCliente } = await import('../../src/controllers/portalAgenda.controllers.js');
    const res = respuesta();
    await listarReunionesCliente(reqCliente, res);
    const r = res.body.proximas.find((x) => x.id === reunionId);
    assert.ok(r, 'aparece en próximas');
    assert.equal(r.tema, 'Revisar el F29');
    assert.equal(r.conQuien != null, true);
    assert.equal('sala' in r || 'notas' in r, false);
  });
  test('B08 P · el cliente entra a SU reunión y no le viajan las notas', async () => {
    const { entrarReunion } = await import('../../src/controllers/reuniones.controllers.js');
    await t.q(`UPDATE reunion SET notas = 'nota interna' WHERE id = $1`, [reunionId]);
    const res = respuesta();
    await entrarReunion({ ...reqCliente, params: { id: reunionId } }, res);
    assert.equal(res.body.success, true, JSON.stringify(res.body));
    assert.ok(res.body.sala);
    assert.equal('notas' in res.body.reunion, false);
  });
  test('C18 · a una reunión donde no está invitado, no entra', async () => {
    const { entrarReunion } = await import('../../src/controllers/reuniones.controllers.js');
    const { rows: [{ id: otra }] } = await t.q(
      `INSERT INTO reunion (organizacion_id, titulo, sala, inicia_at, estado, creado_por) VALUES ($1, 'QA interna', 'vsv-qa-x', now() + interval '1 day', 'agendada', $2) RETURNING id`, [org, adminId]);
    const res = respuesta();
    await entrarReunion({ ...reqCliente, params: { id: otra } }, res);
    assert.equal(res.code, 404);
  });
  test('B09 P · recordatorio del día: avisa una vez y no repite', async (ctx) => {
    const { pasadaRecordatorioReuniones } = await import('../../src/utils/avisoReunionCliente.js');
    const enUnaHora = new Date(Date.now() + 3600e3);
    const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
    if (enUnaHora.toLocaleDateString('en-CA', { timeZone: 'America/Santiago' }) !== hoy) return ctx.skip('es casi medianoche en Chile');
    const { rows: [{ id: hoyId }] } = await t.q(
      `INSERT INTO reunion (organizacion_id, titulo, sala, inicia_at, estado, creado_por, empresa_id) VALUES ($1, 'QA hoy', 'vsv-qa-hoy', $2, 'agendada', $3, $4) RETURNING id`,
      [org, enUnaHora.toISOString(), adminId, empresaId]);
    await t.q(`INSERT INTO reunion_participante (reunion_id, usuario_id, rol) VALUES ($1, $2, 'anfitrion'), ($1, $3, 'invitado')`, [hoyId, adminId, clienteId]);
    enviados.length = 0;
    const p1 = await pasadaRecordatorioReuniones({ enviar: enviarFalso });
    assert.ok(p1.enviados >= 1, JSON.stringify(p1));
    assert.ok(enviados.some((m) => m.to === 'cuenta.qa@example.com' && /hoy tienes reunión/.test(m.subject)), 'va al correo de la cuenta del cliente');
    const antes = enviados.length;
    await pasadaRecordatorioReuniones({ enviar: enviarFalso });
    assert.equal(enviados.filter((m) => m.to === 'cuenta.qa@example.com').length, enviados.slice(0, antes).filter((m) => m.to === 'cuenta.qa@example.com').length, 'la segunda pasada no le repite');
  });
  test('B10 P · gastos menores: entra como ticket al responsable, con el archivo y el resumen', async () => {
    const { enviarGastosMenores } = await import('../../src/controllers/portalAgenda.controllers.js');
    const hoy = new Date().toLocaleDateString('es-CL', { timeZone: 'America/Santiago', day: '2-digit', month: '2-digit', year: 'numeric' }).replace(/\//g, '-');
    const b64 = planilla([[hoy, 'Carga Bip', 'Bip', 5000, '', 'Comprobante digital'], [hoy, 'Estacionamiento', 'x', 2400, '', 'Sin respaldo']]).toString('base64');
    const res = respuesta();
    await enviarGastosMenores({ ...reqCliente, params: { id: empresaId }, body: { nombre: 'gastos.xlsx', dataBase64: b64 } }, res);
    assert.equal(res.code, 201, JSON.stringify(res.body));
    assert.deepEqual([res.body.gastos, res.body.total, res.body.sinRespaldo], [2, 7400, 1]);
    const { rows: [tk] } = await t.q(`SELECT tipo, origen, responsable_id, empresa_id, descripcion FROM tarea WHERE id = $1`, [res.body.ticketId]);
    assert.deepEqual([tk.tipo, tk.origen, tk.responsable_id, tk.empresa_id], ['ticket', 'cliente', adminId, empresaId]);
    assert.match(tk.descripcion, /2 gastos por \$7\.400/);
    const { rows: adj } = await t.q(`SELECT nombre, tamano FROM tarea_adjunto WHERE tarea_id = $1`, [res.body.ticketId]);
    assert.equal(adj.length, 1);
    assert.equal(adj[0].nombre, 'gastos.xlsx');
  });
  test('C19 · planilla con errores: se dice qué fila y NO se crea ticket', async () => {
    const { enviarGastosMenores } = await import('../../src/controllers/portalAgenda.controllers.js');
    const { rows: [{ n: antes }] } = await t.q(`SELECT count(*)::int AS n FROM tarea WHERE empresa_id = $1`, [empresaId]);
    const res = respuesta();
    await enviarGastosMenores({ ...reqCliente, params: { id: empresaId }, body: { nombre: 'g.xlsx', dataBase64: bytesDelFormato().toString('base64') } }, res);
    assert.equal(res.code, 400);
    assert.equal(res.body.errores.length, 2);
    const { rows: [{ n: despues }] } = await t.q(`SELECT count(*)::int AS n FROM tarea WHERE empresa_id = $1`, [empresaId]);
    assert.equal(despues, antes);
  });
  test('C20 · un archivo que no es Excel se rechaza antes de leerlo', async () => {
    const { enviarGastosMenores } = await import('../../src/controllers/portalAgenda.controllers.js');
    const res = respuesta();
    await enviarGastosMenores({ ...reqCliente, params: { id: empresaId }, body: { nombre: 'virus.exe', dataBase64: 'AAAA' } }, res);
    assert.equal(res.code, 400);
  });
  test('B11 C · la misma planilla dos veces: la segunda se rechaza y no crea otro ticket', async () => {
    const { enviarGastosMenores } = await import('../../src/controllers/portalAgenda.controllers.js');
    const dia = new Date().toLocaleDateString('es-CL', { timeZone: 'America/Santiago', day: '2-digit', month: '2-digit', year: 'numeric' }).replace(/\//g, '-');
    const b64 = planilla([[dia, 'Colación', 'almuerzo cliente', 8900, '', 'Foto o boleta']]).toString('base64');
    const r1 = respuesta();
    await enviarGastosMenores({ ...reqCliente, params: { id: empresaId }, body: { nombre: 'a.xlsx', dataBase64: b64 } }, r1);
    assert.equal(r1.code, 201, JSON.stringify(r1.body));
    const r2 = respuesta();
    await enviarGastosMenores({ ...reqCliente, params: { id: empresaId }, body: { nombre: 'otro-nombre.xlsx', dataBase64: b64 } }, r2);
    assert.equal(r2.code, 409);
    assert.match(r2.body.message, /ya nos los enviaste/);
  });
  test('B12 P · con fotos y PDF de las boletas: quedan adjuntos al ticket con su tipo real', async () => {
    const { enviarGastosMenores } = await import('../../src/controllers/portalAgenda.controllers.js');
    const dia = new Date().toLocaleDateString('es-CL', { timeZone: 'America/Santiago', day: '2-digit', month: '2-digit', year: 'numeric' }).replace(/\//g, '-');
    const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]).toString('base64');
    const pdf = Buffer.from('%PDF-1.4 boleta').toString('base64');
    const res = respuesta();
    await enviarGastosMenores({ ...reqCliente, params: { id: empresaId }, body: {
      nombre: 'b.xlsx', dataBase64: planilla([[dia, 'Combustible', 'bencina', 20000, '', 'Foto o boleta']]).toString('base64'),
      respaldos: [{ nombre: 'boleta1.jpg', dataBase64: jpg }, { nombre: 'boleta2.pdf', dataBase64: pdf }] } }, res);
    assert.equal(res.code, 201, JSON.stringify(res.body));
    assert.equal(res.body.respaldos, 2);
    const { rows } = await t.q(`SELECT mime FROM tarea_adjunto WHERE tarea_id = $1 ORDER BY mime`, [res.body.ticketId]);
    assert.deepEqual(rows.map((x) => x.mime), ['application/pdf', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'image/jpeg']);
  });
  test('C24 · una «foto» que no es foto se rechaza y no se crea nada', async () => {
    const { enviarGastosMenores } = await import('../../src/controllers/portalAgenda.controllers.js');
    const dia = new Date().toLocaleDateString('es-CL', { timeZone: 'America/Santiago', day: '2-digit', month: '2-digit', year: 'numeric' }).replace(/\//g, '-');
    const res = respuesta();
    await enviarGastosMenores({ ...reqCliente, params: { id: empresaId }, body: {
      nombre: 'c.xlsx', dataBase64: planilla([[dia, 'Otro', 'x', 100, '', '']]).toString('base64'),
      respaldos: [{ nombre: 'foto.jpg', dataBase64: Buffer.from('MZ ejecutable').toString('base64') }] } }, res);
    assert.equal(res.code, 400);
    assert.match(res.body.message, /no es una foto/);
  });
  test('C25 · un .xls o un archivo sin firma de Excel se rechaza antes de leerlo', async () => {
    const { enviarGastosMenores } = await import('../../src/controllers/portalAgenda.controllers.js');
    const r1 = respuesta();
    await enviarGastosMenores({ ...reqCliente, params: { id: empresaId }, body: { nombre: 'viejo.xls', dataBase64: 'AAAA' } }, r1);
    assert.equal(r1.code, 400);
    const r2 = respuesta();
    await enviarGastosMenores({ ...reqCliente, params: { id: empresaId }, body: { nombre: 'falso.xlsx', dataBase64: Buffer.from('hola').toString('base64') } }, r2);
    assert.equal(r2.code, 400);
    assert.match(r2.body.message, /no es un Excel válido/);
  });
  test('B13 P · revertir un pago que se le avisó al cliente: se intenta la corrección, y sale una sola vez', async () => {
    const { cambiarEstadoCobro } = await import('../../src/controllers/cobros.controllers.js');
    const { avisarCorreccionPago } = await import('../../src/utils/avisoPagoCliente.js');
    // El cobro quedó PAGADA en B04 y al cliente se le avisó en B03.
    const res = respuesta();
    await cambiarEstadoCobro({ ...req, params: { id: cobroId }, body: { estado: 'PENDIENTE_PAGO', motivo: 'se marcó por error en la prueba' } }, res);
    assert.equal(res.body.success, true, JSON.stringify(res.body));
    assert.ok(res.body.correccion, 'se intentó corregir');
    assert.equal(res.body.correccion.enviado, false, 'correo apagado en la prueba');
    enviados.length = 0;
    const r = await avisarCorreccionPago({ usuario: req.user, cobroId, enviar: enviarFalso });
    assert.equal(r.enviado, true);
    assert.match(enviados[0].subject, /Corrección: Factura N° 999101/);
    assert.doesNotMatch(enviados[0].html, /se marcó por error en la prueba/, 'el motivo interno no viaja');
    assert.equal(await avisarCorreccionPago({ usuario: req.user, cobroId, enviar: enviarFalso }), null, 'ya corregido: no se repite');
  });
  test('C26 · revertir un pago que NUNCA se avisó no le escribe al cliente', async () => {
    const { cambiarEstadoCobro } = await import('../../src/controllers/cobros.controllers.js');
    const { rows: [{ id: otro }] } = await t.q(
      `INSERT INTO cobro_mensual (organizacion_id, empresa_id, periodo, monto_esperado, monto_facturado, folio, tipo_dte, estado, fecha_emision, fecha_pago)
       VALUES ($1, $2, '2026-06-01', 1000, 1000, '999105', '33', 'PAGADA', now(), now()) RETURNING id`, [org, empresaId]);
    const res = respuesta();
    await cambiarEstadoCobro({ ...req, params: { id: otro }, body: { estado: 'PENDIENTE_PAGO', motivo: 'prueba sin aviso' } }, res);
    assert.equal(res.body.correccion, null);
  });
  test('B14 P · el cliente cambia la hora de SU reunión y luego la cancela', async () => {
    const { reagendarReunionCliente, cancelarReunionCliente } = await import('../../src/controllers/portalAgenda.controllers.js');
    // En B08 el cliente ENTRÓ y la reunión quedó «en curso»: una en curso no se mueve (eso lo prueba C28).
    const r0 = respuesta();
    await reagendarReunionCliente({ ...reqCliente, params: { id: reunionId }, body: { iniciaAt: `${proximoMartes()}T16:30` } }, r0);
    assert.equal(r0.code, 409, 'C28 · en curso no se mueve');
    await t.q(`UPDATE reunion SET estado = 'agendada', iniciada_at = NULL WHERE id = $1`, [reunionId]);
    const r1 = respuesta();
    await reagendarReunionCliente({ ...reqCliente, params: { id: reunionId }, body: { iniciaAt: `${proximoMartes()}T16:30` } }, r1);
    assert.equal(r1.body?.success, true, JSON.stringify(r1.body));
    const { rows: [h] } = await t.q(`SELECT to_char(inicia_at AT TIME ZONE 'America/Santiago', 'HH24:MI') AS hora FROM reunion WHERE id = $1`, [reunionId]);
    assert.equal(h.hora, '16:30');
    const r2 = respuesta();
    await cancelarReunionCliente({ ...reqCliente, params: { id: reunionId } }, r2);
    assert.equal(r2.body?.success, true);
    const { rows: [e] } = await t.q(`SELECT estado FROM reunion WHERE id = $1`, [reunionId]);
    assert.equal(e.estado, 'cancelada');
    const r3 = respuesta();
    await cancelarReunionCliente({ ...reqCliente, params: { id: reunionId } }, r3);
    assert.equal(r3.code, 409, 'una cancelada no se vuelve a cancelar');
  });
  test('C27 · no puede mover ni cancelar una reunión donde no está', async () => {
    const { reagendarReunionCliente, cancelarReunionCliente } = await import('../../src/controllers/portalAgenda.controllers.js');
    const { rows: [{ id: ajena }] } = await t.q(
      `INSERT INTO reunion (organizacion_id, titulo, sala, inicia_at, estado, creado_por) VALUES ($1, 'QA ajena', 'vsv-qa-aj', now() + interval '3 days', 'agendada', $2) RETURNING id`, [org, adminId]);
    const r1 = respuesta(); await cancelarReunionCliente({ ...reqCliente, params: { id: ajena } }, r1);
    const r2 = respuesta(); await reagendarReunionCliente({ ...reqCliente, params: { id: ajena }, body: { iniciaAt: `${proximoMartes()}T12:00` } }, r2);
    assert.deepEqual([r1.code, r2.code], [404, 404]);
  });
  test('B15 P · el equipo invita la cuenta del cliente: no le llega el aviso interno, le va su correo', async () => {
    const { crearReunion } = await import('../../src/controllers/reuniones.controllers.js');
    const res = respuesta();
    await crearReunion({ ...req, body: { titulo: 'QA con cliente', iniciaAt: `${proximoMartes()}T12:00`, participantes: [clienteId], empresaId } }, res);
    assert.equal(res.code, 201, JSON.stringify(res.body));
    const { rows } = await t.q(`SELECT tipo FROM notificacion WHERE usuario_id = $1 AND entidad_id = $2`, [clienteId, res.body.reunion.id]);
    assert.equal(rows.some((n) => n.tipo === 'reunion_agendada'), false, 'el aviso interno no es para el cliente');
    const { rows: env } = await t.q(`SELECT asunto_final FROM correo_envio WHERE asunto_final LIKE 'Reunión agendada con Simple Pyme%' AND destinatario = 'cuenta.qa@example.com'`);
    assert.ok(env.length >= 1, 'se intentó su correo (queda registrado, salga o no)');
  });
  test('B16 P · «Pedir un cambio» y lo nuevo usan el mismo responsable; sin responsable cae en el por defecto o el admin', async () => {
    const { responsableDeEmpresa } = await import('../../src/utils/responsablePorDefecto.js');
    const { rows: [{ id: sinResp }] } = await t.q(`INSERT INTO empresa (razon_social, organizacion_id, activo) VALUES ('QA SIN RESP SPA', $1, true) RETURNING id`, [org]);
    const conResp = await responsableDeEmpresa(empresaId, org);
    assert.equal(conResp.id, adminId, 'el de la empresa manda');
    const defecto = await responsableDeEmpresa(sinResp, org);
    assert.ok(defecto?.id, 'sin responsable igual hay alguien');
    const { pedirCambio } = await import('../../src/controllers/portal.controllers.js');
    const r = respuesta();
    await pedirCambio({ ...reqCliente, params: { id: empresaId }, body: { mensaje: 'Cambiar mi correo de contacto' } }, r);
    assert.equal(r.code, 201, JSON.stringify(r.body));
    const { rows: [tk] } = await t.q(`SELECT responsable_id FROM tarea WHERE id = $1`, [r.body.pedido.id]);
    assert.equal(tk.responsable_id, adminId);
  });
  // ── La bandeja del contador. Las tablas nuevas se crean DENTRO de la
  //    transacción si todavía no existen (sin FK a tablas existentes: no
  //    bloquean nada de producción) y se deshacen al final.
  let envioId;
  test('B17 P · la planilla del cliente queda como envío pendiente, con la cuenta propuesta de cada gasto', async () => {
    const { readFileSync } = await import('node:fs');
    const { rows: [hay] } = await t.q(`SELECT to_regclass('public.gasto_menor_envio') IS NOT NULL AS ok`);
    if (!hay.ok) {
      const sql = readFileSync('src/DatabaseThings/migrations/2026-11-10_gastos_menores.sql', 'utf8')
        .replace(/^\s*(BEGIN|COMMIT);\s*$/gim, '');
      await t.q(sql);
    }
    const { enviarGastosMenores } = await import('../../src/controllers/portalAgenda.controllers.js');
    const res = respuesta();
    await enviarGastosMenores({ ...reqCliente, params: { id: empresaId }, body: { nombre: 'contador.xlsx', dataBase64: planilla([
      ['2026-10-30', 'Metro de Santiago', '61219000-3', 'Carga Bip o transporte público', 'Bip', 3000, '', 'Comprobante digital'],
      ['2026-11-03', 'Librería Nacional', '', 'Artículos de oficina', 'resmas', 6000, '77', 'Foto o boleta'],
      ['2026-11-04', 'Kiosko', '', 'Colación', 'café', 1500, '', 'Sin respaldo'],
    ]).toString('base64') } }, res);
    assert.equal(res.code, 201, JSON.stringify(res.body));
    envioId = res.body.envioId;
    assert.ok(envioId, 'se guardó el envío');
    const { rows } = await t.q(`SELECT concepto, cuenta_propuesta, rut_proveedor FROM gasto_menor WHERE envio_id = $1 ORDER BY fecha`, [envioId]);
    assert.deepEqual(rows.map((r) => r.cuenta_propuesta), ['4201-26', '4201-04', '4201-39']);
    assert.equal(rows[0].rut_proveedor, '61219000-3');
  });
  test('B18 P · el contador la ve, cambia una cuenta, autoriza: un asiento por mes, cuadrado, y el ticket se cierra', async () => {
    const { listarEnvios, contabilizarEnvio } = await import('../../src/controllers/gastosMenores.controllers.js');
    const l = respuesta();
    await listarEnvios({ ...req, query: { empresaId } }, l);
    assert.equal(l.body.success, true, JSON.stringify(l.body));
    const envio = l.body.envios.find((e) => e.id === envioId);
    assert.ok(envio, 'aparece en «Por revisar»');
    assert.ok(l.body.cuentas.some((c) => c.codigo === '4201-26'), 'trae las cuentas de gasto del plan');
    const cafe = envio.gastos.find((g) => g.proveedor === 'Kiosko');
    const r = respuesta();
    await contabilizarEnvio({ ...req, params: { id: envioId }, body: { contrapartida: '1101-01', cuentas: { [cafe.id]: '4201-26' } } }, r);
    assert.equal(r.body?.success, true, JSON.stringify(r.body));
    assert.deepEqual(r.body.comprobantes.map((c) => [c.mes, c.total]), [['2026-10', 3000], ['2026-11', 7500]]);
    for (const c of r.body.comprobantes) {
      const { rows: [cab] } = await t.q(`SELECT empresa_id, clase, tipo, estado, glosa FROM comprobantes WHERE id = $1`, [c.id]);
      assert.deepEqual([cab.empresa_id, cab.clase, cab.tipo, cab.estado], [empresaId, 'auxiliar', 'EGRESO', 'Contabilizado']);
      assert.doesNotMatch(cab.glosa, /#/);
      const { rows: [s] } = await t.q(`SELECT SUM(debe)::int AS d, SUM(haber)::int AS h FROM comprobantes_detalle WHERE comprobante_id = $1`, [c.id]);
      assert.equal(s.d, s.h, 'cuadrado');
      assert.equal(s.d, c.total);
    }
    const { rows: lineas } = await t.q(`SELECT cuenta_codigo, rut_asociado, debe FROM comprobantes_detalle WHERE comprobante_id = $1 AND debe > 0`, [r.body.comprobantes[0].id]);
    assert.deepEqual(lineas.map((x) => [x.cuenta_codigo, x.rut_asociado]), [['4201-26', '61219000-3']]);
    const { rows: [nov] } = await t.q(`SELECT array_agg(cuenta_codigo ORDER BY cuenta_codigo) AS c FROM comprobantes_detalle WHERE comprobante_id = $1 AND debe > 0`, [r.body.comprobantes[1].id]);
    assert.deepEqual(nov.c, ['4201-04', '4201-26'], 'el café quedó donde lo dejó el contador, no en rechazados');
    const { rows: [e] } = await t.q(`SELECT estado, contrapartida, tarea_id FROM gasto_menor_envio WHERE id = $1`, [envioId]);
    assert.deepEqual([e.estado, e.contrapartida], ['contabilizado', '1101-01']);
    const { rows: [tk] } = await t.q(`SELECT estado FROM tarea WHERE id = $1`, [e.tarea_id]);
    assert.equal(tk.estado, 'completada');
  });
  test('C31 · un envío ya contabilizado no se contabiliza dos veces', async () => {
    const { contabilizarEnvio } = await import('../../src/controllers/gastosMenores.controllers.js');
    const r = respuesta();
    await contabilizarEnvio({ ...req, params: { id: envioId }, body: { contrapartida: '1101-01' } }, r);
    assert.equal(r.code, 409);
  });
  let otroEnvio;
  test('C32 · una cuenta que no es de gasto o no existe: no se crea nada', async () => {
    const { enviarGastosMenores } = await import('../../src/controllers/portalAgenda.controllers.js');
    const { contabilizarEnvio } = await import('../../src/controllers/gastosMenores.controllers.js');
    const s1 = respuesta();
    await enviarGastosMenores({ ...reqCliente, params: { id: empresaId }, body: { nombre: 'c32.xlsx', dataBase64: planilla([
      ['2026-11-06', 'Correos de Chile', '', 'Correos y encomiendas', 'sobre', 1800, '', 'Foto o boleta']]).toString('base64') } }, s1);
    otroEnvio = s1.body.envioId;
    const { rows: [{ n: antes }] } = await t.q(`SELECT count(*)::int AS n FROM comprobantes WHERE empresa_id = $1`, [empresaId]);
    const { rows: [g] } = await t.q(`SELECT id FROM gasto_menor WHERE envio_id = $1`, [otroEnvio]);
    const r1 = respuesta();
    await contabilizarEnvio({ ...req, params: { id: otroEnvio }, body: { contrapartida: '1101-01', cuentas: { [g.id]: '1101-01' } } }, r1);
    const r2 = respuesta();
    await contabilizarEnvio({ ...req, params: { id: otroEnvio }, body: { contrapartida: '1101-01', cuentas: { [g.id]: '4999-99' } } }, r2);
    const r3 = respuesta();
    await contabilizarEnvio({ ...req, params: { id: otroEnvio }, body: { contrapartida: '9999-99' } }, r3);
    assert.deepEqual([r1.code, r2.code, r3.code], [400, 400, 400]);
    const { rows: [{ n: despues }] } = await t.q(`SELECT count(*)::int AS n FROM comprobantes WHERE empresa_id = $1`, [empresaId]);
    assert.equal(despues, antes);
  });
  test('B19 P · rechazar: queda rechazado con su motivo, y la misma planilla se puede volver a enviar', async () => {
    const { rechazarEnvio } = await import('../../src/controllers/gastosMenores.controllers.js');
    const corto = respuesta();
    await rechazarEnvio({ ...req, params: { id: otroEnvio }, body: { motivo: 'no' } }, corto);
    assert.equal(corto.code, 400);
    const r = respuesta();
    await rechazarEnvio({ ...req, params: { id: otroEnvio }, body: { motivo: 'Falta la foto de la boleta de Correos' } }, r);
    assert.equal(r.body?.success, true, JSON.stringify(r.body));
    assert.equal(r.body.aviso.enviado, false, 'correo apagado en la prueba');
    const { rows: [e] } = await t.q(`SELECT estado, motivo_rechazo FROM gasto_menor_envio WHERE id = $1`, [otroEnvio]);
    assert.deepEqual([e.estado, e.motivo_rechazo], ['rechazado', 'Falta la foto de la boleta de Correos']);
    const { enviarGastosMenores } = await import('../../src/controllers/portalAgenda.controllers.js');
    const otra = respuesta();
    await enviarGastosMenores({ ...reqCliente, params: { id: empresaId }, body: { nombre: 'c32-corregida.xlsx', dataBase64: planilla([
      ['2026-11-06', 'Correos de Chile', '', 'Correos y encomiendas', 'sobre', 1800, '', 'Foto o boleta']]).toString('base64') } }, otra);
    assert.equal(otra.code, 201, 'una rechazada no bloquea el reenvío: ' + JSON.stringify(otra.body));
  });
});
