import { fetchWithAuth } from './apiClient';

// Lo propio de una cuenta de CLIENTE (28-10-2026): el resumen del Dashboard, la
// ficha en solo lectura del CRM y emitir a nombre de su empresa. Todo cuelga
// de /api/portal; lo demás usa los servicios de siempre.

export const getResumenPortalApi = (sessionId, empresaId, periodo = '') =>
    fetchWithAuth(`/portal/empresas/${empresaId}/resumen${periodo ? `?periodo=${periodo}` : ''}`, sessionId);

// Las cuentas de banco de su empresa, si tiene (05-12-2026).
export const getBancoPortalApi = (sessionId, empresaId) => fetchWithAuth(`/portal/empresas/${empresaId}/banco`, sessionId);

export const getFichaPortalApi = (sessionId, empresaId) =>
    fetchWithAuth(`/portal/empresas/${empresaId}/ficha`, sessionId);

export const emitirFacturaPortalApi = (sessionId, empresaId, datos) =>
    fetchWithAuth(`/portal/empresas/${empresaId}/facturas`, sessionId, { method: 'POST', body: datos });

export const getProgresoPortalApi = (sessionId) =>
    fetchWithAuth('/portal/progreso', sessionId);

// A quién le factura: sin RUT, sus clientes recientes; con RUT, el nombre y la
// última factura a ese cliente (solo de sus propios libros, sin ir al SII).
export const getReceptoresPortalApi = (sessionId, empresaId, rut = '') =>
    fetchWithAuth(`/portal/empresas/${empresaId}/receptores${rut ? `?rut=${encodeURIComponent(rut)}` : ''}`, sessionId);

// «Pedir un cambio» desde su ficha: entra como ticket a la oficina.
export const pedirCambioPortalApi = (sessionId, empresaId, mensaje) =>
    fetchWithAuth(`/portal/empresas/${empresaId}/pedidos`, sessionId, { method: 'POST', body: { mensaje } });

// Reuniones y gastos menores desde su Inicio (10-11-2026).
export const getReunionesPortalApi = (sessionId) =>
    fetchWithAuth('/portal/reuniones', sessionId);

export const agendarReunionPortalApi = (sessionId, empresaId, { iniciaAt, tema }) =>
    fetchWithAuth(`/portal/empresas/${empresaId}/reuniones`, sessionId, { method: 'POST', body: { iniciaAt, tema } });

export const enviarGastosPortalApi = (sessionId, empresaId, { nombre, dataBase64, respaldos = [] }) =>
    fetchWithAuth(`/portal/empresas/${empresaId}/gastos-menores`, sessionId, { method: 'POST', body: { nombre, dataBase64, respaldos } });

export const cancelarReunionPortalApi = (sessionId, reunionId) =>
    fetchWithAuth(`/portal/reuniones/${reunionId}/cancelar`, sessionId, { method: 'POST' });

export const reagendarReunionPortalApi = (sessionId, reunionId, iniciaAt) =>
    fetchWithAuth(`/portal/reuniones/${reunionId}`, sessionId, { method: 'PATCH', body: { iniciaAt } });
