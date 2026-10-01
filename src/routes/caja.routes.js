import { Router } from 'express';
import { crearMovimientoCaja, crearMovimientosCajaLote, listarMovimientosCaja, editarMovimientoCaja, eliminarMovimientoCaja } from '../controllers/caja.controllers.js';
import { requireSession } from '../middleware/auth.js';
import { validarUuidParams } from '../middleware/uuid.middleware.js';

const router = Router();
// Un id que no es UUID salta la ruta (404) en vez de reventar en Postgres (500).
validarUuidParams(router);
router.use(requireSession);

router.post('/lote', crearMovimientosCajaLote);
router.post('/', crearMovimientoCaja);
router.get('/', listarMovimientosCaja);
router.patch('/:id', editarMovimientoCaja);
router.delete('/:id', eliminarMovimientoCaja);

export default router;
