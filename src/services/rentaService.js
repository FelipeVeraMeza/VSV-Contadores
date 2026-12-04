import { fetchWithAuth, conExito } from './apiClient';

// El formulario del cliente y las novedades de la renta (04-12-2026). Devuelven
// los datos, o lanzan con el mensaje del servidor.
const leer = async (pendiente) => (await conExito(pendiente)).json();
export const panelRentaApi = (sid, anio) => leer(fetchWithAuth(`/renta/panel?anio=${anio}`, sid));
export const clienteRentaApi = (sid, empresaId, anio) => leer(fetchWithAuth(`/renta/clientes/${empresaId}?anio=${anio}`, sid));
export const agregarNovedadRentaApi = (sid, empresaId, data) => leer(fetchWithAuth(`/renta/clientes/${empresaId}/novedades`, sid, { method: 'POST', body: data }));
export const revisadoRentaApi = (sid, id, revisado) => leer(fetchWithAuth(`/renta/formularios/${id}/revisado`, sid, { method: 'POST', body: { revisado } }));
export const clavesRentaApi = (sid, id) => leer(fetchWithAuth(`/renta/formularios/${id}/claves`, sid, { method: 'POST' }));

export const getAnalisisRentaApi = (sessionId, empresaId) => {
    const params = new URLSearchParams({ empresaId });
    return fetchWithAuth(`/renta/analisis?${params.toString()}`, sessionId);
};

export const getCalculoImpuestosApi = (sessionId, empresaId) => {
    const params = new URLSearchParams({ empresaId });
    return fetchWithAuth(`/renta/calculo?${params.toString()}`, sessionId);
};

export const getAnalisisSociosApi = (sessionId, empresaId) => {
    const params = new URLSearchParams({ empresaId });
    return fetchWithAuth(`/renta/socios?${params.toString()}`, sessionId);
};

export const getDeclaracionesRentaApi = (sessionId, empresaId) => {
    const params = new URLSearchParams({ empresaId });
    return fetchWithAuth(`/renta/declaraciones?${params.toString()}`, sessionId);
};