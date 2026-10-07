import { fetchWithAuth } from './apiClient';

export const getConnectedBanksApi = (sessionId, empresaId) => {
    const params = new URLSearchParams({ empresaId });
    return fetchWithAuth(`/bancos/connected?${params.toString()}`, sessionId);
};

export const getMovimientosBancariosApi = (sessionId, empresaId) => {
    const params = new URLSearchParams({ empresaId });
    return fetchWithAuth(`/bancos/movimientos?${params.toString()}`, sessionId);
};

// Con `cuentaId` la cartola va a esa cuenta (07-10-2026); sin él, a la cuenta
// BCI de la empresa, como antes.
export const uploadCartolaApi = async (sessionId, empresaId, movimientos, cuentaId = null) => {
    const params = new URLSearchParams(cuentaId ? { cuentaId } : { empresaId });
    return fetchWithAuth(`/bancos/cartola?${params.toString()}`, sessionId, {
        method: 'POST',
        body: JSON.stringify({ movimientos })
    });
};

export const connectBankApi = (sessionId, empresaId, bankData) => {
    return fetchWithAuth(`/bancos/connect?empresaId=${empresaId}`, sessionId, {
        method: 'POST',
        body: JSON.stringify(bankData)
    });
};

// CUENTAS BANCARIAS · 07-10-2026 (backend: bancos.controllers.js)
export const listarCuentasApi = (sessionId, empresaId) => {
    const params = new URLSearchParams(empresaId ? { empresaId } : {});
    return fetchWithAuth(`/bancos/cuentas?${params.toString()}`, sessionId);
};

export const crearCuentaApi = (sessionId, datos) =>
    fetchWithAuth('/bancos/cuentas', sessionId, { method: 'POST', body: datos });

export const editarCuentaApi = (sessionId, cuentaId, datos) =>
    fetchWithAuth(`/bancos/cuentas/${cuentaId}`, sessionId, { method: 'PUT', body: datos });

export const archivarCuentaApi = (sessionId, cuentaId) =>
    fetchWithAuth(`/bancos/cuentas/${cuentaId}`, sessionId, { method: 'DELETE' });

// Sin credenciales usa la conexión guardada; con ellas, las usa (y las guarda
// salvo `guardar: false`).
export const sincronizarCuentaApi = (sessionId, cuentaId, credenciales = {}) =>
    fetchWithAuth(`/bancos/cuentas/${cuentaId}/sincronizar`, sessionId, { method: 'POST', body: credenciales });

export const autoConciliarApi = (sessionId, empresaId) => {
    return fetchWithAuth(`/bancos/conciliar/auto?empresaId=${empresaId}`, sessionId, {
        method: 'POST'
    });
};

export const disconnectBankApi = (sessionId, empresaId, bancoId) => {
    return fetchWithAuth(`/bancos/connect/${bancoId}?empresaId=${empresaId}`, sessionId, {
        method: 'DELETE'
    });
};

export const updateEstadoMovimientoApi = (sessionId, empresaId, movimientoId, data) => {
    return fetchWithAuth(`/bancos/movimientos/${movimientoId}?empresaId=${empresaId}`, sessionId, {
        method: 'PATCH',
        body: JSON.stringify(data)
    });
};
