import { Router } from 'express';
import { requireSession, requireAdmin } from '../middleware/auth.js';
import { listarConocimiento, ensenar, olvidar } from '../controllers/conocimiento.controllers.js';
import { conversar, olvidarConversacion, estado, transcribir, confirmarAccion, cancelarAccion, resumenDelDia, entrenarModelo } from '../controllers/asistente.controllers.js';
import {
  estadoMemoria, leerBase, crearEntrada, corregirEntrada, revisarEntrada, retirarEntrada,
  leerReglas, ensenarRegla, olvidarRegla,
  leerEjemplos, proponerEjemplo, decidirEjemplo, ejemplosParaEntrenar,
  registrarInteraccion, panelDeErrores,
  leerModelos, leerArtefacto, guardarCandidato, activarModelo, descartarModelo,
  cargarSemilla,
} from '../controllers/iaMemoria.controllers.js';

const router = Router();

// VSV AI ES SOLO PARA ADMINISTRADORES (04-11-2026, decisión de Felipe): la pregunta,
// lo que se le enseña y el panel. Las herramientas igual vuelven a pasar por sus
// propias rutas, con sus requireModulo; esto se decide antes, una sola vez, y deja
// cerrada para los demás roles cualquier ruta que se agregue acá mañana.
router.use(requireSession, requireAdmin);

router.get('/estado', estado);                              // ¿puede responder ahora?
router.post('/chat', conversar);                            // la consulta
router.post('/transcribir', transcribir);                   // voz → texto
router.post('/resumen', resumenDelDia);                     // el asistente habla primero
router.post('/acciones/:id/confirmar', confirmarAccion);    // ejecutar lo que se mostró
router.post('/acciones/:id/cancelar', cancelarAccion);
router.delete('/chat/:conversacionId', olvidarConversacion); // borrar el hilo

// Lo que el equipo le enseña. Lo usa VSV AI (con la sesión de quien pregunta)
// y la vista «Lo que sé» del panel. Vive en la base de VSV PRO: VSV AI no
// tiene base propia y su memoria se borra al reiniciar.
router.get('/conocimiento', listarConocimiento);
router.post('/conocimiento', ensenar);
router.delete('/conocimiento/:id', olvidar);

// La memoria del motor propio: base, reglas, ejemplos, preguntas y modelos. Lo usa
// VSV AI con la sesión de quien pregunta y el panel «Lo que sé».
router.get('/ia/estado', estadoMemoria);
router.get('/ia/base', leerBase);
router.post('/ia/base', crearEntrada);
router.put('/ia/base/:id', corregirEntrada);
router.post('/ia/base/:id/revisar', revisarEntrada);
router.delete('/ia/base/:id', retirarEntrada);
router.get('/ia/reglas', leerReglas);
router.post('/ia/reglas', ensenarRegla);
router.delete('/ia/reglas/:id', olvidarRegla);
router.get('/ia/ejemplos', leerEjemplos);
router.post('/ia/ejemplos', proponerEjemplo);
router.get('/ia/ejemplos/entrenamiento', ejemplosParaEntrenar);
router.post('/ia/ejemplos/:id/aprobar', decidirEjemplo('aprobado'));
router.post('/ia/ejemplos/:id/rechazar', decidirEjemplo('rechazado'));
router.post('/ia/interacciones', registrarInteraccion);
router.get('/ia/errores', panelDeErrores);
router.get('/ia/modelos', leerModelos);
router.post('/ia/modelos', guardarCandidato);
router.post('/ia/modelos/entrenar', entrenarModelo);
router.get('/ia/modelos/:id/artefacto', leerArtefacto);
router.post('/ia/modelos/:id/activar', activarModelo);
router.post('/ia/modelos/:id/descartar', descartarModelo);
router.post('/ia/semilla', cargarSemilla);

export default router;
