import { Router } from 'express'
import {
  getSesiones, crearSesion, getEstado, iniciar, cerrar, eliminarSesion, setAutoSesion,
  getConversaciones, getMensajes, enviarMensaje, setAutoConversacion,
  listarConocimiento, crearConocimiento, editarConocimiento, borrarConocimiento,
  obtenerIaConfig, guardarIaConfig,
  buscarContactos, iniciarConversacion, vincularCliente,
  listarPlantillas, guardarPlantilla, borrarPlantilla, descargarAdjunto,
  prospectosPorConfirmar, decidirProspectoConversacion, setProspectosModo, revisarProspectosWhatsapp, archivarProspectos,
} from '../controllers/whatsapp.controllers.js'
import { requireSession, requireAdmin } from '../middleware/auth.js'
import { uuidValido, validarUuidParams } from '../middleware/uuid.middleware.js'

const router = Router()
// Un id que no es UUID salta la ruta (404) en vez de reventar en Postgres (500).
validarUuidParams(router)

// Todas exigen sesión válida. El alcance (qué sesiones ve cada quien) se
// resuelve dentro del controlador: Administrador ve las de su organización,
// Cliente solo la de su empresa.

// Sesiones (números de WhatsApp)
router.get('/sesiones', requireSession, getSesiones)
router.post('/sesiones', requireSession, crearSesion)
router.get('/sesiones/:id/estado', requireSession, getEstado)
router.post('/sesiones/:id/iniciar', requireSession, iniciar)
router.post('/sesiones/:id/cerrar', requireSession, cerrar)
router.delete('/sesiones/:id', requireSession, eliminarSesion)
router.patch('/sesiones/:id/auto', requireSession, setAutoSesion)

// Conversaciones de una sesión
router.get('/sesiones/:id/conversaciones', requireSession, getConversaciones)
// Escribirle primero a un cliente desde el CRM (28-09-2026)
router.post('/sesiones/:id/conversaciones', requireSession, uuidValido('id'), iniciarConversacion)
router.get('/contactos', requireSession, buscarContactos)
router.patch('/conversaciones/:convId/cliente', requireSession, uuidValido('convId'), vincularCliente)
router.get('/plantillas', requireSession, listarPlantillas)
router.get('/adjuntos/:id', requireSession, uuidValido('id'), descargarAdjunto)
router.post('/plantillas', requireSession, guardarPlantilla)
router.put('/plantillas/:id', requireSession, uuidValido('id'), guardarPlantilla)
router.delete('/plantillas/:id', requireSession, uuidValido('id'), borrarPlantilla)

// Mensajes de una conversación
router.get('/conversaciones/:convId/mensajes', requireSession, getMensajes)
router.post('/conversaciones/:convId/mensajes', requireSession, enviarMensaje)
router.patch('/conversaciones/:convId/auto', requireSession, setAutoConversacion)

// ¿Es prospecto? (23-10-2026): la IA califica cada número nuevo; el dueño del
// WhatsApp confirma o descarta. Revisar y archivar los viejos: solo administrador.
router.get('/prospectos/por-confirmar', requireSession, prospectosPorConfirmar)
router.post('/conversaciones/:convId/prospecto', requireSession, uuidValido('convId'), decidirProspectoConversacion)
router.patch('/sesiones/:id/prospectos-modo', requireSession, uuidValido('id'), setProspectosModo)
router.post('/prospectos/revisar', requireSession, requireAdmin, revisarProspectosWhatsapp)
router.post('/prospectos/archivar', requireSession, requireAdmin, archivarProspectos)

// ---------------------------------------------------------------------------
// Conocimiento y configuración de la IA
// ---------------------------------------------------------------------------
// Van con requireAdmin, a diferencia del resto: lo que se escribe acá es lo que
// el bot le va a decir a TODOS los clientes de la organización. Un Cliente
// puede ver su propio chat, no reescribir lo que la oficina responde.
//
// El uuidValido evita que un id con cualquier cosa llegue al SQL y devuelva un
// 500 en vez de un 404.
router.get('/conocimiento', requireSession, requireAdmin, listarConocimiento)
router.post('/conocimiento', requireSession, requireAdmin, crearConocimiento)
router.patch('/conocimiento/:id', requireSession, requireAdmin, uuidValido('id'), editarConocimiento)
router.delete('/conocimiento/:id', requireSession, requireAdmin, uuidValido('id'), borrarConocimiento)

router.get('/ia-config', requireSession, requireAdmin, obtenerIaConfig)
router.put('/ia-config', requireSession, requireAdmin, guardarIaConfig)

export default router
