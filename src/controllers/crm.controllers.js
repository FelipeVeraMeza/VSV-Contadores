import { pool } from '../database/db.js';
import { registrar } from '../utils/bitacora.js';
import { notificar, notificarA, misNotificaciones, contarPendientes, contarNotificaciones, marcarLeidas } from '../utils/notificaciones.js';
import { abrirCanal } from '../utils/avisosEnVivo.js';
import { hoyChile, instanteChile, sumarDias, esFechaValida, instanteDesdeTexto } from '../lib/hoyChile.js';
import { juzgarPermisoTarea } from '../utils/permisosTarea.js';
import { condicionFoco, CONTADORES_HIJAS, ordenPedido, RAMA_ABIERTA } from '../services/tareas/filtros.js';
import { anotarCambios, fotoTarea, historialDe } from '../services/tareas/historial.js';

// ============================================================
// CRM · Tareas / actividades y métricas del dashboard
// Aislamiento: todo filtra por organización. Un usuario normal ve sus
// tareas (responsable o creador); el Administrador ve las de su equipo.
// ============================================================

const esAdmin = (req) => req.user?.rol === 'Administrador';
const TIPOS = ['tarea', 'reunion', 'llamada', 'whatsapp', 'correo', 'ticket'];
// Exportadas: las plantillas guardan una prioridad y tiene que ser una de
// éstas, o la CHECK de la base rechaza la tarea recién al usarse.
export const PRIORIDADES = ['baja', 'media', 'alta', 'critica'];
// Flujo: pendiente → en_proceso → en_revision → completada. 'cancelada' lo corta.
// Archivar NO está acá: es `archivada_at`, un eje aparte (ver la migración
// 2026-07-31_tareas_fase1_modelo.sql). Una tarea archivada conserva su estado.
const ESTADOS = ['pendiente', 'en_proceso', 'en_revision', 'completada', 'cancelada'];
// Los que cuentan como trabajo vivo: lo que aparece por defecto y lo que suma
// al avance de un proyecto. 'en_revision' cuenta como activa (todavía no está
// dada por buena), y 'cancelada' no cuenta para ningún lado.
const ESTADOS_ACTIVOS = ['pendiente', 'en_proceso', 'en_revision'];

// Un id que no tiene forma de UUID no llega al SQL: Postgres responde «invalid
// input syntax for type uuid» y el controlador lo convierte en un 500, así que
// un parámetro mal escrito en la URL tumbaba la pantalla entera.
const ES_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_TITULO = 200;   // igual que tarea.titulo en la base

// Orden de la lista: primero lo vivo, después lo cerrado; dentro de eso, por
// fecha de entrega y por prioridad. Se repite en varias consultas.
//
// EL DESEMPATE DEL FINAL NO ES ADORNO.
// Los tres primeros criterios dejan muchísimos empates: hoy 29 de 56 tareas
// comparten estado, fecha y prioridad con alguna otra —el 55% no tiene fecha
// de vencimiento y el 57% tiene prioridad «media», así que caen todas al mismo
// casillero—. Sin un criterio que las separe, Postgres puede devolverlas en
// CUALQUIER orden: no está obligado a ser consistente entre dos consultas
// iguales, y de hecho cambia cuando cambia el plan de ejecución.
//
// El efecto para quien mira la pantalla es que las tareas «bailan»: se recarga
// la lista y las de abajo aparecen en otro orden sin que nadie haya tocado
// nada. Con created_at DESC, dentro de un empate manda lo más nuevo primero,
// que además es un orden que se entiende. El id va de último por si dos tareas
// se crearon en el mismo instante.
const ORDEN_TAREAS = `
    CASE t.estado WHEN 'pendiente' THEN 0 WHEN 'en_proceso' THEN 1 WHEN 'en_revision' THEN 2 ELSE 3 END,
    t.vence_at ASC NULLS LAST,
    CASE t.prioridad WHEN 'critica' THEN 0 WHEN 'alta' THEN 1 WHEN 'media' THEN 2 ELSE 3 END,
    t.created_at DESC,
    t.id`;

// ---------------------------------------------------------------------------
// ÁMBITO DE UNA CONSULTA DE TAREAS · las tres secciones del módulo
//
//   todas   Las tareas en las que participo: soy responsable, colaboro, o la creé.
//   mias    Solo lo que tengo encima: responsable o colaborador. Deja fuera lo
//           que creé y le asigné a otro — eso es trabajo suyo, no mío.
//   equipo  Toda la organización. SOLO Administradores.
//
// La diferencia entre "todas" y "mias" está en `creado_por`, y no es un detalle:
// quien reparte trabajo termina con una lista llena de tareas ajenas si no se
// separan.
//
// Antes ninguno de los dos miraba `tarea_colaborador`: un colaborador no veía
// en su lista las tareas donde lo habían sumado (RF-TA-13 lo pide explícito).
// ---------------------------------------------------------------------------
// 'asignadas' y 'colaboro' parten «mías» en dos. El pedido: «separar tareas
// mías de tareas en las cuales tengo colaboración y no están asignadas
// directamente a mí» — no es lo mismo lo que uno debe hacer que aquello de lo
// que uno está al tanto, y mezclarlas hace que la lista propia mienta.
// 'mias' se mantiene y sigue siendo la suma de las dos.
const AMBITOS = ['todas', 'mias', 'equipo', 'asignadas', 'colaboro'];

// ---------------------------------------------------------------------------
// QUIÉN PUEDE VER UNA TAREA · el modelo que pidió el negocio el 05-08-2026
//
//   «Al crear un proyecto se debe añadir a los usuarios que uno desee, y todos
//    los usuarios del proyecto pueden ver todas las tareas, a no ser que quien
//    cree la tarea lo configure de otra forma.»
//
// De ahí salen exactamente tres caminos para ver una tarea:
//
//   1. ESTAR METIDO EN ELLA — responsable, quien la creó, o colaborador.
//      Esto manda siempre, incluso si la tarea es privada.
//
//   2. SER INTEGRANTE DE SU PROYECTO, y que la tarea no esté marcada como
//      privada. Ese "salvo que la configure de otra forma" es `visibilidad`.
//
//   3. VER SU TAREA MADRE. Una subtarea es un pedazo de la tarea de arriba, no
//      una tarea aparte: si veo la madre, veo de qué se compone.
//
// Ser Administrador ya NO alcanza. Antes veía todos los proyectos de la
// organización; ahora ve los suyos, como todos. El aislamiento por organización
// sigue por encima de esto: son dos candados distintos, no uno.
//
// ---------------------------------------------------------------------------
// POR QUÉ EL CAMINO 3 · el caso «Tareas Victor» (26-08-2026)
//
// Se importaron 225 tareas desde el perfil master colgando de una madre
// asignada a Victor, sin proyecto. Las hijas quedaron con el responsable de
// quien importó, y sin proyecto no había integrantes que valieran: Victor veía
// la madre —es su responsable— con las 225 hijas invisibles. La cuenta decía
// "0/225" y el árbol le mostraba una rama pelada.
//
// La migración 2026-08-05_subtarea_hereda_proyecto.sql ya había visto la mitad
// del problema y la tapó heredando el proyecto. Pero cuando la madre NO tiene
// proyecto no hay nada que heredar, y el agujero vuelve. Heredar la VISIBILIDAD
// lo cierra por el lado correcto: no importa cómo esté armada la madre, quien
// la ve ve sus partes.
//
// Sigue respetándose lo privado: una subtarea marcada `privada` no se ve por
// este camino, solo por el 1. Eso es exactamente "a no ser que quien cree la
// tarea lo configure de otra forma".
// ---------------------------------------------------------------------------

// Lo que hace visible una tarea POR SÍ SOLA, sin mirar de quién cuelga.
// Recibe el alias para poder preguntar lo mismo por la madre y por la abuela.
const visibleDirecto = (a, i) => `(
        ${a}.responsable_id = $${i}
     OR ${a}.creado_por = $${i}
     OR EXISTS (SELECT 1 FROM tarea_colaborador tc WHERE tc.tarea_id = ${a}.id AND tc.usuario_id = $${i})
     OR (${a}.visibilidad = 'proyecto' AND ${a}.proyecto_id IS NOT NULL
         AND EXISTS (SELECT 1 FROM proyecto_integrante pi
                      WHERE pi.proyecto_id = ${a}.proyecto_id AND pi.usuario_id = $${i}))
    )`;

// Dos saltos hacia arriba y no más: el modelo permite hasta dos niveles de
// subtareas (lo corta `crearTarea`), así que con madre y abuela está cubierto
// todo el árbol. Se escribe anidado y no con un WITH RECURSIVE porque esto se
// incrusta como un trozo de WHERE dentro de consultas que ya existen.
export const puedeVerTarea = (i) => `(
    ${visibleDirecto('t', i)}
 OR (t.visibilidad = 'proyecto' AND t.parent_id IS NOT NULL
     AND EXISTS (SELECT 1 FROM tarea madre WHERE madre.id = t.parent_id AND (
            ${visibleDirecto('madre', i)}
         OR (madre.visibilidad = 'proyecto' AND madre.parent_id IS NOT NULL
             AND EXISTS (SELECT 1 FROM tarea abuela WHERE abuela.id = madre.parent_id
                          AND ${visibleDirecto('abuela', i)}))
        )))
    )`;

const condicionAmbito = (ambito, indiceUsuario) => {
    const colabora = `EXISTS (SELECT 1 FROM tarea_colaborador tc WHERE tc.tarea_id = t.id AND tc.usuario_id = $${indiceUsuario})`;
    // Lo que me toca a MÍ: soy el responsable, sin más.
    if (ambito === 'asignadas') return `t.responsable_id = $${indiceUsuario}`;
    // Donde colaboro SIN ser el responsable. La segunda mitad es la que
    // importa: si no se excluye al responsable, todo lo mío aparecería en las
    // dos listas y separarlas no habría servido de nada.
    if (ambito === 'colaboro') {
        return `(${colabora} AND (t.responsable_id IS DISTINCT FROM $${indiceUsuario}))`;
    }
    // "Mías" sigue siendo lo que tengo encima: responsable o colaborador. No
    // incluye lo que solo veo por pertenecer al proyecto.
    if (ambito === 'mias') return `(t.responsable_id = $${indiceUsuario} OR ${colabora})`;
    // "Todas" y "Equipo" son ahora lo mismo: todo lo que puedo ver. Con
    // integrantes por proyecto la distinción dejó de tener sentido — antes
    // "Equipo" significaba "toda la organización", y eso ya no existe.
    return puedeVerTarea(indiceUsuario);
};

// `scope=equipo|mias` era el nombre viejo; se sigue aceptando para no romper
// llamadas existentes (el dashboard del CRM todavía lo usa).
const ambitoPedido = (req) => {
    const crudo = req.query.ambito || req.query.scope || 'todas';
    return AMBITOS.includes(crudo) ? crudo : 'todas';
};

// ------------------------------------------------------------
// LISTAR TAREAS
//   ?estado=  ?tipo=  ?personaId=  ?desde=&hasta= (vence_at)
//   ?ambito=todas|mias|equipo   (equipo solo para administradores)
// ------------------------------------------------------------
export const listarTareas = async (req, res) => {
    try {
        const { estado, tipo, personaId, desde, hasta } = req.query;
        const org = req.user?.organizacionId || null;
        const where = ['t.organizacion_id IS NOT DISTINCT FROM $1::uuid'];
        const params = [org];

        const ambito = ambitoPedido(req);
        // Tercer candado de "Equipo". El menú la esconde y la página rebota, pero
        // el que decide es este: sin él, cualquiera pide ?ambito=equipo y ve todo.
        if (ambito === 'equipo' && !esAdmin(req)) {
            return res.status(403).json({ success: false, message: 'La vista de equipo es solo para administradores.' });
        }
        if (ambito !== 'equipo') {
            params.push(req.user?.usuarioId || null);
            where.push(condicionAmbito(ambito, params.length));
        }
        if (estado && ESTADOS.includes(estado)) { params.push(estado); where.push(`t.estado = $${params.length}`); }
        if (tipo && TIPOS.includes(tipo)) { params.push(tipo); where.push(`t.tipo = $${params.length}`); }
        if (personaId && ES_UUID.test(String(personaId))) { params.push(personaId); where.push(`t.persona_id = $${params.length}`); }
        if (desde && fechaFiltroValida(desde)) { params.push(desde); where.push(`t.vence_at >= $${params.length}::timestamptz`); }
        if (hasta && fechaFiltroValida(hasta)) { params.push(hasta); where.push(`t.vence_at <= $${params.length}::timestamptz`); }

        // ------------------------------------------------------------------
        // BUSCAR Y FILTRAR EN EL SERVIDOR · RF-TA-11, RF-TA-12, RNF-TA-02
        // ------------------------------------------------------------------
        // Antes la pantalla se traía TODAS las tareas y filtraba en el
        // navegador. Con 0 tareas da igual; con 2.000 el navegador se arrastra
        // y encima el usuario espera a que baje todo para ver tres resultados.
        //
        // 'activas' no es un estado: es el atajo de la pantalla para "lo que
        // sigue abierto". Se resuelve acá para que el filtro de la lista y el
        // que usa el resumen de Inicio no puedan discrepar.
        if (req.query.estado === 'activas') where.push(`t.estado = ANY($${params.push(ESTADOS_ACTIVOS)})`);
        // 'cerradas' = lo que ya no se trabaja: completadas Y canceladas.
        //
        // El filtro «Finalizadas» de la pantalla mandaba `estado=completada`, así
        // que una tarea CANCELADA no salía ni en «Activas» —no es activa— ni en
        // «Finalizadas» —no está completada—. Quedaba invisible salvo en «Todas»
        // y en el tablero, que sí le dedica su columna. Cancelar una tarea la
        // hacía desaparecer de la lista sin que nadie lo notara.
        //
        // Hoy no hay ninguna cancelada, así que el hueco no se ve: aparecería la
        // primera vez que alguien use ese estado.
        //
        // `completada` se sigue aceptando y hace lo mismo: es el nombre viejo del
        // filtro y puede venir en una URL compartida o guardada en el navegador.
        else if (req.query.estado === 'cerradas' || req.query.estado === 'completada') {
            where.push(`t.estado IN ('completada','cancelada')`);
        }

        if (PRIORIDADES.includes(req.query.prioridad)) {
            params.push(req.query.prioridad); where.push(`t.prioridad = $${params.length}`);
        }
        // Los filtros por id se ignoran si no son UUID. Antes pasaban tal cual al
        // SQL y Postgres devolvía «invalid input syntax for type uuid», que el
        // controlador convertía en un 500: la lista completa se caía por un
        // parámetro mal escrito en la URL. Un filtro sin sentido no debe tumbar
        // la pantalla; simplemente no filtra.
        if (req.query.responsableId && ES_UUID.test(String(req.query.responsableId))) {
            params.push(req.query.responsableId); where.push(`t.responsable_id = $${params.length}`);
        }

        // QUÉ MIRAR (23-12-2026): atrasadas, vencen hoy, sin movimiento… Las
        // condiciones son las MISMAS que cuenta Inicio (services/tareas/filtros.js).
        if (req.query.foco) {
            const iu = req.query.foco === 'creadas' ? params.push(req.user?.usuarioId || null) : null;
            const foco = condicionFoco(req.query.foco, iu);
            if (foco) where.push(foco);
        }
        // El árbol sin lo cerrado: las abiertas y las madres que las sostienen.
        if (req.query.ramas === 'abiertas') where.push(RAMA_ABIERTA);

        // Filtrar por cliente · 17-09-2026. Lo usa el botón «Tareas» de la ficha
        // del cliente, que antes llevaba a la lista COMPLETA aunque prometiera
        // «las tareas pendientes con este cliente».
        // Mismo trato que los otros ids: si no es UUID no filtra, pero no rompe.
        if (req.query.empresaId && ES_UUID.test(String(req.query.empresaId))) {
            params.push(req.query.empresaId); where.push(`t.empresa_id = $${params.length}`);
        }

        // Texto libre. Busca donde el usuario espera que busque: el nombre de la
        // tarea, su descripción, el responsable, el proyecto y, desde el
        // 23-12-2026, la empresa, la tarea madre y los comentarios (ahí queda
        // casi todo lo conversado). Se escapan los comodines de LIKE para que un
        // guion bajo o un % escrito por el usuario se busquen como texto.
        const q = String(req.query.q || '').trim();
        if (q) {
            params.push(`%${q.replace(/[\\%_]/g, c => '\\' + c)}%`);
            const i = params.length;
            where.push(`(t.titulo ILIKE $${i} OR t.descripcion ILIKE $${i}
                         OR u.nombre ILIKE $${i} OR pr.nombre ILIKE $${i}
                         OR e.razon_social ILIKE $${i} OR padre.titulo ILIKE $${i}
                         OR EXISTS (SELECT 1 FROM tarea_comentario bc WHERE bc.tarea_id = t.id AND bc.texto ILIKE $${i}))`);
        }
        // Filtros del módulo de tareas.
        if (req.query.proyectoId && ES_UUID.test(String(req.query.proyectoId))) { params.push(req.query.proyectoId); where.push(`t.proyecto_id = $${params.length}`); }
        if (req.query.soloRaiz === '1') where.push(`t.parent_id IS NULL`);

        // ARCHIVADAS · por defecto NO se ven. Se archiva justamente para sacarlas
        // de en medio; si siguieran apareciendo, archivar no serviría de nada.
        //   (sin parámetro) → solo las vivas
        //   ?archivadas=solo    → solo el archivo
        //   ?archivadas=incluir → todo junto
        const arch = req.query.archivadas;
        if (arch === 'solo') where.push(`t.archivada_at IS NOT NULL`);
        else if (arch !== 'incluir') where.push(`t.archivada_at IS NULL`);

        // PAGINACIÓN. Con tope siempre puesto: sin él, el día que haya 5.000
        // tareas una pantalla las pide todas y se lleva el servidor por delante.
        // `COUNT(*) OVER()` devuelve el total sin una segunda consulta.
        const limite = Math.min(Math.max(parseInt(req.query.limite, 10) || 100, 1), 500);
        const desplazamiento = Math.max(parseInt(req.query.desplazamiento, 10) || 0, 0);

        // Lo cerrado se revisa por lo último que se cerró, no por cuándo vencía.
        const soloCerradas = ['cerradas', 'completada'].includes(req.query.estado) || req.query.foco === 'recientes';
        const orden = ordenPedido(req.query.orden) || (soloCerradas ? ordenPedido('cerrada') : ORDEN_TAREAS);

        // EL TABLERO REPARTE EL CUPO POR COLUMNA · 23-12-2026
        // Pedía las primeras 60 en el orden de la lista, que parte por las
        // pendientes: con 280 pendientes, «En proceso» y «En revisión» salían
        // vacías aunque tuvieran trabajo. `porColumna` da N a cada estado y dice
        // cuántas hay de verdad en cada uno.
        const porColumna = req.query.porColumna ? Math.min(Math.max(parseInt(req.query.porColumna, 10) || 40, 1), 200) : 0;
        const ventana = porColumna ? `,
                    ROW_NUMBER() OVER (PARTITION BY t.estado ORDER BY CASE WHEN t.estado = 'completada' THEN t.completed_at END DESC NULLS LAST, ${orden}) AS lugar,
                    COUNT(*) OVER (PARTITION BY t.estado)::int AS total_estado` : '';
        const cierre = porColumna
            ? `) z WHERE z.lugar <= $${params.push(porColumna)} ORDER BY z.estado, z.lugar`
            : `ORDER BY ${orden} LIMIT $${params.push(limite)} OFFSET $${params.push(desplazamiento)}`;

        const { rows } = await pool.query(
            `${porColumna ? 'SELECT * FROM (' : ''}SELECT t.*, u.nombre AS responsable_nombre,
                    (p.nombre || ' ' || COALESCE(p.apellidos,'')) AS persona_nombre,
                    pr.nombre AS proyecto_nombre, pr.color AS proyecto_color,
                    -- Título de la tarea madre. Sin esto, una subtarea suelta en
                    -- la lista (pasa al filtrar por "Finalizadas") no dice a qué
                    -- pertenece: se ve «EDITAR PLANTILLAS» sin saber que cuelga
                    -- de «CREAR PLANTILLAS DE TAREAS».
                    padre.titulo AS padre_titulo,
                    COUNT(*) OVER()::int AS total_filtrado,
                    -- Las ARCHIVADAS no cuentan. Archivar es sacar algo de en
                    -- medio; si siguieran sumando, una madre con una subtarea
                    -- archivada se quedaría en «3/4» para siempre y nunca podría
                    -- llegar a completa. Hoy no hay archivadas, así que el error
                    -- no se ve: aparecería la primera vez que alguien archive una.
                    -- Las canceladas tampoco (23-12-2026).
                    ${CONTADORES_HIJAS},
                    e.razon_social AS empresa_nombre,
                    (SELECT COUNT(*)::int FROM tarea_comentario tc WHERE tc.tarea_id = t.id) AS comentarios,
                    COALESCE((SELECT json_agg(json_build_object('id', cu.id, 'nombre', cu.nombre))
                              FROM tarea_colaborador tcol JOIN usuario cu ON cu.id = tcol.usuario_id
                              WHERE tcol.tarea_id = t.id), '[]') AS colaboradores${ventana}
             FROM tarea t
             LEFT JOIN usuario u ON u.id = t.responsable_id
             LEFT JOIN persona p ON p.id = t.persona_id
             LEFT JOIN proyecto pr ON pr.id = t.proyecto_id
             LEFT JOIN tarea padre ON padre.id = t.parent_id
             LEFT JOIN empresa e ON e.id = t.empresa_id
             WHERE ${where.join(' AND ')}
             ${cierre}`,
            params
        );

        const total = rows[0]?.total_filtrado ?? 0;
        return res.json({
            success: true,
            tareas: rows.map(mapTarea),
            total,                                        // cuántas calzan con el filtro
            desplazamiento,
            hayMas: porColumna ? rows.length < total : desplazamiento + rows.length < total, // para el botón "ver más"
            // Cuántas hay de verdad en cada columna del tablero.
            // En lista y no como { en_proceso: 3 }: el cliente traduce los nombres a camelCase.
            ...(porColumna ? { porEstado: [...new Map(rows.map(r => [r.estado, r.total_estado]))].map(([estado, n]) => ({ estado, n })) } : {}),
        });
    } catch (error) {
        console.error('❌ Error listando tareas:', error.message);
        return res.status(500).json({ success: false, message: 'Error al listar tareas.' });
    }
};

const mapTarea = (t) => ({
    id: t.id,
    personaId: t.persona_id,
    personaNombre: (t.persona_nombre || '').trim() || null,
    empresaId: t.empresa_id,
    empresaNombre: t.empresa_nombre || null,
    titulo: t.titulo,
    descripcion: t.descripcion,
    tipo: t.tipo,
    prioridad: t.prioridad,
    estado: t.estado,
    responsableId: t.responsable_id,
    responsableNombre: t.responsable_nombre || null,
    venceAt: t.vence_at,
    origen: t.origen,
    createdAt: t.created_at,
    // Solo en el detalle (tareaCompleta); en la lista, la creación.
    asignadaAt: t.asignada_at || t.created_at || null,
    updatedAt: t.updated_at,
    completedAt: t.completed_at,
    // Archivar es un eje aparte del estado: `archivada` sale de la fecha.
    archivada: !!t.archivada_at,
    archivadaAt: t.archivada_at,
    // 'proyecto' = la ven todos los integrantes · 'privada' = solo los involucrados
    visibilidad: t.visibilidad || 'proyecto',
    // Módulo de tareas
    proyectoId: t.proyecto_id,
    proyectoNombre: t.proyecto_nombre || null,
    // El orden manual de una subtarea. NULL = nunca se arrastró, y entonces se
    // ordena por estado y antigüedad, como siempre.
    orden: t.orden ?? null,
    proyectoColor: t.proyecto_color || null,
    parentId: t.parent_id,
    // Solo lo traen las consultas que hacen el JOIN con la madre.
    padreTitulo: t.padre_titulo || null,
    subtareasTotal: t.subtareas_total ?? 0,
    subtareasHechas: t.subtareas_hechas ?? 0,
    subtareasAtrasadas: t.subtareas_atrasadas ?? 0,
    creadoPor: t.creado_por || null,
    // Solo en el detalle.
    creadoPorNombre: t.creado_por_nombre || null,
    padreEstado: t.padre_estado || null,
    comentarios: t.comentarios ?? 0,
    // Solo lo llenan las consultas que lo piden (la lista de subtareas). En el
    // resto llega `undefined` y la pantalla simplemente no dibuja el clip.
    adjuntos: t.adjuntos ?? 0,
    colaboradores: t.colaboradores || [],
});

// Colaboradores: reemplaza la lista de una tarea.
//
// Eran un DELETE de todos y un INSERT por persona: entre el borrado y el último
// INSERT la tarea quedaba sin colaboradores, y si uno fallaba se perdían los
// que venían después. Ahora se quita solo a quien sobra y se suma a quien
// falta, en dos sentencias fijas sea cual sea el largo de la lista.
const setColaboradores = async (tareaId, ids) => {
    if (!Array.isArray(ids)) return;
    const unicos = [...new Set(ids.filter(Boolean))];
    await pool.query(
        `DELETE FROM tarea_colaborador WHERE tarea_id = $1 AND NOT (usuario_id = ANY($2::uuid[]))`,
        [tareaId, unicos]);
    if (unicos.length) {
        await pool.query(
            `INSERT INTO tarea_colaborador (tarea_id, usuario_id)
             SELECT $1, u FROM unnest($2::uuid[]) AS u
             ON CONFLICT DO NOTHING`, [tareaId, unicos]);
    }
};

// Devuelve una tarea enriquecida (nombres, contadores, colaboradores) por id.
// Exportada para que las plantillas devuelvan la tarea recién creada con la
// misma forma que devuelve el resto del módulo.
export const tareaCompleta = async (id) => {
    const { rows } = await pool.query(
        `SELECT t.*, u.nombre AS responsable_nombre,
                (p.nombre || ' ' || COALESCE(p.apellidos,'')) AS persona_nombre,
                pr.nombre AS proyecto_nombre, pr.color AS proyecto_color,
                -- Sin las archivadas ni las canceladas, igual que en la lista.
                ${CONTADORES_HIJAS},
                e.razon_social AS empresa_nombre, cr.nombre AS creado_por_nombre,
                padre.titulo AS padre_titulo, padre.estado AS padre_estado,
                (SELECT COUNT(*)::int FROM tarea_comentario tc WHERE tc.tarea_id = t.id) AS comentarios,
                COALESCE((SELECT json_agg(json_build_object('id', cu.id, 'nombre', cu.nombre))
                          FROM tarea_colaborador tcol JOIN usuario cu ON cu.id = tcol.usuario_id
                          WHERE tcol.tarea_id = t.id), '[]') AS colaboradores,
                -- Cuándo se la asignaron a quien la tiene hoy (21-12-2026, pedido
                -- del equipo: «no puedo ver la fecha en que me asignaron la
                -- tarea»): el último aviso «tarea_asignada» a ese responsable. Sin
                -- aviso (se la asignó él mismo, o nació con él), la creación.
                (SELECT max(n.created_at) FROM notificacion n
                  WHERE n.entidad = 'tarea' AND n.entidad_id::text = t.id::text
                    AND n.tipo = 'tarea_asignada' AND n.usuario_id = t.responsable_id) AS asignada_at
         FROM tarea t
         LEFT JOIN usuario u ON u.id = t.responsable_id
         LEFT JOIN persona p ON p.id = t.persona_id
         LEFT JOIN proyecto pr ON pr.id = t.proyecto_id
         LEFT JOIN empresa e ON e.id = t.empresa_id
         LEFT JOIN usuario cr ON cr.id = t.creado_por
         LEFT JOIN tarea padre ON padre.id = t.parent_id
         WHERE t.id = $1`, [id]);
    return rows[0] ? mapTarea(rows[0]) : null;
};

// ------------------------------------------------------------
// CREAR TAREA
// ------------------------------------------------------------
// ---------------------------------------------------------------------------
// VALIDACIÓN DE ENTRADA · que el error lo explique el servidor, no Postgres
// ---------------------------------------------------------------------------
// Sin esto, cualquier dato con mala pinta llegaba hasta el INSERT y reventaba
// con un 500 y el mensaje inútil «No se pudo crear la tarea». El usuario veía
// «ERROR» en rojo sin saber qué corregir. Casos medidos el 01-09-2026:
//   · un título de más de 200 caracteres (el largo de la columna)
//   · una fecha que no es fecha («no-es-fecha», «2026-13-45»)
//   · un id de proyecto, cliente o colaborador que no es un UUID
// Ahora se contestan con 400 y un texto que dice qué pasa.

// Devuelve el mensaje del primer problema, o null si está todo bien.
const revisarDatosTarea = ({ titulo, venceAt, proyectoId, parentId, personaId, empresaId, responsableId, colaboradores }) => {
    // Al crear ya se exigía; al EDITAR, `titulo: ''` dejaba la tarea sin nombre
    // en la lista. Y un título que no es texto reventaba en `.trim()` (500).
    if (titulo !== undefined && titulo !== null && typeof titulo !== 'string')
        return 'El título tiene que ser texto.';
    if (typeof titulo === 'string' && !titulo.trim())
        return 'El título no puede quedar vacío.';
    if (titulo !== undefined && titulo !== null && titulo.trim().length > MAX_TITULO)
        return `El título no puede pasar de ${MAX_TITULO} caracteres (tiene ${titulo.trim().length}).`;
    if (venceAt && Number.isNaN(new Date(venceAt).getTime()))
        return 'La fecha de entrega no es una fecha válida.';
    for (const [campo, valor] of [['El proyecto', proyectoId], ['La tarea principal', parentId],
                                  ['El cliente', personaId], ['La empresa', empresaId], ['El responsable', responsableId]]) {
        if (valor && !ES_UUID.test(String(valor)))
            return `${campo} ${campo.startsWith('La') ? 'indicada' : 'indicado'} no es válid${campo.startsWith('La') ? 'a' : 'o'}.`;
    }
    if (colaboradores !== undefined && colaboradores !== null) {
        if (!Array.isArray(colaboradores)) return 'Los colaboradores deben venir como lista.';
        if (colaboradores.some(c => c && !ES_UUID.test(String(c)))) return 'Hay un colaborador con identificador inválido.';
    }
    return null;
};

// ---------------------------------------------------------------------------
// LO QUE SE VINCULA A UNA TAREA TIENE QUE SER DE TU ORGANIZACIÓN · 02-10-2026
// ---------------------------------------------------------------------------
// `revisarDatosTarea` mira que los ids tengan forma de UUID, pero no DE QUIÉN
// son. Mandando a mano el id de un cliente, un proyecto o un usuario de otro
// despacho, la tarea quedaba enganchada a él: la lista mostraba el nombre del
// prospecto ajeno (`persona_nombre`), el del proyecto ajeno, y `notificarA` le
// mandaba el aviso —con el título de la tarea— a un usuario de otra firma.
//
// Una sola consulta para todo: es lo que se paga en cada alta y cada edición.
// Devuelve el mensaje del primer problema, o null.
export const referenciasAjenas = async (org, { empresaId, personaId, proyectoId, responsableId, colaboradores } = {}) => {
    const colabs = [...new Set((Array.isArray(colaboradores) ? colaboradores : []).filter(Boolean))];
    if (!empresaId && !personaId && !proyectoId && !responsableId && !colabs.length) return null;
    const { rows: [r] } = await pool.query(
        `SELECT
            ($1::uuid IS NULL OR EXISTS (SELECT 1 FROM empresa  WHERE id = $1 AND organizacion_id IS NOT DISTINCT FROM $6::uuid)) AS empresa,
            ($2::uuid IS NULL OR EXISTS (SELECT 1 FROM persona  WHERE id = $2 AND organizacion_id IS NOT DISTINCT FROM $6::uuid)) AS persona,
            ($3::uuid IS NULL OR EXISTS (SELECT 1 FROM proyecto WHERE id = $3 AND organizacion_id IS NOT DISTINCT FROM $6::uuid)) AS proyecto,
            ($4::uuid IS NULL OR EXISTS (SELECT 1 FROM usuario  WHERE id = $4 AND organizacion_id IS NOT DISTINCT FROM $6::uuid)) AS responsable,
            (SELECT COUNT(*)::int FROM usuario WHERE id = ANY($5::uuid[]) AND organizacion_id IS NOT DISTINCT FROM $6::uuid) AS colaboradores`,
        [empresaId || null, personaId || null, proyectoId || null, responsableId || null, colabs, org || null]);
    if (!r.empresa) return 'La empresa indicada no existe o no es de tu organización.';
    if (!r.persona) return 'El cliente indicado no existe o no es de tu organización.';
    if (!r.proyecto) return 'El proyecto indicado no existe o no es de tu organización.';
    if (!r.responsable) return 'El responsable indicado no existe o no es de tu organización.';
    if (r.colaboradores !== colabs.length) return 'Hay un colaborador que no es de tu organización.';
    return null;
};

// REFERENCIAS DE OTRA ORGANIZACIÓN · 02-10-2026
// revisarDatosTarea mira la FORMA de los ids; la clave foránea, que existan.
// Ninguna miraba DE QUIÉN son: con el id de un proyecto, cliente, empresa o
// usuario de otra organización la tarea quedaba colgada de él —aparecía en la
// ficha de esa empresa ajena y le llegaba el aviso a un usuario ajeno—.
export const referenciaAjena = async (org, { proyectoId, personaId, empresaId, responsableId, colaboradores }) => {
    const pruebas = [
        ['El proyecto indicado no existe.', 'proyecto', proyectoId ? [proyectoId] : []],
        ['El cliente indicado no existe.', 'persona', personaId ? [personaId] : []],
        ['La empresa indicada no existe.', 'empresa', empresaId ? [empresaId] : []],
        ['El responsable indicado no existe.', 'usuario', responsableId ? [responsableId] : []],
        ['Uno de los colaboradores no existe.', 'usuario', Array.isArray(colaboradores) ? colaboradores.filter(Boolean) : []],
    ];
    for (const [mensaje, tabla, ids] of pruebas) {
        if (!ids.length) continue;
        const { rows: [r] } = await pool.query(
            `SELECT COUNT(*)::int AS n FROM ${tabla}
              WHERE id = ANY($1::uuid[]) AND organizacion_id IS NOT DISTINCT FROM $2::uuid`,
            [[...new Set(ids.map(String))], org]);
        if (r.n !== new Set(ids.map(String)).size) return mensaje;
    }
    return null;
};

// Una fecha de filtro que no es fecha no puede llegar al SQL: Postgres la
// rechaza con «invalid input syntax» y la lista entera respondía 500.
const fechaFiltroValida = (v) => !Number.isNaN(new Date(v).getTime());

export const crearTarea = async (req, res) => {
    try {
        // La hora sin zona del formulario es hora de Chile (ver instanteDesdeTexto).
        if (Object.hasOwn(req.body || {}, 'venceAt')) req.body.venceAt = instanteDesdeTexto(req.body.venceAt);
        const { titulo, descripcion, tipo, prioridad, personaId, empresaId, responsableId, venceAt, origen,
            proyectoId, parentId, colaboradores, estado, visibilidad } = req.body;
        if (!titulo?.trim()) return res.status(400).json({ success: false, message: 'El título es obligatorio.' });
        const problema = revisarDatosTarea(req.body)
            || await referenciaAjena(req.user?.organizacionId || null, req.body);
        if (problema) return res.status(400).json({ success: false, message: problema });
        const ajena = await referenciasAjenas(req.user?.organizacionId || null,
            { empresaId, personaId, proyectoId, responsableId, colaboradores });
        if (ajena) return res.status(400).json({ success: false, message: ajena });

        // Una subtarea pertenece al mismo proyecto que su tarea principal, y no
        // puede colgar de otra subtarea de segundo nivel: dos niveles es el tope.
        // Sin lo primero, la subtarea quedaba «sin proyecto» y no la veía nadie
        // del equipo; sin lo segundo, la pantalla se vuelve ilegible.
        let proyectoFinal = proyectoId || null;
        let padreFinal = parentId || null;
        // Sin madre o sin nada que heredar, el responsable sale de lo de siempre:
        // lo que venga en el pedido y, si no viene, quien la está creando.
        let responsableHeredado = null;
        if (padreFinal) {
            const { rows: padre } = await pool.query(
                `SELECT proyecto_id, parent_id, responsable_id FROM tarea WHERE id = $1
                  AND organizacion_id IS NOT DISTINCT FROM $2::uuid`,
                [padreFinal, req.user?.organizacionId || null]);
            if (!padre.length) return res.status(404).json({ success: false, message: 'La tarea principal no existe.' });
            proyectoFinal = padre[0].proyecto_id || proyectoFinal;
            // EL RESPONSABLE TAMBIÉN SE HEREDA, y por la misma razón que el
            // proyecto. Una subtarea sin responsable propio caía en «quien la
            // crea», que al importar es siempre el administrador: así se
            // cargaron 225 tareas de Victor a nombre del master y él no las vio
            // (26-08-2026). Colgar algo de una tarea ajena y quedarte tú con el
            // trabajo no es lo que nadie espera.
            //
            // Solo cubre el hueco: si el pedido trae `responsableId`, ese manda.
            responsableHeredado = padre[0].responsable_id || null;
            if (padre[0].parent_id) {
                const { rows: abuelo } = await pool.query(`SELECT parent_id FROM tarea WHERE id = $1`, [padre[0].parent_id]);
                if (abuelo[0]?.parent_id) {
                    return res.status(400).json({
                        success: false,
                        message: 'Se permiten hasta dos niveles de subtareas. Crea esta al mismo nivel.',
                    });
                }
            }
        }

        const { rows } = await pool.query(
            // `completed_at` se llena si la tarea NACE completada.
            //
            // Se puede crear una tarea ya cerrada —al importar, o al anotar algo
            // que ya se hizo—. El INSERT aceptaba ese estado pero no escribía la
            // fecha, así que quedaba «completada» sin saber CUÁNDO. Al 01-09-2026
            // había 110 así, la mitad de las cerradas.
            //
            // No es cosmético: el resumen de Inicio cuenta las cerradas de los
            // últimos días con `completed_at >= NOW() - INTERVAL`, y una tarea sin
            // fecha nunca entra en esa cuenta. El trabajo se hacía y no aparecía
            // por ningún lado. La misma columna ordena el historial y alimenta el
            // «tareas del mes».
            //
            // Al actualizar ya estaba resuelto (`completedAt` más abajo); faltaba
            // el caso de la creación.
            `INSERT INTO tarea
                (organizacion_id, persona_id, empresa_id, titulo, descripcion, tipo, prioridad, estado,
                 responsable_id, vence_at, origen, creado_por, proyecto_id, parent_id, visibilidad,
                 completed_at)
             -- LOS DOS ::text SON OBLIGATORIOS, no son decoración.
             --
             -- $8 aparece dos veces: como valor de la columna estado (varchar) y acá
             -- abajo comparado con un literal dentro del CASE. Postgres deduce el
             -- tipo del parámetro por cada uso, saca dos distintos y rechaza la
             -- consulta entera con «inconsistent types deduced for parameter $8».
             -- Resultado: NINGUNA tarea se podía crear, ni desde Tickets ni desde el
             -- dashboard. Reventó en producción el 01-09-2026.
             --
             -- Castear solo el del CASE no alcanza —probado—: hay que fijar el tipo
             -- en AMBAS apariciones para que la deducción sea una sola.
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8::text,$9,$10,$11,$12,$13,$14,$15,
                     CASE WHEN $8::text = 'completada' THEN NOW() ELSE NULL END) RETURNING id`,
            [
                req.user?.organizacionId || null,
                personaId || null, empresaId || null,
                titulo.trim(), descripcion?.trim() || null,
                TIPOS.includes(tipo) ? tipo : 'tarea',
                PRIORIDADES.includes(prioridad) ? prioridad : 'media',
                ESTADOS.includes(estado) ? estado : 'pendiente',
                responsableId || responsableHeredado || req.user?.usuarioId || null,
                venceAt || null,
                origen === 'ia' ? 'ia' : 'manual',
                req.user?.usuarioId || null,
                proyectoFinal,
                padreFinal,
                visibilidad === 'privada' ? 'privada' : 'proyecto',
            ]
        );
        const nuevaId = rows[0].id;
        if (Array.isArray(colaboradores)) await setColaboradores(nuevaId, colaboradores);
        // Devuelve la tarea ya enriquecida (con nombres, contadores, colaboradores).
        const full = await tareaCompleta(nuevaId);

        // Avisar a quien le tocó el trabajo. Sin esto, la persona se entera
        // cuando abre la pantalla — y la pantalla no se abre sola.
        await notificarA(
            [full.responsableId, ...(colaboradores || [])],
            {
                actor: req.user, tipo: 'tarea_asignada',
                titulo: `${req.user?.nombre || 'Alguien'} te asignó: ${full.titulo}`,
                descripcion: full.proyectoNombre ? `En el proyecto ${full.proyectoNombre}` : null,
                // La urgencia viaja con el aviso para que el pop-up pueda
                // distinguir una tarea crítica de una cualquiera sin volver a
                // consultar la tarea. Ver la migración de notificacion.prioridad.
                prioridad: full.prioridad || null,
                entidad: 'tarea', entidadId: nuevaId,
            }
        );

        return res.status(201).json({ success: true, tarea: full });
    } catch (error) {
        // Un id con forma de UUID pero que no existe (un proyecto borrado, un
        // cliente que ya no está) rompe la clave foránea. Eso NO es un fallo del
        // servidor: es un dato equivocado, y el usuario merece saber cuál. Antes
        // devolvía 500 con «No se pudo crear la tarea» y a adivinar.
        if (error.code === '23503') {
            const campo = /proyecto/.test(error.detail || '') ? 'proyecto'
                        : /persona/.test(error.detail || '')  ? 'cliente'
                        : /empresa/.test(error.detail || '')  ? 'empresa'
                        : /usuario|responsable/.test(error.detail || '') ? 'responsable'
                        : 'dato relacionado';
            return res.status(400).json({ success: false, message: `El ${campo} indicado ya no existe.` });
        }
        console.error('❌ Error creando tarea:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo crear la tarea.' });
    }
};

// ------------------------------------------------------------
// ACTUALIZAR / COMPLETAR / CANCELAR TAREA
// ------------------------------------------------------------
export const actualizarTarea = async (req, res) => {
    try {
        // La hora sin zona del formulario es hora de Chile (ver instanteDesdeTexto).
        if (Object.hasOwn(req.body || {}, 'venceAt')) req.body.venceAt = instanteDesdeTexto(req.body.venceAt);
        const { id } = req.params;
        const org = req.user?.organizacionId || null;
        // Debe pertenecer a la organización del usuario.
        // Se guarda el responsable anterior para saber si CAMBIÓ, y avisar solo
        // en ese caso.
        const antes = await fotoTarea(id, org);
        if (!antes) return res.status(404).json({ success: false, message: 'Tarea no encontrada.' });

        const { titulo, descripcion, tipo, prioridad, estado, responsableId, venceAt, proyectoId,
                colaboradores, visibilidad, cascadaResponsable, personaId, empresaId,
                parentId } = req.body;
        // Las mismas comprobaciones que al crear: un título más largo que la
        // columna, una fecha que no es fecha o un id que no es UUID reventaban
        // con un 500 y el mensaje «No se pudo actualizar», sin decir qué corregir.
        const problema = revisarDatosTarea(req.body) || await referenciaAjena(org, req.body);
        if (problema) return res.status(400).json({ success: false, message: problema });
        // DOS PERSONAS EN LA MISMA DESCRIPCIÓN · 23-12-2026
        // La pantalla manda el texto del que partió. Si ya no es el que hay
        // guardado, alguien escribió entremedio: no se le pisa el trabajo.
        const plano = (t) => String(t || '').replace(/\r\n/g, '\n').trim();
        if (typeof req.body.descripcionBase === 'string' && descripcion !== undefined
            && plano(req.body.descripcionBase) !== plano(antes.descripcion) && plano(descripcion) !== plano(antes.descripcion)) {
            return res.status(409).json({
                success: false, descripcionActual: antes.descripcion || '',
                message: 'Otra persona cambió la descripción mientras escribías.',
            });
        }
        // Solo se revisa lo que viene: un null a propósito (desvincular) no es ajeno.
        const ajena = await referenciasAjenas(org, { empresaId, personaId, proyectoId, responsableId, colaboradores });
        if (ajena) return res.status(400).json({ success: false, message: ajena });

        // LA FECHA DE CIERRE · 02-10-2026
        // Antes: `completada` → NOW(), cualquier otro valor de `estado` → NULL.
        // Dos huecos:
        //   · un estado que no existe («hecha») no cambiaba el estado —el
        //     COALESCE lo ignoraba— pero SÍ borraba completed_at: la tarea
        //     seguía completada y perdía la fecha en que se cerró.
        //   · la ficha manda la tarea entera al guardar, con `estado:
        //     'completada'` incluido. Corregir el título de una tarea cerrada
        //     hace un mes le reescribía la fecha de cierre a hoy, y el «tareas
        //     del mes» la contaba otra vez.
        // Ahora la fecha se pone solo al PASAR a completada, y se borra solo al
        // salir de ese estado hacia uno válido.
        const estadoValido = ESTADOS.includes(estado) ? estado : null;

        // MADRE COMPLETADA CON HIJAS ABIERTAS · 01-12-2026 (auditoría, T3)
        // Había 7 madres «completadas» con subtareas abiertas: la madre salía de
        // la lista y sus pasos pendientes quedaban colgando sin que nadie los
        // viera. Ahora completar una madre con subtareas (o nietas) abiertas se
        // rechaza con 409 y la cuenta; si se confirma (`cerrarHijas: true`),
        // se cierran todas junto con ella.
        let cerrarHijas = false;
        if (estadoValido === 'completada' && antes.estado !== 'completada') {
            const { rows: [h] } = await pool.query(
                `WITH RECURSIVE bajo AS (
                     SELECT id, estado, archivada_at FROM tarea WHERE parent_id = $1
                     UNION ALL
                     SELECT t.id, t.estado, t.archivada_at FROM tarea t JOIN bajo b ON t.parent_id = b.id)
                 SELECT count(*)::int AS n FROM bajo
                  WHERE estado NOT IN ('completada', 'cancelada') AND archivada_at IS NULL`, [id]);
            if (h.n > 0) {
                if (req.body.cerrarHijas !== true) {
                    return res.status(409).json({
                        success: false, hijasAbiertas: h.n,
                        message: `Tiene ${h.n} subtarea${h.n === 1 ? '' : 's'} abierta${h.n === 1 ? '' : 's'}. Ciérralas primero o confirma para cerrarlas junto con esta.`,
                    });
                }
                cerrarHijas = true;
            }
        }
        const completedAt = estadoValido === 'completada'
            ? `CASE WHEN estado = 'completada' AND completed_at IS NOT NULL THEN completed_at ELSE NOW() END`
            : (estadoValido ? 'NULL' : 'completed_at');
        // La descripción necesita poder BORRARSE, no solo cambiarse: con COALESCE
        // nunca se podía dejar en blanco. Vale para tareas y subtareas por igual.
        const tocaDescripcion = Object.hasOwn(req.body, 'descripcion');
        // EL CLIENTE Y LA EMPRESA SE PUEDEN CAMBIAR Y QUITAR.
        //
        // Antes este UPDATE no los tocaba: se fijaban al crear la tarea y quedaban
        // así para siempre. Si te equivocabas de cliente al abrir el ticket, no
        // había forma de corregirlo desde ninguna pantalla.
        //
        // Van con el mismo criterio que la descripción —`Object.hasOwn` y no
        // `COALESCE`— porque mandar `null` a propósito tiene que poder DESLIGAR el
        // ticket. Con COALESCE, un null se interpreta como «no lo cambies» y
        // desvincular sería imposible. Si el campo no viene en el pedido, no se
        // toca.
        const tocaPersona = Object.hasOwn(req.body, 'personaId');
        const tocaEmpresa = Object.hasOwn(req.body, 'empresaId');

        // ------------------------------------------------------------------
        // RECOLGAR UNA TAREA DE OTRA MADRE · `parentId`
        // ------------------------------------------------------------------
        // Antes no se podía: el campo no se leía y el UPDATE devolvía 200 sin
        // haber movido nada. Se descubrió el 04-09-2026 al intentar meter una
        // tarea suelta dentro de su módulo — el servidor decía que sí y la
        // tarea seguía donde estaba.
        //
        // Mover una tarea NO es como cambiarle el título: hay tres formas de
        // dejar el árbol roto, y las tres se comprueban acá.
        const tocaParent = Object.hasOwn(req.body, 'parentId');
        if (tocaParent && parentId) {
            // 1. Una tarea no puede colgar de sí misma.
            if (String(parentId) === String(id)) {
                return res.status(400).json({ success: false, message: 'Una tarea no puede ser su propia madre.' });
            }
            const { rows: madre } = await pool.query(
                `SELECT id, parent_id FROM tarea
                  WHERE id = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid`,
                [parentId, org]);
            if (!madre.length) {
                return res.status(400).json({ success: false, message: 'La tarea madre no existe.' });
            }
            // 2. El tope de profundidad, con el MISMO criterio que `crearTarea`:
            //    se permite hasta la nieta y se rechaza la bisnieta. Acá estaba
            //    más estricto —rechazaba ya la nieta— y eso hacía que mover una
            //    tarea fuera imposible donde crearla sí se podía. Dos reglas
            //    distintas para lo mismo terminan en «a veces deja y a veces no».
            if (madre[0].parent_id) {
                const { rows: abuelo } = await pool.query(
                    `SELECT parent_id FROM tarea WHERE id = $1`, [madre[0].parent_id]);
                if (abuelo[0]?.parent_id) {
                    return res.status(400).json({
                        success: false,
                        message: 'Se permiten hasta dos niveles de subtareas. Muévela a un nivel más arriba.',
                    });
                }
            }
            // 3. Y no puede colgar de una de SUS PROPIAS hijas: eso deja un
            //    ciclo, y cualquier consulta que recorra el árbol se cuelga.
            const { rows: ciclo } = await pool.query(
                `SELECT 1 FROM tarea WHERE id = $1 AND parent_id = $2`, [parentId, id]);
            if (ciclo.length) {
                return res.status(400).json({
                    success: false,
                    message: 'No se puede: esa tarea es una subtarea de esta.',
                });
            }
            // 4. Lo que la tarea arrastra TAMBIÉN cuenta. El tope de arriba solo
            //    miraba dónde cae la tarea, no lo que cuelga de ella: una madre
            //    con hijas movida debajo de una subtarea dejaba a sus hijas en el
            //    cuarto nivel, que ninguna pantalla dibuja y que `puedeVerTarea`
            //    no alcanza (solo sube dos saltos).
            const nivelMadre = madre[0].parent_id ? 2 : 1;          // nivel que tendrá la tarea movida
            const { rows: [prof] } = await pool.query(
                `SELECT CASE
                          WHEN EXISTS (SELECT 1 FROM tarea h JOIN tarea n ON n.parent_id = h.id WHERE h.parent_id = $1) THEN 2
                          WHEN EXISTS (SELECT 1 FROM tarea h WHERE h.parent_id = $1) THEN 1
                          ELSE 0 END AS bajo`, [id]);
            if (nivelMadre + prof.bajo > 2) {
                return res.status(400).json({
                    success: false,
                    message: 'No cabe: esta tarea tiene subtareas y quedarían más allá del tercer nivel. Muévela más arriba.',
                });
            }
        }
        // LA FECHA DE ENTREGA SE PUEDE QUITAR · 02-10-2026
        // Con COALESCE, mandar `venceAt: null` dejaba la fecha donde estaba: una
        // tarea a la que se le puso fecha por error ya no podía volver a «sin
        // fecha». Mismo patrón que la descripción.
        const tocaVence = Object.hasOwn(req.body, 'venceAt');
        // EL RESPONSABLE TAMBIÉN SE PUEDE QUITAR · 23-12-2026
        // El formulario ofrece «Sin responsable», pero con COALESCE el null no
        // cambiaba nada: respondía bien y la tarea seguía con la misma persona.
        const tocaResponsable = Object.hasOwn(req.body, 'responsableId');
        // `proyecto_id` NO USA COALESCE, a diferencia del resto (11-09-2026).
        //
        // Con COALESCE era imposible SACAR una tarea de su proyecto: mandar
        // `proyectoId: null` la dejaba donde estaba, en silencio. Se podía mover
        // de un proyecto a otro, pero no devolverla a «sin proyecto», que es
        // justo lo que hace falta cuando algo se clasificó mal.
        //
        // Se usa el mismo patrón que `persona_id` y `empresa_id`: una bandera
        // que dice «este campo viene en el cuerpo», para poder distinguir «no lo
        // mandó» de «lo mandó vacío».
        await pool.query(
            `UPDATE tarea SET
                titulo = COALESCE($2, titulo),
                descripcion = CASE WHEN $3::boolean THEN $4 ELSE descripcion END,
                tipo = COALESCE($5, tipo),
                prioridad = COALESCE($6, prioridad),
                estado = COALESCE($7, estado),
                responsable_id = CASE WHEN $20::boolean THEN $8::uuid ELSE responsable_id END,
                vence_at = CASE WHEN $19::boolean THEN $9::timestamptz ELSE vence_at END,
                proyecto_id = CASE WHEN $18::boolean THEN $10::uuid ELSE proyecto_id END,
                visibilidad = COALESCE($11, visibilidad),
                persona_id = CASE WHEN $12::boolean THEN $13::uuid ELSE persona_id END,
                empresa_id = CASE WHEN $14::boolean THEN $15::uuid ELSE empresa_id END,
                parent_id = CASE WHEN $16::boolean THEN $17::uuid ELSE parent_id END,
                completed_at = ${completedAt}
             WHERE id = $1`,
            [
                id, titulo?.trim() || null,
                tocaDescripcion, descripcion?.trim() || null,
                (tipo && TIPOS.includes(tipo)) ? tipo : null,
                (prioridad && PRIORIDADES.includes(prioridad)) ? prioridad : null,
                estadoValido,
                responsableId || null, venceAt || null, proyectoId || null,
                ['proyecto', 'privada'].includes(visibilidad) ? visibilidad : null,
                tocaPersona, personaId || null,
                tocaEmpresa, empresaId || null,
                tocaParent, parentId || null,
                Object.hasOwn(req.body, 'proyectoId'),
                tocaVence,
                tocaResponsable,
            ]
        );
        if (cerrarHijas) {
            await pool.query(
                `WITH RECURSIVE bajo AS (
                     SELECT id FROM tarea WHERE parent_id = $1
                     UNION ALL
                     SELECT t.id FROM tarea t JOIN bajo b ON t.parent_id = b.id)
                 UPDATE tarea SET estado = 'completada', completed_at = NOW()
                  WHERE id IN (SELECT id FROM bajo)
                    AND estado NOT IN ('completada', 'cancelada') AND archivada_at IS NULL`, [id]);
        }
        if (Array.isArray(colaboradores)) await setColaboradores(id, colaboradores);

        // ------------------------------------------------------------------
        // PASARLE LA TAREA A OTRO INCLUYE SUS PARTES · `cascadaResponsable`
        // ------------------------------------------------------------------
        // Cambiar el responsable de una tarea con 225 subtareas y que las 225
        // sigan siendo de otro deja el trabajo partido en dos: la madre dice
        // una cosa y las hijas otra, y el nuevo dueño no las ve en «Mis tareas».
        // Reasignarlas a mano no es una opción a esa escala.
        //
        // No se hace solo: la pantalla PREGUNTA y manda esta bandera. Un cambio
        // silencioso en cascada sería peor —hay madres con cada hija en manos
        // distintas a propósito—.
        //
        // Alcance: dos niveles, que es el tope del modelo.
        let subtareasReasignadas = 0;
        if (cascadaResponsable && responsableId) {
            const { rowCount } = await pool.query(
                `UPDATE tarea SET responsable_id = $1
                  WHERE organizacion_id IS NOT DISTINCT FROM $3::uuid
                    AND responsable_id IS DISTINCT FROM $1
                    AND (parent_id = $2
                         OR parent_id IN (SELECT id FROM tarea WHERE parent_id = $2))`,
                [responsableId, id, org]);
            subtareasReasignadas = rowCount || 0;
        }

        // ------------------------------------------------------------------
        // MOVER UNA TAREA DE PROYECTO SE LLEVA SUS SUBTAREAS
        // ------------------------------------------------------------------
        // Esto SÍ es automático, al revés que la cascada del responsable, y la
        // diferencia importa:
        //
        //   · el responsable de cada subtarea PUEDE ser distinto a propósito —
        //     una madre con cada parte en manos distintas es normal— así que
        //     ahí se pregunta.
        //   · el proyecto NO: una subtarea de otro proyecto que su madre no
        //     significa nada. Al filtrar por proyecto aparecería la madre sin
        //     sus partes, o las partes sin su madre.
        //
        // `crearTarea` ya lo hace desde el principio: una subtarea nace en el
        // proyecto de su madre. Faltaba mantenerlo al MOVERLA.
        //
        // Alcance: dos niveles, que es el tope del modelo.
        let subtareasMovidas = 0;
        if (Object.hasOwn(req.body, 'proyectoId')) {
            const { rowCount } = await pool.query(
                `UPDATE tarea SET proyecto_id = $1::uuid
                  WHERE organizacion_id IS NOT DISTINCT FROM $3::uuid
                    AND proyecto_id IS DISTINCT FROM $1::uuid
                    AND (parent_id = $2
                         OR parent_id IN (SELECT id FROM tarea WHERE parent_id = $2))`,
                [proyectoId || null, id, org]);
            subtareasMovidas = rowCount || 0;
        }

        const actualizada = await tareaCompleta(id);
        // Quién cambió qué: es lo que permite volver atrás un cierre por error.
        await anotarCambios(req, antes, await fotoTarea(id, org), { porque: cerrarHijas ? 'cerró también sus subtareas' : null });
        // Solo se avisa si el responsable CAMBIÓ. Si no, cada vez que alguien
        // corrige una fecha le llegaría un aviso a la misma persona.
        if (responsableId && responsableId !== antes?.responsable_id) {
            await notificar({
                para: responsableId, actor: req.user, tipo: 'tarea_asignada',
                titulo: `${req.user?.nombre || 'Alguien'} te pasó: ${actualizada.titulo}`,
                // Con cascada el aviso lo dice: no es una tarea, es un paquete.
                descripcion: subtareasReasignadas
                    ? `Con sus ${subtareasReasignadas} subtareas`
                    : (actualizada.proyectoNombre ? `En el proyecto ${actualizada.proyectoNombre}` : null),
                prioridad: actualizada.prioridad || null,
                entidad: 'tarea', entidadId: id,
            });
        }

        // AVISO AL CAMBIAR DE ESTADO · 01-12-2026
        // Tarea «DECIDIR · Avisar por correo cuando una tarea cambia de estado»
        // (decidido por Felipe/PM, 30-11). Solo al PASAR a «en revisión» o
        // «completada», que es cuando hay algo para validar o se cerró. Le llega
        // al creador y al responsable, nunca a quien hizo el cambio, y no a los
        // colaboradores (sería ruido). Va en el resumen de correo, no al
        // instante; la campana sí avisa en el momento.
        if (estadoValido && estadoValido !== antes.estado && ['en_revision', 'completada'].includes(estadoValido)) {
            const actorId = req.user?.usuarioId || null;
            const destinos = [...new Set([antes.creado_por, actualizada.responsableId || antes.responsable_id].filter(Boolean))]
                .filter((u) => String(u) !== String(actorId));
            const revision = estadoValido === 'en_revision';
            for (const para of destinos) {
                await notificar({
                    para, actor: req.user, tipo: revision ? 'tarea_en_revision' : 'tarea_completada',
                    titulo: `${req.user?.nombre || 'Alguien'} ${revision ? 'dejó para revisar' : 'completó'}: ${actualizada.titulo}`,
                    descripcion: actualizada.proyectoNombre ? `En el proyecto ${actualizada.proyectoNombre}` : null,
                    entidad: 'tarea', entidadId: id,
                });
            }
        }

        return res.json({ success: true, tarea: actualizada, subtareasReasignadas, subtareasMovidas });
    } catch (error) {
        // Igual que al crear: un id válido que ya no existe es un dato malo del
        // pedido, no una falla del servidor. Se dice cuál.
        if (error.code === '23503') {
            const campo = /proyecto/.test(error.detail || '') ? 'proyecto'
                        : /persona/.test(error.detail || '')  ? 'cliente'
                        : /empresa/.test(error.detail || '')  ? 'empresa'
                        : /usuario|responsable/.test(error.detail || '') ? 'responsable'
                        : 'dato relacionado';
            return res.status(400).json({ success: false, message: `El ${campo} indicado ya no existe.` });
        }
        console.error('❌ Error actualizando tarea:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo actualizar la tarea.' });
    }
};

// ------------------------------------------------------------
// ARCHIVAR / DESARCHIVAR UNA TAREA · RF-TA-17
// ------------------------------------------------------------
// Archivar NO es borrar y no es un estado: es sacar la tarea de la vista
// conservando todo —estado, comentarios, archivos, subtareas—. Al desarchivar
// vuelve exactamente como estaba, porque el estado nunca se tocó.
//
// Las subtareas siguen a su tarea principal: archivar el padre y dejar los
// hijos sueltos dejaría huérfanos flotando en la lista.
//
// BAJA POR TODA LA RAMA, NO POR UN NIVEL. Esto decía `id = $1 OR parent_id = $1`,
// que alcanza a la madre y a sus hijas pero NO a las nietas. Y el tope real son
// tres niveles, no dos (§19.5: 61 nietos vivos), así que el caso existe.
//
// No era un detalle cosmético: `arbolDelProyecto` empuja a `raices` todo nodo
// cuyo padre no esté en el árbol. Una nieta que se quedaba sin archivar no
// desaparecía de la pantalla — TREPABA al primer nivel y se mostraba como si
// fuera una tarea principal del proyecto.
//
// Al 11-09-2026 había 0 casos en la base: nadie había archivado todavía una
// madre con nietas. Se arregló antes de que ocurriera, no después.
// ------------------------------------------------------------
export const archivarTarea = async (req, res) => {
    try {
        const { id } = req.params;
        const org = req.user?.organizacionId || null;
        const archivar = req.body?.archivar !== false;   // por defecto, archiva

        const { rows } = await pool.query(
            `WITH RECURSIVE rama AS (
                SELECT t.id FROM tarea t
                 WHERE t.id = $1
                   AND t.organizacion_id IS NOT DISTINCT FROM $4::uuid
                UNION ALL
                SELECT h.id FROM tarea h JOIN rama r ON h.parent_id = r.id
             )
             UPDATE tarea
                SET archivada_at  = CASE WHEN $2::boolean THEN NOW() ELSE NULL END,
                    archivada_por = CASE WHEN $2::boolean THEN $3::uuid ELSE NULL END
              WHERE id IN (SELECT id FROM rama)
                AND organizacion_id IS NOT DISTINCT FROM $4::uuid
              RETURNING id, parent_id`,
            [id, archivar, req.user?.usuarioId || null, org]
        );
        if (rows.length === 0) return res.status(404).json({ success: false, message: 'Tarea no encontrada.' });

        const subtareas = rows.filter(r => r.parent_id).length;
        await registrar(req, {
            modulo: 'tareas',
            accion: archivar ? 'archivar' : 'desarchivar',
            entidad: 'tarea', entidadId: id,
            descripcion: `${archivar ? 'Archivó' : 'Desarchivó'} una tarea${subtareas ? ` y sus ${subtareas} subtareas` : ''}`,
        });

        return res.json({ success: true, archivada: archivar, subtareas, tarea: await tareaCompleta(id) });
    } catch (error) {
        console.error('❌ Error archivando tarea:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo archivar la tarea.' });
    }
};

// BORRAR UNA TAREA · solo quien la creó, quien la tiene asignada, o un admin.
//
// Antes esto solo comprobaba la ORGANIZACIÓN: cualquiera podía borrar la tarea
// de cualquier otro con solo mandar su id —incluidas las PRIVADAS, que esa misma
// persona no puede ni ver en pantalla—. Y no es un borrado cualquiera: por el
// ON DELETE CASCADE de `parent_id`, borrar una madre se lleva todas sus
// subtareas, con sus comentarios y sus adjuntos. Sin vuelta atrás.
//
// Se pide una de tres cosas, que es el mismo criterio del resto del módulo:
// haberla creado, ser su responsable, o ser Administrador.
export const eliminarTarea = async (req, res) => {
    try {
        const { id } = req.params;
        const org = req.user?.organizacionId || null;
        const uid = req.user?.usuarioId || null;
        const esAdmin = req.user?.rol === 'Administrador';

        // Se mira antes de borrar para poder distinguir «no existe» de «no te
        // corresponde». Un 404 cuando la tarea sí existe deja a la persona
        // pensando que se borró sola.
        const { rows: previa } = await pool.query(
            `SELECT creado_por, responsable_id, titulo,
                    (SELECT COUNT(*)::int FROM tarea st WHERE st.parent_id = tarea.id) AS subtareas
               FROM tarea
              WHERE id = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid`,
            [id, org]);
        if (previa.length === 0) {
            return res.status(404).json({ success: false, message: 'Tarea no encontrada.' });
        }

        const t = previa[0];
        const puede = esAdmin || t.creado_por === uid || t.responsable_id === uid;
        if (!puede) {
            return res.status(403).json({
                success: false,
                message: 'Solo puedes eliminar tareas que creaste o que tienes asignadas.',
            });
        }

        const r = await pool.query(
            `DELETE FROM tarea WHERE id = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid RETURNING id`,
            [id, org]);
        if (r.rows.length === 0) return res.status(404).json({ success: false, message: 'Tarea no encontrada.' });

        // Queda en la bitácora, con las subtareas que se llevó por delante: es
        // irreversible y conviene poder responder «quién borró esto».
        await registrar(req, {
            modulo: 'tareas', accion: 'eliminar', entidad: 'tarea', entidadId: id,
            descripcion: `Eliminó «${t.titulo}»${t.subtareas ? ` y sus ${t.subtareas} subtareas` : ''}`,
        });
        return res.json({ success: true });
    } catch (error) {
        console.error('❌ Error eliminando tarea:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo eliminar la tarea.' });
    }
};

// Limpiar (borrar definitivamente) las tareas ya completadas.
// Respeta el alcance: un usuario normal solo borra las suyas; el admin puede
// borrar las del equipo o solo las suyas con ?scope=mias.
// BORRADO EN LOTE · el botón «Limpiar todas» del widget de tareas del dashboard.
//
// Esto borraba MUCHÍSIMO más de lo que el usuario creía estar borrando.
// Medido el 01-09-2026: un administrador en modo «Equipo» apretaba el botón y
// se llevaba las 216 tareas completadas de la organización entera —con 356
// comentarios y 15 adjuntos detrás, por CASCADE—, incluidas las 100 que
// pertenecen a proyectos del módulo de Tickets y que nada tienen que ver con
// este widget. El aviso de confirmación decía «¿Eliminar N tareas?» con el
// número de las que se veían en pantalla, así que ni siquiera avisaba bien.
// Es irreversible: la tabla no guarda historial.
//
// 23-12-2026: ya no borra, ARCHIVA. Seguía siendo un solo clic para perder
// tareas con sus comentarios y archivos, sin vuelta atrás. Archivadas salen de
// la vista igual, y se recuperan desde Tickets › Archivadas.
//
// Ahora el lote respeta las mismas tres reglas que el borrado de una sola tarea
// (ver eliminarTarea):
//   · Solo lo que uno creó o tiene asignado. Ni el admin arrasa con lo ajeno:
//     si quiere borrar la tarea de otro, la borra una por una y a conciencia.
//   · Nunca una tarea MADRE, porque el CASCADE se llevaría a sus hijas —incluso
//     las que siguen abiertas—. Se saltan y se informa cuántas.
//   · Nunca las archivadas: archivar es lo contrario de borrar.
export const eliminarTareasCompletadas = async (req, res) => {
    try {
        const org = req.user?.organizacionId || null;
        const uid = req.user?.usuarioId || null;
        if (!uid) return res.status(401).json({ success: false, message: 'Sesión no válida.' });

        const r = await pool.query(
            `UPDATE tarea t SET archivada_at = now(), archivada_por = $2
              WHERE t.organizacion_id IS NOT DISTINCT FROM $1::uuid
                AND t.estado = 'completada'
                AND t.archivada_at IS NULL
                AND (t.creado_por = $2 OR t.responsable_id = $2)
                AND NOT EXISTS (SELECT 1 FROM tarea h WHERE h.parent_id = t.id)
              RETURNING id, titulo`, [org, uid]);

        // Lo que quedó fuera por tener subtareas: se dice, no se esconde.
        const { rows: [pend] } = await pool.query(
            `SELECT COUNT(*)::int AS n FROM tarea t
              WHERE t.organizacion_id IS NOT DISTINCT FROM $1::uuid
                AND t.estado = 'completada' AND t.archivada_at IS NULL
                AND (t.creado_por = $2 OR t.responsable_id = $2)
                AND EXISTS (SELECT 1 FROM tarea h WHERE h.parent_id = t.id)`, [org, uid]);

        if (r.rows.length) {
            await registrar(req, {
                modulo: 'tareas', accion: 'archivar', entidad: 'tarea',
                descripcion: `Archivó en lote ${r.rows.length} tarea(s) completada(s) desde el dashboard.`,
                detalle: { titulos: r.rows.map(x => x.titulo).slice(0, 50) },
            });
        }
        return res.json({
            success: true,
            archivadas: r.rows.length,
            conSubtareas: pend?.n || 0,
        });
    } catch (error) {
        console.error('❌ Error limpiando tareas completadas:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudieron limpiar las tareas.' });
    }
};

// ============================================================
// NOTIFICACIONES · la campana del encabezado
// ============================================================
// ----------------------------------------------------------------------------
// CANAL DE AVISOS EN VIVO
// ----------------------------------------------------------------------------
// Deja la conexión abierta. Desde acá no se responde nada más: cada aviso se
// escribe cuando ocurre, desde `notificar()`. Ver utils/avisosEnVivo.js.
export const canalDeAvisos = (req, res) => {
    const uid = req.user?.usuarioId;
    if (!uid) return res.status(401).end();
    abrirCanal(uid, req, res);
    // Sin return de respuesta: la petición queda viva a propósito.
};

// ============================================================
// QUIÉN ESTÁ CONECTADO
// ------------------------------------------------------------
// SOLO DE TU ORGANIZACIÓN. Es la misma regla que rige todo el sistema y acá
// importa más que en otros lados: esto expone hábitos de trabajo —a qué hora
// entra cada quien, cuánto lleva conectado—, y eso no puede cruzar la frontera
// entre despachos. Si mañana hay clientes de otra organización en la misma
// base, no tienen por qué verse entre ellos ni verte a ti.
//
// El filtro va por `organizacion_id` y NO se acepta por parámetro: se toma de
// la sesión. Un id de organización que llega por la URL es un id que alguien
// puede cambiar.
//
// «CONECTADO» ES UNA VENTANA, NO UN INTERRUPTOR.
// Nadie manda un aviso al cerrar el navegador: la mayoría cierra la pestaña y
// ya. Así que se mira la última señal de vida (`last_seen_at`, que el
// middleware refresca como mucho una vez por minuto):
//
//   · en línea   — dio señales hace menos de 5 minutos
//   · inactivo   — entre 5 y 30 minutos: sigue con sesión, pero no está mirando
//   · (fuera)    — más de 30 minutos: no se muestra
//
// UNA FILA POR PERSONA, NO POR SESIÓN. Alguien con el sistema abierto en el
// computador y en el teléfono tiene dos sesiones vivas y es una sola persona;
// listarlo dos veces haría creer que hay más gente trabajando de la que hay.
const MIN_EN_LINEA = 5;
const MIN_INACTIVO = 30;

export const quienEstaConectado = async (req, res) => {
    try {
        const org = req.user?.organizacionId || null;
        const yo = req.user?.usuarioId || null;

        const { rows } = await pool.query(
            `SELECT u.id, u.nombre, u.rol::text AS rol,
                    MAX(s.last_seen_at) AS visto,
                    COUNT(*)::int AS sesiones
               FROM sessions s
               JOIN usuario u ON u.id = s.usuario_id
              WHERE s.expires_at > NOW()
                AND u.activo = true
                AND u.organizacion_id IS NOT DISTINCT FROM $1::uuid
                AND s.last_seen_at > NOW() - INTERVAL '${MIN_INACTIVO} minutes'
              GROUP BY u.id, u.nombre, u.rol
              ORDER BY MAX(s.last_seen_at) DESC`, [org]);

        const ahora = Date.now();
        const conectados = rows.map(r => {
            const minutos = Math.max(0, Math.round((ahora - new Date(r.visto).getTime()) / 60000));
            return {
                id: r.id,
                nombre: r.nombre,
                rol: r.rol,
                estado: minutos < MIN_EN_LINEA ? 'en_linea' : 'inactivo',
                minutos,
                // Para que la pantalla pueda decir «tú» en vez de repetir tu nombre.
                soyYo: r.id === yo,
                // Solo informativo: dos sesiones = dos dispositivos abiertos.
                sesiones: r.sesiones,
            };
        });

        return res.json({
            success: true,
            conectados,
            enLinea: conectados.filter(c => c.estado === 'en_linea').length,
            umbrales: { enLinea: MIN_EN_LINEA, inactivo: MIN_INACTIVO },
        });
    } catch (error) {
        console.error('❌ Error listando conectados:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo saber quién está conectado.' });
    }
};

export const listarNotificaciones = async (req, res) => {
    try {
        const uid = req.user?.usuarioId;
        if (!uid) return res.json({ success: true, notificaciones: [], pendientes: 0, total: 0, hayMas: false });

        // Paginación. Antes traía 30 y punto: quien tenía 289 avisos sin leer
        // no podía llegar a los otros 259 de ninguna forma, y el contador
        // quedaba clavado en «9+» para siempre.
        const soloPendientes = req.query.pendientes === '1';
        // Los mismos topes que aplica `misNotificaciones`: si acá quedaran sin
        // acotar, `hayMas` se calcularía con un desplazamiento distinto del que
        // de verdad se usó (?desde=-50 decía «hay más» para siempre).
        const limite = Math.min(Math.max(parseInt(req.query.limite, 10) || 30, 1), 100);
        const desplazamiento = Math.max(parseInt(req.query.desde, 10) || 0, 0);

        const [lista, pendientes, total] = await Promise.all([
            misNotificaciones(uid, { soloPendientes, limite, desplazamiento }),
            contarPendientes(uid),
            contarNotificaciones(uid, { soloPendientes }),
        ]);
        return res.json({
            success: true,
            pendientes,
            // Cuántas hay en total con el filtro puesto, y si quedan más abajo.
            // Sin esto la pantalla no sabe si dibujar «ver más» o no.
            total,
            hayMas: desplazamiento + lista.length < total,
            notificaciones: lista.map(n => ({
                id: n.id, tipo: n.tipo, titulo: n.titulo, descripcion: n.descripcion,
                entidad: n.entidad, entidadId: n.entidad_id, actor: n.actor_nombre,
                prioridad: n.prioridad || null,
                leida: !!n.leida_at, fecha: n.created_at,
            })),
        });
    } catch (error) {
        console.error('❌ Error listando notificaciones:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudieron cargar los avisos.' });
    }
};

// Los «hay que contabilizar» sin leer de quien pregunta (10-12-2026). Aparte de
// la lista de la campana porque esa trae los últimos 30, y un aviso de ayer
// puede quedar enterrado bajo los de tareas. Ver utils/avisoContabilizar.js.
export const avisosContabilizar = async (req, res) => {
    try {
        const uid = req.user?.usuarioId;
        if (!uid) return res.json({ success: true, avisos: [] });
        // `?id=` trae ESE aviso aunque ya esté leído: la campana lo marca al
        // hacer clic, justo antes de pedir sus datos.
        const id = /^[0-9a-f-]{36}$/i.test(String(req.query.id || '')) ? req.query.id : null;
        const { rows } = await pool.query(
            `SELECT n.id, n.titulo, n.descripcion, n.entidad_id AS empresa_id, n.created_at,
                    e.razon_social, e.es_principal
               FROM notificacion n
               LEFT JOIN empresa e ON e.id = n.entidad_id
              WHERE n.usuario_id = $1 AND n.tipo = 'contabilizar_sii'
                AND (CASE WHEN $2::uuid IS NULL THEN n.leida_at IS NULL ELSE n.id = $2::uuid END)
              ORDER BY n.created_at DESC
              LIMIT 50`, [uid, id]);
        return res.json({
            success: true,
            avisos: rows.map(r => ({
                id: r.id, titulo: r.titulo, descripcion: r.descripcion, empresaId: r.empresa_id,
                razonSocial: r.razon_social, esPrincipal: r.es_principal === true, fecha: r.created_at,
            })),
        });
    } catch (error) {
        console.error('❌ Error leyendo avisos de contabilizar:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudieron leer los avisos.' });
    }
};

export const marcarNotificaciones = async (req, res) => {
    try {
        // Sin id se marcan todas: es el "marcar todo como leído" de la campana.
        const n = await marcarLeidas(req.user?.usuarioId, req.params.id || null);
        return res.json({ success: true, marcadas: n, pendientes: await contarPendientes(req.user?.usuarioId) });
    } catch (error) {
        console.error('❌ Error marcando notificaciones:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo marcar.' });
    }
};

// ============================================================
// INICIO DEL MÓDULO · el resumen del día
// ------------------------------------------------------------
// Es la pantalla que más se va a abrir, así que la regla es no hacerla cara:
//
//   · Los seis conteos salen de UNA consulta con COUNT(*) FILTER, no de seis
//     viajes a la base. Con seis, la pantalla tarda seis veces más y encima
//     puede mostrar números de momentos distintos.
//   · Las listas salen de OTRA consulta, una sola, que marca cada tarea con el
//     grupo al que pertenece en vez de repetir la consulta por grupo.
//
// Son dos viajes en total, y van en paralelo.
// ============================================================
const DIAS_PROXIMAS = 7;   // qué se considera "próxima a vencer"
const DIAS_RECIENTES = 7;  // cuánto dura algo en "finalizadas recientemente"
const TOPE_LISTA = 8;      // por grupo; la pantalla es un resumen, no un listado

// ATRASADA se compara por DÍA, no por instante. Con `vence_at < NOW()`, una
// tarea que vence hoy a las 09:00 pasaba a contarse como atrasada a las 09:01 y
// aparecía a la vez en "Atrasadas" y en "Vencen hoy": el mismo trabajo sumado
// dos veces, y la sensación de ir atrasado apenas empieza el día.
// Con el corte por día los dos grupos quedan separados: hoy es hoy, atrasado es
// de ayer para atrás.
const ATRASADA = `(t.vence_at AT TIME ZONE 'America/Santiago')::date < (now() AT TIME ZONE 'America/Santiago')::date`;

// Y su contraparte: lo que vence HOY. Existía como contador desde el principio
// —la tarjeta "Vencen hoy"— pero no como lista: las tareas de hoy caían dentro
// de "Próximas a vencer", mezcladas con las de los otros seis días. La tarjeta
// decía "3" y no había dónde ver cuáles eran esas tres.
//
// Se separa con el MISMO corte por día que ATRASADA, así que los tres grupos
// —atrasada / hoy / próxima— son excluyentes y ninguna tarea se cuenta dos
// veces. Pedido en un comentario del 14-ago-2026 y cerrado sin hacerse.
const VENCE_HOY = `(t.vence_at AT TIME ZONE 'America/Santiago')::date = (now() AT TIME ZONE 'America/Santiago')::date`;

export const resumenInicio = async (req, res) => {
    try {
        const org = req.user?.organizacionId || null;
        const uid = req.user?.usuarioId || null;
        const ambito = ambitoPedido(req);
        if (ambito === 'equipo' && !esAdmin(req)) {
            return res.status(403).json({ success: false, message: 'La vista de equipo es solo para administradores.' });
        }

        // Los parámetros se arman según el ámbito, no con posiciones fijas. En
        // "equipo" no se filtra por usuario, así que ese parámetro NO se manda:
        // si se mandara sin aparecer en el SQL, Postgres no puede deducir su
        // tipo y la consulta falla entera con "could not determine data type".
        const params = [org];
        let alcance = '';
        if (ambito !== 'equipo') {
            params.push(uid);
            alcance = ` AND ${condicionAmbito(ambito, params.length)}`;
        }
        params.push(ESTADOS_ACTIVOS);
        const activa = `t.estado = ANY($${params.length})`;

        // LAS SUBTAREAS TAMBIÉN SON TRABAJO · 23-12-2026
        // Inicio miraba solo tareas madre. De las 107 atrasadas de Víctor, 98
        // eran subtareas: la portada le decía 9. `subtareas=1` las suma, y es lo
        // que pide la pantalla; sin él responde como siempre.
        const conHijas = req.query.subtareas === '1';
        // La empresa de arriba manda acá igual que en la lista.
        if (req.query.empresaId && ES_UUID.test(String(req.query.empresaId))) {
            alcance += ` AND t.empresa_id = $${params.push(req.query.empresaId)}`;
        }
        const nivel = conHijas ? '' : 'AND t.parent_id IS NULL';

        const base = `FROM tarea t
                      WHERE t.organizacion_id IS NOT DISTINCT FROM $1::uuid
                        AND t.archivada_at IS NULL
                        ${nivel} ${alcance}`;

        // MIS ÚLTIMOS TICKETS CREADOS.
        //
        // Lo que uno abrió, no lo que le tocó. Son dos preguntas distintas y el
        // resumen solo respondía la segunda: quien reporta un problema y lo
        // asigna a otro perdía de vista su propio ticket en cuanto lo creaba.
        //
        // Va aparte de las otras listas a propósito: aquellas salen de una sola
        // consulta porque comparten el mismo filtro de vencimiento, y esta no
        // tiene nada que ver con vencer — se ordena por cuándo se creó y no
        // excluye lo ya cerrado, porque «lo que abrí ayer y ya está listo» es
        // justamente lo que uno quiere ver.
        const mios = uid
            ? pool.query(
                `SELECT t.*, u.nombre AS responsable_nombre,
                        pr.nombre AS proyecto_nombre, pr.color AS proyecto_color,
                        NULL AS persona_nombre,
                        ${CONTADORES_HIJAS},
                        0 AS comentarios, '[]'::json AS colaboradores
                   FROM tarea t
                   LEFT JOIN usuario u ON u.id = t.responsable_id
                   LEFT JOIN proyecto pr ON pr.id = t.proyecto_id
                  WHERE t.organizacion_id IS NOT DISTINCT FROM $1::uuid
                    AND t.archivada_at IS NULL
                    AND t.creado_por = $2
                    AND ($3::uuid IS NULL OR t.empresa_id = $3::uuid)
                  ORDER BY t.created_at DESC
                  LIMIT ${TOPE_LISTA}`, [org, uid, ES_UUID.test(String(req.query.empresaId || '')) ? req.query.empresaId : null])
            : Promise.resolve({ rows: [] });

        const [conteos, listas, ultimosMios] = await Promise.all([
            pool.query(
                `SELECT
                    COUNT(*) FILTER (WHERE ${activa})::int AS activas,
                    COUNT(*) FILTER (WHERE ${activa} AND ${ATRASADA})::int AS vencidas,
                    COUNT(*) FILTER (WHERE ${activa} AND (t.vence_at AT TIME ZONE 'America/Santiago')::date = (now() AT TIME ZONE 'America/Santiago')::date)::int AS vencen_hoy,
                    -- «Próximas» empieza MAÑANA. Con >= hoy la tarjeta sumaba
                    -- también las de hoy, que ya cuenta «Vencen hoy»: las dos
                    -- tarjetas contaban la misma tarea y la lista de abajo
                    -- (que sí las separa) mostraba menos de lo que decía la
                    -- tarjeta.
                    COUNT(*) FILTER (WHERE ${activa} AND (t.vence_at AT TIME ZONE 'America/Santiago')::date > (now() AT TIME ZONE 'America/Santiago')::date
                        AND (t.vence_at AT TIME ZONE 'America/Santiago')::date <= (now() AT TIME ZONE 'America/Santiago')::date + ${DIAS_PROXIMAS})::int AS proximas,
                    COUNT(*) FILTER (WHERE t.estado = 'completada'
                        AND t.completed_at >= NOW() - INTERVAL '${DIAS_RECIENTES} days')::int AS recientes,
                    COUNT(*) FILTER (WHERE ${activa} AND t.prioridad = 'critica')::int AS criticas,
                    -- Para ordenar la casa: lo que nadie está mirando.
                    COUNT(*) FILTER (WHERE ${condicionFoco('quietas')})::int AS quietas,
                    COUNT(*) FILTER (WHERE ${condicionFoco('sin_fecha')})::int AS sin_fecha,
                    COUNT(*) FILTER (WHERE ${condicionFoco('sin_responsable')})::int AS sin_responsable,
                    COUNT(*) FILTER (WHERE ${condicionFoco('madre_cerrada')})::int AS madre_cerrada
                 ${base}`, params),

            // Un solo viaje para las tres listas. `grupo` decide dónde se dibuja
            // cada una; el ORDER las deja listas para pintar sin reordenar.
            pool.query(
                `SELECT * FROM (
                    SELECT t.*, u.nombre AS responsable_nombre,
                           pr.nombre AS proyecto_nombre, pr.color AS proyecto_color,
                           (SELECT m.titulo FROM tarea m WHERE m.id = t.parent_id) AS padre_titulo,
                           NULL AS persona_nombre, 0 AS subtareas_total, 0 AS subtareas_hechas,
                           0 AS comentarios, '[]'::json AS colaboradores,
                           CASE
                             WHEN t.estado = 'completada' THEN 'reciente'
                             WHEN ${ATRASADA} THEN 'vencida'
                             WHEN ${VENCE_HOY} THEN 'hoy'
                             ELSE 'proxima'
                           END AS grupo,
                           ROW_NUMBER() OVER (
                             PARTITION BY CASE
                               WHEN t.estado = 'completada' THEN 'reciente'
                               WHEN ${ATRASADA} THEN 'vencida'
                               WHEN ${VENCE_HOY} THEN 'hoy'
                               ELSE 'proxima' END
                             ORDER BY
                               CASE WHEN t.estado = 'completada' THEN t.completed_at END DESC,
                               t.vence_at ASC,
                               -- Desempate estable. Acá importa más que en la
                               -- lista general: este ROW_NUMBER se recorta con
                               -- un tope más abajo, así que un empate no solo
                               -- cambia el orden — decide QUÉ tarea entra en el
                               -- resumen del día y cuál no aparece. Sin esto,
                               -- dos tareas que vencen el mismo día se turnan
                               -- el último cupo entre una carga y la siguiente.
                               t.created_at DESC,
                               t.id
                           ) AS n
                    FROM tarea t
                    LEFT JOIN usuario u ON u.id = t.responsable_id
                    LEFT JOIN proyecto pr ON pr.id = t.proyecto_id
                    WHERE t.organizacion_id IS NOT DISTINCT FROM $1::uuid
                      AND t.archivada_at IS NULL
                      ${nivel} ${alcance}
                      AND (
                        -- Por DÍA, igual que ATRASADA y VENCE_HOY. Comparando
                        -- el instante (NOW mas 7 dias) el ultimo dia
                        -- entraba a medias: una tarea que vence el día 7 a las
                        -- 18:00 quedaba fuera si uno miraba la pantalla a las
                        -- 09:00, aunque el contador de arriba —que sí corta por
                        -- día— la estuviera contando. La tarjeta decía un
                        -- número y la lista mostraba otro.
                        (${activa} AND t.vence_at IS NOT NULL
                         AND (t.vence_at AT TIME ZONE 'America/Santiago')::date <= (now() AT TIME ZONE 'America/Santiago')::date + ${DIAS_PROXIMAS})
                        OR (t.estado = 'completada'
                            AND t.completed_at >= NOW() - INTERVAL '${DIAS_RECIENTES} days')
                      )
                 ) q WHERE q.n <= ${TOPE_LISTA}`, params),
            mios,
        ]);

        const porGrupo = (g) => listas.rows.filter(r => r.grupo === g).map(mapTarea);

        return res.json({
            success: true,
            resumen: { ...conteos.rows[0], diasProximas: DIAS_PROXIMAS, diasRecientes: DIAS_RECIENTES },
            vencidas: porGrupo('vencida'),
            hoy: porGrupo('hoy'),
            misUltimos: (ultimosMios.rows || []).map(mapTarea),
            proximas: porGrupo('proxima'),
            recientes: porGrupo('reciente'),
        });
    } catch (error) {
        console.error('❌ Error en el resumen de inicio:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo cargar el resumen.' });
    }
};

// ------------------------------------------------------------
// MÉTRICAS DEL DASHBOARD
//   ventas del mes (cobrado), meta mensual, avance %, tasa de conversión,
//   conteos de prospectos/activos y de tareas.
// ------------------------------------------------------------
// Rango [desde, hasta] del filtro de período (hoy/semana/mes/año/personalizado).
//
// TODO EN HORA DE CHILE · 02-10-2026
// Antes `setHours(0)` y `new Date(año, mes, 1)` cortaban en la zona del
// SERVIDOR, que en Railway es UTC: «hoy» empezaba a las 20:00 o 21:00 del día
// anterior en Chile y «este mes» incluía lo cobrado la última noche del mes
// pasado. Y un `desde` que no era fecha hacía `toISOString()` lanzar un
// RangeError: la pantalla entera del dashboard respondía 500.
const rangoPeriodo = (periodo, desde, hasta) => {
    const fin = new Date();
    const hoy = hoyChile();                       // AAAA-MM-DD en Chile
    const dia = (v) => {                          // acepta 'AAAA-MM-DD' o un instante
        if (!v) return null;
        if (esFechaValida(String(v))) return instanteChile(String(v));
        const d = new Date(v);
        return Number.isNaN(d.getTime()) ? null : d;
    };
    let ini;
    switch (periodo) {
        case 'hoy': ini = instanteChile(hoy); break;
        case 'semana': ini = new Date(fin.getTime() - 7 * 86400000); break;
        case 'anio': ini = instanteChile(`${hoy.slice(0, 4)}-01-01`); break;
        case 'custom': {
            ini = dia(desde) || instanteChile(`${hoy.slice(0, 7)}-01`);
            // Un `hasta` de solo día incluye ese día completo, no solo su medianoche.
            let h = fin;
            if (hasta && esFechaValida(String(hasta))) h = new Date(instanteChile(sumarDias(String(hasta), 1)).getTime() - 1);
            else if (dia(hasta)) h = dia(hasta);
            return { desde: ini.toISOString(), hasta: h.toISOString(), label: 'personalizado' };
        }
        default: ini = instanteChile(`${hoy.slice(0, 7)}-01`); // mes
    }
    return { desde: ini.toISOString(), hasta: fin.toISOString(), label: periodo || 'mes' };
};

export const metricasDashboard = async (req, res) => {
    try {
        const org = req.user?.organizacionId || null;
        const uid = req.user?.usuarioId || null;
        // Un usuario normal siempre ve solo lo suyo. El admin puede alternar
        // entre su cartera ("mias") y la del equipo (RF-008).
        const soloMias = !esAdmin(req) || req.query.scope === 'mias';
        const { periodo = 'mes', desde: qDesde, hasta: qHasta } = req.query;
        // Con tope: «sin contacto en 99999999 días» no es una pregunta, y un
        // número así revienta el `::interval` de la consulta.
        const seguimientoDias = Math.min(Math.max(1, parseInt(req.query.seguimientoDias, 10) || 15), 3650);
        const { desde, hasta, label } = rangoPeriodo(periodo, qDesde, qHasta);

        // Fragmentos de alcance (cartera propia salvo admin en modo equipo).
        const pScope = soloMias ? ' AND (p.creado_por = $2 OR p.ejecutivo_id = $2) ' : '';
        // «Mías» significa lo mismo acá que en la lista de tareas: lo que tengo
        // encima como responsable o como colaborador (ver condicionAmbito).
        //
        // Antes este KPI contaba `responsable_id OR creado_por` mientras la lista
        // de al lado pedía ámbito 'mias' —responsable o colaborador—. Como el
        // administrador creó casi todo al importar, el número de arriba salía
        // enorme y la lista mostraba una fracción: la pantalla decía «165 tareas
        // pendientes» sobre una lista de 48. Dos criterios para la misma palabra.
        const tScope = soloMias
            ? ` AND (responsable_id = $2 OR EXISTS (
                    SELECT 1 FROM tarea_colaborador tc
                     WHERE tc.tarea_id = tarea.id AND tc.usuario_id = $2)) `
            : '';
        const pParams = soloMias ? [org, uid] : [org];

        const [
            cobrosRes, serieRes, metaRes, convRes, nuevosRes,
            tareasRes, reunionesRes, pipelineRes, seguimientoRes, actividadRes, rankingRes
        ] = await Promise.all([
            // Indicadores de dinero (nivel firma / organización). RF-001, RF-007, RF-013
            pool.query(
                `SELECT
                    -- Recaudado DENTRO DEL PERÍODO elegido (hoy/semana/mes/año/rango):
                    -- lo pagado con fecha de pago en [desde, hasta]. Es la métrica que
                    -- responde al filtro de arriba.
                    COALESCE(SUM(COALESCE(monto_facturado,monto_esperado)) FILTER (WHERE estado='PAGADA' AND fecha_pago >= $2::timestamptz AND fecha_pago <= $3::timestamptz),0)::float AS ventas_periodo,
                    -- Recaudado del MES en curso: se usa para el avance contra la meta
                    -- mensual, que siempre es mensual.
                    --
                    -- SE MIDE POR FECHA DE PAGO, NO POR PERÍODO DEL COBRO.
                    --
                    -- Antes agrupaba por el PERÍODO del cobro —el mes al que
                    -- corresponde el servicio— y eso no es lo que entra en caja:
                    -- el cobro de julio se
                    -- paga en agosto. En agosto-2026 el dashboard mostraba $616.214
                    -- cuando en caja habían entrado $4.671.956: siete veces y media
                    -- menos. Y era peor el día 1 de cada mes: como todavía no existe
                    -- ningún cobro con el período nuevo, el KPI marcaba $0 y la barra
                    -- de meta 0% —y seguía en 0% todo el mes, porque los pagos de
                    -- septiembre se registran contra el período de agosto—.
                    --
                    -- Con fecha de pago el número parte en 0 el día 1 y sube con cada
                    -- pago que se registra, que es como se sigue una meta mensual de
                    -- recaudación. Decisión de Felipe, 01-09-2026.
                    COALESCE(SUM(COALESCE(monto_facturado,monto_esperado)) FILTER (WHERE date_trunc('month',fecha_pago AT TIME ZONE 'America/Santiago')=date_trunc('month',(now() AT TIME ZONE 'America/Santiago')::date) AND estado='PAGADA'),0)::float AS ventas_mes,
                    -- Por cobrar: acá SÍ manda el período, porque es lo que está
                    -- emitido o por emitir del mes corriente y todavía nadie pagó.
                    COALESCE(SUM(monto_esperado) FILTER (WHERE date_trunc('month',periodo)=date_trunc('month',(now() AT TIME ZONE 'America/Santiago')::date) AND estado IN ('POR_EMITIR','PENDIENTE_PAGO')),0)::float AS ingresos_esperados,
                    COUNT(*) FILTER (WHERE estado='PENDIENTE_PAGO')::int AS facturas_pendientes,
                    COUNT(*) FILTER (WHERE estado='PENDIENTE_PAGO' AND fecha_vencimiento < (now() AT TIME ZONE 'America/Santiago')::date)::int AS cobros_vencidos,
                    COALESCE(SUM(COALESCE(monto_facturado,monto_esperado)) FILTER (WHERE (fecha_pago AT TIME ZONE 'America/Santiago')::date = (now() AT TIME ZONE 'America/Santiago')::date AND estado='PAGADA'),0)::float AS cobrado_hoy
                 FROM cobro_mensual WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid`, [org, desde, hasta]),
            pool.query(
                // Recaudación de los últimos 6 meses. Agrupa por FECHA DE PAGO por lo
                // mismo que `ventas_mes`: agrupado por período, cada barra quedaba
                // corrida un mes respecto de la plata que efectivamente entró, y la
                // última siempre aparecía hundida porque a ese período todavía le
                // faltaba casi toda la cobranza.
                // El mes del pago es el de CHILE: la sesión de Postgres está en
                // UTC y un pago marcado el 30 a las 22 h caía en el mes siguiente.
                `SELECT to_char(date_trunc('month',fecha_pago AT TIME ZONE 'America/Santiago'),'YYYY-MM') AS mes,
                        COALESCE(SUM(COALESCE(monto_facturado,monto_esperado)),0)::float AS recaudado
                 FROM cobro_mensual
                 WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid
                   AND estado='PAGADA' AND fecha_pago IS NOT NULL
                   AND (fecha_pago AT TIME ZONE 'America/Santiago') >= (date_trunc('month',(now() AT TIME ZONE 'America/Santiago')::date) - INTERVAL '5 months')
                 GROUP BY 1 ORDER BY 1`, [org]),
            pool.query(`SELECT meta_mensual FROM crm_config WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid`, [org]),
            // Conteos de personas + clientes activos (empresas). RF-001, RF-013
            //
            // «GANADO» SE MIDE IGUAL EN TODA LA PANTALLA.
            //
            // La conversión contaba solo `estado='activo'` y el embudo contaba
            // además a los marcados «Ganado» en el estado comercial. Con eso el
            // dashboard se contradecía a sí mismo el 01-09-2026: el embudo decía
            // «Ganados: 2» (Daniel y Eduardo, marcados Ganado pero todavía con
            // estado 'prospecto' porque nadie los convirtió a cliente) mientras la
            // tarjeta de arriba decía «0 de 130» y el ranking del equipo, cero
            // ganados para los tres. Tres widgets contando lo mismo con tres
            // criterios distintos: el usuario no sabe a cuál creerle.
            //
            // Ahora los tres usan la misma definición, la del embudo: ganado es
            // quien ya es cliente O quien está marcado como ganado en su ficha.
            pool.query(
                `SELECT
                    COUNT(*) FILTER (WHERE p.estado='prospecto')::int AS prospectos,
                    COUNT(*) FILTER (WHERE p.estado='activo' OR p.estado_comercial ILIKE '%ganad%')::int AS activos,
                    COUNT(*) FILTER (WHERE p.estado='inactivo')::int AS inactivos,
                    COUNT(*)::int AS total,
                    -- Clientes activos = los que la LISTA del CRM muestra como
                    -- activos. Desde el 04-09-2026 estar fuera de la planilla ya
                    -- no esconde la ficha, así que tampoco puede descontar del
                    -- número: si no, el panel diría 99 y la lista mostraría 102.
                    --
                    -- OJO: esto NO es lo mismo que «a quién se le factura». El
                    -- cobro del mes sigue exigiendo en_cartera IS NOT FALSE
                    -- (ver SQL_EMPRESA_FACTURABLE en cobros.controllers.js), a
                    -- propósito: sacar a alguien de la planilla es justamente
                    -- dejar de cobrarle. Son dos preguntas distintas y desde
                    -- ahora pueden dar números distintos.
                    (SELECT COUNT(*)::int FROM empresa e WHERE e.activo AND e.organizacion_id IS NOT DISTINCT FROM $1::uuid) AS clientes_activos
                 FROM persona p WHERE p.activo AND p.organizacion_id IS NOT DISTINCT FROM $1::uuid ${pScope}`, pParams),
            // Prospectos nuevos en el período. RF-013
            pool.query(
                `SELECT COUNT(*)::int AS n FROM persona p
                 WHERE p.activo AND p.organizacion_id IS NOT DISTINCT FROM $1::uuid ${pScope}
                   AND p.created_at >= $${soloMias ? 3 : 2}::timestamptz AND p.created_at <= $${soloMias ? 4 : 3}::timestamptz`,
                soloMias ? [org, uid, desde, hasta] : [org, desde, hasta]),
            // Tareas: pendientes, vencidas, completadas en el período. RF-003/004/017
            // "Pendiente" acá significa "sin terminar", no el estado literal: con
            // los estados nuevos, una tarea en proceso o en revisión seguía sin
            // contarse en ningún lado y el tablero mostraba menos trabajo del real.
            // Las archivadas no cuentan: se archivan justamente para sacarlas.
            //
            // Las reuniones YA NO se cuentan acá: se contaban buscando tareas con
            // `tipo='reunion'`, y esas tareas no existen —las 447 son de tipo
            // 'tarea'—, así que «Reuniones hoy» y «Reuniones realizadas» marcaban
            // cero siempre. Las reuniones de verdad viven en la tabla `reunion`,
            // que ahora se consulta aparte (ver reunionesRes).
            // «Completadas» se acota al período elegido por los DOS extremos. Antes
            // solo tenía el límite de abajo, así que en un rango personalizado
            // contaba también todo lo cerrado después del «hasta».
            pool.query(
                `SELECT
                    COUNT(*) FILTER (WHERE estado = ANY($${soloMias ? 5 : 4}))::int AS pendientes,
                    COUNT(*) FILTER (WHERE estado = ANY($${soloMias ? 5 : 4}) AND vence_at < NOW())::int AS vencidas,
                    COUNT(*) FILTER (WHERE estado='completada'
                                       AND completed_at >= $${soloMias ? 3 : 2}::timestamptz
                                       AND completed_at <= $${soloMias ? 4 : 3}::timestamptz)::int AS completadas,
                    COUNT(*) FILTER (WHERE estado = ANY($${soloMias ? 5 : 4}) AND (vence_at AT TIME ZONE 'America/Santiago')::date = (now() AT TIME ZONE 'America/Santiago')::date)::int AS vencen_hoy
                 FROM tarea
                 WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid AND archivada_at IS NULL ${tScope}`,
                soloMias ? [org, uid, desde, hasta, ESTADOS_ACTIVOS] : [org, desde, hasta, ESTADOS_ACTIVOS]),
            // Reuniones DE VERDAD, desde la tabla `reunion`. RF-004/017
            //
            // El dashboard las contaba sobre `tarea` con `tipo='reunion'` y esas
            // tareas nunca existieron, así que los dos widgets marcaban cero.
            // Acá se lee la tabla del módulo de Reuniones, con el mismo criterio de
            // visibilidad que usa ese módulo: se ven las que uno creó o en las que
            // participa. El admin en modo «Equipo» ve todas las de la organización.
            //
            // «Hoy» son las agendadas o en curso de la fecha de hoy —una reunión
            // cancelada no es una reunión de hoy—, y «realizadas» son las que
            // terminaron dentro del período elegido arriba.
            pool.query(
                `SELECT
                    COUNT(*) FILTER (WHERE r.estado IN ('agendada','en_curso')
                                       AND (r.inicia_at AT TIME ZONE 'America/Santiago')::date = (now() AT TIME ZONE 'America/Santiago')::date)::int AS hoy,
                    COUNT(*) FILTER (WHERE r.estado='terminada'
                                       AND r.terminada_at >= $2::timestamptz
                                       AND r.terminada_at <= $3::timestamptz)::int AS realizadas
                 FROM reunion r
                 WHERE r.organizacion_id IS NOT DISTINCT FROM $1::uuid
                 ${soloMias ? `AND (r.creado_por = $4 OR EXISTS (
                        SELECT 1 FROM reunion_participante rp
                         WHERE rp.reunion_id = r.id AND rp.usuario_id = $4))` : ''}`,
                soloMias ? [org, desde, hasta, uid] : [org, desde, hasta]),
            // Pipeline comercial (embudo). RF-014
            //
            // CADA PERSONA CAE EN UNA SOLA ETAPA, Y NINGUNA SE PIERDE.
            //
            // Antes eran seis COUNT independientes con condiciones que se pisaban
            // entre sí: un prospecto perdido se contaba en «Perdidos» y además en
            // «Prospectos» (porque tenía el estado comercial vacío), y en cambio
            // «En pausa» no calzaba con ningún patrón y desaparecía del embudo.
            // Medido el 01-09-2026: las barras sumaban 132 sobre 133 personas, con
            // una contada dos veces. Un embudo cuyas barras no suman el total no
            // sirve para decidir nada.
            //
            // Ahora se clasifica UNA vez con un CASE en cascada —gana la primera
            // condición que calza, de abajo hacia arriba del embudo— y se cuenta esa
            // etiqueta. Lo que no calce con nada cae en «otros», que se muestra
            // aparte en vez de esconderse.
            pool.query(
                `WITH etapas AS (
                    SELECT CASE
                        WHEN p.estado='perdido' OR p.estado_comercial ILIKE '%perdid%' THEN 'perdidos'
                        WHEN p.estado='activo'  OR p.estado_comercial ILIKE '%ganad%'  THEN 'ganados'
                        WHEN p.estado_comercial ILIKE '%negoci%' OR p.estado_comercial ILIKE '%pens%'
                          OR p.estado_comercial ILIKE '%reuni%'                        THEN 'negociaciones'
                        WHEN p.estado_comercial ILIKE '%cotiz%' OR p.estado_comercial ILIKE '%propuesta%' THEN 'cotizaciones'
                        WHEN p.estado_comercial ILIKE '%contact%' OR p.estado_comercial ILIKE '%esperando%' THEN 'contactados'
                        WHEN p.estado='prospecto' AND (p.estado_comercial IS NULL OR p.estado_comercial=''
                          OR p.estado_comercial ILIKE '%nuevo%')                        THEN 'prospectos'
                        ELSE 'otros' END AS etapa
                    FROM persona p WHERE p.activo AND p.organizacion_id IS NOT DISTINCT FROM $1::uuid ${pScope}
                 )
                 SELECT
                    COUNT(*) FILTER (WHERE etapa='prospectos')::int    AS prospectos,
                    COUNT(*) FILTER (WHERE etapa='contactados')::int   AS contactados,
                    COUNT(*) FILTER (WHERE etapa='cotizaciones')::int  AS cotizaciones,
                    COUNT(*) FILTER (WHERE etapa='negociaciones')::int AS negociaciones,
                    COUNT(*) FILTER (WHERE etapa='ganados')::int       AS ganados,
                    COUNT(*) FILTER (WHERE etapa='perdidos')::int      AS perdidos,
                    COUNT(*) FILTER (WHERE etapa='otros')::int         AS otros
                 FROM etapas`, pParams),
            // Seguimiento comercial: prospectos sin contacto en N días. RF-015
            pool.query(
                `SELECT COUNT(*)::int AS n FROM persona p
                 WHERE p.activo AND p.estado='prospecto' AND p.organizacion_id IS NOT DISTINCT FROM $1::uuid ${pScope}
                   AND (p.fecha_ultimo_contacto IS NULL OR p.fecha_ultimo_contacto < NOW() - ($${soloMias ? 3 : 2} || ' days')::interval)`,
                soloMias ? [org, uid, seguimientoDias] : [org, seguimientoDias]),
            // Actividad reciente (feed unificado). RF-010
            //
            // Las reuniones salen de su propia tabla. Antes se intentaban sacar de
            // `tarea` con `tipo='reunion'` —que no existe—, así que ninguna reunión
            // aparecía nunca en el feed.
            pool.query(
                `(SELECT 'prospecto_nuevo' AS tipo, COALESCE(NULLIF(TRIM(nombre||' '||COALESCE(apellidos,'')),''),'(sin nombre)') AS titulo, created_at AS fecha
                  FROM persona WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid ORDER BY created_at DESC LIMIT 8)
                 UNION ALL
                 -- Las tareas PRIVADAS no salen en el feed salvo para quien
                 -- está metido en ellas (o un administrador). Antes el feed
                 -- de la organización mostraba sus títulos a todo el equipo,
                 -- que es justo lo que «privada» promete evitar.
                 (SELECT 'tarea_creada', t.titulo, t.created_at
                  FROM tarea t WHERE t.organizacion_id IS NOT DISTINCT FROM $1::uuid
                    AND (t.visibilidad <> 'privada' OR $3::boolean OR ${visibleDirecto('t', 2)})
                  ORDER BY t.created_at DESC LIMIT 8)
                 UNION ALL
                 (SELECT 'reunion_creada', titulo, created_at
                  FROM reunion WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid ORDER BY created_at DESC LIMIT 8)
                 UNION ALL
                 (SELECT 'tarea_completada', t.titulo, t.completed_at
                  FROM tarea t WHERE t.organizacion_id IS NOT DISTINCT FROM $1::uuid AND t.estado='completada' AND t.completed_at IS NOT NULL
                    AND (t.visibilidad <> 'privada' OR $3::boolean OR ${visibleDirecto('t', 2)})
                  ORDER BY t.completed_at DESC LIMIT 8)
                 UNION ALL
                 (SELECT 'cobro_registrado', e.razon_social, cm.fecha_pago
                  FROM cobro_mensual cm JOIN empresa e ON e.id=cm.empresa_id
                  WHERE cm.organizacion_id IS NOT DISTINCT FROM $1::uuid AND cm.estado='PAGADA' AND cm.fecha_pago IS NOT NULL ORDER BY cm.fecha_pago DESC LIMIT 8)
                 ORDER BY fecha DESC NULLS LAST LIMIT 12`, [org, uid, esAdmin(req)]),
            // Ranking de vendedores (solo admin). RF-016
            esAdmin(req) ? pool.query(
                // «Ganados» con la misma definición que el embudo y la conversión
                // (ver el comentario de convRes): cliente activo o marcado como
                // ganado en la ficha. Antes solo miraba `estado='activo'` y el
                // ranking mostraba cero para todo el equipo aunque el embudo de al
                // lado dijera que había ganados.
                `SELECT u.nombre,
                        COUNT(p.id)::int AS prospectos,
                        COUNT(p.id) FILTER (WHERE p.estado='activo' OR p.estado_comercial ILIKE '%ganad%')::int AS ganados,
                        (SELECT COUNT(*)::int FROM tarea t WHERE t.responsable_id=u.id AND t.estado='completada'
                          AND t.completed_at >= date_trunc('month',(now() AT TIME ZONE 'America/Santiago')::date)) AS tareas_mes
                 FROM usuario u
                 LEFT JOIN persona p ON (p.creado_por=u.id OR p.ejecutivo_id=u.id) AND p.activo AND p.organizacion_id IS NOT DISTINCT FROM $1::uuid
                 WHERE u.activo AND u.organizacion_id IS NOT DISTINCT FROM $1::uuid
                 GROUP BY u.id, u.nombre
                 ORDER BY ganados DESC, prospectos DESC LIMIT 8`, [org])
                : Promise.resolve({ rows: [] }),
        ]);

        const money = cobrosRes.rows[0];
        const meta = Number(metaRes.rows[0]?.meta_mensual) || 0;
        const c = convRes.rows[0];
        const t = tareasRes.rows[0];
        const rn = reunionesRes.rows[0] || { hoy: 0, realizadas: 0 };
        const pl = pipelineRes.rows[0];
        const ventasMes = money.ventas_mes || 0;
        const tasaConversion = c.total > 0 ? Math.round((c.activos / c.total) * 100) : 0;

        return res.json({
            success: true,
            metricas: {
                periodo: label, desde, hasta,
                // RF-001
                ventasMes, ventasPeriodo: money.ventas_periodo || 0, metaMensual: meta,
                avance: meta > 0 ? Math.min(100, Math.round((ventasMes / meta) * 100)) : 0,
                tasaConversion,
                // conteos personas + RF-013
                prospectos: c.prospectos, activos: c.activos, inactivos: c.inactivos, totalPersonas: c.total,
                clientesActivos: c.clientes_activos,
                prospectosNuevos: nuevosRes.rows[0].n,
                facturasPendientes: money.facturas_pendientes,
                cobrosVencidos: money.cobros_vencidos,
                ingresosEsperados: money.ingresos_esperados,
                cobradoHoy: money.cobrado_hoy,
                // RF-003/004/017
                tareasPendientes: t.pendientes, tareasVencidas: t.vencidas,
                tareasCompletadas: t.completadas, vencenHoy: t.vencen_hoy,
                // Reuniones: de la tabla `reunion`, no de tareas disfrazadas.
                reunionesRealizadas: rn.realizadas, reunionesHoy: rn.hoy,
                // RF-007
                serieRecaudado: serieRes.rows.map(r => ({ mes: r.mes, recaudado: r.recaudado })),
                // RF-014
                // «Otros» solo aparece si de verdad hay gente ahí: son los que
                // quedaron con un estado comercial que no calza con ninguna etapa
                // («En pausa», por ejemplo). Se muestran en vez de esconderse, para
                // que las barras del embudo sumen el total de personas.
                pipeline: [
                    { etapa: 'Prospectos', n: pl.prospectos },
                    { etapa: 'Contactados', n: pl.contactados },
                    { etapa: 'Cotizaciones', n: pl.cotizaciones },
                    { etapa: 'Negociaciones', n: pl.negociaciones },
                    { etapa: 'Ganados', n: pl.ganados },
                    { etapa: 'Perdidos', n: pl.perdidos },
                    ...(pl.otros > 0 ? [{ etapa: 'Otros', n: pl.otros }] : []),
                ],
                // RF-015
                sinSeguimiento: seguimientoRes.rows[0].n, sinSeguimientoDias: seguimientoDias,
                // RF-016
                ranking: rankingRes.rows.map(r => ({
                    nombre: r.nombre, prospectos: r.prospectos, ganados: r.ganados,
                    conversion: r.prospectos > 0 ? Math.round((r.ganados / r.prospectos) * 100) : 0,
                    tareasMes: r.tareas_mes,
                })),
                // RF-010
                actividad: actividadRes.rows.map(a => ({ tipo: a.tipo, titulo: a.titulo, fecha: a.fecha })),
            }
        });
    } catch (error) {
        console.error('❌ Error métricas dashboard:', error.message);
        return res.status(500).json({ success: false, message: 'Error al calcular métricas.' });
    }
};

// Guardar la meta mensual (solo administradores).
export const guardarMeta = async (req, res) => {
    try {
        if (!esAdmin(req)) return res.status(403).json({ success: false, message: 'Solo el administrador puede fijar la meta.' });
        const meta = Number(req.body?.metaMensual);
        if (!Number.isFinite(meta) || meta < 0) return res.status(400).json({ success: false, message: 'Meta inválida.' });
        const org = req.user?.organizacionId || null;
        await pool.query(
            `INSERT INTO crm_config (organizacion_id, meta_mensual, updated_at)
             VALUES ($1,$2,NOW())
             ON CONFLICT (organizacion_id) DO UPDATE SET meta_mensual = EXCLUDED.meta_mensual, updated_at = NOW()`,
            [org, meta]
        );
        return res.json({ success: true, metaMensual: meta });
    } catch (error) {
        console.error('❌ Error guardando meta:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo guardar la meta.' });
    }
};

// ============================================================
// MÓDULO DE TAREAS · detalle, subtareas y comentarios
// ============================================================

// Verifica que la tarea sea de la organización del usuario.
// Se exporta porque las plantillas (plantillas.controllers.js) tienen que hacer
// el mismo corte de organización antes de copiar una tarea.
export const tareaEnOrg = async (id, org) => {
    const { rows } = await pool.query(`SELECT id FROM tarea WHERE id = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid`, [id, org]);
    return rows.length > 0;
};

// GET /crm/tareas/:id  → tarea + subtareas + comentarios
export const obtenerTarea = async (req, res) => {
    try {
        const { id } = req.params;
        const org = req.user?.organizacionId || null;
        if (!await tareaEnOrg(id, org)) return res.status(404).json({ success: false, message: 'Tarea no encontrada.' });

        const [tarea, historial, subRes, comRes, adjRes] = await Promise.all([
            tareaCompleta(id),
            historialDe(id, org),
            // Las subtareas llegan con los mismos datos que una tarea normal.
            // Antes venían con los contadores en cero fijo, así que en la lista
            // de subtareas no se veía quién responde, para cuándo, ni si esa
            // subtarea a su vez tenía subtareas o comentarios: había que abrir
            // una por una para enterarse.
            pool.query(
                `SELECT t.*, u.nombre AS responsable_nombre, NULL AS persona_nombre,
                        NULL AS proyecto_nombre, NULL AS proyecto_color,
                        -- Sin las archivadas ni las canceladas, igual que en la lista.
                        ${CONTADORES_HIJAS},
                        (SELECT COUNT(*)::int FROM tarea_comentario tc WHERE tc.tarea_id = t.id) AS comentarios,
                        (SELECT COUNT(*)::int FROM tarea_adjunto ta WHERE ta.tarea_id = t.id) AS adjuntos,
                        COALESCE((SELECT json_agg(json_build_object('id', cu.id, 'nombre', cu.nombre))
                                  FROM tarea_colaborador tcol JOIN usuario cu ON cu.id = tcol.usuario_id
                                  WHERE tcol.tarea_id = t.id), '[]') AS colaboradores
                 FROM tarea t LEFT JOIN usuario u ON u.id = t.responsable_id
                 WHERE t.parent_id = $1
                   -- Una subtarea PRIVADA no se hereda por ver la madre (ver
                   -- puedeVerTarea): solo la ven quienes están metidos en
                   -- ella, o un administrador. Antes la ficha de la madre la
                   -- listaba igual, con título y descripción.
                   AND (t.visibilidad <> 'privada' OR $3::boolean OR ${visibleDirecto('t', 2)})
                 ORDER BY t.estado = 'completada' ASC,
                          t.orden ASC NULLS LAST,
                          t.created_at ASC`, [id, req.user?.usuarioId || null, esAdmin(req)]),
            pool.query(
                `SELECT id, usuario_id, usuario_nombre, texto, created_at
                 FROM tarea_comentario WHERE tarea_id = $1 ORDER BY created_at ASC`, [id]),
            // Solo metadatos (nunca el binario en el listado).
            pool.query(
                `SELECT id, nombre, mime, tamano, usuario_nombre, created_at
                 FROM tarea_adjunto WHERE tarea_id = $1 ORDER BY created_at ASC`, [id]),
        ]);

        // En qué nivel está: 0 = tarea principal, 1 = subtarea, 2 = subtarea de
        // subtarea. La pantalla lo usa para dejar de ofrecer "nueva subtarea" en
        // el último nivel, en vez de dejar intentarlo y que el servidor lo
        // rechace después.
        let nivel = 0;
        if (tarea?.parentId) {
            const { rows: padre } = await pool.query(`SELECT parent_id FROM tarea WHERE id = $1`, [tarea.parentId]);
            nivel = padre[0]?.parent_id ? 2 : 1;
        }

        return res.json({
            success: true,
            tarea: tarea ? { ...tarea, nivel, puedeTenerSubtareas: nivel < 2 } : tarea,
            subtareas: subRes.rows.map(mapTarea),
            historial,
            comentarios: comRes.rows.map(c => ({
                id: c.id, usuarioId: c.usuario_id, autor: c.usuario_nombre || 'Sistema',
                texto: c.texto, fecha: c.created_at ? new Date(c.created_at).toLocaleString('es-CL') : '',
            })),
            adjuntos: adjRes.rows.map(a => ({
                id: a.id, nombre: a.nombre, mime: a.mime, tamano: a.tamano,
                autor: a.usuario_nombre || 'Sistema', fecha: a.created_at ? new Date(a.created_at).toLocaleString('es-CL') : '',
            })),
            // Los topes viajan desde acá para que la pantalla no los repita: si
            // se repitieran, el día que cambien quedaría avisando un número que
            // la base ya no acepta.
            limites: {
                ...LIMITES_ADJUNTO,
                usado: adjRes.rows.reduce((s, a) => s + Number(a.tamano || 0), 0),
            },
        });
    } catch (error) {
        console.error('❌ Error obteniendo tarea:', error.message);
        return res.status(500).json({ success: false, message: 'Error al obtener la tarea.' });
    }
};

// POST /crm/tareas/:id/comentarios
export const agregarComentario = async (req, res) => {
    try {
        const { id } = req.params;
        const { texto } = req.body;
        if (typeof texto !== 'string' || !texto.trim()) return res.status(400).json({ success: false, message: 'El comentario no puede estar vacío.' });
        // Sin tope, un texto pegado de varios megas viajaba entero a la base y
        // después a cada pantalla que abre la tarea, y al aviso de cada
        // involucrado. 10.000 caracteres son unas cuatro páginas.
        if (texto.trim().length > 10000) {
            return res.status(400).json({ success: false, message: 'El comentario es demasiado largo (máximo 10.000 caracteres).' });
        }
        if (!await tareaEnOrg(id, req.user?.organizacionId || null)) return res.status(404).json({ success: false, message: 'Tarea no encontrada.' });

        // GUARDA CONTRA EL COMENTARIO REPETIDO.
        //
        // La pantalla ya vacía el campo antes de enviar, pero eso solo cubre el
        // doble Enter en una pestaña. Con la red lenta un doble clic manda dos
        // veces igual, y dos pestañas abiertas no se enteran una de la otra.
        //
        // Consultar-y-después-insertar NO alcanza: si las dos peticiones llegan
        // a la vez, ambas consultan antes de que cualquiera inserte, ninguna ve
        // a la otra y quedan las dos. Hace falta que la segunda ESPERE a la
        // primera, y eso solo lo puede hacer la base.
        //
        // El candado es por (tarea + autor + texto), así que dos personas
        // comentando a la vez no se estorban, y la misma persona comentando otra
        // cosa tampoco. Se suelta solo al terminar la transacción.
        const cliente = await pool.connect();
        let c;
        try {
            await cliente.query('BEGIN');
            await cliente.query(
                `SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))`,
                [`${id}:${req.user?.usuarioId || ''}`, texto.trim()]
            );

            // Ya adentro del candado, esto sí es de fiar.
            const { rows: repe } = await cliente.query(
                `SELECT id, usuario_id, usuario_nombre, texto, created_at
                   FROM tarea_comentario
                  WHERE tarea_id = $1 AND usuario_id IS NOT DISTINCT FROM $2
                    AND texto = $3 AND created_at > NOW() - interval '10 seconds'
                  LIMIT 1`,
                [id, req.user?.usuarioId || null, texto.trim()]
            );
            if (repe.length) {
                await cliente.query('COMMIT');
                const y = repe[0];
                // No es un error: la persona quiso comentar y su comentario está.
                // Se devuelve el que ya existe, con 200.
                return res.json({
                    success: true, repetido: true,
                    comentario: {
                        id: y.id, usuarioId: y.usuario_id, autor: y.usuario_nombre || 'Sistema',
                        texto: y.texto, fecha: new Date(y.created_at).toLocaleString('es-CL'),
                    },
                });
            }

            const { rows } = await cliente.query(
                `INSERT INTO tarea_comentario (tarea_id, usuario_id, usuario_nombre, texto)
                 VALUES ($1,$2,$3,$4) RETURNING id, usuario_id, usuario_nombre, texto, created_at`,
                [id, req.user?.usuarioId || null, req.user?.nombre || null, texto.trim()]
            );
            await cliente.query('COMMIT');
            c = rows[0];
        } catch (err) {
            await cliente.query('ROLLBACK').catch(() => {});
            throw err;
        } finally {
            cliente.release();
        }

        // Avisar a los involucrados. Esto es lo que hace que un comentario sirva
        // para responderle a alguien y no sea una nota que nadie lee: era la
        // tarea «Mejorar respuesta real en dejar una tarea a otro usuario».
        const { rows: [t] } = await pool.query(
            `SELECT t.titulo, t.responsable_id, t.creado_por,
                    COALESCE((SELECT json_agg(tc.usuario_id) FROM tarea_colaborador tc WHERE tc.tarea_id = t.id), '[]') AS colaboradores
               FROM tarea t WHERE t.id = $1`, [id]);
        await notificarA(
            [t?.responsable_id, t?.creado_por, ...(t?.colaboradores || [])],
            {
                actor: req.user, tipo: 'tarea_comentada',
                titulo: `${req.user?.nombre || 'Alguien'} comentó en: ${t?.titulo || 'una tarea'}`,
                descripcion: texto.trim().slice(0, 140),
                entidad: 'tarea', entidadId: id,
            }
        );

        return res.status(201).json({ success: true, comentario: { id: c.id, usuarioId: c.usuario_id, autor: c.usuario_nombre || 'Sistema', texto: c.texto, fecha: new Date(c.created_at).toLocaleString('es-CL') } });
    } catch (error) {
        console.error('❌ Error agregando comentario:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo agregar el comentario.' });
    }
};

// DELETE /crm/comentarios/:comentarioId
export const eliminarComentario = async (req, res) => {
    try {
        const { comentarioId } = req.params;
        const org = req.user?.organizacionId || null;
        // EL COMENTARIO ES DE QUIEN LO ESCRIBIÓ · 02-10-2026
        // Bastaba con ser de la organización: cualquiera borraba lo que había
        // dicho otro, y los comentarios son el registro de quién dijo qué en
        // una tarea. Ahora lo borra su autor o un administrador; a los demás se
        // les dice por qué no, en vez de un 404 que haría creer que no existe.
        const { rows: [c] } = await pool.query(
            `SELECT tc.usuario_id FROM tarea_comentario tc JOIN tarea t ON t.id = tc.tarea_id
              WHERE tc.id = $1 AND t.organizacion_id IS NOT DISTINCT FROM $2::uuid`, [comentarioId, org]);
        if (!c) return res.status(404).json({ success: false, message: 'Comentario no encontrado.' });
        if (!esAdmin(req) && c.usuario_id !== (req.user?.usuarioId || null)) {
            return res.status(403).json({ success: false, message: 'Solo puedes eliminar tus propios comentarios.' });
        }
        await pool.query(`DELETE FROM tarea_comentario WHERE id = $1`, [comentarioId]);
        return res.json({ success: true });
    } catch (error) {
        console.error('❌ Error eliminando comentario:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo eliminar el comentario.' });
    }
};

// ============================================================
// ADJUNTOS de tarea (guardados como binario EN LA BASE)
// ============================================================
// ============================================================================
// LÍMITES DE ADJUNTOS · RNF-TA-03
// ----------------------------------------------------------------------------
// Los archivos se guardan DENTRO de la base (`tarea_adjunto.contenido`). Es
// cómodo —no hay que administrar almacenamiento aparte, y el respaldo de la
// base ya se los lleva— pero tiene un costo que se paga después: cada respaldo
// arrastra todos los archivos, y unos cientos de PDF empiezan a pesar en el
// tiempo de restauración y en la memoria del servidor.
//
// Por eso hay DOS topes, no uno:
//   · por archivo, para que nadie suba un video;
//   · por tarea, porque un tope por archivo no impide subir cien archivos.
//
// Un solo lugar donde cambiarlos: el frontend los recibe del servidor en vez de
// repetirlos, así no pueden quedar desalineados y mostrar un aviso que no
// corresponde con lo que la base acepta.
//
// ⚠️ MAX_ADJUNTO no puede subir sin subir también el límite de express.json en
// server.js: un archivo viaja en base64 y crece un tercio por el camino.
// Hoy: 7 MB de archivo ≈ 9,4 MB de JSON, contra un tope de 10 MB.
// ============================================================================
const MAX_ADJUNTO = 7 * 1024 * 1024;        // 7 MB por archivo
const MAX_POR_TAREA = 25 * 1024 * 1024;     // 25 MB sumando todos los de una tarea

export const LIMITES_ADJUNTO = { porArchivo: MAX_ADJUNTO, porTarea: MAX_POR_TAREA };

const enMegas = (bytes) => `${(bytes / 1024 / 1024).toFixed(bytes % (1024 * 1024) === 0 ? 0 : 1)} MB`;

// POST /crm/tareas/:id/adjuntos   body: { nombre, mime, dataBase64 }
export const subirAdjunto = async (req, res) => {
    try {
        const { id } = req.params;
        const { nombre, mime, dataBase64 } = req.body;
        // Un nombre o un tipo que no son texto reventaban en `.trim()` / `.slice()`
        // con un 500. Se exige texto y se responde qué falta.
        if (typeof nombre !== 'string' || !nombre.trim() || typeof dataBase64 !== 'string' || !dataBase64) {
            return res.status(400).json({ success: false, message: 'Falta el archivo.' });
        }
        if (mime !== undefined && mime !== null && typeof mime !== 'string') {
            return res.status(400).json({ success: false, message: 'El tipo de archivo no es válido.' });
        }
        if (!await tareaEnOrg(id, req.user?.organizacionId || null)) return res.status(404).json({ success: false, message: 'Tarea no encontrada.' });

        // Acepta "data:...;base64,XXXX" o el base64 pelado.
        const base64 = String(dataBase64).includes(',') ? String(dataBase64).split(',').pop() : dataBase64;
        const buffer = Buffer.from(base64, 'base64');
        if (buffer.length === 0) return res.status(400).json({ success: false, message: 'Archivo vacío o inválido.' });

        if (buffer.length > MAX_ADJUNTO) {
            return res.status(413).json({
                success: false,
                message: `«${nombre}» pesa ${enMegas(buffer.length)} y el máximo por archivo es ${enMegas(MAX_ADJUNTO)}.`,
            });
        }

        // Tope acumulado: un límite por archivo no impide subir cien archivos.
        const { rows: [uso] } = await pool.query(
            `SELECT COALESCE(SUM(tamano),0)::bigint AS usado FROM tarea_adjunto WHERE tarea_id = $1`, [id]);
        const usado = Number(uso.usado);
        if (usado + buffer.length > MAX_POR_TAREA) {
            const libre = Math.max(0, MAX_POR_TAREA - usado);
            return res.status(413).json({
                success: false,
                message: libre === 0
                    ? `Esta tarea ya ocupa los ${enMegas(MAX_POR_TAREA)} disponibles. Elimina algún archivo antes de subir otro.`
                    : `No cabe: la tarea lleva ${enMegas(usado)} de ${enMegas(MAX_POR_TAREA)} y solo quedan ${enMegas(libre)} libres.`,
            });
        }

        const { rows } = await pool.query(
            `INSERT INTO tarea_adjunto (tarea_id, nombre, mime, tamano, contenido, subido_por, usuario_nombre)
             VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id, nombre, mime, tamano, usuario_nombre, created_at`,
            [id, String(nombre).slice(0, 255), (mime || 'application/octet-stream').slice(0, 120), buffer.length, buffer, req.user?.usuarioId || null, req.user?.nombre || null]
        );
        const a = rows[0];
        return res.status(201).json({ success: true, adjunto: { id: a.id, nombre: a.nombre, mime: a.mime, tamano: a.tamano, autor: a.usuario_nombre || 'Sistema', fecha: new Date(a.created_at).toLocaleString('es-CL') } });
    } catch (error) {
        console.error('❌ Error subiendo adjunto:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo subir el archivo.' });
    }
};

// GET /crm/adjuntos/:adjuntoId  → descarga el binario
export const descargarAdjunto = async (req, res) => {
    try {
        const { adjuntoId } = req.params;
        const org = req.user?.organizacionId || null;
        const { rows } = await pool.query(
            `SELECT a.tarea_id, a.nombre, a.mime, a.contenido
             FROM tarea_adjunto a JOIN tarea t ON t.id = a.tarea_id
             WHERE a.id = $1 AND t.organizacion_id IS NOT DISTINCT FROM $2::uuid`, [adjuntoId, org]);
        if (rows.length === 0) return res.status(404).json({ success: false, message: 'Archivo no encontrado.' });
        const a = rows[0];
        // El archivo es parte de la tarea: quien no puede ver la tarea no puede
        // bajar sus archivos. Antes bastaba el id del adjunto, también para los
        // de una tarea PRIVADA ajena. Mismo juicio que la ruta de la tarea.
        const corte = await juzgarPermisoTarea(req, a.tarea_id, 'ver');
        if (corte) return res.status(corte.estado).json({ success: false, message: corte.message });
        res.setHeader('Content-Type', a.mime || 'application/octet-stream');
        // NOMBRE CON TILDES Y ESPACIOS · 02-10-2026
        // `filename="${encodeURIComponent(...)}"` hacía que el navegador
        // guardara el archivo literalmente como «Informe%20a%C3%B1o.pdf»: dentro
        // de comillas no se decodifica. Lo correcto es `filename*` (RFC 5987),
        // con un `filename` en ASCII de respaldo para navegadores viejos.
        const ascii = String(a.nombre).normalize('NFD').replace(/[^\x20-\x7e]/g, '').replace(/["\\]/g, '_') || 'archivo';
        res.setHeader('Content-Disposition',
            `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(a.nombre)}`);
        res.setHeader('X-Content-Type-Options', 'nosniff');
        return res.send(a.contenido); // Buffer → binario
    } catch (error) {
        console.error('❌ Error descargando adjunto:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo descargar el archivo.' });
    }
};

// DELETE /crm/adjuntos/:adjuntoId
export const eliminarAdjunto = async (req, res) => {
    try {
        const { adjuntoId } = req.params;
        const org = req.user?.organizacionId || null;
        const { rows: [a] } = await pool.query(
            `SELECT a.tarea_id FROM tarea_adjunto a JOIN tarea t ON t.id = a.tarea_id
              WHERE a.id = $1 AND t.organizacion_id IS NOT DISTINCT FROM $2::uuid`, [adjuntoId, org]);
        if (!a) return res.status(404).json({ success: false, message: 'Archivo no encontrado.' });
        // Borrar un archivo es editar la tarea: el mismo permiso que subirlo.
        const corte = await juzgarPermisoTarea(req, a.tarea_id, 'editar');
        if (corte) return res.status(corte.estado).json({ success: false, message: corte.message });
        await pool.query(`DELETE FROM tarea_adjunto WHERE id = $1`, [adjuntoId]);
        return res.json({ success: true });
    } catch (error) {
        console.error('❌ Error eliminando adjunto:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo eliminar el archivo.' });
    }
};

// ============================================================
// PROYECTOS
// ============================================================
const ESTADOS_PROYECTO = ['activo', 'pausado', 'completado', 'archivado'];

// ---------------------------------------------------------------------------
// AVANCE DE UN PROYECTO · tres decisiones, todas discutibles, todas explícitas
//
//   1. Cuenta SOLO tareas principales (parent_id IS NULL). Si contara subtareas,
//      una tarea partida en diez pasos pesaría diez veces más que otra igual de
//      grande que nadie desglosó, y el porcentaje diría más sobre el estilo de
//      cada uno que sobre el proyecto.
//   2. 'en_revision' NO cuenta como terminada: está entregada, no aprobada.
//   3. Las archivadas y las canceladas salen del cálculo ENTERO — ni arriba ni
//      abajo de la división. Archivar algo no debería mover el porcentaje.
//
// El denominador vive en TAREAS_QUE_CUENTAN para que numerador y denominador no
// se puedan desincronizar por un cambio en uno solo.
// ---------------------------------------------------------------------------
const TAREAS_QUE_CUENTAN = `
    t.proyecto_id = pr.id
    AND t.parent_id IS NULL
    AND t.archivada_at IS NULL
    AND t.estado <> 'cancelada'`;

// ---------------------------------------------------------------------------
// INTEGRANTES DE UN PROYECTO · derivados, no mantenidos a mano
//
// La especificación pedía mostrar los integrantes. Se podría haber creado una
// tabla `proyecto_integrante`, pero sería un dato más que alguien tiene que
// acordarse de actualizar cada vez que entra o sale gente — y que en la
// práctica queda desactualizado a la semana.
//
// Acá salen de quienes REALMENTE participan: el responsable del proyecto, los
// responsables de sus tareas y sus colaboradores. Siempre está al día porque
// no hay nada que mantener. Incluye las subtareas: quien solo tiene una
// subtarea también es parte del proyecto.
// ---------------------------------------------------------------------------
// Los integrantes ahora son EXPLÍCITOS: salen de `proyecto_integrante`, no de
// quién aparece en las tareas.
//
// La versión anterior los deducía —un dato menos que mantener a mano— y era una
// buena idea mientras la lista fuera informativa. Dejó de serlo cuando el negocio
// decidió que la pertenencia al proyecto DECIDE QUIÉN VE QUÉ: un permiso no se
// puede deducir de un efecto secundario, porque entonces asignarle una tarea a
// alguien le daría acceso al proyecto entero sin que nadie lo decidiera.
const INTEGRANTES_DEL_PROYECTO = `
    COALESCE((
        SELECT json_agg(json_build_object('id', us.id, 'nombre', us.nombre, 'rol', pi.rol) ORDER BY us.nombre)
          FROM proyecto_integrante pi
          JOIN usuario us ON us.id = pi.usuario_id
         WHERE pi.proyecto_id = pr.id
    ), '[]')`;

export const listarProyectos = async (req, res) => {
    try {
        const org = req.user?.organizacionId || null;
        const uid = req.user?.usuarioId || null;
        const { rows } = await pool.query(
            `SELECT pr.*, u.nombre AS creador, r.nombre AS responsable_nombre,
                    (SELECT pi.rol FROM proyecto_integrante pi
                      WHERE pi.proyecto_id = pr.id AND pi.usuario_id = $2) AS mi_rol,
                    (SELECT COUNT(*)::int FROM tarea t WHERE ${TAREAS_QUE_CUENTAN}) AS tareas_total,
                    (SELECT COUNT(*)::int FROM tarea t WHERE ${TAREAS_QUE_CUENTAN} AND t.estado='completada') AS tareas_hechas,
                    (SELECT COUNT(*)::int FROM tarea t WHERE ${TAREAS_QUE_CUENTAN}
                       AND t.estado <> 'completada' AND t.vence_at < NOW()) AS tareas_atrasadas,
                    ${INTEGRANTES_DEL_PROYECTO} AS integrantes
             FROM proyecto pr
             LEFT JOIN usuario u ON u.id = pr.creado_por
             LEFT JOIN usuario r ON r.id = pr.responsable_id
             WHERE pr.organizacion_id IS NOT DISTINCT FROM $1::uuid
               -- Solo mis proyectos. Ser Administrador ya no alcanza: si nadie te
               -- agregó, no lo ves. Es lo que pidió la tarea SISTEMA DE TAREAS.
               AND EXISTS (SELECT 1 FROM proyecto_integrante pi
                            WHERE pi.proyecto_id = pr.id AND pi.usuario_id = $2)
             ORDER BY
                CASE pr.estado WHEN 'activo' THEN 0 WHEN 'pausado' THEN 1 WHEN 'completado' THEN 2 ELSE 3 END,
                pr.created_at DESC`, [org, uid]);
        return res.json({ success: true, proyectos: rows.map(mapProyecto) });
    } catch (error) {
        console.error('❌ Error listando proyectos:', error.message);
        return res.status(500).json({ success: false, message: 'Error al listar proyectos.' });
    }
};

const mapProyecto = (p) => ({
    id: p.id,
    nombre: p.nombre,
    descripcion: p.descripcion,
    color: p.color,
    estado: p.estado,
    creador: p.creador || null,
    responsableId: p.responsable_id || null,
    responsableNombre: p.responsable_nombre || null,
    fechaInicio: p.fecha_inicio,
    fechaTermino: p.fecha_termino,
    archivado: p.estado === 'archivado',
    archivadoAt: p.archivado_at,
    createdAt: p.created_at,
    updatedAt: p.updated_at,
    tareasTotal: p.tareas_total ?? 0,
    tareasHechas: p.tareas_hechas ?? 0,
    tareasPendientes: Math.max(0, (p.tareas_total ?? 0) - (p.tareas_hechas ?? 0)),
    tareasAtrasadas: p.tareas_atrasadas ?? 0,
    integrantes: p.integrantes || [],
    // Qué puedo hacer yo acá: solo el responsable reparte accesos.
    miRol: p.mi_rol || null,
    puedoAdministrar: p.mi_rol === 'responsable',
    avance: p.tareas_total > 0 ? Math.round((p.tareas_hechas / p.tareas_total) * 100) : 0,
});

// Relee un proyecto con sus contadores, para devolverlo ya armado.
const proyectoCompleto = async (id, usuarioId = null) => {
    const { rows } = await pool.query(
        `SELECT pr.*, u.nombre AS creador, r.nombre AS responsable_nombre,
                (SELECT pi.rol FROM proyecto_integrante pi
                  WHERE pi.proyecto_id = pr.id AND pi.usuario_id = $2) AS mi_rol,
                (SELECT COUNT(*)::int FROM tarea t WHERE ${TAREAS_QUE_CUENTAN}) AS tareas_total,
                (SELECT COUNT(*)::int FROM tarea t WHERE ${TAREAS_QUE_CUENTAN} AND t.estado='completada') AS tareas_hechas,
                (SELECT COUNT(*)::int FROM tarea t WHERE ${TAREAS_QUE_CUENTAN}
                   AND t.estado <> 'completada' AND t.vence_at < NOW()) AS tareas_atrasadas,
                ${INTEGRANTES_DEL_PROYECTO} AS integrantes
         FROM proyecto pr
         LEFT JOIN usuario u ON u.id = pr.creado_por
         LEFT JOIN usuario r ON r.id = pr.responsable_id
         WHERE pr.id = $1`, [id, usuarioId]);
    return rows[0] ? mapProyecto(rows[0]) : null;
};

// ---------------------------------------------------------------------------
// EL ÁRBOL DE UN PROYECTO · «desde el proyecto, ver todas sus tareas y subtareas»
//
// Lo que pidió Víctor en la reunión del 10-09-2026, y la mitad que faltaba de
// PROY-01: asignar una tarea a un proyecto ya se podía; verlas juntas no.
//
// POR QUÉ NO ES UN `WHERE proyecto_id = $1` Y LISTO
// Devolvería las 332 subtareas mezcladas con sus madres, en una lista plana
// donde no se ve qué cuelga de qué. El árbol se arma acá, en una consulta, y no
// con una llamada por cada madre: el proyecto más grande tiene 19 madres y 230
// subtareas, y eso serían 20 viajes a la base para pintar una pantalla.
//
// LAS TRES DECISIONES QUE ESTABAN BLOQUEANDO ESTO, RESUELTAS CON DATOS
// (medido sobre la base real el 11-09-2026, no discutido en una reunión)
//
//   1. ¿Mover una tarea se lleva sus subtareas? SÍ. Ya estaba hecho, y los
//      datos lo confirman: 0 subtareas tienen un proyecto distinto al de su
//      madre. La regla ya se cumple sola.
//
//   2. ¿Una tarea puede estar en un proyecto Y colgar de otra madre?
//      Sí, y NO es ambiguo: las 332 que están en los dos lados heredaron el
//      proyecto de su raíz — 332 coinciden, 0 discrepan. `proyecto_id` en una
//      subtarea no es una segunda pertenencia, es una copia de la de arriba.
//      Por eso el árbol cuelga de las RAÍCES del proyecto, no de todo lo que
//      tenga ese `proyecto_id`: si no, cada subtarea saldría dos veces.
//
//   3. ¿Y el tope de niveles? No es 2, es 3: `crearTarea` solo rechaza cuando
//      ya hay abuela. Hay 61 nietos vivos y 0 bisnietos, o sea que el candado
//      funciona y el tercer nivel se está usando a propósito
//      (MÓDULO > tema > tarea). El árbol devuelve los tres niveles.
//
// El proyecto NO tiene estado propio: es una carpeta. Un «F29» que agrupe los
// F29 de todos los clientes funciona; un «F29» que además esté completado o
// atrasado por su cuenta sería una tarea, y para eso ya existen las tareas.
// ---------------------------------------------------------------------------
export const arbolDelProyecto = async (req, res) => {
    try {
        const { id } = req.params;
        const org = req.user?.organizacionId || null;
        const uid = req.user?.usuarioId || null;

        // Mismo candado que `listarProyectos`: si nadie te agregó, no lo ves.
        // Ser Administrador no alcanza, y esto se comprueba ANTES de leer nada.
        const { rows: puedo } = await pool.query(
            `SELECT 1 FROM proyecto pr
              WHERE pr.id = $1
                AND pr.organizacion_id IS NOT DISTINCT FROM $2::uuid
                AND EXISTS (SELECT 1 FROM proyecto_integrante pi
                             WHERE pi.proyecto_id = pr.id AND pi.usuario_id = $3)`,
            [id, org, uid]);
        if (!puedo.length) {
            return res.status(404).json({ success: false, message: 'El proyecto no existe o no eres integrante.' });
        }

        const proyecto = await proyectoCompleto(id, uid);

        // Las raíces del proyecto y todo lo que cuelga de ellas, en un viaje.
        // Se baja por `parent_id` desde las raíces en vez de filtrar por
        // `proyecto_id` en todos los niveles: así una subtarea aparece una sola
        // vez, colgando de su madre, y no también suelta en la lista de arriba.
        const { rows } = await pool.query(
            // Las PRIVADAS se podan, con todo lo que cuelga de ellas, salvo para
            // quien está metido en ellas o un administrador. Ser integrante del
            // proyecto da acceso a lo que es «del proyecto», no a lo privado:
            // es la misma regla de `puedeVerTarea`, que la lista ya cumplía y
            // el árbol no. El tope de 3 en `nivel` corta un ciclo si alguna
            // vez se cuela uno, en vez de dejar la consulta girando.
            `WITH RECURSIVE arbol AS (
                SELECT t.id, t.parent_id, 0 AS nivel
                  FROM tarea t
                 WHERE t.proyecto_id = $1 AND t.parent_id IS NULL
                   AND t.archivada_at IS NULL
                   AND (t.visibilidad <> 'privada' OR $3::boolean OR ${visibleDirecto('t', 2)})
                UNION ALL
                SELECT h.id, h.parent_id, a.nivel + 1
                  FROM tarea h JOIN arbol a ON h.parent_id = a.id
                 WHERE h.archivada_at IS NULL AND a.nivel < 3
                   AND (h.visibilidad <> 'privada' OR $3::boolean OR ${visibleDirecto('h', 2)})
             )
             SELECT t.*, a.nivel,
                    r.nombre AS responsable_nombre,
                    e.razon_social AS empresa_nombre,
                    ${CONTADORES_HIJAS}
               FROM arbol a
               JOIN tarea t ON t.id = a.id
               LEFT JOIN usuario r ON r.id = t.responsable_id
               LEFT JOIN empresa e ON e.id = t.empresa_id
              ORDER BY a.nivel,
                       t.estado = 'completada' ASC,
                       t.orden ASC NULLS LAST,
                       t.created_at ASC`,
            [id, uid, esAdmin(req)]);

        // Se arma el árbol en memoria. Vienen ordenadas por nivel, así que
        // cuando llega una hija su madre ya está puesta.
        const porId = new Map();
        const raices = [];
        for (const fila of rows) {
            const nodo = { ...mapTarea(fila), nivel: fila.nivel, subtareas: [] };
            porId.set(nodo.id, nodo);
            if (fila.nivel === 0 || !porId.has(fila.parent_id)) raices.push(nodo);
            else porId.get(fila.parent_id).subtareas.push(nodo);
        }

        return res.json({
            success: true,
            proyecto,
            tareas: raices,
            // Cuenta TODO lo que cuelga, de los tres niveles. Es distinto de
            // `tareasTotal` del proyecto, que a propósito solo cuenta raíces
            // para que el porcentaje de avance no premie a quien desglosa más.
            totalConSubtareas: rows.length,
        });
    } catch (error) {
        console.error('❌ Error armando el árbol del proyecto:', error.message);
        return res.status(500).json({ success: false, message: 'Error al leer el proyecto.' });
    }
};

// Una fecha vacía del formulario llega como '' y no como null.
const fechaONull = (v) => (v && String(v).trim()) ? String(v).trim() : null;

export const crearProyecto = async (req, res) => {
    try {
        const { nombre, descripcion, color, responsableId, fechaInicio, fechaTermino, integrantes } = req.body;
        if (!nombre?.trim()) return res.status(400).json({ success: false, message: 'El nombre es obligatorio.' });

        const desde = fechaONull(fechaInicio), hasta = fechaONull(fechaTermino);
        if ((desde && !esFechaValida(desde.slice(0, 10))) || (hasta && !esFechaValida(hasta.slice(0, 10)))) {
            return res.status(400).json({ success: false, message: 'Una de las fechas no es válida.' });
        }
        if (desde && hasta && hasta < desde) {
            return res.status(400).json({ success: false, message: 'La fecha de término no puede ser anterior al inicio.' });
        }
        // El responsable y los integrantes tienen que ser de TU organización.
        // `agregarIntegrante` ya lo exigía; crear el proyecto con la lista
        // puesta era la puerta de atrás: se le daba acceso a alguien de otra
        // firma sin pasar por ese control.
        const ids = [...new Set([responsableId, ...(Array.isArray(integrantes) ? integrantes : [])].filter(Boolean))];
        if (ids.some(x => !ES_UUID.test(String(x)))) {
            return res.status(400).json({ success: false, message: 'Hay una persona con identificador inválido.' });
        }
        const ajena = await referenciasAjenas(req.user?.organizacionId || null, { colaboradores: ids });
        if (ajena) return res.status(400).json({ success: false, message: 'Hay una persona que no es de tu organización.' });

        const { rows } = await pool.query(
            `INSERT INTO proyecto (organizacion_id, nombre, descripcion, color, creado_por,
                                   responsable_id, fecha_inicio, fecha_termino)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
            [req.user?.organizacionId || null, nombre.trim(), descripcion?.trim() || null,
             color?.trim() || '#199b4d', req.user?.usuarioId || null,
             responsableId || req.user?.usuarioId || null, desde, hasta]
        );
        const proyectoId = rows[0].id;

        // Quien crea el proyecto queda dentro como responsable. Si no, crearía un
        // proyecto que no puede ver —el filtro de integrantes lo dejaría fuera de
        // su propia lista— y ya no habría forma de recuperarlo.
        const aInvitar = new Map();
        aInvitar.set(req.user?.usuarioId, 'responsable');
        if (responsableId) aInvitar.set(responsableId, 'responsable');
        for (const id of (Array.isArray(integrantes) ? integrantes : [])) {
            if (id && !aInvitar.has(id)) aInvitar.set(id, 'integrante');
        }
        for (const [usuarioId, rol] of aInvitar) {
            if (!usuarioId) continue;
            await pool.query(
                `INSERT INTO proyecto_integrante (proyecto_id, usuario_id, rol, agregado_por)
                 VALUES ($1,$2,$3,$4) ON CONFLICT (proyecto_id, usuario_id) DO NOTHING`,
                [proyectoId, usuarioId, rol, req.user?.usuarioId || null]
            );
        }

        return res.status(201).json({ success: true, proyecto: await proyectoCompleto(proyectoId, req.user?.usuarioId) });
    } catch (error) {
        // La base impide dos proyectos con el mismo nombre en una organización
        // (uq_proyecto_nombre_por_organizacion). Sin este mensaje, el segundo
        // intento salía como un error técnico incomprensible.
        if (error.code === '23505') {
            return res.status(409).json({
                success: false,
                message: `Ya existe un proyecto llamado «${req.body?.nombre?.trim()}». Ábrelo en vez de crear otro.`,
            });
        }
        console.error('❌ Error creando proyecto:', error.message);
        // Un id con forma válida que no existe (responsable, empresa, AFP…) chocaba
        // con la clave foránea y respondía 500 sin decir qué faltaba.
        if (error.code === '23503') {
          const msg = `Uno de los datos indicados no existe (${error.constraint || 'referencia'}).`;
          return res.status(400).json({ success: false, message: msg });
        }
        return res.status(500).json({ success: false, message: 'No se pudo crear el proyecto.' });
    }
};

export const actualizarProyecto = async (req, res) => {
    try {
        const { id } = req.params;
        const org = req.user?.organizacionId || null;
        const { nombre, descripcion, color, estado, responsableId, fechaInicio, fechaTermino } = req.body;

        // QUIÉN PUEDE TOCAR EL PROYECTO · 02-10-2026
        // Bastaba ser de la organización: alguien que ni siquiera ve el
        // proyecto (no es integrante) podía renombrarlo, archivarlo o cambiarle
        // el responsable mandando su id. Ahora hay que pertenecer a él, la misma
        // condición que para verlo.
        const miRol = await miRolEnProyecto(id, req.user?.usuarioId, org);
        if (!miRol) return res.status(404).json({ success: false, message: 'Proyecto no encontrado.' });

        // Las fechas necesitan poder BORRARSE, no solo cambiarse: por eso van con
        // una bandera de "vino en el body" en vez del COALESCE de los demás
        // campos, que nunca deja volver a null.
        const tocaInicio = Object.hasOwn(req.body, 'fechaInicio');
        const tocaTermino = Object.hasOwn(req.body, 'fechaTermino');
        // Y la descripción, por lo mismo: con COALESCE no se podía dejar en blanco.
        const tocaDescripcion = Object.hasOwn(req.body, 'descripcion');
        for (const f of [tocaInicio && fechaONull(fechaInicio), tocaTermino && fechaONull(fechaTermino)]) {
            if (f && !esFechaValida(String(f).slice(0, 10))) {
                return res.status(400).json({ success: false, message: 'Una de las fechas no es válida.' });
            }
        }
        if (responsableId) {
            if (!ES_UUID.test(String(responsableId))) {
                return res.status(400).json({ success: false, message: 'El responsable indicado no es válido.' });
            }
            const ajena = await referenciasAjenas(org, { responsableId });
            if (ajena) return res.status(400).json({ success: false, message: ajena });
        }

        const r = await pool.query(
            `UPDATE proyecto SET
                nombre         = COALESCE($2, nombre),
                descripcion    = CASE WHEN $12::boolean THEN $3 ELSE descripcion END,
                color          = COALESCE($4, color),
                estado         = COALESCE($5, estado),
                responsable_id = COALESCE($6, responsable_id),
                fecha_inicio   = CASE WHEN $7::boolean THEN $8::date  ELSE fecha_inicio  END,
                fecha_termino  = CASE WHEN $9::boolean THEN $10::date ELSE fecha_termino END,
                archivado_at   = CASE WHEN $5 = 'archivado' AND estado <> 'archivado' THEN NOW()
                                      WHEN $5 IS NOT NULL AND $5 <> 'archivado'       THEN NULL
                                      ELSE archivado_at END
             WHERE id = $1 AND organizacion_id IS NOT DISTINCT FROM $11::uuid RETURNING id`,
            [id, nombre?.trim() || null, descripcion?.trim() || null, color?.trim() || null,
             ESTADOS_PROYECTO.includes(estado) ? estado : null,
             responsableId || null,
             tocaInicio, tocaInicio ? fechaONull(fechaInicio) : null,
             tocaTermino, tocaTermino ? fechaONull(fechaTermino) : null,
             org, tocaDescripcion]
        );
        if (r.rows.length === 0) return res.status(404).json({ success: false, message: 'Proyecto no encontrado.' });
        // El responsable nuevo entra como responsable del proyecto. Sin esto
        // quedaba a cargo de un proyecto que no podía ver —el filtro de
        // integrantes lo dejaba fuera de su propia lista—.
        if (responsableId) {
            await pool.query(
                `INSERT INTO proyecto_integrante (proyecto_id, usuario_id, rol, agregado_por)
                 VALUES ($1,$2,'responsable',$3)
                 ON CONFLICT (proyecto_id, usuario_id) DO UPDATE SET rol = 'responsable'`,
                [id, responsableId, req.user?.usuarioId || null]);
        }
        return res.json({ success: true, proyecto: await proyectoCompleto(id, req.user?.usuarioId) });
    } catch (error) {
        // La restricción de fechas coherentes llega hasta acá si el cliente la saltó.
        if (error.constraint === 'proyecto_fechas_coherentes') {
            return res.status(400).json({ success: false, message: 'La fecha de término no puede ser anterior al inicio.' });
        }
        console.error('❌ Error actualizando proyecto:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo actualizar el proyecto.' });
    }
};

// ============================================================================
// INTEGRANTES DE UN PROYECTO
// ----------------------------------------------------------------------------
// Agregar a alguien a un proyecto le da acceso a todo lo que hay dentro, así que
// no lo puede hacer cualquiera: solo quien figura como `responsable` del
// proyecto. Un integrante común ve y trabaja, pero no reparte accesos.
// ============================================================================

/** Devuelve el rol del usuario en el proyecto, o null si no pertenece. */
const miRolEnProyecto = async (proyectoId, usuarioId, organizacionId) => {
    const { rows } = await pool.query(
        `SELECT pi.rol
           FROM proyecto_integrante pi
           JOIN proyecto pr ON pr.id = pi.proyecto_id
          WHERE pi.proyecto_id = $1 AND pi.usuario_id = $2
            AND pr.organizacion_id IS NOT DISTINCT FROM $3::uuid`,
        [proyectoId, usuarioId, organizacionId]
    );
    return rows[0]?.rol || null;
};

export const agregarIntegrante = async (req, res) => {
    try {
        const { id } = req.params;
        const { usuarioId, rol } = req.body;
        const org = req.user?.organizacionId || null;

        const miRol = await miRolEnProyecto(id, req.user?.usuarioId, org);
        if (!miRol) return res.status(404).json({ success: false, message: 'Proyecto no encontrado.' });
        if (miRol !== 'responsable') {
            return res.status(403).json({ success: false, message: 'Solo el responsable del proyecto puede agregar integrantes.' });
        }
        if (!usuarioId) return res.status(400).json({ success: false, message: 'Falta indicar a quién agregar.' });
        if (!ES_UUID.test(String(usuarioId))) return res.status(404).json({ success: false, message: 'Esa persona no pertenece a tu organización.' });

        // No se puede invitar a alguien de otra organización: sería una fuga por
        // la puerta de atrás, dándole acceso a datos de una firma que no es suya.
        const { rows: destino } = await pool.query(
            `SELECT nombre FROM usuario WHERE id = $1 AND activo
              AND organizacion_id IS NOT DISTINCT FROM $2::uuid`, [usuarioId, org]);
        if (!destino.length) {
            return res.status(404).json({ success: false, message: 'Esa persona no pertenece a tu organización.' });
        }

        // Volver a «agregar» como integrante a quien ya es responsable le BAJA el
        // rol (ON CONFLICT … SET rol). Si era el único responsable, el proyecto
        // quedaba huérfano: lo mismo que quitarIntegrante ya impide.
        if (rol !== 'responsable') {
            const { rows: [r] } = await pool.query(
                `SELECT COUNT(*) FILTER (WHERE rol = 'responsable')::int AS responsables,
                        BOOL_OR(usuario_id = $2 AND rol = 'responsable') AS es_responsable
                   FROM proyecto_integrante WHERE proyecto_id = $1`, [id, usuarioId]);
            if (r?.es_responsable && r.responsables <= 1) {
                return res.status(409).json({
                    success: false,
                    message: 'Es el único responsable del proyecto. Nombra a otro antes de cambiarle el rol.',
                });
            }
        }

        await pool.query(
            `INSERT INTO proyecto_integrante (proyecto_id, usuario_id, rol, agregado_por)
             VALUES ($1,$2,$3,$4)
             ON CONFLICT (proyecto_id, usuario_id) DO UPDATE SET rol = EXCLUDED.rol`,
            [id, usuarioId, rol === 'responsable' ? 'responsable' : 'integrante', req.user?.usuarioId || null]
        );

        await registrar(req, {
            modulo: 'tareas', accion: 'agregar_integrante',
            entidad: 'proyecto', entidadId: id,
            descripcion: `Agregó a ${destino[0].nombre} al proyecto`,
        });

        const { rows: [pr] } = await pool.query(`SELECT nombre FROM proyecto WHERE id = $1`, [id]);
        await notificar({
            para: usuarioId, actor: req.user, tipo: 'agregado_a_proyecto',
            titulo: `${req.user?.nombre || 'Alguien'} te agregó al proyecto ${pr?.nombre || ''}`.trim(),
            descripcion: 'Ya puedes ver sus tareas.',
            entidad: 'proyecto', entidadId: id,
        });

        return res.json({ success: true, proyecto: await proyectoCompleto(id, req.user?.usuarioId) });
    } catch (error) {
        console.error('❌ Error agregando integrante:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo agregar la persona.' });
    }
};

export const quitarIntegrante = async (req, res) => {
    try {
        const { id, usuarioId } = req.params;
        const org = req.user?.organizacionId || null;

        const miRol = await miRolEnProyecto(id, req.user?.usuarioId, org);
        if (!miRol) return res.status(404).json({ success: false, message: 'Proyecto no encontrado.' });
        if (miRol !== 'responsable' && req.user?.usuarioId !== usuarioId) {
            return res.status(403).json({ success: false, message: 'Solo el responsable puede quitar a otras personas.' });
        }

        // Un proyecto sin responsables queda huérfano: nadie puede volver a
        // administrarlo ni agregar gente, y no hay forma de arreglarlo desde la
        // pantalla. Se impide antes de que pase.
        const { rows: [conteo] } = await pool.query(
            `SELECT COUNT(*) FILTER (WHERE rol = 'responsable')::int responsables
               FROM proyecto_integrante WHERE proyecto_id = $1`, [id]);
        const { rows: [suyo] } = await pool.query(
            `SELECT rol FROM proyecto_integrante WHERE proyecto_id = $1 AND usuario_id = $2`, [id, usuarioId]);
        if (suyo?.rol === 'responsable' && conteo.responsables <= 1) {
            return res.status(409).json({
                success: false,
                message: 'Es el único responsable del proyecto. Nombra a otro antes de quitarlo.',
            });
        }

        const r = await pool.query(
            `DELETE FROM proyecto_integrante WHERE proyecto_id = $1 AND usuario_id = $2 RETURNING usuario_id`,
            [id, usuarioId]);
        if (!r.rows.length) return res.status(404).json({ success: false, message: 'Esa persona no está en el proyecto.' });

        await registrar(req, {
            modulo: 'tareas', accion: 'quitar_integrante',
            entidad: 'proyecto', entidadId: id,
            descripcion: 'Quitó a una persona del proyecto',
        });

        return res.json({ success: true, proyecto: await proyectoCompleto(id, req.user?.usuarioId) });
    } catch (error) {
        console.error('❌ Error quitando integrante:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo quitar la persona.' });
    }
};

export const eliminarProyecto = async (req, res) => {
    try {
        const { id } = req.params;
        const org = req.user?.organizacionId || null;
        // Borrar un proyecto saca de él a todas sus tareas y a todos sus
        // integrantes: es la decisión más grande que se puede tomar sobre él.
        // Antes la podía tomar cualquiera de la organización, incluso alguien
        // que no lo veía. Ahora solo su responsable.
        const miRol = await miRolEnProyecto(id, req.user?.usuarioId, org);
        if (!miRol) return res.status(404).json({ success: false, message: 'Proyecto no encontrado.' });
        if (miRol !== 'responsable') {
            return res.status(403).json({ success: false, message: 'Solo el responsable del proyecto puede eliminarlo.' });
        }
        // Las tareas del proyecto quedan sin proyecto (proyecto_id → NULL por la FK).
        const r = await pool.query(`DELETE FROM proyecto WHERE id = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid RETURNING id, nombre`, [id, org]);
        if (r.rows.length === 0) return res.status(404).json({ success: false, message: 'Proyecto no encontrado.' });
        await registrar(req, {
            modulo: 'tareas', accion: 'eliminar', entidad: 'proyecto', entidadId: id,
            descripcion: `Eliminó el proyecto «${r.rows[0].nombre}»`,
        });
        return res.json({ success: true });
    } catch (error) {
        console.error('❌ Error eliminando proyecto:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo eliminar el proyecto.' });
    }
};

// ============================================================================
// ORDENAR LAS SUBTAREAS A MANO
// ----------------------------------------------------------------------------
// «Se debe poder tomar una subtarea y arrastrarla dentro de la lista de
//  subtareas para poder ordenarla»
//
// Hasta el 11-09-2026 las subtareas se ordenaban por estado y antigüedad. Para
// una lista de pendientes está bien; para un PROCEDIMIENTO no: los 8 pasos de
// COBRANZA quedaban en el orden en que alguien los escribió, y un paso que va
// segundo aparecía último por haberse creado después.
//
// LO QUE RECIBE
// La lista completa de ids en el orden nuevo. No «mové la 3 a la posición 1»:
// eso obliga al servidor a reconstruir el estado de la pantalla y a acertar,
// y dos personas arrastrando a la vez dejarían órdenes imposibles.
//
// LA NUMERACIÓN SALTA DE 10 EN 10
// Así se puede insertar una subtarea entre dos sin renumerar la lista entera.
// Mismo criterio que `reunion_tarea.orden`.
//
// TODO EN UNA TRANSACCIÓN: media lista reordenada es peor que no haberla
// tocado, porque el orden que queda no es ni el viejo ni el nuevo.
export const ordenarSubtareas = async (req, res) => {
    const cliente = await pool.connect();
    try {
        const { id } = req.params;          // la tarea madre
        const { orden } = req.body || {};   // ids en el orden nuevo
        const org = req.user?.organizacionId || null;

        if (!Array.isArray(orden) || !orden.length) {
            return res.status(400).json({ success: false, message: 'Falta el orden de las subtareas.' });
        }
        // Un id que no es UUID reventaba el `::uuid[]` de abajo con un 500, y uno
        // repetido haría que la cuenta de «propias» no calce por otra razón.
        if (orden.some(x => !ES_UUID.test(String(x))) || new Set(orden).size !== orden.length) {
            return res.status(400).json({ success: false, message: 'La lista de subtareas trae ids inválidos o repetidos.' });
        }
        if (!await tareaEnOrg(id, org)) {
            return res.status(404).json({ success: false, message: 'Tarea no encontrada.' });
        }

        // TODAS LAS QUE LLEGAN TIENEN QUE SER HIJAS DE ESTA MADRE.
        //
        // Sin esto, mandando el id de una tarea ajena se le podría escribir el
        // `orden` a algo de otra ficha —o de otro despacho—. El filtro por
        // organización va en la misma consulta.
        const { rows: propias } = await cliente.query(
            `SELECT id FROM tarea
              WHERE parent_id = $1::uuid
                AND organizacion_id IS NOT DISTINCT FROM $2::uuid
                AND id = ANY($3::uuid[])`,
            [id, org, orden]);

        if (propias.length !== orden.length) {
            return res.status(400).json({
                success: false,
                message: 'Esa lista incluye tareas que no son subtareas de ésta.',
            });
        }

        await cliente.query('BEGIN');
        for (let i = 0; i < orden.length; i++) {
            await cliente.query(
                `UPDATE tarea SET orden = $1 WHERE id = $2::uuid`,
                [(i + 1) * 10, orden[i]]);
        }
        await cliente.query('COMMIT');

        return res.json({ success: true, ordenadas: orden.length });
    } catch (error) {
        await cliente.query('ROLLBACK').catch(() => {});
        console.error('❌ Error ordenando las subtareas:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo guardar el orden.' });
    } finally {
        cliente.release();
    }
};
