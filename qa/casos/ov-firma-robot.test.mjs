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
import { enviarAFirma, barridoFirmas, barridoFirmados, revisarEnMigrup, MAX_INTENTOS, MINUTOS_ENVIANDO, nombreEnMigrup } from '../../src/services/ov/firmaMigrup.js';
import { clienteMigrup, ErrorMigrup, ESTADO_MIGRUP, resumenRespuesta } from '../../src/services/migrup/cliente.js';
import { leerUltimaPagina } from '../../src/services/migrup/leerPdf.js';
import { pasadaOficinaVirtual } from '../../src/utils/barridoOficinaVirtual.js';
import { envioDePrueba } from '../../src/services/ov/correos.js';
import { hoyChile } from '../../src/lib/hoyChile.js';
import { cuentaOcupada, tomarCuenta, soltarCuenta } from '../../src/utils/candadoSii.js';
import { sha256 } from '../../src/services/ov/contratoPdf.js';
// El nombre con que esa solicitud sube a MiGrup: «OFV-» + cliente + número (16-12-2026, ver firmaMigrup.js).
const nombreDe = (s) => nombreEnMigrup(s, 1);

let tx; let q; let org; let flow;
const hoy = hoyChile();
const EQUIPO = { usuarioId: null, nombre: 'QA firma' };
const CLAVES = { run: '11111111-1', clave: 'clave-de-entrada-qa', claveFirma: 'clave-del-certificado-qa' };
const CANDADO_LIBRE = { cuentaOcupada: () => null, tomarCuenta: () => true, soltarCuenta: () => {} };
let correlativo = 0;

const fila = async (id) => (await q('SELECT * FROM ov_solicitud WHERE id = $1', [id])).rows[0];
const tarea = async (id) => (await q('SELECT estado, titulo, descripcion, vence_at, now() AS ahora FROM tarea WHERE id = $1', [id])).rows[0];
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
function migrup({ fallaEntrar = null, fallaContacto = null, fallaEnviar = null, id = '98765', alEnviar = null, docs = {}, pdf = null, fallaDescarga = null, buscar = undefined, lista = null, fallaLista = null } = {}) {
  const m = { aperturas: 0, entradas: [], contactos: [], envios: [], cierres: 0, descargas: [] };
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
        // `buscar(nombre)`: lo que MiGrup encuentra con ese nombre (11-12-2026).
        ...(buscar ? { buscarDocumento: async (nombre) => { m.busquedas = [...(m.busquedas || []), nombre]; return buscar(nombre); } } : {}),
        // Fase 2: `docs` es { idMigrup: estadoDocumentoId }.
        // `lista`: documentos con nombre ({ id, nombre, estadoId, estado }), para «Revisar en MiGrup» (16-12-2026).
        documentos: async () => {
          if (fallaLista) throw fallaLista;
          if (lista) return new Map(lista.map((d) => [d.id, { firmas: 1, firmantes: 2, ...d }]));
          return new Map(Object.entries(docs).map(([k, estadoId]) => [k, { id: k, estadoId, firmas: 1, firmantes: 2 }]));
        },
        descargar: async (idDoc) => {
          if (idDoc === fallaDescarga) throw new Error('MiGrup no devolvió un PDF');
          m.descargas.push(idDoc);
          return pdf;
        },
      },
    };
  };
  return m;
}
const robot = (m, extra = {}) => ({
  activo: true, modoPrueba: false, enPruebaReal: false, credenciales: () => CLAVES, candado: CANDADO_LIBRE,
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
  test('R03 sale bien: en firma, id guardado, tarea «esperando la firma», sesión cerrada', async () => {
    const s = await aceptada();
    const m = migrup();
    const r = await enviarAFirma(s.id, robot(m));
    assert.deepEqual(r, { ok: true, id: '98765' });
    const x = await fila(s.id);
    assert.equal(x.estado, 'en_firma'); assert.equal(x.migrup_estado, 'enviado');
    assert.equal(x.migrup_id, '98765'); assert.ok(x.migrup_enviado_at); assert.equal(x.migrup_error, null);
    // 05-11-2026: la tarea sigue abierta hasta que el cliente firma.
    const t = await tarea(x.tarea_id);
    assert.equal(t.estado, 'pendiente');
    assert.match(t.titulo, /esperando la firma del cliente en MiGrup/); assert.doesNotMatch(t.titulo, /enviar el contrato/);
    assert.match(t.descripcion, /Matías ya firmó; falta la firma de Juana Prueba Soto/);
    // El seguimiento parte con el envío: vence 3 días después.
    assert.ok(Math.abs(new Date(t.vence_at) - new Date(t.ahora) - 3 * 24 * 3600_000) < 60_000, `vence_at ${t.vence_at}`);
    assert.equal(m.envios.length, 1); assert.equal(m.cierres, 1);
    assert.match(await eventos(s.id), /enviado a firma en MiGrup \(automático\)/);
  });
  test('R04 manda el PDF ACEPTADO, con la razón social completa, firmantes y posiciones', async () => {
    const s = await aceptada();
    const m = migrup();
    await enviarAFirma(s.id, robot(m));
    const e = m.envios[0];
    const { rows: [doc] } = await q(`SELECT sha256 FROM ov_documento WHERE solicitud_id = $1 AND tipo = 'aceptado'`, [s.id]);
    assert.equal(sha256(e.pdf), doc.sha256);
    assert.match(e.nombre, /^OFV-.+ \d{4,}\.pdf$/); assert.ok(e.nombre.includes(s.razon_social.toLocaleUpperCase('es-CL')), e.nombre); assert.equal(e.nombre, nombreDe(s));
    assert.equal(e.claveFirma, CLAVES.claveFirma);
    assert.ok(e.simplePyme.x < e.cliente.x);
    assert.equal(e.simplePyme.y, e.cliente.y);
    assert.ok(e.pagina >= 1);
    assert.deepEqual(m.contactos[0], {
      nombres: 'JUANA', paterno: 'PRUEBA', materno: 'SOTO',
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
  test('R07 MiGrup dice OK pero el documento no aparece (caso 14-11): a revisar, NO «en firma» ni reenvío', async () => {
    const s = await aceptada();
    const m = migrup({ id: null });
    const r = await enviarAFirma(s.id, robot(m));
    assert.equal(r.ok, false); assert.equal(r.revisar, true);
    const f = await fila(s.id);
    assert.equal(f.migrup_estado, 'error'); assert.equal(f.estado, 'aceptada');
    assert.match(f.migrup_error, /no apareció en la cuenta/);
    assert.match(await eventos(s.id), /Revisa en MiGrup si alcanzó a salir/);
    // El barrido no lo vuelve a enviar: solo retoma los «pendiente».
    const m2 = migrup();
    await barridoFirmas(robot(m2));
    assert.equal(m2.envios.filter((e) => e.nombre === nombreDe(f)).length, 0);
  });
  test('R07b con id: queda «en firma» y la respuesta de MiGrup queda en el historial', async () => {
    const s = await aceptada();
    const m = migrup();
    m.abrirSesion = ((orig) => async () => {
      const ses = await orig();
      const enviar = ses.cliente.enviarAFirma;
      ses.cliente.enviarAFirma = async (x) => ({ ...(await enviar(x)), resumen: 'codigo=200 · pdfFirmadoPorMatias=sí' });
      return ses;
    })(m.abrirSesion);
    const r = await enviarAFirma(s.id, robot(m));
    assert.equal(r.ok, true);
    assert.equal((await fila(s.id)).estado, 'en_firma');
    assert.match(await eventos(s.id), /Respuesta de MiGrup: codigo=200/);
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
    assert.equal(bien.envios.filter((e) => e.nombre === nombreDe(s)).length, 1);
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
    assert.equal(m.envios.filter((e) => e.nombre === nombreDe(s)).length, 0);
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
    assert.equal(m.envios.filter((e) => e.nombre === nombreDe(s)).length, 1);
    assert.equal(previos, 1);
  });
  test('R20b MiGrup responde 500 pero el documento SÍ quedó (11-12-2026): en firma con su id, sin reenviar', async () => {
    const s = await aceptada();
    const m = migrup({ fallaEnviar: new ErrorMigrup('MiGrup respondió 500 en ProcesoFirma/ProcesoFirmaDocumentos.', { antesDeEnviar: false }), buscar: () => ({ id: 'doc-500' }) });
    const r = await enviarAFirma(s.id, robot(m));
    assert.equal(r.ok, true); assert.equal(r.id, 'doc-500');
    const x = await fila(s.id);
    assert.equal(x.estado, 'en_firma'); assert.equal(x.migrup_estado, 'enviado'); assert.equal(x.migrup_id, 'doc-500');
    assert.deepEqual(m.busquedas, [nombreDe(s)]);
    assert.match(await eventos(s.id), /sí quedó en la cuenta/);
    assert.equal(m.envios.length, 1);
  });
  test('R20c MiGrup responde 500 y el documento NO está: a revisar, como siempre', async () => {
    const s = await aceptada();
    const m = migrup({ fallaEnviar: new ErrorMigrup('MiGrup respondió 500 en ProcesoFirma/ProcesoFirmaDocumentos.', { antesDeEnviar: false }), buscar: () => null });
    const r = await enviarAFirma(s.id, robot(m));
    assert.equal(r.revisar, true);
    const x = await fila(s.id);
    assert.equal(x.migrup_estado, 'error'); assert.equal(x.estado, 'aceptada'); assert.equal(x.migrup_id, null);
    assert.match((await tarea(x.tarea_id)).descripcion, /Revisa en MiGrup si alcanzó a salir/);
  });
  test('R20d si buscar también falla: a revisar, sin romperse', async () => {
    const s = await aceptada();
    const m = migrup({ fallaEnviar: new Error('timeout'), buscar: () => { throw new Error('caída'); } });
    assert.equal((await enviarAFirma(s.id, robot(m))).revisar, true);
    assert.equal((await fila(s.id)).migrup_estado, 'error');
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
    assert.equal(m.envios.filter((e) => e.nombre === nombreDe(s)).length, 0);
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
    // `esperar` sin espera: la búsqueda repetida del id (17-11-2026) no demora las pruebas.
    return { llamar, pedidos, esperar: async () => {} };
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
    assert.equal((await c.enviarAFirma(ENVIO)).id, '555');
    const b = s.pedidos.at(-1).cuerpo;
    assert.equal(b.usuarioId, 'u1'); assert.equal(b.nroDocumentos, 1); assert.equal(b.texto, 'x');
    const d = b.documentos[0];
    assert.equal(d.doctoBase64, PDF.toString('base64')); assert.ok(!d.doctoBase64.startsWith('data:'));
    assert.equal(d.modoFirma, 1);
    assert.equal(b.enviarCopiaAMi, true); assert.equal(b.enviarCopiaAFirmantes, true); assert.equal(b.listaCorreosEnvioCopia, '');
    assert.deepEqual(d.firmantes, [
      // 589 − 8: la página de MiGrup resta 8 pt antes de enviar (05-11-2026).
      { usuarioId: 'u1', contactoId: null, firmaOrden: 1, firmaPagina: 6, firmaPosX: 120, firmaPosY: 581 },
      { usuarioId: null, contactoId: 7, firmaOrden: 2, firmaPagina: 6, firmaPosX: 382, firmaPosY: 581 },
    ]);
  });
  test('R77 código distinto de 200 o llamada caída: NO se puede reintentar', async () => {
    for (const ruta of [{ codigo: 500 }, {}, () => { throw new Error('timeout'); }]) {
      const c = clienteMigrup(servidor({ ...LOGIN, 'ProcesoFirma/ProcesoFirmaDocumentos': ruta }));
      await c.entrar({ run: '1-9', clave: 'c' });
      await assert.rejects(c.enviarAFirma(ENVIO), (e) => e.antesDeEnviar === false);
    }
  });
  test('R78 nombre de más de 87, PDF de más de 10 MB o sin PDF: rechaza sin llamar', async () => {
    const s = servidor({ ...LOGIN });
    const c = clienteMigrup(s);
    await c.entrar({ run: '1-9', clave: 'c' });
    const n = s.pedidos.length;
    for (const malo of [{ nombre: `Contrato_${'X'.repeat(80)}.pdf` }, { pdf: Buffer.alloc(10 * 1024 * 1024 + 1) }, { pdf: Buffer.alloc(0) }, { claveFirma: '' }, { contactoId: null }]) {
      await assert.rejects(c.enviarAFirma({ ...ENVIO, ...malo }), (e) => e.antesDeEnviar === true);
    }
    assert.equal(s.pedidos.length, n);
  });
  test('R79 los errores no muestran las claves', async () => {
    const c = clienteMigrup(servidor({ 'Usuarios/UsuariosPorRutyClave': {} }));
    await assert.rejects(c.entrar({ run: '1-9', clave: 'SECRETO-LOGIN' }), (e) => !e.message.includes('SECRETO'));
  });
});

describe('Prueba de verdad en MiGrup (MIGRUP_EN_PRUEBA=1)', () => {
  test('R43 una PRUEBA-… va a MiGrup con la marca «PRUEBA — NO FIRMAR» y el mismo contrato', async () => {
    const s = await aceptada({ prueba: true });
    const m = migrup({ id: 'doc-prueba-43' });
    const r = await enviarAFirma(s.id, robot(m, { enPruebaReal: true }));
    assert.deepEqual(r, { ok: true, id: 'doc-prueba-43' });
    assert.equal(m.aperturas, 1); assert.equal(m.envios.length, 1);
    const e = m.envios[0];
    // Desde el 16-12-2026 el nombre es «OFV-» + cliente; la P antes del número dice que es de prueba.
    assert.match(e.nombre, /^OFV-.+ P\d+\.pdf$/); assert.ok(e.nombre.length <= 87, e.nombre);
    const { rows: [doc] } = await q(`SELECT sha256 FROM ov_documento WHERE solicitud_id = $1 AND tipo = 'aceptado'`, [s.id]);
    assert.notEqual(sha256(e.pdf), doc.sha256, 'no se envía el contrato limpio');
    const pag = await leerUltimaPagina(e.pdf);
    assert.match(pag.items.map((i) => i.str).join(' ').replace(/\s+/g, ' '), /PRUEBA — NO FIRMAR/, 'la última página lleva la marca');
    assert.ok(pag.items.some((i) => i.str.toUpperCase().includes('JUANA PRUEBA SOTO')), 'es el contrato de esta solicitud');
    const x = await fila(s.id);
    assert.equal(x.estado, 'en_firma'); assert.equal(x.migrup_id, 'doc-prueba-43');
  });
  test('R44 una solicitud normal con OV_MODO_PRUEBA=1 se sigue simulando aunque esté MIGRUP_EN_PRUEBA', async () => {
    const s = await aceptada();
    const m = migrup();
    const r = await enviarAFirma(s.id, robot(m, { modoPrueba: true, enPruebaReal: true }));
    assert.equal(r.simulada, true); assert.equal(m.aperturas, 0);
  });
  test('R45 si la marca no aparece en el PDF, no sale: tarea manual', async () => {
    const s = await aceptada({ prueba: true });
    const m = migrup();
    const r = await enviarAFirma(s.id, robot(m, { enPruebaReal: true, leerPdf: async () => ({ paginas: 6, alto: 792, ancho: 612, items: [] }) }));
    assert.equal(r.ok, false); assert.match(r.motivo, /marca/);
    assert.equal(m.aperturas, 0);
    assert.equal((await fila(s.id)).migrup_estado, 'error');
  });
  test('R46 sin la variable, una PRUEBA-… sigue simulándose', async () => {
    const antes = process.env.MIGRUP_EN_PRUEBA;
    delete process.env.MIGRUP_EN_PRUEBA;
    const s = await aceptada({ prueba: true });
    const m = migrup();
    const { enPruebaReal, ...sin } = robot(m);
    assert.equal(enPruebaReal, false);
    const r = await enviarAFirma(s.id, sin);
    if (antes !== undefined) process.env.MIGRUP_EN_PRUEBA = antes;
    assert.equal(r.simulada, true); assert.equal(m.aperturas, 0);
  });
});

describe('Fase 2: cuando firmaron todos', () => {
  const enFirma = async (idMigrup) => {
    const s = await aceptada();
    await enviarAFirma(s.id, robot(migrup({ id: idMigrup })));
    const x = await fila(s.id);
    assert.equal(x.estado, 'en_firma');
    return x;
  };
  const aceptadoDe = async (id) => Buffer.from((await q(`SELECT contenido FROM ov_documento WHERE solicitud_id = $1 AND tipo = 'aceptado'`, [id])).rows[0].contenido);
  const revisar = (m, extra = {}) => barridoFirmados({ ...robot(m), forzar: true, ...extra });

  test('R90 apagado: no revisa nada', async () => {
    const m = migrup();
    assert.equal((await barridoFirmados({ ...robot(m), activo: false, forzar: true })).omitida, true);
    assert.equal(m.aperturas, 0);
  });
  test('R91 Finalizado: descarga, queda firmada con el PDF de MiGrup y sigue al correo final', async () => {
    const x = await enFirma('doc-fin-91');
    const pdf = await aceptadoDe(x.id);
    const m = migrup({ docs: { 'doc-fin-91': ESTADO_MIGRUP.FINALIZADO }, pdf });
    const r = await revisar(m);
    assert.deepEqual(r.resultados.find((z) => z.id === x.id), { id: x.id, estado: 'firmada' });
    assert.deepEqual(m.descargas, ['doc-fin-91']);
    const y = await fila(x.id);
    assert.ok(['firmada', 'entregada'].includes(y.estado), y.estado);
    assert.equal(y.migrup_estado, 'firmado');
    const { rows: [f] } = await q(`SELECT sha256 FROM ov_documento WHERE solicitud_id = $1 AND tipo = 'firmado'`, [x.id]);
    assert.equal(f.sha256, sha256(pdf));
    assert.match(await eventos(x.id), /PDF firmado subido/);
    assert.equal((await tarea(y.tarea_id)).estado, 'completada', 'firmaron los dos: la tarea se cierra');
    assert.equal(m.cierres, 1);
  });
  test('R92 Rechazado o Cancelado: error, tarea reabierta y aviso; no se entrega nada', async () => {
    for (const [estadoId, palabra] of [[ESTADO_MIGRUP.RECHAZADO, 'RECHAZADO'], [ESTADO_MIGRUP.CANCELADO, 'CANCELADO']]) {
      const idm = `doc-fuera-${estadoId}`;
      const x = await enFirma(idm);
      const m = migrup({ docs: { [idm]: estadoId } });
      await revisar(m);
      const y = await fila(x.id);
      assert.equal(y.estado, 'en_firma'); assert.equal(y.migrup_estado, 'error');
      assert.match(y.migrup_error, new RegExp(palabra));
      const t = await tarea(y.tarea_id);
      assert.equal(t.estado, 'pendiente'); assert.match(t.titulo, /rechazado o cancelado en MiGrup/);
      assert.match(t.descripcion, new RegExp(palabra));
      assert.equal(m.descargas.length, 0);
    }
  });
  test('R93 todavía por firmar: no cambia nada (la tarea sigue esperando)', async () => {
    const x = await enFirma('doc-pend-93');
    const m = migrup({ docs: { 'doc-pend-93': ESTADO_MIGRUP.POR_FIRMAR_OTROS } });
    const r = await revisar(m);
    assert.equal(r.resultados.find((z) => z.id === x.id).estado, 'en_firma');
    const y = await fila(x.id);
    assert.equal(y.estado, 'en_firma'); assert.equal(y.migrup_estado, 'enviado');
    assert.equal((await tarea(y.tarea_id)).estado, 'pendiente');
  });
  test('R94 una revisión cada 30 minutos como máximo', async () => {
    await enFirma('doc-tiempo-94');
    const m = migrup({ docs: {} });
    const t0 = Date.now() + 10 * 24 * 3600_000;
    await barridoFirmados({ ...robot(m), ahora: () => t0 });
    const r = await barridoFirmados({ ...robot(m), ahora: () => t0 + 5 * 60_000 });
    assert.equal(r.motivo, 'revisado hace poco');
    assert.equal(m.aperturas, 1);
    await barridoFirmados({ ...robot(m), ahora: () => t0 + 31 * 60_000 });
    assert.equal(m.aperturas, 2);
  });
  test('R95 si una falla, las demás siguen; y la cuenta queda libre', async () => {
    const a = await enFirma('doc-falla-95a');
    const b = await enFirma('doc-falla-95b');
    const pdf = await aceptadoDe(b.id);
    const m = migrup({ docs: { 'doc-falla-95a': ESTADO_MIGRUP.FINALIZADO, 'doc-falla-95b': ESTADO_MIGRUP.FINALIZADO }, pdf, fallaDescarga: 'doc-falla-95a' });
    const r = await revisar(m);
    assert.equal(r.resultados.find((z) => z.id === a.id).estado, 'fallo');
    assert.equal(r.resultados.find((z) => z.id === b.id).estado, 'firmada');
    assert.equal((await fila(a.id)).estado, 'en_firma');
    const clave = `migrup:${CLAVES.run.replace(/[^0-9kK]/gi, '')}`;
    const r2 = await barridoFirmados({ ...robot(m), forzar: true, candado: { cuentaOcupada, tomarCuenta, soltarCuenta } });
    assert.ok(r2.revisadas >= 1); assert.equal(cuentaOcupada(clave), null);
  });
  test('R96 una simulada (P-…) nunca se busca en MiGrup', async () => {
    const s = await aceptada({ prueba: true });
    await enviarAFirma(s.id, robot(migrup()));
    const m = migrup({ docs: {} });
    const r = await revisar(m);
    assert.ok(!r.resultados.some((z) => z.id === s.id));
  });
  test('R97 la pasada de la oficina virtual también revisa los firmados', async () => {
    let llamado = 0;
    const p = await pasadaOficinaVirtual({ pagos: async () => ({}), documentos: async () => null, renovaciones: async () => null, firmas: async () => null, firmados: async () => { llamado += 1; return 'ok'; } });
    assert.equal(llamado, 1); assert.equal(p.firmados, 'ok');
  });
});

describe('El cliente de MiGrup: id, estado y descarga', () => {
  const PDF = Buffer.from('%PDF-1.4 prueba');
  const ENVIO = { pdf: PDF, nombre: 'OV-2026-0001.pdf', claveFirma: 'x', contactoId: 7, pagina: 6, simplePyme: { x: 120, y: 589 }, cliente: { x: 382, y: 589 } };
  const LOGIN = { 'Usuarios/UsuariosPorRutyClave': { token: 'tok', userLogged: { usuarioId: 'u1' } } };
  const servidor = (rutas) => {
    const pedidos = [];
    const s = {
      pedidos,
      llamar: async (ruta, cuerpo) => {
        pedidos.push({ ruta, cuerpo });
        const r = rutas[ruta];
        if (r === undefined) throw new Error(`ruta inesperada: ${ruta}`);
        return typeof r === 'function' ? r(cuerpo) : r;
      },
      esperas: 0,
      esperar: async () => { s.esperas++; },
    };
    return s;
  };
  const conectado = async (rutas) => { const s = servidor({ ...LOGIN, ...rutas }); const c = clienteMigrup(s); await c.entrar({ run: '1-9', clave: 'c' }); return { s, c }; };

  test('R80 sin id en la respuesta (como responde MiGrup): lo busca por el nombre y toma el más nuevo', async () => {
    const { s, c } = await conectado({
      'ProcesoFirma/ProcesoFirmaDocumentos': { codigo: 200, documentos: [{ nombre: 'OV-2026-0001.pdf', base64: 'JVBERi0=' }] },
      'Dashboard/ListadoDocumentosConFiltros': { paginatedList: [
        { idDocumento: 'viejo', nombre: 'OV-2026-0001.pdf', fechaCreacion: '2026-11-01T10:00:00', estadoDocumentoId: 6 },
        { idDocumento: 'nuevo', nombre: 'OV-2026-0001.pdf', fechaCreacion: '2026-11-05T10:00:00', estadoDocumentoId: 3 },
        { idDocumento: 'otro', nombre: 'OV-2026-0001.pdf.copia', fechaCreacion: '2026-11-06T10:00:00', estadoDocumentoId: 3 },
      ] },
    });
    const r = await c.enviarAFirma(ENVIO);
    assert.equal(r.id, 'nuevo');
    assert.match(r.resumen, /pdfFirmadoPorMatias=sí/);
    const filtro = s.pedidos.at(-1).cuerpo;
    assert.equal(filtro.nombreDocumento, 'OV-2026-0001.pdf'); assert.equal(filtro.idUsuario, 'u1'); assert.equal(filtro.estadoId, 0);
    assert.equal(s.pedidos.filter((p) => p.ruta === 'Dashboard/ListadoDocumentosConFiltros').length, 1, 'lo encontró a la primera');
  });
  test('R81 si la búsqueda del id falla, lo intenta 3 veces y devuelve id null, sin lanzar', async () => {
    const { s, c } = await conectado({
      'ProcesoFirma/ProcesoFirmaDocumentos': { codigo: 200, documentos: [{}] },
      'Dashboard/ListadoDocumentosConFiltros': () => { throw new Error('caída'); },
    });
    const r = await c.enviarAFirma(ENVIO);
    assert.equal(r.id, null);
    assert.equal(s.pedidos.filter((p) => p.ruta === 'Dashboard/ListadoDocumentosConFiltros').length, 3);
    assert.equal(s.esperas, 2, 'espera entre búsquedas, no antes de la primera');
  });
  test('R81b MiGrup tarda en listarlo: aparece en la 2ª búsqueda', async () => {
    let vueltas = 0;
    const { c } = await conectado({
      'ProcesoFirma/ProcesoFirmaDocumentos': { codigo: 200, documentos: [{ nombre: 'OV-2026-0001.pdf' }] },
      'Dashboard/ListadoDocumentosConFiltros': () => {
        vueltas++;
        return { paginatedList: vueltas < 2 ? [] : [{ idDocumento: 'tarde', nombre: 'OV-2026-0001.pdf', estadoDocumentoId: 3 }] };
      },
    });
    assert.equal((await c.enviarAFirma(ENVIO)).id, 'tarde');
    assert.equal(vueltas, 2);
  });
  test('R81d nombre largo con tildes: se envía entero, y si el filtro no lo trae se mira la lista completa', async () => {
    const nombre = 'OFV-SERVICIOS PROFESIONALES DE ASESORÍA COMERCIAL PEÑALOLÉN & CÍA. E.I.R.L. 0001.pdf';
    const { s, c } = await conectado({
      'ProcesoFirma/ProcesoFirmaDocumentos': { codigo: 200, documentos: [{}] },
      'Dashboard/ListadoDocumentosConFiltros': (q) => ({ paginatedList: q?.nombreDocumento ? [] : [{ idDocumento: 'largo', nombre: nombre.normalize('NFD'), estadoDocumentoId: 3 }] }),
    });
    assert.equal((await c.enviarAFirma({ ...ENVIO, nombre })).id, 'largo');
    assert.equal(s.pedidos.find((p) => p.ruta === 'ProcesoFirma/ProcesoFirmaDocumentos').cuerpo.documentos[0].doctoNombre, nombre);
    await assert.rejects(() => c.enviarAFirma({ ...ENVIO, nombre: `${'X'.repeat(90)}.pdf` }), /máximo 87/);
  });
  test('R81c el resumen de la respuesta trae los mensajes y NUNCA el PDF ni la clave de firma', async () => {
    const b64 = Buffer.from('%PDF-1.7 contenido firmado secreto').toString('base64');
    const r = resumenRespuesta({ codigo: 200, mensaje: 'Proceso OK', documentos: [{ nombre: 'OV-2026-0001.pdf', base64: b64, error: 'Certificado vencido' }] });
    assert.match(r, /codigo=200/); assert.match(r, /mensaje=Proceso OK/); assert.match(r, /doc\.error=Certificado vencido/);
    assert.match(r, /pdfFirmadoPorMatias=sí/);
    assert.ok(!r.includes(b64.slice(0, 20)), 'no debe llevar el base64');
    const sinPdf = resumenRespuesta({ codigo: 200, documentos: [{ nombre: 'x.pdf' }] });
    assert.match(sinPdf, /pdfFirmadoPorMatias=no/);
    assert.match(resumenRespuesta(null), /codigo=—/);
  });
  test('R82 firmaPosY va con los 8 pt que resta la página de MiGrup', async () => {
    const { s, c } = await conectado({ 'ProcesoFirma/ProcesoFirmaDocumentos': { codigo: 200, documentos: [{ idDocumento: 1 }] } });
    await c.enviarAFirma({ ...ENVIO, simplePyme: { x: 120, y: 538 }, cliente: { x: 382, y: 538 } });
    const f = s.pedidos.at(-1).cuerpo.documentos[0].firmantes;
    assert.deepEqual(f.map((z) => z.firmaPosY), [530, 530]);
  });
  test('R83 documentos: por id, con el estado de MiGrup', async () => {
    const { c } = await conectado({ 'Dashboard/ListadoDocumentosConFiltros': { paginatedList: [{ idDocumento: 5, nombre: 'a.pdf', estadoDocumentoId: 4, nroFirmantes: 2, nroFirmasActual: 2 }] } });
    const m = await c.documentos();
    assert.deepEqual(m.get('5'), { id: '5', nombre: 'a.pdf', estadoId: 4, estado: null, firmantes: 2, firmas: 2, fecha: null });
  });
  test('R84 la lista cambió de forma: error', async () => {
    const { c } = await conectado({ 'Dashboard/ListadoDocumentosConFiltros': { items: [] } });
    await assert.rejects(c.documentos(), ErrorMigrup);
  });
  test('R85 descargar: devuelve el PDF; si no es PDF, error', async () => {
    const { s, c } = await conectado({ 'Dashboard/GetFile': (b) => (b.idDocumento === 'ok' ? { base64: PDF.toString('base64'), nombre: 'a.pdf' } : { base64: Buffer.from('<html>').toString('base64') }) });
    assert.deepEqual(await c.descargar('ok'), PDF);
    assert.deepEqual(s.pedidos.at(-1).cuerpo, { idDocumento: 'ok' });
    await assert.rejects(c.descargar('malo'), ErrorMigrup);
  });
});

describe('«Revisar en MiGrup» (11-12-2026): busca primero, reenvía solo si no está', () => {
  const conError = async () => {
    const s = await aceptada();
    await q(`UPDATE ov_solicitud SET migrup_estado = 'error', migrup_error = 'MiGrup respondió 500' WHERE id = $1`, [s.id]);
    return s;
  };
  const yo = { usuarioId: null, nombre: 'Felipe' };
  test('RM1 estaba en MiGrup: queda ligado y «en firma», sin reenviar', async () => {
    const s = await conError();
    const m = migrup({ lista: [{ id: 'doc-ya', nombre: nombreDe(s), estadoId: 4, estado: 'Finalizado' }] });
    const r = await revisarEnMigrup(org, s.id, yo, robot(m));
    assert.equal(r.encontrado, true); assert.equal(r.estado, 'Finalizado');
    const x = await fila(s.id);
    assert.equal(x.estado, 'en_firma'); assert.equal(x.migrup_estado, 'enviado'); assert.equal(x.migrup_id, 'doc-ya'); assert.equal(x.migrup_error, null);
    assert.equal(m.envios.length, 0);
    assert.match(await eventos(s.id), /SÍ estaba/);
  });
  test('RM2 no estaba: se vuelve a enviar una vez', async () => {
    const s = await conError();
    // Un anulado del mismo contrato no cuenta como «estaba».
    const m = migrup({ lista: [{ id: 'viejo', nombre: s.codigo + '.pdf', estadoId: 6 }], id: 'doc-nuevo', buscar: () => null });
    const r = await revisarEnMigrup(org, s.id, yo, robot(m));
    assert.equal(r.encontrado, false); assert.equal(r.reenviado, true);
    assert.equal(m.envios.length, 1);
    const x = await fila(s.id);
    assert.equal(x.estado, 'en_firma'); assert.equal(x.migrup_id, 'doc-nuevo');
    assert.match(await eventos(s.id), /NO estaba/);
  });
  test('RM3 si MiGrup no deja buscar: error claro y no se envía nada', async () => {
    const s = await conError();
    const m = migrup({ fallaLista: new Error('caída') });
    await assert.rejects(revisarEnMigrup(org, s.id, yo, robot(m)), /No se pudo buscar en MiGrup.*No se envió nada/);
    assert.equal(m.envios.length, 0);
    assert.equal((await fila(s.id)).migrup_estado, 'error');
  });
  test('RM1b subido antes con el nombre viejo («OV-…pdf»): lo reconoce y no lo duplica', async () => {
    const s = await conError();
    const m = migrup({ lista: [{ id: 'doc-viejo', nombre: `${s.codigo}.pdf`, estadoId: 3, estado: 'Por firmar otros' }] });
    const r = await revisarEnMigrup(org, s.id, yo, robot(m));
    assert.equal(r.encontrado, true); assert.equal(m.envios.length, 0);
    assert.equal((await fila(s.id)).migrup_id, 'doc-viejo');
  });
  test('RM4 solo con el envío fallido: uno pendiente o ya en firma no se toca', async () => {
    const s = await aceptada();
    const m = migrup({ buscar: () => ({ id: 'x' }) });
    await assert.rejects(revisarEnMigrup(org, s.id, yo, robot(m)), /envío a MiGrup falló/);
    assert.equal(m.aperturas, 0);
  });
  test('RM5 otra organización no lo ve', async () => {
    const s = await conError();
    const m = migrup({ buscar: () => ({ id: 'x' }) });
    await assert.rejects(revisarEnMigrup('00000000-0000-0000-0000-000000000000', s.id, yo, robot(m)), /No existe esa solicitud/);
    assert.equal(m.aperturas, 0);
  });
});
