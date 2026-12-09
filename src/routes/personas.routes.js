import { Router } from 'express';
import {
    crearPersona, listarPersonas, buscarDuplicadosCRM,
    obtenerPersona, actualizarPersona, agregarNotaPersona, cambiarEstadoPersona, eliminarPersona,
    catalogosCRM, empresasLista, editarNotaPersona, eliminarNotaPersona, asociarEmpresa, desasociarEmpresa, fusionarPersona, crearEmpresaParaPersona,
    listarAcciones, crearAccion, completarAccion, eliminarAccion, crearServicioCRM
} from '../controllers/personas.controllers.js';
import { previsualizarImportacion, importarProspectos } from '../controllers/importarProspectos.controllers.js';
import { requireSession } from '../middleware/auth.js';
import { listarCotizaciones, crearCotizacion, enviarCotizacion, cambiarEstadoCotizacion } from '../controllers/cotizaciones.controllers.js';
import { uuidValido } from '../middleware/uuid.middleware.js';
import { validarUuidParams } from '../middleware/uuid.middleware.js';
import {
    tableroProspectos, cupoWhatsapp, registrarIntento, perderLote, revivirLote, repartirAtrasados,
    editarLote, guardarNecesidades, conversacionWhatsapp, papelera, restaurar, metricasProspectos,
    posiblesDuplicados, guardarExtra, tramosPlanes,
} from '../controllers/prospectos.controllers.js';

const router = Router();
// Un id que no es UUID salta la ruta (404) en vez de reventar en Postgres (500).
validarUuidParams(router);

// Importar desde planilla. Van ANTES de /:id para que "importar" no se lea
// como el id de una persona.
router.post('/importar/previsualizar', requireSession, previsualizarImportacion);
router.post('/importar', requireSession, importarProspectos);

router.get('/', requireSession, listarPersonas);
router.post('/', requireSession, crearPersona);
router.get('/duplicados', requireSession, buscarDuplicadosCRM);
router.get('/catalogos', requireSession, catalogosCRM);
router.post('/catalogos/servicio', requireSession, crearServicioCRM);   // crear servicio al vuelo (#4)
router.get('/empresas-lista', requireSession, empresasLista);

// PROSPECTOS · el tablero de venta (08-12-2026, docs/prospectos-requerimientos.md).
// Antes de /:id para que «prospectos» y «papelera» no se lean como un id.
router.get('/prospectos', requireSession, tableroProspectos);
router.get('/prospectos/cupo', requireSession, cupoWhatsapp);
router.get('/prospectos/metricas', requireSession, metricasProspectos);
router.get('/prospectos/tramos', requireSession, tramosPlanes);
router.post('/prospectos/perder', requireSession, perderLote);
router.post('/prospectos/revivir', requireSession, revivirLote);
router.post('/prospectos/repartir', requireSession, repartirAtrasados);
router.post('/prospectos/lote', requireSession, editarLote);
router.post('/prospectos/necesidades', requireSession, guardarNecesidades);
router.get('/papelera', requireSession, papelera);

router.patch('/notas/:notaId', requireSession, uuidValido('notaId'), editarNotaPersona);
router.delete('/notas/:notaId', requireSession, uuidValido('notaId'), eliminarNotaPersona);

// Agenda de acciones del prospecto (#5/#6/#7). Las de :accionId van antes de /:id.
router.patch('/acciones/:accionId', requireSession, uuidValido('accionId'), completarAccion);
router.delete('/acciones/:accionId', requireSession, uuidValido('accionId'), eliminarAccion);

router.get('/:id', requireSession, uuidValido('id'), obtenerPersona);
router.put('/:id', requireSession, uuidValido('id'), actualizarPersona);
router.post('/:id/notas', requireSession, uuidValido('id'), agregarNotaPersona);
router.get('/:id/acciones', requireSession, uuidValido('id'), listarAcciones);
router.post('/:id/acciones', requireSession, uuidValido('id'), crearAccion);
router.put('/:id/estado', requireSession, uuidValido('id'), cambiarEstadoPersona);
router.delete('/:id', requireSession, uuidValido('id'), eliminarPersona);
router.post('/:id/empresas', requireSession, uuidValido('id'), asociarEmpresa);
router.post('/:id/empresas/nueva', requireSession, uuidValido('id'), crearEmpresaParaPersona);
router.delete('/:id/empresas/:empresaId', requireSession, uuidValido('id', 'empresaId'), desasociarEmpresa);
router.post('/:id/fusionar', requireSession, uuidValido('id'), fusionarPersona);
router.post('/:id/intento', requireSession, uuidValido('id'), registrarIntento);
router.get('/:id/whatsapp', requireSession, uuidValido('id'), conversacionWhatsapp);
router.get('/:id/posibles-duplicados', requireSession, uuidValido('id'), posiblesDuplicados);
router.put('/:id/extra', requireSession, uuidValido('id'), guardarExtra);
router.post('/:id/restaurar', requireSession, uuidValido('id'), restaurar);
// Cotizaciones del prospecto (01-12-2026, VENTA · Cotizaciones).
router.get('/:id/cotizaciones', requireSession, uuidValido('id'), listarCotizaciones);
router.post('/:id/cotizaciones', requireSession, uuidValido('id'), crearCotizacion);
router.post('/:id/cotizaciones/:cid/enviar', requireSession, uuidValido('id', 'cid'), enviarCotizacion);
router.put('/:id/cotizaciones/:cid/estado', requireSession, uuidValido('id', 'cid'), cambiarEstadoCotizacion);

export default router;
