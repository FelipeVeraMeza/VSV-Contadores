import { fetchWithAuth } from './apiClient';

// TESORERÍA · 05-12-2026 (backend: tesoreria.controllers.js)
// Devuelve los datos o lanza con el mensaje del servidor.
const pedir = async (sid, ruta, opciones) => {
  const res = await fetchWithAuth(`/tesoreria${ruta}`, sid, opciones);
  const d = await res.json().catch(() => ({}));
  if (!res.ok || d.success === false) throw new Error(d.message || `El servidor respondió ${res.status}.`);
  return d;
};
const enviar = (sid, ruta, body = {}, method = 'POST') => pedir(sid, ruta, { method, body });
const q = (o) => { const p = new URLSearchParams(Object.entries(o).filter(([, v]) => v)); return p.size ? `?${p}` : ''; };

export const cajaApi = (sid) => pedir(sid, '/caja').then((d) => d.caja);
export const configurarApi = (sid, datos) => enviar(sid, '/config', datos, 'PUT');
export const guardarCompromisoApi = (sid, { id, ...datos }) => enviar(sid, `/compromisos${id ? `/${id}` : ''}`, datos, id ? 'PUT' : 'POST');
export const quitarCompromisoApi = (sid, id) => enviar(sid, `/compromisos/${id}`, {}, 'DELETE');

export const egresosApi = (sid, empresaId, desde) => pedir(sid, `/egresos${q({ empresaId, desde })}`);
export const clasificarApi = (sid, empresaId, datos) => enviar(sid, `/egresos/clasificar${q({ empresaId })}`, datos);
export const respaldosApi = (sid, empresaId, id) => pedir(sid, `/egresos/${id}/respaldos${q({ empresaId })}`).then((d) => d.documentos);

export const pagadoresApi = (sid) => pedir(sid, '/pagadores').then((d) => d.pagadores);
export const asignarPagadorApi = (sid, llave, empresaIds) => enviar(sid, '/pagadores', { llave, empresaIds });
export const ligarDepositosApi = (sid) => enviar(sid, '/flow/depositos');

export const mesApi = (sid, cuentaId, periodo) => pedir(sid, `/cuentas/${cuentaId}/meses/${periodo}`).then((d) => d.mes);
export const mesConDetalleApi = (sid, cuentaId, periodo) => pedir(sid, `/cuentas/${cuentaId}/meses/${periodo}?detalle=1`).then((d) => d.mes);
export const cerrarMesApi = (sid, cuentaId, periodo, aunque) => enviar(sid, `/cuentas/${cuentaId}/meses/${periodo}/cerrar`, { aunque });
export const reabrirMesApi = (sid, cuentaId, periodo) => enviar(sid, `/cuentas/${cuentaId}/meses/${periodo}/reabrir`);
export const informeMesApi = async (sid, cuentaId, periodo) => {
  const res = await fetchWithAuth(`/tesoreria/cuentas/${cuentaId}/meses/${periodo}/informe`, sid);
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).message || 'No se pudo crear el informe.');
  return res.blob();
};

export const conciliacionApi = (sid, empresaId) => pedir(sid, `/conciliacion${q({ empresaId })}`);
export const conciliarApi = (sid, empresaId, pares) => enviar(sid, `/conciliacion${q({ empresaId })}`, { pares });
export const deshacerConciliacionApi = (sid, empresaId, movimientoId) => enviar(sid, `/conciliacion/deshacer${q({ empresaId })}`, { movimientoId });
