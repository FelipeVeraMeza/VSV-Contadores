import { fetchWithAuth } from './apiClient';

export const getMyAssignedCompaniesApi = (sessionId) => 
    fetchWithAuth('/companies/assigned', sessionId);

export const getCompanyRazonsApi = (sessionId) => 
    fetchWithAuth('/companies/razons', sessionId);

export const getAllCompaniesApi = (sessionId) => 
    fetchWithAuth('/companies/all', sessionId);

// Lista canónica de empresas de la organización — fuente ÚNICA de todos los
// selectores de empresa (header, RRHH, modales). Devuelve { success, empresas },
// con la empresa principal primero y marcada con esPrincipal.
export const getEmpresasListaApi = (sessionId) =>
    fetchWithAuth('/companies/lista', sessionId);

export const getCompaniesApi = (sessionId, params = {}) => {
    const { page = 0, limit = 10, search = '', estado = '', incompletas = false } = params;
    // estado ('activas' | 'inactivas') e incompletas: filtros de Administración (19-10-2026).
    const query = new URLSearchParams({ page, limit, search });
    if (estado) query.set('estado', estado);
    if (incompletas) query.set('incompletas', '1');
    return fetchWithAuth(`/companies?${query}`, sessionId);
};

// Cuántos usuarios y empresas hay y qué les falta (panel de Administración).
export const getResumenAdminApi = (sessionId) =>
    fetchWithAuth('/companies/resumen-admin', sessionId);

export const getCompanyByIdApi = (id, sessionId) => 
    fetchWithAuth(`/companies/${id}`, sessionId);

export const saveCompanyApi = (companyData, sessionId) => {
    const isEdit = !!companyData.id;
    return fetchWithAuth(
        isEdit ? `/companies/${companyData.id}` : `/companies`, 
        sessionId, 
        {
            method: isEdit ? 'PUT' : 'POST',
            body: JSON.stringify(companyData),
        }
    );
};

export const deleteCompanyApi = (empresaId, sessionId) => 
    fetchWithAuth(`/companies/${empresaId}`, sessionId, { method: 'DELETE' });