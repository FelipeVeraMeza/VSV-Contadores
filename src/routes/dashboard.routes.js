import { Router } from 'express';

// Controllers
import {
    getDashboardData, getDashboardPdf, getOficinaHoy, buscarFactura, buscarPersonas,
    verPreferencias, guardarPreferencias, contarUso, verUsoDelEquipo,
} from '../controllers/dashboard.controllers.js';

// Middlewares
import { requireSession, requireAdmin, requireModulo } from "../middleware/auth.js";
import { requireCarteraCompleta } from '../utils/scope.js';
import { apiLimiter } from '../config/security.js';

const router = Router();

router.get('/',
    apiLimiter,
    requireSession,
    requireAdmin,
    getDashboardData
);

// Lo de la oficina completa: quien ve solo empresas asignadas no entra acá.
router.get('/hoy', apiLimiter, requireSession, requireAdmin, requireCarteraCompleta, getOficinaHoy);
router.get('/factura', apiLimiter, requireSession, requireAdmin, requireModulo('facturacion'), requireCarteraCompleta, buscarFactura);
router.get('/buscar', apiLimiter, requireSession, requireAdmin, requireModulo('crm'), requireCarteraCompleta, buscarPersonas);
router.get('/pdf', apiLimiter, requireSession, requireAdmin, getDashboardPdf);
// Lo que el inicio recuerda de cada uno (22-12-2026): siempre lo propio, por la sesión.
router.get('/preferencias', apiLimiter, requireSession, requireAdmin, verPreferencias);
router.put('/preferencias', apiLimiter, requireSession, requireAdmin, guardarPreferencias);
router.post('/uso', apiLimiter, requireSession, requireAdmin, contarUso);
router.get('/uso', apiLimiter, requireSession, requireAdmin, requireCarteraCompleta, verUsoDelEquipo);

export default router;