// MÓDULO IVA (F29) · ver src/controllers/iva.controllers.js
// Montado en /api/iva con requireSession + requireModulo('contabilidad').
import { Router } from 'express';
import { requireAdmin } from '../middleware/auth.js';
import { uuidValido } from '../middleware/uuid.middleware.js';
import {
    listarF29, generarF29, detalleF29, recalcularF29, editarF29, cambiarEstadoF29, estadoMasivoF29,
    vistaAvisoF29, avisarF29, progresoAvisosF29, extraerF29, progresoExtraccionF29,
    leerFicha, guardarFicha, leerIndicadores, guardarIndicadores, comenzarF29, mesesF29,
    problemasExtraccionF29, guardarClaveSiiF29, tasasPpmF29, guardarTasasPpmF29,
    leerPropuestaSiiF29, progresoPropuestaSiiF29, procesarF29, progresoProcesoF29,
} from '../controllers/iva.controllers.js';

const router = Router();

router.get('/', listarF29);
router.post('/generar', generarF29);
router.get('/meses', mesesF29);
router.post('/estado-masivo', estadoMasivoF29);
router.post('/avisar', avisarF29);
router.get('/avisar/progreso', progresoAvisosF29);
// Entrar al SII con la clave de cada cliente: solo administradores, igual que
// la sincronización manual (/api/sincronizar-sii).
router.post('/extraer', requireAdmin, extraerF29);
router.get('/extraer/progreso', progresoExtraccionF29);
// «Iniciar en el SII» de varias a la vez (15-12-2026): extraer + honorarios +
// propuesta, 4 empresas a la vez. Solo administradores, como extraer. Nunca envía.
router.post('/procesar', requireAdmin, procesarF29);
router.get('/procesar/progreso', progresoProcesoF29);
// Cuáles fallaron en su última extracción y por qué (clave rechazada, sin clave…).
router.get('/extraer/problemas', problemasExtraccionF29);
// La clave nueva del SII desde el aviso de «clave rechazada». Solo administradores,
// igual que extraer: es la clave con la que el robot entra al SII del cliente.
router.put('/clave-sii/:empresaId', requireAdmin, uuidValido('empresaId'), guardarClaveSiiF29);
// La tasa de PPM (código 115) de todos los clientes del mes, para cargarlas de
// una vez. Escribe en la ficha igual que PUT /ficha, que no pide administrador.
router.get('/ppm', tasasPpmF29);
router.put('/ppm', guardarTasasPpmF29);
router.get('/indicadores', leerIndicadores);
// La UTM y la UF son nacionales y las comparten todas las organizaciones.
router.put('/indicadores', requireAdmin, guardarIndicadores);
router.get('/ficha/:empresaId', uuidValido('empresaId'), leerFicha);
router.put('/ficha/:empresaId', uuidValido('empresaId'), guardarFicha);

// La propuesta F29 del SII (14-12-2026): entra con la clave del cliente, como
// extraer, así que solo administradores. Solo LEE: nunca envía la declaración.
router.post('/:id/propuesta-sii', requireAdmin, uuidValido('id'), leerPropuestaSiiF29);
router.get('/:id/propuesta-sii/progreso', uuidValido('id'), progresoPropuestaSiiF29);
router.get('/:id', uuidValido('id'), detalleF29);
router.patch('/:id', uuidValido('id'), editarF29);
router.post('/:id/recalcular', uuidValido('id'), recalcularF29);
router.post('/:id/comenzar', uuidValido('id'), comenzarF29);
router.post('/:id/estado', uuidValido('id'), cambiarEstadoF29);
router.get('/:id/aviso', uuidValido('id'), vistaAvisoF29);

export default router;
