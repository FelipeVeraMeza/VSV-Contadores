// Módulos IVA (F29) y Previred · 20-10-2026
// Ver src/controllers/iva.controllers.js y src/controllers/previred.controllers.js
import { fetchWithAuth } from './apiClient';

// ---------------------------------------------------------------- IVA (F29)
export const listarF29Api = (sid, periodo) => fetchWithAuth(`/iva?periodo=${periodo}`, sid);
export const generarF29Api = (sid, periodo) => fetchWithAuth('/iva/generar', sid, { method: 'POST', body: { periodo } });
export const detalleF29Api = (sid, id) => fetchWithAuth(`/iva/${id}`, sid);
export const recalcularF29Api = (sid, id, forzar = []) => fetchWithAuth(`/iva/${id}/recalcular`, sid, { method: 'POST', body: { forzar } });
export const editarF29Api = (sid, id, data) => fetchWithAuth(`/iva/${id}`, sid, { method: 'PATCH', body: data });
export const estadoF29Api = (sid, id, data) => fetchWithAuth(`/iva/${id}/estado`, sid, { method: 'POST', body: data });
export const estadoMasivoF29Api = (sid, ids, estado, motivo, extra = {}) => fetchWithAuth('/iva/estado-masivo', sid, { method: 'POST', body: { ids, estado, motivo, ...extra } });
export const comenzarF29Api = (sid, id) => fetchWithAuth(`/iva/${id}/comenzar`, sid, { method: 'POST' });
export const mesesF29Api = (sid, hasta, meses = 6) => fetchWithAuth(`/iva/meses?hasta=${hasta}&meses=${meses}`, sid);
export const vistaAvisoF29Api = (sid, id, tipo) => fetchWithAuth(`/iva/${id}/aviso?tipo=${tipo}`, sid);
export const avisarF29Api = (sid, data) => fetchWithAuth('/iva/avisar', sid, { method: 'POST', body: data });
export const progresoAvisosF29Api = (sid) => fetchWithAuth('/iva/avisar/progreso', sid);
// `forzar`: volver a entrar al SII aunque el mes ya esté descargado (17-11-2026).
export const extraerF29Api = (sid, ids, forzar = false) => fetchWithAuth('/iva/extraer', sid, { method: 'POST', body: { ids, forzar } });
export const progresoExtraccionF29Api = (sid) => fetchWithAuth('/iva/extraer/progreso', sid);
export const problemasExtraccionF29Api = (sid, periodo) => fetchWithAuth(`/iva/extraer/problemas?periodo=${periodo}`, sid);
export const leerPropuestaSiiApi = (sid, id) => fetchWithAuth(`/iva/${id}/propuesta-sii`, sid, { method: 'POST' });
export const progresoPropuestaSiiApi = (sid, id) => fetchWithAuth(`/iva/${id}/propuesta-sii/progreso`, sid);
// «Iniciar en el SII» de varias a la vez (15-12-2026): extraer + honorarios + propuesta.
export const procesarF29Api = (sid, ids, { soloF29 = false } = {}) => fetchWithAuth('/iva/procesar', sid, { method: 'POST', body: { ids, soloF29 } });
export const progresoProcesoF29Api = (sid) => fetchWithAuth('/iva/procesar/progreso', sid);
export const guardarClaveSiiApi = (sid, empresaId, datos) => fetchWithAuth(`/iva/clave-sii/${empresaId}`, sid, { method: 'PUT', body: datos });
export const tasasPpmApi = (sid, periodo) => fetchWithAuth(`/iva/ppm?periodo=${periodo}`, sid);
export const guardarTasasPpmApi = (sid, periodo, tasas) => fetchWithAuth('/iva/ppm', sid, { method: 'PUT', body: { periodo, tasas } });
export const leerIndicadoresApi =(sid, periodo) => fetchWithAuth(`/iva/indicadores?periodo=${periodo}`, sid);
export const guardarIndicadoresApi = (sid, data) => fetchWithAuth('/iva/indicadores', sid, { method: 'PUT', body: data });

// La ficha tributaria vive en los dos módulos (ver previred.routes.js).
export const leerFichaApi = (sid, empresaId, modulo = 'iva') => fetchWithAuth(`/${modulo}/ficha/${empresaId}`, sid);
export const guardarFichaApi = (sid, empresaId, data, modulo = 'iva') => fetchWithAuth(`/${modulo}/ficha/${empresaId}`, sid, { method: 'PUT', body: data });

// ---------------------------------------------------------------- PREVIRED
export const listarPreviredApi = (sid, periodo) => fetchWithAuth(`/previred?periodo=${periodo}`, sid);
export const generarPreviredApi = (sid, periodo) => fetchWithAuth('/previred/generar', sid, { method: 'POST', body: { periodo } });
export const crearPlanillaApi = (sid, empresaId, periodo) => fetchWithAuth('/previred/planillas', sid, { method: 'POST', body: { empresaId, periodo } });
export const detallePreviredApi = (sid, id) => fetchWithAuth(`/previred/${id}`, sid);
export const editarPlanillaApi = (sid, id, data) => fetchWithAuth(`/previred/${id}`, sid, { method: 'PATCH', body: data });
export const recargarLiquidacionesApi = (sid, id) => fetchWithAuth(`/previred/${id}/liquidaciones`, sid, { method: 'POST' });
export const agregarLineasApi = (sid, id, lineas, origen = 'manual') => fetchWithAuth(`/previred/${id}/lineas`, sid, { method: 'POST', body: { lineas, origen } });
export const editarLineaApi = (sid, lineaId, data) => fetchWithAuth(`/previred/lineas/${lineaId}`, sid, { method: 'PATCH', body: data });
export const borrarLineaApi = (sid, lineaId) => fetchWithAuth(`/previred/lineas/${lineaId}`, sid, { method: 'DELETE' });
export const validarPlanillaApi = (sid, id) => fetchWithAuth(`/previred/${id}/validar`, sid, { method: 'POST' });
export const archivoPreviredApi = (sid, id) => fetchWithAuth(`/previred/${id}/archivo`, sid);
export const comenzarPreviredApi = (sid, id) => fetchWithAuth(`/previred/${id}/comenzar`, sid, { method: 'POST' });
export const mesesPreviredApi = (sid, hasta, meses = 6) => fetchWithAuth(`/previred/meses?hasta=${hasta}&meses=${meses}`, sid);
export const estadoMasivoPreviredApi = (sid, ids, estado, extra = {}) => fetchWithAuth('/previred/estado-masivo', sid, { method: 'POST', body: { ids, estado, ...extra } });
export const estadoPreviredApi = (sid, id, data) => fetchWithAuth(`/previred/${id}/estado`, sid, { method: 'POST', body: data });
export const avisarPreviredApi = (sid, data) => fetchWithAuth('/previred/avisar', sid, { method: 'POST', body: data });
export const progresoAvisosPreviredApi = (sid) => fetchWithAuth('/previred/avisar/progreso', sid);
export const leerCredencialesPreviredApi = (sid, empresaId) => fetchWithAuth(`/previred/credenciales/${empresaId}`, sid);
export const guardarCredencialesPreviredApi = (sid, empresaId, data) => fetchWithAuth(`/previred/credenciales/${empresaId}`, sid, { method: 'PUT', body: data });

/** Lee la respuesta y lanza con el mensaje del servidor si falló. */
export const leerOFallar = async (pendiente) => {
    const res = await pendiente;
    let d = null;
    try { d = await res.json(); } catch { /* sin cuerpo */ }
    if (!res.ok || d?.success === false) {
        const e = new Error(d?.message || `El servidor respondió ${res.status}.`);
        e.datos = d;
        throw e;
    }
    return d;
};
