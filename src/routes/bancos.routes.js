import { Router } from 'express';
import {
    getConnectedBanks,
    getMovimientosBancarios,
    uploadCartola,
    connectBank,
    listarCuentas,
    crearCuenta,
    editarCuenta,
    archivarCuenta,
    sincronizarCuentaApi,
} from '../controllers/bancos.controllers.js';
import { requireSession } from '../middleware/auth.js';

const router = Router();

// Todas las rutas de bancos requieren sesión válida
router.use(requireSession);

// Las cuentas bancarias de la empresa (07-10-2026): BCI y cualquier otro banco,
// con la conexión guardada para no volver a ingresar la clave.
router.get('/cuentas', listarCuentas);
router.post('/cuentas', crearCuenta);
router.put('/cuentas/:id', editarCuenta);
router.delete('/cuentas/:id', archivarCuenta);
router.post('/cuentas/:id/sincronizar', sincronizarCuentaApi);

// Revisar si la empresa ya tiene el banco conectado
router.get('/connected', getConnectedBanks);

// Obtener los movimientos de la empresa (o de una cuenta: ?cuentaId=)
router.get('/movimientos', getMovimientosBancarios);

// Subir Excel a la empresa (o a una cuenta: ?cuentaId=)
router.post('/cartola', uploadCartola);

// Conectar robot a la empresa
router.post('/connect', connectBank);

export default router;
