// ============================================================================
// ¿ESTE WHATSAPP NUEVO ES UN PROSPECTO? · 23-10-2026
// ----------------------------------------------------------------------------
// Antes: todo número nuevo era prospecto (75 en la lista, casi todos amigos y
// familia del WhatsApp personal, 74 «atrasados»). Ahora la IA califica y solo
// el interés real pasa a Prospectos (o queda «por confirmar»).
// Parte 1 · reglas puras · Parte 2 · el orquestador con una IA de mentira (sin
// base) · Parte 3 · contra la base, en una transacción que se deshace.
// P = caso a favor · C = caso en contra
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import 'dotenv/config';
import {
  pareceComercial, esSoloSaludo, debeCalificar, normalizarCalificacion, calificacionHeuristica,
  decidirProspecto, proximoContacto, transcripcion, propuestaParaExistente,
} from '../../src/lib/calificacionWhatsapp.js';
import { calificarSiCorresponde } from '../../src/services/whatsapp/calificacion.js';

describe('Reglas', () => {
  test('P01 · «cuánto cuesta la oficina virtual» suena comercial; «hola» y «jaja» no', () => {
    assert.ok(pareceComercial('Hola, ¿cuánto cuesta la oficina virtual?'));
    assert.ok(pareceComercial('quiero crear una empresa'));
    assert.equal(pareceComercial('jaja te veo el sábado'), false);
    assert.ok(esSoloSaludo('Hola!!'));
    assert.ok(esSoloSaludo('jajaja'));
    assert.equal(esSoloSaludo('hola necesito contador'), false);
  });
  test('P02 · cuándo se le pregunta a la IA: al sonar comercial o en los hitos 3, 6, 12, 25', () => {
    assert.equal(debeCalificar({ calif_mensajes: 1 }, 'hola'), false);
    assert.equal(debeCalificar({ calif_mensajes: 1 }, 'precio de la contabilidad?'), true);
    assert.equal(debeCalificar({ calif_mensajes: 3 }, 'ok'), true);
  });
  test('C03 · decidida (confirmado/descartado) no se vuelve a calificar; recién calificada, tampoco', () => {
    assert.equal(debeCalificar({ calif_estado: 'descartado', calif_mensajes: 3 }, 'precio?'), false);
    assert.equal(debeCalificar({ calif_at: new Date(), calif_mensajes: 2 }, 'precio?', Date.now()), false);
  });
  test('C04 · lo que devuelve la IA se limpia: nada de tipos inventados', () => {
    const c = normalizarCalificacion({ tipo: 'vip', confianza: 'total', razon: 'x', proximo_contacto_dias: 90 });
    assert.deepEqual([c.tipo, c.confianza, c.proximoDias], ['sin_datos', 'baja', 30]);
    assert.equal(normalizarCalificacion({ tipo: 'personal', confianza: 'alta', necesidad: 'algo' }).necesidad, null);
  });
  test('P05 · qué hacer: interés alta + automático → prospecto; con aprobación → por confirmar', () => {
    assert.deepEqual(decidirProspecto({ tipo: 'interes', confianza: 'alta' }, 'automatico'), { estado: 'confirmado', crearProspecto: true });
    assert.deepEqual(decidirProspecto({ tipo: 'interes', confianza: 'alta' }, 'aprobacion'), { estado: 'por_confirmar', crearProspecto: false });
    assert.deepEqual(decidirProspecto({ tipo: 'interes', confianza: 'media' }, 'automatico'), { estado: 'por_confirmar', crearProspecto: false });
  });
  test('C06 · personal, spam, proveedor, baja confianza o modo «nunca» → nada', () => {
    for (const t of ['personal', 'spam', 'proveedor', 'cliente', 'sin_datos']) assert.equal(decidirProspecto({ tipo: t, confianza: 'alta' }, 'automatico').estado, null);
    assert.equal(decidirProspecto({ tipo: 'interes', confianza: 'baja' }, 'automatico').estado, null);
    assert.equal(decidirProspecto({ tipo: 'interes', confianza: 'alta' }, 'nunca').estado, null);
  });
  test('P07 · próximo contacto real (no «hoy» a todos) y nunca en domingo', () => {
    assert.equal(proximoContacto(1, '2026-10-23'), '2026-10-24');      // viernes → sábado
    assert.equal(proximoContacto(2, '2026-10-23'), '2026-10-26');      // domingo → lunes
    assert.equal(proximoContacto(null, '2026-10-23'), null);
  });
  test('P08 · sin IA, la regla simple solo sugiere (confianza media), nunca crea sola', () => {
    const h = calificacionHeuristica([{ direccion: 'in', cuerpo: 'Necesito contabilidad para mi SpA' }]);
    assert.deepEqual([h.tipo, h.confianza], ['interes', 'media']);
    assert.equal(decidirProspecto(h, 'automatico').crearProspecto, false);
    assert.equal(calificacionHeuristica([{ direccion: 'in', cuerpo: 'hola' }]).tipo, 'sin_datos');
  });
  test('P09 · la transcripción distingue quién habla', () => {
    assert.equal(transcripcion([{ direccion: 'in', cuerpo: 'hola' }, { direccion: 'out', cuerpo: 'buenas' }]), 'Contacto: hola\nNosotros: buenas');
  });
  test('P10 · limpieza de los existentes: qué se propone', () => {
    assert.equal(propuestaParaExistente({ tipo: 'personal', confianza: 'alta' }), 'archivar');
    assert.equal(propuestaParaExistente({ tipo: 'sin_datos', confianza: 'media' }), 'archivar');
    assert.equal(propuestaParaExistente({ tipo: 'sin_datos', confianza: 'baja' }), 'revisar');
    assert.equal(propuestaParaExistente({ tipo: 'interes', confianza: 'media' }), 'mantener');
    assert.equal(propuestaParaExistente({ tipo: 'cliente', confianza: 'alta' }), 'vincular');
  });
});

// ---------------------------------------------------------------------------
// El orquestador, con un repositorio y una IA de mentira.
// ---------------------------------------------------------------------------
const repoDeMentira = ({ excluido = false, enCrm = false, mensajes = 3, estado = null } = {}) => {
  const r = {
    guardadas: [], creados: [],
    estaExcluido: async () => excluido,
    numeroEnCrm: async () => enCrm,
    contarMensajeParaCalificar: async () => ({ id: 'c1', calif_estado: estado, calif_at: null, calif_mensajes: mensajes }),
    mensajesParaCalificar: async () => [{ direccion: 'in', cuerpo: 'hola, cuánto cuesta crear una SpA?' }],
    guardarCalificacion: async (id, cal, est) => { r.guardadas.push({ cal, est }); },
    asegurarProspectoDesdeWhatsapp: async (a) => { r.creados.push(a); return { creado: true, personaId: 'p1' }; },
  };
  return r;
};
const SESION = { id: 's1', organizacion_id: 'o1', empresa_id: null, creado_por: 'u1', nombre: 'mati personal' };
const CONV = { id: 'c1', telefono: '56911112222' };
const ia = (resp) => async () => resp;

describe('Orquestador (IA de mentira, sin base)', () => {
  test('P11 · interés alto en una sesión «automático» → prospecto con qué necesita y fecha', async () => {
    const repo = repoDeMentira();
    const r = await calificarSiCorresponde({ sesion: { ...SESION, prospectos_modo: 'automatico' }, conv: CONV, telefono: CONV.telefono, texto: 'cuánto cuesta crear una SpA?' },
      { repo, ia: ia({ tipo: 'interes', confianza: 'alta', necesidad: 'Crear una SpA', razon: 'Preguntó precio', proximo_contacto_dias: 1 }), hoy: '2026-10-21', notificar: async () => {} });
    assert.equal(r.personaId, 'p1');
    assert.deepEqual([repo.creados[0].necesidad, repo.creados[0].proximo], ['Crear una SpA', '2026-10-22']);
  });
  test('P12 · el mismo caso con «los confirmo yo» → queda por confirmar y avisa al dueño, sin crear', async () => {
    const repo = repoDeMentira(); const avisos = [];
    const r = await calificarSiCorresponde({ sesion: { ...SESION, prospectos_modo: 'aprobacion' }, conv: CONV, telefono: CONV.telefono, texto: 'precio?' },
      { repo, ia: ia({ tipo: 'interes', confianza: 'alta', razon: 'x' }), notificar: async (n) => { avisos.push(n); } });
    assert.equal(r.estado, 'por_confirmar'); assert.equal(repo.creados.length, 0);
    assert.equal(avisos.length, 1); assert.equal(avisos[0].para, 'u1');
  });
  test('C13 · un amigo del WhatsApp personal → no es prospecto', async () => {
    const repo = repoDeMentira();
    const r = await calificarSiCorresponde({ sesion: { ...SESION, prospectos_modo: 'automatico' }, conv: CONV, telefono: CONV.telefono, texto: 'jaja nos vemos el sábado' },
      { repo, ia: ia({ tipo: 'personal', confianza: 'alta', razon: 'Coordinan un asado' }) });
    assert.equal(r.tipo, 'personal'); assert.equal(repo.creados.length, 0);
    assert.equal(repo.guardadas[0].est, null);
  });
  test('C14 · número excluido, ya en el CRM, sesión «nunca» o de una empresa cliente → ni se califica', async () => {
    const base = { conv: CONV, telefono: CONV.telefono, texto: 'precio?' };
    const conIa = { ia: ia({ tipo: 'interes', confianza: 'alta' }) };
    assert.equal((await calificarSiCorresponde({ ...base, sesion: SESION }, { ...conIa, repo: repoDeMentira({ excluido: true }) })).calificado, false);
    assert.equal((await calificarSiCorresponde({ ...base, sesion: SESION }, { ...conIa, repo: repoDeMentira({ enCrm: true }) })).calificado, false);
    assert.equal((await calificarSiCorresponde({ ...base, sesion: { ...SESION, prospectos_modo: 'nunca' } }, { ...conIa, repo: repoDeMentira() })).calificado, false);
    assert.equal((await calificarSiCorresponde({ ...base, sesion: { ...SESION, empresa_id: 'e1' } }, { ...conIa, repo: repoDeMentira() })).calificado, false);
  });
  test('C15 · un solo «hola» no gasta una llamada a la IA', async () => {
    let llamadas = 0;
    await calificarSiCorresponde({ sesion: SESION, conv: CONV, telefono: CONV.telefono, texto: 'hola' },
      { repo: repoDeMentira({ mensajes: 1 }), ia: async () => { llamadas++; return {}; } });
    assert.equal(llamadas, 0);
  });
  test('C16 · si la IA falla, el chat sigue y se usa la regla simple', async () => {
    const repo = repoDeMentira();
    const r = await calificarSiCorresponde({ sesion: { ...SESION, prospectos_modo: 'automatico' }, conv: CONV, telefono: CONV.telefono, texto: 'precio de crear una SpA?' },
      { repo, ia: async () => { throw new Error('503 high demand'); }, notificar: async () => {} });
    assert.equal(r.estado, 'por_confirmar'); assert.equal(repo.creados.length, 0);
  });
  test('P17 · número de VENTAS (IA encendida): un «hola» ya es prospecto, sin gastar la IA (16-12-2026)', async () => {
    const repo = repoDeMentira({ mensajes: 1 }); let llamadas = 0;
    const r = await calificarSiCorresponde({ sesion: { ...SESION, auto_ia: true, nombre: 'VENTAS' }, conv: CONV, nombre: 'Juana', telefono: CONV.telefono, texto: 'hola' },
      { repo, ia: async () => { llamadas++; return {}; } });
    assert.equal(r.personaId, 'p1'); assert.equal(llamadas, 0);
    assert.match(repo.creados[0].motivo, /número de ventas «VENTAS»/);
    assert.equal(repo.guardadas[0].est, 'confirmado');
  });
  test('C18 · número de ventas: excluido, ya en el CRM o en modo «nunca» → nada', async () => {
    const base = { conv: CONV, telefono: CONV.telefono, texto: 'hola' };
    const v = { ...SESION, auto_ia: true };
    assert.equal((await calificarSiCorresponde({ ...base, sesion: v }, { repo: repoDeMentira({ excluido: true }) })).calificado, false);
    assert.equal((await calificarSiCorresponde({ ...base, sesion: v }, { repo: repoDeMentira({ enCrm: true }) })).calificado, false);
    const repo = repoDeMentira();
    assert.equal((await calificarSiCorresponde({ ...base, sesion: { ...v, prospectos_modo: 'nunca' } }, { repo })).calificado, false);
    assert.equal(repo.creados.length, 0);
  });
});

// ---------------------------------------------------------------------------
const { pool } = await import('../../src/database/db.js');
const { rows: [mig] } = await pool.query(
  `SELECT 1 FROM information_schema.columns WHERE table_name = 'empresa' AND column_name = 'es_prueba'`).catch(() => ({ rows: [] }));
const correr = !!mig || process.env.QA_MIGRAR === '1';
if (!correr) await pool.end().catch(() => {});

describe('Contra la base (transacción que se deshace)', { skip: correr ? false : 'falta aplicar la migración 2026-10-23 (o QA_MIGRAR=1)' }, () => {
  let t; let repo; let org; let sesion; let usuario;
  const nuevo = () => `569${String(Math.floor(1e7 + Math.random() * 9e7)).slice(0, 8)}`;
  before(async () => {
    const { abrirTransaccion, orgVyO } = await import('../ovArnes.mjs');
    t = await abrirTransaccion();
    repo = await import('../../src/services/whatsapp/whatsappRepo.js');
    org = await orgVyO(t.q);
    ({ rows: [usuario] } = await t.q(`SELECT id, nombre FROM usuario WHERE organizacion_id = $1 AND activo LIMIT 1`, [org]));
    ({ rows: [sesion] } = await t.q(
      `INSERT INTO whatsapp_sesion (organizacion_id, nombre, creado_por, prospectos_modo) VALUES ($1, 'QA personal', $2, 'aprobacion') RETURNING *`, [org, usuario.id]));
  });
  after(async () => { await t?.cerrar(); });

  test('B01 P · «Es prospecto» crea la persona con qué necesita y la fecha que dijo la IA', async () => {
    const tel = nuevo();
    const { rows: [conv] } = await t.q(
      `INSERT INTO whatsapp_conversacion (sesion_id, jid, telefono, nombre_contacto, calif_tipo, calif_confianza, calif_necesidad, calif_razon, calif_proximo, calif_estado)
       VALUES ($1, $2, $3, 'Ana QA', 'interes', 'alta', 'Oficina virtual para su SpA', 'Preguntó precio', '2026-10-27', 'por_confirmar') RETURNING *`,
      [sesion.id, `${tel}@s.whatsapp.net`, tel]);
    const lista = await repo.listarPorConfirmar({ rol: 'Administrador', organizacionId: org, usuarioId: usuario.id });
    assert.ok(lista.some((c) => c.id === conv.id), 'aparece en «por confirmar» del dueño');
    const r = await repo.confirmarProspecto({ conv, sesion, usuario: { usuarioId: usuario.id, nombre: usuario.nombre } });
    assert.equal(r.creado, true);
    const { rows: [p] } = await t.q(
      `SELECT estado, necesidad, to_char(proximo_contacto AT TIME ZONE 'America/Santiago', 'YYYY-MM-DD') AS prox, observaciones FROM persona WHERE id = $1`, [r.personaId]);
    assert.deepEqual([p.estado, p.necesidad, p.prox], ['prospecto', 'Oficina virtual para su SpA', '2026-10-27']);
    assert.doesNotMatch(p.observaciones, /Escribió por primera vez/);
    const { rows: [c2] } = await t.q(`SELECT calif_estado FROM whatsapp_conversacion WHERE id = $1`, [conv.id]);
    assert.equal(c2.calif_estado, 'confirmado');
  });
  test('B02 C · «No es prospecto» lo excluye: nunca más se crea, ni a mano por el bot', async () => {
    const tel = nuevo();
    const { rows: [conv] } = await t.q(
      `INSERT INTO whatsapp_conversacion (sesion_id, jid, telefono, nombre_contacto, calif_estado) VALUES ($1, $2, $3, 'Feña', 'por_confirmar') RETURNING *`,
      [sesion.id, `${tel}@s.whatsapp.net`, tel]);
    await repo.descartarProspecto({ organizacionId: org, conv, usuario: { usuarioId: usuario.id, nombre: usuario.nombre } });
    assert.equal(await repo.estaExcluido(org, `+${tel}`), true);
    const r = await repo.asegurarProspectoDesdeWhatsapp({ sesion, conv: {}, nombre: 'Feña', telefono: tel });
    assert.deepEqual([r.creado, r.excluido], [false, true]);
  });
  test('B03 P · archivar los viejos: salen de la lista, no se borran, y su número queda excluido', async () => {
    const tel = nuevo();
    const a = await repo.asegurarProspectoDesdeWhatsapp({ sesion, conv: {}, nombre: 'La Pam QA', telefono: tel });
    const sinGestion = await repo.prospectosWhatsappSinGestion(org);
    assert.ok(sinGestion.some((p) => p.id === a.personaId), 'aparece entre los creados por WhatsApp sin gestión');
    const r = await repo.archivarProspectos({ organizacionId: org, personaIds: [a.personaId], usuario: { nombre: 'QA' } });
    assert.equal(r.archivados, 1);
    const { rows: [p] } = await t.q(`SELECT activo, observaciones FROM persona WHERE id = $1`, [a.personaId]);
    assert.equal(p.activo, false); assert.match(p.observaciones, /Archivado .* No es prospecto/);
    assert.equal(await repo.estaExcluido(org, tel), true);
  });
  test('C04 · archivar no toca a un cliente activo ni a otra organización', async () => {
    const { rows: [activo] } = await t.q(
      `INSERT INTO persona (nombre, estado, origen, organizacion_id) VALUES ('Cliente QA', 'activo', 'whatsapp', $1) RETURNING id`, [org]);
    const r = await repo.archivarProspectos({ organizacionId: org, personaIds: [activo.id], usuario: { nombre: 'QA' } });
    assert.equal(r.archivados, 0);
    const r2 = await repo.archivarProspectos({ organizacionId: '00000000-0000-0000-0000-000000000000', personaIds: [activo.id], usuario: { nombre: 'QA' } });
    assert.equal(r2.archivados, 0);
  });
});
