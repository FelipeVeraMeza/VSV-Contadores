// ============================================================================
// AUDITORÍA DE COMUNICACIONES · 02-10-2026
// ----------------------------------------------------------------------------
// Correo, bandeja, WhatsApp y reuniones. Ninguna prueba manda un correo ni un
// WhatsApp de verdad —tampoco corrida contra el código anterior—: lo que toca
// envíos se prueba por sus validaciones previas, y lo de WhatsApp sobre una
// sesión FALSA que se crea y se borra acá, sin credenciales ni socket.
//
// Todo lo creado lleva la marca MARCA y se borra al terminar.
// ============================================================================
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { pedir, pool, cerrar, alTerminar, sesionDe } from '../arnes.mjs';
import {
  CAMPOS, armarHtml, armarRemitente, tokenBaja, leerTokenBaja,
  progresoCampana, estadoCampana, enviarCampana,
} from '../../src/controllers/correos.controllers.js';
import * as repo from '../../src/services/whatsapp/whatsappRepo.js';
import * as cheerio from 'cheerio';

after(cerrar);

const MARCA = `QA-com-${Date.now().toString(36)}`;
const campo = (marca) => CAMPOS.find(c => c.marca === marca);

// ── Correo · lo que se arma sin mandar nada ─────────────────────────────────
describe('Correo · armado', () => {
  test('un enlace con comillas no inyecta atributos en el <a>', () => {
    const html = armarHtml('mira [aquí](https://x.cl/"onmouseover="alert(1))', '', null, null);
    // Se mira con un parser, como lo leería un cliente de correo: lo que cuenta
    // es qué ATRIBUTOS tiene el <a>, no si el texto aparece dentro del href.
    const $ = cheerio.load(html);
    const atributos = $('a').toArray().flatMap(a => Object.keys(a.attribs));
    assert.ok(!atributos.some(n => n.startsWith('on')), `quedó un atributo inyectado: ${atributos.join(', ')}`);
  });

  test('un nombre con coma va entre comillas en el remitente', () => {
    const r = armarRemitente({ nombre: 'Olivos, Matías', correo_remitente: 'm@vsvconsultores.com' });
    assert.equal(r, '"Olivos, Matías" <m@vsvconsultores.com>');
  });

  test('el remitente usa el nombre que puso la persona, no el de la cuenta (18-11)', () => {
    const base = { nombre: 'VICTOR IGNACIO VOLLAIRE SILVA', correo_remitente: 'victor.vollaire@vsvconsultores.com' };
    assert.equal(armarRemitente({ ...base, nombre_remitente: 'Víctor Vollaire' }), '"Víctor Vollaire" <victor.vollaire@vsvconsultores.com>');
    assert.equal(armarRemitente({ ...base, nombre_remitente: null }), '"VICTOR IGNACIO VOLLAIRE SILVA" <victor.vollaire@vsvconsultores.com>', 'sin nombre propio, el de la cuenta');
  });

  test('el enlace de baja sirve para todas las direcciones del correo', () => {
    const t = tokenBaja(['a@x.cl', 'B@x.cl'], 'org-1');
    const d = leerTokenBaja(t);
    assert.deepEqual(d.correos, ['a@x.cl', 'b@x.cl']);
    assert.equal(d.correo, 'a@x.cl', 'los enlaces viejos (una dirección) tienen que seguir sirviendo');
    assert.equal(leerTokenBaja(t.replace(/.$/, c => (c === 'A' ? 'B' : 'A'))), null, 'un token alterado no puede servir');
  });
});

describe('Correo · montos de cobranza', () => {
  const fila = (extra) => ({ folio_impago: '100', cobro_impago: 'x', esperado_impago: 50000,
                             monto_impago: 50000, anulado_impago: 0, tipo_dte_impago: '33', abonado_impago: 0, ...extra });

  test('una factura afecta: neto + 19%', () => {
    assert.equal(campo('monto_total').valor(fila()), '$59.500');
  });
  test('una nota de crédito descuenta antes del IVA', () => {
    assert.equal(campo('monto_neto').valor(fila({ anulado_impago: 20000 })), '$30.000');
    assert.equal(campo('monto_total').valor(fila({ anulado_impago: 20000 })), '$35.700');
  });
  test('una exenta no lleva IVA', () => {
    assert.equal(campo('monto_total').valor(fila({ tipo_dte_impago: '34' })), '$50.000');
  });
  test('{{saldo}} descuenta lo abonado', () => {
    assert.equal(campo('saldo').valor(fila({ abonado_impago: 29500 })), '$30.000');
  });
  test('«quiénes deben» usa la misma cuenta (con IVA, notas de crédito y abonos)', async () => {
    const r = await pedir('/correos/impagas');
    assert.equal(r.estado, 200);
    const e = (r.datos.empresas || [])[0];
    if (!e) return;
    const { rows: [b] } = await pool.query(
      `SELECT COALESCE(SUM(GREATEST(0,
                ROUND(CASE WHEN cm.monto_facturado IS NULL THEN cm.monto_esperado
                           ELSE GREATEST(0, cm.monto_facturado - COALESCE(cm.monto_anulado, 0)) END
                      * CASE WHEN cm.tipo_dte::text IN ('34','41') THEN 1 ELSE 1.19 END)
                - COALESCE((SELECT SUM(a.monto) FROM cobro_abono a WHERE a.cobro_id = cm.id), 0))), 0)::float AS total
         FROM cobro_mensual cm WHERE cm.empresa_id = $1 AND cm.estado = 'PENDIENTE_PAGO'`, [e.id]);
    assert.equal(Math.round(e.total), Math.round(b.total), `${e.razonSocial}: pantalla ${e.total}, regla ${b.total}`);
  });
});

describe('Correo · campañas', () => {
  test('la vista previa con un id que no es UUID no responde 500', async () => {
    const r = await pedir('/correos/campana/preview', { metodo: 'POST', cuerpo: { empresaIds: ['xyz'], asunto: 'a', cuerpo: 'b' } });
    assert.equal(r.estado, 400, `respondió ${r.estado}`);
  });

  test('el avance de una campaña de OTRA organización no se ve', async () => {
    const antes = { ...estadoCampana };
    Object.assign(estadoCampana, { activo: true, organizacionId: '00000000-0000-0000-0000-000000000001',
                                   empresaActual: 'EMPRESA AJENA', total: 9 });
    try {
      let enviado = null;
      progresoCampana({ user: { organizacionId: '00000000-0000-0000-0000-000000000002' } },
                      { json: (x) => { enviado = x; } });
      assert.equal(enviado.activo, false);
      assert.ok(!JSON.stringify(enviado).includes('EMPRESA AJENA'), 'se filtró la empresa que está recibiendo');
    } finally {
      Object.assign(estadoCampana, antes);
    }
  });

  test('dos envíos simultáneos no pasan los dos', async () => {
    // Se llama al controlador dos veces SIN esperar entre una y otra, dentro de
    // este mismo proceso: así el solapamiento está garantizado. Por HTTP
    // dependía de que el servidor recibiera las peticiones a la vez, y a veces
    // las atendía en fila y la prueba no medía nada. Sin destinatarios: el que
    // gana el turno termina en 400 sin mandar nada.
    const s = await sesionDe();
    const req = () => ({
      user: { usuarioId: s.usuario_id, organizacionId: s.organizacion_id, nombre: 'QA', rol: 'Administrador' },
      body: { empresaIds: [], asunto: `${MARCA} carrera`, cuerpo: 'x', soloPrueba: true, correoPrueba: 'qa@ejemplo.cl' },
    });
    const respuesta = () => {
      const r = { estado: 200 };
      r.status = (c) => { r.estado = c; return r; };
      r.json = () => r;
      return r;
    };
    const [a, b] = [respuesta(), respuesta()];
    await Promise.all([enviarCampana(req(), a), enviarCampana(req(), b)]);
    const estados = [a.estado, b.estado].sort();
    if (estados.includes(503)) {
      console.log('  ℹ este proceso no tiene vía de correo configurada: no se pudo medir la carrera');
      return;
    }
    assert.deepEqual(estados, [400, 409], `respondieron ${estados.join(' y ')}`);
  });
});

// ── Bandeja de entrada ──────────────────────────────────────────────────────
describe('Bandeja · correo entrante hostil', () => {
  test('un correo de solo texto con etiquetas llega escapado, no como HTML', async () => {
    const s = await sesionDe();
    const { rows: [c] } = await pool.query(
      `INSERT INTO correo_recibido (organizacion_id, buzon, uid, uid_validity, de_correo, asunto, cuerpo_texto, cuerpo_html)
       VALUES ($1, $2, 1, 1, 'atacante@ejemplo.cl', $3, '<p><img src=x onerror=alert(1)>hola</p>', NULL) RETURNING id`,
      [s.organizacion_id, MARCA, `${MARCA} hostil`]);
    alTerminar(() => pool.query('DELETE FROM correo_recibido WHERE buzon = $1', [MARCA]));
    const r = await pedir(`/correos/bandeja/${c.id}`);
    assert.equal(r.estado, 200);
    const html = r.datos.correo.cuerpo_html || '';
    assert.ok(!/<img/i.test(html) && !/onerror=/i.test(html.replace(/&lt;[^]*?&gt;/g, '')),
      `el texto se entregaría como HTML ejecutable: ${html}`);
    assert.match(html, /&lt;img/, 'el texto debería verse tal cual, escapado');
  });
});

// ── WhatsApp, sobre una sesión falsa ────────────────────────────────────────
describe('WhatsApp', () => {
  let sesionId = null, convId = null;
  const preparar = async () => {
    if (sesionId) return;
    const s = await sesionDe();
    const { rows: [x] } = await pool.query(
      // Con dueño: desde el 05-10-2026 cada WhatsApp es de quien lo vinculó, y
      // una sesión sin dueño no la puede tocar nadie (respondería 403).
      `INSERT INTO whatsapp_sesion (organizacion_id, nombre, activo, estado, creado_por) VALUES ($1, $2, true, 'desconectado', $3) RETURNING id`,
      [s.organizacion_id, MARCA, s.usuario_id]);
    sesionId = x.id;
    const { rows: [c] } = await pool.query(
      `INSERT INTO whatsapp_conversacion (sesion_id, jid, telefono) VALUES ($1, '56900000000@s.whatsapp.net', '56900000000') RETURNING id`,
      [sesionId]);
    convId = c.id;
    alTerminar(async () => {
      await pool.query('DELETE FROM whatsapp_mensaje WHERE conversacion_id = $1', [convId]);
      await pool.query('DELETE FROM whatsapp_conversacion WHERE id = $1', [convId]);
      await pool.query('DELETE FROM whatsapp_sesion WHERE id = $1', [sesionId]);
    });
  };

  test('el texto "false" no enciende la IA', async () => {
    await preparar();
    const r = await pedir(`/whatsapp/sesiones/${sesionId}/auto`, { metodo: 'PATCH', cuerpo: { activo: 'false' } });
    const { rows: [s] } = await pool.query('SELECT auto_ia FROM whatsapp_sesion WHERE id = $1', [sesionId]);
    assert.ok(r.estado === 400 && s.auto_ia !== true, `respondió ${r.estado} y auto_ia quedó en ${s.auto_ia}`);
  });

  test('un mensaje repetido no suma dos veces a los no leídos', async () => {
    await preparar();
    const msg = { conversacionId: convId, direccion: 'in', cuerpo: 'hola', waMessageId: `${MARCA}-1` };
    await repo.guardarMensaje(msg);
    await repo.guardarMensaje(msg);   // WhatsApp lo vuelve a entregar al reconectar
    const { rows: [c] } = await pool.query('SELECT no_leidos FROM whatsapp_conversacion WHERE id = $1', [convId]);
    assert.equal(c.no_leidos, 1, `quedaron ${c.no_leidos} no leídos por un solo mensaje`);
  });

  test('vincular con un id que no es UUID no responde 500', async () => {
    await preparar();
    const r = await pedir(`/whatsapp/conversaciones/${convId}/cliente`, { metodo: 'PATCH', cuerpo: { empresaId: 'xyz' } });
    assert.equal(r.estado, 404, `respondió ${r.estado}`);
  });

  test('el conocimiento con un sesionId inválido no responde 500', async () => {
    const r = await pedir('/whatsapp/conocimiento?sesionId=xyz');
    assert.equal(r.estado, 200, `respondió ${r.estado}`);
  });
});

// ── Reuniones ───────────────────────────────────────────────────────────────
describe('Reuniones', () => {
  alTerminar(() => pool.query('DELETE FROM reunion WHERE titulo LIKE $1', [`${MARCA}%`]));
  const crear = async (extra = {}) => {
    const r = await pedir('/reuniones', { metodo: 'POST', cuerpo: { titulo: `${MARCA} reunión`, iniciaAt: '2030-01-10T15:30', ...extra } });
    assert.equal(r.estado, 201, JSON.stringify(r.datos));
    return r.datos.reunion;
  };

  test('la hora del formulario se agenda en hora de Chile', async () => {
    const r = await crear();
    const { rows: [x] } = await pool.query('SELECT inicia_at FROM reunion WHERE id = $1', [r.id]);
    assert.equal(new Date(x.inicia_at).toISOString(), '2030-01-10T18:30:00.000Z',
      'las 15:30 del formulario quedaron como 15:30 UTC (12:30 en Chile)');
  });

  test('un invitado con id inválido responde 400, no 500', async () => {
    const r = await pedir('/reuniones', { metodo: 'POST', cuerpo: { titulo: `${MARCA} x`, participantes: ['xyz'] } });
    assert.equal(r.estado, 400, `respondió ${r.estado}`);
  });

  test('entrar a una reunión terminada no la reabre', async () => {
    const r = await crear();
    await pool.query(`UPDATE reunion SET estado = 'terminada', terminada_at = NOW() WHERE id = $1`, [r.id]);
    const e = await pedir(`/reuniones/${r.id}/entrar`, { metodo: 'POST' });
    assert.equal(e.estado, 200);
    const { rows: [x] } = await pool.query('SELECT estado FROM reunion WHERE id = $1', [r.id]);
    assert.equal(x.estado, 'terminada', 'la reunión de ayer volvió a quedar «en curso»');
  });

  test('una reunión terminada no se puede cancelar', async () => {
    const r = await crear();
    await pool.query(`UPDATE reunion SET estado = 'terminada', terminada_at = NOW() WHERE id = $1`, [r.id]);
    const c = await pedir(`/reuniones/${r.id}/cancelar`, { metodo: 'POST' });
    assert.notEqual(c.estado, 200, 'se canceló una reunión que ya se hizo');
  });

  test('una reunión cancelada no se da por realizada', async () => {
    const r = await crear();
    await pool.query(`UPDATE reunion SET estado = 'cancelada' WHERE id = $1`, [r.id]);
    const t = await pedir(`/reuniones/${r.id}/terminar`, { metodo: 'POST', cuerpo: {} });
    assert.equal(t.estado, 409, `respondió ${t.estado}`);
  });

  test('un filtro de fecha inválido no tumba el calendario', async () => {
    const r = await pedir('/reuniones?cuando=todas&desde=basura&hasta=tampoco');
    assert.equal(r.estado, 200, `respondió ${r.estado}`);
  });
});
