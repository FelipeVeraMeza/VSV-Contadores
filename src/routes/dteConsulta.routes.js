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
import { requireSession, requireModulo } from "../middleware/auth.js";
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
// Escribir asientos es contabilidad (S5, 01-12-2026): leer el historial lo usa
// también Facturación, pero crear, editar o borrar movimientos exige el módulo.
const soloContabilidad = requireModulo('contabilidad');
dteConsultaRoutes.post('/movimiento', requireSession, soloContabilidad, crearMovimientoManual);
dteConsultaRoutes.put('/movimiento/:id', requireSession, soloContabilidad, editarMovimiento);
dteConsultaRoutes.delete('/movimiento/:id', requireSession, soloContabilidad, eliminarMovimiento);
// Deshace la contabilización sin borrar el documento (vuelve a "Pendiente").
dteConsultaRoutes.delete('/movimiento/:id/asiento', requireSession, soloContabilidad, descontabilizarMovimiento);

export default dteConsultaRoutes;