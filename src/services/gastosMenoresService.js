import { fetchWithAuth } from './apiClient';

// Contabilidad → Gastos menores (10-11-2026): las planillas que suben los
// clientes, para que el contador las autorice y se contabilicen.

export const listarGastosMenoresApi = (sessionId, empresaId, estado = 'pendiente') =>
    fetchWithAuth(`/gastos-menores?empresaId=${encodeURIComponent(empresaId)}&estado=${estado}`, sessionId);

export const contabilizarGastosApi = (sessionId, envioId, { contrapartida, cuentas }) =>
    fetchWithAuth(`/gastos-menores/${envioId}/contabilizar`, sessionId, { method: 'POST', body: { contrapartida, cuentas } });

export const rechazarGastosApi = (sessionId, envioId, motivo) =>
    fetchWithAuth(`/gastos-menores/${envioId}/rechazar`, sessionId, { method: 'POST', body: { motivo } });
