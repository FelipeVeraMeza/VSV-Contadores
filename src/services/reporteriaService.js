import { fetchWithAuth, conExito } from './apiClient';

// Reportería contable: dashboard y libros auxiliares (ver reporteria.controllers.js).
// Todo va por empresa y con el rango global de Contabilidad: `hasta` es la fecha
// de corte de los saldos.
const qs = (empresaId, rango, extra = {}) => {
  const p = new URLSearchParams({ empresaId, ...extra });
  if (rango?.desde) p.set('desde', rango.desde);
  if (rango?.hasta) p.set('hasta', rango.hasta);
  return p.toString();
};

/** GET que lanza con el mensaje del servidor, para que useQuery lo muestre. */
export const leerReporte = async (sessionId, ruta, empresaId, rango, extra) => {
  const res = await fetchWithAuth(`/reporteria/${ruta}?${qs(empresaId, rango, extra)}`, sessionId);
  let data = null;
  try { data = await res.json(); } catch { /* sin cuerpo */ }
  if (!res.ok || data?.ok === false) {
    throw new Error(data?.error || (res.status === 404 ? 'El servidor todavía no tiene la reportería: hay que reiniciar el backend.' : `El servidor respondió ${res.status}.`));
  }
  return data;
};

const escribir = (sessionId, ruta, empresaId, metodo, body = {}) =>
  conExito(fetchWithAuth(`/reporteria/${ruta}?empresaId=${empresaId}`, sessionId, { method: metodo, body: { ...body, empresaId } }));

export const crearHonorarioApi   = (s, emp, data) => escribir(s, 'honorarios', emp, 'POST', data);
export const editarHonorarioApi  = (s, emp, id, data) => escribir(s, `honorarios/${id}`, emp, 'PATCH', data);
// Las que trajo «Extraer del SII», sin asiento (14-12-2026). { desde, hasta } o { ids }.
export const contabilizarHonorariosApi = (s, emp, data) => escribir(s, 'honorarios/contabilizar', emp, 'POST', data);
export const crearActivoApi      = (s, emp, data) => escribir(s, 'activos', emp, 'POST', data);
export const bajaActivoApi       = (s, emp, id, data) => escribir(s, `activos/${id}/baja`, emp, 'PATCH', data);
export const eliminarActivoApi   = (s, emp, id) => escribir(s, `activos/${id}`, emp, 'DELETE');
export const crearProductoApi    = (s, emp, data) => escribir(s, 'inventario/productos', emp, 'POST', data);
export const crearMovInventarioApi = (s, emp, productoId, data) => escribir(s, `inventario/productos/${productoId}/movimientos`, emp, 'POST', data);
export const eliminarMovInventarioApi = (s, emp, id) => escribir(s, `inventario/movimientos/${id}`, emp, 'DELETE');
export const crearRetiroApi      = (s, emp, data) => escribir(s, 'retiros', emp, 'POST', data);
export const eliminarRetiroApi   = (s, emp, id) => escribir(s, `retiros/${id}`, emp, 'DELETE');
