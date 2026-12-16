// SOLICITUDES DE CONTRATO DE TRABAJO · 16-12-2026
//   /api/contratos/publico   el formulario: sin sesión, con límite por IP.
//   /api/contratos-trabajo   la bandeja de RRHH (sesión + módulo rrhh + cartera completa,
//                            ver server.js). Ver la Clave Única y la planilla: solo administradores.
import { Router } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import * as c from '../controllers/contratosTrabajo.controllers.js';
import { requireAdmin } from '../middleware/auth.js';
import { uuidValido, validarUuidParams } from '../middleware/uuid.middleware.js';

const limite = (max) => rateLimit({
    windowMs: 15 * 60 * 1000, max, standardHeaders: true, legacyHeaders: false,
    keyGenerator: (req) => ipKeyGenerator(req.ip),
    message: { success: false, message: 'Demasiados intentos desde esta conexión. Espera unos minutos.' },
});

export const contratosPublicoRoutes = Router();
contratosPublicoRoutes.post('/empresa', limite(20), c.empresaPublica);
contratosPublicoRoutes.post('/enviar', limite(10), c.enviarPublico);

const router = Router();
validarUuidParams(router);
router.get('/solicitudes', c.listar);
router.get('/solicitudes/:id', uuidValido('id'), c.detalle);
router.patch('/solicitudes/:id/estado', uuidValido('id'), c.estado);
router.post('/solicitudes/:id/clave-unica/ver', requireAdmin, uuidValido('id'), c.verClave);
router.post('/solicitudes/:id/clave-unica', requireAdmin, uuidValido('id'), c.resolverClave);
router.post('/solicitudes/:id/alta', uuidValido('id'), c.alta);
router.post('/solicitudes/:id/trabajador', uuidValido('id'), c.trabajador);
router.post('/solicitudes/:id/deshacer-pago', uuidValido('id'), c.deshacerPago);
// El abono de la cartola se aprueba en Bancos → Pagos por aprobar; acá solo «pagó por otro medio».
router.post('/pagos', c.pagar);
router.post('/planilla/previsualizar', requireAdmin, c.previsualizarPlanilla);
router.post('/planilla/importar', requireAdmin, c.importarPlanilla);

export default router;
