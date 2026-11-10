// Contabilidad → Gastos menores: la bandeja donde el contador autoriza las
// planillas que suben los clientes (10-11-2026). Ver gastosMenores.controllers.js.
import { Router } from 'express';
import { requireSession } from '../middleware/auth.js';
import { listarEnvios, contabilizarEnvio, rechazarEnvio } from '../controllers/gastosMenores.controllers.js';

const router = Router();
router.use(requireSession);
router.get('/', listarEnvios);
router.post('/:id/contabilizar', contabilizarEnvio);
router.post('/:id/rechazar', rechazarEnvio);
export default router;
