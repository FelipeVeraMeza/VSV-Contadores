import { Router } from 'express';
import * as t from '../controllers/tesoreria.controllers.js';
import { requireAdmin, requireModulo } from '../middleware/auth.js';

// Tesorería (05-12-2026). La caja y los pagadores son de la oficina: módulo
// Facturación, como «Pagos por aprobar». Conciliar una empresa: Contabilidad.
const router = Router();
const cobranza = requireModulo('facturacion');
const contabilidad = requireModulo('contabilidad');

router.get('/caja', cobranza, t.verCaja);
router.put('/config', requireAdmin, t.configurar);
router.post('/compromisos', cobranza, t.guardarCompromiso);
router.put('/compromisos/:id', cobranza, t.guardarCompromiso);
router.delete('/compromisos/:id', cobranza, t.quitarCompromiso);

router.get('/egresos', cobranza, t.verEgresos);
router.post('/egresos/clasificar', cobranza, t.clasificar);
router.get('/egresos/:id/respaldos', cobranza, t.respaldos);

router.get('/pagadores', cobranza, t.verPagadores);
router.post('/pagadores', cobranza, t.asignar);
router.post('/flow/depositos', cobranza, t.ligarFlow);

router.get('/cuentas/:id/meses/:periodo', t.verMes);
router.get('/cuentas/:id/meses/:periodo/informe', t.informe);
router.post('/cuentas/:id/meses/:periodo/cerrar', requireAdmin, t.cerrarMes);
router.post('/cuentas/:id/meses/:periodo/reabrir', requireAdmin, t.reabrirMes);

router.get('/conciliacion', contabilidad, t.verConciliacion);
router.post('/conciliacion', contabilidad, t.conciliar);
router.post('/conciliacion/deshacer', contabilidad, t.deshacerConciliacion);

export default router;
