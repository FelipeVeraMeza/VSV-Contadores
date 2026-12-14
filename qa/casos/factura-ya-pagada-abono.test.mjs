// ============================================================================
// «EL CLIENTE YA PAGÓ» CON EL ABONO DE LA CARTOLA · 11-12-2026
// ----------------------------------------------------------------------------
// En Facturación › Factura Única, con «El cliente ya pagó» + transferencia, se
// elige el abono de la cartola de la oficina. Al emitir, la factura queda
// PAGADA y CONCILIADA con ese abono (pagarCobro → aprobar, lo mismo que el
// Cobro del Mes). Si el abono ya no se puede ligar después de emitir, la
// factura queda pagada sin conciliar y se avisa (lo de antes).
//
// Contra la base de producción, dentro de UNA transacción que se deshace
// (qa/ovArnes.mjs). El robot del SII es de mentira y el controlador solo se
// llama con el seam `robotsEmision` reemplazado por un espía: nunca se abre el
// SII real. El correo va apagado ANTES de importar nada.
//
// P = caso a favor · C = caso en contra
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import 'dotenv/config';

// CORREO APAGADO (ver qa/casos/observaciones-0911.test.mjs): en vacío, no
// borradas, porque dotenv.config() de los robots repone las borradas.
for (const k of ['RESEND_API_KEY', 'GMAIL_CLIENT_ID', 'GMAIL_CLIENT_SECRET', 'GMAIL_REFRESH_TOKEN',
  'GMAIL_EMAIL_Masivo', 'GMAIL_PASSWORD_Masivo', 'GMAIL_EMAIL_PRINCIPAL', 'GMAIL_PASSWORD_PRINCIPAL']) process.env[k] = '';
process.env.AVISOS_EMAIL = 'off';

// Como namespace: si falta una función, la prueba falla en su caso y no al cargar.
const dte = await import('../../src/controllers/dte.controllers.js');
const pf = await import('../../src/services/flow/pagosFlow.js');
const aee = await import('../../src/utils/abonosEnEmision.js');
const { abrirTransaccion, orgVyO, robotDeMentira, rutPrueba } = await import('../ovArnes.mjs');

const HOY = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
const UUID_X = '00000000-0000-4000-8000-000000000abc';

describe('Lo que manda la pantalla', () => {
  test('AB01 P · con abono: devuelve movimientoId y aceptarDiferencia', () => {
    const r = dte.leerPagoPrevio({ medio: 'transferencia', fecha: HOY, movimientoId: UUID_X, aceptarDiferencia: true }, HOY);
    assert.deepEqual(r, { medio: 'transferencia', fecha: HOY, movimientoId: UUID_X, aceptarDiferencia: true });
  });
  test('AB02 C · un abono con efectivo no se acepta', () => {
    assert.throws(() => dte.leerPagoPrevio({ medio: 'efectivo', fecha: HOY, movimientoId: UUID_X }, HOY), /abono de la cartola es una transferencia/);
  });
  test('AB03 C · un abono que no es UUID no se acepta', () => {
    assert.throws(() => dte.leerPagoPrevio({ medio: 'transferencia', fecha: HOY, movimientoId: '1; DROP' }, HOY), /abono no es válido/);
  });
});

describe('Contra la base (transacción que se deshace)', () => {
  let tx; let q; let org; let propia; let empresa; let fechaAbono;
  const req = { user: { usuarioId: null, nombre: 'QA abono al emitir', organizacionId: null, rol: 'Administrador' } };
  let cuerpo = 77990500;
  const RAZON = 'ZQXABONO QA SPA';

  const nuevoAbono = async (abono, { descripcion = `TRANSF DE ZQXABONO QA ${Date.now()}`, estado = 'PENDIENTE', empresaId = null } = {}) => (await q(
    `INSERT INTO movimientos_bancarios (empresa_id, banco, fecha, descripcion, abono, cargo, saldo, estado)
     VALUES ($1, 'BCI', CURRENT_DATE - 2, $2, $3, 0, 0, $4) RETURNING id`, [empresaId || propia.id, descripcion, abono, estado])).rows[0].id;

  // Lo mismo que hace el controlador tras el folio: robot (de mentira) + pagarAlEmitir.
  const emitirYPagar = async ({ movimientoId = null, neto = 50000, aceptarDiferencia = false, medio = 'transferencia', fecha = fechaAbono, abono = null, deps = {} } = {}) => {
    const { robot } = robotDeMentira(q);
    const rut = rutPrueba(++cuerpo);
    const [rutReceptor, dvReceptor] = rut.split('-');
    const r = await robot({ rutReceptor, dvReceptor, razonSocial: `${RAZON} ${cuerpo}`, organizacion_id: org, periodoServicio: HOY.slice(0, 7), producto: { nombre: 'Contabilidad', precio: String(neto) } }, {});
    const pago = movimientoId
      ? { medio, fecha, movimientoId, aceptarDiferencia, ...(abono ? { abono } : {}) }
      : { medio, fecha };
    const p = await dte.pagarAlEmitir(req, { folio: r.folio, organizacionId: org, pago }, deps);
    const { rows: [c] } = await q(
      `SELECT id, estado, medio_pago, to_char(fecha_pago AT TIME ZONE 'America/Santiago', 'YYYY-MM-DD') AS dia
         FROM cobro_mensual WHERE TRIM(folio) = $1 AND organizacion_id = $2`, [r.folio, org]);
    return { folio: r.folio, p, cobro: c };
  };
  const estadoMov = async (id) => (await q('SELECT estado FROM movimientos_bancarios WHERE id = $1', [id])).rows[0].estado;
  const ligas = async (id) => (await q('SELECT movimiento_id, cobro_id, monto FROM conciliacion_pago WHERE movimiento_id = $1', [id])).rows;

  before(async () => {
    tx = await abrirTransaccion(); q = tx.q; org = await orgVyO(q);
    req.user.organizacionId = org;
    propia = await pf.empresaPropia(org);
    assert.ok(propia, 'la organización V&O no tiene empresa propia (cartola de la oficina)');
    ({ rows: [{ id: empresa }] } = await q(
      `INSERT INTO empresa (razon_social, organizacion_id, activo, en_cartera) VALUES ($1, $2, true, true) RETURNING id`, [RAZON, org]));
    ({ rows: [{ d: fechaAbono }] } = await q(`SELECT to_char(CURRENT_DATE - 2, 'YYYY-MM-DD') AS d`));
  });
  after(async () => { await tx?.cerrar(); });

  test('AB04 P · neto 50.000: primero el abono de $59.500, con «justo lo que debe» y sin «anterior a la factura»', async () => {
    const id = await nuevoAbono(59500);
    const r = await pf.candidatosAntesDeEmitir({ organizacionId: org, empresaId: empresa, neto: 50000 });
    assert.equal(r.total, 59500);
    assert.equal(r.candidatos[0]?.id, id, 'el abono no salió primero');
    assert.ok(r.candidatos[0].razones.includes('El monto es justo lo que debe'));
    assert.ok(!r.candidatos.some((c) => c.razones.some((t) => /anterior a la factura/.test(t))));
    assert.ok(r.candidatos.every((c) => c.origen === 'banco'), 'solo abonos de la cartola');
    assert.equal(r.sugerido?.id, id, 'con la glosa que nombra a la empresa y el monto justo se sugiere');
    await q('UPDATE movimientos_bancarios SET estado = $2 WHERE id = $1', [id, 'IGNORADO']); // no estorba a los demás casos
  });

  test('AB05 C · no aparecen los CONCILIADOS ni los que ya registró la Operación Renta', async () => {
    const conciliado = await nuevoAbono(59500, { estado: 'CONCILIADO' });
    const deRenta = await nuevoAbono(59500);
    await q(`INSERT INTO renta_contrato (empresa_id, anio_tributario, organizacion_id, movimiento_id) VALUES ($1, 2099, $2, $3)`, [empresa, org, deRenta]);
    const r = await pf.candidatosAntesDeEmitir({ organizacionId: org, empresaId: empresa, neto: 50000 });
    const ids = r.candidatos.map((c) => c.id);
    assert.ok(!ids.includes(conciliado), 'apareció un abono conciliado');
    assert.ok(!ids.includes(deRenta), 'apareció un abono reservado por la renta');
  });

  test('AB06 C · una empresa de otra organización: 404', async () => {
    const { rows: [o] } = await q(`SELECT id FROM organizacion WHERE id <> $1 LIMIT 1`, [org]);
    const { rows: [otra] } = await q(`INSERT INTO empresa (razon_social, organizacion_id) VALUES ('AJENA QA SPA', $1) RETURNING id`, [o.id]);
    await assert.rejects(pf.candidatosAntesDeEmitir({ organizacionId: org, empresaId: otra.id, neto: 50000 }), (e) => e.status === 404);
  });

  test('AB07 C · revisar: un abono de otra empresa (404) y uno conciliado (409)', async () => {
    const ajeno = await nuevoAbono(59500, { empresaId: empresa });
    await assert.rejects(pf.revisarAbonoParaEmitir({ organizacionId: org, movimientoId: ajeno, total: 59500 }),
      (e) => e.status === 404 && /no está en la cartola de la oficina/.test(e.message));
    const conciliado = await nuevoAbono(59500, { estado: 'CONCILIADO' });
    await assert.rejects(pf.revisarAbonoParaEmitir({ organizacionId: org, movimientoId: conciliado, total: 59500 }),
      (e) => e.status === 409 && /ya está conciliado/.test(e.message));
  });

  test('AB08 C · el monto no calza y no se confirmó: 409 con la diferencia', async () => {
    const id = await nuevoAbono(50000);
    await assert.rejects(pf.revisarAbonoParaEmitir({ organizacionId: org, movimientoId: id, total: 59500 }),
      (e) => e.status === 409 && e.diferencia?.abono === 50000 && e.diferencia?.total === 59500 && /pago parcial/.test(e.message));
  });

  test('AB09 P · con la confirmación devuelve lo que falta', async () => {
    const id = await nuevoAbono(50000);
    const r = await pf.revisarAbonoParaEmitir({ organizacionId: org, movimientoId: id, total: 59500, aceptarDiferencia: true });
    assert.equal(r.falta, 9500);
    assert.equal(r.sobra, 0);
    assert.equal(r.fecha, fechaAbono);
  });

  let abonoAb10;
  test('AB10 P · emitir con el abono: PAGADA, transferencia, fecha del abono, CONCILIADO y una sola liga', async () => {
    abonoAb10 = await nuevoAbono(59500);
    const { folio, p, cobro } = await emitirYPagar({ movimientoId: abonoAb10 });
    assert.deepEqual([p.pagada, p.conciliada], [true, true], p.motivo);
    assert.deepEqual([cobro.estado, cobro.medio_pago, cobro.dia], ['PAGADA', 'transferencia', fechaAbono]);
    assert.equal(await estadoMov(abonoAb10), 'CONCILIADO');
    const l = await ligas(abonoAb10);
    assert.equal(l.length, 1);
    assert.equal(l[0].cobro_id, cobro.id);
    const { rows: [b] } = await q(`SELECT descripcion FROM bitacora_sistema WHERE descripcion LIKE $1 ORDER BY created_at DESC LIMIT 1`, [`%factura ${folio} %`]);
    assert.match(b?.descripcion || '', /conciliada con el abono/);
  });

  test('AB11 C · el mismo abono para otra factura: pagada sin conciliar, con aviso, y sigue una sola liga', async () => {
    assert.ok(abonoAb10, 'depende de AB10');
    const { p, cobro } = await emitirYPagar({ movimientoId: abonoAb10 });
    assert.equal(p.pagada, true);
    assert.equal(p.conciliada, false);
    assert.match(p.motivo, /no se pudo conciliar/);
    assert.equal(cobro.estado, 'PAGADA');
    assert.equal((await ligas(abonoAb10)).length, 1);
  });

  test('AB12 C · otro lo concilió entre revisar y emitir: pagada sin conciliar, con aviso', async () => {
    const id = await nuevoAbono(59500);
    await pf.revisarAbonoParaEmitir({ organizacionId: org, movimientoId: id, total: 59500 });
    await q(`UPDATE movimientos_bancarios SET estado = 'CONCILIADO' WHERE id = $1`, [id]);
    const { p, cobro } = await emitirYPagar({ movimientoId: id });
    assert.deepEqual([p.pagada, p.conciliada], [true, false]);
    assert.match(p.motivo, /Revisa el abono en Cobro del Mes › Marcar pagada/);
    assert.equal(cobro.estado, 'PAGADA');
    assert.equal((await ligas(id)).length, 0);
  });

  test('AB13 P · pago parcial confirmado (50.000 de 59.500): sigue pendiente con el abono ligado', async () => {
    const id = await nuevoAbono(50000);
    const abono = await pf.revisarAbonoParaEmitir({ organizacionId: org, movimientoId: id, total: 59500, aceptarDiferencia: true });
    const { p, cobro } = await emitirYPagar({ movimientoId: id, aceptarDiferencia: true, abono });
    assert.deepEqual([p.pagada, p.conciliada], [false, true]);
    assert.match(p.motivo, /pago parcial: faltan \$9\.500/);
    assert.equal(cobro.estado, 'PENDIENTE_PAGO');
    const { rows: ab } = await q('SELECT monto::int AS monto FROM cobro_abono WHERE cobro_id = $1', [cobro.id]);
    assert.deepEqual(ab.map((a) => a.monto), [50000]);
    assert.equal(await estadoMov(id), 'CONCILIADO');
  });

  test('AB14 P · sobra confirmada (70.000): PAGADA y $10.500 de saldo a favor', async () => {
    const id = await nuevoAbono(70000);
    const abono = await pf.revisarAbonoParaEmitir({ organizacionId: org, movimientoId: id, total: 59500, aceptarDiferencia: true });
    const { p, cobro } = await emitirYPagar({ movimientoId: id, aceptarDiferencia: true, abono });
    assert.deepEqual([p.pagada, p.conciliada], [true, true]);
    assert.equal(cobro.estado, 'PAGADA');
    const { rows: [sf] } = await q('SELECT monto::int AS monto FROM saldo_favor WHERE origen_cobro_id = $1', [cobro.id]);
    assert.equal(sf?.monto, 10500);
  });

  test('AB15 P · transferencia sin abono: como siempre (Y10), pagada sin conciliar y sin aviso', async () => {
    const { p, cobro } = await emitirYPagar({ fecha: HOY });
    assert.deepEqual([p.pagada, p.conciliada, p.motivo], [true, false, undefined]);
    assert.deepEqual([cobro.estado, cobro.medio_pago, cobro.dia], ['PAGADA', 'transferencia', HOY]);
    assert.equal((await q('SELECT count(*)::int AS n FROM conciliacion_pago WHERE cobro_id = $1', [cobro.id])).rows[0].n, 0);
  });

  test('AB16 P · efectivo y cheque: igual que hoy', async () => {
    for (const medio of ['efectivo', 'cheque']) {
      const { p, cobro } = await emitirYPagar({ medio, fecha: HOY });
      assert.deepEqual([p.pagada, p.conciliada], [true, false]);
      assert.deepEqual([cobro.estado, cobro.medio_pago], ['PAGADA', medio]);
    }
  });

  // --- El controlador, SIEMPRE con el robot reemplazado por un espía ---------
  const resFalsa = () => {
    const r = { statusCode: 200, body: null };
    r.status = (s) => { r.statusCode = s; return r; };
    r.json = (b) => { r.body = b; return r; };
    return r;
  };
  const conEspia = async (fn) => {
    assert.ok(dte.robotsEmision && typeof dte.robotsEmision.factura33 === 'function', 'falta el seam robotsEmision: no se llama al controlador sin él');
    const original = dte.robotsEmision.factura33;
    const llamadas = [];
    dte.robotsEmision.factura33 = async (...a) => { llamadas.push(a); throw Object.assign(new Error('espía: no se emite en pruebas'), { sinReintento: true }); };
    try { return { r: await fn(), llamadas }; } finally { dte.robotsEmision.factura33 = original; }
  };
  const cuerpoFactura = (movimientoId) => ({
    rutReceptor: '77990999', dvReceptor: '1', empresa_id: 'EXTERNO', razonSocial: 'QA ESPIA SPA',
    producto: { nombre: 'Contabilidad', precio: '50000' }, periodoServicio: HOY.slice(0, 7),
    pagoPrevio: { medio: 'transferencia', fecha: fechaAbono, movimientoId },
  });

  test('AB17 C · controlador: abono conciliado → 409 «La factura NO se emitió» y el robot no se llama', async () => {
    const id = await nuevoAbono(59500, { estado: 'CONCILIADO' });
    const { r, llamadas } = await conEspia(async () => {
      const res = resFalsa();
      await dte.emitirManualController({ body: cuerpoFactura(id), user: req.user }, res);
      return res;
    });
    assert.equal(r.statusCode, 409, JSON.stringify(r.body));
    assert.match(r.body.error, /^La factura NO se emitió: /);
    assert.equal(llamadas.length, 0);
  });

  test('AB18 C · controlador: abono que otra emisión tiene tomado → 409 y el robot no se llama', async () => {
    const id = await nuevoAbono(59500);
    assert.equal(aee.tomarAbono(id), true);
    try {
      const { r, llamadas } = await conEspia(async () => {
        const res = resFalsa();
        await dte.emitirManualController({ body: cuerpoFactura(id), user: req.user }, res);
        return res;
      });
      assert.equal(r.statusCode, 409, JSON.stringify(r.body));
      assert.match(r.body.error, /ya se está usando en otra factura/);
      assert.equal(llamadas.length, 0);
    } finally { aee.soltarAbono(id); }
  });

  // --- Hallazgos del QA independiente (11-12-2026) ---------------------------
  test('AB19 C · M1: parcial confirmado y otro concilió el abono durante la emisión → sigue PENDIENTE, sin abono, con aviso', async () => {
    const id = await nuevoAbono(50000);
    const abono = await pf.revisarAbonoParaEmitir({ organizacionId: org, movimientoId: id, total: 59500, aceptarDiferencia: true });
    await q(`UPDATE movimientos_bancarios SET estado = 'CONCILIADO' WHERE id = $1`, [id]);
    const { p, cobro } = await emitirYPagar({ movimientoId: id, aceptarDiferencia: true, abono });
    assert.deepEqual([p.pagada, p.conciliada], [false, false], p.motivo);
    assert.match(p.motivo || '', /el abono de \$50\.000 no se pudo ligar .*registra el pago parcial en Cobro del Mes/);
    assert.equal(cobro.estado, 'PENDIENTE_PAGO', 'se borró la deuda: quedó PAGADA entera');
    assert.equal((await q('SELECT count(*)::int AS n FROM cobro_abono WHERE cobro_id = $1', [cobro.id])).rows[0].n, 0);
  });

  test('AB20 C · M2: falla algo DESPUÉS de ligar → conciliada:true como la base, sin marcarPagadaAlEmitir', async () => {
    const id = await nuevoAbono(59500);
    const abono = await pf.revisarAbonoParaEmitir({ organizacionId: org, movimientoId: id, total: 59500 });
    const marcadas = [];
    const deps = {
      // El de verdad, pero lo que devuelve revienta al leerlo: simula un fallo posterior.
      pagarCobro: async (args) => {
        const r = await pf.pagarCobro(args);
        return { ...r, get aplicado() { throw new Error('falla después de ligar (QA)'); } };
      },
      marcarPagadaAlEmitir: async (...a) => { marcadas.push(a); return dte.marcarPagadaAlEmitir(...a); },
    };
    const { p, cobro } = await emitirYPagar({ movimientoId: id, abono, deps });
    assert.equal(p.conciliada, true, p.motivo);
    assert.equal(p.pagada, true);
    assert.match(p.motivo || '', /quedó conciliada .*revisa el detalle en Cobro del Mes/);
    assert.equal(cobro.estado, 'PAGADA');
    assert.equal(await estadoMov(id), 'CONCILIADO');
    assert.equal(marcadas.length, 0, 'cayó a marcarPagadaAlEmitir con el abono ya ligado');
  });

  test('AB21 P · controlador de punta a punta: conciliada, movimiento CONCILIADO y la reserva suelta (también tras un 502)', async () => {
    assert.ok(dte.robotsEmision && typeof dte.robotsEmision.factura33 === 'function', 'falta el seam robotsEmision');
    const id = await nuevoAbono(59500);
    const { robot, llamadas } = robotDeMentira(q);
    const original = dte.robotsEmision.factura33;
    dte.robotsEmision.factura33 = robot;
    const res = resFalsa();
    try {
      const [rutReceptor, dvReceptor] = rutPrueba(++cuerpo).split('-');
      await dte.emitirManualController({ body: { ...cuerpoFactura(id), rutReceptor, dvReceptor, razonSocial: `${RAZON} ${cuerpo}` }, user: req.user }, res);
    } finally { dte.robotsEmision.factura33 = original; }
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    assert.equal(llamadas.length, 1);
    assert.equal(res.body.conciliada, true, res.body.avisoPago);
    assert.equal(res.body.pagada, true);
    assert.equal(await estadoMov(id), 'CONCILIADO');
    assert.equal(aee.abonoEnEmision(id), false, 'la reserva quedó tomada tras el éxito');

    const id2 = await nuevoAbono(59500);
    const { r, llamadas: ll2 } = await conEspia(async () => {
      const res2 = resFalsa();
      await dte.emitirManualController({ body: cuerpoFactura(id2), user: req.user }, res2);
      return res2;
    });
    assert.equal(r.statusCode, 502, JSON.stringify(r.body));
    assert.equal(ll2.length, 1);
    assert.equal(aee.abonoEnEmision(id2), false, 'la reserva quedó tomada tras el 502');
    assert.equal(await estadoMov(id2), 'PENDIENTE');
  });

  test('AB22 P · tolerancia de $1: 59.501 contra 59.500 pasa; 59.502 pide confirmación', async () => {
    const a = await nuevoAbono(59501);
    const r = await pf.revisarAbonoParaEmitir({ organizacionId: org, movimientoId: a, total: 59500 });
    assert.deepEqual([r.sobra, r.falta, r.total], [0, 0, 59500]);
    const b = await nuevoAbono(59502);
    await assert.rejects(pf.revisarAbonoParaEmitir({ organizacionId: org, movimientoId: b, total: 59500 }),
      (e) => e.status === 409 && e.diferencia?.abono === 59502 && !/¿Confirmas\?/.test(e.message));
  });

  test('AB23 C · m1: «INVERSIONES BETA SPA» no recibe la pista con la glosa «TRANSF DE INVERSIONES ALFA»; «INVERSIONES ALFA SPA» sí', async () => {
    const id = await nuevoAbono(59500, { descripcion: `TRANSF DE INVERSIONES ALFA ${Date.now()}` });
    const empresaDe = async (razon) => (await q(
      `INSERT INTO empresa (razon_social, organizacion_id, activo, en_cartera) VALUES ($1, $2, true, true) RETURNING id`, [razon, org])).rows[0].id;
    const beta = await pf.candidatosAntesDeEmitir({ organizacionId: org, empresaId: await empresaDe('INVERSIONES BETA SPA'), neto: 50000 });
    const cb = beta.candidatos.find((c) => c.id === id);
    assert.ok(cb, 'el abono no está entre los candidatos');
    assert.ok(!cb.razones.some((t) => /La glosa nombra/.test(t)), `falso positivo: ${cb.razones.join(' · ')}`);
    const alfa = await pf.candidatosAntesDeEmitir({ organizacionId: org, empresaId: await empresaDe('INVERSIONES ALFA SPA'), neto: 50000 });
    assert.ok(alfa.candidatos.find((c) => c.id === id)?.razones.includes('La glosa nombra a INVERSIONES ALFA SPA'));
    await q(`UPDATE movimientos_bancarios SET estado = 'IGNORADO' WHERE id = $1`, [id]);
  });

  test('AB25 C · m3: la diferencia se confirmó contra $59.500 y el robot dejó la factura por $71.400 → no se liga a ciegas', async () => {
    const id = await nuevoAbono(50000);
    const abono = await pf.revisarAbonoParaEmitir({ organizacionId: org, movimientoId: id, total: 59500, aceptarDiferencia: true });
    const { p, cobro } = await emitirYPagar({ movimientoId: id, aceptarDiferencia: true, abono, neto: 60000 });
    assert.deepEqual([p.pagada, p.conciliada], [false, false], p.motivo);
    assert.match(p.motivo || '', /\$71\.400 .*\$59\.500.*registra el pago parcial/);
    assert.equal(cobro.estado, 'PENDIENTE_PAGO');
    assert.equal(await estadoMov(id), 'PENDIENTE');
  });

  test('AB24 C · m5: la revisión del abono se cae (error de base) → 503 «La factura NO se emitió» y el robot no se llama', async () => {
    assert.ok(dte.pasosAbono && typeof dte.pasosAbono.revisar === 'function', 'falta el seam pasosAbono');
    const id = await nuevoAbono(59500);
    const original = dte.pasosAbono.revisar;
    dte.pasosAbono.revisar = async () => { throw new Error('se cortó la conexión (QA)'); };
    try {
      const { r, llamadas } = await conEspia(async () => {
        const res = resFalsa();
        await dte.emitirManualController({ body: cuerpoFactura(id), user: req.user }, res);
        return res;
      });
      assert.equal(r.statusCode, 503, JSON.stringify(r.body));
      assert.match(r.body.error, /^La factura NO se emitió: no se pudo revisar el abono \(se cortó la conexión \(QA\)\)\. Intenta de nuevo\.$/);
      assert.equal(llamadas.length, 0);
      assert.equal(aee.abonoEnEmision(id), false);
    } finally { dte.pasosAbono.revisar = original; }
  });
});
