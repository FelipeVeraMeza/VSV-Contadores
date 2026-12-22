import { fetchWithAuth } from './apiClient';

export const getDashboardApi = (sessionId, empresaId, mes = null) => {
    const endpoint = `/dashboard?empresaId=${empresaId}&parte=libros${mes ? `&mes=${mes}` : ''}`;
    return fetchWithAuth(endpoint, sessionId);
};
// Lo de la oficina (pendientes, plata, fechas) y el buscador de facturas · 21-12-2026.
export const getOficinaHoyApi = (sessionId) => fetchWithAuth('/dashboard/hoy', sessionId);
export const buscarFacturaApi = (sessionId, folio) => fetchWithAuth(`/dashboard/factura?folio=${encodeURIComponent(folio)}`, sessionId);

// Personas (contactos y prospectos), el PDF y lo que el inicio recuerda · 22-12-2026.
export const buscarPersonasApi = (sessionId, q) => fetchWithAuth(`/dashboard/buscar?q=${encodeURIComponent(q)}`, sessionId);
export const getPreferenciasApi = (sessionId) => fetchWithAuth('/dashboard/preferencias', sessionId);
export const guardarPreferenciasApi = (sessionId, datos) => fetchWithAuth('/dashboard/preferencias', sessionId, { method: 'PUT', body: datos });
export const getUsoEquipoApi = (sessionId) => fetchWithAuth('/dashboard/uso', sessionId);
/** Cuenta un uso. Nunca molesta: si falla, no pasa nada. */
export const anotarUsoApi = (sessionId, clave) => { fetchWithAuth('/dashboard/uso', sessionId, { method: 'POST', body: { clave } }).catch(() => {}); };
export const descargarResumenPdf = async (sessionId, empresaId, mes) => {
    const r = await fetchWithAuth(`/dashboard/pdf?empresaId=${empresaId}&mes=${mes}`, sessionId);
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).message || 'No se pudo armar el PDF.');
    const nombre = /filename="([^"]+)"/.exec(r.headers.get('content-disposition') || '')?.[1] || `Resumen-${mes}.pdf`;
    const url = URL.createObjectURL(await r.blob());
    const a = Object.assign(document.createElement('a'), { href: url, download: nombre });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
};
