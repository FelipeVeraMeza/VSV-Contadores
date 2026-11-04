import { Router } from 'express';
import { requireSession } from '../middleware/auth.js';
import { envioMasivoLimiter, pedidoClienteLimiter } from '../config/security.js';
import { resumen, ficha, emitirFactura, progreso, receptores, pedirCambio } from '../controllers/portal.controllers.js';

// Lo que la página necesita para una cuenta de CLIENTE y no existía para la
// oficina: el resumen de compras y ventas del Dashboard, la ficha en solo
// lectura del CRM y emitir a nombre de su propia empresa. El resto (la lista
// de empresas, el CRM, el historial) usa las rutas de siempre, que ya recortan
// por `audita` (ver RUTAS_DEL_CLIENTE en middleware/auth.js).
const router = Router();

// Solo del rol Cliente. Abrirle esto al equipo le dejaría emitir a nombre de un
// cliente desde una pantalla pensada para el cliente.
const soloCliente = (req, res, next) => {
    if (req.user?.rol !== 'Cliente') {
        return res.status(403).json({ success: false, message: 'Esta sección es para las cuentas de cliente.' });
    }
    next();
};

router.use(requireSession, soloCliente);

router.get('/empresas/:id/resumen', resumen);
router.get('/empresas/:id/ficha', ficha);
// Emitir es un documento tributario real: mismo freno que los envíos masivos.
router.post('/empresas/:id/facturas', envioMasivoLimiter, emitirFactura);
router.get('/progreso', progreso);
router.get('/empresas/:id/receptores', receptores);
// Cada pedido es un ticket y un aviso para la oficina: con freno propio.
router.post('/empresas/:id/pedidos', pedidoClienteLimiter, pedirCambio);

export default router;
