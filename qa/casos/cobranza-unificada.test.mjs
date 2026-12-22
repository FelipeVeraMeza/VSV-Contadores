// ============================================================================
// COBRANZA · Cobro del Mes + Envío de facturas en UNA pantalla · 21-12-2026
// ----------------------------------------------------------------------------
// Felipe: «cobro del mes y envío de facturas deben ser 1 solo y se debe llamar
// cobranza». Lo que se cuida acá:
//   · cada cobro dice si la factura le llegó al cliente, y no se inventa un
//     «nunca se envió» para facturas anteriores al registro de correos
//   · no se perdió ninguna función de la pantalla que desapareció
//   · ningún correo sale «a todos» ni a filas que no se ven
//   · la planilla de deudores marca SOLO el mes que se está mirando
//   · los enlaces viejos siguen llegando a destino
// Lee la base; no escribe ni envía nada.
// ============================================================================
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { pool, cerrar } from '../arnes.mjs';
import { listarCobros, conciliarCobranza } from '../../src/controllers/cobros.controllers.js';
import {
  envioDe, correoConProblema, puedeEnviarFactura, enPlazo, correoValido, correoParaEnviar,
  itemDeReenvio, filaSinCobro, traducirEnlaceViejo,
} from '../../src/lib/envioFactura.js';
import { cruzarPlanilla } from '../../src/lib/planillaCobranza.js';

after(cerrar);

const leer = (r) => readFile(new URL(`../../src/${r}`, import.meta.url), 'utf8');
const llamar = async (fn, req) => {
  let status = 200, cuerpo;
  const res = { status: (s) => { status = s; return res; }, json: (d) => { cuerpo = d; return res; } };
  await fn(req, res);
  return { status, cuerpo };
};
const emitida = (x = {}) => ({ folio: '1700', estado: 'PENDIENTE_PAGO', fechaEmision: '2026-10-28T12:00:00Z', correo: 'a@b.cl', correoEnvio: null, ...x });

describe('El correo de cada factura', () => {
  test('sin emitir o anulada: no corresponde mandar nada', () => {
    assert.equal(envioDe({ estado: 'POR_EMITIR', folio: null }), null);
    assert.equal(envioDe(emitida({ estado: 'ANULADA' })), null);
    assert.equal(correoConProblema(emitida({ estado: 'ANULADA', correoEnvio: { estado: 'fallido' } })), false);
    assert.equal(puedeEnviarFactura(emitida({ estado: 'ANULADA' })), false);
  });

  test('LO QUE PASÓ EL 21-12: una factura anterior al registro NO se acusa de «nunca enviada»', () => {
    const vieja = emitida({ folio: '1128', fechaEmision: '2026-06-16T21:34:38Z' });
    assert.equal(envioDe(vieja).estado, 'sin_registro');
    assert.equal(correoConProblema(vieja), false);
    // La 1221 se emitió el 30-06 con el facturador individual, que no anotaba
    // envíos hasta el 11-08: tampoco se sabe.
    assert.equal(envioDe(emitida({ folio: '1221', fechaEmision: '2026-06-30T16:27:50Z' })).estado, 'sin_registro');
    // Desde entonces todo queda anotado: sin registro = no se mandó.
    assert.equal(envioDe(emitida({ fechaEmision: '2026-08-12T12:00:00Z' })).estado, 'pendiente');
  });

  test('enviada, fallida y sin enviar', () => {
    assert.equal(envioDe(emitida({ correoEnvio: { estado: 'enviado', fecha: '2026-10-28T22:00:00Z' } })).estado, 'enviado');
    assert.equal(correoConProblema(emitida({ correoEnvio: { estado: 'enviado' } })), false);
    assert.equal(correoConProblema(emitida({ correoEnvio: { estado: 'fallido', motivo: 'rebotó' } })), true);
    assert.equal(correoConProblema(emitida()), true);
  });

  test('falló por falta de correo y la ficha ya lo tiene: lo dice', () => {
    const e = envioDe(emitida({ correoEnvio: { estado: 'fallido', motivo: 'El cliente no tiene correo cargado', correo: 'No_encontrado@falta_correo.cl' } }));
    assert.match(e.motivo, /Ya tiene correo en su ficha \(a@b\.cl\)/);
  });

  test('el reenvío usa la dirección buena, nunca el marcador de «falta correo»', () => {
    assert.equal(correoValido('No_encontrado@falta_correo.cl'), false);
    assert.equal(correoValido('a@b.cl; c@d.cl'), true);
    const c = emitida({ razonSocial: 'X SPA', rut: '1-9', correoEnvio: { correo: 'No_encontrado@falta_correo.cl', datos: { correo: 'No_encontrado@falta_correo.cl', glosa: 'g' } } });
    assert.equal(correoParaEnviar(c), 'a@b.cl');
    assert.deepEqual(itemDeReenvio(c), { folio: '1700', datos: { correo: 'a@b.cl', glosa: 'g', razonSocial: 'X SPA', rut: '1-9' } });
  });

  test('en plazo ≠ vencida', () => {
    assert.equal(enPlazo(emitida({ vencido: false })), true);
    assert.equal(enPlazo(emitida({ vencido: true })), false);
    assert.equal(enPlazo(emitida({ estado: 'PAGADA' })), false);
  });

  test('una factura sin cobro se ve y se puede enviar, pero no suma deuda', () => {
    const f = filaSinCobro({ folio: 1724, estado: 'pendiente', razonSocial: 'X', montoFactura: 59500, fecha: '2026-11-30T12:00:00Z', correo: 'a@b.cl' });
    assert.equal(f.sinCobro, true);
    assert.equal(f.falta, 0);
    assert.equal(puedeEnviarFactura(f), true);
    assert.equal(envioDe(f).estado, 'pendiente');
  });
});

describe('El servidor manda el pago y el correo en la misma fila', () => {
  test('cada cobro trae el envío de SU folio, sin duplicar filas', async () => {
    const { rows: [m] } = await pool.query(
      `SELECT organizacion_id AS org, to_char(periodo, 'YYYY-MM') AS periodo, count(*)::int AS n FROM cobro_mensual
        WHERE estado IN ('PAGADA','PENDIENTE_PAGO') AND organizacion_id IS NOT NULL AND periodo >= '2026-07-01' AND es_prueba IS NOT TRUE
        GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 1`);
    const { status, cuerpo } = await llamar(listarCobros, { user: { organizacionId: m.org }, query: { periodo: m.periodo } });
    assert.equal(status, 200);
    assert.equal(new Set(cuerpo.cobros.map((c) => c.id)).size, cuerpo.cobros.length, 'el cruce con los correos duplicó cobros');
    const { rows: [n] } = await pool.query(
      `SELECT count(*)::int AS n FROM cobro_mensual cm JOIN empresa e ON e.id = cm.empresa_id
        WHERE cm.organizacion_id = $1 AND cm.periodo = $2::date AND cm.es_prueba IS NOT TRUE`, [m.org, `${m.periodo}-01`]);
    assert.equal(cuerpo.cobros.length, n.n);

    const folios = cuerpo.cobros.filter((c) => c.folio).map((c) => String(c.folio).trim());
    const { rows } = await pool.query('SELECT folio, estado FROM correos_facturas WHERE folio = ANY($1) AND organizacion_id = $2', [folios, m.org]);
    const real = new Map(rows.map((r) => [r.folio, r.estado]));
    assert.ok(real.size > 0, 'el mes no tiene envíos: la prueba no estaría midiendo nada');
    for (const c of cuerpo.cobros.filter((x) => x.folio)) {
      assert.equal(c.correoEnvio?.estado || null, real.get(String(c.folio).trim()) || null, `folio ${c.folio}`);
    }
  });

  test('las vencidas de todos los meses también lo traen', async () => {
    const { rows: [o] } = await pool.query(`SELECT organizacion_id AS org FROM cobro_mensual WHERE organizacion_id IS NOT NULL GROUP BY 1 ORDER BY count(*) DESC LIMIT 1`);
    const { cuerpo } = await llamar(listarCobros, { user: { organizacionId: o.org }, query: { vencidos: 'true' } });
    for (const c of cuerpo.cobros) assert.ok('correoEnvio' in c);
  });
});

describe('Planilla de deudores', () => {
  const cobros = [
    { rut: '76.111.111-1', folio: '1', estado: 'PENDIENTE_PAGO' },
    { rut: '76.222.222-2', folio: '2', estado: 'PENDIENTE_PAGO' },
    { rut: '76.333.333-3', folio: null, estado: 'POR_EMITIR' },
  ];
  test('cruza por RUT sin importar puntos ni guion', () => {
    const r = cruzarPlanilla([{ RUT: '761111111', 'Razón social': 'UNO' }], cobros);
    assert.deepEqual(r.deben.map((c) => c.folio), ['1']);
  });
  test('LOS QUE NO CALZAN IGUAL VIAJAN: un deudor sin factura este mes no se da por pagado', () => {
    const r = cruzarPlanilla([{ RUT: '76.111.111-1' }, { RUT: '76.333.333-3' }, { RUT: '99.999.999-9' }], cobros);
    assert.deepEqual(r.ruts, ['761111111', '763333333', '999999999']);
    assert.equal(r.sinCobro.length, 2);
  });
  test('vacía, sin columna de RUT o con la columna en blanco: no sigue', () => {
    assert.throws(() => cruzarPlanilla([], cobros), /vacía/);
    assert.throws(() => cruzarPlanilla([{ Nombre: 'x' }], cobros), /no tiene una columna de RUT/);
    assert.throws(() => cruzarPlanilla([{ RUT: null }], cobros), /está vacía/);
  });
  test('la simulación se hace sobre el mes pedido, no sobre «el último»', async () => {
    const { rows } = await pool.query(
      `SELECT cm.organizacion_id AS org, to_char(cm.periodo, 'YYYY-MM') AS periodo, count(*)::int AS n FROM cobro_mensual cm JOIN empresa e ON e.id = cm.empresa_id
        WHERE cm.estado IN ('PENDIENTE_PAGO','PENDIENTE_RECIBO') AND cm.organizacion_id IS NOT NULL GROUP BY 1, 2 ORDER BY 2 LIMIT 1`);
    if (!rows.length) return console.log('      ℹ no hay pendientes: no medible');
    // Un RUT que existe pero no debe ese mes: la simulación (no escribe) cuenta todo lo pendiente del mes.
    const { rows: [e] } = await pool.query(
      `SELECT rut_encrypted FROM empresa WHERE organizacion_id = $1 AND rut_encrypted IS NOT NULL AND id NOT IN
        (SELECT empresa_id FROM cobro_mensual WHERE periodo = $2::date AND estado IN ('PENDIENTE_PAGO','PENDIENTE_RECIBO')) LIMIT 1`, [rows[0].org, `${rows[0].periodo}-01`]);
    const { decrypt } = await import('../../src/utils/crypto.js');
    if (!e) return console.log('      ℹ sin un RUT de control: no medible');
    const { cuerpo } = await llamar(conciliarCobranza, { user: { organizacionId: rows[0].org }, body: { rutsQueDeben: [decrypt(e.rut_encrypted)], periodo: rows[0].periodo, simular: true } });
    assert.equal(cuerpo.simulado, true);
    assert.equal(cuerpo.periodo, rows[0].periodo);
    assert.equal(cuerpo.seMarcarianPagados, rows[0].n);
  });
  test('la pantalla manda siempre el mes y todos los RUT', async () => {
    const p = await leer('components/facturacion/cobranza/PlanillaCobranza.jsx');
    assert.equal((p.match(/conciliarCobranzaApi\(sessionId, (cruce|vista)\.ruts, \{ simular: (true|false), periodo/g) || []).length, 2);
  });
});

describe('Enlaces viejos', () => {
  test('Cobro del Mes y Envío de facturas llegan a Cobranza con su filtro', () => {
    assert.equal(traducirEnlaceViejo('?sub=cobros'), 'sub=cobranza');
    assert.equal(traducirEnlaceViejo('?sub=cobros&periodo=2026-10&filtro=VENCIDOS'), 'sub=cobranza&periodo=2026-10&filtro=VENCIDOS');
    assert.equal(traducirEnlaceViejo('?sub=envios'), 'sub=cobranza&filtro=PENDIENTE_PAGO');
    assert.equal(traducirEnlaceViejo('?sub=envios&pago=correo&envio=fallido'), 'sub=cobranza&envio=fallido&filtro=CORREO');
    assert.equal(traducirEnlaceViejo('?sub=correos'), 'sub=cobranza&filtro=PENDIENTE_PAGO');
  });
  test('los demás no se tocan', () => {
    for (const s of ['', '?sub=cobranza&filtro=PAGADA', '?sub=emision', '?sub=dashboard']) assert.equal(traducirEnlaceViejo(s), null);
  });
  test('en el menú hay UNA entrada y nadie enlaza a las pantallas que ya no existen', async () => {
    const menu = await leer('components/MainPage.jsx');
    assert.match(menu, /id: 'cobranza',\s+name: 'Cobranza'/);
    assert.doesNotMatch(menu, /name: '(Cobro del Mes|Envío de facturas)'/);
    assert.equal(existsSync(new URL('../../src/components/facturacion/tabs/CorreoMasivo.jsx', import.meta.url)), false);
    for (const f of ['components/Comunicaciones.jsx', 'components/crm/modals/ClientDetailDrawer.jsx',
      'components/facturacion/tabs/FacturacionDashboard.jsx', 'components/facturacion/cobranza/IndicadoresCobranza.jsx']) {
      assert.doesNotMatch(await leer(f), /sub=(cobros|envios)/, f);
    }
  });
});

describe('Ningún correo de más', () => {
  test('todo envío lleva una lista de folios: con la lista vacía el servidor escribe a TODOS', async () => {
    const h = await leer('components/facturacion/cobranza/useCorreosCobranza.jsx');
    assert.match(h, /if \(!folios\.length\) return/);
    assert.match(h, /apiDTE\.enviarRecordatorios\(folios, tipo, fecha, forzar\)/);
    assert.match(h, /apiDTE\.previewRecordatorios\(folios, tipo, fecha, forzar\)/);
    // La suspensión y las tandas grandes muestran la lista antes.
    assert.match(h, /tipo === 'recordatorio' && prev\.total <= MAX_SIN_PREGUNTA && !avisos\.length/);
  });
  test('las acciones van solo a lo marcado que se ve, y el atajo no marca pagadas', async () => {
    const p = await leer('components/facturacion/tabs/CobrosMensuales.jsx');
    assert.match(p, /const marcadosLista = filtrados\.filter\(c => marcados\.has\(c\.id\)\);/);
    assert.match(p, /correoConProblema\(c\) && c\.estado !== 'PAGADA'/);
    assert.match(p, /suspender: marcadosLista\.filter\(c => c\.vencido && c\.folio\)/);
  });
  test('el WhatsApp siempre lo aprieta una persona, de a un cliente', async () => {
    const w = await leer('components/facturacion/cobranza/WhatsappCobranza.jsx');
    assert.equal((w.match(/enviarWhatsappCobranza\(/g) || []).length, 1);
    assert.match(w, /if \(!listo \|\| !sesion \|\| enviando\) return;/);
    assert.match(w, /s\.estado === 'conectado'/);
  });
});
