import { Router } from 'express';
import { requireSession } from '../middleware/auth.js';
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

export default router;
