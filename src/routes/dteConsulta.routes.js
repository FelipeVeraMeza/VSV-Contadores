import { Router } from "express";
import {
    consultarHistorialBunkerController,
    consultarComprasBunkerController,
    crearMovimientoManual,
    eliminarMovimiento,
    descontabilizarMovimiento,
    editarMovimiento,
    detalleDocumentoController,
} from "../controllers/dteConsulta.controllers.js";
import { requireSession } from "../middleware/auth.js";
// A quién se le manda una factura por WhatsApp (FACTURADOR, 18-09-2026).
import { destinosWhatsapp } from "../controllers/whatsappFactura.controllers.js";

const dteConsultaRoutes = Router();

// Exigen sesión: sin ella cualquiera podía descargar las compras y ventas de todas
// las empresas, y además hace falta req.user para acotar a su organización.
dteConsultaRoutes.get('/historial', requireSession, consultarHistorialBunkerController);
dteConsultaRoutes.get('/compras', requireSession, consultarComprasBunkerController);
// Ficha de un documento: cobro, notas que lo anulan, envíos, contabilidad y caja.
dteConsultaRoutes.get('/documento/:id', requireSession, detalleDocumentoController);
// Los números de un cliente, normalizados, para elegir a cuál mandarle la factura.
// No envía nada: abre el chat y la persona adjunta el PDF (decisión de Mati, P5).
dteConsultaRoutes.get('/whatsapp-destinos', requireSession, destinosWhatsapp);
dteConsultaRoutes.post('/movimiento', requireSession, crearMovimientoManual);
dteConsultaRoutes.put('/movimiento/:id', requireSession, editarMovimiento);
dteConsultaRoutes.delete('/movimiento/:id', requireSession, eliminarMovimiento);
// Deshace la contabilización sin borrar el documento (vuelve a "Pendiente").
dteConsultaRoutes.delete('/movimiento/:id/asiento', requireSession, descontabilizarMovimiento);

export default dteConsultaRoutes;