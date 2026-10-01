import { Router } from 'express';
import {
    listarReuniones, obtenerReunion, crearReunion,
    entrarReunion, salirReunion, terminarReunion, cancelarReunion, reagendarReunion,
    agregarParticipante, quitarParticipante, editarNotas, eliminarReunion,
} from '../controllers/reuniones.controllers.js';
import {
    listarAgenda, agregarATemario, quitarDelTemario, anotarEnTemario, reunionesDeUnaTarea,
} from '../controllers/agendaReunion.controllers.js';
import { requireSession } from '../middleware/auth.js';
import { validarUuidParams } from '../middleware/uuid.middleware.js';

// Sin `requireModulo`: reunirse es transversal, como los tickets. Recortarlo
// por módulo dejaría a alguien sin poder entrar a una reunión a la que lo
// invitaron, que es el peor error posible en algo que pasa a una hora fija.
const router = Router();
// Un id que no es UUID salta la ruta (404) en vez de reventar en Postgres (500).
validarUuidParams(router);

router.get('/',            requireSession, listarReuniones);
router.post('/',           requireSession, crearReunion);
router.get('/:id',         requireSession, obtenerReunion);
router.post('/:id/entrar', requireSession, entrarReunion);
router.post('/:id/salir',  requireSession, salirReunion);
router.post('/:id/terminar', requireSession, terminarReunion);
router.post('/:id/cancelar', requireSession, cancelarReunion);
// Mover la reunión a otra fecha, sin perder las notas ni los invitados. Es lo
// que se necesita cuando el cliente avisa que no puede.
router.patch('/:id/reagendar', requireSession, reagendarReunion);

// Invitados. Sumar puede cualquiera que esté en la reunión; sacar, solo quien
// la convocó (ver el controlador).
router.post('/:id/participantes', requireSession, agregarParticipante);
router.delete('/:id/participantes/:usuarioId', requireSession, quitarParticipante);

// La nota de lo acordado se puede corregir después; el historial se puede
// limpiar. Las dos con sus candados en el controlador.
router.patch('/:id/notas', requireSession, editarNotas);
router.delete('/:id', requireSession, eliminarReunion);

// ── AGENDA · las tareas que se revisan en la reunión ────────────────────────
// El temario, marcarlas durante la reunión y dejar el acuerdo. El comentario
// que se escribe acá se guarda en el historial de la TAREA, no en la reunión.
router.get('/:id/agenda', requireSession, listarAgenda);
router.post('/:id/agenda', requireSession, agregarATemario);
router.patch('/:id/agenda/:tareaId', requireSession, anotarEnTemario);
router.delete('/:id/agenda/:tareaId', requireSession, quitarDelTemario);

// El camino inverso: desde una tarea, en qué reuniones se habló de ella.
// VA DESPUÉS de las rutas de arriba pero su prefijo es `/tarea/`, que no choca
// con `/:id` porque Express prueba en orden y `/tarea/x/reuniones` tiene tres
// segmentos: nunca entra por `/:id`, que espera uno solo.
router.get('/tarea/:tareaId/reuniones', requireSession, reunionesDeUnaTarea);

export default router;
