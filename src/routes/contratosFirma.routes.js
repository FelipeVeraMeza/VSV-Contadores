// CONTRATOS CON FIRMA PROPIA · 24-12-2026
//   /api/firma              la página del cliente: sin sesión, con el enlace firmado y límite por IP.
//   /api/contratos-firma    el equipo (sesión + CRM + cartera completa, ver server.js).
//                           Lo que sale al cliente o define el texto: solo administradores.
import { Router } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import * as c from '../controllers/contratosFirma.controllers.js';
import { requireAdmin } from '../middleware/auth.js';
import { uuidValido } from '../middleware/uuid.middleware.js';

const limite = (max) => rateLimit({
  windowMs: 15 * 60 * 1000, max, standardHeaders: true, legacyHeaders: false, keyGenerator: (req) => ipKeyGenerator(req.ip),
  message: { success: false, message: 'Demasiados intentos desde esta conexión. Espera unos minutos.' },
});

export const firmaPublicaRoutes = Router();
firmaPublicaRoutes.get('/:token', limite(80), c.verPublico);
firmaPublicaRoutes.get('/:token/pdf', limite(60), c.pdfPublico);
firmaPublicaRoutes.post('/:token/codigo', limite(12), c.codigoPublico);
firmaPublicaRoutes.post('/:token/firmar', limite(25), c.firmarPublico);
firmaPublicaRoutes.post('/:token/responder', limite(10), c.responderPublico);
firmaPublicaRoutes.post('/:token/subir', limite(10), c.subirPublico);

const router = Router();
const id = uuidValido('id'); const empresa = uuidValido('empresaId');
router.get('/', c.listar);
router.put('/ajustes', requireAdmin, c.guardarConfig);
router.post('/plantillas', requireAdmin, c.guardarPlantilla);
router.post('/plantillas/vista', c.vista);
router.post('/plantillas/:id/aprobar', requireAdmin, id, c.aprobarPlantilla);
router.post('/empresa/:empresaId/generar', empresa, c.generar);
router.post('/empresa/:empresaId/prueba', requireAdmin, empresa, c.probar);
router.post('/empresa/:empresaId/cargar', requireAdmin, empresa, c.cargar);
router.put('/empresa/:empresaId/datos', empresa, c.completar);
router.get('/:id', id, c.ver);
router.get('/:id/archivo', id, c.archivo);
router.post('/:id/aprobar', requireAdmin, id, c.aprobar);
router.post('/:id/enviar', requireAdmin, id, c.enviar);
router.post('/:id/anular', requireAdmin, id, c.anular);
router.post('/:id/revocar', requireAdmin, id, c.revocar);
router.post('/:id/validar', requireAdmin, id, c.validar);

export default router;
