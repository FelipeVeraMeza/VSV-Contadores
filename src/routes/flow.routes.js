import express, { Router } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import {
  confirmacion, rentaAbrir, retorno, tarjetaAbrir, tarjetaPagina, tarjetaRetorno, miTarjetaVer, miTarjetaCambiar, miTarjetaBaja,
} from '../controllers/flow.controllers.js';

// PÚBLICAS: las llaman Flow (aviso de pago) y el navegador del cliente (vuelta
// del pago). Sin sesión a propósito: ninguno tiene cuenta en el sistema. Son
// seguras porque solo traen un token y el estado se le pregunta a Flow con
// nuestra firma (ver flow.controllers.js).
//
// Flow manda application/x-www-form-urlencoded: el servidor solo parsea JSON,
// así que el parser va acá, acotado a estas dos rutas.
const router = Router();
router.use(express.urlencoded({ extended: false, limit: '10kb' }));

router.post('/confirmacion', confirmacion);
router.post('/retorno', retorno);
router.get('/retorno', retorno);
// Por IP: un cliente abre su enlace una o dos veces (punto 27, 23-12-2026).
const limite = (max) => rateLimit({
  windowMs: 15 * 60 * 1000, max, standardHeaders: true, legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(req.ip),
  message: { success: false, estado: 'espera', message: 'Demasiados intentos desde esta conexión. Espera unos minutos.' },
});
// «Pagar con tarjeta» (09-12-2026): el enlace del correo y la vuelta de Flow
// después de poner la tarjeta. El token del enlace es de un solo uso y en la
// base solo está su hash; el resultado se le pregunta a Flow con nuestra firma.
// Lo abre la página /tarjeta/:token con un POST; el GET solo lleva a esa página.
router.post('/tarjeta/:token', limite(20), tarjetaAbrir);
router.get('/tarjeta/:token', tarjetaPagina);
// «Mi tarjeta» (23-12-2026): verla, cambiarla o darla de baja con el enlace
// firmado de los correos (services/flow/miTarjeta.js).
router.post('/mi-tarjeta/:token', limite(40), miTarjetaVer);
router.post('/mi-tarjeta/:token/cambiar', limite(10), miTarjetaCambiar);
router.post('/mi-tarjeta/:token/baja', limite(10), miTarjetaBaja);
// El link de pago de la Operación Renta (21-12-2026): revisa Flow y, si anuló
// el link, crea otro. POST desde la página /pagar/:token, nunca un GET que un
// revisor de correos abra solo.
router.post('/renta/:token', rentaAbrir);
router.post('/tarjeta-retorno', tarjetaRetorno);
router.get('/tarjeta-retorno', tarjetaRetorno);

export default router;
