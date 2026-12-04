import { Router } from 'express';
import { 
    getRentaMetrics, 
    getAnalisisRenta, 
    getCalculoImpuestos, 
    getAnalisisSocios, 
    getDeclaracionesRenta 
} from '../controllers/renta.controllers.js';
import { requireSession, requireAdmin, requireModulo } from "../middleware/auth.js";
import { uuidValido } from '../middleware/uuid.middleware.js';
import {
    panelRenta, clienteRenta, agregarNovedadRenta, marcarRevisadoRenta, clavesFormularioRenta,
} from '../controllers/rentaFormulario.controllers.js';


const router = Router();

router.use(requireSession);
router.use(requireAdmin);

router.get('/metrics', getRentaMetrics);
router.get('/analisis', getAnalisisRenta);
router.get('/calculo', getCalculoImpuestos);
router.get('/socios', getAnalisisSocios);
router.get('/declaraciones', getDeclaracionesRenta);

// El formulario del cliente y las novedades de la renta (04-12-2026).
router.get('/panel', panelRenta);
router.get('/clientes/:empresaId', uuidValido('empresaId'), clienteRenta);
router.post('/clientes/:empresaId/novedades', uuidValido('empresaId'), agregarNovedadRenta);
router.post('/formularios/:id/revisado', uuidValido('id'), marcarRevisadoRenta);
router.post('/formularios/:id/claves', uuidValido('id'), clavesFormularioRenta);

export default router;