// ============================================================================
// TICKET «OBSERVACIONES 09-11» · por HTTP, como lo usa la pantalla · 10-11-2026
// ----------------------------------------------------------------------------
// Complementa observaciones-0911.test.mjs (lógica y base) con el camino
// completo: sesión → candado de rutas del cliente → controlador → respuesta.
//
// Crea su propio cliente de prueba (con sesión de una hora), una empresa de
// prueba y un cobro de prueba, y BORRA todo al terminar. El cliente y la
// empresa NO tienen correo: ninguna prueba puede mandar uno de verdad.
//
// Necesita el backend en 127.0.0.1:4000 (QA_SOLO_API=1 node src/server.js).
// Sin backend, la suite se salta con un aviso, no en silencio.
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { utils, write } from 'xlsx';
import { pedir, sesionDe, alTerminar, cerrar, pool, API } from '../arnes.mjs';
import { encrypt, generateHash } from '../../src/utils/crypto.js';
import { COLUMNAS_GASTOS } from '../../src/lib/gastosMenores.js';

const hayBackend = await fetch(`${API.replace(/\/api$/, '')}/api/health`).then(() => true).catch(() => false);
if (!hayBackend) console.log(`ℹ observaciones-0911-http: no hay backend en ${API}; la suite se salta.`);

const proximoMartes = () => {
  const d = new Date(Date.now() + 3 * 864e5);
  while (new Intl.DateTimeFormat('en-US', { timeZone: 'America/Santiago', weekday: 'short' }).format(d) !== 'Tue') d.setTime(d.getTime() + 864e5);
  return d.toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
};

describe('Observaciones 09-11 por HTTP', { skip: hayBackend ? false : 'sin backend en 127.0.0.1:4000' }, () => {
  let admin; let cliente; let empresaId; let cobroId; let reunionId;
  const marca = `QA-HTTP-${Date.now()}`;

  before(async () => {
    admin = await sesionDe('Administrador');
    const org = admin.organizacion_id;
    ({ rows: [{ id: empresaId }] } = await pool.query(
      `INSERT INTO empresa (razon_social, organizacion_id, activo, en_cartera, es_prueba, responsable_id)
       VALUES ($1, $2, true, false, true, $3) RETURNING id`, [`${marca} SPA`, org, admin.usuario_id]));
    const { rows: [u] } = await pool.query(
      `INSERT INTO usuario (nombre, rol, activo, organizacion_id, clave, email_encrypted, email_hash, rut_encrypted, rut_hash)
       VALUES ($1, 'Cliente', true, $2, 'x', $3, $4, $5, $6) RETURNING id`,
      [`${marca} Cliente`, org, encrypt('sin-correo'), generateHash(`${marca}-mail`), encrypt('22222222-2'), generateHash(`${marca}-rut`)]);
    await pool.query(`INSERT INTO audita (usuario_id, empresa_id) VALUES ($1, $2)`, [u.id, empresaId]);
    const sid = randomUUID();
    await pool.query(`INSERT INTO sessions (session_id, usuario_id, expires_at) VALUES ($1, $2, NOW() + INTERVAL '1 hour')`, [sid, u.id]);
    cliente = { session_id: sid, usuario_id: u.id };
    ({ rows: [{ id: cobroId }] } = await pool.query(
      `INSERT INTO cobro_mensual (organizacion_id, empresa_id, periodo, monto_esperado, monto_facturado, folio, tipo_dte, estado, fecha_emision, es_prueba)
       VALUES ($1, $2, '2026-10-01', 50000, 50000, '999201', '33', 'PENDIENTE_PAGO', now(), true) RETURNING id`, [org, empresaId]));

    alTerminar(async () => {
      const { rows: tareas } = await pool.query(`SELECT id FROM tarea WHERE empresa_id = $1`, [empresaId]);
      const { rows: reus } = await pool.query(`SELECT id FROM reunion WHERE empresa_id = $1`, [empresaId]);
      const ids = [...tareas, ...reus].map((x) => x.id);
      await pool.query(`DELETE FROM notificacion WHERE entidad_id = ANY($1::uuid[])`, [ids]);
      await pool.query(`DELETE FROM tarea_adjunto WHERE tarea_id = ANY($1::uuid[])`, [tareas.map((x) => x.id)]);
      await pool.query(`DELETE FROM tarea WHERE empresa_id = $1`, [empresaId]);
      await pool.query(`DELETE FROM reunion_participante WHERE reunion_id = ANY($1::uuid[])`, [reus.map((x) => x.id)]);
      await pool.query(`DELETE FROM reunion WHERE empresa_id = $1`, [empresaId]);
      await pool.query(`DELETE FROM cobro_gestion WHERE empresa_id = $1`, [empresaId]);
      await pool.query(`DELETE FROM cobro_abono WHERE cobro_id = $1`, [cobroId]);
      await pool.query(`DELETE FROM cobro_mensual WHERE empresa_id = $1`, [empresaId]);
      await pool.query(`DELETE FROM sessions WHERE usuario_id = $1`, [cliente.usuario_id]);
      await pool.query(`DELETE FROM audita WHERE usuario_id = $1`, [cliente.usuario_id]);
      await pool.query(`DELETE FROM notificacion WHERE usuario_id = $1`, [cliente.usuario_id]);
      await pool.query(`DELETE FROM usuario WHERE id = $1`, [cliente.usuario_id]);
      await pool.query(`DELETE FROM empresa WHERE id = $1`, [empresaId]);
    });
  });
  after(async () => { await cerrar(); });

  test('H01 P · el cliente agenda una reunión desde su Inicio', async () => {
    const r = await pedir(`/portal/empresas/${empresaId}/reuniones`, { metodo: 'POST', sesion: cliente,
      cuerpo: { iniciaAt: `${proximoMartes()}T15:00`, tema: 'Revisar gastos de octubre' } });
    assert.equal(r.estado, 201, JSON.stringify(r.datos));
    reunionId = r.datos.reunion.id;
    assert.equal(r.datos.aviso.enviado, false, 'sin correo registrado no sale nada');
    assert.match(r.datos.aviso.motivo, /no tiene correo/);
  });
  test('H02 P · la ve en su lista', async () => {
    const r = await pedir('/portal/reuniones', { sesion: cliente });
    assert.equal(r.estado, 200);
    assert.ok(r.datos.proximas.some((x) => x.id === reunionId));
  });
  test('H03 P · entra a SU reunión por la misma ruta del equipo', async () => {
    const r = await pedir(`/reuniones/${reunionId}/entrar`, { metodo: 'POST', sesion: cliente });
    assert.equal(r.estado, 200, JSON.stringify(r.datos));
    assert.ok(r.datos.sala);
    assert.equal('notas' in (r.datos.reunion || {}), false);
    const s = await pedir(`/reuniones/${reunionId}/salir`, { metodo: 'POST', sesion: cliente });
    assert.equal(s.estado, 200);
  });
  test('C01 · no puede crear, terminar ni cancelar reuniones, ni ver la lista del equipo', async () => {
    assert.equal((await pedir('/reuniones', { metodo: 'POST', sesion: cliente, cuerpo: { titulo: 'x', ahora: true } })).estado, 403);
    assert.equal((await pedir(`/reuniones/${reunionId}/terminar`, { metodo: 'POST', sesion: cliente })).estado, 403);
    assert.equal((await pedir(`/reuniones/${reunionId}/cancelar`, { metodo: 'POST', sesion: cliente })).estado, 403);
    assert.equal((await pedir('/reuniones', { sesion: cliente })).estado, 403);
  });
  test('H04 P · envía su planilla de gastos menores y queda como ticket', async () => {
    const hoy = new Date().toLocaleDateString('es-CL', { timeZone: 'America/Santiago', day: '2-digit', month: '2-digit', year: 'numeric' }).replace(/\//g, '-');
    const wb = utils.book_new();
    utils.book_append_sheet(wb, utils.aoa_to_sheet([COLUMNAS_GASTOS, [hoy, 'Autopista Central', '', 'Peaje o TAG', 'Ruta 68', 3200, '', 'Comprobante digital']]), 'Gastos');
    const r = await pedir(`/portal/empresas/${empresaId}/gastos-menores`, { metodo: 'POST', sesion: cliente,
      cuerpo: { nombre: 'gastos.xlsx', dataBase64: write(wb, { type: 'buffer', bookType: 'xlsx' }).toString('base64') } });
    assert.equal(r.estado, 201, JSON.stringify(r.datos));
    assert.deepEqual([r.datos.gastos, r.datos.total], [1, 3200]);
  });
  test('C02 · las rutas del cliente no son para el equipo', async () => {
    assert.equal((await pedir('/portal/reuniones', { sesion: admin })).estado, 403);
  });
  test('H05 P · abono desde «Pagos» con avisar: queda el abono y se informa por qué no salió el aviso', async () => {
    const r = await pedir(`/cobros/${cobroId}/abonos`, { metodo: 'POST', sesion: admin,
      cuerpo: { monto: '10.000', medioPago: 'efectivo', avisarCliente: true } });
    assert.equal(r.estado, 200, JSON.stringify(r.datos));
    assert.equal(r.datos.estado, 'PENDIENTE_PAGO');
    assert.match(r.datos.aviso.motivo, /prueba/);
  });
  test('H06 P · marcar pagada a mano con avisar: pagada y el aviso viene en la respuesta', async () => {
    const r = await pedir(`/conciliacion/cobros/${cobroId}/pagar`, { metodo: 'POST', sesion: admin,
      cuerpo: { medio: 'transferencia', fecha: new Date().toLocaleDateString('en-CA', { timeZone: 'America/Santiago' }), avisarCliente: true } });
    assert.equal(r.estado, 200, JSON.stringify(r.datos));
    assert.equal(r.datos.monto, 49500);   // 59.500 con IVA − 10.000 abonados
    assert.match(r.datos.aviso.motivo, /prueba/);
  });
  test('H07 P · el cliente cambia la hora y cancela su reunión por HTTP', async () => {
    // En H03 entró a la sala y la reunión quedó «en curso»: se deja agendada otra vez para probar el cambio.
    await pool.query(`UPDATE reunion SET estado = 'agendada', iniciada_at = NULL WHERE id = $1`, [reunionId]);
    const r1 = await pedir(`/portal/reuniones/${reunionId}`, { metodo: 'PATCH', sesion: cliente, cuerpo: { iniciaAt: `${proximoMartes()}T16:00` } });
    assert.equal(r1.estado, 200, JSON.stringify(r1.datos));
    const r2 = await pedir(`/portal/reuniones/${reunionId}/cancelar`, { metodo: 'POST', sesion: cliente });
    assert.equal(r2.estado, 200, JSON.stringify(r2.datos));
  });
  test('H08 P · corregir la planilla varias veces no deja al cliente bloqueado', async () => {
    const malo = { nombre: 'g.xlsx', dataBase64: Buffer.from('no es excel').toString('base64') };
    for (let i = 0; i < 6; i++) {
      const r = await pedir(`/portal/empresas/${empresaId}/gastos-menores`, { metodo: 'POST', sesion: cliente, cuerpo: malo });
      assert.equal(r.estado, 400, `intento ${i + 1}: ${r.estado}`);
    }
    const hoy = new Date().toLocaleDateString('es-CL', { timeZone: 'America/Santiago', day: '2-digit', month: '2-digit', year: 'numeric' }).replace(/\//g, '-');
    const wb = utils.book_new();
    utils.book_append_sheet(wb, utils.aoa_to_sheet([COLUMNAS_GASTOS, [hoy, 'Restorán QA', '', 'Colación', 'H08', 4100, '', '']]), 'Gastos');
    const r = await pedir(`/portal/empresas/${empresaId}/gastos-menores`, { metodo: 'POST', sesion: cliente,
      cuerpo: { nombre: 'g.xlsx', dataBase64: write(wb, { type: 'buffer', bookType: 'xlsx' }).toString('base64') } });
    assert.equal(r.estado, 201, `después de 6 errores: ${r.estado} ${JSON.stringify(r.datos)}`);
  });
  test('C03 · la bandeja de gastos menores es del contador: el cliente no entra', async () => {
    assert.equal((await pedir(`/gastos-menores?empresaId=${empresaId}`, { sesion: cliente })).estado, 403);
  });
  test('H09 P · el contador abre la bandeja: con la migración, la lista; sin ella, un aviso claro (no un 500)', async () => {
    const r = await pedir(`/gastos-menores?empresaId=${empresaId}`, { sesion: admin });
    assert.ok([200, 503].includes(r.estado), `${r.estado} ${JSON.stringify(r.datos)}`);
    if (r.estado === 503) assert.match(r.datos.message, /migración de gastos menores/);
    else assert.ok(Array.isArray(r.datos.envios));
  });
});
