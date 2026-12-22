// =====================================================================
// 📄 LLAMADAS AL FACTURADOR (rutas /api/dte/*)
// ---------------------------------------------------------------------
// Punto ÚNICO de entrada. Antes cada pantalla hacía su propio `fetch` y
// armaba las cabeceras a mano: 18 llamadas repartidas en 7 archivos. Por eso
// se coló el bug del registro de correos, que pedía los datos sin la cabecera
// de sesión, recibía 401 y mostraba la tabla vacía aunque hubiera 169 filas.
//
// Con esto, agregar `requireSession` en el servidor deja de ser riesgoso:
// todas las llamadas ya viajan autenticadas.
//
// OJO: acá NO se usa `fetchWithAuth` de apiClient.js a propósito. Ese envoltorio
// pasa todas las respuestas por `mapperToCamel`, que reescribiría las llaves de
// los objetos `datos` (jsonb) que el reenvío de correos devuelve y vuelve a
// mandar. Se usa `fetch` directo para que la forma de las respuestas quede
// exactamente igual que antes.
//
// Este archivo también lo importa el backend (dte.controllers.js), así que no
// puede tocar APIs del navegador fuera de una función.
// =====================================================================
import { API_BASE_URL } from "../../config.js";

const sesionActual = () => {
  if (typeof localStorage === 'undefined') return '';
  try {
    return JSON.parse(localStorage.getItem('user') || '{}')?.sessionId || '';
  } catch {
    return '';
  }
};

/**
 * `fetch` contra /api/dte con la sesión siempre puesta.
 * Devuelve la Response tal cual, igual que el `fetch` que reemplaza.
 */
export const dteFetch = (ruta, opciones = {}) => {
  const { body, headers, ...resto } = opciones;
  const llevaCuerpo = body !== undefined && body !== null;

  return fetch(`${API_BASE_URL}/dte${ruta}`, {
    ...resto,
    headers: {
      ...(llevaCuerpo ? { 'Content-Type': 'application/json' } : {}),
      'x-session-id': sesionActual(),
      ...headers,
    },
    ...(llevaCuerpo ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
  });
};

// ---------------------------------------------------------------------
// Emisión
// ---------------------------------------------------------------------
export const emitirManual        = (payload)  => dteFetch('/emitir-manual', { method: 'POST', body: payload });
export const emitirMasivo        = (facturas) => dteFetch('/emitir-masivo', { method: 'POST', body: { facturas } });
export const getProgresoMasivo   = ()         => dteFetch('/progreso-masivo');
export const detenerMasivo       = ()         => dteFetch('/detener-masivo', { method: 'POST' });

export const emitirExentaManual      = (payload)  => dteFetch('/emitir-exenta-manual', { method: 'POST', body: payload });
export const emitirMasivoExenta      = (facturas) => dteFetch('/emitir-masivo-exenta', { method: 'POST', body: { facturas } });
export const getProgresoMasivoExenta = ()         => dteFetch('/progreso-masivo-exenta');
export const detenerRobotExenta      = ()         => dteFetch('/detener-robot-exenta', { method: 'POST' });

export const emitirNota = (payload) => dteFetch('/emitir-nota', { method: 'POST', body: payload });
export const emitirDte  = (dteJson) => dteFetch('/emitir-dte',  { method: 'POST', body: { dteJson } });

// ---------------------------------------------------------------------
// Correos
// ---------------------------------------------------------------------
// `periodo` en formato YYYY-MM. Sin él, el backend muestra el mes que se está
// cobrando (el último con deuda).
export const getCorreosLog          = (periodo)       =>
  dteFetch(`/correos-log${periodo ? `?periodo=${periodo}-01` : ''}`);
export const reenviarCorreo         = (folio, datos)  => dteFetch('/reenviar-correo', { method: 'POST', body: { folio, datos: datos || null } });
export const reenviarCorreosMasivo  = (items)         => dteFetch('/reenviar-correos-masivo', { method: 'POST', body: { items } });
export const getProgresoReenvio     = ()              => dteFetch('/progreso-reenvio');

// ---------------------------------------------------------------------
// Recordatorios de pago
// ---------------------------------------------------------------------
// `tipo`: 'recordatorio' (por omisión) o 'suspension' (aviso de servicio
// suspendido, solo a vencidas). Mismo motor, mismo progreso.
// `fechaSuspension` ('AAAA-MM-DD'): el último plazo del aviso de suspensión
// (siempre hoy desde el 10-12-2026). Sin ella, el servidor pone hoy.
// `forzar`: también a quien el tope de avisos o un caso abierto dejaría fuera.
export const previewRecordatorios = (folios, tipo = 'recordatorio', fechaSuspension = null, forzar = false) => {
  const params = new URLSearchParams();
  if (folios?.length) params.set('folios', folios.join(','));
  if (tipo !== 'recordatorio') params.set('tipo', tipo);
  if (fechaSuspension) params.set('fechaSuspension', fechaSuspension);
  if (forzar) params.set('forzar', '1');
  const query = params.toString();
  return dteFetch(`/recordatorios/preview${query ? `?${query}` : ''}`);
};
export const enviarRecordatorios     = (folios, tipo = 'recordatorio', fechaSuspension = null, forzar = false) => dteFetch('/enviar-recordatorios', {
  method: 'POST',
  body: {
    ...(folios?.length ? { folios } : {}),
    ...(tipo !== 'recordatorio' ? { tipo } : {}),
    ...(fechaSuspension ? { fechaSuspension } : {}),
    ...(forzar ? { forzar: true } : {}),
  },
});
export const getProgresoRecordatorios = ()      => dteFetch('/recordatorios/progreso');

// ---------------------------------------------------------------------
// Facturas emitidas que la cobranza no persigue
// ---------------------------------------------------------------------
// NO recibe periodo a propósito: la gracia es ver TODAS de una vez. La pantalla
// filtra por mes, y por eso el problema se veía repartido —10 en agosto, 1 en
// septiembre— sin que nadie viera el total.
export const getFacturasSinCobro = (meses = 6) => dteFetch(`/facturas-sin-cobro?meses=${meses}`);

// ---------------------------------------------------------------------
// Compatibilidad: lo usaba GuiaDespachoModal antes de este archivo.
// ---------------------------------------------------------------------
export async function enviarDteABackend(dteJson) {
  const res = await emitirDte(dteJson);
  if (!res.ok) {
    const text = await res.text();
    throw new Error(text || "Error enviando DTE al búnker");
  }
  return res.json();
}

// Avance de la factura INDIVIDUAL, para que la pantalla diga en qué paso va.
export const getProgresoManual   = ()        => dteFetch('/progreso-manual');
export const cancelarManual      = ()        => dteFetch('/cancelar-manual', { method: 'POST' });

// Descargar el PDF de un folio. El servidor lo va a buscar al SII en el momento;
// no hay copia guardada, así que esto tarda entre 30 y 90 segundos.
export const descargarPdfFolio = (folio, tipo = 33) =>
  dteFetch(`/pdf/${folio}?tipo=${tipo}`);
