import express, { Router } from 'express';
import { confirmacion, rentaAbrir, retorno, tarjetaAbrir, tarjetaRetorno } from '../controllers/flow.controllers.js';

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
// «Pagar con tarjeta» (09-12-2026): el enlace del correo y la vuelta de Flow
// después de poner la tarjeta. El token del enlace es de un solo uso y en la
// base solo está su hash; el resultado se le pregunta a Flow con nuestra firma.
router.get('/tarjeta/:token', tarjetaAbrir);
// El link de pago de la Operación Renta (21-12-2026): revisa Flow y, si anuló
// el link, crea otro. POST desde la página /pagar/:token, nunca un GET que un
// revisor de correos abra solo.
router.post('/renta/:token', rentaAbrir);
router.post('/tarjeta-retorno', tarjetaRetorno);
router.get('/tarjeta-retorno', tarjetaRetorno);

export default router;
