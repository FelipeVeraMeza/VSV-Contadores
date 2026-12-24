// ============================================================================
// TAREAS · cambiar muchas de una vez · 23-12-2026
// ----------------------------------------------------------------------------
// Hay 286 tareas abiertas que nadie mueve hace más de un mes y una madre con 225
// hijas: ordenarlas de a una no es una opción, y por eso no se ordenan.
//
// REGLAS
//   · Se aplica solo a lo que la persona ve; lo demás se informa, no se calla.
//   · Una madre con hijas abiertas fuera de la selección NO se completa.
//   · UN aviso por persona, no uno por tarea: 40 campanazos seguidos enseñan a
//     ignorar la campana.
//   · Devuelve cómo estaba cada una (`anteriores`) para poder deshacer.
// ============================================================================
import { pool } from '../database/db.js';
import { registrar } from '../utils/bitacora.js';
import { notificar } from '../utils/notificaciones.js';
import { instanteDesdeTexto } from '../lib/hoyChile.js';
import { NOMBRE_ESTADO, NOMBRE_PRIORIDAD } from '../lib/tareas.js';
import { SQL_FOTO, anotarCambios } from '../services/tareas/historial.js';
import { puedeVerTarea } from './crm.controllers.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const TOPE_LOTE = 200;
const CAMPO = { estado: 'estado', responsable: 'responsable_id', prioridad: 'prioridad', vence: 'vence_at', proyecto: 'proyecto_id', archivar: 'archivada_at' };

class Malo extends Error {}

// Deja el valor listo para la base, o lanza con lo que hay que corregir.
const revisarValor = async (c, accion, v, org) => {
    if (accion === 'estado') { if (!Object.hasOwn(NOMBRE_ESTADO, v || '')) throw new Malo('Ese estado no existe.'); return v; }
    if (accion === 'prioridad') { if (!Object.hasOwn(NOMBRE_PRIORIDAD, v || '')) throw new Malo('Esa prioridad no existe.'); return v; }
    if (accion === 'archivar') { if (typeof v !== 'boolean') throw new Malo('Falta decir si se archiva o se recupera.'); return v; }
    if (v === null || v === '') return null;
    if (accion === 'vence') {
        const f = instanteDesdeTexto(v);
        if (!f || Number.isNaN(new Date(f).getTime())) throw new Malo('La fecha de entrega no es una fecha válida.');
        return f;
    }
    const tabla = accion === 'responsable' ? 'usuario' : 'proyecto';
    const falta = accion === 'responsable' ? 'Esa persona no existe en tu organización.' : 'Ese proyecto no existe en tu organización.';
    if (!UUID.test(String(v))) throw new Malo(falta);
    const { rows } = await c.query(`SELECT 1 FROM ${tabla} WHERE id = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid`, [v, org]);
    if (!rows.length) throw new Malo(falta);
    return v;
};

// POST /crm/tareas/lote  { ids, accion, valor, porTarea?, motivo? }
export const tareasEnLote = async (req, res) => {
    const org = req.user?.organizacionId || null;
    const uid = req.user?.usuarioId || null;
    const { accion, valor = null, porTarea = null, motivo = null } = req.body || {};
    const ids = [...new Set((Array.isArray(req.body?.ids) ? req.body.ids : []).filter((x) => UUID.test(String(x))).map((x) => String(x).toLowerCase()))];
    if (!Object.hasOwn(CAMPO, accion || '')) return res.status(400).json({ success: false, message: 'No se reconoce esa acción.' });
    if (!ids.length) return res.status(400).json({ success: false, message: 'Elige al menos una tarea.' });
    if (ids.length > TOPE_LOTE) return res.status(400).json({ success: false, message: `Se pueden cambiar hasta ${TOPE_LOTE} tareas de una vez (elegiste ${ids.length}).` });
    if (motivo !== null && (typeof motivo !== 'string' || motivo.length > 2000)) return res.status(400).json({ success: false, message: 'El motivo tiene que ser un texto de hasta 2.000 caracteres.' });

    const c = await pool.connect();
    let hechas = []; const omitidas = []; const anteriores = {}; let arrastradas = 0; const valorDe = new Map();
    try {
        await c.query('BEGIN');
        const params = [ids, org];
        const alcance = req.user?.rol === 'Administrador' ? '' : ` AND ${puedeVerTarea(params.push(uid))}`;
        const { rows: antes } = await c.query(`${SQL_FOTO} WHERE t.id = ANY($1::uuid[]) AND t.organizacion_id IS NOT DISTINCT FROM $2::uuid${alcance} ORDER BY t.id FOR UPDATE OF t`, params);
        if (antes.length < ids.length) omitidas.push({ motivo: 'No existen o no participas en ellas', cuantas: ids.length - antes.length });

        const cache = new Map();
        for (const t of antes) {
            const crudo = porTarea && Object.hasOwn(porTarea, t.id) ? porTarea[t.id] : valor;
            if (!cache.has(crudo)) cache.set(crudo, await revisarValor(c, accion, crudo, org));
            valorDe.set(t.id, cache.get(crudo));
        }
        const actual = (t) => (accion === 'archivar' ? Boolean(t.archivada_at) : t[CAMPO[accion]]);
        const mismo = (a, b) => (accion === 'vence' ? new Date(a || 0).getTime() === new Date(b || 0).getTime() : (a ?? null) === (b ?? null));
        let elegidas = antes.filter((t) => !mismo(actual(t), valorDe.get(t.id)));

        if (accion === 'estado') {
            const cierran = elegidas.filter((t) => valorDe.get(t.id) === 'completada').map((t) => t.id);
            if (cierran.length) {
                const { rows } = await c.query(
                    `WITH RECURSIVE bajo AS (
                         SELECT h.parent_id AS raiz, h.id, h.estado, h.archivada_at FROM tarea h WHERE h.parent_id = ANY($1::uuid[])
                         UNION ALL
                         SELECT b.raiz, h.id, h.estado, h.archivada_at FROM tarea h JOIN bajo b ON h.parent_id = b.id)
                     SELECT raiz, count(*)::int AS n FROM bajo
                      WHERE estado NOT IN ('completada', 'cancelada') AND archivada_at IS NULL AND NOT (id = ANY($1::uuid[])) GROUP BY raiz`, [cierran]);
                const abiertas = new Map(rows.map((r) => [r.raiz, r.n]));
                for (const t of elegidas) if (abiertas.has(t.id)) omitidas.push({ id: t.id, titulo: t.titulo, motivo: `tiene ${abiertas.get(t.id)} subtarea${abiertas.get(t.id) === 1 ? '' : 's'} abierta${abiertas.get(t.id) === 1 ? '' : 's'}` });
                elegidas = elegidas.filter((t) => !abiertas.has(t.id));
            }
        }

        const grupos = new Map();
        for (const t of elegidas) {
            anteriores[t.id] = actual(t);
            const v = valorDe.get(t.id); const k = v instanceof Date ? v.toISOString() : String(v);
            if (!grupos.has(k)) grupos.set(k, { v, ids: [] });
            grupos.get(k).ids.push(t.id);
        }
        for (const { v, ids: g } of grupos.values()) {
            if (accion === 'estado') {
                await c.query(`UPDATE tarea SET estado = $2::text, completed_at = CASE WHEN $2::text = 'completada' THEN COALESCE(completed_at, now()) ELSE NULL END WHERE id = ANY($1::uuid[])`, [g, v]);
            } else if (accion === 'archivar') {
                const { rowCount } = await c.query(
                    `WITH RECURSIVE rama AS (
                         SELECT id FROM tarea WHERE id = ANY($1::uuid[]) UNION SELECT h.id FROM tarea h JOIN rama r ON h.parent_id = r.id)
                     UPDATE tarea SET archivada_at = CASE WHEN $2::boolean THEN now() END, archivada_por = CASE WHEN $2::boolean THEN $3::uuid END
                      WHERE id IN (SELECT id FROM rama) AND (archivada_at IS NOT NULL) IS DISTINCT FROM $2::boolean`, [g, v, uid]);
                arrastradas += Math.max(0, rowCount - g.length);
            } else {
                const tipo = accion === 'vence' ? 'timestamptz' : accion === 'prioridad' ? 'text' : 'uuid';
                await c.query(`UPDATE tarea SET ${CAMPO[accion]} = $2::${tipo} WHERE id = ANY($1::uuid[])`, [g, v]);
                // Una subtarea en otro proyecto que su madre no significa nada: se van con ella.
                if (accion === 'proyecto') {
                    const { rowCount } = await c.query(
                        `UPDATE tarea SET proyecto_id = $2::uuid WHERE proyecto_id IS DISTINCT FROM $2::uuid
                            AND (parent_id = ANY($1::uuid[]) OR parent_id IN (SELECT id FROM tarea WHERE parent_id = ANY($1::uuid[])))`, [g, v]);
                    arrastradas += rowCount;
                }
            }
        }
        const texto = motivo?.trim();
        if (texto && elegidas.length) {
            await c.query(`INSERT INTO tarea_comentario (tarea_id, usuario_id, usuario_nombre, texto) SELECT x, $2, $3, $4 FROM unnest($1::uuid[]) AS x`,
                [elegidas.map((t) => t.id), uid, req.user?.nombre || null, texto]);
        }
        await c.query('COMMIT');
        hechas = elegidas;
    } catch (err) {
        await c.query('ROLLBACK').catch(() => {});
        if (err instanceof Malo) return res.status(400).json({ success: false, message: err.message });
        console.error('❌ Error en el cambio por lote de tareas:', err.message);
        return res.status(500).json({ success: false, message: 'No se pudo hacer el cambio. No se tocó ninguna tarea.' });
    } finally { c.release(); }

    // Desde acá nada puede deshacer lo guardado: bitácora y avisos.
    try {
        const { rows: despues } = await pool.query(`${SQL_FOTO} WHERE t.id = ANY($1::uuid[])`, [hechas.map((t) => t.id)]);
        const ahora = new Map(despues.map((t) => [t.id, t]));
        for (const t of hechas) {
            if (accion === 'archivar') {
                await registrar(req, { modulo: 'tareas', accion: valorDe.get(t.id) ? 'archivar' : 'desarchivar', entidad: 'tarea', entidadId: t.id, descripcion: `${valorDe.get(t.id) ? 'Archivó' : 'Desarchivó'} una tarea (junto con otras)` });
            } else await anotarCambios(req, t, ahora.get(t.id), { porque: 'cambio de varias a la vez' });
        }
        await avisar(req, accion, hechas, ahora);
    } catch (err) { console.warn('⚠️  El cambio por lote quedó guardado, pero no se pudo avisar:', err.message); }

    return res.json({ success: true, hechas: hechas.length, omitidas, anteriores, arrastradas });
};

const avisar = async (req, accion, hechas, ahora) => {
    const porPersona = new Map();
    const anotar = (quien, tipo, t) => {
        if (!quien || String(quien) === String(req.user?.usuarioId || '')) return;
        const k = `${quien}|${tipo}`;
        if (!porPersona.has(k)) porPersona.set(k, { quien, tipo, tareas: [] });
        porPersona.get(k).tareas.push(t);
    };
    for (const t of hechas) {
        const d = ahora.get(t.id); if (!d) continue;
        if (accion === 'responsable') anotar(d.responsable_id, 'tarea_asignada', d);
        if (accion === 'estado' && ['en_revision', 'completada'].includes(d.estado)) {
            for (const q of new Set([d.creado_por, d.responsable_id])) anotar(q, d.estado === 'completada' ? 'tarea_completada' : 'tarea_en_revision', d);
        }
    }
    const verbo = { tarea_asignada: 'te pasó', tarea_completada: 'completó', tarea_en_revision: 'dejó para revisar' };
    for (const { quien, tipo, tareas } of porPersona.values()) {
        const uno = tareas.length === 1;
        await notificar({
            para: quien, actor: req.user, tipo,
            titulo: `${req.user?.nombre || 'Alguien'} ${verbo[tipo]}${uno ? `: ${tareas[0].titulo}` : ` ${tareas.length} tareas`}`,
            descripcion: uno ? null : `${tareas.slice(0, 3).map((t) => t.titulo).join(' · ')}${tareas.length > 3 ? ` y ${tareas.length - 3} más` : ''}`,
            entidad: 'tarea', entidadId: uno ? tareas[0].id : null,
        });
    }
};
