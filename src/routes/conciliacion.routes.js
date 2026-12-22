import { Router } from 'express';
import {
    verBandeja, sincronizar, aprobar, aprobarContratos, aprobarEnBloque, vincularYaPagada, deshacer, descartar,
    marcarDeposito, archivarAnteriores, enlaceDeCobro, candidatosDeCobro, pagarCobro, abonosParaEmitir,
    verTarjetas, vistaPreviaTarjetas, enlaceTarjeta, pausarTarjeta, bajaTarjeta, cobrarConTarjeta,
    verAutomaticos, aplicarAutomaticos, verSalud,
} from '../controllers/flow.controllers.js';
import { requireAdmin } from '../middleware/auth.js';

// Pagos por aprobar (Flow y transferencias) y enlaces de pago. Se monta con
// sesión y módulo Facturación en server.js: quien cobra es quien concilia.
const router = Router();

router.get('/bandeja', verBandeja);
router.post('/sincronizar', sincronizar);
router.post('/aprobar', aprobar);
router.post('/aprobar-contratos', aprobarContratos);
router.post('/aprobar-bloque', aprobarEnBloque);
router.post('/ya-pagada', vincularYaPagada);
router.post('/deshacer', deshacer);
router.post('/descartar', descartar);
router.post('/deposito-flow', marcarDeposito);
router.post('/archivar-anteriores', archivarAnteriores);
// Pago por link de Flow aprobado solo (21-12-2026). El interruptor está en
// PUT /api/tesoreria/config (solo administradores).
router.get('/automaticos', verAutomaticos);
router.post('/automaticos/aplicar', aplicarAutomaticos);
// Lo que no cuadra entre facturas, Flow y banco (services/bancos/salud.js).
router.get('/salud', verSalud);
router.post('/cobros/:cobroId/enlace', enlaceDeCobro);
// «Marcar pagada» desde el Cobro del Mes, con el medio y el pago que corresponde (23-10-2026).
router.get('/cobros/:cobroId/candidatos', candidatosDeCobro);
router.post('/cobros/:cobroId/pagar', pagarCobro);
// «El cliente ya pagó» al emitir: el abono de la cartola con que pagó (11-12-2026).
router.get('/abonos-para-emitir', abonosParaEmitir);

// Tarjeta inscrita y cargo automático (09-12-2026, services/flow/cargoTarjeta.js).
// Ver y armar el enlace: el equipo de cobranza. Cobrar a mano, pausar y dar de
// baja una tarjeta: solo administradores (RQ-52).
router.get('/tarjetas', verTarjetas);
router.get('/tarjetas/vista-previa', vistaPreviaTarjetas);
router.post('/cobros/:cobroId/enlace-tarjeta', enlaceTarjeta);
router.post('/cobros/:cobroId/cobrar-tarjeta', requireAdmin, cobrarConTarjeta);
router.post('/tarjetas/:empresaId/pausa', requireAdmin, pausarTarjeta);
router.post('/tarjetas/:empresaId/baja', requireAdmin, bajaTarjeta);

export default router;
