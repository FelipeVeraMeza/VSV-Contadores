// ============================================================================
// TAREAS · quién cambió qué y cuándo · 23-12-2026
// ----------------------------------------------------------------------------
// La tabla `tarea` guarda solo cómo está HOY: si alguien la cierra por error no
// hay forma de saber en qué estado estaba. No hace falta una tabla nueva: la
// bitácora del sistema ya existe, tiene índice por entidad y sabe quién fue.
//
// REGLA DE LA BITÁCORA: nada sensible. De la descripción se anota que cambió,
// nunca el texto (hay tareas que traen claves de clientes pegadas).
// ============================================================================
import { pool } from '../../database/db.js';
import { registrar } from '../../utils/bitacora.js';
import { NOMBRE_ESTADO, NOMBRE_PRIORIDAD, diaChile } from '../../lib/tareas.js';

export const SQL_FOTO = `
    SELECT t.id, t.titulo, t.descripcion, t.estado, t.prioridad, t.vence_at, t.visibilidad, t.completed_at, t.archivada_at,
           t.responsable_id, t.creado_por, t.proyecto_id, t.parent_id, t.empresa_id, t.persona_id,
           u.nombre AS responsable, pr.nombre AS proyecto, m.titulo AS madre, e.razon_social AS empresa
      FROM tarea t
      LEFT JOIN usuario u ON u.id = t.responsable_id
      LEFT JOIN proyecto pr ON pr.id = t.proyecto_id
      LEFT JOIN tarea m ON m.id = t.parent_id
      LEFT JOIN empresa e ON e.id = t.empresa_id`;

/** Cómo está la tarea ahora, con los nombres que lee una persona. */
export const fotoTarea = async (id, org) => (await pool.query(
    `${SQL_FOTO} WHERE t.id = $1 AND t.organizacion_id IS NOT DISTINCT FROM $2::uuid`, [id, org])).rows[0] || null;

const fecha = (v) => (v ? diaChile(v).split('-').reverse().join('-') : 'sin fecha');
const CAMPOS = [
    ['estado', 'Estado', (f) => NOMBRE_ESTADO[f.estado] || f.estado],
    ['prioridad', 'Prioridad', (f) => NOMBRE_PRIORIDAD[f.prioridad] || f.prioridad],
    ['responsable_id', 'Responsable', (f) => f.responsable || 'sin responsable'],
    ['vence_at', 'Entrega', (f) => fecha(f.vence_at)],
    ['proyecto_id', 'Proyecto', (f) => f.proyecto || 'sin proyecto'],
    ['parent_id', 'Tarea madre', (f) => f.madre || 'ninguna'],
    ['empresa_id', 'Empresa', (f) => f.empresa || 'ninguna'],
    ['visibilidad', 'La ve', (f) => (f.visibilidad === 'privada' ? 'solo los involucrados' : 'todo el proyecto')],
    ['titulo', 'Nombre', (f) => f.titulo],
];
const igual = (a, b) => (a instanceof Date || b instanceof Date ? new Date(a || 0).getTime() === new Date(b || 0).getTime() : (a ?? null) === (b ?? null));

/** Lo que cambió entre dos fotos: [{ campo, nombre, antes, despues }]. */
export const compararFotos = (antes, despues) => {
    const cambios = CAMPOS.filter(([c]) => !igual(antes[c], despues[c]))
        .map(([campo, nombre, ver]) => ({ campo, nombre, antes: ver(antes), despues: ver(despues) }));
    if (!igual(antes.descripcion, despues.descripcion)) cambios.push({ campo: 'descripcion', nombre: 'Descripción', antes: null, despues: null });
    return cambios;
};
export const textoCambios = (cambios) => cambios
    .map((c) => (c.campo === 'descripcion' ? 'Cambió la descripción' : `${c.nombre}: ${c.antes} → ${c.despues}`)).join(' · ');

export const anotarCambios = async (req, antes, despues, { porque = null } = {}) => {
    if (!antes || !despues) return;
    const cambios = compararFotos(antes, despues);
    if (!cambios.length) return;
    await registrar(req, {
        modulo: 'tareas', accion: 'cambio', entidad: 'tarea', entidadId: despues.id,
        descripcion: textoCambios(cambios), detalle: { cambios, ...(porque ? { porque } : {}) },
    });
};

/** El historial de una tarea, lo más nuevo primero. Nunca rompe la ficha. */
export const historialDe = async (id, org, limite = 40) => {
    try {
        const { rows } = await pool.query(
            `SELECT usuario_nombre, accion, descripcion, detalle->>'porque' AS porque, created_at FROM bitacora_sistema
              WHERE entidad = 'tarea' AND entidad_id = $1::text AND organizacion_id IS NOT DISTINCT FROM $2::uuid
                AND modulo = 'tareas' AND accion IN ('cambio', 'archivar', 'desarchivar', 'crear')
              ORDER BY created_at DESC, id DESC LIMIT $3`, [String(id), org, limite]);
        return rows.map((r) => ({ quien: r.usuario_nombre || 'Sistema', accion: r.accion, texto: r.descripcion, porque: r.porque, cuando: r.created_at }));
    } catch (err) {
        console.warn('⚠️  No se pudo leer el historial de la tarea:', err.message);
        return [];
    }
};
