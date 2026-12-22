// Cobranza · plan, hoy, control, casos, acuerdos y WhatsApp (21-12-2026).
import { fetchWithAuth } from './apiClient';

const B = '/cobros/plan';
/** Llama y devuelve los datos; si el servidor dice que no, lanza con su mensaje. */
const pedir = async (sessionId, ruta, opciones) => {
  const r = await fetchWithAuth(`${B}${ruta}`, sessionId, opciones);
  const d = await r.json().catch(() => ({}));
  if (!r.ok || d?.success === false) throw Object.assign(new Error(d?.message || `El servidor respondió ${r.status}.`), { motivo: d?.motivo, puedeForzar: d?.puedeForzar, espera: d?.espera, estado: r.status });
  return d;
};
const post = (s, ruta, body = {}) => pedir(s, ruta, { method: 'POST', body });

export const getPlanCobranza = (s) => pedir(s, '');
export const guardarPlanCobranza = (s, plan) => pedir(s, '', { method: 'PUT', body: { plan } });
export const getCobranzaHoy = (s) => pedir(s, '/hoy');
export const getControlCobranza = (s) => pedir(s, '/control');
export const getWhatsappCobranza = (s) => pedir(s, '/whatsapp');
export const enviarWhatsappCobranza = (s, datos) => post(s, '/whatsapp', datos);
export const getContactosCobranza = (s, empresaId) => pedir(s, `/contactos/${empresaId}`);
export const crearEnlaceDeuda = (s, empresaId, cobroIds) => post(s, '/enlace-deuda', { empresaId, cobroIds });
export const abrirCaso = (s, datos) => post(s, '/casos', datos);
export const resolverCaso = (s, id, accion) => post(s, `/casos/${id}/${accion}`);
export const crearAcuerdo = (s, datos) => post(s, '/acuerdos', datos);
export const asignarResponsableCobranza = (s, empresaId, usuarioId) => pedir(s, '/responsable', { method: 'PUT', body: { empresaId, usuarioId } });
export const getFichaPlan = (s, empresaId) => pedir(s, `/ficha/${empresaId}`);
export const subirComprobante = (s, datos) => post(s, '/comprobantes', datos);
/** El archivo viaja con la sesión en la cabecera: se baja y se abre desde la memoria. */
export const abrirComprobante = async (s, id) => {
  const r = await fetchWithAuth(`${B}/comprobantes/${id}`, s);
  if (!r.ok) throw new Error('No se pudo abrir el archivo.');
  const url = URL.createObjectURL(await r.blob());
  window.open(url, '_blank', 'noopener');
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
};

export const archivoABase64 = (archivo) => new Promise((ok, mal) => {
  const l = new FileReader();
  l.onload = () => ok(String(l.result));
  l.onerror = () => mal(new Error('No se pudo leer el archivo.'));
  l.readAsDataURL(archivo);
});
