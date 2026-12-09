// Prospectos · el tablero de venta (08-12-2026). Ver src/controllers/prospectos.controllers.js.
import { fetchWithAuth } from './apiClient';

const json = async (r) => {
  const d = await r.json().catch(() => ({}));
  if (!r.ok || d.success === false) {
    const e = new Error(d.message || `El servidor respondió ${r.status}.`);
    e.status = r.status; e.datos = d;
    throw e;
  }
  return d;
};

export const tableroProspectosApi = (sid) => fetchWithAuth('/personas/prospectos', sid).then(json);
export const cupoWhatsappApi = (sid) => fetchWithAuth('/personas/prospectos/cupo', sid).then(json);
export const metricasProspectosApi = (sid) => fetchWithAuth('/personas/prospectos/metricas', sid).then(json);
export const registrarIntentoApi = (sid, id, body) =>
  fetchWithAuth(`/personas/${id}/intento`, sid, { method: 'POST', body }).then(json);
export const perderProspectosApi = (sid, ids, motivo, detalle = '') =>
  fetchWithAuth('/personas/prospectos/perder', sid, { method: 'POST', body: { ids, motivo, detalle } }).then(json);
export const revivirProspectosApi = (sid, ids, cuando = 'hoy') =>
  fetchWithAuth('/personas/prospectos/revivir', sid, { method: 'POST', body: { ids, cuando } }).then(json);
export const repartirAtrasadosApi = (sid, porDia = 8, ids = null) =>
  fetchWithAuth('/personas/prospectos/repartir', sid, { method: 'POST', body: { porDia, ...(ids ? { ids } : {}) } }).then(json);
export const editarLoteApi = (sid, ids, cambios) =>
  fetchWithAuth('/personas/prospectos/lote', sid, { method: 'POST', body: { ids, ...cambios } }).then(json);
export const guardarNecesidadesApi = (sid, items) =>
  fetchWithAuth('/personas/prospectos/necesidades', sid, { method: 'POST', body: { items } }).then(json);
export const conversacionWhatsappApi = (sid, id) => fetchWithAuth(`/personas/${id}/whatsapp`, sid).then(json);
export const posiblesDuplicadosApi = (sid, id) => fetchWithAuth(`/personas/${id}/posibles-duplicados`, sid).then(json);
export const guardarExtraApi = (sid, id, body) =>
  fetchWithAuth(`/personas/${id}/extra`, sid, { method: 'PUT', body }).then(json);
export const papeleraApi = (sid) => fetchWithAuth('/personas/papelera', sid).then(json);
export const restaurarPersonaApi = (sid, id) =>
  fetchWithAuth(`/personas/${id}/restaurar`, sid, { method: 'POST' }).then(json);
export const tramosPlanesApi = (sid) => fetchWithAuth('/personas/prospectos/tramos', sid).then(json);
