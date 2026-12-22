// /api/cobros/plan · se monta DENTRO de cobros.routes.js: hereda sesión,
// organización, módulo de facturación, cartera completa y rol Administrador.
import { Router } from 'express';
import * as C from '../controllers/cobranzaPlan.controllers.js';

const router = Router();
router.get('/', C.verPlan);
router.put('/', C.guardarPlan);
router.get('/hoy', C.verHoy);
router.get('/control', C.verControl);
router.get('/whatsapp', C.verWhatsapp);
router.post('/whatsapp', C.enviarWhatsapp);
router.get('/contactos/:empresaId', C.verContactos);
router.post('/telefono', C.guardarTelefono);
router.post('/enlace-deuda', C.enlaceDeuda);
router.post('/casos', C.abrirCaso);
router.post('/casos/:id/aprobar', C.resolverCaso('aprobar'));
router.post('/casos/:id/rechazar', C.resolverCaso('rechazar'));
router.post('/casos/:id/cerrar', C.resolverCaso('cerrar'));
router.post('/acuerdos', C.crearAcuerdo);
router.put('/responsable', C.asignarResponsable);
router.get('/ficha/:empresaId', C.verFicha);
router.post('/comprobantes', C.subirComprobante);
router.get('/comprobantes/:id', C.bajarComprobante);
export default router;
