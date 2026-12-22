// =============================================================================
// PROSPECTOS · el tablero de venta · 08-12-2026
// -----------------------------------------------------------------------------
// docs/prospectos-requerimientos.md. La regla del embudo vive en
// src/lib/embudoProspectos.js; acá solo se lee y se escribe la base.
//
// Línea base del 08-12-2026: 81 prospectos abiertos, los 81 atrasados, 0 notas
// escritas por una persona, 0 acciones, 54 que volvieron a escribir por
// WhatsApp después de creados sin que la lista lo mostrara.
//
// Mismo alcance que la lista de siempre («cuaderno propio»): el Administrador
// ve la cartera de su organización; los demás, lo que crearon o les asignaron.
// La CONVERSACIÓN de WhatsApp solo la ve el dueño del número (decisión del
// 05-10-2026): a los demás les llega a lo más «respondió hace 2 días».
// =============================================================================
import { pool } from '../database/db.js';
import { hoyChile, instanteDesdeTexto } from '../lib/hoyChile.js';
import {
  ETAPAS, etapaDe, avanza, MOTIVOS_PERDIDA, textoMotivo, leerMotivo, CANALES, RESULTADOS,
  RESULTADO_CON_RESPUESTA, TOPE_REACTIVACION_DIA, tituloIntento, PREFIJO_INTENTO,
  DIAS_VENTANA_INTENTOS, fechaRapida, repartirFechas, prioridadRevivir, esTextoAutomatico,
} from '../lib/embudoProspectos.js';
import { estadoParaEtapa, etapaParaEstado } from '../lib/estadoPersona.js';
import { cargarPersonaPermitida, sincronizarProxima, decryptSafe } from './personas.controllers.js';
import { columnasPersona } from '../services/prospectos/columnas.js';

const esAdmin = (req) => req.user?.rol === 'Administrador';
const NO_ENCONTRADO = { success: false, message: 'Prospecto no encontrado.' };
const ES_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TEL8 = (col) => `RIGHT(REGEXP_REPLACE(COALESCE(${col}, ''), '\\D', '', 'g'), 8)`;

/** El WHERE de «lo que esta persona puede ver». Devuelve [sql, params]. */
export { alcance as alcanceProspectos };
function alcance(req, alias = 'p', params = []) {
  const where = [`${alias}.organizacion_id IS NOT DISTINCT FROM $${params.push(req.user?.organizacionId || null)}::uuid`];
  if (!esAdmin(req)) {
    const n = params.push(req.user?.usuarioId || null);
    where.push(`(${alias}.creado_por = $${n} OR ${alias}.ejecutivo_id = $${n})`);
  }
  return [where.join(' AND '), params];
}

/** Los ids que llegan en un lote, filtrados a los que esta persona puede tocar. */
async function idsPermitidos(req, ids, cliente = pool) {
  const lista = [...new Set((Array.isArray(ids) ? ids : []).filter((x) => ES_UUID.test(String(x))))];
  if (!lista.length) return [];
  const [w, params] = alcance(req, 'p', [lista]);
  const { rows } = await cliente.query(`SELECT p.id FROM persona p WHERE p.id = ANY($1::uuid[]) AND ${w}`, params);
  return rows.map((r) => r.id);
}

// =============================================================================
// GET /api/personas/prospectos · la lista con todo lo que la pantalla necesita
// =============================================================================
export const tableroProspectos = async (req, res) => {
  try {
    const usuarioId = req.user?.usuarioId || null;
    const [w, params] = alcance(req, 'p');
    const pUsuario = params.push(usuarioId);
    const pDesde = params.push(DIAS_VENTANA_INTENTOS);
    const { rows } = await pool.query(
      `WITH base AS (
          SELECT p.* FROM persona p WHERE p.activo AND ${w}
       ),
       tel AS (
          SELECT pt.persona_id,
                 array_agg(DISTINCT pt.telefono) AS telefonos,
                 array_agg(DISTINCT ${TEL8('pt.telefono_norm')}) FILTER (WHERE length(${TEL8('pt.telefono_norm')}) = 8) AS t8
            FROM persona_telefono pt JOIN base b ON b.id = pt.persona_id
           GROUP BY pt.persona_id
       ),
       conv AS (
          SELECT t.persona_id, c.id AS conv_id, s.creado_por AS dueno
            FROM tel t
            JOIN whatsapp_conversacion c ON ${TEL8('c.telefono')} = ANY(t.t8)
            JOIN whatsapp_sesion s ON s.id = c.sesion_id
           WHERE s.organizacion_id IS NOT DISTINCT FROM $1::uuid
       ),
       wa AS (
          SELECT cv.persona_id,
                 MAX(m."timestamp") FILTER (WHERE m.direccion = 'in')  AS ultima_respuesta,
                 MAX(m."timestamp") FILTER (WHERE m.direccion = 'out') AS ultimo_envio,
                 COUNT(*) FILTER (WHERE m.direccion = 'in')::int        AS mensajes_in,
                 -- El texto, solo de los WhatsApp de quien mira.
                 (array_agg(m.cuerpo ORDER BY m."timestamp" DESC)
                    FILTER (WHERE m.direccion = 'in' AND cv.dueno = $${pUsuario}))[1] AS ultimo_texto
            FROM conv cv JOIN whatsapp_mensaje m ON m.conversacion_id = cv.conv_id
           GROUP BY cv.persona_id
       ),
       intentos AS (
          SELECT a.persona_id,
                 COUNT(*)::int AS total,
                 COUNT(*) FILTER (WHERE a.created_at > now() - make_interval(days => $${pDesde})
                                    AND a.titulo NOT LIKE '%· Respondió' AND a.titulo NOT LIKE '%· Agendó una reunión')::int AS sin_respuesta,
                 MIN(a.created_at) FILTER (WHERE a.created_at > now() - make_interval(days => $${pDesde})) AS primero_ventana,
                 MAX(a.created_at) AS ultimo,
                 (array_agg(a.titulo ORDER BY a.created_at DESC))[1] AS ultimo_titulo
            FROM persona_accion a JOIN base b ON b.id = a.persona_id
           WHERE a.titulo LIKE '${PREFIJO_INTENTO}%'
           GROUP BY a.persona_id
       ),
       notas AS (
          SELECT n.persona_id,
                 COUNT(*) FILTER (WHERE n.es_ia IS NOT TRUE)::int AS humanas,
                 MAX(n.created_at) AS ultima,
                 (array_agg(n.texto ORDER BY n.created_at DESC))[1] AS ultima_texto
            FROM nota n JOIN base b ON b.id = n.persona_id
           GROUP BY n.persona_id
       ),
       hist AS (
          SELECT h.persona_id,
                 MAX(h.created_at) FILTER (WHERE h.estado_nuevo = 'activo')  AS ganado_at,
                 MAX(h.created_at) FILTER (WHERE h.estado_nuevo = 'perdido') AS perdido_at,
                 -- El último motivo DE VERDAD: hasta el 10-09 cada cambio quedaba
                 -- anotado dos veces y una decía «Cambio manual» (61 casos).
                 COALESCE(
                   (array_agg(h.motivo ORDER BY h.created_at DESC)
                      FILTER (WHERE h.estado_nuevo = 'perdido' AND h.motivo NOT ILIKE 'Cambio manual%'))[1],
                   (array_agg(h.motivo ORDER BY h.created_at DESC) FILTER (WHERE h.estado_nuevo = 'perdido'))[1]) AS motivo_perdida
            FROM persona_estado_historial h JOIN base b ON b.id = h.persona_id
           GROUP BY h.persona_id
       )
       SELECT b.id, b.nombre, b.segundo_nombre, b.apellidos, b.estado, b.estado_comercial, b.origen, b.rubro,
              b.necesidad, b.observaciones, b.accion_siguiente, b.proximo_contacto, b.fecha_ultimo_contacto,
              b.created_at, b.ejecutivo_id, b.creado_por, b.rut_encrypted,
              b.consentimiento_contacto,
              (to_jsonb(b) ->> 'valor_estimado')::numeric AS valor_estimado,
              to_jsonb(b) ->> 'referido_por' AS referido_por,
              to_jsonb(b) ->> 'campana' AS campana,
              u.nombre AS ejecutivo_nombre,
              COALESCE(t.telefonos, '{}') AS telefonos,
              COALESCE((SELECT array_agg(DISTINCT pc.correo) FROM persona_correo pc WHERE pc.persona_id = b.id), '{}') AS correos,
              COALESCE((SELECT array_agg(s.nombre ORDER BY s.nombre) FROM persona_servicio_interes psi
                          JOIN servicio s ON s.id = psi.servicio_id WHERE psi.persona_id = b.id), '{}') AS servicios,
              (SELECT row_to_json(x) FROM (SELECT c.estado, c.total, c.enviada_at, c.numero FROM cotizacion c
                  WHERE c.persona_id = b.id ORDER BY c.created_at DESC LIMIT 1) x) AS cotizacion,
              -- ¿Ya es cliente? El mismo número en una empresa de la cartera.
              (b.estado = 'prospecto' AND t.t8 IS NOT NULL AND EXISTS (
                  SELECT 1 FROM empresa e WHERE e.organizacion_id IS NOT DISTINCT FROM $1::uuid
                     AND (${TEL8('e.whatsapp')} = ANY(t.t8) OR ${TEL8('e.telefono_corporativo')} = ANY(t.t8)))) AS es_cliente,
              wa.ultima_respuesta, wa.ultimo_envio, wa.mensajes_in, wa.ultimo_texto,
              i.total AS intentos_total, i.sin_respuesta AS intentos_sin_respuesta, i.primero_ventana,
              i.ultimo AS ultimo_intento, i.ultimo_titulo,
              n.humanas AS notas_humanas, n.ultima AS ultima_nota_at, n.ultima_texto AS ultima_nota,
              h.ganado_at, h.perdido_at, h.motivo_perdida
         FROM base b
         LEFT JOIN usuario u ON u.id = b.ejecutivo_id
         LEFT JOIN tel t ON t.persona_id = b.id
         LEFT JOIN wa ON wa.persona_id = b.id
         LEFT JOIN intentos i ON i.persona_id = b.id
         LEFT JOIN notas n ON n.persona_id = b.id
         LEFT JOIN hist h ON h.persona_id = b.id
        ORDER BY b.created_at DESC`,
      params);

    const hoy = hoyChile();
    const personas = rows.map((r) => {
      const nombreCompleto = [r.nombre, r.segundo_nombre, r.apellidos].filter(Boolean).join(' ');
      // «Respondió y nadie le contestó»: su último mensaje es posterior a lo
      // último que hicimos nosotros (mensaje, intento o nota).
      const nuestro = [r.ultimo_envio, r.ultimo_intento, r.ultima_nota_at].filter(Boolean).map((d) => new Date(d).getTime());
      const respondioSinAtender = !!r.ultima_respuesta
        && new Date(r.ultima_respuesta).getTime() > Math.max(0, ...nuestro)
        && new Date(r.ultima_respuesta).getTime() > new Date(r.created_at).getTime() + 60_000;
      const p = {
        id: r.id, nombre: r.nombre, apellidos: r.apellidos, nombreCompleto,
        estado: r.estado, estadoComercial: r.estado_comercial, origen: r.origen, rubro: r.rubro,
        necesidad: esTextoAutomatico(r.necesidad) ? null : r.necesidad,
        observaciones: r.observaciones, accionSiguiente: r.accion_siguiente,
        proximoContacto: r.proximo_contacto, fechaUltimoContacto: r.fecha_ultimo_contacto,
        createdAt: r.created_at, ejecutivoId: r.ejecutivo_id, ejecutivoNombre: r.ejecutivo_nombre || null,
        rut: decryptSafe(r.rut_encrypted), consentimiento: r.consentimiento_contacto !== false,
        valorEstimado: r.valor_estimado === null ? null : Number(r.valor_estimado),
        referidoPor: r.referido_por, campana: r.campana,
        telefonos: r.telefonos || [], correos: r.correos || [], servicios: r.servicios || [],
        cotizacion: r.cotizacion, esCliente: !!r.es_cliente,
        ultimaRespuestaAt: r.ultima_respuesta, ultimoEnvioAt: r.ultimo_envio, mensajesIn: r.mensajes_in || 0,
        ultimoTexto: r.ultimo_texto || null,
        respondioSinAtender,
        intentosTotal: r.intentos_total || 0, intentos14d: r.intentos_sin_respuesta || 0,
        primerIntentoVentana: r.primero_ventana, ultimoIntentoAt: r.ultimo_intento, ultimoIntento: r.ultimo_titulo,
        notasHumanas: r.notas_humanas || 0, ultimaNotaAt: r.ultima_nota_at, ultimaNota: r.ultima_nota,
        ganadoAt: r.ganado_at, perdidoAt: r.perdido_at, motivoPerdida: r.motivo_perdida,
      };
      p.etapa = etapaDe(p);
      p.prioridad = prioridadRevivir(p, hoy);
      return p;
    });

    // Sugerencias de WhatsApp esperando «¿Es prospecto?» en toda la
    // organización: solo el número, sin ver de quién ni qué dicen (#15).
    let sugerencias = { total: 0, mias: 0, masAntigua: null };
    try {
      const { rows: [s] } = await pool.query(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE s.creado_por = $2)::int AS mias,
                MIN(c.calif_at) AS mas_antigua
           FROM whatsapp_conversacion c JOIN whatsapp_sesion s ON s.id = c.sesion_id
          WHERE c.calif_estado = 'por_confirmar' AND s.activo
            AND s.organizacion_id IS NOT DISTINCT FROM $1::uuid`,
        [req.user?.organizacionId || null, usuarioId]);
      sugerencias = { total: s.total, mias: s.mias, masAntigua: s.mas_antigua };
    } catch { /* sin WhatsApp: cero */ }

    const cols = await columnasPersona();
    res.json({
      success: true, hoy, personas, sugerencias,
      etapas: ETAPAS, motivos: MOTIVOS_PERDIDA, canales: CANALES, resultados: RESULTADOS,
      tope: TOPE_REACTIVACION_DIA, camposNuevos: [...cols],
    });
  } catch (e) {
    console.error('❌ tableroProspectos:', e.message);
    res.status(500).json({ success: false, message: 'No se pudo cargar la lista de prospectos.' });
  }
};

// =============================================================================
// Intentos de contacto (#4, #7, #51) y el tope diario de WhatsApp (#6)
// =============================================================================
async function intentosWhatsappHoy(usuarioId, cliente = pool) {
  const { rows: [r] } = await cliente.query(
    `SELECT COUNT(*)::int AS n FROM persona_accion
      WHERE creado_por = $1 AND titulo LIKE $2
        AND (created_at AT TIME ZONE 'America/Santiago')::date = $3::date`,
    [usuarioId, `${PREFIJO_INTENTO}${CANALES.whatsapp} · %`, hoyChile()]);
  return r?.n || 0;
}

// GET /api/personas/prospectos/cupo
export const cupoWhatsapp = async (req, res) => {
  try {
    const usados = await intentosWhatsappHoy(req.user?.usuarioId || null);
    res.json({ success: true, usados, tope: TOPE_REACTIVACION_DIA, quedan: Math.max(0, TOPE_REACTIVACION_DIA - usados) });
  } catch (e) {
    console.error('❌ cupoWhatsapp:', e.message);
    res.status(500).json({ success: false, message: 'No se pudo leer el cupo.' });
  }
};

/**
 * POST /api/personas/:id/intento
 * { canal, resultado, nota?, proximo?: 'hoy'|'manana'|'3d'|'semana'|'AAAA-MM-DD'|null, tituloProximo? }
 * Deja el intento en el historial, mueve la etapa si hubo conversación y agenda
 * el próximo paso. Un intento sin próximo paso no se acepta (#50), salvo que
 * el resultado cierre la puerta (no le interesa, número equivocado).
 */
export const registrarIntento = async (req, res) => {
  const cliente = await pool.connect();
  try {
    const { id } = req.params;
    const canal = Object.hasOwn(CANALES, req.body?.canal) ? req.body.canal : null;
    const resultado = Object.hasOwn(RESULTADOS, req.body?.resultado) ? req.body.resultado : null;
    if (!canal || !resultado) return res.status(400).json({ success: false, message: 'Falta el canal o el resultado.' });
    const nota = String(req.body?.nota || '').trim().slice(0, 2000) || null;
    const cierra = resultado === 'no_interesa' || resultado === 'numero_malo';
    const hoy = hoyChile();
    const proximo = cierra ? null : fechaRapida(req.body?.proximo, hoy);
    if (!cierra && !proximo) {
      return res.status(400).json({ success: false, message: 'Elige el próximo paso: cuándo se le vuelve a contactar.' });
    }

    const p = await cargarPersonaPermitida(req, id, cliente);
    if (!p) return res.status(404).json(NO_ENCONTRADO);

    const usuarioId = req.user?.usuarioId || null;
    if (canal === 'whatsapp') {
      const usados = await intentosWhatsappHoy(usuarioId, cliente);
      if (usados >= TOPE_REACTIVACION_DIA) {
        return res.status(429).json({
          success: false, tope: true,
          message: `Llegaste a los ${TOPE_REACTIVACION_DIA} WhatsApp de hoy. Mañana sigues: mandar en ráfaga desde un número personal arriesga que WhatsApp lo bloquee.`,
        });
      }
    }

    await cliente.query('BEGIN');
    const tipo = canal === 'llamada' ? 'llamar' : 'seguimiento';
    await cliente.query(
      `INSERT INTO persona_accion (persona_id, tipo, titulo, nota, estado, creado_por, completed_at, fecha_hora)
       VALUES ($1, $2, $3, $4, 'completada', $5, now(), now())`,
      [id, tipo, tituloIntento(canal, resultado), nota, usuarioId]);
    // Las acciones pendientes viejas del tipo «próximo paso» se dan por hechas:
    // si no, el próximo contacto seguiría apuntando a la fecha vencida.
    await cliente.query(
      `UPDATE persona_accion SET estado = 'completada', completed_at = now()
        WHERE persona_id = $1 AND estado = 'pendiente' AND fecha_hora < now()`, [id]);
    if (proximo) {
      const titulo = String(req.body?.tituloProximo || '').trim().slice(0, 200)
        || (resultado === 'agendado' ? 'Reunión' : `Volver a contactar por ${CANALES[canal]}`);
      await cliente.query(
        `INSERT INTO persona_accion (persona_id, tipo, titulo, fecha_hora, estado, creado_por)
         VALUES ($1, $2, $3, $4, 'pendiente', $5)`,
        [id, resultado === 'agendado' ? 'reunion' : tipo, titulo, instanteDesdeTexto(proximo, 10), usuarioId]);
    }
    await cliente.query(`UPDATE persona SET fecha_ultimo_contacto = now(), updated_at = now() WHERE id = $1`, [id]);
    if (nota) {
      await cliente.query(
        `INSERT INTO nota (persona_id, texto, usuario_id, usuario_nombre, es_ia) VALUES ($1, $2, $3, $4, false)`,
        [id, `${CANALES[canal]} · ${RESULTADOS[resultado]}: ${nota}`, usuarioId, req.user?.nombre || null]);
    }
    // Hubo conversación → al menos «Contactado» (solo avanza).
    let etapa = p.estado_comercial;
    if (RESULTADO_CON_RESPUESTA.has(resultado) && avanza(p.estado_comercial, 'Contactado')) {
      etapa = 'Contactado';
      await cliente.query(`UPDATE persona SET estado_comercial = 'Contactado' WHERE id = $1`, [id]);
    }
    await sincronizarProxima(cliente, id);
    await cliente.query('COMMIT');

    const usados = canal === 'whatsapp' ? await intentosWhatsappHoy(usuarioId) : null;
    res.json({
      success: true, etapa: etapaDe({ estado: p.estado, estadoComercial: etapa }), proximo,
      // Cerró la puerta: se propone perderlo con el motivo que corresponde.
      proponerPerder: cierra ? (resultado === 'numero_malo' ? 'No califica' : 'Solo consultaba') : null,
      cupo: usados === null ? null : { usados, tope: TOPE_REACTIVACION_DIA },
    });
  } catch (e) {
    await cliente.query('ROLLBACK').catch(() => {});
    console.error('❌ registrarIntento:', e.message);
    res.status(500).json({ success: false, message: 'No se pudo registrar el contacto.' });
  } finally { cliente.release(); }
};

// =============================================================================
// Cambiar estado con el mismo cuidado que la ficha (candado e historial)
// =============================================================================
async function cambiarEstado(cliente, req, personaId, estado, motivo) {
  await cliente.query(`SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))`, [String(personaId), String(estado)]);
  const { rows: [actual] } = await cliente.query(`SELECT estado, estado_comercial FROM persona WHERE id = $1`, [personaId]);
  if (!actual || actual.estado === estado) return false;
  const etapa = estado === 'perdido' ? 'Perdido'
    : estado === 'prospecto' ? 'Contactado'
      : etapaParaEstado(estado, actual.estado_comercial);
  await cliente.query(
    `UPDATE persona SET estado = $2, ${etapa ? 'estado_comercial = $3, ' : ''}updated_at = now() WHERE id = $1`,
    etapa ? [personaId, estado, etapa] : [personaId, estado]);
  await cliente.query(
    `INSERT INTO persona_estado_historial (persona_id, estado_anterior, estado_nuevo, motivo, usuario_id, usuario_nombre)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [personaId, actual.estado, estado, motivo, req.user?.usuarioId || null, req.user?.nombre || null]);
  return true;
}

// POST /api/personas/prospectos/perder  { ids, motivo, detalle? }   (#42, #53)
export const perderLote = async (req, res) => {
  const cliente = await pool.connect();
  try {
    const motivo = MOTIVOS_PERDIDA.includes(req.body?.motivo) ? req.body.motivo : null;
    if (!motivo) return res.status(400).json({ success: false, message: 'Elige el motivo de la pérdida.' });
    const ids = await idsPermitidos(req, req.body?.ids, cliente);
    if (!ids.length) return res.status(400).json({ success: false, message: 'Elige al menos un prospecto.' });
    const texto = textoMotivo(motivo, req.body?.detalle);
    let n = 0;
    await cliente.query('BEGIN');
    for (const id of ids) {
      if (await cambiarEstado(cliente, req, id, 'perdido', texto)) {
        // Lo pendiente de un perdido ya no se hace.
        await cliente.query(`UPDATE persona_accion SET estado = 'completada', completed_at = now() WHERE persona_id = $1 AND estado = 'pendiente'`, [id]);
        await sincronizarProxima(cliente, id);
        n++;
      }
    }
    await cliente.query('COMMIT');
    res.json({ success: true, perdidos: n });
  } catch (e) {
    await cliente.query('ROLLBACK').catch(() => {});
    console.error('❌ perderLote:', e.message);
    res.status(500).json({ success: false, message: 'No se pudieron marcar como perdidos.' });
  } finally { cliente.release(); }
};

// POST /api/personas/prospectos/revivir  { ids, cuando?: 'hoy'|… }   (#9)
export const revivirLote = async (req, res) => {
  const cliente = await pool.connect();
  try {
    const ids = await idsPermitidos(req, req.body?.ids, cliente);
    if (!ids.length) return res.status(400).json({ success: false, message: 'Elige al menos uno.' });
    const dia = fechaRapida(req.body?.cuando || 'hoy', hoyChile());
    let n = 0;
    await cliente.query('BEGIN');
    for (const id of ids) {
      const { rows: [p] } = await cliente.query(`SELECT estado FROM persona WHERE id = $1`, [id]);
      if (!p || p.estado === 'activo') continue;
      if (p.estado !== 'prospecto') await cambiarEstado(cliente, req, id, 'prospecto', 'Volver a intentar');
      await cliente.query(
        `INSERT INTO persona_accion (persona_id, tipo, titulo, fecha_hora, estado, creado_por)
         VALUES ($1, 'prospectar', 'Volver a intentar', $2, 'pendiente', $3)`,
        [id, instanteDesdeTexto(dia, 10), req.user?.usuarioId || null]);
      await sincronizarProxima(cliente, id);
      n++;
    }
    await cliente.query('COMMIT');
    res.json({ success: true, revividos: n, dia });
  } catch (e) {
    await cliente.query('ROLLBACK').catch(() => {});
    console.error('❌ revivirLote:', e.message);
    res.status(500).json({ success: false, message: 'No se pudieron revivir.' });
  } finally { cliente.release(); }
};

// POST /api/personas/prospectos/repartir  { porDia?, ids? }   (#11)
// Reparte los atrasados en los próximos días hábiles, los más prometedores primero.
export const repartirAtrasados = async (req, res) => {
  const cliente = await pool.connect();
  try {
    const porDia = Math.min(40, Math.max(1, Number.parseInt(req.body?.porDia, 10) || 8));
    const hoy = hoyChile();
    const [w, params] = alcance(req, 'p');
    const nHoy = params.push(hoy);
    let filtroIds = '';
    if (Array.isArray(req.body?.ids) && req.body.ids.length) {
      filtroIds = `AND p.id = ANY($${params.push(req.body.ids.filter((x) => ES_UUID.test(String(x))))}::uuid[])`;
    }
    const { rows } = await cliente.query(
      `SELECT p.id, p.nombre, p.necesidad, p.observaciones, p.created_at, p.estado, p.estado_comercial,
              (SELECT MAX(m."timestamp") FROM persona_telefono pt
                 JOIN whatsapp_conversacion c ON ${TEL8('c.telefono')} = ${TEL8('pt.telefono_norm')}
                 JOIN whatsapp_mensaje m ON m.conversacion_id = c.id AND m.direccion = 'in'
                WHERE pt.persona_id = p.id) AS ultima_respuesta
         FROM persona p
        WHERE p.activo AND p.estado = 'prospecto' AND ${w}
          AND (p.proximo_contacto AT TIME ZONE 'America/Santiago')::date < $${nHoy}::date ${filtroIds}`,
      params);
    const orden = rows
      .map((r) => ({ id: r.id, s: prioridadRevivir({ nombre: r.nombre, necesidad: r.necesidad, observaciones: r.observaciones, createdAt: r.created_at, ultimaRespuestaAt: r.ultima_respuesta, estado: r.estado, estadoComercial: r.estado_comercial }, hoy) }))
      .sort((a, b) => b.s - a.s);
    const fechas = repartirFechas(orden.length, hoy, porDia);
    await cliente.query('BEGIN');
    for (let i = 0; i < orden.length; i++) {
      // Sin acciones pendientes vencidas que pisen la fecha nueva.
      await cliente.query(`UPDATE persona_accion SET estado = 'completada', completed_at = now()
                             WHERE persona_id = $1 AND estado = 'pendiente' AND fecha_hora < now()`, [orden[i].id]);
      await cliente.query(
        `INSERT INTO persona_accion (persona_id, tipo, titulo, fecha_hora, estado, creado_por)
         VALUES ($1, 'prospectar', 'Contactar (reprogramado)', $2, 'pendiente', $3)`,
        [orden[i].id, instanteDesdeTexto(fechas[i], 10), req.user?.usuarioId || null]);
      await sincronizarProxima(cliente, orden[i].id);
    }
    await cliente.query('COMMIT');
    res.json({ success: true, repartidos: orden.length, desde: fechas[0] || null, hasta: fechas[fechas.length - 1] || null, porDia });
  } catch (e) {
    await cliente.query('ROLLBACK').catch(() => {});
    console.error('❌ repartirAtrasados:', e.message);
    res.status(500).json({ success: false, message: 'No se pudieron repartir las fechas.' });
  } finally { cliente.release(); }
};

// POST /api/personas/prospectos/lote  { ids, etapa?, ejecutivoId?, proximo? }   (#42)
export const editarLote = async (req, res) => {
  const cliente = await pool.connect();
  try {
    const ids = await idsPermitidos(req, req.body?.ids, cliente);
    if (!ids.length) return res.status(400).json({ success: false, message: 'Elige al menos un prospecto.' });
    const { etapa, ejecutivoId, proximo } = req.body || {};
    if (etapa !== undefined && !['Nuevo', 'Contactado', 'Propuesta enviada', 'Negociando'].includes(etapa)) {
      return res.status(400).json({ success: false, message: 'Para ganar o perder hay botones propios (piden empresa o motivo).' });
    }
    if (ejecutivoId !== undefined && ejecutivoId !== null) {
      const { rows } = await cliente.query(
        `SELECT 1 FROM usuario WHERE id = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid AND rol::text <> 'Cliente'`,
        [ES_UUID.test(String(ejecutivoId)) ? ejecutivoId : null, req.user?.organizacionId || null]);
      if (!rows.length) return res.status(400).json({ success: false, message: 'Ese ejecutivo no es de tu organización.' });
    }
    const dia = proximo ? fechaRapida(proximo, hoyChile()) : null;
    if (proximo && !dia) return res.status(400).json({ success: false, message: 'La fecha no es válida.' });
    await cliente.query('BEGIN');
    for (const id of ids) {
      if (etapa) await cliente.query(`UPDATE persona SET estado_comercial = $2, updated_at = now() WHERE id = $1 AND estado = 'prospecto'`, [id, etapa]);
      if (ejecutivoId !== undefined) await cliente.query(`UPDATE persona SET ejecutivo_id = $2, updated_at = now() WHERE id = $1`, [id, ejecutivoId || null]);
      if (dia) {
        await cliente.query(`UPDATE persona_accion SET estado = 'completada', completed_at = now() WHERE persona_id = $1 AND estado = 'pendiente' AND fecha_hora < now()`, [id]);
        await cliente.query(
          `INSERT INTO persona_accion (persona_id, tipo, titulo, fecha_hora, estado, creado_por)
           VALUES ($1, 'seguimiento', 'Contactar', $2, 'pendiente', $3)`,
          [id, instanteDesdeTexto(dia, 10), req.user?.usuarioId || null]);
        await sincronizarProxima(cliente, id);
      }
    }
    await cliente.query('COMMIT');
    res.json({ success: true, actualizados: ids.length });
  } catch (e) {
    await cliente.query('ROLLBACK').catch(() => {});
    console.error('❌ editarLote:', e.message);
    res.status(500).json({ success: false, message: 'No se pudo aplicar el cambio.' });
  } finally { cliente.release(); }
};

// POST /api/personas/prospectos/necesidades  { items: [{ personaId, necesidad }] }   (#2, #80)
// Guarda lo que propuso la IA (o escribió alguien) SOLO donde no hay nada real.
export const guardarNecesidades = async (req, res) => {
  try {
    const items = (Array.isArray(req.body?.items) ? req.body.items : [])
      .map((x) => ({ id: x?.personaId, t: String(x?.necesidad || '').trim().slice(0, 300) }))
      .filter((x) => x.t && ES_UUID.test(String(x.id)));
    const ids = new Set(await idsPermitidos(req, items.map((x) => x.id)));
    let n = 0;
    for (const x of items.filter((i) => ids.has(i.id))) {
      const { rows: [p] } = await pool.query(`SELECT necesidad FROM persona WHERE id = $1`, [x.id]);
      if (p?.necesidad && !esTextoAutomatico(p.necesidad)) continue;
      await pool.query(`UPDATE persona SET necesidad = $2, updated_at = now() WHERE id = $1`, [x.id, x.t]);
      n++;
    }
    res.json({ success: true, guardadas: n });
  } catch (e) {
    console.error('❌ guardarNecesidades:', e.message);
    res.status(500).json({ success: false, message: 'No se pudo guardar.' });
  }
};

// =============================================================================
// GET /api/personas/:id/whatsapp · la conversación dentro de la ficha (#48)
// Solo de los WhatsApp de quien mira. Si existe en el de otro, se dice que
// existe y de quién es, sin mostrar nada.
// =============================================================================
export const conversacionWhatsapp = async (req, res) => {
  try {
    const { id } = req.params;
    if (!await cargarPersonaPermitida(req, id)) return res.status(404).json(NO_ENCONTRADO);
    const usuarioId = req.user?.usuarioId || null;
    const { rows: convs } = await pool.query(
      `SELECT DISTINCT c.id, c.sesion_id, s.nombre AS sesion, s.creado_por, u.nombre AS dueno
         FROM persona_telefono pt
         JOIN whatsapp_conversacion c ON ${TEL8('c.telefono')} = ${TEL8('pt.telefono_norm')}
         JOIN whatsapp_sesion s ON s.id = c.sesion_id
         LEFT JOIN usuario u ON u.id = s.creado_por
        WHERE pt.persona_id = $1 AND length(${TEL8('pt.telefono_norm')}) = 8
          AND s.organizacion_id IS NOT DISTINCT FROM $2::uuid`,
      [id, req.user?.organizacionId || null]);
    const mias = convs.filter((c) => c.creado_por === usuarioId);
    const ajenas = convs.filter((c) => c.creado_por !== usuarioId).map((c) => ({ sesion: c.sesion, dueno: c.dueno }));
    let mensajes = [];
    if (mias.length) {
      const { rows } = await pool.query(
        `SELECT * FROM (
            SELECT m.id, m.direccion, m.cuerpo, m.tipo, m.es_ia, m."timestamp" AS at, s.nombre AS sesion
              FROM whatsapp_mensaje m JOIN whatsapp_conversacion c ON c.id = m.conversacion_id
              JOIN whatsapp_sesion s ON s.id = c.sesion_id
             WHERE m.conversacion_id = ANY($1::uuid[])
             ORDER BY m."timestamp" DESC LIMIT 120) x
          ORDER BY at ASC`,
        [mias.map((c) => c.id)]);
      mensajes = rows;
    }
    res.json({ success: true, mensajes, conversaciones: mias.map((c) => ({ id: c.id, sesion: c.sesion })), ajenas });
  } catch (e) {
    console.error('❌ conversacionWhatsapp:', e.message);
    res.status(500).json({ success: false, message: 'No se pudo leer la conversación.' });
  }
};

// =============================================================================
// Papelera (#64): eliminar ya no borra para siempre
// =============================================================================
// GET /api/personas/papelera
export const papelera = async (req, res) => {
  try {
    const [w, params] = alcance(req, 'p');
    const { rows } = await pool.query(
      `SELECT p.id, p.nombre, p.apellidos, p.estado, p.updated_at,
              (SELECT array_agg(pt.telefono) FROM persona_telefono pt WHERE pt.persona_id = p.id) AS telefonos
         FROM persona p WHERE p.activo = false AND ${w}
        ORDER BY p.updated_at DESC LIMIT 300`, params);
    res.json({ success: true, personas: rows.map((r) => ({
      id: r.id, nombreCompleto: [r.nombre, r.apellidos].filter(Boolean).join(' ') || '(sin nombre)',
      estado: r.estado, eliminadoAt: r.updated_at, telefonos: r.telefonos || [],
    })) });
  } catch (e) {
    console.error('❌ papelera:', e.message);
    res.status(500).json({ success: false, message: 'No se pudo leer la papelera.' });
  }
};

// POST /api/personas/:id/restaurar
export const restaurar = async (req, res) => {
  try {
    const { rows: [p] } = await pool.query(`SELECT organizacion_id, creado_por, ejecutivo_id FROM persona WHERE id = $1`, [req.params.id]);
    const propio = p && (p.organizacion_id || null) === (req.user?.organizacionId || null)
      && (esAdmin(req) || [p.creado_por, p.ejecutivo_id].includes(req.user?.usuarioId));
    if (!propio) return res.status(404).json(NO_ENCONTRADO);
    await pool.query(`UPDATE persona SET activo = true, updated_at = now() WHERE id = $1`, [req.params.id]);
    res.json({ success: true });
  } catch (e) {
    console.error('❌ restaurar:', e.message);
    res.status(500).json({ success: false, message: 'No se pudo restaurar.' });
  }
};

// =============================================================================
// GET /api/personas/prospectos/metricas · cómo va la venta (#74–#79)
// =============================================================================
export const metricasProspectos = async (req, res) => {
  try {
    const [w, params] = alcance(req, 'p');
    const q = (sql) => pool.query(sql, params).then((r) => r.rows);
    const [porMes, motivos, porOrigen, porEjecutivo, cierre, primeraResp, ingreso] = await Promise.all([
      // Nuevos → contactados → propuesta → ganados, por mes de entrada.
      q(`SELECT to_char(p.created_at AT TIME ZONE 'America/Santiago', 'YYYY-MM') AS mes,
                COUNT(*)::int AS nuevos,
                COUNT(*) FILTER (WHERE p.fecha_ultimo_contacto > p.created_at + interval '1 minute'
                                   OR EXISTS (SELECT 1 FROM persona_accion a WHERE a.persona_id = p.id AND a.titulo LIKE '${PREFIJO_INTENTO}%'))::int AS contactados,
                COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM cotizacion c WHERE c.persona_id = p.id AND c.enviada_at IS NOT NULL)
                                   OR p.estado_comercial IN ('Propuesta enviada', 'Negociando', 'Reunión'))::int AS propuesta,
                COUNT(*) FILTER (WHERE p.estado = 'activo')::int AS ganados,
                COUNT(*) FILTER (WHERE p.estado = 'perdido')::int AS perdidos
           FROM persona p WHERE ${w} AND p.created_at > now() - interval '12 months'
          GROUP BY 1 ORDER BY 1`),
      // Un motivo por perdido: el último que no sea el «Cambio manual» duplicado.
      q(`SELECT x.motivo, COUNT(*)::int AS n FROM (
            SELECT DISTINCT ON (p.id) h.motivo
              FROM persona p JOIN persona_estado_historial h ON h.persona_id = p.id AND h.estado_nuevo = 'perdido'
             WHERE ${w} AND p.estado = 'perdido'
             ORDER BY p.id, (h.motivo ILIKE 'Cambio manual%'), h.created_at DESC) x
          GROUP BY 1`),
      q(`SELECT COALESCE(p.origen::text, 'sin origen') AS origen, COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE p.estado = 'activo')::int AS ganados
           FROM persona p WHERE ${w} GROUP BY 1 ORDER BY 2 DESC`),
      q(`SELECT COALESCE(u.nombre, 'Sin ejecutivo') AS ejecutivo, COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE p.estado = 'prospecto')::int AS abiertos,
                COUNT(*) FILTER (WHERE p.estado = 'activo')::int AS ganados
           FROM persona p LEFT JOIN usuario u ON u.id = p.ejecutivo_id WHERE ${w} GROUP BY 1 ORDER BY 2 DESC`),
      q(`SELECT ROUND(AVG(EXTRACT(EPOCH FROM (h.created_at - p.created_at)) / 86400))::int AS dias, COUNT(*)::int AS n
           FROM persona p JOIN persona_estado_historial h ON h.persona_id = p.id
          WHERE ${w} AND h.estado_anterior = 'prospecto' AND h.estado_nuevo = 'activo'
            -- Creado y convertido en el mismo momento (alta directa) no es un cierre.
            AND h.created_at > p.created_at + interval '1 hour'`),
      // Primera respuesta nuestra a un prospecto nuevo de WhatsApp (#74).
      q(`SELECT ROUND(percentile_cont(0.5) WITHIN GROUP (ORDER BY horas * 60)::numeric, 0) AS mediana_minutos, COUNT(*)::int AS n
           FROM (
             SELECT EXTRACT(EPOCH FROM (MIN(m.timestamp) FILTER (WHERE m.direccion = 'out' AND m.es_ia IS NOT TRUE)
                                       - MIN(m.timestamp) FILTER (WHERE m.direccion = 'in'))) / 3600 AS horas
               FROM persona p JOIN persona_telefono pt ON pt.persona_id = p.id
               JOIN whatsapp_conversacion c ON ${TEL8('c.telefono')} = ${TEL8('pt.telefono_norm')}
               JOIN whatsapp_mensaje m ON m.conversacion_id = c.id
              WHERE ${w} AND p.origen = 'whatsapp' AND p.created_at > now() - interval '6 months'
              GROUP BY p.id) x WHERE horas > 0`),
      // Lo que facturan hoy las empresas de quienes fueron prospectos (#79).
      q(`SELECT to_char(c.periodo, 'YYYY-MM') AS mes, SUM(c.monto_facturado)::numeric AS neto
           FROM persona p JOIN persona_empresa pe ON pe.persona_id = p.id
           JOIN cobro_mensual c ON c.empresa_id = pe.empresa_id
          WHERE ${w} AND p.estado = 'activo' AND c.periodo > now() - interval '12 months'
          GROUP BY 1 ORDER BY 1`).catch(() => []),
    ]);
    const motivosAgrupados = {};
    for (const m of motivos) {
      const k = leerMotivo(m.motivo).motivo;
      motivosAgrupados[k] = (motivosAgrupados[k] || 0) + m.n;
    }
    res.json({
      success: true, porMes,
      motivos: Object.entries(motivosAgrupados).map(([motivo, n]) => ({ motivo, n })).sort((a, b) => b.n - a.n),
      porOrigen, porEjecutivo,
      diasCierre: cierre[0]?.dias ?? null, cierres: cierre[0]?.n ?? 0,
      primeraRespuestaMin: primeraResp[0]?.mediana_minutos === null || primeraResp[0]?.mediana_minutos === undefined ? null : Number(primeraResp[0].mediana_minutos),
      primeraRespuestaN: primeraResp[0]?.n || 0,
      ingreso: ingreso.map((r) => ({ mes: r.mes, neto: Number(r.neto) || 0 })),
    });
  } catch (e) {
    console.error('❌ metricasProspectos:', e.message);
    res.status(500).json({ success: false, message: 'No se pudieron calcular los resultados.' });
  }
};

// =============================================================================
// GET /api/personas/:id/duplicados · ¿hay otra ficha con su teléfono o RUT? (#63)
// =============================================================================
export const posiblesDuplicados = async (req, res) => {
  try {
    if (!await cargarPersonaPermitida(req, req.params.id)) return res.status(404).json(NO_ENCONTRADO);
    const { rows } = await pool.query(
      `SELECT DISTINCT o.id, o.nombre, o.apellidos, o.estado
         FROM persona p
         JOIN persona o ON o.id <> p.id AND o.activo AND o.organizacion_id IS NOT DISTINCT FROM p.organizacion_id
        WHERE p.id = $1 AND (
              (p.rut_hash IS NOT NULL AND o.rut_hash = p.rut_hash)
           OR EXISTS (SELECT 1 FROM persona_telefono a JOIN persona_telefono b ON ${TEL8('a.telefono_norm')} = ${TEL8('b.telefono_norm')}
                       WHERE a.persona_id = p.id AND b.persona_id = o.id AND length(${TEL8('a.telefono_norm')}) = 8))
        LIMIT 5`, [req.params.id]);
    res.json({ success: true, duplicados: rows.map((r) => ({ id: r.id, nombreCompleto: [r.nombre, r.apellidos].filter(Boolean).join(' '), estado: r.estado })) });
  } catch (e) {
    console.error('❌ posiblesDuplicados:', e.message);
    res.status(500).json({ success: false, message: 'No se pudo revisar.' });
  }
};

// PUT /api/personas/:id/extra  { valorEstimado?, referidoPor?, campana?, calificacion? }  (#18, #19, #54, #58)
export const guardarExtra = async (req, res) => {
  try {
    if (!await cargarPersonaPermitida(req, req.params.id)) return res.status(404).json(NO_ENCONTRADO);
    const cols = await columnasPersona();
    if (!cols.size) return res.status(409).json({ success: false, sinMigracion: true, message: 'Falta aplicar la migración 2026-12-08_prospectos.sql para guardar estos datos.' });
    const sets = []; const vals = [req.params.id];
    const poner = (col, v) => { if (cols.has(col)) { vals.push(v); sets.push(`${col} = $${vals.length}`); } };
    const b = req.body || {};
    if (b.valorEstimado !== undefined) {
      const n = b.valorEstimado === null || b.valorEstimado === '' ? null : Math.round(Number(String(b.valorEstimado).replace(/\D/g, '')));
      if (n !== null && (!Number.isFinite(n) || n < 0 || n > 999_999_999)) return res.status(400).json({ success: false, message: 'El valor no es válido.' });
      poner('valor_estimado', n);
    }
    if (b.referidoPor !== undefined) poner('referido_por', String(b.referidoPor || '').trim().slice(0, 200) || null);
    if (b.campana !== undefined) poner('campana', String(b.campana || '').trim().slice(0, 120) || null);
    if (b.calificacion !== undefined) {
      const c = b.calificacion && typeof b.calificacion === 'object' ? b.calificacion : null;
      const limpio = c ? Object.fromEntries(Object.entries(c).filter(([k]) => ['tipo', 'ventas', 'trabajadores', 'urgencia', 'planSugerido'].includes(k))
        .map(([k, v]) => [k, typeof v === 'number' ? v : String(v ?? '').slice(0, 60)])) : null;
      poner('calificacion', limpio ? JSON.stringify(limpio) : null);
    }
    if (!sets.length) return res.json({ success: true });
    await pool.query(`UPDATE persona SET ${sets.join(', ')}, updated_at = now() WHERE id = $1`, vals);
    res.json({ success: true });
  } catch (e) {
    console.error('❌ guardarExtra:', e.message);
    res.status(500).json({ success: false, message: 'No se pudo guardar.' });
  }
};

// GET /api/personas/prospectos/tramos · los precios por tramo para sugerir plan (#55)
// La misma tabla que usan el Cobro del Mes y el bot de WhatsApp.
export const tramosPlanes = async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT lower(p.nombre) AS plan, t.tramo_orden AS tramo, t.tramo_min::float8 AS min,
              t.tramo_max::float8 AS max, t.precio_neto::float8 AS neto
         FROM plan p JOIN plan_precio_tramo t ON t.plan_id = p.id AND t.activo
        WHERE p.organizacion_id IS NOT DISTINCT FROM $1::uuid AND lower(p.nombre) IN ('emprendedor', 'go', 'executive')
        ORDER BY 1, 2`, [req.user?.organizacionId || null]);
    res.json({ success: true, tramos: rows });
  } catch (e) {
    console.error('❌ tramosPlanes:', e.message);
    res.json({ success: true, tramos: [] });
  }
};

// Exportado para el estado coherente al cambiar la etapa desde la ficha.
export { estadoParaEtapa };
