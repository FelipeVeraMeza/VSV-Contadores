import { Router } from 'express';
import { requireSession, requireAdmin, requireModulo } from '../middleware/auth.js';
import { uuidValido } from '../middleware/uuid.middleware.js';
import { validarUuidParams } from '../middleware/uuid.middleware.js';
import {
  listarCobros, resumenCobros, generarCobros, emitirCobro, cambiarEstadoCobro,
  recalcularMontos, editarMontoCobro, editarDatosFacturacion, guardarFormaPagoDefault,
  listarAbonos, registrarAbono, eliminarAbono,
  previsualizarFacturacion, facturarCobrosMasivo, progresoFacturacion, vincularFolios,
  sincronizarNotasCredito, registrarPagoCliente, conciliarCobranza,
  listarPlanesConTramos, cambiarPlanDesdeCobro, historicoCobros, controlDelMes,
  descargarRevisionExcel, previsualizarRevisionExcel, aplicarRevisionExcel,
} from '../controllers/cobros.controllers.js';
import {
  resumenGestion, fichaEmpresa, registrarGestion, cerrarPromesa, aplicarSaldoFavor,
  sugerenciasDePago, indicadoresCobranza, leerConfigRecordatorios, guardarConfigRecordatorios,
  posibleDuplicado,
} from '../controllers/cobranza.controllers.js';

import planRoutes from './cobranzaPlan.routes.js';

const router = Router();
// Un id que no es UUID salta la ruta (404) en vez de reventar en Postgres (500).
validarUuidParams(router);

// SIN ORGANIZACIÓN NO HAY COBROS · 03-10-2026
// Las consultas del controlador filtran con `($1::uuid IS NULL OR organizacion_id
// = $1)`: con NULL ven TODAS las organizaciones. Es a propósito para el barrido
// automático (sincronizarAnulaciones(null) recorre todas), pero por HTTP un
// usuario sin organización —las cuentas del registro público— no tiene nada que
// hacer acá. Se corta en la puerta para no tocar el SQL que comparte el barrido.
router.use(requireSession, (req, res, next) => (req.user?.organizacionId
    ? next()
    : res.status(403).json({ success: false, message: 'Tu cuenta no pertenece a ninguna organización.' })));

// Ciclo de cobro mensual (solo administradores: es la facturación del despacho)
router.use(requireSession, requireAdmin);

// EL PLAN DE COBRANZA · 21-12-2026: hoy, control, casos, WhatsApp y acuerdos.
router.use('/plan', planRoutes);

router.get('/', listarCobros);                     // ?periodo=YYYY-MM&estado=... | ?folio=1576,1580

// GESTIÓN DE COBRANZA · 27-10-2026 (ver controllers/cobranza.controllers.js).
// Van antes de las rutas con :id para que «gestion» no se lea como un id.
router.get('/gestion/resumen', resumenGestion);              // último contacto, promesa, saldo a favor por empresa
router.get('/gestion/empresa/:empresaId', uuidValido('empresaId'), fichaEmpresa);
router.post('/gestion', registrarGestion);                   // nota, llamada, WhatsApp, correo o promesa
router.put('/gestion/:id/promesa', uuidValido('id'), cerrarPromesa);
router.post('/saldo-favor/:id/aplicar', uuidValido('id'), aplicarSaldoFavor);
router.get('/sugerencias-pago', sugerenciasDePago);          // qué pago por aprobar calza con cada factura
router.get('/indicadores', indicadoresCobranza);
router.get('/recordatorios-config', leerConfigRecordatorios);
router.put('/recordatorios-config', guardarConfigRecordatorios);
router.get('/posible-duplicado', posibleDuplicado);          // ?empresaId&periodo=YYYY-MM
router.get('/resumen', resumenCobros);             // KPIs + aviso del día 26
router.get('/historico', historicoCobros);         // últimos meses, para el dashboard
router.get('/control', controlDelMes);             // correos del mes + por emitir de meses anteriores
router.post('/generar', generarCobros);            // crea los POR_EMITIR del mes
router.post('/recalcular', recalcularMontos);      // recalcula montos desde el plan
router.put('/:id/emitir', uuidValido('id'), emitirCobro);            // registra folio + monto emitido
router.put('/:id/estado', uuidValido('id'), cambiarEstadoCobro);     // PAGADA | PENDIENTE_RECIBO | PENDIENTE_PAGO
router.put('/:id/monto', uuidValido('id'), editarMontoCobro);        // corrige el monto a mano
// Plan + precio por tramo, desde la revisión de la facturación masiva
router.get('/planes-tramos', listarPlanesConTramos);
router.put('/:id/plan', uuidValido('id'), cambiarPlanDesdeCobro);
// Orden de compra, crédito/débito y fecha de facturación. Los tres son
// opcionales y se pueden mandar por separado: lo que no viene, no se toca.
router.put('/:id/datos-facturacion', uuidValido('id'), editarDatosFacturacion);
// La forma de pago que viene marcada al emitir. Es de la organización, no de
// cada persona: lo que se factura es de la oficina.
router.put('/forma-pago-default', guardarFormaPagoDefault);

// PAGOS PARCIALES · el cliente que abona una parte y queda debiendo el resto.
// El monto va en pesos recibidos (con IVA), que es lo que transfiere.
router.get('/:id/abonos', uuidValido('id'), listarAbonos);
router.post('/:id/abonos', uuidValido('id'), registrarAbono);
// Borrar uno mal cargado: sin esto, un dígito de más se arregla en la base a mano.
router.delete('/:id/abonos/:abonoId', uuidValido('id'), uuidValido('abonoId'), eliminarAbono);

// Registrar el pago de un cliente completo, desde el CRM. Con ?soloVencidos=1
// salda únicamente los meses ya vencidos y deja lo que aún está en plazo.
router.put('/empresa/:empresaId/pagar', uuidValido('empresaId'), registrarPagoCliente);

// Conciliar el mes contra la planilla de cobranza: los que vienen en la
// planilla deben, el resto queda pagado. Arranca en modo SIMULACIÓN: sin
// `simular: false` no escribe nada.
router.post('/conciliar', conciliarCobranza);

// Facturación masiva (robot SII): previsualizar, disparar, seguir progreso y vincular folios
// Excel de revisión antes de facturar (23-10-2026): bajar, ver cambios, aplicar.
router.get('/revision-excel', descargarRevisionExcel);
router.post('/revision-excel/previsualizar', previsualizarRevisionExcel);
router.post('/revision-excel/aplicar', aplicarRevisionExcel);
router.get('/previsualizar-facturacion', previsualizarFacturacion);
router.post('/facturar-masivo', facturarCobrosMasivo);
router.get('/progreso', progresoFacturacion);
router.post('/vincular-folios', vincularFolios);

// Descuenta del ciclo las notas de crédito emitidas (anulaciones y rebajas)
router.post('/sincronizar-notas-credito', sincronizarNotasCredito);

export default router;
