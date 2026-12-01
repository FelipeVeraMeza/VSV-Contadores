// ============================================================================
// PLANTILLAS DE TAREAS · «CREAR PLANTILLAS DE TAREAS»
// ----------------------------------------------------------------------------
// El trabajo de la oficina se repite —dar de alta un cliente, cerrar un F29,
// armar la carpeta de renta— y hasta ahora esos pasos se volvían a escribir a
// mano cada vez, con el riesgo de que se olvidara alguno. Una plantilla guarda
// la estructura una vez y la vuelca en un clic.
//
// DOS DECISIONES QUE EXPLICAN EL RESTO DEL ARCHIVO
//
// 1. La plantilla guarda un PLAZO EN DÍAS, no una fecha. Una fecha fija
//    envejece: "vence el 20-08-2026" sirve un mes y después miente. "12 días"
//    sirve siempre, y la fecha se calcula el día que se usa.
//
// 2. Lo que manda quien usa la plantilla GANA sobre lo que ella guarda. La
//    plantilla propone; si no fuera así habría que crear la tarea y corregirle
//    el responsable y la fecha a mano, que es el trabajo que venía a evitar.
//
// Aislamiento: todo filtra por organización, como el resto del sistema.
// ============================================================================
import { pool } from '../database/db.js';
import { registrar } from '../utils/bitacora.js';
import { notificarA } from '../utils/notificaciones.js';
import { tareaEnOrg, tareaCompleta, PRIORIDADES, referenciasAjenas, referenciaAjena } from './crm.controllers.js';
import { hoyChile, instanteChile, sumarDias, instanteDesdeTexto } from '../lib/hoyChile.js';
import { ES_UUID } from '../middleware/uuid.middleware.js';

// El título con que la IA de WhatsApp guarda su ficha (services/whatsapp/whatsappRepo.js).
const TITULO_FICHA_WA = '📋 Ficha de WhatsApp (asistente virtual)';

const mapPlantilla = (p) => ({
    id: p.id,
    nombre: p.nombre,
    descripcion: p.descripcion,
    // El título va TAL CUAL está guardado, sin caer al nombre de la plantilla.
    //
    // Antes acá decía `p.titulo || p.nombre`, y como el formulario nunca ofreció
    // dónde escribir un título, en la práctica era SIEMPRE el nombre: la
    // plantilla «Alta de cliente nuevo» creaba una tarea llamada «Alta de
    // cliente nuevo», y con tres clientes quedaban tres tareas idénticas
    // imposibles de distinguir en la lista.
    //
    // Son dos cosas distintas: el nombre identifica la plantilla en el
    // administrador, el título es cómo se llamará la tarea. Devolver `null`
    // permite que la pantalla sepa que no hay título sugerido y deje que la
    // persona lo escriba.
    titulo: p.titulo || null,
    detalle: p.detalle,
    prioridad: p.prioridad,
    diasPlazo: p.dias_plazo,
    proyectoId: p.proyecto_id,
    proyectoNombre: p.proyecto_nombre || null,
    responsableId: p.responsable_id,
    responsableNombre: p.responsable_nombre || null,
    visibilidad: p.visibilidad,
    vecesUsada: p.veces_usada ?? 0,
    usadaAt: p.usada_at,
    pasos: p.pasos || [],
});

// Guarda los pasos de una plantilla. Se reemplazan enteros: reconciliar paso a
// paso no aporta nada acá y complica el guardado.
//
// Va en UNA transacción (02-10-2026): era un DELETE y un INSERT por paso, sueltos.
// Si fallaba el paso 5 de 18, la plantilla quedaba con 4 pasos y sin aviso.
// Ahora se guardan todos o ninguno, y en una sola sentencia.
const setPasos = async (plantillaId, pasos) => {
    const filas = [];
    for (const paso of (Array.isArray(pasos) ? pasos : [])) {
        const titulo = String(typeof paso === 'string' ? paso : paso?.titulo || '').trim();
        if (!titulo) continue;   // un paso sin nombre no se puede mostrar
        const dias = Number.isInteger(paso?.diasPlazo) && paso.diasPlazo >= 0 ? paso.diasPlazo : null;
        const detalle = typeof paso?.detalle === 'string' ? (paso.detalle.trim() || null) : null;
        filas.push({ titulo: titulo.slice(0, 200), detalle, dias, orden: filas.length });
    }
    const cliente = await pool.connect();
    try {
        await cliente.query('BEGIN');
        await cliente.query(`DELETE FROM tarea_plantilla_item WHERE plantilla_id = $1`, [plantillaId]);
        if (filas.length) {
            await cliente.query(
                `INSERT INTO tarea_plantilla_item (plantilla_id, titulo, detalle, dias_plazo, orden)
                 SELECT $1, x.titulo, x.detalle, x.dias, x.orden
                   FROM jsonb_to_recordset($2::jsonb) AS x(titulo text, detalle text, dias int, orden int)`,
                [plantillaId, JSON.stringify(filas)]);
        }
        await cliente.query('COMMIT');
    } catch (e) {
        await cliente.query('ROLLBACK').catch(() => {});
        throw e;
    } finally {
        cliente.release();
    }
};

// Fecha a partir de un plazo en días. Se fija a las 18:00 —fin de la jornada—
// en vez de la hora exacta en que se usó: "vence el jueves a las 14:37" es una
// precisión que nadie pidió y que hace ver tareas vencidas a media tarde.
//
// EN HORA DE CHILE · 02-10-2026. `setHours(18)` fijaba las 18:00 de la zona del
// SERVIDOR: en Railway (UTC) eso son las 14:00 o 15:00 de Chile, así que las
// tareas creadas desde plantilla vencían a media tarde — y el día se contaba
// desde la fecha UTC, que después de las 21:00 ya es mañana.
const desdeDias = (d) => {
    if (!Number.isInteger(d)) return null;
    return instanteChile(sumarDias(hoyChile(), d), 18, 0)?.toISOString() ?? null;
};

// Los ids que una plantilla guarda o recibe: con forma de UUID y de TU
// organización. Antes se guardaban tal cual: un proyecto o responsable de otra
// firma quedaba en la plantilla y en cada tarea que se creaba con ella, y el
// aviso de asignación le llegaba a un usuario de otro despacho.
const problemaDeReferencias = async (org, refs) => {
    for (const [campo, v] of Object.entries(refs)) {
        if (v && !ES_UUID.test(String(v))) return `El ${campo} indicado no es válido.`;
    }
    return referenciasAjenas(org, refs);
};

// ----------------------------------------------------------------------------
// LISTAR
// ----------------------------------------------------------------------------
export const listarPlantillas = async (req, res) => {
    try {
        const { rows } = await pool.query(
            `SELECT p.*, pr.nombre AS proyecto_nombre, u.nombre AS responsable_nombre,
                    COALESCE((SELECT json_agg(json_build_object(
                                  'id', i.id, 'titulo', i.titulo, 'detalle', i.detalle, 'diasPlazo', i.dias_plazo)
                                  ORDER BY i.orden)
                              FROM tarea_plantilla_item i WHERE i.plantilla_id = p.id), '[]') AS pasos
               FROM tarea_plantilla p
               LEFT JOIN proyecto pr ON pr.id = p.proyecto_id
               LEFT JOIN usuario  u  ON u.id  = p.responsable_id
              WHERE p.organizacion_id IS NOT DISTINCT FROM $1::uuid
              ORDER BY p.veces_usada DESC, LOWER(p.nombre) ASC`,
            [req.user?.organizacionId || null]
        );
        return res.json({ success: true, plantillas: rows.map(mapPlantilla) });
    } catch (error) {
        console.error('❌ Error listando plantillas:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudieron cargar las plantillas.' });
    }
};

// ----------------------------------------------------------------------------
// CREAR · desde cero, o copiando una tarea que ya existe
// ----------------------------------------------------------------------------
export const crearPlantilla = async (req, res) => {
    try {
        const { nombre, descripcion, titulo, detalle, prioridad, diasPlazo,
                proyectoId, responsableId, visibilidad, pasos, desdeTareaId } = req.body;
        const org = req.user?.organizacionId || null;
        // La plantilla guarda proyecto y responsable, y al usarla se copian a
        // cada tarea: tienen que ser de la propia organización (ver usarPlantilla).
        const invalido = [proyectoId, responsableId, desdeTareaId].some(v => v && !ES_UUID.test(String(v)));
        const ajenaPedida = invalido ? 'Uno de los datos indicados no es válido.' : await referenciaAjena(org, { proyectoId, responsableId });
        if (ajenaPedida) return res.status(400).json({ success: false, message: ajenaPedida });

        // "Guardar como plantilla" desde una tarea real, con sus subtareas. Es
        // el camino natural: la primera vez se arma la tarea a mano y recién
        // ahí se ve que va a repetirse.
        if (desdeTareaId) {
            if (!ES_UUID.test(String(desdeTareaId)) || !await tareaEnOrg(desdeTareaId, org)) {
                return res.status(404).json({ success: false, message: 'Tarea no encontrada.' });
            }
            const { rows: t } = await pool.query(`SELECT * FROM tarea WHERE id = $1`, [desdeTareaId]);
            const { rows: subs } = await pool.query(
                `SELECT titulo, descripcion FROM tarea WHERE parent_id = $1 ORDER BY created_at ASC`, [desdeTareaId]);
            const base = t[0];
            const nom = (nombre || base.titulo || '').trim();
            if (!nom) return res.status(400).json({ success: false, message: 'Falta el nombre de la plantilla.' });

            // El plazo sale de cuánto duró la tarea original: la distancia entre
            // cuándo se creó y cuándo vencía. Así conserva "esto toma N días".
            let dias = null;
            if (base.vence_at && base.created_at) {
                const d = Math.round((new Date(base.vence_at) - new Date(base.created_at)) / 86400000);
                if (d >= 0) dias = d;
            }
            const { rows: ins } = await pool.query(
                `INSERT INTO tarea_plantilla
                    (organizacion_id, nombre, descripcion, titulo, detalle, prioridad, dias_plazo,
                     proyecto_id, responsable_id, visibilidad, creado_por)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
                [org, nom.slice(0, 120), descripcion?.trim() || null, base.titulo, base.descripcion,
                 base.prioridad || 'media', dias, base.proyecto_id, base.responsable_id,
                 base.visibilidad || 'proyecto', req.user?.usuarioId || null]
            );
            await setPasos(ins[0].id, subs.map(s => ({ titulo: s.titulo, detalle: s.descripcion })));
            await registrar(req, {
                modulo: 'tareas', accion: 'crear', entidad: 'plantilla', entidadId: ins[0].id,
                descripcion: `Guardó como plantilla: ${nom}`,
            });
            return res.status(201).json({ success: true, plantillaId: ins[0].id, pasos: subs.length });
        }

        if (typeof nombre !== 'string' || !nombre.trim()) return res.status(400).json({ success: false, message: 'Falta el nombre de la plantilla.' });
        const ajena = await problemaDeReferencias(org, { proyectoId, responsableId });
        if (ajena) return res.status(400).json({ success: false, message: ajena });

        const dias = Number.isInteger(diasPlazo) && diasPlazo >= 0 ? diasPlazo : null;
        const { rows } = await pool.query(
            `INSERT INTO tarea_plantilla
                (organizacion_id, nombre, descripcion, titulo, detalle, prioridad, dias_plazo,
                 proyecto_id, responsable_id, visibilidad, creado_por)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
            [org, nombre.trim().slice(0, 120), descripcion?.trim() || null,
             titulo?.trim()?.slice(0, 200) || null, detalle?.trim() || null,
             PRIORIDADES.includes(prioridad) ? prioridad : 'media', dias,
             proyectoId || null, responsableId || null,
             visibilidad === 'privada' ? 'privada' : 'proyecto', req.user?.usuarioId || null]
        );
        await setPasos(rows[0].id, pasos);
        await registrar(req, {
            modulo: 'tareas', accion: 'crear', entidad: 'plantilla', entidadId: rows[0].id,
            descripcion: `Creó la plantilla: ${nombre.trim()}`,
        });
        return res.status(201).json({ success: true, plantillaId: rows[0].id });
    } catch (error) {
        // 23505 = el índice único de nombre. Es un choque, no una falla: hay que
        // decirle a la persona qué pasó, no devolverle un error genérico.
        if (error.code === '23505') {
            return res.status(409).json({ success: false, message: 'Ya existe una plantilla con ese nombre.' });
        }
        console.error('❌ Error creando plantilla:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo crear la plantilla.' });
    }
};

// ----------------------------------------------------------------------------
// ACTUALIZAR
// ----------------------------------------------------------------------------
export const actualizarPlantilla = async (req, res) => {
    try {
        const { id } = req.params;
        const { nombre, descripcion, titulo, detalle, prioridad, diasPlazo,
                proyectoId, responsableId, visibilidad, pasos } = req.body;
        const org = req.user?.organizacionId || null;
        const dias = Number.isInteger(diasPlazo) && diasPlazo >= 0 ? diasPlazo : null;
        const ajena = await problemaDeReferencias(org, { proyectoId, responsableId });
        if (ajena) return res.status(400).json({ success: false, message: ajena });

        // ACTUALIZACIÓN PARCIAL · 02-10-2026
        // Seis columnas se escribían SIEMPRE, vinieran o no: un guardado que
        // solo mandaba el nombre (renombrar desde la lista) dejaba en NULL la
        // descripción, el título, el detalle, el plazo, el proyecto y el
        // responsable de la plantilla — el comentario de `pasos` más abajo ya
        // advertía de esto, pero solo se había cuidado para los pasos. Ahora
        // cada campo se toca solo si viene en el cuerpo; mandarlo vacío a
        // propósito sí lo borra.
        const viene = (k) => Object.hasOwn(req.body, k);
        const txt = (v, max) => (typeof v === 'string' ? (v.trim().slice(0, max) || null) : null);
        const { rows } = await pool.query(
            `UPDATE tarea_plantilla SET
                nombre         = COALESCE($3, nombre),
                descripcion    = CASE WHEN $12::boolean THEN $4 ELSE descripcion END,
                titulo         = CASE WHEN $13::boolean THEN $5 ELSE titulo END,
                detalle        = CASE WHEN $14::boolean THEN $6 ELSE detalle END,
                prioridad      = COALESCE($7, prioridad),
                dias_plazo     = CASE WHEN $15::boolean THEN $8::int ELSE dias_plazo END,
                proyecto_id    = CASE WHEN $16::boolean THEN $9::uuid ELSE proyecto_id END,
                responsable_id = CASE WHEN $17::boolean THEN $10::uuid ELSE responsable_id END,
                visibilidad    = COALESCE($11, visibilidad)
              WHERE id = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid
              RETURNING id`,
            [id, org,
             txt(nombre, 120), txt(descripcion, 2000),
             txt(titulo, 200), txt(detalle, 10000),
             PRIORIDADES.includes(prioridad) ? prioridad : null, dias,
             proyectoId || null, responsableId || null,
             visibilidad === 'privada' || visibilidad === 'proyecto' ? visibilidad : null,
             viene('descripcion'), viene('titulo'), viene('detalle'), viene('diasPlazo'),
             viene('proyectoId'), viene('responsableId')]
        );
        if (rows.length === 0) return res.status(404).json({ success: false, message: 'Plantilla no encontrada.' });

        // Los pasos solo se tocan si vinieron en el cuerpo: un guardado que solo
        // cambia el nombre no puede dejar la plantilla sin pasos.
        if (Object.hasOwn(req.body, 'pasos')) await setPasos(id, pasos);
        return res.json({ success: true });
    } catch (error) {
        if (error.code === '23505') {
            return res.status(409).json({ success: false, message: 'Ya existe una plantilla con ese nombre.' });
        }
        console.error('❌ Error actualizando plantilla:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo actualizar la plantilla.' });
    }
};

// ----------------------------------------------------------------------------
// ELIMINAR
// ----------------------------------------------------------------------------
export const eliminarPlantilla = async (req, res) => {
    try {
        const { rows } = await pool.query(
            `DELETE FROM tarea_plantilla
              WHERE id = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid
              RETURNING nombre`,
            [req.params.id, req.user?.organizacionId || null]);
        if (rows.length === 0) return res.status(404).json({ success: false, message: 'Plantilla no encontrada.' });
        await registrar(req, {
            modulo: 'tareas', accion: 'eliminar', entidad: 'plantilla', entidadId: req.params.id,
            descripcion: `Eliminó la plantilla: ${rows[0].nombre}`,
        });
        // Las tareas ya creadas desde ella NO se tocan: una vez creadas son
        // tareas normales y no dependen de la plantilla que las originó.
        return res.json({ success: true });
    } catch (error) {
        console.error('❌ Error eliminando plantilla:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo eliminar la plantilla.' });
    }
};

// ----------------------------------------------------------------------------
// USAR · crea la tarea y todas sus subtareas de una vez
// ----------------------------------------------------------------------------
export const usarPlantilla = async (req, res) => {
    try {
        const { id } = req.params;
        const org = req.user?.organizacionId || null;

        const { rows: pl } = await pool.query(
            `SELECT * FROM tarea_plantilla WHERE id = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid`,
            [id, org]);
        if (pl.length === 0) return res.status(404).json({ success: false, message: 'Plantilla no encontrada.' });
        const p = pl[0];

        const { rows: pasos } = await pool.query(
            `SELECT titulo, detalle, dias_plazo FROM tarea_plantilla_item
              WHERE plantilla_id = $1 ORDER BY orden ASC`, [id]);

        const { titulo, venceAt, responsableId, proyectoId, prioridad, visibilidad,
                personaId, empresaId } = req.body || {};

        // Lo mismo que crearTarea: ids con forma de UUID, de la propia
        // organización, y una fecha que sea fecha. Sin esto, un id inválido
        // reventaba DESPUÉS de crear la tarea madre (quedaba sin sus pasos) y uno
        // de otra organización dejaba la tarea y sus avisos colgando de él.
        for (const v of [responsableId, proyectoId, personaId, empresaId]) {
            if (v && !ES_UUID.test(String(v))) return res.status(400).json({ success: false, message: 'Uno de los datos indicados no es válido.' });
        }
        if (venceAt && Number.isNaN(new Date(venceAt).getTime())) {
            return res.status(400).json({ success: false, message: 'La fecha de entrega no es válida.' });
        }
        const ajenaPedida = await referenciaAjena(org, { proyectoId, personaId, empresaId, responsableId });
        if (ajenaPedida) return res.status(400).json({ success: false, message: ajenaPedida });

        // `!== undefined` y no `||`: mandar responsable en blanco a propósito
        // tiene que poder dejar la tarea sin responsable, y con `||` se colaría
        // el de la plantilla.
        // La hora sin zona del formulario es hora de Chile (ver instanteDesdeTexto).
        const vence = venceAt !== undefined ? instanteDesdeTexto(venceAt) : desdeDias(p.dias_plazo);
        const proyFinal = proyectoId !== undefined ? (proyectoId || null) : p.proyecto_id;
        const respFinal = responsableId !== undefined
            ? (responsableId || null)
            : (p.responsable_id || req.user?.usuarioId || null);
        const visFinal = visibilidad === 'privada' ? 'privada'
            : visibilidad === 'proyecto' ? 'proyecto'
            : (p.visibilidad || 'proyecto');

        // A QUIÉN ES ESTE TRABAJO · lo que pedía «LAS PLANTILLAS PUEDEN ASIGNARSE
        // A UNA NUEVA EMPRESA, UN CLIENTE O UN PROSPECTO».
        //
        // Una plantilla describe un procedimiento —«Formaliza tu pyme»— y se usa
        // una vez por cada cliente. Sin poder decir de quién es al usarla, había
        // que crear la tarea y después editarla una por una; y las 18 subtareas
        // que genera quedaban todas sin dueño, que es justo donde se pierde el
        // rastro meses después.
        //
        // La plantilla NO guarda cliente (sería absurdo: se reutiliza para todos),
        // así que esto viene siempre del formulario.
        const persFinal = personaId || null;
        const empFinal  = empresaId || null;

        // Lo que llega del formulario y lo que guarda la plantilla, revisado
        // igual que al crear una tarea a mano. Antes una fecha que no es fecha
        // reventaba con un 500, y un cliente o responsable de otra firma
        // quedaba enganchado a la tarea y a sus 18 subtareas.
        if (vence && Number.isNaN(new Date(vence).getTime())) {
            return res.status(400).json({ success: false, message: 'La fecha de entrega no es una fecha válida.' });
        }
        const ajena = await problemaDeReferencias(org,
            { proyectoId: proyFinal, responsableId: respFinal, personaId: persFinal, empresaId: empFinal });
        if (ajena) return res.status(400).json({ success: false, message: ajena });
        if (titulo !== undefined && titulo !== null && typeof titulo !== 'string') {
            return res.status(400).json({ success: false, message: 'El título tiene que ser texto.' });
        }

        // TODO O NADA · 02-10-2026
        // La madre y cada subtarea eran INSERT sueltos: si fallaba la subtarea 7
        // de 18, quedaba creada una tarea con 6 pasos, la persona veía el error,
        // volvía a apretar y terminaba con dos. Ahora va en una transacción, y
        // las subtareas salen de UN solo INSERT en vez de uno por paso.
        // LA FICHA DE WHATSAPP ALIMENTA LA TAREA · 01-12-2026
        // Tarea «VENTA · Proceso de creación de empresas»: lo que la IA ya
        // recogió por WhatsApp (actividad, socios, capital, domicilio…) va a la
        // descripción de la madre. Así quien hace la escritura no vuelve a
        // preguntar lo que el cliente ya contó.
        let descripcionMadre = p.detalle || null;
        if (persFinal) {
            const { rows: [ficha] } = await pool.query(
                `SELECT texto FROM nota WHERE persona_id = $1 AND es_ia AND texto LIKE $2
                  ORDER BY created_at DESC LIMIT 1`, [persFinal, `${TITULO_FICHA_WA}%`]);
            if (ficha?.texto) {
                const lo = `LO QUE YA SE SABE (ficha de WhatsApp)\n${ficha.texto.replace(TITULO_FICHA_WA, '').trim()}`;
                descripcionMadre = descripcionMadre ? `${descripcionMadre}\n\n${lo}` : lo;
            }
        }

        const tx = await pool.connect();
        let tareaId;
        try {
        await tx.query('BEGIN');
        const { rows: ins } = await tx.query(
            `INSERT INTO tarea
                (organizacion_id, titulo, descripcion, tipo, prioridad, estado,
                 responsable_id, vence_at, origen, creado_por, proyecto_id, visibilidad,
                 persona_id, empresa_id)
             VALUES ($1,$2,$3,'tarea',$4,'pendiente',$5,$6,'manual',$7,$8,$9,$10,$11) RETURNING id`,
            // Orden del título: lo que escribió el usuario, luego el título propio
            // de la plantilla, y solo como ÚLTIMO recurso su nombre.
            //
            // Ese último recurso es lo que la subtarea «EL NOMBRE DE LA TAREA, NO
            // DEBE SER EL DE LA PLANTILLA» pedía evitar: con él, tres altas desde
            // la misma plantilla quedaban con el mismo nombre en la lista. Ya no
            // pasa por pantalla —el formulario exige un título antes de guardar y
            // dejó de sugerir el nombre—, pero el endpoint se puede llamar solo, y
            // una tarea sin título sería peor que una con título repetido.
            //
            // Las plantillas anteriores al arreglo tienen `titulo` en NULL y caen
            // acá: conviene abrirlas y darles un título propio.
            [org, ((typeof titulo === 'string' && titulo.trim()) || p.titulo || p.nombre).slice(0, 200), descripcionMadre,
             PRIORIDADES.includes(prioridad) ? prioridad : (p.prioridad || 'media'),
             respFinal, vence, req.user?.usuarioId || null, proyFinal, visFinal,
             persFinal, empFinal]
        );
        tareaId = ins[0].id;

        // Las subtareas heredan proyecto, visibilidad Y CLIENTE de la principal
        // —la misma regla que al crearlas a mano— y usan su propio plazo si la
        // plantilla lo definió; si no, vencen con la tarea.
        //
        // El cliente se hereda porque los 18 pasos de «Formaliza tu pyme» son
        // todos del MISMO cliente: sin heredarlo, la madre quedaba ligada y las
        // subtareas sueltas, y al buscar «todo lo de este cliente» aparecía una
        // sola fila de dieciocho.
        if (pasos.length) {
            const filas = pasos.map((paso, i) => ({
                titulo: paso.titulo, detalle: paso.detalle, orden: (i + 1) * 10,
                vence: Number.isInteger(paso.dias_plazo) ? desdeDias(paso.dias_plazo) : vence,
            }));
            await tx.query(
                `INSERT INTO tarea
                    (organizacion_id, titulo, descripcion, tipo, prioridad, estado,
                     responsable_id, vence_at, origen, creado_por, proyecto_id, parent_id, visibilidad,
                     persona_id, empresa_id, orden)
                 SELECT $1, x.titulo, x.detalle, 'tarea', $2, 'pendiente',
                        $3, x.vence::timestamptz, 'manual', $4, $5, $6, $7, $8, $9, x.orden
                   FROM jsonb_to_recordset($10::jsonb) AS x(titulo text, detalle text, vence text, orden int)`,
                [org, p.prioridad || 'media', respFinal, req.user?.usuarioId || null,
                 proyFinal, tareaId, visFinal, persFinal, empFinal, JSON.stringify(filas)]);
        }

        // Para saber cuáles sirven de verdad: una plantilla que nadie usa en
        // seis meses es ruido en la lista y conviene poder verlo.
        await tx.query(
            `UPDATE tarea_plantilla SET veces_usada = veces_usada + 1, usada_at = NOW() WHERE id = $1`, [id]);
        await tx.query('COMMIT');
        } catch (e) {
            await tx.query('ROLLBACK').catch(() => {});
            throw e;
        } finally {
            tx.release();
        }

        const full = await tareaCompleta(tareaId);
        await notificarA([full.responsableId], {
            actor: req.user, tipo: 'tarea_asignada',
            titulo: `${req.user?.nombre || 'Alguien'} te asignó: ${full.titulo}`,
            descripcion: pasos.length
                ? `Desde la plantilla «${p.nombre}» · ${pasos.length} subtareas`
                : `Desde la plantilla «${p.nombre}»`,
            entidad: 'tarea', entidadId: tareaId,
        });
        await registrar(req, {
            modulo: 'tareas', accion: 'crear', entidad: 'tarea', entidadId: tareaId,
            descripcion: `Creó una tarea desde la plantilla «${p.nombre}» (${pasos.length} subtareas)`,
        });

        return res.status(201).json({ success: true, tarea: full, subtareas: pasos.length });
    } catch (error) {
        // Un cliente, empresa o proyecto que ya no existe es un dato equivocado
        // del pedido, no una falla del servidor: se dice cuál, con 400. Antes
        // salía un 500 con «No se pudo crear la tarea desde la plantilla» y a
        // adivinar qué campo estaba mal.
        if (error.code === '23503') {
            const campo = /proyecto/.test(error.detail || '') ? 'proyecto'
                        : /persona/.test(error.detail || '')  ? 'cliente'
                        : /empresa/.test(error.detail || '')  ? 'empresa'
                        : /usuario|responsable/.test(error.detail || '') ? 'responsable'
                        : 'dato relacionado';
            return res.status(400).json({ success: false, message: `El ${campo} indicado ya no existe.` });
        }
        console.error('❌ Error usando plantilla:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo crear la tarea desde la plantilla.' });
    }
};
