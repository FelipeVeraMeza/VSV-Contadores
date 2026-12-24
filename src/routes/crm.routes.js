import { Router } from 'express';
import {
    listarTareas, crearTarea, actualizarTarea, eliminarTarea, eliminarTareasCompletadas, archivarTarea,
    obtenerTarea, agregarComentario, eliminarComentario,
    subirAdjunto, descargarAdjunto, eliminarAdjunto,
    listarProyectos, crearProyecto, actualizarProyecto, eliminarProyecto, arbolDelProyecto,
    agregarIntegrante, quitarIntegrante,
    metricasDashboard, guardarMeta, resumenInicio,
    listarNotificaciones, marcarNotificaciones, canalDeAvisos, quienEstaConectado, avisosContabilizar,
    ordenarSubtareas,
} from '../controllers/crm.controllers.js';
import {
    listarVinculos, crearVinculo, eliminarVinculo, sugerenciasAlCompletar,
} from '../controllers/tareaVinculo.controllers.js';
import {
    listarPlantillas, crearPlantilla, actualizarPlantilla, eliminarPlantilla, usarPlantilla,
} from '../controllers/plantillas.controllers.js';
import { requireSession, requireModulo } from '../middleware/auth.js';
import { uuidValido } from '../middleware/uuid.middleware.js';
import { exigirPermisoTarea } from '../utils/permisosTarea.js';
import { tareasEnLote } from '../controllers/tareasLote.controllers.js';
import { validarUuidParams } from '../middleware/uuid.middleware.js';

const router = Router();
// Un id que no es UUID salta la ruta (404) en vez de reventar en Postgres (500).
validarUuidParams(router);

// Notificaciones (la campana). Van antes de /tareas/:id para no confundirse.
//
// El canal en vivo: el servidor deja esta conexión abierta y manda el aviso en
// cuanto ocurre, para que a quien le asignan una tarea se entere sin refrescar.
// Es la única ruta que acepta la sesión por la URL, porque `EventSource` no
// puede mandar cabeceras.
router.get('/notificaciones/stream',
    (req, _res, next) => { req.permitirSesionEnUrl = true; next(); },
    requireSession, canalDeAvisos);
// Quién está conectado, solo de tu organización (el filtro sale de la sesión,
// nunca de un parámetro). Cualquier rol puede verlo: es presencia del equipo,
// no un dato administrativo.
router.get('/conectados', requireSession, quienEstaConectado);

router.get('/notificaciones', requireSession, listarNotificaciones);
// «Hay que contabilizar» tras extraer del SII (10-12-2026): el aviso flotante.
router.get('/notificaciones/contabilizar', requireSession, avisosContabilizar);
router.patch('/notificaciones/leer', requireSession, marcarNotificaciones);
router.patch('/notificaciones/:id/leer', requireSession, uuidValido('id'), marcarNotificaciones);

// Resumen de la pantalla Inicio del módulo de Tareas
router.get('/tareas/inicio', requireSession, resumenInicio);

// Métricas del dashboard
router.get('/metricas', requireSession, metricasDashboard);
router.put('/meta', requireSession, guardarMeta);

// Proyectos
router.get('/proyectos', requireSession, listarProyectos);
router.post('/proyectos', requireSession, crearProyecto);
router.put('/proyectos/:id', requireSession, uuidValido('id'), actualizarProyecto);
router.delete('/proyectos/:id', requireSession, uuidValido('id'), eliminarProyecto);
// El proyecto con todo lo que cuelga: sus tareas y las subtareas de cada una.
router.get('/proyectos/:id/arbol', requireSession, uuidValido('id'), arbolDelProyecto);
// Integrantes: quién pertenece al proyecto y por lo tanto qué puede ver.
router.post('/proyectos/:id/integrantes', requireSession, uuidValido('id'), agregarIntegrante);
router.delete('/proyectos/:id/integrantes/:usuarioId', requireSession, uuidValido('id', 'usuarioId'), quitarIntegrante);

// Plantillas de tareas. Van antes de /tareas/:id porque comparten prefijo de
// módulo pero no de ruta; acá el orden no las cruza, se dejan juntas por claridad.
router.get('/plantillas', requireSession, listarPlantillas);
router.post('/plantillas', requireSession, crearPlantilla);
router.put('/plantillas/:id', requireSession, uuidValido('id'), actualizarPlantilla);
router.delete('/plantillas/:id', requireSession, uuidValido('id'), eliminarPlantilla);
// Usar una plantilla CREA una tarea: por eso es POST y devuelve 201.
router.post('/plantillas/:id/usar', requireSession, uuidValido('id'), usarPlantilla);

// Comentarios de tarea
router.delete('/comentarios/:comentarioId', requireSession, uuidValido('comentarioId'), eliminarComentario);

// Adjuntos (binario en la base)
router.get('/adjuntos/:adjuntoId', requireSession, uuidValido('adjuntoId'), descargarAdjunto);
router.delete('/adjuntos/:adjuntoId', requireSession, uuidValido('adjuntoId'), eliminarAdjunto);

// Tareas / actividades
router.get('/tareas', requireSession, listarTareas);
router.post('/tareas', requireSession, crearTarea);
// Rutas específicas antes de la genérica /:id para que no las capture como id.
router.post('/tareas/lote', requireSession, tareasEnLote);
router.delete('/tareas/completadas', requireSession, eliminarTareasCompletadas);
// RF-14 · Permisos por tarea. Arrancan en MODO PERMISIVO: registran en la
// bitacora lo que habrian bloqueado y dejan pasar. Se activan de verdad con
// PERMISOS_TAREA_ESTRICTO=true, despues de revisar unos dias que no corten nada
// legitimo. Ver utils/permisosTarea.js.
router.get('/tareas/:id', requireSession, uuidValido('id'), exigirPermisoTarea('ver'), obtenerTarea);
router.post('/tareas/:id/comentarios', requireSession, uuidValido('id'), exigirPermisoTarea('editar'), agregarComentario);
router.post('/tareas/:id/adjuntos', requireSession, uuidValido('id'), exigirPermisoTarea('editar'), subirAdjunto);
router.put('/tareas/:id', requireSession, uuidValido('id'), exigirPermisoTarea('editar'), actualizarTarea);
// Reordenar las subtareas arrastrandolas. Recibe la lista completa de ids en el
// orden nuevo; es 'editar' sobre la madre, no sobre cada hija.
router.put('/tareas/:id/orden-subtareas', requireSession, uuidValido('id'), exigirPermisoTarea('editar'), ordenarSubtareas);
// Archivar es "editar", no "eliminar": no se pierde nada y se puede deshacer.
router.patch('/tareas/:id/archivar', requireSession, uuidValido('id'), exigirPermisoTarea('editar'), archivarTarea);
router.delete('/tareas/:id', requireSession, uuidValido('id'), exigirPermisoTarea('eliminar'), eliminarTarea);

// Vinculos entre tareas. Ver controllers/tareaVinculo.controllers.js: NINGUNO
// cierra nada solo; `sugerencias` dice que quedaria resuelto y decide la persona.
router.get('/tareas/:id/vinculos', requireSession, uuidValido('id'), exigirPermisoTarea('ver'), listarVinculos);
router.get('/tareas/:id/vinculos/sugerencias', requireSession, uuidValido('id'), exigirPermisoTarea('ver'), sugerenciasAlCompletar);
router.post('/tareas/:id/vinculos', requireSession, uuidValido('id'), exigirPermisoTarea('editar'), crearVinculo);
router.delete('/vinculos/:vinculoId', requireSession, uuidValido('vinculoId'), eliminarVinculo);

export default router;
