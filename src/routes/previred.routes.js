// MÓDULO PREVIRED · ver src/controllers/previred.controllers.js
// Montado en /api/previred con requireSession + requireModulo('rrhh').
import { Router } from 'express';
import { uuidValido } from '../middleware/uuid.middleware.js';
import {
    listarPrevired, generarPrevired, crearPlanilla, detallePrevired, recargarLiquidaciones,
    agregarLineas, editarLinea, borrarLinea, validarPlanilla, archivoPrevired, cambiarEstadoPrevired,
    editarPlanilla, avisarPrevired, progresoAvisosPrevired, leerCredencialesPrevired, guardarCredencialesPrevired,
    comenzarPrevired, estadoMasivoPrevired, mesesPrevired,
} from '../controllers/previred.controllers.js';
// La ficha tributaria también trae lo de Previred (día de vencimiento, caja):
// quien trabaja Remuneraciones la necesita aunque no vea Contabilidad.
import { leerFicha, guardarFicha } from '../controllers/iva.controllers.js';

const router = Router();

router.get('/', listarPrevired);
router.post('/generar', generarPrevired);
router.post('/planillas', crearPlanilla);
router.get('/meses', mesesPrevired);
router.post('/estado-masivo', estadoMasivoPrevired);
router.post('/avisar', avisarPrevired);
router.get('/avisar/progreso', progresoAvisosPrevired);
router.get('/credenciales/:empresaId', uuidValido('empresaId'), leerCredencialesPrevired);
router.put('/credenciales/:empresaId', uuidValido('empresaId'), guardarCredencialesPrevired);
router.get('/ficha/:empresaId', uuidValido('empresaId'), leerFicha);
router.put('/ficha/:empresaId', uuidValido('empresaId'), guardarFicha);
router.patch('/lineas/:lineaId', uuidValido('lineaId'), editarLinea);
router.delete('/lineas/:lineaId', uuidValido('lineaId'), borrarLinea);

router.get('/:id', uuidValido('id'), detallePrevired);
router.patch('/:id', uuidValido('id'), editarPlanilla);
router.post('/:id/liquidaciones', uuidValido('id'), recargarLiquidaciones);
router.post('/:id/comenzar', uuidValido('id'), comenzarPrevired);
router.post('/:id/lineas', uuidValido('id'), agregarLineas);
router.post('/:id/validar', uuidValido('id'), validarPlanilla);
router.get('/:id/archivo', uuidValido('id'), archivoPrevired);
router.post('/:id/estado', uuidValido('id'), cambiarEstadoPrevired);

export default router;
