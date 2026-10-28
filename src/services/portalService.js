import { fetchWithAuth } from './apiClient';

// Lo propio de una cuenta de CLIENTE (28-10-2026): el resumen del Dashboard, la
// ficha en solo lectura del CRM y emitir a nombre de su empresa. Todo cuelga
// de /api/portal; lo demás usa los servicios de siempre.

export const getResumenPortalApi = (sessionId, empresaId, periodo = '') =>
    fetchWithAuth(`/portal/empresas/${empresaId}/resumen${periodo ? `?periodo=${periodo}` : ''}`, sessionId);

export const getFichaPortalApi = (sessionId, empresaId) =>
    fetchWithAuth(`/portal/empresas/${empresaId}/ficha`, sessionId);

export const emitirFacturaPortalApi = (sessionId, empresaId, datos) =>
    fetchWithAuth(`/portal/empresas/${empresaId}/facturas`, sessionId, { method: 'POST', body: datos });

export const getProgresoPortalApi = (sessionId) =>
    fetchWithAuth('/portal/progreso', sessionId);
