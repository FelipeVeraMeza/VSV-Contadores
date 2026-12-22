// OPERACIÓN RENTA · EL FORMULARIO DEL CLIENTE · 04-12-2026
// Sin sesión a propósito: el cliente entra con el RUT de su empresa. Con límite
// por IP para que nadie recorra RUTs ni llene el panel de envíos falsos.
// 09-12-2026: corregir un envío pide un código que llega al correo que ya
// tenemos (/codigo); «lo abrió» lo anota /abrio cuando el cliente empieza a
// escribir, no la búsqueda del RUT.
import { Router } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import {
  buscarEmpresaRenta, enviarFormularioExterna, pedirClaveRenta, enviarFormularioRenta, completarCuentaRenta, marcarAperturaRenta, pedirCodigoRenta, verificarCodigoRenta,
} from '../controllers/rentaFormulario.controllers.js';
import { chatRenta } from '../controllers/rentaChat.controllers.js';

const limite = (max) => rateLimit({
  windowMs: 15 * 60 * 1000, max, standardHeaders: true, legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(req.ip),
  message: { success: false, message: 'Demasiados intentos desde esta conexión. Espera unos minutos.' },
});

const router = Router();
// 15 búsquedas por IP cada 15 minutos (antes 30): un cliente busca una o dos.
router.post('/empresa', limite(15), buscarEmpresaRenta);
router.post('/abrio', limite(30), marcarAperturaRenta);
router.post('/enviar', limite(20), enviarFormularioRenta);
// Ya respondió y solo le falta la cuenta bancaria (21-12-2026).
router.post('/cuenta', limite(20), completarCuentaRenta);
// Un RUT que no está en el CRM (externa): el mismo link, el formulario largo.
router.post('/enviar-externa', limite(10), enviarFormularioExterna);
router.post('/codigo', limite(10), pedirCodigoRenta);
// «¿No tienes tu clave?» (21-12-2026): se la manda al correo de la ficha del CRM.
router.post('/clave', limite(5), pedirClaveRenta);
router.post('/codigo/verificar', limite(20), verificarCodigoRenta);
// El asistente del formulario (10-12-2026): 30 preguntas por IP cada 15 minutos.
router.post('/ayuda', limite(30), chatRenta);

export default router;
