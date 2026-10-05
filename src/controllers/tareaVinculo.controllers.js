// ============================================================================
// VÍNCULOS ENTRE TAREAS
// ----------------------------------------------------------------------------
// «En una tarea hay un hijo y ese hijo lo completé; yo puedo vincular ese hijo
// a otro hijo de otra tarea para indicar que está ok?»
//
// Hasta el 10-09-2026 la respuesta era no, y el hueco ya había mordido: las 11
// subtareas espejo de Matías apuntaban a su original con un UUID escrito a mano
// en la descripción. El sistema no sabía nada, así que quedaban dos tareas
// abiertas por decisión y cerrar una dejaba la otra viva mintiendo.
//
// LO QUE ESTE MÓDULO NO HACE, A PROPÓSITO
// No cierra tareas solo. Ni con tipo 'duplica'.
//
// `tarea` no guarda historial de estados: si un vínculo cierra algo por error,
// no hay a qué volver porque el sistema no sabe cómo estaba. Lo que sí hace es
// DECIR qué quedaría resuelto al completar una tarea —eso es `sugerencias`— y
// dejar que decida quien responde por ella.
//
// Ver src/DatabaseThings/migrations/2026-09-10_tarea_vinculo.sql
// ============================================================================
import { pool } from '../database/db.js';
import { tareaEnOrg } from './crm.controllers.js';
import { registrar } from '../utils/bitacora.js';
import { ES_UUID } from '../middleware/uuid.middleware.js';
import { juzgarPermisoTarea } from '../utils/permisosTarea.js';

const TIPOS = ['duplica', 'bloquea', 'relacionada'];

// Qué significa cada vínculo leído desde el otro lado. «A bloquea a B» visto
// desde B es «B está bloqueada por A»: la misma fila, leída al revés, y sin
// esto la ficha diría que B bloquea a A, que es lo contrario.
const INVERSO = { duplica: 'duplicada_por', bloquea: 'bloqueada_por', relacionada: 'relacionada' };

// VER LOS VÍNCULOS ES VER LAS TAREAS · 03-10-2026
// Listar y sugerir solo miraban la organización: con el id de una tarea
// privada ajena se leían sus vínculos, y en cualquier ficha aparecía el
// título de una tarea privada vinculada que uno no puede abrir. Se exige ver la
// tarea pedida, y de las del otro lado se muestran solo las visibles.
const soloVisibles = async (req, filas) => {
    const salida = [];
    for (const f of filas) if (!await juzgarPermisoTarea(req, f.otra_id, 'ver')) salida.push(f);
    return salida;
};

const filaAVinculo = (v, sentido) => ({
    id: v.id,
    tipo: sentido === 'entrante' ? INVERSO[v.tipo] : v.tipo,
    tipoCrudo: v.tipo,
    sentido,
    nota: v.nota,
    creadoPor: v.creado_por_nombre,
    createdAt: v.created_at,
    tarea: {
        id: v.otra_id,
        titulo: v.otra_titulo,
        estado: v.otra_estado,
        completada: v.otra_estado === 'completada',
        archivada: !!v.otra_archivada_at,
        madre: v.madre_titulo,
    },
});

// ── Listar los vínculos de una tarea ────────────────────────────────────────
// Los dos sentidos en una sola respuesta: la ficha necesita saber tanto a quién
// señala esta tarea como quién la señala a ella.
export const listarVinculos = async (req, res) => {
    try {
        const { id } = req.params;
        const org = req.user?.organizacionId || null;
        if (!await tareaEnOrg(id, org)) {
            return res.status(404).json({ success: false, message: 'Tarea no encontrada.' });
        }
        const corteVer = await juzgarPermisoTarea(req, id, 'ver');
        if (corteVer) return res.status(corteVer.estado).json({ success: false, message: corteVer.message });

        const { rows } = await pool.query(
            `SELECT v.id, v.tipo, v.nota, v.created_at,
                    u.nombre AS creado_por_nombre,
                    CASE WHEN v.origen_id = $1 THEN 'saliente' ELSE 'entrante' END AS sentido,
                    t.id AS otra_id, t.titulo AS otra_titulo, t.estado AS otra_estado,
                    t.archivada_at AS otra_archivada_at,
                    m.titulo AS madre_titulo
               FROM tarea_vinculo v
               JOIN tarea t ON t.id = CASE WHEN v.origen_id = $1 THEN v.destino_id ELSE v.origen_id END
               LEFT JOIN tarea m ON m.id = t.parent_id
               LEFT JOIN usuario u ON u.id = v.creado_por
              WHERE (v.origen_id = $1 OR v.destino_id = $1)
                AND t.organizacion_id IS NOT DISTINCT FROM $2::uuid
              ORDER BY v.created_at DESC`,
            [id, org]);

        return res.json({
            success: true,
            vinculos: (await soloVisibles(req, rows)).map(v => filaAVinculo(v, v.sentido)),
        });
    } catch (e) {
        console.error('listarVinculos:', e);
        return res.status(500).json({ success: false, message: 'No se pudieron leer los vínculos.' });
    }
};

// ── Crear un vínculo ────────────────────────────────────────────────────────
export const crearVinculo = async (req, res) => {
    try {
        const { id } = req.params;
        const { destinoId, tipo, nota } = req.body || {};
        const org = req.user?.organizacionId || null;

        if (!destinoId) {
            return res.status(400).json({ success: false, message: 'Falta la tarea con la que vincular.' });
        }
        // Un id que no es UUID reventaba en `tareaEnOrg` (Postgres) con un 500.
        if (!ES_UUID.test(String(destinoId))) {
            return res.status(400).json({ success: false, message: 'Esa tarea no existe o no es de tu organización.' });
        }
        if (!TIPOS.includes(tipo)) {
            return res.status(400).json({
                success: false,
                message: `El tipo de vínculo debe ser uno de: ${TIPOS.join(', ')}.`,
            });
        }
        if (id === destinoId) {
            return res.status(400).json({ success: false, message: 'Una tarea no se puede vincular consigo misma.' });
        }

        // LAS DOS TAREAS TIENEN QUE SER DE LA MISMA ORGANIZACIÓN.
        // El destino llega por el cuerpo de la petición: sin comprobarlo, alguien
        // podría enlazar una tarea de otro despacho mandando su id a mano, y ese
        // título aparecería en su ficha. Es el mismo candado que en `responsable_id`.
        if (!await tareaEnOrg(id, org)) {
            return res.status(404).json({ success: false, message: 'Tarea no encontrada.' });
        }
        // Crear un vínculo es editar la tarea de origen, igual que quitarlo
        // (eliminarVinculo ya lo exigía): antes bastaba con que fuera de la
        // organización, aunque fuera una privada ajena (03-10-2026).
        const corteOrigen = await juzgarPermisoTarea(req, id, 'editar');
        if (corteOrigen) return res.status(corteOrigen.estado).json({ success: false, message: corteOrigen.message });
        if (!await tareaEnOrg(destinoId, org)) {
            return res.status(400).json({
                success: false,
                message: 'Esa tarea no existe o no es de tu organización.',
            });
        }
        // Y tiene que poder VERLA: el título del destino aparece en la ficha de
        // esta tarea, así que enlazar una privada ajena era leerle el título.
        const corte = await juzgarPermisoTarea(req, destinoId, 'ver');
        if (corte) return res.status(corte.estado === 404 ? 400 : corte.estado).json({ success: false, message: corte.message });

        // EL MISMO VÍNCULO AL REVÉS · 'duplica' y 'relacionada' son simétricos
        // en la práctica: «A duplica a B» y «B duplica a A» dicen lo mismo, y
        // con los dos la ficha mostraba la misma relación dos veces. 'bloquea'
        // no: que A bloquee a B no es lo mismo que B bloquee a A.
        if (tipo !== 'bloquea') {
            const { rows: rev } = await pool.query(
                `SELECT id FROM tarea_vinculo WHERE origen_id = $1 AND destino_id = $2 AND tipo = $3`,
                [destinoId, id, tipo]);
            if (rev.length) return res.json({ success: true, yaExistia: true, message: 'Ese vínculo ya estaba creado.' });
        }

        const { rows } = await pool.query(
            `INSERT INTO tarea_vinculo (organizacion_id, origen_id, destino_id, tipo, nota, creado_por)
             VALUES ($1::uuid, $2, $3, $4, NULLIF(TRIM($5), ''), $6)
             ON CONFLICT (origen_id, destino_id, tipo) DO NOTHING
             RETURNING id`,
            [org, id, destinoId, tipo, nota || '', req.user?.usuarioId || null]);

        // Sin fila devuelta, el vínculo ya existía. No es un error: quien pulsó
        // dos veces quería exactamente lo que ya hay.
        if (!rows.length) {
            return res.json({ success: true, yaExistia: true, message: 'Ese vínculo ya estaba creado.' });
        }

        await registrar(req, {
            modulo: 'tareas', accion: 'vincular',
            entidad: 'tarea', entidadId: id,
            descripcion: `Vinculó dos tareas (${tipo})`,
        }).catch(() => {});

        return res.status(201).json({ success: true, id: rows[0].id });
    } catch (e) {
        console.error('crearVinculo:', e);
        return res.status(500).json({ success: false, message: 'No se pudo crear el vínculo.' });
    }
};

// ── Borrar un vínculo ───────────────────────────────────────────────────────
export const eliminarVinculo = async (req, res) => {
    try {
        const { vinculoId } = req.params;
        const org = req.user?.organizacionId || null;

        // Quitar un vínculo es editar la tarea de origen: el mismo permiso.
        const { rows: [v] } = await pool.query(`SELECT origen_id FROM tarea_vinculo WHERE id = $1`, [vinculoId]);
        if (v) {
            const corte = await juzgarPermisoTarea(req, v.origen_id, 'editar');
            if (corte) return res.status(corte.estado).json({ success: false, message: corte.message });
        }

        // El filtro por organización va en el DELETE y no en una consulta previa:
        // comprobar y después borrar deja una rendija entre las dos operaciones.
        const { rowCount } = await pool.query(
            `DELETE FROM tarea_vinculo v
              USING tarea t
              WHERE v.id = $1 AND t.id = v.origen_id
                AND t.organizacion_id IS NOT DISTINCT FROM $2::uuid`,
            [vinculoId, org]);

        if (!rowCount) {
            return res.status(404).json({ success: false, message: 'Ese vínculo no existe.' });
        }
        return res.json({ success: true });
    } catch (e) {
        console.error('eliminarVinculo:', e);
        return res.status(500).json({ success: false, message: 'No se pudo borrar el vínculo.' });
    }
};

// ── Qué quedaría resuelto al completar esta tarea ───────────────────────────
// ESTA ES LA RESPUESTA AL PEDIDO, y es lo que se muestra al marcar completada.
//
// Devuelve las tareas que este vínculo señala como resueltas —los 'duplica'— y
// las que se desbloquean —los 'bloquea'—, pero NO las toca. La aplicación las
// ofrece; cerrarlas es un acto explícito de quien responde por ellas.
export const sugerenciasAlCompletar = async (req, res) => {
    try {
        const { id } = req.params;
        const org = req.user?.organizacionId || null;
        if (!await tareaEnOrg(id, org)) {
            return res.status(404).json({ success: false, message: 'Tarea no encontrada.' });
        }
        const corteVer = await juzgarPermisoTarea(req, id, 'ver');
        if (corteVer) return res.status(corteVer.estado).json({ success: false, message: corteVer.message });

        const { rows } = await pool.query(
            `SELECT v.id, v.tipo, v.nota, v.created_at,
                    u.nombre AS creado_por_nombre,
                    CASE WHEN v.origen_id = $1 THEN 'saliente' ELSE 'entrante' END AS sentido,
                    t.id AS otra_id, t.titulo AS otra_titulo, t.estado AS otra_estado,
                    t.archivada_at AS otra_archivada_at,
                    m.titulo AS madre_titulo
               FROM tarea_vinculo v
               JOIN tarea t ON t.id = CASE WHEN v.origen_id = $1 THEN v.destino_id ELSE v.origen_id END
               LEFT JOIN tarea m ON m.id = t.parent_id
               LEFT JOIN usuario u ON u.id = v.creado_por
              WHERE (v.origen_id = $1 OR v.destino_id = $1)
                AND v.tipo IN ('duplica', 'bloquea')
                AND t.estado <> 'completada'
                AND t.archivada_at IS NULL
                AND t.organizacion_id IS NOT DISTINCT FROM $2::uuid
              ORDER BY v.tipo, t.titulo`,
            [id, org]);

        const v = (await soloVisibles(req, rows)).map(r => filaAVinculo(r, r.sentido));
        return res.json({
            success: true,
            // Las que quedan resueltas: son la misma cosa anotada en otro lado.
            seResuelven: v.filter(x => x.tipoCrudo === 'duplica'),
            // Las que se destraban: dependían de que esta terminara.
            seDesbloquean: v.filter(x => x.tipoCrudo === 'bloquea' && x.sentido === 'entrante'),
        });
    } catch (e) {
        console.error('sugerenciasAlCompletar:', e);
        return res.status(500).json({ success: false, message: 'No se pudieron leer las sugerencias.' });
    }
};
