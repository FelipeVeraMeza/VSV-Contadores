// ============================================================================
// MEMORIA DE VSV AI · lo que sabe y lo que aprende vive en esta base
// ----------------------------------------------------------------------------
// VSV AI no tiene credenciales de base: todo pasa por acá, con la sesión de quien
// pregunta. Las rutas ya exigen Administrador (asistente.routes.js).
//
// DOS NIVELES
//   · organizacion_id NULL → lo general de VSV: base legal, sinónimos, frases y
//     modelos. Lo administra la organización dueña de la empresa principal.
//   · con organización     → lo de esa organización. Nadie más lo ve.
//
// LO QUE ESTO GARANTIZA
//   · Solo se entrena con lo que una persona aprobó.
//   · Un modelo que mide peor que el activo no se puede activar.
//   · Volver a un modelo que ya estuvo activo siempre se puede, sin desplegar.
//   · Corregir un dato de la base no pisa la fila: queda el historial.
// ============================================================================
import crypto from 'node:crypto';
import { pool } from '../database/db.js';
import { registrar } from '../utils/bitacora.js';
import { PARECE_CLAVE } from './conocimiento.controllers.js';

const ES_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ES_FECHA = /^\d{4}-\d{2}-\d{2}$/;
const ES_SHA256 = /^[0-9a-f]{64}$/;
const MAX_REGLAS_ORG = 500;
const MIN_FRASES_MEDIR = 20;
const MODELOS_CON_ARTEFACTO = 5;
const RESULTADOS = ['respondio', 'aclaro', 'no_supo', 'rechazo', 'enseno', 'error'];
const NIVELES = ['oficial', 'secundaria', 'general', 'sistema', 'equipo'];
const ORIGENES_EJEMPLO = ['semilla', 'gramatica', 'base', 'correccion', 'manual', 'real'];

const normalizar = (t) => String(t || '').toLowerCase().normalize('NFD')
  .replace(/[̀-ͯ]/g, '').replace(/[^\w\s]/g, ' ').replace(/\s+/g, ' ').trim();

const texto = (v, max) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, max) : '');

// Lo que no se guarda tal cual de una pregunta: quedaría copiado en otra tabla.
export const enmascarar = (t) => {
  const limpio = texto(t, 500);
  if (PARECE_CLAVE.test(limpio)) return '[pregunta con una clave: no se guardó]';
  return limpio
    .replace(/\b\d{1,2}\.?\d{3}\.?\d{3}-?[\dkK]\b/g, '[rut]')
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[correo]')
    .replace(/\+?\b56\s?9\s?\d{4}\s?\d{4}\b|\b9\s?\d{4}\s?\d{4}\b/g, '[teléfono]');
};

// Sin la migración aplicada las rutas responden algo claro en vez de un 500 genérico.
const manejar = (etiqueta, fn) => async (req, res) => {
  try {
    return await fn(req, res);
  } catch (error) {
    if (error.code === '42P01') {
      return res.status(503).json({ success: false, motivo: 'sin_tablas', message: 'La memoria del asistente todavía no está instalada.' });
    }
    console.error(`❌ VSV AI · ${etiqueta}:`, error.message);
    return res.status(500).json({ success: false, message: 'No pude hacerlo. Inténtalo de nuevo.' });
  }
};

const organizacionDe = (req) => req.user?.organizacionId || null;

const administraLoGeneral = async (req) => {
  const org = organizacionDe(req);
  if (!org) return false;
  const { rows } = await pool.query(
    'SELECT EXISTS (SELECT 1 FROM empresa WHERE organizacion_id = $1 AND es_principal) AS es', [org]);
  return rows[0].es === true;
};

const soloLoGeneral = async (req, res) => {
  if (await administraLoGeneral(req)) return true;
  res.status(403).json({ success: false, message: 'Esto lo administra la organización dueña de VSV.' });
  return false;
};

const huella = (...partes) => crypto.createHash('sha256').update(partes.join('|')).digest('hex').slice(0, 16);

const reglaParaMostrar = (req) => (r) => ({
  id: r.id,
  tipo: r.tipo,
  origen: r.origen,
  destino: r.destino,
  alcance: r.alcance,
  autor: r.autor_nombre,
  fecha: r.created_at,
  esMio: r.usuario_id === req.user?.usuarioId,
});

const reglasVisibles = (req) => pool.query(
  `SELECT * FROM ia_regla
    WHERE organizacion_id = $1 AND estado = 'activa' AND tipo <> 'sinonimo'
      AND (alcance = 'equipo' OR usuario_id = $2)
    ORDER BY created_at DESC LIMIT ${MAX_REGLAS_ORG}`,
  [organizacionDe(req), req.user?.usuarioId || null]);

// ── GET /ia/estado ──────────────────────────────────────────────────────────
// Una sola llamada por pregunta: VSV AI ve si cambió algo y trae las reglas al día.
export const estadoMemoria = manejar('estado', async (req, res) => {
  const org = organizacionDe(req);
  const [base, sinonimos, modelo, reglas, porCaducar, general] = await Promise.all([
    pool.query(`SELECT count(*)::int AS n, max(updated_at) AS u FROM ia_base_conocimiento
                 WHERE estado = 'activa' AND (organizacion_id IS NULL OR organizacion_id = $1)`, [org]),
    pool.query(`SELECT count(*)::int AS n, max(updated_at) AS u FROM ia_regla
                 WHERE tipo = 'sinonimo' AND estado = 'activa'`),
    pool.query(`SELECT id, version, sha256 FROM ia_modelo WHERE estado = 'activo'`),
    reglasVisibles(req),
    pool.query(`SELECT count(*)::int AS n FROM ia_base_conocimiento
                 WHERE estado = 'activa' AND caduca_el <= CURRENT_DATE + 30
                   AND (organizacion_id IS NULL OR organizacion_id = $1)`, [org]),
    administraLoGeneral(req),
  ]);
  return res.json({
    success: true,
    organizacionId: org,
    administraLoGeneral: general,
    base: {
      version: huella(base.rows[0].n, base.rows[0].u?.toISOString?.(), sinonimos.rows[0].n, sinonimos.rows[0].u?.toISOString?.()),
      entradas: base.rows[0].n,
      porCaducar: porCaducar.rows[0].n,
    },
    modelo: modelo.rows[0] ? { id: modelo.rows[0].id, version: modelo.rows[0].version, sha256: modelo.rows[0].sha256 } : null,
    reglas: reglas.rows.map(reglaParaMostrar(req)),
  });
});

// ── GET /ia/base ────────────────────────────────────────────────────────────
export const leerBase = manejar('leer base', async (req, res) => {
  const org = organizacionDe(req);
  const [{ rows: entradas }, { rows: sinonimos }] = await Promise.all([
    pool.query(`SELECT * FROM ia_base_conocimiento
                 WHERE estado = 'activa' AND (organizacion_id IS NULL OR organizacion_id = $1)
                 ORDER BY clave`, [org]),
    pool.query(`SELECT origen, destino FROM ia_regla
                 WHERE tipo = 'sinonimo' AND estado = 'activa' ORDER BY orden, origen`),
  ]);
  return res.json({
    success: true,
    entradas: entradas.map((e) => ({
      id: e.id,
      clave: e.clave,
      pregunta: e.pregunta,
      formas: e.formas,
      prueba: e.frase_prueba,
      respuesta: e.respuesta,
      fuente: e.fuente_nombre,
      fuenteUrl: e.fuente_url,
      nivel: e.nivel,
      caducaEl: e.caduca_el ? new Date(e.caduca_el).toISOString().slice(0, 10) : null,
      general: e.organizacion_id === null,
      revisadoPor: e.revisado_nombre,
      revisadoAt: e.revisado_at,
      actualizada: e.updated_at,
    })),
    sinonimos,
  });
});

const leerEntrada = (body) => {
  const pregunta = texto(body?.pregunta, 300);
  const respuesta = typeof body?.respuesta === 'string' ? body.respuesta.trim().slice(0, 2000) : '';
  const fuente = texto(body?.fuente, 300);
  const caduca = body?.caducaEl ? String(body.caducaEl) : null;
  const formas = Array.isArray(body?.formas) ? body.formas.map((f) => texto(f, 300)).filter(Boolean).slice(0, 30) : [];
  if (pregunta.length < 3 || !respuesta || !fuente) return { error: 'Faltan la pregunta, la respuesta o la fuente.' };
  if (caduca && !ES_FECHA.test(caduca)) return { error: 'La fecha de caducidad no es válida.' };
  if (PARECE_CLAVE.test(`${pregunta} ${respuesta}`)) return { error: 'No guardo claves ni contraseñas.' };
  return { pregunta, respuesta, fuente, caduca, formas, url: texto(body?.fuenteUrl, 500) || null, prueba: texto(body?.prueba, 300) || null };
};

// ── POST /ia/base ───────────────────────────────────────────────────────────
// Lo de una organización se marca 'equipo': se ve que no es una fuente legal.
export const crearEntrada = manejar('crear entrada', async (req, res) => {
  const e = leerEntrada(req.body);
  if (e.error) return res.status(400).json({ success: false, message: e.error });
  const general = req.body?.general === true;
  if (general && !(await soloLoGeneral(req, res))) return undefined;
  const nivel = general && NIVELES.includes(req.body?.nivel) ? req.body.nivel : 'equipo';
  const { rows: [nueva] } = await pool.query(
    `INSERT INTO ia_base_conocimiento
        (organizacion_id, clave, pregunta, formas, frase_prueba, respuesta, fuente_nombre, fuente_url, nivel, caduca_el, creado_nombre)
     VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7,$8,$9,$10,$11)
     ON CONFLICT DO NOTHING RETURNING id`,
    [general ? null : organizacionDe(req), normalizar(e.pregunta).slice(0, 160), e.pregunta, JSON.stringify(e.formas), e.prueba,
      e.respuesta, e.fuente, e.url, nivel, e.caduca, req.user?.nombre || null]);
  if (!nueva) return res.status(409).json({ success: false, message: 'Esa pregunta ya está en la base.' });
  await registrar(req, { modulo: 'asistente', accion: 'crear', entidad: 'ia_base', entidadId: nueva.id, descripcion: `Agregó a la base de VSV AI: ${e.pregunta}` });
  return res.status(201).json({ success: true, id: nueva.id });
});

const entradaEditable = async (req, res, id) => {
  if (!ES_UUID.test(id || '')) { res.status(404).json({ success: false, message: 'No encontré esa pregunta.' }); return null; }
  const { rows: [e] } = await pool.query(
    `SELECT * FROM ia_base_conocimiento
      WHERE id = $1 AND estado = 'activa' AND (organizacion_id IS NULL OR organizacion_id = $2)`,
    [id, organizacionDe(req)]);
  if (!e) { res.status(404).json({ success: false, message: 'No encontré esa pregunta.' }); return null; }
  if (e.organizacion_id === null && !(await soloLoGeneral(req, res))) return null;
  return e;
};

// ── PUT /ia/base/:id ────────────────────────────────────────────────────────
// Crea una versión nueva, sin revisar: si cambió lo que dice, hay que volver a mirarlo.
export const corregirEntrada = manejar('corregir entrada', async (req, res) => {
  const anterior = await entradaEditable(req, res, req.params.id);
  if (!anterior) return undefined;
  const e = leerEntrada({ formas: anterior.formas, prueba: anterior.frase_prueba, fuenteUrl: anterior.fuente_url, ...req.body });
  if (e.error) return res.status(400).json({ success: false, message: e.error });
  const cliente = await pool.connect();
  try {
    await cliente.query('BEGIN');
    await cliente.query(`UPDATE ia_base_conocimiento SET estado = 'reemplazada', updated_at = NOW() WHERE id = $1`, [anterior.id]);
    const { rows: [nueva] } = await cliente.query(
      `INSERT INTO ia_base_conocimiento
          (organizacion_id, clave, pregunta, formas, frase_prueba, respuesta, fuente_nombre, fuente_url, nivel, caduca_el, reemplaza_a, creado_nombre)
       VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
      [anterior.organizacion_id, anterior.clave, e.pregunta, JSON.stringify(e.formas), e.prueba, e.respuesta, e.fuente, e.url,
        anterior.nivel, e.caduca, anterior.id, req.user?.nombre || null]);
    await cliente.query('COMMIT');
    await registrar(req, { modulo: 'asistente', accion: 'corregir', entidad: 'ia_base', entidadId: nueva.id, descripcion: `Corrigió en la base de VSV AI: ${e.pregunta}` });
    return res.json({ success: true, id: nueva.id });
  } catch (error) {
    await cliente.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    cliente.release();
  }
});

// ── POST /ia/base/:id/revisar ───────────────────────────────────────────────
export const revisarEntrada = manejar('revisar entrada', async (req, res) => {
  const e = await entradaEditable(req, res, req.params.id);
  if (!e) return undefined;
  await pool.query(
    `UPDATE ia_base_conocimiento SET revisado_por = $2, revisado_nombre = $3, revisado_at = NOW(), updated_at = NOW() WHERE id = $1`,
    [e.id, req.user?.usuarioId || null, req.user?.nombre || null]);
  await registrar(req, { modulo: 'asistente', accion: 'revisar', entidad: 'ia_base', entidadId: e.id, descripcion: `Revisó en la base de VSV AI: ${e.pregunta}` });
  return res.json({ success: true });
});

// ── DELETE /ia/base/:id ─────────────────────────────────────────────────────
export const retirarEntrada = manejar('retirar entrada', async (req, res) => {
  const e = await entradaEditable(req, res, req.params.id);
  if (!e) return undefined;
  await pool.query(`UPDATE ia_base_conocimiento SET estado = 'retirada', updated_at = NOW() WHERE id = $1`, [e.id]);
  await registrar(req, { modulo: 'asistente', accion: 'retirar', entidad: 'ia_base', entidadId: e.id, descripcion: `Retiró de la base de VSV AI: ${e.pregunta}` });
  return res.json({ success: true });
});

// ── GET /ia/reglas ──────────────────────────────────────────────────────────
export const leerReglas = manejar('leer reglas', async (req, res) => {
  const { rows } = await reglasVisibles(req);
  return res.json({ success: true, reglas: rows.map(reglaParaMostrar(req)) });
});

// ── POST /ia/reglas ─────────────────────────────────────────────────────────
// Sirve de inmediato para la organización. Si trae intención, además queda como
// ejemplo PENDIENTE: el modelo solo aprende de ella cuando una persona la aprueba.
export const ensenarRegla = manejar('enseñar regla', async (req, res) => {
  const tipo = ['significa', 'responde'].includes(req.body?.tipo) ? req.body.tipo : null;
  const origen = texto(req.body?.origen, 200);
  const destino = typeof req.body?.destino === 'string' ? req.body.destino.trim().slice(0, 600) : '';
  const alcance = req.body?.alcance === 'personal' ? 'personal' : 'equipo';
  const intencion = texto(req.body?.intencion, 60) || null;
  const org = organizacionDe(req);
  if (!org) return res.status(400).json({ success: false, message: 'Tu cuenta no pertenece a una organización.' });
  if (!tipo || origen.length < 2 || !destino) return res.status(400).json({ success: false, message: 'No entendí qué tengo que aprender.' });
  if (PARECE_CLAVE.test(`${origen} ${destino}`)) {
    return res.status(400).json({ success: false, motivo: 'clave', message: 'No guardo claves ni contraseñas.' });
  }

  const { rows: [{ n }] } = await pool.query(
    `SELECT count(*)::int AS n FROM ia_regla WHERE organizacion_id = $1 AND estado = 'activa'`, [org]);
  if (n >= MAX_REGLAS_ORG) {
    return res.status(400).json({ success: false, message: 'Ya sé demasiadas reglas. Revisa «Lo que sé» y olvida las que ya no sirven.' });
  }

  const uid = req.user?.usuarioId || null;
  const norm = normalizar(origen);
  const { rows: [nueva] } = await pool.query(
    `INSERT INTO ia_regla (organizacion_id, usuario_id, autor_nombre, alcance, tipo, origen, origen_norm, destino)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING RETURNING *`,
    [org, uid, req.user?.nombre || null, alcance, tipo, origen, norm, destino]);

  if (!nueva) {
    const { rows: [ya] } = await pool.query(
      `SELECT * FROM ia_regla WHERE organizacion_id = $1 AND tipo = $2 AND origen_norm = $3 AND alcance = $4 AND estado = 'activa'
          AND (alcance = 'equipo' OR usuario_id = $5) LIMIT 1`, [org, tipo, norm, alcance, uid]);
    return res.json({ success: true, repetido: true, regla: ya ? reglaParaMostrar(req)(ya) : null });
  }

  // La pregunta que se corrigió queda marcada: es lo que alimenta el panel de errores.
  const { rows: recientes } = await pool.query(
    `SELECT id FROM ia_interaccion
      WHERE organizacion_id = $1 AND usuario_id = $2 AND pregunta_norm = $3 AND NOT corregida
        AND created_at > NOW() - INTERVAL '2 hours'
      ORDER BY created_at DESC LIMIT 1`, [org, uid, norm]);
  if (recientes[0]) {
    await pool.query(`UPDATE ia_interaccion SET corregida = true, corregida_at = NOW() WHERE id = $1`, [recientes[0].id]);
  }
  if (intencion && tipo === 'significa') {
    await pool.query(
      `INSERT INTO ia_ejemplo (organizacion_id, frase, frase_norm, intencion, origen, interaccion_id, propuesto_por, propuesto_nombre)
       VALUES ($1,$2,$3,$4,'correccion',$5,$6,$7) ON CONFLICT DO NOTHING`,
      [org, enmascarar(origen), normalizar(enmascarar(origen)), intencion, recientes[0]?.id || null, uid, req.user?.nombre || null]);
  }

  await registrar(req, { modulo: 'asistente', accion: 'aprender', entidad: 'ia_regla', entidadId: nueva.id, descripcion: `Le enseñó a VSV AI (${alcance}): ${origen.slice(0, 80)} → ${destino.slice(0, 80)}` });
  return res.status(201).json({ success: true, regla: reglaParaMostrar(req)(nueva) });
});

// ── DELETE /ia/reglas/:id ───────────────────────────────────────────────────
export const olvidarRegla = manejar('olvidar regla', async (req, res) => {
  if (!ES_UUID.test(req.params.id || '')) return res.status(404).json({ success: false, message: 'No encontré eso.' });
  const { rows: [r] } = await pool.query(
    `SELECT * FROM ia_regla WHERE id = $1 AND organizacion_id = $2 AND estado = 'activa'
        AND tipo <> 'sinonimo' AND (alcance = 'equipo' OR usuario_id = $3)`,
    [req.params.id, organizacionDe(req), req.user?.usuarioId || null]);
  if (!r) return res.status(404).json({ success: false, message: 'No encontré eso entre lo que sé.' });
  await pool.query(
    `UPDATE ia_regla SET estado = 'olvidada', olvidado_at = NOW(), olvidado_por = $2, updated_at = NOW() WHERE id = $1`,
    [r.id, req.user?.nombre || null]);
  await registrar(req, { modulo: 'asistente', accion: 'olvidar', entidad: 'ia_regla', entidadId: r.id, descripcion: `Hizo que VSV AI olvidara: ${r.origen.slice(0, 80)} → ${r.destino.slice(0, 80)}` });
  return res.json({ success: true, olvidado: { id: r.id, origen: r.origen, destino: r.destino } });
});

// ── GET /ia/ejemplos ────────────────────────────────────────────────────────
// Lo de otra organización no se muestra: sus frases pueden nombrar a sus clientes.
export const leerEjemplos = manejar('leer ejemplos', async (req, res) => {
  const estado = ['pendiente', 'aprobado', 'rechazado'].includes(req.query?.estado) ? req.query.estado : 'pendiente';
  const uso = req.query?.uso === 'medir' ? 'medir' : null;
  const limite = Math.min(Math.max(parseInt(req.query?.limite, 10) || 100, 1), 500);
  const params = [organizacionDe(req), estado, limite];
  if (uso) params.push(uso);
  const { rows } = await pool.query(
    `SELECT id, frase, intencion, estado, uso, origen, propuesto_nombre, revisado_nombre, created_at
       FROM ia_ejemplo
      WHERE (organizacion_id = $1 OR (organizacion_id IS NULL AND origen NOT IN ('gramatica', 'base')))
        AND estado = $2 ${uso ? 'AND uso = $4' : ''}
      ORDER BY created_at DESC LIMIT $3`, params);
  const { rows: [conteo] } = await pool.query(
    `SELECT count(*) FILTER (WHERE estado = 'aprobado' AND uso = 'entrenar')::int AS entrenar,
            count(*) FILTER (WHERE estado = 'aprobado' AND uso = 'medir')::int AS medir,
            count(*) FILTER (WHERE estado = 'pendiente' AND organizacion_id = $1)::int AS pendientes
       FROM ia_ejemplo WHERE organizacion_id IS NULL OR organizacion_id = $1`, [organizacionDe(req)]);
  return res.json({ success: true, ejemplos: rows, conteo, minimoParaMedir: MIN_FRASES_MEDIR });
});

// ── POST /ia/ejemplos ───────────────────────────────────────────────────────
export const proponerEjemplo = manejar('proponer ejemplo', async (req, res) => {
  const frase = enmascarar(req.body?.frase);
  const intencion = texto(req.body?.intencion, 60);
  const uso = req.body?.uso === 'medir' ? 'medir' : 'entrenar';
  const origen = ORIGENES_EJEMPLO.includes(req.body?.origen) && !['semilla', 'gramatica', 'base'].includes(req.body.origen) ? req.body.origen : 'manual';
  if (frase.length < 3 || !intencion) return res.status(400).json({ success: false, message: 'Faltan la frase o la intención.' });
  const { rows: [nuevo] } = await pool.query(
    `INSERT INTO ia_ejemplo (organizacion_id, frase, frase_norm, intencion, uso, origen, propuesto_por, propuesto_nombre)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING RETURNING id`,
    [organizacionDe(req), frase, normalizar(frase), intencion, uso, origen, req.user?.usuarioId || null, req.user?.nombre || null]);
  return res.status(nuevo ? 201 : 200).json({ success: true, id: nuevo?.id || null, repetido: !nuevo });
});

// ── POST /ia/ejemplos/:id/(aprobar|rechazar) ────────────────────────────────
// El modelo es uno para todos: aprueba la organización dueña, y solo frases propias.
export const decidirEjemplo = (estado) => manejar('decidir ejemplo', async (req, res) => {
  if (!(await soloLoGeneral(req, res))) return undefined;
  if (!ES_UUID.test(req.params.id || '')) return res.status(404).json({ success: false, message: 'No encontré esa frase.' });
  const { rowCount } = await pool.query(
    `UPDATE ia_ejemplo SET estado = $1, revisado_por = $2, revisado_nombre = $3, revisado_at = NOW()
      WHERE id = $4 AND organizacion_id = $5 AND estado = 'pendiente'`,
    [estado, req.user?.usuarioId || null, req.user?.nombre || null, req.params.id, organizacionDe(req)]);
  if (!rowCount) return res.status(404).json({ success: false, message: 'Esa frase ya no está pendiente.' });
  return res.json({ success: true, estado });
});

// ── GET /ia/ejemplos/entrenamiento ──────────────────────────────────────────
export const ejemplosParaEntrenar = manejar('ejemplos para entrenar', async (req, res) => {
  if (!(await soloLoGeneral(req, res))) return undefined;
  const { rows } = await pool.query(
    `SELECT frase, intencion, uso, origen FROM ia_ejemplo
      WHERE estado = 'aprobado' AND (organizacion_id IS NULL OR organizacion_id = $1)
      ORDER BY frase_norm, intencion`, [organizacionDe(req)]);
  return res.json({ success: true, ejemplos: rows });
});

// ── POST /ia/interacciones ──────────────────────────────────────────────────
export const registrarInteraccion = manejar('registrar pregunta', async (req, res) => {
  const org = organizacionDe(req);
  const pregunta = enmascarar(req.body?.pregunta);
  const resultado = RESULTADOS.includes(req.body?.resultado) ? req.body.resultado : null;
  if (!org || !pregunta || !resultado) return res.status(400).json({ success: false, message: 'Registro incompleto.' });
  const seguridad = Number(req.body?.seguridad);
  const entero = (v) => (Number.isInteger(v) && v >= 0 ? v : null);
  await pool.query(
    `INSERT INTO ia_interaccion (organizacion_id, usuario_id, pregunta, pregunta_norm, intencion, seguridad, herramienta, resultado, modelo_version, ms)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [org, req.user?.usuarioId || null, pregunta, normalizar(pregunta), texto(req.body?.intencion, 60) || null,
      Number.isFinite(seguridad) && seguridad >= 0 && seguridad <= 1 ? seguridad : null,
      texto(req.body?.herramienta, 80) || null, resultado, entero(req.body?.modeloVersion), entero(req.body?.ms)]);
  return res.status(201).json({ success: true });
});

// ── GET /ia/errores ─────────────────────────────────────────────────────────
export const panelDeErrores = manejar('panel de errores', async (req, res) => {
  const org = organizacionDe(req);
  const dias = Math.min(Math.max(parseInt(req.query?.dias, 10) || 30, 1), 90);
  const [totales, frases, intenciones] = await Promise.all([
    pool.query(
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE resultado = 'respondio')::int AS respondio,
              count(*) FILTER (WHERE resultado = 'aclaro')::int AS aclaro,
              count(*) FILTER (WHERE resultado = 'no_supo')::int AS no_supo,
              count(*) FILTER (WHERE resultado = 'rechazo')::int AS rechazo,
              count(*) FILTER (WHERE resultado = 'error')::int AS error,
              count(*) FILTER (WHERE corregida)::int AS corregidas
         FROM ia_interaccion
        WHERE organizacion_id = $1 AND created_at > NOW() - make_interval(days => $2)`, [org, dias]),
    pool.query(
      `SELECT min(pregunta) AS pregunta, count(*)::int AS veces, max(created_at) AS ultima,
              bool_or(corregida) AS corregida, min(resultado) AS resultado, min(intencion) AS intencion
         FROM ia_interaccion
        WHERE organizacion_id = $1 AND created_at > NOW() - make_interval(days => $2)
          AND (resultado IN ('aclaro', 'no_supo', 'error') OR corregida)
        GROUP BY pregunta_norm ORDER BY veces DESC, ultima DESC LIMIT 50`, [org, dias]),
    pool.query(
      `SELECT intencion, count(*)::int AS veces,
              count(*) FILTER (WHERE corregida)::int AS corregidas,
              round(avg(seguridad)::numeric, 2) AS seguridad
         FROM ia_interaccion
        WHERE organizacion_id = $1 AND created_at > NOW() - make_interval(days => $2) AND intencion IS NOT NULL
        GROUP BY intencion ORDER BY corregidas DESC, veces DESC LIMIT 20`, [org, dias]),
  ]);
  return res.json({ success: true, dias, totales: totales.rows[0], frases: frases.rows, intenciones: intenciones.rows });
});

// ── Modelos ─────────────────────────────────────────────────────────────────
const modeloParaMostrar = (m) => ({
  id: m.id,
  version: m.version,
  estado: m.estado,
  sha256: m.sha256,
  tamano: m.tamano,
  frases: m.frases,
  clases: m.clases,
  metricas: m.metricas,
  creadoPor: m.creado_nombre,
  activadoPor: m.activado_nombre,
  activadoAt: m.activado_at,
  motivo: m.motivo,
  fecha: m.created_at,
  conArtefacto: m.con_artefacto,
  yaEstuvoActivo: m.activado_at !== null,
});

const CAMPOS_MODELO = `id, version, estado, sha256, tamano, frases, clases, metricas, creado_nombre, activado_nombre,
                       activado_at, motivo, created_at, artefacto IS NOT NULL AS con_artefacto`;

export const leerModelos = manejar('leer modelos', async (req, res) => {
  const { rows } = await pool.query(`SELECT ${CAMPOS_MODELO} FROM ia_modelo ORDER BY version DESC LIMIT 30`);
  return res.json({ success: true, modelos: rows.map(modeloParaMostrar), administraLoGeneral: await administraLoGeneral(req) });
});

export const leerArtefacto = manejar('leer artefacto', async (req, res) => {
  if (!ES_UUID.test(req.params.id || '')) return res.status(404).json({ success: false, message: 'No encontré ese modelo.' });
  const { rows: [m] } = await pool.query(`SELECT sha256, version, artefacto FROM ia_modelo WHERE id = $1`, [req.params.id]);
  if (!m?.artefacto) return res.status(404).json({ success: false, message: 'Ese modelo ya no está guardado.' });
  return res.json({ success: true, version: m.version, sha256: m.sha256, artefacto: m.artefacto.toString('base64') });
});

const decodificarModelo = (body) => {
  const artefacto = Buffer.from(typeof body?.artefacto === 'string' ? body.artefacto : '', 'base64');
  const sha = typeof body?.sha256 === 'string' ? body.sha256.toLowerCase() : '';
  if (!artefacto.length || !ES_SHA256.test(sha)) return { error: 'El modelo viene incompleto.' };
  if (crypto.createHash('sha256').update(artefacto).digest('hex') !== sha) return { error: 'El modelo llegó dañado.' };
  return { artefacto, sha };
};

// Solo los últimos conservan el archivo: uno pesa ~0,5 MB y la base es compartida.
const podarArtefactos = (db) => db.query(
  `UPDATE ia_modelo SET artefacto = NULL
    WHERE artefacto IS NOT NULL AND estado <> 'activo'
      AND id NOT IN (SELECT id FROM ia_modelo WHERE artefacto IS NOT NULL ORDER BY version DESC LIMIT ${MODELOS_CON_ARTEFACTO})`);

// ── POST /ia/modelos ────────────────────────────────────────────────────────
export const guardarCandidato = manejar('guardar candidato', async (req, res) => {
  if (!(await soloLoGeneral(req, res))) return undefined;
  const m = decodificarModelo(req.body);
  if (m.error) return res.status(400).json({ success: false, message: m.error });
  const { rows: [nuevo] } = await pool.query(
    `INSERT INTO ia_modelo (artefacto, sha256, tamano, frases, clases, metricas, creado_por, creado_nombre)
     VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8) RETURNING ${CAMPOS_MODELO}`,
    [m.artefacto, m.sha, m.artefacto.length, req.body?.frases ?? null, req.body?.clases ?? null,
      JSON.stringify(req.body?.metricas || {}), req.user?.usuarioId || null, req.user?.nombre || null]);
  await podarArtefactos(pool);
  await registrar(req, { modulo: 'asistente', accion: 'entrenar', entidad: 'ia_modelo', entidadId: nuevo.id, descripcion: `Entrenó el modelo candidato v${nuevo.version} de VSV AI` });
  return res.status(201).json({ success: true, modelo: modeloParaMostrar(nuevo) });
});

// La compuerta: lo que un candidato tiene que demostrar para poder activarse. Se mide
// contra el activo sobre las MISMAS preguntas, en el momento de entrenar.
export const motivoDeRechazo = (metricas, activo) => {
  const medicion = metricas?.medicion;
  const benchmark = metricas?.benchmark;
  if (!medicion || !benchmark) return 'Este candidato no tiene mediciones.';
  if (activo && metricas.activoSha !== activo.sha256) {
    return 'Se midió contra otro modelo activo. Hay que volver a entrenarlo.';
  }
  if ((medicion.total || 0) < MIN_FRASES_MEDIR) {
    return `Faltan preguntas reales para medirlo: tiene ${medicion.total || 0} y se piden ${MIN_FRASES_MEDIR}.`;
  }
  if (activo && medicion.tasa < medicion.tasaActivo) {
    return `Mide peor que el activo en preguntas reales: ${Math.round(medicion.tasa * 100)} % contra ${Math.round(medicion.tasaActivo * 100)} %.`;
  }
  if (activo && benchmark.total < benchmark.totalActivo) {
    return `Empeora el benchmark: ${Math.round(benchmark.total * 100)} % contra ${Math.round(benchmark.totalActivo * 100)} %.`;
  }
  return null;
};

// ── POST /ia/modelos/:id/activar ────────────────────────────────────────────
// Lo activa una persona. Volver a uno que ya estuvo activo no pasa por la compuerta:
// es la salida de emergencia, no puede depender de una medición nueva.
export const activarModelo = manejar('activar modelo', async (req, res) => {
  if (!(await soloLoGeneral(req, res))) return undefined;
  if (!ES_UUID.test(req.params.id || '')) return res.status(404).json({ success: false, message: 'No encontré ese modelo.' });
  const motivo = texto(req.body?.motivo, 300);
  if (motivo.length < 3) return res.status(400).json({ success: false, message: 'Di por qué lo activas.' });

  const cliente = await pool.connect();
  try {
    await cliente.query('BEGIN');
    const { rows: [m] } = await cliente.query(`SELECT id, version, estado, metricas, activado_at, artefacto IS NOT NULL AS tiene FROM ia_modelo WHERE id = $1 FOR UPDATE`, [req.params.id]);
    if (!m) { await cliente.query('ROLLBACK'); return res.status(404).json({ success: false, message: 'No encontré ese modelo.' }); }
    if (m.estado === 'activo') { await cliente.query('ROLLBACK'); return res.json({ success: true, yaEstaba: true }); }
    if (!m.tiene) { await cliente.query('ROLLBACK'); return res.status(409).json({ success: false, message: 'Ese modelo ya no está guardado.' }); }
    if (m.estado === 'descartado') { await cliente.query('ROLLBACK'); return res.status(409).json({ success: false, message: 'Ese modelo se descartó.' }); }

    const { rows: [activo] } = await cliente.query(`SELECT id, version, sha256 FROM ia_modelo WHERE estado = 'activo' FOR UPDATE`);
    const rechazo = m.activado_at ? null : motivoDeRechazo(m.metricas, activo);
    if (rechazo) { await cliente.query('ROLLBACK'); return res.status(409).json({ success: false, motivo: 'compuerta', message: rechazo }); }

    if (activo) await cliente.query(`UPDATE ia_modelo SET estado = 'retirado' WHERE id = $1`, [activo.id]);
    await cliente.query(
      `UPDATE ia_modelo SET estado = 'activo', activado_por = $2, activado_nombre = $3, activado_at = NOW(), motivo = $4 WHERE id = $1`,
      [m.id, req.user?.usuarioId || null, req.user?.nombre || null, motivo]);
    await cliente.query('COMMIT');
    await registrar(req, { modulo: 'asistente', accion: 'activar', entidad: 'ia_modelo', entidadId: m.id, descripcion: `Activó el modelo v${m.version} de VSV AI: ${motivo}` });
    return res.json({ success: true, version: m.version });
  } catch (error) {
    await cliente.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    cliente.release();
  }
});

// ── POST /ia/modelos/:id/descartar ──────────────────────────────────────────
export const descartarModelo = manejar('descartar modelo', async (req, res) => {
  if (!(await soloLoGeneral(req, res))) return undefined;
  if (!ES_UUID.test(req.params.id || '')) return res.status(404).json({ success: false, message: 'No encontré ese modelo.' });
  const { rowCount } = await pool.query(
    `UPDATE ia_modelo SET estado = 'descartado', motivo = $2 WHERE id = $1 AND estado = 'candidato'`,
    [req.params.id, texto(req.body?.motivo, 300) || null]);
  if (!rowCount) return res.status(409).json({ success: false, message: 'Solo se puede descartar un candidato.' });
  return res.json({ success: true });
});

// ── POST /ia/semilla ────────────────────────────────────────────────────────
// Carga inicial, por partes: vsv-ai/motor/sembrar.py. Se puede repetir: lo que ya
// está no se toca, así que nunca pisa una corrección hecha después.
export const cargarSemilla = manejar('cargar semilla', async (req, res) => {
  if (!(await soloLoGeneral(req, res))) return undefined;
  const { entradas, sinonimos, ejemplos, modelo } = req.body || {};
  const quien = req.user?.nombre || null;
  const salida = { entradas: 0, sinonimos: 0, ejemplos: 0, modelo: false };

  if (Array.isArray(entradas) && entradas.length) {
    const { rowCount } = await pool.query(
      `INSERT INTO ia_base_conocimiento (clave, pregunta, formas, frase_prueba, respuesta, fuente_nombre, fuente_url, nivel, caduca_el, creado_nombre)
       SELECT e.clave, e.pregunta, COALESCE(e.formas, '[]'::jsonb), e.prueba, e.respuesta, e.fuente, NULLIF(e.url, ''), e.nivel, e.caduca::date, $2
         FROM jsonb_to_recordset($1::jsonb) AS e(clave text, pregunta text, formas jsonb, prueba text, respuesta text, fuente text, url text, nivel text, caduca text)
       ON CONFLICT DO NOTHING`, [JSON.stringify(entradas), quien]);
    salida.entradas = rowCount;
  }
  if (Array.isArray(sinonimos) && sinonimos.length) {
    const filas = sinonimos.map((s, i) => ({ origen: s.origen, norm: normalizar(s.origen), destino: s.destino, orden: s.orden ?? i }));
    const { rowCount } = await pool.query(
      `INSERT INTO ia_regla (autor_nombre, alcance, tipo, origen, origen_norm, destino, orden)
       SELECT $2, 'equipo', 'sinonimo', s.origen, s.norm, s.destino, s.orden
         FROM jsonb_to_recordset($1::jsonb) AS s(origen text, norm text, destino text, orden int)
       ON CONFLICT DO NOTHING`, [JSON.stringify(filas), quien]);
    salida.sinonimos = rowCount;
  }
  if (Array.isArray(ejemplos) && ejemplos.length) {
    const filas = ejemplos.map((e) => ({
      frase: e.frase, norm: normalizar(e.frase), intencion: e.intencion,
      uso: e.uso === 'medir' ? 'medir' : 'entrenar',
      origen: ['semilla', 'gramatica', 'base'].includes(e.origen) ? e.origen : 'semilla',
    }));
    const { rowCount } = await pool.query(
      `INSERT INTO ia_ejemplo (frase, frase_norm, intencion, uso, origen, estado, revisado_nombre, revisado_at)
       SELECT e.frase, e.norm, e.intencion, e.uso, e.origen, 'aprobado', $2, NOW()
         FROM jsonb_to_recordset($1::jsonb) AS e(frase text, norm text, intencion text, uso text, origen text)
       ON CONFLICT DO NOTHING`, [JSON.stringify(filas), quien]);
    salida.ejemplos = rowCount;
  }
  if (modelo) {
    const m = decodificarModelo(modelo);
    if (m.error) return res.status(400).json({ success: false, message: m.error });
    const { rows: [{ n }] } = await pool.query('SELECT count(*)::int AS n FROM ia_modelo');
    if (n === 0) {
      await pool.query(
        `INSERT INTO ia_modelo (estado, artefacto, sha256, tamano, frases, clases, metricas, creado_por, creado_nombre, activado_por, activado_nombre, activado_at, motivo)
         VALUES ('activo',$1,$2,$3,$4,$5,$6::jsonb,$7,$8,$7,$8,NOW(),'Modelo inicial, medido antes de pasar a la base')`,
        [m.artefacto, m.sha, m.artefacto.length, modelo.frases ?? null, modelo.clases ?? null,
          JSON.stringify(modelo.metricas || {}), req.user?.usuarioId || null, quien]);
      salida.modelo = true;
    }
  }
  await registrar(req, { modulo: 'asistente', accion: 'semilla', entidad: 'ia_base', descripcion: `Cargó la memoria inicial de VSV AI: ${JSON.stringify(salida)}` });
  return res.json({ success: true, ...salida });
});
