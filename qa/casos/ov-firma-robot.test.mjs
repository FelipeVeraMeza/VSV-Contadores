// ============================================================================
// OFICINA VIRTUAL · EL ROBOT DE FIRMA EN MIGRUP · 04-11-2026
// ----------------------------------------------------------------------------
// Con la base real y SIN dejar rastro (qa/ovArnes.mjs: todo se deshace, también la
// migración si todavía no está aplicada). MiGrup es de MENTIRA: ninguna prueba abre
// un navegador ni llega a migrup.cl.
//
// Lo que se cuida, porque un envío firma con el certificado de Matías:
//   · un contrato se envía una sola vez, pase lo que pase
//   · lo que falla después de salir NUNCA se reintenta
//   · apagado, todo queda como hoy; una prueba nunca llega a MiGrup
//   · las solicitudes antiguas no salen solas al encender el robot
//   · las claves no quedan en la base ni en los mensajes
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  abrirTransaccion, orgVyO, flowDeMentira, flowConfirma, rutLibres, DATOS_EMPRESA, RUT_REP,
} from '../ovArnes.mjs';
import * as sol from '../../src/services/ov/solicitudes.js';
import * as adm from '../../src/services/ov/admin.js';
import { enviarAFirma, barridoFirmas, MAX_INTENTOS, MINUTOS_ENVIANDO } from '../../src/services/ov/firmaMigrup.js';
import { clienteMigrup, ErrorMigrup } from '../../src/services/migrup/cliente.js';
import { pasadaOficinaVirtual } from '../../src/utils/barridoOficinaVirtual.js';
import { envioDePrueba } from '../../src/services/ov/correos.js';
import { hoyChile } from '../../src/lib/hoyChile.js';
import { cuentaOcupada, tomarCuenta, soltarCuenta } from '../../src/utils/candadoSii.js';
import { sha256 } from '../../src/services/ov/contratoPdf.js';

let tx; let q; let org; let flow;
const hoy = hoyChile();
const EQUIPO = { usuarioId: null, nombre: 'QA firma' };
const CLAVES = { run: '11111111-1', clave: 'clave-de-entrada-qa', claveFirma: 'clave-del-certificado-qa' };
const CANDADO_LIBRE = { cuentaOcupada: () => null, tomarCuenta: () => true, soltarCuenta: () => {} };
let correlativo = 0;

const fila = async (id) => (await q('SELECT * FROM ov_solicitud WHERE id = $1', [id])).rows[0];
const tarea = async (id) => (await q('SELECT estado, descripcion FROM tarea WHERE id = $1', [id])).rows[0];
const eventos = async (id) => (await q('SELECT detalle FROM ov_evento WHERE solicitud_id = $1', [id])).rows.map((e) => e.detalle).join(' | ');

async function aceptada({ prueba = false, datos = DATOS_EMPRESA } = {}) {
  const correo = `qa-firma-${++correlativo}@ejemplo.invalid`;
  const r = await sol.crearSolicitud({ correo }, { crearEnlace: flow.crearEnlace, modoPrueba: prueba });
  const { rows: [s0] } = await q('SELECT * FROM ov_solicitud WHERE token_hash = $1', [sol.hashToken(r.token)]);
  if (!prueba) { await flowConfirma(q, s0.pago_flow_id, 'pagado'); await sol.verSolicitud(r.token); }
  const v = await sol.guardarDatos(r.token, datos, { hoy });
  await sol.aceptar(r.token, { sha256: v.borrador.sha256 }, { hoy, emitir: async () => {}, firmar: async () => {} });
  return fila(s0.id);
}

/** Un MiGrup de mentira: cuenta lo que se le pide y falla donde se le diga. */
function migrup({ fallaEntrar = null, fallaContacto = null, fallaEnviar = null, id = '98765', alEnviar = null } = {}) {
  const m = { aperturas: 0, entradas: [], contactos: [], envios: [], cierres: 0 };
  m.abrirSesion = async () => {
    m.aperturas++;
    return {
      cerrar: async () => { m.cierres++; },
      cliente: {
        entrar: async (x) => { m.entradas.push(x); if (fallaEntrar) throw fallaEntrar; return { usuarioId: 'u1' }; },
        contactoDe: async (x) => { m.contactos.push(x); if (fallaContacto) throw fallaContacto; return { contactoId: 'c1' }; },
        enviarAFirma: async (x) => {
          m.envios.push(x);
          if (alEnviar) await alEnviar();
          if (fallaEnviar) throw fallaEnviar;
          return { id };
        },
      },
    };
  };
  return m;
}
const robot = (m, extra = {}) => ({
  activo: true, modoPrueba: false, credenciales: () => CLAVES, candado: CANDADO_LIBRE,
  puedeUsarCuenta: async () => true, abrirSesion: m.abrirSesion, ...extra,
});

before(async () => {
  // Ningún correo sale: aceptar y crear solicitudes los mandan de verdad si no.
  envioDePrueba.fn = async () => true;
  tx = await abrirTransaccion();
  q = tx.q;
  const { rows: [col] } = await q(`SELECT 1 FROM information_schema.columns WHERE table_name = 'ov_solicitud' AND column_name = 'migrup_id'`);
  if (!col) {
    // Solo si falta: el ALTER toma la tabla hasta el ROLLBACK (ver qa/ovArnes.mjs).
    await tx.c.query(`SET LOCAL lock_timeout = '5s'`);
    await tx.c.query(readFileSync(fileURLToPath(new URL('../../src/DatabaseThings/migrations/2026-11-04_ov_migrup_robot.sql', import.meta.url)), 'utf8'));
  }
  org = await orgVyO(q);
  process.env.OV_ORGANIZACION_ID = org;
  flow = flowDeMentira(q);
  assert.equal(await rutLibres(q), true, 'los RUT de prueba ya existen en el CRM');
});
after(async () => { envioDePrueba.fn = null; await tx?.cerrar(); });

describe('La migración', () => {
  const leer = (n) => readFileSync(fileURLToPath(new URL(`../../src/DatabaseThings/migrations/${n}`, import.meta.url)), 'utf8');
  test('R00 sin BEGIN ni COMMIT: en el arnés un COMMIT dejaría escrita la prueba', () => {
    for (const n of ['2026-11-04_ov_migrup_robot.sql', 'ROLLBACK_2026-11-04_ov_migrup_robot.sql']) {
      assert.doesNotMatch(leer(n).replace(/--.*$/gm, ''), /\b(BEGIN|COMMIT)\b/i, n);
    }
  });
});

describe('El interruptor', () => {
  test('R01 apagado: no abre MiGrup y todo queda como hoy', async () => {
    const s = await aceptada();
    const m = migrup();
    const r = await enviarAFirma(s.id, { ...robot(m), activo: false });
    assert.equal(r.omitida, true);
    assert.equal(m.aperturas, 0);
    const x = await fila(s.id);
    assert.equal(x.estado, 'aceptada'); assert.equal(x.migrup_estado, 'pendiente'); assert.equal(x.migrup_tomado_at, null);
    assert.equal((await tarea(x.tarea_id)).estado, 'pendiente');
  });
  test('R02 sin la variable, apagado: MIGRUP_AUTOMATICO no definida no envía', async () => {
    const antes = process.env.MIGRUP_AUTOMATICO;
    delete process.env.MIGRUP_AUTOMATICO;
    const s = await aceptada();
    const m = migrup();
    const { activo, ...sinActivo } = robot(m);
    assert.ok(activo);
    assert.equal((await enviarAFirma(s.id, sinActivo)).omitida, true);
    assert.equal((await barridoFirmas(sinActivo)).omitida, true);
    assert.equal(m.aperturas, 0);
    if (antes !== undefined) process.env.MIGRUP_AUTOMATICO = antes;
  });
});

describe('El envío', () => {
  test('R03 sale bien: en firma, id guardado, tarea cerrada, sesión cerrada', async () => {
    const s = await aceptada();
    const m = migrup();
    const r = await enviarAFirma(s.id, robot(m));
    assert.deepEqual(r, { ok: true, id: '98765' });
    const x = await fila(s.id);
    assert.equal(x.estado, 'en_firma'); assert.equal(x.migrup_estado, 'enviado');
    assert.equal(x.migrup_id, '98765'); assert.ok(x.migrup_enviado_at); assert.equal(x.migrup_error, null);
    assert.equal((await tarea(x.tarea_id)).estado, 'completada');
    assert.equal(m.envios.length, 1); assert.equal(m.cierres, 1);
    assert.match(await eventos(s.id), /enviado a firma en MiGrup \(automático\)/);
  });
  test('R04 manda el PDF ACEPTADO, con nombre corto, firmantes y posiciones', async () => {
    const s = await aceptada();
    const m = migrup();
    await enviarAFirma(s.id, robot(m));
    const e = m.envios[0];
    const { rows: [doc] } = await q(`SELECT sha256 FROM ov_documento WHERE solicitud_id = $1 AND tipo = 'aceptado'`, [s.id]);
    assert.equal(sha256(e.pdf), doc.sha256);
    assert.ok(e.nombre.length <= 20); assert.match(e.nombre, /^OV-\d{4}-\d+\.pdf$/);
    assert.equal(e.claveFirma, CLAVES.claveFirma);
    assert.ok(e.simplePyme.x < e.cliente.x);
    assert.equal(e.simplePyme.y, e.cliente.y);
    assert.ok(e.pagina >= 1);
    assert.deepEqual(m.contactos[0], {
      nombres: 'Juana', paterno: 'Prueba', materno: 'Soto',
      rut: RUT_REP.split('-')[0], digitoVerificador: RUT_REP.split('-')[1], email: DATOS_EMPRESA.repCorreo,
    });
    assert.deepEqual(m.entradas[0], { run: CLAVES.run, clave: CLAVES.clave });
  });
  test('R05 llamarlo dos veces: un solo envío', async () => {
    const s = await aceptada();
    const m = migrup();
    await enviarAFirma(s.id, robot(m));
    assert.equal((await enviarAFirma(s.id, robot(m))).omitida, true);
    assert.equal(m.envios.length, 1);
  });
  // Dos conexiones a la vez no se pueden probar acá: el arnés usa una sola (ver
  // qa/ovArnes.mjs). El UPDATE condicional lo garantiza Postgres; acá va el candado.
  test('R06 con el candado real: cuenta tomada espera; al terminar queda libre', async () => {
    const m = migrup();
    const { candado, ...sinCandado } = robot(m);
    assert.ok(candado);
    const clave = 'migrup:111111111';
    const s1 = await aceptada();
    assert.equal(tomarCuenta(clave, 'otro envío', 'QA'), true);
    try {
      assert.equal((await enviarAFirma(s1.id, sinCandado)).reintentar, true);
      assert.equal(m.aperturas, 0);
    } finally { soltarCuenta(clave); }
    assert.equal((await enviarAFirma(s1.id, sinCandado)).ok, true);
    assert.equal(cuentaOcupada(clave), null, 'el robot soltó la cuenta');
    assert.equal(m.envios.length, 1);
  });
  test('R06b un error del robot también suelta la cuenta', async () => {
    const m = migrup({ fallaEnviar: new Error('timeout') });
    const { candado, ...sinCandado } = robot(m);
    assert.ok(candado);
    const s1 = await aceptada();
    await enviarAFirma(s1.id, sinCandado);
    assert.equal(cuentaOcupada('migrup:111111111'), null);
  });
  test('R06c otro proceso lo tomó justo antes: omitida y sin enviar', async () => {
    const s1 = await aceptada();
    await q(`UPDATE ov_solicitud SET migrup_estado = 'enviando', migrup_tomado_at = now() WHERE id = $1`, [s1.id]);
    const m = migrup();
    assert.equal((await enviarAFirma(s1.id, robot(m))).omitida, true);
    assert.equal(m.aperturas, 0);
    await q(`UPDATE ov_solicitud SET migrup_estado = 'error' WHERE id = $1`, [s1.id]);
  });
  test('R07 MiGrup no devuelve id: igual queda enviado, y se anota', async () => {
    const s = await aceptada();
    const m = migrup({ id: null });
    assert.deepEqual(await enviarAFirma(s.id, robot(m)), { ok: true, id: null });
    assert.equal((await fila(s.id)).migrup_estado, 'enviado');
    assert.match(await eventos(s.id), /no devolvió el identificador/);
  });
  test('R08 ya marcado a mano en MiGrup: el robot no lo envía de nuevo', async () => {
    const s = await aceptada();
    await adm.migrupEnviado(org, s.id, EQUIPO);
    const m = migrup();
    assert.equal((await enviarAFirma(s.id, robot(m))).omitida, true);
    assert.equal(m.aperturas, 0);
  });
});

describe('Lo que falla antes de salir se puede reintentar', () => {
  test('R10 login fallido: vuelve a pendiente, cuenta el intento y no envía', async () => {
    const s = await aceptada();
    const m = migrup({ fallaEntrar: new ErrorMigrup('MiGrup no aceptó el login') });
    assert.equal((await enviarAFirma(s.id, robot(m))).reintentar, true);
    const x = await fila(s.id);
    assert.equal(x.migrup_estado, 'pendiente'); assert.equal(x.migrup_intentos, 1); assert.equal(x.estado, 'aceptada');
    assert.equal(m.envios.length, 0); assert.equal(m.cierres, 1);
  });
  test('R11 el barrido lo reintenta y sale', async () => {
    const s = await aceptada();
    await enviarAFirma(s.id, robot(migrup({ fallaEntrar: new Error('caído') })));
    const bien = migrup();
    const b = await barridoFirmas(robot(bien));
    assert.ok(b.resultados.some((r) => r.ok), JSON.stringify(b));
    assert.equal((await fila(s.id)).migrup_estado, 'enviado');
    // Por expediente: el barrido también retoma otros que quedaron en esta transacción.
    assert.equal(bien.envios.filter((e) => e.nombre === `${s.codigo}.pdf`).length, 1);
  });
  test(`R12 después de ${MAX_INTENTOS} intentos: a la tarea, diciendo que no salió nada`, async () => {
    const s = await aceptada();
    const m = migrup({ fallaContacto: new Error('contactos caídos') });
    for (let i = 0; i < MAX_INTENTOS; i++) await enviarAFirma(s.id, robot(m));
    const x = await fila(s.id);
    assert.equal(x.migrup_estado, 'error'); assert.equal(x.estado, 'aceptada');
    const t = await tarea(x.tarea_id);
    assert.equal(t.estado, 'pendiente'); assert.match(t.descripcion, /No se envió nada/);
    assert.equal(m.envios.length, 0);
    assert.equal((await enviarAFirma(s.id, robot(m))).omitida, true, 'no vuelve a intentarlo');
  });
  test('R13 cuenta ocupada: no toca el expediente; el barrido lo envía después', async () => {
    const s = await aceptada();
    const m = migrup();
    const ocupada = { ...CANDADO_LIBRE, cuentaOcupada: () => ({ etiqueta: 'otro' }) };
    assert.equal((await enviarAFirma(s.id, robot(m, { candado: ocupada }))).reintentar, true);
    assert.equal(m.aperturas, 0);
    assert.equal((await fila(s.id)).migrup_estado, 'pendiente');
    await barridoFirmas(robot(m));
    assert.equal(m.envios.length, 1);
  });
  test('R14 una solicitud antigua que el robot nunca tocó: el barrido NO la envía', async () => {
    const s = await aceptada();
    const m = migrup();
    await barridoFirmas(robot(m));
    assert.equal(m.envios.filter((e) => e.nombre === `${s.codigo}.pdf`).length, 0);
    assert.equal((await fila(s.id)).migrup_estado, 'pendiente');
  });
});

describe('Lo que falla al salir NUNCA se reintenta', () => {
  test('R20 cae la llamada de envío: error, tarea abierta y aviso de revisar MiGrup', async () => {
    const s = await aceptada();
    const m = migrup({ fallaEnviar: new Error('timeout') });
    const r = await enviarAFirma(s.id, robot(m));
    assert.equal(r.revisar, true);
    const x = await fila(s.id);
    assert.equal(x.migrup_estado, 'error'); assert.equal(x.estado, 'aceptada'); assert.equal(x.migrup_error, 'timeout');
    const t = await tarea(x.tarea_id);
    assert.equal(t.estado, 'pendiente'); assert.match(t.descripcion, /Revisa en MiGrup si alcanzó a salir/);
  });
  test('R21 ni el robot ni el barrido lo vuelven a enviar', async () => {
    const s = await aceptada();
    const m = migrup({ fallaEnviar: new Error('timeout') });
    await enviarAFirma(s.id, robot(m));
    const previos = m.envios.length;
    assert.equal((await enviarAFirma(s.id, robot(m))).omitida, true);
    await barridoFirmas(robot(m));
    assert.equal(m.envios.filter((e) => e.nombre === `${s.codigo}.pdf`).length, 1);
    assert.equal(previos, 1);
  });
  test('R22 una validación que rechaza ANTES de la llamada sí cuenta como «no salió»', async () => {
    const s = await aceptada();
    const m = migrup({ fallaEnviar: new ErrorMigrup('El PDF pesa más de 10 MB') });
    assert.equal((await enviarAFirma(s.id, robot(m))).reintentar, true);
    assert.equal((await fila(s.id)).migrup_estado, 'pendiente');
  });
  test('R23 colgado en «enviando» (servidor reiniciado): a revisar, sin reenviar', async () => {
    const s = await aceptada();
    await q(`UPDATE ov_solicitud SET migrup_estado = 'enviando', migrup_tomado_at = now() - make_interval(mins => $2) WHERE id = $1`, [s.id, MINUTOS_ENVIANDO + 1]);
    const m = migrup();
    const b = await barridoFirmas(robot(m));
    assert.ok(b.colgados >= 1);
    const x = await fila(s.id);
    assert.equal(x.migrup_estado, 'error'); assert.match((await tarea(x.tarea_id)).descripcion, /Revisa en MiGrup/);
    assert.equal(m.envios.filter((e) => e.nombre === `${s.codigo}.pdf`).length, 0);
  });
  test('R24 en «enviando» hace poco: el barrido lo deja tranquilo', async () => {
    const s = await aceptada();
    await q(`UPDATE ov_solicitud SET migrup_estado = 'enviando', migrup_tomado_at = now() WHERE id = $1`, [s.id]);
    await barridoFirmas(robot(migrup()));
    assert.equal((await fila(s.id)).migrup_estado, 'enviando');
    await q(`UPDATE ov_solicitud SET migrup_estado = 'error' WHERE id = $1`, [s.id]);
  });
  test('R25 mientras el robot envía, marcarlo a mano se rechaza (409)', async () => {
    const s = await aceptada();
    await q(`UPDATE ov_solicitud SET migrup_estado = 'enviando', migrup_tomado_at = now() WHERE id = $1`, [s.id]);
    await assert.rejects(adm.migrupEnviado(org, s.id, EQUIPO), (e) => e.status === 409);
    await q(`UPDATE ov_solicitud SET migrup_estado = 'error' WHERE id = $1`, [s.id]);
    assert.equal((await adm.migrupEnviado(org, s.id, EQUIPO)).estado, 'en_firma', 'después del error sí se puede a mano');
  });
  test('R26 la solicitud cambia mientras sale: se guarda el id y se avisa, sin forzar el estado', async () => {
    const s = await aceptada();
    const m = migrup({ alEnviar: () => q(`UPDATE ov_solicitud SET estado = 'devolucion_solicitada' WHERE id = $1`, [s.id]) });
    assert.equal((await enviarAFirma(s.id, robot(m))).ok, true);
    const x = await fila(s.id);
    assert.equal(x.estado, 'devolucion_solicitada'); assert.equal(x.migrup_id, '98765'); assert.equal(x.migrup_estado, 'enviado');
    assert.match(await eventos(s.id), /revisar si hay que anularlo/);
  });
});

describe('Datos que no sirven: a la tarea, sin abrir MiGrup', () => {
  test('R30 faltan las credenciales', async () => {
    const s = await aceptada();
    const m = migrup();
    const r = await enviarAFirma(s.id, robot(m, { credenciales: () => ({ run: CLAVES.run }) }));
    assert.match(r.motivo, /MIGRUP_RUN, MIGRUP_CLAVE o MIGRUP_CLAVE_FIRMA/);
    assert.equal(m.aperturas, 0);
    assert.equal((await fila(s.id)).migrup_estado, 'error');
  });
  test('R31 la solicitud es de otra organización: el certificado de Matías no se usa', async () => {
    const s = await aceptada();
    const m = migrup();
    const r = await enviarAFirma(s.id, robot(m, { puedeUsarCuenta: async () => false }));
    assert.match(r.motivo, /no es de esta organización/);
    assert.equal(m.aperturas, 0);
  });
  test('R32 nombre sin apellido', async () => {
    const s = await aceptada();
    await q(`UPDATE ov_solicitud SET rep_nombre = 'Juana' WHERE id = $1`, [s.id]);
    const m = migrup();
    assert.match((await enviarAFirma(s.id, robot(m))).motivo, /apellido|no aparece/);
    assert.equal(m.aperturas, 0);
    assert.equal((await fila(s.id)).migrup_estado, 'error');
  });
  test('R33 las firmas no se reconocen en el PDF', async () => {
    const s = await aceptada();
    const m = migrup();
    const r = await enviarAFirma(s.id, robot(m, { leerPdf: async () => ({ paginas: 1, alto: 792, ancho: 612, items: [] }) }));
    assert.match(r.motivo, /no aparece/);
    assert.equal(m.aperturas, 0);
    assert.match((await tarea((await fila(s.id)).tarea_id)).descripcion, /No se envió nada/);
  });
  test('R34 el RUT guardado no sirve', async () => {
    const s = await aceptada();
    await q(`UPDATE ov_solicitud SET rep_rut_enc = NULL WHERE id = $1`, [s.id]);
    const m = migrup();
    assert.equal((await enviarAFirma(s.id, robot(m))).ok, false);
    assert.equal(m.aperturas, 0);
  });
});

describe('Modo prueba', () => {
  test('R40 una PRUEBA-… se simula y nunca abre MiGrup', async () => {
    const s = await aceptada({ prueba: true });
    const m = migrup();
    const r = await enviarAFirma(s.id, robot(m));
    assert.equal(r.simulada, true); assert.match(r.id, /^P-\d{4}/);
    assert.equal(m.aperturas, 0);
    const x = await fila(s.id);
    assert.equal(x.estado, 'en_firma');
    assert.match(await eventos(s.id), /Modo prueba: no se envió a MiGrup/);
  });
  test('R41 con OV_MODO_PRUEBA=1 tampoco una solicitud normal', async () => {
    const s = await aceptada();
    const m = migrup();
    const antes = process.env.OV_MODO_PRUEBA;
    process.env.OV_MODO_PRUEBA = '1';
    const { modoPrueba, ...sinModo } = robot(m);
    assert.equal(modoPrueba, false);
    const r = await enviarAFirma(s.id, sinModo);
    if (antes === undefined) delete process.env.OV_MODO_PRUEBA; else process.env.OV_MODO_PRUEBA = antes;
    assert.equal(r.simulada, true); assert.equal(m.aperturas, 0);
  });
  test('R42 segundo candado: si se vuelve prueba justo antes de enviar, se detiene', async () => {
    const s = await aceptada();
    const m = migrup();
    let miradas = 0;
    const deps = robot(m);
    Object.defineProperty(deps, 'modoPrueba', { get: () => { miradas += 1; return miradas > 1; } });
    const r = await enviarAFirma(s.id, deps);
    assert.equal(r.motivo, 'solicitud de prueba');
    assert.equal(m.aperturas, 0);
    assert.equal((await fila(s.id)).migrup_estado, 'pendiente');
  });
});

describe('Las claves no quedan a la vista', () => {
  test('R50 ni en la solicitud, ni en sus eventos, ni en la tarea', async () => {
    const s = await aceptada();
    await enviarAFirma(s.id, robot(migrup({ fallaEnviar: new Error('timeout') })));
    const x = await fila(s.id);
    const todo = JSON.stringify({ x, ev: await eventos(s.id), t: await tarea(x.tarea_id) });
    assert.ok(!todo.includes(CLAVES.clave)); assert.ok(!todo.includes(CLAVES.claveFirma));
  });
});

describe('Conexión con el resto', () => {
  test('R60 aceptar lanza el robot una vez, con el id', async () => {
    const correo = `qa-firma-${++correlativo}@ejemplo.invalid`;
    const r = await sol.crearSolicitud({ correo }, { crearEnlace: flow.crearEnlace });
    const { rows: [s0] } = await q('SELECT * FROM ov_solicitud WHERE token_hash = $1', [sol.hashToken(r.token)]);
    await flowConfirma(q, s0.pago_flow_id, 'pagado'); await sol.verSolicitud(r.token);
    const v = await sol.guardarDatos(r.token, DATOS_EMPRESA, { hoy });
    const llamadas = [];
    await sol.aceptar(r.token, { sha256: v.borrador.sha256 }, { hoy, emitir: async () => {}, firmar: async (id) => { llamadas.push(id); } });
    await new Promise((ok) => setImmediate(ok));
    assert.deepEqual(llamadas, [s0.id]);
  });
  test('R61 el barrido de la oficina virtual pasa por el de firmas', async () => {
    let llamado = 0;
    const p = await pasadaOficinaVirtual({ pagos: async () => ({}), documentos: async () => null, renovaciones: async () => null, firmas: async () => { llamado += 1; return 'ok'; } });
    assert.equal(llamado, 1); assert.equal(p.firmas, 'ok');
  });
  test('R62 si el barrido de firmas falla, la pasada sigue en pie', async () => {
    const p = await pasadaOficinaVirtual({ pagos: async () => ({}), documentos: async () => null, renovaciones: async () => null, firmas: async () => { throw new Error('caída'); } });
    assert.equal(p.firmas, null);
  });
});

describe('El cliente de MiGrup, contra respuestas de mentira', () => {
  const PDF = Buffer.from('%PDF-1.4 prueba');
  const ENVIO = { pdf: PDF, nombre: 'OV-2026-0001.pdf', claveFirma: 'x', contactoId: 7, pagina: 6, simplePyme: { x: 120, y: 589 }, cliente: { x: 382, y: 589 } };
  const contacto = { nombres: 'Juana', paterno: 'Soto', materno: '', rut: '15990111', digitoVerificador: '1', email: 'a@b.cl' };
  const servidor = (rutas) => {
    const pedidos = [];
    const llamar = async (ruta, cuerpo, token) => {
      pedidos.push({ ruta, cuerpo, token });
      const r = rutas[ruta];
      if (r === undefined) throw new Error(`ruta inesperada: ${ruta}`);
      return typeof r === 'function' ? r(cuerpo) : r;
    };
    return { llamar, pedidos };
  };
  const LOGIN = { 'Usuarios/UsuariosPorRutyClave': { token: 'tok', userLogged: { usuarioId: 'u1' } } };

  test('R70 login: separa el RUN y usa el token en las siguientes', async () => {
    const s = servidor({ ...LOGIN, 'Contacto/ListarContactos': { items: [{ contId: 7, contRut: 15990111 }] } });
    const c = clienteMigrup(s);
    await c.entrar({ run: '11.111.111-K', clave: 'c' });
    assert.deepEqual(s.pedidos[0].cuerpo, { RutUsuario: '11111111', DVUsuario: 'K', ClaveUsuario: 'c' });
    await c.contactoDe(contacto);
    assert.equal(s.pedidos[1].token, 'tok');
  });
  test('R71 login sin token o sin usuario: error, antes de enviar', async () => {
    for (const r of [{}, { token: 't' }, { userLogged: { usuarioId: 'u' } }, null]) {
      const c = clienteMigrup(servidor({ 'Usuarios/UsuariosPorRutyClave': r }));
      await assert.rejects(c.entrar({ run: '1-9', clave: 'c' }), (e) => e instanceof ErrorMigrup && e.antesDeEnviar === true);
    }
  });
  test('R72 contacto existente: se reutiliza y no se crea otro', async () => {
    const s = servidor({ ...LOGIN, 'Contacto/ListarContactos': { items: [{ contId: 7, contRut: 15990111, contRutDv: '1' }] } });
    const c = clienteMigrup(s);
    await c.entrar({ run: '1-9', clave: 'c' });
    assert.deepEqual(await c.contactoDe(contacto), { contactoId: 7, creado: false });
    assert.ok(!s.pedidos.some((p) => p.ruta === 'Contacto/CrearContacto'));
  });
  test('R73 contacto nuevo: lo crea con los datos que pide MiGrup', async () => {
    const s = servidor({ ...LOGIN, 'Contacto/ListarContactos': { items: [] }, 'Contacto/CrearContacto': { contId: 8 } });
    const c = clienteMigrup(s);
    await c.entrar({ run: '1-9', clave: 'c' });
    assert.deepEqual(await c.contactoDe(contacto), { contactoId: 8, creado: true });
    const creado = s.pedidos.find((p) => p.ruta === 'Contacto/CrearContacto').cuerpo;
    assert.deepEqual(creado, { idUsuario: 'u1', ...contacto });
  });
  test('R74 crear responde sin id: lo vuelve a buscar', async () => {
    let creado = false;
    const s = servidor({
      ...LOGIN,
      'Contacto/ListarContactos': () => ({ items: creado ? [{ contId: 9, contRut: 15990111 }] : [] }),
      'Contacto/CrearContacto': () => { creado = true; return { codigo: 200 }; },
    });
    const c = clienteMigrup(s);
    await c.entrar({ run: '1-9', clave: 'c' });
    assert.deepEqual(await c.contactoDe(contacto), { contactoId: 9, creado: true });
  });
  test('R75 la lista cambió de forma: error, antes de enviar', async () => {
    const c = clienteMigrup(servidor({ ...LOGIN, 'Contacto/ListarContactos': { data: [] } }));
    await c.entrar({ run: '1-9', clave: 'c' });
    await assert.rejects(c.contactoDe(contacto), (e) => e.antesDeEnviar === true);
  });
  test('R76 el envío lleva exactamente lo que MiGrup espera', async () => {
    const s = servidor({ ...LOGIN, 'ProcesoFirma/ProcesoFirmaDocumentos': { codigo: 200, documentos: [{ doctoId: 555 }] } });
    const c = clienteMigrup(s);
    await c.entrar({ run: '1-9', clave: 'c' });
    assert.deepEqual(await c.enviarAFirma(ENVIO), { id: '555' });
    const b = s.pedidos.at(-1).cuerpo;
    assert.equal(b.usuarioId, 'u1'); assert.equal(b.nroDocumentos, 1); assert.equal(b.texto, 'x');
    const d = b.documentos[0];
    assert.equal(d.doctoBase64, PDF.toString('base64')); assert.ok(!d.doctoBase64.startsWith('data:'));
    assert.equal(d.modoFirma, 1);
    assert.deepEqual(d.firmantes, [
      { usuarioId: 'u1', contactoId: null, firmaOrden: 1, firmaPagina: 6, firmaPosX: 120, firmaPosY: 589 },
      { usuarioId: null, contactoId: 7, firmaOrden: 2, firmaPagina: 6, firmaPosX: 382, firmaPosY: 589 },
    ]);
  });
  test('R77 código distinto de 200 o llamada caída: NO se puede reintentar', async () => {
    for (const ruta of [{ codigo: 500 }, {}, () => { throw new Error('timeout'); }]) {
      const c = clienteMigrup(servidor({ ...LOGIN, 'ProcesoFirma/ProcesoFirmaDocumentos': ruta }));
      await c.entrar({ run: '1-9', clave: 'c' });
      await assert.rejects(c.enviarAFirma(ENVIO), (e) => e.antesDeEnviar === false);
    }
  });
  test('R78 nombre de más de 20, PDF de más de 10 MB o sin PDF: rechaza sin llamar', async () => {
    const s = servidor({ ...LOGIN });
    const c = clienteMigrup(s);
    await c.entrar({ run: '1-9', clave: 'c' });
    const n = s.pedidos.length;
    for (const malo of [{ nombre: 'Contrato_PRUEBA-2026-0594.pdf' }, { pdf: Buffer.alloc(10 * 1024 * 1024 + 1) }, { pdf: Buffer.alloc(0) }, { claveFirma: '' }, { contactoId: null }]) {
      await assert.rejects(c.enviarAFirma({ ...ENVIO, ...malo }), (e) => e.antesDeEnviar === true);
    }
    assert.equal(s.pedidos.length, n);
  });
  test('R79 los errores no muestran las claves', async () => {
    const c = clienteMigrup(servidor({ 'Usuarios/UsuariosPorRutyClave': {} }));
    await assert.rejects(c.entrar({ run: '1-9', clave: 'SECRETO-LOGIN' }), (e) => !e.message.includes('SECRETO'));
  });
});
