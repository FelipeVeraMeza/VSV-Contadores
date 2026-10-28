import { fetchWithAuth } from './apiClient';

// Portal del cliente (28-10-2026). Todo cuelga de /api/portal: es lo único que
// el servidor le abre a una cuenta con rol Cliente.

export const getMisEmpresasApi = (sessionId) =>
    fetchWithAuth('/portal/empresas', sessionId);

export const getResumenPortalApi = (sessionId, empresaId, periodo = '') =>
    fetchWithAuth(`/portal/empresas/${empresaId}/resumen${periodo ? `?periodo=${periodo}` : ''}`, sessionId);

export const getFichaPortalApi = (sessionId, empresaId) =>
    fetchWithAuth(`/portal/empresas/${empresaId}/ficha`, sessionId);

export const getFacturasPortalApi = (sessionId, empresaId) =>
    fetchWithAuth(`/portal/empresas/${empresaId}/facturas`, sessionId);

export const emitirFacturaPortalApi = (sessionId, empresaId, datos) =>
    fetchWithAuth(`/portal/empresas/${empresaId}/facturas`, sessionId, { method: 'POST', body: datos });

export const getProgresoPortalApi = (sessionId) =>
    fetchWithAuth('/portal/progreso', sessionId);
