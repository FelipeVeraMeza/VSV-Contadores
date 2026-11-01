import { Router } from 'express';
import { requireSession } from '../middleware/auth.js';
import { listarConocimiento, ensenar, olvidar } from '../controllers/conocimiento.controllers.js';
import { conversar, olvidarConversacion, estado, transcribir, confirmarAccion, cancelarAccion, resumenDelDia } from '../controllers/asistente.controllers.js';

const router = Router();

// Toda consulta al asistente exige sesión. No se pide un módulo concreto: el
// asistente consulta lo que el usuario ya puede ver —las herramientas vuelven a
// pasar por estas mismas rutas, con sus propios requireModulo—, así que
// restringirlo acá dejaría fuera a alguien que sí puede preguntar por lo suyo.
router.use(requireSession);

router.get('/estado', estado);                              // ¿puede responder ahora?
router.post('/chat', conversar);                            // la consulta
router.post('/transcribir', transcribir);                   // voz → texto
router.post('/resumen', resumenDelDia);                     // el asistente habla primero
router.post('/acciones/:id/confirmar', confirmarAccion);    // ejecutar lo que se mostró
router.post('/acciones/:id/cancelar', cancelarAccion);
router.delete('/chat/:conversacionId', olvidarConversacion); // borrar el hilo

// Lo que el equipo le enseña. Lo usa VSV AI (con la sesión de quien pregunta)
// y la vista «Lo que sé» del panel. Vive en la base de VSV PRO: VSV AI no
// tiene base propia y su memoria se borra al reiniciar.
router.get('/conocimiento', listarConocimiento);
router.post('/conocimiento', ensenar);
router.delete('/conocimiento/:id', olvidar);

export default router;
