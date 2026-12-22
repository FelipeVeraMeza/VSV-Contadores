import { fetchWithAuth, conExito } from './apiClient';

// El formulario del cliente y las novedades de la renta (04-12-2026). Devuelven
// los datos, o lanzan con el mensaje del servidor.
const leer = async (pendiente) => (await conExito(pendiente)).json();
export const panelRentaApi = (sid, anio) => leer(fetchWithAuth(`/renta/panel?anio=${anio}`, sid));
export const respuestasRentaApi = (sid, anio) => leer(fetchWithAuth(`/renta/respuestas?anio=${anio}`, sid));

// La renta como servicio (04-12-2026).
const post = (ruta, sid, body) => leer(fetchWithAuth(ruta, sid, { method: 'POST', body }));
export const servicioRentaApi = (sid, empresaId, accion, data) => post(`/renta/clientes/${empresaId}/servicio/${accion}`, sid, data);
// Links de pago en bloque (10-12-2026).
export const vistaLinksBloqueApi = (sid, anio, empresaIds) => post('/renta/links/vista', sid, { anio, empresaIds });
export const enviarLinksBloqueApi = (sid, anio, empresaIds) => post('/renta/links', sid, { anio, empresaIds });
export const progresoLinksBloqueApi = (sid) => leer(fetchWithAuth('/renta/links/progreso', sid));
export const abonosRentaApi = (sid, empresaId, anio) => leer(fetchWithAuth(`/renta/clientes/${empresaId}/abonos?anio=${anio}`, sid));
// «Ver correos» de la renta de un cliente (11-12-2026).
export const correosRentaApi = (sid, empresaId, anio) => leer(fetchWithAuth(`/renta/clientes/${empresaId}/correos?anio=${anio}`, sid));
export const candidatasRentaApi = (sid, q, anio) => leer(fetchWithAuth(`/renta/candidatas?anio=${anio}&q=${encodeURIComponent(q)}`, sid));
export const vistaRecordatorioApi = (sid, tipo, anio) => leer(fetchWithAuth(`/renta/recordatorios?tipo=${tipo}&anio=${anio}`, sid));
export const enviarRecordatorioApi = (sid, data) => post('/renta/recordatorios', sid, data);
export const progresoRecordatorioApi = (sid) => leer(fetchWithAuth('/renta/recordatorios/progreso', sid));
export const externaRentaApi = (sid, id) => leer(fetchWithAuth(`/renta/externas/${id}`, sid));
export const altaExternaApi = (sid, id) => post(`/renta/externas/${id}/alta`, sid, {});
export const descartarExternaApi = (sid, id, motivo) => post(`/renta/externas/${id}/descartar`, sid, { motivo });
export const respuestasExternasApi = (sid, anio) => leer(fetchWithAuth(`/renta/externas/respuestas?anio=${anio}`, sid));
export const clienteRentaApi = (sid, empresaId, anio) => leer(fetchWithAuth(`/renta/clientes/${empresaId}?anio=${anio}`, sid));
export const agregarNovedadRentaApi = (sid, empresaId, data) => leer(fetchWithAuth(`/renta/clientes/${empresaId}/novedades`, sid, { method: 'POST', body: data }));
export const revisadoRentaApi = (sid, id, revisado) => leer(fetchWithAuth(`/renta/formularios/${id}/revisado`, sid, { method: 'POST', body: { revisado } }));
// La cuenta bancaria que el cliente dijo por otro lado (21-12-2026).
export const cuentaRentaApi = (sid, id, data) => post(`/renta/formularios/${id}/cuenta`, sid, data);
export const clavesRentaApi = (sid, id) => leer(fetchWithAuth(`/renta/formularios/${id}/claves`, sid, { method: 'POST' }));
export const clavesAFichaRentaApi = (sid, id) => leer(fetchWithAuth(`/renta/formularios/${id}/claves/a-ficha`, sid, { method: 'POST' }));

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