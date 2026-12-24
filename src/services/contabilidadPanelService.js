// Panel general de Contabilidad («Todas las empresas») · 23-12-2026
// Ver src/controllers/contabilidadPanel.controllers.js
import { fetchWithAuth } from './apiClient';

const consulta = (datos) => new URLSearchParams(Object.entries(datos).filter(([, v]) => v !== undefined && v !== null && v !== '')).toString();

export const panelContableApi = (sid, { desde, hasta }) => fetchWithAuth(`/contabilidad/panel?${consulta({ desde, hasta })}`, sid);
export const registroExtraccionesApi = (sid, filtros = {}) => fetchWithAuth(`/contabilidad/registro?${consulta(filtros)}`, sid);
export const extraerTodasApi = (sid, datos) => fetchWithAuth('/contabilidad/extraer-todas', sid, { method: 'POST', body: datos });
export const progresoTodasApi = (sid) => fetchWithAuth('/contabilidad/extraer-todas', sid);
export const agregarATodasApi = (sid, empresaId) => fetchWithAuth('/contabilidad/extraer-todas/agregar', sid, { method: 'POST', body: { empresaId } });
export const detenerTodasApi = (sid) => fetchWithAuth('/contabilidad/extraer-todas/detener', sid, { method: 'POST' });
