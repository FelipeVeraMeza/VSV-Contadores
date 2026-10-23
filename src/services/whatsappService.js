import { fetchWithAuth } from './apiClient';

// ----- Sesiones (números de WhatsApp) -----
export const getSesionesApi = (sessionId) =>
  fetchWithAuth('/whatsapp/sesiones', sessionId);

export const crearSesionApi = (sessionId, { nombre, empresaId = null }) =>
  fetchWithAuth('/whatsapp/sesiones', sessionId, {
    method: 'POST',
    body: { nombre, empresaId },
  });

export const getEstadoSesionApi = (sessionId, sesionId) =>
  fetchWithAuth(`/whatsapp/sesiones/${sesionId}/estado`, sessionId);

export const iniciarSesionApi = (sessionId, sesionId) =>
  fetchWithAuth(`/whatsapp/sesiones/${sesionId}/iniciar`, sessionId, { method: 'POST' });

export const cerrarSesionApi = (sessionId, sesionId) =>
  fetchWithAuth(`/whatsapp/sesiones/${sesionId}/cerrar`, sessionId, { method: 'POST' });

export const eliminarSesionApi = (sessionId, sesionId) =>
  fetchWithAuth(`/whatsapp/sesiones/${sesionId}`, sessionId, { method: 'DELETE' });

export const setAutoSesionApi = (sessionId, sesionId, activo) =>
  fetchWithAuth(`/whatsapp/sesiones/${sesionId}/auto`, sessionId, {
    method: 'PATCH',
    body: { activo },
  });

// ----- Conversaciones y mensajes -----
// ¿Es prospecto? · 23-10-2026 (ver src/lib/calificacionWhatsapp.js).
export const decidirProspectoWaApi = (sessionId, conversacionId, { decision, necesidad, proximo, motivo } = {}) =>
  fetchWithAuth(`/whatsapp/conversaciones/${conversacionId}/prospecto`, sessionId, { method: 'POST', body: { decision, necesidad, proximo, motivo } });
export const setProspectosModoApi = (sessionId, sesionId, modo) =>
  fetchWithAuth(`/whatsapp/sesiones/${sesionId}/prospectos-modo`, sessionId, { method: 'PATCH', body: { modo } });
export const prospectosPorConfirmarApi = (sessionId) =>
  fetchWithAuth('/whatsapp/prospectos/por-confirmar', sessionId);
export const revisarProspectosWaApi = (sessionId) =>
  fetchWithAuth('/whatsapp/prospectos/revisar', sessionId, { method: 'POST', body: {} });
export const archivarProspectosWaApi = (sessionId, personaIds, motivo) =>
  fetchWithAuth('/whatsapp/prospectos/archivar', sessionId, { method: 'POST', body: { personaIds, motivo } });

export const getConversacionesApi = (sessionId, sesionId) =>
  fetchWithAuth(`/whatsapp/sesiones/${sesionId}/conversaciones`, sessionId);

export const getMensajesApi = (sessionId, conversacionId) =>
  fetchWithAuth(`/whatsapp/conversaciones/${conversacionId}/mensajes`, sessionId);

export const enviarMensajeApi = (sessionId, conversacionId, texto) =>
  fetchWithAuth(`/whatsapp/conversaciones/${conversacionId}/mensajes`, sessionId, {
    method: 'POST',
    body: { texto },
  });

export const setAutoConversacionApi = (sessionId, conversacionId, activo) =>
  fetchWithAuth(`/whatsapp/conversaciones/${conversacionId}/auto`, sessionId, {
    method: 'PATCH',
    body: { activo },
  });

// ----- Iniciar chats desde el CRM (28-09-2026) -----
export const buscarContactosWaApi = (sessionId, q) =>
  fetchWithAuth(`/whatsapp/contactos?q=${encodeURIComponent(q || '')}`, sessionId);

export const iniciarConversacionApi = (sessionId, sesionId, { telefono, nombre, empresaId, texto }) =>
  fetchWithAuth(`/whatsapp/sesiones/${sesionId}/conversaciones`, sessionId, {
    method: 'POST',
    body: { telefono, nombre, empresaId, texto },
  });

export const vincularClienteWaApi = (sessionId, conversacionId, empresaId) =>
  fetchWithAuth(`/whatsapp/conversaciones/${conversacionId}/cliente`, sessionId, {
    method: 'PATCH',
    body: { empresaId },
  });

// ----- Plantillas editables -----
export const getPlantillasWaApi = (sessionId) =>
  fetchWithAuth('/whatsapp/plantillas', sessionId);

export const guardarPlantillaWaApi = (sessionId, { id, nombre, contenido }) =>
  fetchWithAuth(id ? `/whatsapp/plantillas/${id}` : '/whatsapp/plantillas', sessionId, {
    method: id ? 'PUT' : 'POST',
    body: { nombre, contenido },
  });

export const borrarPlantillaWaApi = (sessionId, id) =>
  fetchWithAuth(`/whatsapp/plantillas/${id}`, sessionId, { method: 'DELETE' });

// ----- Archivos que llegan por WhatsApp (28-09-2026) -----
// Se piden con la sesión (fetch) y no con <img src>: la ruta exige autenticación.
export const descargarAdjuntoWaApi = (sessionId, adjuntoId) =>
  fetchWithAuth(`/whatsapp/adjuntos/${adjuntoId}`, sessionId);
