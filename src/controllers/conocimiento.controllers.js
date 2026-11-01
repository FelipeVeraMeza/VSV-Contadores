// ============================================================================
// CONOCIMIENTO DEL ASISTENTE · lo que el equipo le enseña a VSV AI
// ----------------------------------------------------------------------------
// «Aprendamos: TELEX siempre paga después del 10, no lo marquen moroso antes.»
// «Recuerda que la Cata es Catalina Rojas.»
// «Cuando pregunte por "la firma", me refiero a VOLLAIRE & OLIVOS.»
//
// VSV AI no tiene base de datos y su memoria se borra al reiniciar. Lo que
// aprende vive ACÁ, en la base de VSV PRO, con la misma sesión y aislamiento
// por organización que todo lo demás. En cada pregunta, VSV AI trae lo
// visible para quien pregunta y usa lo relacionado.
//
// ALCANCE
//   · equipo   → lo usa el asistente con todos los de la organización (por omisión)
//   · personal → solo con quien lo enseñó («a mí háblame de tú»)
//
// LO QUE NO SE GUARDA: claves. El 31-08-2026 se sacaron RUT y claves del SII
// de clientes que el equipo había escrito en un campo de texto libre del CRM.
// Un «aprende que la clave de TELEX es…» terminaría igual, y además viajaría
// en cada pregunta a un modelo externo. Se rechaza con un mensaje claro.
//
// OLVIDAR NO BORRA: marca `activo = false` con quién y cuándo. Si alguien
// borra algo por error, se puede ver qué era (RNF-9.3, historial append-only).
// ============================================================================
import { pool } from '../database/db.js';
import { registrar } from '../utils/bitacora.js';

const MIN = 3;
const MAX = 600;
const MAX_ACTIVOS_ORG = 500;
const ES_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Una clave escrita: «clave del SII es abc123», «contraseña: x», «password=…»,
// «pin 1234». El valor tiene que PARECER una clave (lleva un número o un
// símbolo): «la clave del éxito es cobrar a tiempo» no es una clave.
export const PARECE_CLAVE =
  /\b(clave|contrase[ñn]a|password|passwd|pass|pin|token|api[\s_-]?key)\b[^.\n]{0,40}?(\bes\b|:|=)\s*(?=\S*[\d@#$%&*!?_.-])\S{4,}/i;

let tablaLista = null;
const asegurarTabla = () => {
  // Una sola vez por proceso, y si falla se reintenta en la próxima llamada.
  tablaLista ??= pool.query(`
      CREATE TABLE IF NOT EXISTS ia_conocimiento (
        id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        organizacion_id uuid,
        usuario_id      uuid REFERENCES usuario(id) ON DELETE SET NULL,
        autor_nombre    varchar(200),
        alcance         varchar(12) NOT NULL DEFAULT 'equipo',
        tema            varchar(60),
        texto           text NOT NULL,
        origen          varchar(20) NOT NULL DEFAULT 'conversacion',
        activo          boolean NOT NULL DEFAULT true,
        created_at      timestamptz NOT NULL DEFAULT NOW(),
        olvidado_at     timestamptz,
        olvidado_por    varchar(200)
      );
      CREATE INDEX IF NOT EXISTS idx_ia_conocimiento_org
          ON ia_conocimiento (organizacion_id, activo, created_at DESC);
  `).catch((e) => { tablaLista = null; throw e; });
  return tablaLista;
};

const normalizar = (t) => String(t || '').toLowerCase().normalize('NFD')
  .replace(/[̀-ͯ]/g, '').replace(/[^\w\s]/g, ' ').replace(/\s+/g, ' ').trim();

const visibleSql = `organizacion_id IS NOT DISTINCT FROM $1::uuid AND activo
                    AND (alcance = 'equipo' OR usuario_id = $2::uuid)`;

const paraMostrar = (req) => (r) => ({
  id: r.id,
  texto: r.texto,
  tema: r.tema,
  alcance: r.alcance,
  autor: r.autor_nombre,
  fecha: r.created_at,
  esMio: r.usuario_id === req.user?.usuarioId,
  puedoOlvidar: r.usuario_id === req.user?.usuarioId || req.user?.rol === 'Administrador',
});

// ── GET /api/asistente/conocimiento ─────────────────────────────────────────
export const listarConocimiento = async (req, res) => {
  try {
    await asegurarTabla();
    const { rows } = await pool.query(
      `SELECT * FROM ia_conocimiento WHERE ${visibleSql}
        ORDER BY created_at DESC LIMIT ${MAX_ACTIVOS_ORG}`,
      [req.user?.organizacionId || null, req.user?.usuarioId || null]);
    return res.json({ success: true, conocimientos: rows.map(paraMostrar(req)) });
  } catch (error) {
    console.error('❌ Error listando conocimiento:', error.message);
    return res.status(500).json({ success: false, message: 'No pude leer lo que sé.' });
  }
};

// ── POST /api/asistente/conocimiento ────────────────────────────────────────
export const ensenar = async (req, res) => {
  try {
    await asegurarTabla();
    const texto = typeof req.body?.texto === 'string' ? req.body.texto.trim().replace(/\s+/g, ' ') : '';
    const alcance = req.body?.alcance === 'personal' ? 'personal' : 'equipo';
    const tema = typeof req.body?.tema === 'string' ? req.body.tema.trim().slice(0, 60) || null : null;
    const origen = req.body?.origen === 'manual' ? 'manual' : 'conversacion';

    if (texto.length < MIN) return res.status(400).json({ success: false, message: 'No entendí qué tengo que aprender.' });
    if (texto.length > MAX) {
      return res.status(400).json({ success: false, message: `Es muy largo para recordarlo de una vez (máximo ${MAX} caracteres). Enséñamelo por partes.` });
    }
    if (PARECE_CLAVE.test(texto)) {
      return res.status(400).json({
        success: false, motivo: 'clave',
        message: 'No guardo claves ni contraseñas: viajarían en cada consulta. Las credenciales van en la ficha de la empresa, que las guarda cifradas.',
      });
    }

    const org = req.user?.organizacionId || null;
    const uid = req.user?.usuarioId || null;

    // Lo mismo dos veces no se guarda dos veces: se devuelve lo que ya estaba.
    const { rows: iguales } = await pool.query(
      `SELECT * FROM ia_conocimiento WHERE ${visibleSql}`, [org, uid]);
    const repetido = iguales.find((r) => normalizar(r.texto) === normalizar(texto));
    if (repetido) return res.json({ success: true, repetido: true, conocimiento: paraMostrar(req)(repetido) });

    if (iguales.length >= MAX_ACTIVOS_ORG) {
      return res.status(400).json({ success: false, message: 'Ya sé demasiadas cosas. Revisa «Lo que sé» y olvida las que ya no sirven.' });
    }

    const { rows: [nuevo] } = await pool.query(
      `INSERT INTO ia_conocimiento (organizacion_id, usuario_id, autor_nombre, alcance, tema, texto, origen)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
      [org, uid, req.user?.nombre || null, alcance, tema, texto, origen]);

    await registrar(req, {
      modulo: 'asistente', accion: 'aprender', entidad: 'conocimiento', entidadId: nuevo.id,
      descripcion: `Le enseñó a VSV AI (${alcance}): ${texto.slice(0, 160)}`,
    });
    return res.status(201).json({ success: true, conocimiento: paraMostrar(req)(nuevo) });
  } catch (error) {
    console.error('❌ Error guardando conocimiento:', error.message);
    return res.status(500).json({ success: false, message: 'No pude guardarlo. Inténtalo de nuevo.' });
  }
};

// ── DELETE /api/asistente/conocimiento/:id ──────────────────────────────────
export const olvidar = async (req, res) => {
  try {
    await asegurarTabla();
    const { id } = req.params;
    if (!ES_UUID.test(id || '')) return res.status(404).json({ success: false, message: 'No encontré eso.' });

    const { rows: [c] } = await pool.query(
      `SELECT * FROM ia_conocimiento WHERE id = $3::uuid AND ${visibleSql}`,
      [req.user?.organizacionId || null, req.user?.usuarioId || null, id]);
    if (!c) return res.status(404).json({ success: false, message: 'No encontré eso entre lo que sé.' });

    // Lo del equipo lo puede olvidar quien lo enseñó o un administrador. Si no,
    // cualquiera podría borrarle al asistente lo que otro le enseñó.
    const puede = c.usuario_id === req.user?.usuarioId || req.user?.rol === 'Administrador';
    if (!puede) {
      return res.status(403).json({ success: false, message: `Eso lo enseñó ${c.autor_nombre || 'otra persona'}; solo esa persona o un administrador puede hacer que lo olvide.` });
    }

    await pool.query(
      `UPDATE ia_conocimiento SET activo = false, olvidado_at = NOW(), olvidado_por = $2 WHERE id = $1`,
      [id, req.user?.nombre || null]);
    await registrar(req, {
      modulo: 'asistente', accion: 'olvidar', entidad: 'conocimiento', entidadId: id,
      descripcion: `Hizo que VSV AI olvidara: ${c.texto.slice(0, 160)}`,
    });
    return res.json({ success: true, olvidado: { id, texto: c.texto } });
  } catch (error) {
    console.error('❌ Error olvidando conocimiento:', error.message);
    return res.status(500).json({ success: false, message: 'No pude olvidarlo. Inténtalo de nuevo.' });
  }
};
