// OPERACIÓN RENTA · EL FORMULARIO DEL CLIENTE · 04-12-2026
// Sin sesión a propósito: el cliente entra con el RUT de su empresa. Con límite
// por IP para que nadie recorra RUTs ni llene el panel de envíos falsos.
import { Router } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { buscarEmpresaRenta, enviarFormularioExterna, enviarFormularioRenta } from '../controllers/rentaFormulario.controllers.js';

const limite = (max) => rateLimit({
  windowMs: 15 * 60 * 1000, max, standardHeaders: true, legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(req.ip),
  message: { success: false, message: 'Demasiados intentos desde esta conexión. Espera unos minutos.' },
});

const router = Router();
router.post('/empresa', limite(30), buscarEmpresaRenta);
router.post('/enviar', limite(20), enviarFormularioRenta);
// Un RUT que no está en el CRM (externa): el mismo link, el formulario largo.
router.post('/enviar-externa', limite(10), enviarFormularioExterna);

export default router;
