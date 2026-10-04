// ============================================================================
// AGENDA DE REUNIÓN · qué tareas se revisan, y qué se acordó de cada una
// ----------------------------------------------------------------------------
// EL PEDIDO
// «En las reuniones podemos agregar qué tareas vamos a ver? se añaden tareas y
// se pueden colocar listo o comentarios al respecto, en vez de ir buscando por
// fuera de la página todo el camino.»
//
// Y el paso siguiente: que la reunión sea el centro de seguimiento —agenda,
// acuerdos, evidencia— y que cada comentario hecho en la reunión quede TAMBIÉN
// en el historial de la tarea.
//
// POR QUÉ ESTÁ EN SU PROPIO ARCHIVO
// `reuniones.controllers.js` ya tiene 600 líneas de agendar, entrar, salir,
// terminar y notificar. La agenda es otra cosa: no toca la videollamada ni los
// participantes, solo la relación entre una reunión y unas tareas.
//
// LAS DOS REGLAS QUE MANDAN ACÁ
//
// 1. EL COMENTARIO VIVE EN LA TAREA, NO EN LA REUNIÓN.
//    Se guarda en `tarea_comentario`, junto a todos los demás comentarios de esa
//    tarea. Quien abra la tarea en tres semanas ve lo que se acordó sin saber
//    que hubo una reunión. Eso es la trazabilidad que se pidió.
//
// 2. LA REUNIÓN NO CAMBIA EL ESTADO DE LA TAREA POR SU CUENTA.
//    `tarea` no guarda historial de estados: si la reunión mueve el estado real
//    y alguien marcó mal, no hay forma de devolverla «a como estaba». Acá se
//    registra en qué quedó SEGÚN LA REUNIÓN (`estado_al_cierre`), y cambiar la
//    tarea de verdad sigue siendo un acto explícito de su responsable.
//    Marcar «completada» en la mesa deja el acuerdo escrito y propone el cambio;
//    no lo ejecuta.
//
// PERMISOS: los mismos de la reunión. Si puedes ver la reunión, puedes armar su
// temario. No se inventa un permiso nuevo para algo que es parte de la reunión.
// ============================================================================
import { pool } from '../database/db.js';
import { juzgarPermisoTarea } from '../utils/permisosTarea.js';

const ESTADOS_CIERRE = ['pendiente', 'completada', 'bloqueada'];
const ES_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * ¿Este usuario puede tocar esta reunión?
 *
 * Es la misma regla que `puedoVerla` en reuniones.controllers.js: la creaste o
 * estás invitado. Se repite acá en vez de exportarla porque allá vive dentro de
 * un SQL armado por posición de parámetro, y copiar esa forma a otro archivo es
 * más frágil que escribir la pregunta directa.
 */
const puedoUsarla = async (reunionId, user) => {
    const { rows } = await pool.query(
        `SELECT 1 FROM reunion r
          WHERE r.id = $1
            AND r.organizacion_id IS NOT DISTINCT FROM $2::uuid
            AND (r.creado_por = $3
                 OR EXISTS (SELECT 1 FROM reunion_participante rp
                             WHERE rp.reunion_id = r.id AND rp.usuario_id = $3))
          LIMIT 1`,
        [reunionId, user?.organizacionId || null, user?.usuarioId || null]);
    return rows.length > 0;
};

/** La tarea tiene que ser de la misma organización. */
const tareaEnOrg = async (tareaId, org) => {
    const { rows } = await pool.query(
        `SELECT 1 FROM tarea WHERE id = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid LIMIT 1`,
        [tareaId, org]);
    return rows.length > 0;
};

// El temario con todo lo que la pantalla necesita para dibujar cada fila sin
// pedir la tarea aparte: título, estado real, prioridad, responsable y avance.
const SELECT_AGENDA = `
    SELECT rt.tarea_id, rt.orden, rt.revisada, rt.revisada_at,
           rt.estado_al_cierre, rt.comentario_id,
           t.titulo, t.estado, t.prioridad, t.vence_at,
           u.nombre AS responsable_nombre,
           pr.nombre AS proyecto_nombre,
           c.texto AS comentario_texto,
           (SELECT COUNT(*)::int FROM tarea h
             WHERE h.parent_id = t.id AND h.archivada_at IS NULL
               AND h.estado <> 'cancelada') AS subtareas,
           (SELECT COUNT(*)::int FROM tarea h
             WHERE h.parent_id = t.id AND h.archivada_at IS NULL
               AND h.estado = 'completada') AS subtareas_hechas
      FROM reunion_tarea rt
      JOIN tarea t          ON t.id = rt.tarea_id
      LEFT JOIN usuario u   ON u.id = t.responsable_id
      LEFT JOIN proyecto pr ON pr.id = t.proyecto_id
      LEFT JOIN tarea_comentario c ON c.id = rt.comentario_id`;

const mapItem = (r) => ({
    tareaId: r.tarea_id,
    orden: r.orden,
    revisada: r.revisada,
    revisadaAt: r.revisada_at,
    estadoAlCierre: r.estado_al_cierre,
    comentarioId: r.comentario_id,
    comentario: r.comentario_texto,
    titulo: r.titulo,
    estado: r.estado,
    prioridad: r.prioridad,
    venceAt: r.vence_at,
    responsableNombre: r.responsable_nombre,
    proyectoNombre: r.proyecto_nombre,
    subtareas: r.subtareas,
    subtareasHechas: r.subtareas_hechas,
});

// ---------------------------------------------------------------------------
// GET /api/reuniones/:id/agenda
// ---------------------------------------------------------------------------
export const listarAgenda = async (req, res) => {
    try {
        const { id } = req.params;
        if (!await puedoUsarla(id, req.user)) {
            return res.status(404).json({ success: false, message: 'Reunión no encontrada.' });
        }
        const { rows } = await pool.query(
            `${SELECT_AGENDA} WHERE rt.reunion_id = $1 ORDER BY rt.orden, t.titulo`, [id]);

        // El resumen que se pidió para el acta: cuántas se revisaron y en qué
        // quedaron. Se calcula acá y no en la pantalla para que el acta y la
        // lista no puedan contar distinto.
        const items = rows.map(mapItem);
        const resumen = {
            total: items.length,
            revisadas: items.filter(i => i.revisada).length,
            completadas: items.filter(i => i.estadoAlCierre === 'completada').length,
            pendientes: items.filter(i => i.estadoAlCierre === 'pendiente').length,
            bloqueadas: items.filter(i => i.estadoAlCierre === 'bloqueada').length,
            conAcuerdo: items.filter(i => i.comentario).length,
        };
        return res.json({ success: true, agenda: items, resumen });
    } catch (error) {
        console.error('❌ Error listando la agenda:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo cargar la agenda.' });
    }
};

// ---------------------------------------------------------------------------
// POST /api/reuniones/:id/agenda   { tareaId }
// ---------------------------------------------------------------------------
export const agregarATemario = async (req, res) => {
    try {
        const { id } = req.params;
        const { tareaId } = req.body || {};
        if (!ES_UUID.test(String(tareaId || ''))) {
            return res.status(400).json({ success: false, message: 'Falta la tarea.' });
        }
        if (!await puedoUsarla(id, req.user)) {
            return res.status(404).json({ success: false, message: 'Reunión no encontrada.' });
        }
        if (!await tareaEnOrg(tareaId, req.user?.organizacionId || null)) {
            return res.status(404).json({ success: false, message: 'Esa tarea no existe.' });
        }
        // Y quien la agrega tiene que poder VERLA: el temario se muestra a todos
        // los invitados, así que poner ahí una tarea privada ajena era leerle el
        // título (y los comentarios del cierre) a gente que no debía. (02-10-2026)
        const corte = await juzgarPermisoTarea(req, tareaId, 'ver');
        if (corte) return res.status(corte.estado).json({ success: false, message: corte.message });

        // Al final del temario. El orden se calcula en el INSERT para que dos
        // personas agregando a la vez no se peleen el mismo número.
        // ON CONFLICT DO NOTHING: agregar dos veces la misma tarea no es un
        // error, ya estaba. La clave primaria lo garantiza.
        await pool.query(
            `INSERT INTO reunion_tarea (reunion_id, tarea_id, orden, agregada_por)
             VALUES ($1, $2,
                     COALESCE((SELECT MAX(orden) + 1 FROM reunion_tarea WHERE reunion_id = $1), 0),
                     $3)
             ON CONFLICT (reunion_id, tarea_id) DO NOTHING`,
            [id, tareaId, req.user?.usuarioId || null]);

        const { rows } = await pool.query(
            `${SELECT_AGENDA} WHERE rt.reunion_id = $1 AND rt.tarea_id = $2`, [id, tareaId]);
        return res.status(201).json({ success: true, item: rows[0] ? mapItem(rows[0]) : null });
    } catch (error) {
        console.error('❌ Error agregando al temario:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo agregar la tarea.' });
    }
};

// ---------------------------------------------------------------------------
// DELETE /api/reuniones/:id/agenda/:tareaId
// ---------------------------------------------------------------------------
export const quitarDelTemario = async (req, res) => {
    try {
        const { id, tareaId } = req.params;
        if (!await puedoUsarla(id, req.user)) {
            return res.status(404).json({ success: false, message: 'Reunión no encontrada.' });
        }
        // El comentario que haya quedado en la tarea NO se borra: es parte del
        // historial de la tarea y sacarla del temario no lo desdice.
        await pool.query(`DELETE FROM reunion_tarea WHERE reunion_id = $1 AND tarea_id = $2`,
            [id, tareaId]);
        return res.json({ success: true });
    } catch (error) {
        console.error('❌ Error quitando del temario:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo quitar la tarea.' });
    }
};

// ---------------------------------------------------------------------------
// PATCH /api/reuniones/:id/agenda/:tareaId   { revisada, estadoAlCierre, comentario }
//
// El movimiento central: durante la reunión se marca una tarea y se deja dicho
// en qué quedó. El comentario viaja a `tarea_comentario` —el historial de la
// tarea— y acá solo queda a cuál apunta.
// ---------------------------------------------------------------------------
export const anotarEnTemario = async (req, res) => {
    const cliente = await pool.connect();
    try {
        const { id, tareaId } = req.params;
        const { revisada, estadoAlCierre, comentario } = req.body || {};

        if (!await puedoUsarla(id, req.user)) {
            return res.status(404).json({ success: false, message: 'Reunión no encontrada.' });
        }
        if (estadoAlCierre != null && !ESTADOS_CIERRE.includes(estadoAlCierre)) {
            return res.status(400).json({ success: false, message: 'Ese estado no existe.' });
        }
        // El comentario se escribe en el historial de la TAREA. Agregarla al
        // temario exige poder verla, pero anotar no: cualquier invitado dejaba
        // comentarios en una tarea privada que no puede ver (03-10-2026).
        if (String(comentario || '').trim()) {
            const corte = await juzgarPermisoTarea(req, tareaId, 'ver');
            if (corte) return res.status(corte.estado).json({ success: false, message: corte.message });
        }

        await cliente.query('BEGIN');

        // 1. El comentario, si lo hay, va al historial de la TAREA.
        let comentarioId = null;
        const texto = String(comentario || '').trim();
        if (texto.length > 10000) {
            await cliente.query('ROLLBACK');
            return res.status(400).json({ success: false, message: 'El comentario es demasiado largo (máximo 10.000 caracteres).' });
        }
        if (texto) {
            const { rows } = await cliente.query(
                `INSERT INTO tarea_comentario (tarea_id, usuario_id, usuario_nombre, texto)
                 VALUES ($1, $2, $3, $4) RETURNING id`,
                [tareaId, req.user?.usuarioId || null, req.user?.nombre || null, texto]);
            comentarioId = rows[0].id;
        }

        // 2. La marca en el temario. COALESCE deja mandar solo un campo sin
        //    borrar los otros: marcar «revisada» no debe perder el comentario
        //    que se escribió hace un minuto.
        const { rows } = await cliente.query(
            `UPDATE reunion_tarea
                SET revisada     = COALESCE($3, revisada),
                    revisada_at  = CASE WHEN $3 IS TRUE AND revisada_at IS NULL
                                        THEN NOW() ELSE revisada_at END,
                    revisada_por = CASE WHEN $3 IS TRUE AND revisada_por IS NULL
                                        THEN $4 ELSE revisada_por END,
                    estado_al_cierre = COALESCE($5, estado_al_cierre),
                    comentario_id    = COALESCE($6, comentario_id),
                    updated_at   = NOW()
              WHERE reunion_id = $1 AND tarea_id = $2
              RETURNING tarea_id`,
            [id, tareaId,
             typeof revisada === 'boolean' ? revisada : null,
             req.user?.usuarioId || null,
             estadoAlCierre || null,
             comentarioId]);

        if (!rows.length) {
            await cliente.query('ROLLBACK');
            return res.status(404).json({ success: false, message: 'Esa tarea no está en el temario.' });
        }

        await cliente.query('COMMIT');

        const { rows: full } = await pool.query(
            `${SELECT_AGENDA} WHERE rt.reunion_id = $1 AND rt.tarea_id = $2`, [id, tareaId]);
        return res.json({ success: true, item: full[0] ? mapItem(full[0]) : null });
    } catch (error) {
        await cliente.query('ROLLBACK').catch(() => {});
        console.error('❌ Error anotando en el temario:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo guardar.' });
    } finally {
        cliente.release();
    }
};

// ---------------------------------------------------------------------------
// GET /api/reuniones/tarea/:tareaId/reuniones
//
// El camino inverso, que es la mitad de la trazabilidad: abrir una tarea y ver
// en qué reuniones se habló de ella y qué se dijo.
// ---------------------------------------------------------------------------
export const reunionesDeUnaTarea = async (req, res) => {
    try {
        const { tareaId } = req.params;
        const org = req.user?.organizacionId || null;
        const uid = req.user?.usuarioId || null;
        const { rows } = await pool.query(
            `SELECT r.id, r.titulo, r.inicia_at, r.estado,
                    rt.revisada, rt.estado_al_cierre, c.texto AS comentario
               FROM reunion_tarea rt
               JOIN reunion r ON r.id = rt.reunion_id
               LEFT JOIN tarea_comentario c ON c.id = rt.comentario_id
              WHERE rt.tarea_id = $1
                AND r.organizacion_id IS NOT DISTINCT FROM $2::uuid
                AND (r.creado_por = $3
                     OR EXISTS (SELECT 1 FROM reunion_participante rp
                                 WHERE rp.reunion_id = r.id AND rp.usuario_id = $3))
              ORDER BY COALESCE(r.inicia_at, r.created_at) DESC`,
            [tareaId, org, uid]);
        return res.json({
            success: true,
            reuniones: rows.map(r => ({
                id: r.id, titulo: r.titulo, iniciaAt: r.inicia_at, estado: r.estado,
                revisada: r.revisada, estadoAlCierre: r.estado_al_cierre, comentario: r.comentario,
            })),
        });
    } catch (error) {
        console.error('❌ Error listando reuniones de la tarea:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo cargar.' });
    }
};
