// ============================================================================
// OFICINA VIRTUAL · PLANES DE 1, 3 Y 5 AÑOS Y SERVICIOS EXTRA · 12-11-2026
// ----------------------------------------------------------------------------
// «Que como primera opción salgan los $45.000 + IVA anuales, con valor a uno y
// a tres años» (Matías). La campaña de Meta anuncia «desde $2.000 mensuales»
// (el de 5 años). En el contrato cambian solo el plazo y el valor.
//
// Lo que se cuida:
//   · los precios, el ahorro y las equivalencias que muestra la landing
//   · la vigencia de 36 y 60 meses (también desde un 29 de febrero)
//   · el contrato anual NO cambia (misma versión); el de 3 y 5 años dice su
//     plazo y su precio en número y en palabras
//   · el monto de Flow lo pone el servidor según el plan; un plan inventado no pasa
//   · cambiar de plan no reutiliza la solicitud sin pagar del otro plan
//   · los servicios extra se cotizan (una tarea), no suman al pago
//   · el Cobro del Mes no le vuelve a cobrar al año a quien pagó 5
//   · el chatbot puede decir los montos nuevos y entiende «mensual»
//
// La parte con base corre dentro de una transacción que se deshace (qa/ovArnes.mjs).
// P = caso a favor · C = caso en contra
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pdfParse from 'pdf-parse/lib/pdf-parse.js';
import {
  PLANES_OV, PLAN_ANUAL, planOv, planDeSolicitud, finDeVigencia, validarDatos, PRECIO_TOTAL,
} from '../../src/lib/ovSolicitud.js';
import { armarContrato, textoDelContrato, VERSION_CONTRATO_DOMICILIO, versionDelContrato } from '../../src/lib/ovContrato.js';
import { validarExtras, textoExtras, SERVICIOS_EXTRA } from '../../src/lib/ovServiciosExtra.js';
import { MONTOS_PERMITIDOS, respuestaSegura, intencionDe, CONTENIDO_POR_DEFECTO } from '../../src/lib/ovContenido.js';
import { planTocaEnMes, mesesDePeriodicidad, VALORES_PERIODICIDAD } from '../../src/lib/periodicidades.js';
import { datosParaRobot } from '../../src/services/ov/documentoTributario.js';
import { abrirTransaccion, orgVyO, flowDeMentira, flowConfirma, DATOS_EMPRESA } from '../ovArnes.mjs';
import * as sol from '../../src/services/ov/solicitudes.js';
import { envioDePrueba } from '../../src/services/ov/correos.js';
import { hoyChile } from '../../src/lib/hoyChile.js';

const EMPRESA = {
  tipoCliente: 'empresa', razonSocial: 'COMERCIAL EJEMPLO SPA', rutEmpresa: '76.123.456-0', repNombre: 'Juana Pérez Soto',
  repRut: '11.111.111-1', repDireccion: 'Avenida Los Aromos 1234', repComuna: 'nunoa', repCorreo: 'juana@ejemplo.cl',
  repTelefono: '9 1234 5678', giro: 'Consultoría', codigoActividad: '620200', situacion: 'nueva',
  operacion: 'Consultoría informática; trabajo desde mi casa en Ñuñoa.',
};
const contrato = (meses) => {
  const v = validarDatos(EMPRESA).datos;
  return armarContrato({ ...v, meses, folio: 'OV-2026-0001', fechaContrato: '2026-11-12', inicioVigencia: '2026-11-12', finVigencia: finDeVigencia('2026-11-12', meses ?? 12) });
};

describe('Los planes y sus precios', () => {
  test('PL01 P · tres planes, el anual primero', () => assert.deepEqual(PLANES_OV.map((p) => p.id), ['anual', '3anos', '5anos']));
  test('PL02 P · anual $45.000 + IVA = $53.550 (el de siempre)', () => {
    assert.equal(PLAN_ANUAL.neto, 45000); assert.equal(PLAN_ANUAL.total, 53550); assert.equal(PLAN_ANUAL.total, PRECIO_TOTAL);
  });
  test('PL03 P · 3 años $105.000 + IVA = $124.950, ahorra 22 %, $35.000 por año', () => {
    const p = planOv('3anos');
    assert.deepEqual([p.meses, p.neto, p.iva, p.total, p.ahorro, p.porAno], [36, 105000, 19950, 124950, 22, 35000]);
  });
  test('PL04 P · 5 años $120.000 + IVA = $142.800, ahorra 47 %, $2.000 al mes (lo del anuncio)', () => {
    const p = planOv('5anos');
    assert.deepEqual([p.meses, p.neto, p.iva, p.total, p.ahorro, p.mensual, p.porAno], [60, 120000, 22800, 142800, 47, 2000, 24000]);
  });
  test('PL05 P · el plan se encuentra por id o por meses', () => {
    assert.equal(planOv('60').id, '5anos'); assert.equal(planOv(36).id, '3anos'); assert.equal(planOv('ANUAL').id, 'anual');
  });
  test('PL06 C · un plan inventado no existe', () => {
    for (const x of ['10anos', '24', 'gratis', '', null, undefined, '0']) assert.equal(planOv(x), null, String(x));
  });
  test('PL07 P · el plan de una solicitud: por la columna; sin ella, por el monto; sin nada, anual', () => {
    assert.equal(planDeSolicitud({ plan_meses: 60, monto: 53550 }).id, '5anos');
    assert.equal(planDeSolicitud({ monto: '124950' }).id, '3anos');
    assert.equal(planDeSolicitud({ monto: 53550 }).id, 'anual');
    assert.equal(planDeSolicitud({ monto: 999 }).id, 'anual');
    assert.equal(planDeSolicitud(null).id, 'anual');
  });
});

describe('La vigencia de 36 y 60 meses', () => {
  test('PL10 P · anual: 12-11-2026 → 11-11-2027 (sin cambios)', () => assert.equal(finDeVigencia('2026-11-12'), '2027-11-11'));
  test('PL11 P · 3 años: 12-11-2026 → 11-11-2029', () => assert.equal(finDeVigencia('2026-11-12', 36), '2029-11-11'));
  test('PL12 P · 5 años: 12-11-2026 → 11-11-2031', () => assert.equal(finDeVigencia('2026-11-12', 60), '2031-11-11'));
  test('PL13 P · 5 años desde un 29-02 → 28-02 (2033 no es bisiesto)', () => assert.equal(finDeVigencia('2028-02-29', 60), '2033-02-28'));
  test('PL14 P · 3 años desde el 01-01 → 31-12', () => assert.equal(finDeVigencia('2027-01-01', 36), '2029-12-31'));
  test('PL15 C · meses inválidos no dan vigencia', () => {
    assert.equal(finDeVigencia('2026-11-12', 0), null); assert.equal(finDeVigencia('2026-11-12', 'x'), null); assert.equal(finDeVigencia('2026-11-12', 1.5), null);
  });
});

describe('El contrato: cambian solo el plazo y el valor', () => {
  // CONTRATO NUEVO (16-11-2026): la quinta y la sexta llevan el plan, los
  // meses y los montos de cada plazo. Una sola versión para los tres plazos.
  test('PL20 P · anual: plan, 12 meses, $45.000 / $8.550 / $53.550, versión del contrato nuevo', () => {
    assert.equal(contrato(12).version, VERSION_CONTRATO_DOMICILIO);
    assert.equal(textoDelContrato(contrato(12)), textoDelContrato(contrato(undefined)));
    assert.match(textoDelContrato(contrato(12)), /el plan OFICINA VIRTUAL ONLINE, de 12 meses, con precio neto de \$45\.000, IVA aplicable de \$8\.550 y precio total de \$53\.550/);
  });
  test('PL21 P · 3 años: 36 meses, $105.000 / $19.950 / $124.950 y el término a 36 meses', () => {
    const t = textoDelContrato(contrato(36));
    assert.match(t, /el plan OFICINA VIRTUAL ONLINE 3 AÑOS, de 36 meses, con precio neto de \$105\.000, IVA aplicable de \$19\.950 y precio total de \$124\.950/);
    assert.match(t, /finalizará el 11 de noviembre de 2029, último día del período de 36 meses/);
  });
  test('PL22 P · 5 años: 60 meses, $120.000 / $22.800 / $142.800', () => {
    const t = textoDelContrato(contrato(60));
    assert.match(t, /de 60 meses, con precio neto de \$120\.000, IVA aplicable de \$22\.800 y precio total de \$142\.800/);
    assert.match(t, /Plan y duración OFICINA VIRTUAL ONLINE 5 AÑOS \/ 60 meses/);
  });
  test('PL23 C · ningún plazo habla de «precio anual» ni de «doce meses»', () => {
    for (const m of [12, 36, 60]) { const t = textoDelContrato(contrato(m)); assert.doesNotMatch(t, /precio anual/); assert.doesNotMatch(t, /doce meses/); }
  });
  test('PL24 C · sin devolución por desuso (séptima), en todos los plazos', () => {
    for (const m of [12, 36, 60]) assert.match(textoDelContrato(contrato(m)), /SÉPTIMO\. Plazo fijo y ausencia de devolución por desuso/);
  });
  test('PL25 C · un plazo desconocido no arma contrato', () => assert.throws(() => contrato(24), /desconocido/));
});

describe('Servicios extra: se cotizan', () => {
  // 16-11-2026: + «Tramitación de patente» (quien la marca recibe el contrato con poder).
  test('PL30 P · los cuatro de la maqueta y la tramitación de patente', () => assert.deepEqual(SERVICIOS_EXTRA.map((s) => s.id), ['creacion', 'contabilidad', 'web', 'patente', 'marca']));
  test('PL31 P · se limpian: con opción válida, uno por servicio', () => {
    assert.deepEqual(validarExtras([
      { servicio: 'contabilidad', opcion: 'go' }, { servicio: 'contabilidad', opcion: 'executive' },
      { servicio: 'creacion' }, 'marca', { servicio: 'web', opcion: 'landing' },
    ]), [
      { servicio: 'contabilidad', opcion: 'go' }, { servicio: 'creacion', opcion: null }, { servicio: 'marca', opcion: null }, { servicio: 'web', opcion: 'landing' },
    ]);
  });
  test('PL32 C · lo inventado se ignora (servicio, opción o tipo)', () => {
    assert.deepEqual(validarExtras([{ servicio: 'yate' }, { servicio: 'web', opcion: 'x' }, { servicio: 'web' }, null, 5]), []);
    assert.deepEqual(validarExtras('creacion'), []); assert.deepEqual(validarExtras(undefined), []);
  });
  test('PL33 P · el texto para la tarea lleva el precio «desde» y «al mes»', () => {
    assert.deepEqual(textoExtras([{ servicio: 'contabilidad', opcion: 'go' }, { servicio: 'creacion' }]),
      ['Contabilidad mensual · Plan GO (desde $30.000 + IVA al mes)', 'Creación de empresa ($60.000 + IVA)']);
  });
});

describe('Cobro del Mes, chatbot y textos', () => {
  test('PL40 P · trienal = 36 y quinquenal = 60, y se pueden guardar', () => {
    assert.equal(mesesDePeriodicidad('trienal'), 36); assert.equal(mesesDePeriodicidad('quinquenal'), 60);
    assert.ok(VALORES_PERIODICIDAD.includes('trienal') && VALORES_PERIODICIDAD.includes('quinquenal'));
  });
  test('PL41 C · a quien pagó 5 años NO se le cobra al año ni a los 4', () => {
    assert.equal(planTocaEnMes({ periodicidad: 'quinquenal', cobrosPrevios: ['2026-11'], mes: '2027-11' }), false);
    assert.equal(planTocaEnMes({ periodicidad: 'quinquenal', cobrosPrevios: ['2026-11'], mes: '2030-11' }), false);
  });
  test('PL42 P · …y sí a los 5 años (la renovación)', () => {
    assert.equal(planTocaEnMes({ periodicidad: 'quinquenal', cobrosPrevios: ['2026-11'], mes: '2031-11' }), true);
    assert.equal(planTocaEnMes({ periodicidad: 'trienal', cobrosPrevios: ['2026-11'], mes: '2029-11' }), true);
    assert.equal(planTocaEnMes({ periodicidad: 'trienal', cobrosPrevios: ['2026-11'], mes: '2029-10' }), false);
  });
  test('PL43 P · el chatbot puede decir los montos nuevos', () => {
    for (const n of [105000, 124950, 120000, 142800, 2000, 35000, 24000]) assert.ok(MONTOS_PERMITIDOS.has(n), String(n));
    assert.ok(respuestaSegura('El de 5 años cuesta $120.000 + IVA, equivale a $2.000 al mes.'));
  });
  test('PL44 C · …pero no uno inventado', () => assert.equal(respuestaSegura('Te lo dejo en $99.000.'), null));
  test('PL45 P · «¿son 2.000 mensuales?» y «el plan de 5 años» son preguntas de precio', () => {
    assert.equal(intencionDe('¿son 2.000 mensuales?'), 'precio'); assert.equal(intencionDe('el plan de 5 años'), 'precio');
    assert.equal(intencionDe('¿la firma tiene costo?'), 'firma');
  });
  test('PL46 P · la respuesta de precio nombra los tres planes', () => {
    const r = CONTENIDO_POR_DEFECTO.chat.precio;
    for (const m of ['$45.000', '$105.000', '$120.000', '$2.000']) assert.ok(r.includes(m), m);
  });
  test('PL47 P · la factura del plan de 5 años: su plan, su neto y su plazo', () => {
    const s = { plan_meses: 60, monto: 142800, codigo: 'OV-2026-0001', inicio_vigencia: '2026-11-12', fin_vigencia: '2031-11-11', fecha_contrato: '2026-11-12' };
    const d = datosParaRobot(s, { ...validarDatos(EMPRESA).datos }, 'org');
    assert.equal(d.producto.nombre, 'OFICINA VIRTUAL ONLINE 5 AÑOS'); assert.equal(d.producto.precio, '120000');
    assert.match(d.producto.descripcion, /^OFICINA VIRTUAL 5 AÑOS \(60 MESES\) · VIGENCIA 12-11-2026 AL 11-11-2031/);
  });
  test('PL48 P · la factura anual sale igual que antes', () => {
    const s = { monto: 53550, codigo: 'OV-2026-0001', inicio_vigencia: '2026-11-12', fin_vigencia: '2027-11-11', fecha_contrato: '2026-11-12' };
    const d = datosParaRobot(s, { ...validarDatos(EMPRESA).datos }, 'org');
    assert.equal(d.producto.nombre, 'OFICINA VIRTUAL ONLINE'); assert.equal(d.producto.precio, '45000');
    assert.match(d.producto.descripcion, /^OFICINA VIRTUAL ANUAL · VIGENCIA/);
  });
});

// ---------------------------------------------------------------------------
// Con la base (transacción que se deshace)
// ---------------------------------------------------------------------------
describe('Con la base: el plan llega hasta Flow y el contrato', () => {
  let tx; let q; let flow;
  const fila = async (token) => (await q('SELECT * FROM ov_solicitud WHERE token_hash = $1', [sol.hashToken(token)])).rows[0];
  const falla = (promesa, status, patron) => assert.rejects(promesa, (e) => {
    assert.ok(e instanceof sol.ErrorOv, e.message); assert.equal(e.status, status); if (patron) assert.match(e.message, patron); return true;
  });
  before(async () => {
    tx = await abrirTransaccion(); q = tx.q;
    process.env.OV_ORGANIZACION_ID = await orgVyO(q);
    flow = flowDeMentira(q);
    envioDePrueba.fn = async () => true;
  });
  after(async () => { envioDePrueba.fn = null; await tx?.cerrar(); });

  let r5;
  test('PL60 P · plan de 5 años: Flow cobra $142.800 y el asunto dice 60 meses', async () => {
    r5 = await sol.crearSolicitud({ correo: 'qa-planes@ejemplo.invalid', plan: '5anos' }, { crearEnlace: flow.crearEnlace });
    const l = flow.llamadas.at(-1);
    assert.equal(l.monto, 142800); assert.match(l.asunto, /60 meses/);
    const s = await fila(r5.token);
    assert.equal(Number(s.monto), 142800);
    assert.equal(planDeSolicitud(s).id, '5anos');
  });
  test('PL61 P · la vista del cliente trae el plan', async () => {
    const v = await sol.verSolicitud(r5.token);
    assert.equal(v.plan.id, '5anos'); assert.equal(v.plan.meses, 60); assert.equal(v.monto, 142800);
  });
  test('PL62 P · sin plan es el anual ($53.550), como antes', async () => {
    await sol.crearSolicitud({ correo: 'qa-planes-anual@ejemplo.invalid' }, { crearEnlace: flow.crearEnlace });
    assert.equal(flow.llamadas.at(-1).monto, 53550);
  });
  test('PL63 C · un plan inventado no crea nada', async () => {
    const { rows: [a] } = await q('SELECT count(*)::int AS n FROM ov_solicitud');
    await falla(sol.crearSolicitud({ correo: 'qa-planes@ejemplo.invalid', plan: '10anos' }, { crearEnlace: flow.crearEnlace }), 400, /Elige uno de los planes/);
    const { rows: [b] } = await q('SELECT count(*)::int AS n FROM ov_solicitud');
    assert.equal(b.n, a.n);
  });
  test('PL64 C · volver y elegir otro plan NO reutiliza la del otro plan (otro monto)', async () => {
    const r3 = await sol.crearSolicitud({ correo: 'qa-planes@ejemplo.invalid', plan: '3anos', tokenPrevio: r5.token }, { crearEnlace: flow.crearEnlace });
    assert.notEqual(r3.codigo, r5.codigo);
    assert.equal(Number((await fila(r3.token)).monto), 124950);
    assert.equal(Number((await fila(r5.token)).monto), 142800);
  });
  test('PL65 P · con el mismo plan sí la reutiliza (RF-06)', async () => {
    const otra = await sol.crearSolicitud({ correo: 'qa-planes@ejemplo.invalid', plan: '5anos', tokenPrevio: r5.token }, { crearEnlace: flow.crearEnlace });
    assert.equal(otra.codigo, r5.codigo);
  });
  test('PL66 P · servicios extra: una tarea para cotizar, una sola vez; el monto no cambia', async () => {
    const extras = [{ servicio: 'creacion' }, { servicio: 'contabilidad', opcion: 'executive' }];
    await sol.crearSolicitud({ correo: 'qa-planes@ejemplo.invalid', plan: '5anos', tokenPrevio: r5.token, extras }, { crearEnlace: flow.crearEnlace });
    await sol.crearSolicitud({ correo: 'qa-planes@ejemplo.invalid', plan: '5anos', tokenPrevio: r5.token, extras }, { crearEnlace: flow.crearEnlace });
    const { rows } = await q(`SELECT titulo, descripcion FROM tarea WHERE titulo LIKE 'Cotizar servicios extra%' AND titulo LIKE $1`, [`%${r5.codigo}%`]);
    assert.equal(rows.length, 1);
    assert.match(rows[0].descripcion, /Creación de empresa \(\$60\.000 \+ IVA\)/);
    assert.match(rows[0].descripcion, /Plan Executive \(desde \$50\.000 \+ IVA al mes\)/);
    assert.equal(flow.llamadas.at(-1).monto, 142800);
  });
  test('PL67 P · pagado y con datos: borrador de 60 meses, versión nueva, $120.000 en el PDF', async () => {
    const s = await fila(r5.token);
    await flowConfirma(q, s.pago_flow_id, 'pagado');
    await sol.verSolicitud(r5.token);
    const v = await sol.guardarDatos(r5.token, DATOS_EMPRESA);
    const hoy = hoyChile();
    assert.equal(v.contrato.fin, finDeVigencia(hoy, 60));
    assert.equal(v.borrador.contratoVersion, versionDelContrato({}));
    const { rows: [d] } = await q(`SELECT contenido FROM ov_documento WHERE solicitud_id = $1 AND tipo = 'borrador' AND vigente`, [s.id]);
    const texto = (await pdfParse(d.contenido)).text.replace(/\s+/g, ' ');
    assert.match(texto, /precio neto de \$120\.000/); assert.match(texto, /60 meses/);
  });
});
