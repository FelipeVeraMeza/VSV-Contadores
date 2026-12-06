// Envío de correos personalizados a un conjunto de clientes.
// Todo pide sesión y rol Administrador: escribirle a la cartera completa es una
// acción sobre los clientes de la firma, no sobre una empresa propia.
import { Router } from 'express';
import {
    camposDisponibles, previewCampana, enviarCampana, progresoCampana,
    listarPlantillasCorreo, guardarPlantillaCorreo, eliminarPlantillaCorreo,
    miPerfilCorreo, guardarPerfilCorreo,
    detenerCampanaController, historialCampanas, detalleCampana, enviosDeEmpresa, cancelarCampana,
    listarBajas, quitarBaja, cuotaController, empresasConImpaga,
} from '../controllers/correos.controllers.js';
import {
    listarBandeja, detalleCorreoRecibido, marcarCorreoRecibido,
    sincronizarBandejaController, progresoBandeja, responderCorreoRecibido,
    listarEnviados, detalleEnviado,
} from '../controllers/bandeja.controllers.js';
import * as auto from '../controllers/correoReglas.controllers.js';
import { segmentosCorreo } from '../controllers/segmentosCorreo.controllers.js';
import { requireAdmin } from '../middleware/auth.js';
import { uuidValido } from '../middleware/uuid.middleware.js';
import { envioMasivoLimiter } from '../config/security.js';
import { validarUuidParams } from '../middleware/uuid.middleware.js';

const router = Router();
// Un id que no es UUID salta la ruta (404) en vez de reventar en Postgres (500).
validarUuidParams(router);

// Qué datos se pueden insertar en el texto ({{empresa}}, {{plan}}, …).
router.get('/campos', camposDisponibles);

// Los grupos de clientes para los «Casos» de Correo Masivo.
router.get('/segmentos', requireAdmin, segmentosCorreo);

// Correo → Automático (05-12-2026).
router.get('/reglas', requireAdmin, auto.verReglas);
router.put('/reglas/:clave', requireAdmin, auto.cambiarRegla);
router.get('/informe', requireAdmin, auto.informe);
router.post('/redactar', requireAdmin, auto.redactar);
router.get('/aprobaciones', requireAdmin, auto.verAprobaciones);
router.post('/aprobaciones/:id', requireAdmin, auto.decidirAprobacion);
router.get('/versiones', requireAdmin, auto.versiones);
router.post('/versiones/:id/restaurar', requireAdmin, auto.restaurarVersion);
router.get('/archivos', requireAdmin, auto.archivos);
router.post('/archivos', requireAdmin, auto.guardarArchivo);
router.get('/archivos/:id', requireAdmin, auto.archivo);
router.delete('/archivos/:id', requireAdmin, auto.borrarArchivo);

// Cuántos correos quedan hoy. Se consulta al entrar y después de cada envío.
router.get('/cuota', requireAdmin, cuotaController);

// Qué recibiría cada empresa. NO manda nada, así que no lleva limitador.
router.post('/campana/preview', requireAdmin, previewCampana);

// El envío de verdad. Con el mismo limitador que el resto de los envíos
// masivos: 5 cada 15 minutos alcanzan de sobra y cortan el doble clic.
router.post('/campana', requireAdmin, envioMasivoLimiter, enviarCampana);

router.get('/campana/progreso', requireAdmin, progresoCampana);

// Detener lo que falta. Sin limitador: es el botón de pánico y tiene que
// responder siempre, incluso si se apretó varias veces por nervios.
router.post('/campana/detener', requireAdmin, detenerCampanaController);

// Registro: qué se envió, a quién y con qué resultado.
router.get('/campanas', requireAdmin, historialCampanas);
router.get('/campanas/:id', requireAdmin, uuidValido('id'), detalleCampana);
router.post('/campanas/:id/cancelar', requireAdmin, uuidValido('id'), cancelarCampana);
// «¿le llegó a este cliente?» — la pregunta que motivó todo el registro.
router.get('/empresa/:empresaId/envios', requireAdmin, uuidValido('empresaId'), enviosDeEmpresa);

// Quiénes tienen facturas sin pagar. Para marcarlas de una en vez de buscarlas
// a mano entre toda la cartera, que es donde se cuela el «le cobré a uno que ya
// había pagado».
router.get('/impagas', requireAdmin, empresasConImpaga);

// Quiénes pidieron no recibir más, y reactivar a alguien a mano.
router.get('/bajas', requireAdmin, listarBajas);
router.post('/bajas/quitar', requireAdmin, quitarBaja);

// Mi remitente y mi firma. Cada uno manda desde su propia dirección: si el
// cliente responde, le responde a quien le escribió y no siempre a Matías.
router.get('/mi-perfil', requireAdmin, miPerfilCorreo);
router.put('/mi-perfil', requireAdmin, guardarPerfilCorreo);

// Plantillas. Cada uno ve LAS SUYAS más las que el equipo compartió.
router.get('/plantillas', requireAdmin, listarPlantillasCorreo);
router.post('/plantillas', requireAdmin, guardarPlantillaCorreo);
router.put('/plantillas/:id', requireAdmin, uuidValido('id'), guardarPlantillaCorreo);
router.delete('/plantillas/:id', requireAdmin, uuidValido('id'), eliminarPlantillaCorreo);

// ---------------------------------------------------------------------------
// BANDEJA DE ENTRADA · lo que contestan los clientes, leído por IMAP
// ---------------------------------------------------------------------------
// Cuelga de `/api/correos` para no partir los permisos: es el mismo módulo
// —hablarle al cliente— y así hereda el `requireModulo('crm')` del montaje.
// El `requireAdmin` va igual que el resto: la casilla es de la firma completa.
//
// OJO CON EL ORDEN: `/bandeja/progreso` tiene que ir ANTES que `/bandeja/:id`,
// o Express tomaría «progreso» como si fuera un id y respondería 404.
router.get('/bandeja', requireAdmin, listarBandeja);
router.get('/bandeja/progreso', requireAdmin, progresoBandeja);
router.post('/bandeja/sincronizar', requireAdmin, sincronizarBandejaController);
router.get('/bandeja/:id', requireAdmin, uuidValido('id'), detalleCorreoRecibido);
router.patch('/bandeja/:id', requireAdmin, uuidValido('id'), marcarCorreoRecibido);
// Responder y reenviar. Sale por la misma vía y con el remitente de quien
// contesta, para que la respuesta no quede fuera del sistema.
router.post('/bandeja/:id/responder', requireAdmin, uuidValido('id'), responderCorreoRecibido);

// Enviados, en lista plana: una fila por correo en vez de agrupados por
// campaña. La vista por campaña sigue en `/campanas`.
router.get('/enviados', requireAdmin, listarEnviados);
router.get('/enviados/:id', requireAdmin, uuidValido('id'), detalleEnviado);

export default router;
