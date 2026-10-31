import express, { Router } from 'express';
import { confirmacion, retorno, pagarFactura } from '../controllers/flow.controllers.js';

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
// El enlace del correo de la factura (31-10-2026): lo abre el cliente sin
// cuenta. El código va firmado; ver src/services/flow/enlaceFactura.js.
router.get('/pagar/:codigo', pagarFactura);

export default router;
