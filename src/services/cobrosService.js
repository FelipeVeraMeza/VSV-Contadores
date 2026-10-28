import { fetchWithAuth } from './apiClient';

// Cobros del periodo (por defecto, el mes en curso)
// vencidos:true trae la mora de TODOS los períodos (ignora el mes elegido), porque
// una factura vencida hay que cobrarla venga del mes que venga.
// folio busca esa factura en TODOS los períodos (también ignora el mes elegido).
export const getCobrosApi = (sessionId, { periodo, estado, vencidos, folio } = {}) => {
  const qs = new URLSearchParams();
  if (folio) qs.set('folio', folio);
  else if (vencidos) qs.set('vencidos', 'true');
  else {
    if (periodo) qs.set('periodo', periodo);
    if (estado) qs.set('estado', estado);
  }
  const q = qs.toString();
  return fetchWithAuth(`/cobros${q ? `?${q}` : ''}`, sessionId);
};

// KPIs del periodo + aviso del día 26
export const getResumenCobrosApi = (sessionId, periodo) => {
  return fetchWithAuth(`/cobros/resumen${periodo ? `?periodo=${periodo}` : ''}`, sessionId);
};

// Últimos N meses (neto facturado, pagado y pendiente), para el dashboard
export const getHistoricoCobrosApi = (sessionId, meses = 6) => {
  return fetchWithAuth(`/cobros/historico?meses=${meses}`, sessionId);
};

// Correos de las facturas del mes y cobros olvidados de meses anteriores (Resumen)
export const getControlCobrosApi = (sessionId, periodo) => {
  return fetchWithAuth(`/cobros/control${periodo ? `?periodo=${periodo}` : ''}`, sessionId);
};

// Genera los cobros POR_EMITIR del mes en curso
export const generarCobrosApi = (sessionId) => {
  return fetchWithAuth('/cobros/generar', sessionId, { method: 'POST' });
};

// Registra la emisión de la factura (folio + monto)
export const emitirCobroApi = (sessionId, cobroId, data) => {
  return fetchWithAuth(`/cobros/${cobroId}/emitir`, sessionId, { method: 'PUT', body: data });
};

// Marca pagada / pendiente de recibo / pendiente de pago
export const cambiarEstadoCobroApi = (sessionId, cobroId, estado) => {
  return fetchWithAuth(`/cobros/${cobroId}/estado`, sessionId, { method: 'PUT', body: { estado } });
};

// Orden de compra, crédito/débito y fecha de facturación (11-09-2026).
//
// Los tres campos son independientes: lo que NO se manda no se toca. Por eso el
// llamador arma `datos` solo con lo que cambió — mandar los tres siempre haría
// que editar la orden de compra borrara la forma de pago.
export const editarDatosFacturacionApi = (sessionId, cobroId, datos) => {
  return fetchWithAuth(`/cobros/${cobroId}/datos-facturacion`, sessionId,
    { method: 'PUT', body: datos });
};

// La forma de pago que viene marcada al emitir. Es de la organización y no de
// cada persona: lo que se factura es de la oficina.
export const guardarFormaPagoDefaultApi = (sessionId, formaPago) => {
  return fetchWithAuth('/cobros/forma-pago-default', sessionId,
    { method: 'PUT', body: { formaPago } });
};

// PAGOS PARCIALES (17-09-2026) · el cliente que abona una parte.
//
// El monto va en PESOS RECIBIDOS, o sea con IVA: es lo que transfiere el
// cliente. `cobro_mensual` guarda el neto, así que compararlos sería dar por
// pagada con $50.000 una factura de $59.500.
export const getAbonosApi = (sessionId, cobroId) =>
  fetchWithAuth(`/cobros/${cobroId}/abonos`, sessionId);

export const registrarAbonoApi = (sessionId, cobroId, { monto, fecha, medioPago, nota } = {}) =>
  fetchWithAuth(`/cobros/${cobroId}/abonos`, sessionId,
    { method: 'POST', body: { monto, fecha, medioPago, nota } });

export const eliminarAbonoApi = (sessionId, cobroId, abonoId) =>
  fetchWithAuth(`/cobros/${cobroId}/abonos/${abonoId}`, sessionId, { method: 'DELETE' });

// Recalcula los montos aún no emitidos según el precio del plan
export const recalcularMontosApi = (sessionId, periodo) => {
  return fetchWithAuth('/cobros/recalcular', sessionId, { method: 'POST', body: { periodo } });
};

// Corrige a mano el monto esperado de un cobro (excepciones negociadas)
export const editarMontoCobroApi = (sessionId, cobroId, montoEsperado) => {
  return fetchWithAuth(`/cobros/${cobroId}/monto`, sessionId, { method: 'PUT', body: { montoEsperado } });
};

// Planes con su tabla de precios por tramo de facturación (plan_precio_tramo)
export const getPlanesTramosApi = (sessionId) => {
  return fetchWithAuth('/cobros/planes-tramos', sessionId);
};

// Cambia el plan del cliente desde un cobro por emitir. Mueve también el precio
// (mismo tramo, plan nuevo) y el plan que ve el CRM.
export const cambiarPlanCobroApi = (sessionId, cobroId, planId) => {
  return fetchWithAuth(`/cobros/${cobroId}/plan`, sessionId, { method: 'PUT', body: { planId } });
};

// Previsualiza la facturación masiva: lista lo que se emitiría (para revisar/editar)
// `periodo` 'YYYY-MM': el mes cuyos cobros se facturan (vacío = el mes en curso).
export const previsualizarFacturacionApi = (sessionId, periodo) => {
  return fetchWithAuth(`/cobros/previsualizar-facturacion${periodo ? `?periodo=${periodo}` : ''}`, sessionId);
};

// Facturación masiva: emite el lote. Si se pasa `facturas` (lista revisada), emite
// exactamente esa; si no, el backend la arma sola desde la BD.
export const facturarMasivoApi = (sessionId, facturas, periodo, mesPago) => {
  return fetchWithAuth('/cobros/facturar-masivo', sessionId,
    { method: 'POST', body: { ...(facturas ? { facturas } : {}), ...(periodo ? { periodo } : {}), ...(mesPago ? { mesPago } : {}) } });
};

// Progreso en vivo del robot masivo
export const progresoFacturacionApi = (sessionId) => {
  return fetchWithAuth('/cobros/progreso', sessionId);
};

// Vincula los folios emitidos con sus cobros (POR_EMITIR → PENDIENTE_PAGO)
export const vincularFoliosApi = (sessionId) => {
  return fetchWithAuth('/cobros/vincular-folios', sessionId, { method: 'POST' });
};

// Descuenta las notas de crédito: las anulaciones totales pasan el cobro a ANULADA
// y las parciales le rebajan el monto cobrable.
export const sincronizarNotasCreditoApi = (sessionId) => {
  return fetchWithAuth('/cobros/sincronizar-notas-credito', sessionId, { method: 'POST' });
};

// ---- Conciliar el mes contra la planilla de cobranza ----
// Los RUT que se mandan son los que DEBEN; el resto del periodo queda pagado.
// Arranca simulando: sin `simular: false` el servidor no escribe nada.
export const conciliarCobranzaApi = (sessionId, rutsQueDeben, { simular = true, periodo } = {}) =>
  fetchWithAuth('/cobros/conciliar', sessionId, { method: 'POST', body: { rutsQueDeben, simular, periodo } });

// Excel de revisión antes de facturar · 23-10-2026.
export const descargarRevisionExcelApi = (sessionId, periodo) =>
  fetchWithAuth(`/cobros/revision-excel${periodo ? `?periodo=${encodeURIComponent(periodo)}` : ''}`, sessionId);

export const previsualizarRevisionExcelApi = (sessionId, archivo) =>
  fetchWithAuth('/cobros/revision-excel/previsualizar', sessionId, { method: 'POST', body: { archivo } });

export const aplicarRevisionExcelApi = (sessionId, archivo) =>
  fetchWithAuth('/cobros/revision-excel/aplicar', sessionId, { method: 'POST', body: { archivo } });
