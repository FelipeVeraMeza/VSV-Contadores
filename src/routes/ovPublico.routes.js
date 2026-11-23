import { Router } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import * as c from '../controllers/ovPublico.controllers.js';

// OFICINA VIRTUAL · PÚBLICAS · 20-10-2026
// Sin sesión a propósito: quien compra no tiene cuenta. Cada grupo con su
// límite por IP (como registroLimiter): crear solicitudes crea enlaces de Flow
// y el chat gasta IA, así que esos dos son los más estrictos.
const limite = (max, minutos, mensaje) => rateLimit({
  windowMs: minutos * 60 * 1000, max, standardHeaders: true, legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(req.ip),
  message: { success: false, message: mensaje },
});
const general = limite(240, 15, 'Demasiadas consultas desde esta conexión. Intenta en unos minutos.');
const crear = limite(10, 60, 'Demasiadas solicitudes desde esta conexión. Intenta más tarde o escríbenos.');
const escribir = limite(40, 15, 'Demasiados envíos desde esta conexión. Intenta en unos minutos.');
const chat = limite(30, 10, 'Vas muy rápido. Espera un momento antes de seguir escribiendo.');

const router = Router();
router.use(general);

router.get('/contenido', c.contenido);
router.post('/visitas', escribir, c.visita);
router.post('/visitas/contratar', escribir, c.visitaContratar);
router.post('/solicitudes', crear, c.crear);
router.get('/solicitudes/:token', c.ver);
router.post('/solicitudes/:token/verificar-pago', escribir, c.verificarPago);
router.put('/solicitudes/:token/datos', escribir, c.datos);
router.get('/solicitudes/:token/contrato.pdf', c.contratoPdf);
router.post('/solicitudes/:token/aceptar', escribir, c.aceptar);
router.post('/solicitudes/:token/devolucion', escribir, c.devolucion);
router.post('/chat', chat, c.chat);

export default router;
