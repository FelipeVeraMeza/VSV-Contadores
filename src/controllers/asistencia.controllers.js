// ============================================================================
// MÓDULO DE REMUNERACIONES — Asistencia (registro de jornada por período)
//
// Resumen mensual por trabajador (días trabajados, ausencias, atrasos, horas
// extra). Registro informativo; no altera la liquidación automáticamente.
// Multi-tenant: todo verifica organizacion_id del usuario. Solo admin.
// ============================================================================
import { pool } from '../database/db.js';
import { empresaPermitida, veSoloAsignadas } from '../utils/scope.js';
import { ES_UUID } from '../middleware/uuid.middleware.js';

const primerDia = (periodo) => {
  const m = String(periodo || '').match(/^(\d{4})-(\d{2})/);
  return m && Number(m[2]) >= 1 && Number(m[2]) <= 12 ? `${m[1]}-${m[2]}-01` : null; // mes 01–12
};

// EL MISMO PORTERO QUE LIQUIDACIONES · 03-10-2026
// Se comparaba SOLO la organización: quien ve únicamente sus empresas asignadas
// abría la ficha, las vacaciones, los finiquitos y la asistencia de cualquier
// trabajador de la oficina. `empresaPermitida` mira organización y asignación
// (y un id que no es uuid ya no da 500).
const deMiAlcance = async (req, fila) => {
  if (!fila || (fila.organizacion_id || null) !== (req.user?.organizacionId || null)) return false;
  return !fila.empresa_id || !!(await empresaPermitida(req, fila.empresa_id));
};

const cargarTrabajador = async (req, trabajadorId) => {
  if (!ES_UUID.test(String(trabajadorId ?? ''))) return null;
  const { rows } = await pool.query('SELECT * FROM rem_trabajador WHERE id = $1', [trabajadorId]);
  const t = rows[0];
  return (await deMiAlcance(req, t)) ? t : null;
};

const aFila = (r) => ({
  id: r.id, trabajadorId: r.trabajador_id, periodo: r.periodo,
  diasTrabajados: Number(r.dias_trabajados), diasAusente: Number(r.dias_ausente),
  atrasosMin: Number(r.atrasos_min), horasExtra: Number(r.horas_extra), obs: r.obs || '',
});

// Lista la asistencia: por trabajador, o consolidada por empresa/organización.
export const listAsistencia = async (req, res) => {
  try {
    const orgId = req.user?.organizacionId || null;
    if (req.query.trabajadorId) {
      const t = await cargarTrabajador(req, req.query.trabajadorId);
      if (!t) return res.status(404).json({ message: 'Trabajador no encontrado' });
      const { rows } = await pool.query(
        'SELECT * FROM rem_asistencia_periodo WHERE trabajador_id = $1 ORDER BY periodo DESC',
        [t.id]
      );
      return res.status(200).json(rows.map(aFila));
    }
    const empresaId = (req.query.empresaId && req.query.empresaId !== 'undefined') ? req.query.empresaId : null;
    if (empresaId && !await empresaPermitida(req, empresaId)) {
      return res.status(404).json({ message: 'Empresa no encontrada en tu organización' });
    }
    if (!empresaId && veSoloAsignadas(req)) return res.status(200).json([]);
    const col = empresaId ? 'a.empresa_id' : 'a.organizacion_id';
    // La organización va SIEMPRE: con solo `empresa_id` del query, el id de una
    // empresa ajena mostraba la asistencia de sus trabajadores.
    const params = [empresaId || orgId, orgId];
    let filtro = ' AND a.organizacion_id IS NOT DISTINCT FROM $2::uuid';
    const periodoDate = primerDia(req.query.periodo);
    if (periodoDate) { params.push(periodoDate); filtro += ' AND a.periodo = $3'; }
    const { rows } = await pool.query(
      `SELECT a.*, t.nombres, t.apellido_paterno, t.apellido_materno, e.razon_social AS empresa_nombre
       FROM rem_asistencia_periodo a JOIN rem_trabajador t ON t.id = a.trabajador_id
       LEFT JOIN empresa e ON e.id = a.empresa_id
       WHERE ${col} = $1${filtro}
       ORDER BY a.periodo DESC, t.nombres LIMIT 1000`,
      params
    );
    return res.status(200).json(rows.map(r => ({
      ...aFila(r),
      empleado: [r.nombres, r.apellido_paterno, r.apellido_materno].filter(Boolean).join(' ').trim(),
      empresa: r.empresa_nombre || '',
    })));
  } catch (e) {
    console.error('❌ listAsistencia:', e.message);
    return res.status(500).json({ message: 'Error al listar la asistencia' });
  }
};

// Crea o actualiza el registro de asistencia de un trabajador en el período.
export const upsertAsistencia = async (req, res) => {
  try {
    const b = req.body || {};
    const periodoDate = primerDia(b.periodo);
    if (!periodoDate) return res.status(400).json({ message: 'Período inválido (use YYYY-MM)' });
    const t = await cargarTrabajador(req, b.trabajadorId);
    if (!t) return res.status(404).json({ message: 'Trabajador no encontrado' });

    // Los valores fuera de rango se recortaban sin avisar (45 días → 31, «abc»
    // → 30, -3 → 0): la pantalla decía «guardado» con otro número.
    const num = (v, d = 0) => (v === undefined || v === null || v === '' ? d : Number(v));
    const campos = { diasTrabajados: num(b.diasTrabajados, 30), diasAusente: num(b.diasAusente),
                     atrasosMin: num(b.atrasosMin), horasExtra: num(b.horasExtra) };
    for (const [k, v] of Object.entries(campos)) {
      if (!Number.isFinite(v) || v < 0) return res.status(400).json({ message: `El campo ${k} tiene que ser un número mayor o igual a cero.` });
    }
    if (campos.diasTrabajados > 31 || campos.diasAusente > 31 || campos.diasTrabajados + campos.diasAusente > 31) {
      return res.status(400).json({ message: 'Los días trabajados y ausentes no pueden sumar más de 31 en el mes.' });
    }
    const { rows } = await pool.query(
      `INSERT INTO rem_asistencia_periodo
         (organizacion_id, empresa_id, trabajador_id, periodo, dias_trabajados, dias_ausente, atrasos_min, horas_extra, obs, creado_por)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       ON CONFLICT (trabajador_id, periodo) DO UPDATE SET
         dias_trabajados = EXCLUDED.dias_trabajados, dias_ausente = EXCLUDED.dias_ausente,
         atrasos_min = EXCLUDED.atrasos_min, horas_extra = EXCLUDED.horas_extra,
         obs = EXCLUDED.obs, updated_at = CURRENT_TIMESTAMP
       RETURNING *`,
      [t.organizacion_id, t.empresa_id, t.id, periodoDate,
       campos.diasTrabajados, campos.diasAusente,
       Math.round(campos.atrasosMin), campos.horasExtra, b.obs || null,
       req.user?.usuarioId || null]
    );
    return res.status(200).json({ success: true, asistencia: aFila(rows[0]) });
  } catch (e) {
    console.error('❌ upsertAsistencia:', e.message);
    return res.status(500).json({ message: 'Error al guardar la asistencia' });
  }
};

export const deleteAsistencia = async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT a.id, t.organizacion_id, t.empresa_id FROM rem_asistencia_periodo a JOIN rem_trabajador t ON t.id = a.trabajador_id
       WHERE a.id = $1`,
      [req.params.id]
    );
    if (!await deMiAlcance(req, rows[0])) return res.status(404).json({ message: 'Registro no encontrado' });
    await pool.query('DELETE FROM rem_asistencia_periodo WHERE id = $1', [req.params.id]);
    return res.status(200).json({ success: true });
  } catch (e) {
    console.error('❌ deleteAsistencia:', e.message);
    return res.status(500).json({ message: 'Error al eliminar el registro' });
  }
};
