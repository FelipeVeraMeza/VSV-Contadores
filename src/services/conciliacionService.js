import { fetchWithAuth } from './apiClient';

// Pagos por aprobar (Flow y transferencias) y enlaces de pago · 06-10-2026.
// Backend: src/routes/conciliacion.routes.js.
export const bandejaPagosApi = (sessionId, desde) =>
  fetchWithAuth(`/conciliacion/bandeja${desde ? `?desde=${desde}` : ''}`, sessionId);

export const sincronizarFlowApi = (sessionId, desde, hasta, extra = {}) =>
  fetchWithAuth('/conciliacion/sincronizar', sessionId, { method: 'POST', body: { desde, hasta, ...extra } });

export const aprobarPagoApi = (sessionId, datos) =>
  fetchWithAuth('/conciliacion/aprobar', sessionId, { method: 'POST', body: datos });

// Contratos de trabajo (16-12-2026): el abono paga contratos de RRHH, no una factura.
export const aprobarContratosApi = (sessionId, datos) =>
  fetchWithAuth('/conciliacion/aprobar-contratos', sessionId, { method: 'POST', body: datos });

export const aprobarEnBloqueApi = (sessionId, tipo = 'aprobables', ids = null) =>
  fetchWithAuth('/conciliacion/aprobar-bloque', sessionId, { method: 'POST', body: { tipo, ...(ids ? { ids } : {}) } });

export const ligarYaPagadaApi = (sessionId, datos) =>
  fetchWithAuth('/conciliacion/ya-pagada', sessionId, { method: 'POST', body: datos });

export const deshacerPagoApi = (sessionId, origen, id) =>
  fetchWithAuth('/conciliacion/deshacer', sessionId, { method: 'POST', body: { origen, id } });

export const descartarPagoApi = (sessionId, origen, id, nota) =>
  fetchWithAuth('/conciliacion/descartar', sessionId, { method: 'POST', body: { origen, id, nota } });

export const marcarDepositoFlowApi = (sessionId, movimientoId, pagoIds) =>
  fetchWithAuth('/conciliacion/deposito-flow', sessionId, { method: 'POST', body: { movimientoId, pagoIds } });

export const archivarAnterioresApi = (sessionId, hasta) =>
  fetchWithAuth('/conciliacion/archivar-anteriores', sessionId, { method: 'POST', body: { hasta } });

export const enlacePagoCobroApi = (sessionId, cobroId) =>
  fetchWithAuth(`/conciliacion/cobros/${cobroId}/enlace`, sessionId, { method: 'POST' });

// «Marcar pagada» desde el Cobro del Mes · 23-10-2026.
export const candidatosDeCobroApi = (sessionId, cobroId) =>
  fetchWithAuth(`/conciliacion/cobros/${cobroId}/candidatos`, sessionId);

// «El cliente ya pagó» al emitir la factura única: el abono de la cartola · 11-12-2026.
export const abonosParaEmitirApi = (sessionId, { empresaId, neto, razonSocial } = {}) => {
  const q = new URLSearchParams();
  if (empresaId) q.set('empresaId', empresaId);
  q.set('neto', String(neto || ''));
  if (razonSocial) q.set('razonSocial', String(razonSocial).slice(0, 150));
  return fetchWithAuth(`/conciliacion/abonos-para-emitir?${q.toString()}`, sessionId);
};

export const pagarCobroApi = (sessionId, cobroId, datos) =>
  fetchWithAuth(`/conciliacion/cobros/${cobroId}/pagar`, sessionId, { method: 'POST', body: datos });

// Pago por link de Flow aprobado solo · 21-12-2026. El interruptor: configurarApi
// de tesoreriaService ({ flowAutoEnlace }), solo administradores.
export const automaticosApi = (sessionId, dias = 30) =>
  fetchWithAuth(`/conciliacion/automaticos?dias=${dias}`, sessionId);

export const aplicarAutomaticosApi = (sessionId) =>
  fetchWithAuth('/conciliacion/automaticos/aplicar', sessionId, { method: 'POST' });

// Cobro con la tarjeta guardada · 23-12-2026 (services/flow/cargoTarjeta.js).
export const tarjetasApi = (sessionId) => fetchWithAuth('/conciliacion/tarjetas', sessionId);
export const vistaPreviaTarjetasApi = (sessionId) => fetchWithAuth('/conciliacion/tarjetas/vista-previa', sessionId);
// Por cobro: { tarjeta, cobro, texto }. Vacío con el cobro con tarjeta apagado.
export const marcasTarjetasApi = (sessionId) => fetchWithAuth('/conciliacion/tarjetas/marcas', sessionId);
export const enlaceTarjetaApi = (sessionId, empresaId) =>
  fetchWithAuth(`/conciliacion/tarjetas/${empresaId}/enlace`, sessionId, { method: 'POST' });
/** datos: { cobros: [{ cobroId, monto, revisado }], espera: 1 | 2, avisar } */
export const pedirCobrosTarjetaApi = (sessionId, datos) =>
  fetchWithAuth('/conciliacion/tarjetas/pedir', sessionId, { method: 'POST', body: datos });
export const cancelarCobroTarjetaApi = (sessionId, solicitudId) =>
  fetchWithAuth(`/conciliacion/tarjetas/pedidos/${solicitudId}/cancelar`, sessionId, { method: 'POST' });
export const pausarTarjetaApi = (sessionId, empresaId, datos) =>
  fetchWithAuth(`/conciliacion/tarjetas/${empresaId}/pausa`, sessionId, { method: 'POST', body: datos });
export const bajaTarjetaApi = (sessionId, empresaId) =>
  fetchWithAuth(`/conciliacion/tarjetas/${empresaId}/baja`, sessionId, { method: 'POST' });

// Lo que no cuadra entre facturas, Flow y banco.
export const saludConciliacionApi = (sessionId) =>
  fetchWithAuth('/conciliacion/salud', sessionId);
