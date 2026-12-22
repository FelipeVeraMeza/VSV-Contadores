import { Router } from 'express';
import { 
    getRentaMetrics, 
    getAnalisisRenta, 
    getCalculoImpuestos, 
    getAnalisisSocios, 
    getDeclaracionesRenta 
} from '../controllers/renta.controllers.js';
import { requireSession, requireAdmin, requireModulo } from "../middleware/auth.js";
import { uuidValido } from '../middleware/uuid.middleware.js';
import {
    panelRenta, respuestasRenta, clienteRenta, agregarNovedadRenta, marcarRevisadoRenta, cuentaDelEquipoRenta, clavesFormularioRenta, clavesAFichaRenta,
} from '../controllers/rentaFormulario.controllers.js';
import {
    agregarRenta, contratarRenta, cancelarRenta, linkPagoRenta, revisarPagoRenta, reintentarFacturaRenta, anotarFolioRenta,
    pagoRenta, abonosRenta, correosRenta, etapaRentaCliente, bienvenidaRenta, candidatasRenta, vistaRecordatorio, enviarRecordatorio, progresoRecordatorio,
    detalleExterna, altaExterna, descartarExternaRenta, respuestasExternas, vistaLinksBloque, enviarLinksBloque, progresoLinksBloque,
} from '../controllers/rentaServicio.controllers.js';


const router = Router();

router.use(requireSession);
router.use(requireAdmin);

router.get('/metrics', getRentaMetrics);
router.get('/analisis', getAnalisisRenta);
router.get('/calculo', getCalculoImpuestos);
router.get('/socios', getAnalisisSocios);
router.get('/declaraciones', getDeclaracionesRenta);

// El formulario del cliente y las novedades de la renta (04-12-2026).
router.get('/panel', panelRenta);
router.get('/respuestas', respuestasRenta);
router.get('/clientes/:empresaId', uuidValido('empresaId'), clienteRenta);
router.post('/clientes/:empresaId/novedades', uuidValido('empresaId'), agregarNovedadRenta);
router.post('/formularios/:id/revisado', uuidValido('id'), marcarRevisadoRenta);
router.post('/formularios/:id/cuenta', uuidValido('id'), cuentaDelEquipoRenta);
router.post('/formularios/:id/claves', uuidValido('id'), clavesFormularioRenta);
router.post('/formularios/:id/claves/a-ficha', uuidValido('id'), clavesAFichaRenta);

// La renta como servicio: contrato, link de pago, factura (04-12-2026).
router.get('/candidatas', candidatasRenta);
router.post('/clientes/:empresaId/servicio/agregar', uuidValido('empresaId'), agregarRenta);
router.post('/clientes/:empresaId/servicio/contratar', uuidValido('empresaId'), contratarRenta);
router.post('/clientes/:empresaId/servicio/cancelar', uuidValido('empresaId'), cancelarRenta);
router.post('/clientes/:empresaId/servicio/link', uuidValido('empresaId'), linkPagoRenta);
router.post('/clientes/:empresaId/servicio/revisar-pago', uuidValido('empresaId'), revisarPagoRenta);
router.post('/clientes/:empresaId/servicio/reintentar-factura', uuidValido('empresaId'), reintentarFacturaRenta);
router.post('/clientes/:empresaId/servicio/folio', uuidValido('empresaId'), anotarFolioRenta);
router.post('/clientes/:empresaId/servicio/pago', uuidValido('empresaId'), pagoRenta);
router.get('/clientes/:empresaId/abonos', uuidValido('empresaId'), abonosRenta);
router.get('/clientes/:empresaId/correos', uuidValido('empresaId'), correosRenta);
router.post('/clientes/:empresaId/servicio/etapa', uuidValido('empresaId'), etapaRentaCliente);
router.post('/clientes/:empresaId/servicio/bienvenida', uuidValido('empresaId'), bienvenidaRenta);

// Recordatorios: botón del equipo, prueba primero.
router.get('/recordatorios', vistaRecordatorio);
router.get('/recordatorios/progreso', progresoRecordatorio);
router.post('/recordatorios', enviarRecordatorio);
// Links de pago en bloque (10-12-2026): los seleccionados en el panel.
router.post('/links/vista', vistaLinksBloque);
router.get('/links/progreso', progresoLinksBloque);
router.post('/links', enviarLinksBloque);

// Externas: el formulario largo y el alta en el CRM.
router.get('/externas/respuestas', respuestasExternas);
router.get('/externas/:id', uuidValido('id'), detalleExterna);
router.post('/externas/:id/alta', uuidValido('id'), altaExterna);
router.post('/externas/:id/descartar', uuidValido('id'), descartarExternaRenta);

export default router;