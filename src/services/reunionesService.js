import { fetchWithAuth } from './apiClient';

// Reuniones. El servidor solo maneja el contexto —quién, cuándo, de qué
// cliente, qué se acordó—; el video lo sirve Jitsi directamente entre los
// navegadores (ver SalaJitsi.jsx).

export const listarReunionesApi = (sessionId, { cuando = 'proximas', personaId, tareaId, desde, hasta } = {}) => {
  const qs = new URLSearchParams({ cuando });
  if (personaId) qs.set('personaId', personaId);
  if (tareaId) qs.set('tareaId', tareaId);
  // El calendario pide un rango de fechas: necesita el mes entero, con las
  // pasadas y las futuras juntas, que es lo que 'proximas' y 'pasadas' separan.
  if (desde) qs.set('desde', desde);
  if (hasta) qs.set('hasta', hasta);
  return fetchWithAuth(`/reuniones?${qs.toString()}`, sessionId);
};

// Mover una reunión a otra fecha, conservando notas, invitados y la sala.
export const reagendarReunionApi = (sessionId, id, { iniciaAt, duracionMin }) =>
  fetchWithAuth(`/reuniones/${id}/reagendar`, sessionId, {
    method: 'PATCH',
    body: JSON.stringify({ iniciaAt, duracionMin }),
  });

export const obtenerReunionApi = (sessionId, id) =>
  fetchWithAuth(`/reuniones/${id}`, sessionId);

export const crearReunionApi = (sessionId, datos) =>
  fetchWithAuth('/reuniones', sessionId, { method: 'POST', body: datos });

// Devuelve el nombre de la sala. Es lo único que la pantalla necesita del
// servidor para levantar el video.
export const entrarReunionApi = (sessionId, id) =>
  fetchWithAuth(`/reuniones/${id}/entrar`, sessionId, { method: 'POST' });

export const salirReunionApi = (sessionId, id) =>
  fetchWithAuth(`/reuniones/${id}/salir`, sessionId, { method: 'POST' });

export const terminarReunionApi = (sessionId, id, notas) =>
  fetchWithAuth(`/reuniones/${id}/terminar`, sessionId, { method: 'POST', body: { notas } });

export const cancelarReunionApi = (sessionId, id) =>
  fetchWithAuth(`/reuniones/${id}/cancelar`, sessionId, { method: 'POST' });

// Invitados después de creada. Sumar puede cualquiera que esté en la reunión;
// sacar, solo quien la convocó (lo decide el servidor).
export const agregarParticipanteApi = (sessionId, id, usuarioId) =>
  fetchWithAuth(`/reuniones/${id}/participantes`, sessionId, { method: 'POST', body: { usuarioId } });

export const quitarParticipanteApi = (sessionId, id, usuarioId) =>
  fetchWithAuth(`/reuniones/${id}/participantes/${usuarioId}`, sessionId, { method: 'DELETE' });

// La nota de lo acordado se corrige después: al colgar se escribe apurado.
export const editarNotasApi = (sessionId, id, notas) =>
  fetchWithAuth(`/reuniones/${id}/notas`, sessionId, { method: 'PATCH', body: { notas } });

// Borra de verdad, no archiva. Solo reuniones ya terminadas o canceladas.
export const eliminarReunionApi = (sessionId, id) =>
  fetchWithAuth(`/reuniones/${id}`, sessionId, { method: 'DELETE' });

// ── AGENDA DE LA REUNIÓN · las tareas que se revisan ────────────────────────
// El temario se arma al agendar y se puede completar durante la reunión. El
// comentario que se escribe acá queda en el historial de la TAREA, no de la
// reunión: quien abra la tarea en tres semanas ve lo que se acordó sin saber
// que hubo una reunión.
export const agendaApi = (sessionId, reunionId) =>
  fetchWithAuth(`/reuniones/${reunionId}/agenda`, sessionId);

export const agregarATemarioApi = (sessionId, reunionId, tareaId) =>
  fetchWithAuth(`/reuniones/${reunionId}/agenda`, sessionId, {
    method: 'POST', body: { tareaId },
  });

// Se manda solo lo que cambió: marcar «revisada» no debe borrar el comentario
// que se escribió hace un minuto (el servidor usa COALESCE para eso).
export const anotarEnTemarioApi = (sessionId, reunionId, tareaId, cambios) =>
  fetchWithAuth(`/reuniones/${reunionId}/agenda/${tareaId}`, sessionId, {
    method: 'PATCH', body: cambios,
  });

export const quitarDelTemarioApi = (sessionId, reunionId, tareaId) =>
  fetchWithAuth(`/reuniones/${reunionId}/agenda/${tareaId}`, sessionId, { method: 'DELETE' });

// El camino inverso: desde una tarea, en qué reuniones se habló de ella.
export const reunionesDeTareaApi = (sessionId, tareaId) =>
  fetchWithAuth(`/reuniones/tarea/${tareaId}/reuniones`, sessionId);
