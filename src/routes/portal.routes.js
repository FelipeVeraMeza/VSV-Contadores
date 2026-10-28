import { Router } from 'express';
import { requireSession } from '../middleware/auth.js';
import { envioMasivoLimiter } from '../config/security.js';
import { misEmpresas, resumen, ficha, historial, emitirFactura, progreso } from '../controllers/portal.controllers.js';

const router = Router();

// El portal es SOLO del rol Cliente. El equipo tiene sus módulos; abrirle esto
// también le dejaría emitir a nombre de un cliente desde una pantalla pensada
// para el cliente, con sus propias claves del SII.
const soloCliente = (req, res, next) => {
    if (req.user?.rol !== 'Cliente') {
        return res.status(403).json({ success: false, message: 'El portal es para las cuentas de cliente.' });
    }
    next();
};

router.use(requireSession, soloCliente);

router.get('/empresas', misEmpresas);
router.get('/empresas/:id/resumen', resumen);
router.get('/empresas/:id/ficha', ficha);
router.get('/empresas/:id/facturas', historial);
// Emitir es un documento tributario real: mismo freno que los envíos masivos.
router.post('/empresas/:id/facturas', envioMasivoLimiter, emitirFactura);
router.get('/progreso', progreso);

export default router;
