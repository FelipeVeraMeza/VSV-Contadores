import { Router } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import * as c from '../controllers/agendaPublica.controllers.js';

// LANDING /agendar · 16-12-2026. Sin sesión: quien agenda no tiene cuenta.
// Reservar crea un prospecto y una reunión, así que es lo más estricto.
const limite = (max, minutos, mensaje) => rateLimit({
  windowMs: minutos * 60 * 1000, max, standardHeaders: true, legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(req.ip),
  message: { success: false, message: mensaje },
});

const router = Router();
router.get('/horarios', limite(120, 15, 'Demasiadas consultas. Intenta en unos minutos.'), c.horarios);
router.post('/reservar', limite(5, 60, 'Ya agendaste varias veces desde esta conexión. Escríbenos por WhatsApp.'), c.reservarPublica);

// LA SALA DE LA REUNIÓN (/reunion/:token). El token firmado es la llave.
router.get('/reunion/:token', limite(240, 15, 'Demasiadas consultas. Intenta en unos minutos.'), c.verSala);
router.get('/reunion/:token/horarios', limite(60, 15, 'Demasiadas consultas. Intenta en unos minutos.'), c.horariosSala);
router.post('/reunion/:token/cambiar', limite(10, 60, 'Cambiaste la hora varias veces. Escríbenos por WhatsApp.'), c.cambiarSala);
router.post('/reunion/:token/entrar', limite(30, 15, 'Demasiadas consultas.'), c.entrarSala);

export default router;
