import { Router } from 'express';
import {
    dashboard, libroDocumentos, cuentasPorCobrarPagar, libroHonorarios, libroActivos, libroInventario,
    libroRetiros, libroRemuneraciones, crearHonorario, editarHonorario, contabilizarHonorarios, crearActivo, darDeBajaActivo,
    eliminarActivo, crearProducto, crearMovimientoInventario, eliminarMovimientoInventario, crearRetiro, eliminarRetiro,
} from '../controllers/reporteria.controllers.js';
import { requireSession } from '../middleware/auth.js';
import { validarUuidParams } from '../middleware/uuid.middleware.js';

// Reportería contable: dashboard y libros auxiliares. Todas las rutas exigen
// `empresaId` (query o body) y la validan con empresaPermitida en el controlador.
const router = Router();
// Un id que no es UUID salta la ruta (404) en vez de reventar en Postgres (500).
validarUuidParams(router);
router.use(requireSession);

router.get('/dashboard', dashboard);
router.get('/libro/:libro', libroDocumentos);            // ventas | compras
router.get('/cuentas/:lado', cuentasPorCobrarPagar);     // cobrar (clientes) | pagar (proveedores)
router.get('/remuneraciones', libroRemuneraciones);

router.get('/honorarios', libroHonorarios);
router.post('/honorarios', crearHonorario);
router.post('/honorarios/contabilizar', contabilizarHonorarios); // las que trajo el SII, sin asiento
router.patch('/honorarios/:id', editarHonorario);         // pagar / anular

router.get('/activos', libroActivos);
router.post('/activos', crearActivo);
router.patch('/activos/:id/baja', darDeBajaActivo);
router.delete('/activos/:id', eliminarActivo);

router.get('/inventario', libroInventario);
router.post('/inventario/productos', crearProducto);
router.post('/inventario/productos/:id/movimientos', crearMovimientoInventario);
router.delete('/inventario/movimientos/:id', eliminarMovimientoInventario);

router.get('/retiros', libroRetiros);
router.post('/retiros', crearRetiro);
router.delete('/retiros/:id', eliminarRetiro);

export default router;
