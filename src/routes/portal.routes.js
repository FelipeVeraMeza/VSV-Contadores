import { Router } from 'express';
import { requireSession } from '../middleware/auth.js';
import { envioMasivoLimiter, pedidoClienteLimiter, portalClienteLimiter } from '../config/security.js';
import { resumen, banco, ficha, emitirFactura, progreso, receptores, pedirCambio } from '../controllers/portal.controllers.js';
import { listarReunionesCliente, agendarReunionCliente, enviarGastosMenores, cancelarReunionCliente, reagendarReunionCliente } from '../controllers/portalAgenda.controllers.js';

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
router.get('/empresas/:id/banco', banco);
// Emitir es un documento tributario real: mismo freno que los envíos masivos.
router.post('/empresas/:id/facturas', envioMasivoLimiter, emitirFactura);
router.get('/progreso', progreso);
router.get('/empresas/:id/receptores', receptores);
// Cada pedido es un ticket y un aviso para la oficina: con freno propio.
router.post('/empresas/:id/pedidos', pedidoClienteLimiter, pedirCambio);
// Reuniones y gastos menores desde su Inicio (10-11-2026). Entrar y salir de
// la sala usan /api/reuniones/:id/entrar|salir (ver RUTAS_DEL_CLIENTE).
router.get('/reuniones', listarReunionesCliente);
router.post('/empresas/:id/reuniones', portalClienteLimiter, agendarReunionCliente);
router.post('/reuniones/:id/cancelar', portalClienteLimiter, cancelarReunionCliente);
router.patch('/reuniones/:id', portalClienteLimiter, reagendarReunionCliente);
router.post('/empresas/:id/gastos-menores', portalClienteLimiter, enviarGastosMenores);

export default router;
