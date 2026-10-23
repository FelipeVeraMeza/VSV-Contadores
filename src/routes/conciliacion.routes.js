import { Router } from 'express';
import {
    verBandeja, sincronizar, aprobar, aprobarEnBloque, vincularYaPagada, deshacer, descartar,
    marcarDeposito, archivarAnteriores, enlaceDeCobro, candidatosDeCobro, pagarCobro,
} from '../controllers/flow.controllers.js';

// Pagos por aprobar (Flow y transferencias) y enlaces de pago. Se monta con
// sesión y módulo Facturación en server.js: quien cobra es quien concilia.
const router = Router();

router.get('/bandeja', verBandeja);
router.post('/sincronizar', sincronizar);
router.post('/aprobar', aprobar);
router.post('/aprobar-bloque', aprobarEnBloque);
router.post('/ya-pagada', vincularYaPagada);
router.post('/deshacer', deshacer);
router.post('/descartar', descartar);
router.post('/deposito-flow', marcarDeposito);
router.post('/archivar-anteriores', archivarAnteriores);
router.post('/cobros/:cobroId/enlace', enlaceDeCobro);
// «Marcar pagada» desde el Cobro del Mes, con el medio y el pago que corresponde (23-10-2026).
router.get('/cobros/:cobroId/candidatos', candidatosDeCobro);
router.post('/cobros/:cobroId/pagar', pagarCobro);

export default router;
