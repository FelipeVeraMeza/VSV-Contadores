// OFICINA VIRTUAL · LLAMADAS A LA API · 20-10-2026
// Las públicas (landing, pago, contrato, chat) van sin sesión: quien compra no
// tiene cuenta. Las del módulo interno, con la sesión (fetchWithAuth).
import { API_BASE_URL } from '../../config.js';
import { fetchWithAuth } from './apiClient.js';

const PUB = `${API_BASE_URL}/ov/publico`;

export class ErrorApi extends Error {
  constructor(mensaje, status, datos = {}) { super(mensaje); this.status = status; this.datos = datos; }
}

async function leer(res) {
  let d = null;
  try { d = await res.json(); } catch { /* sin cuerpo JSON */ }
  if (!res.ok || d?.success === false) throw new ErrorApi(d?.message || `Error ${res.status}`, res.status, d || {});
  return d;
}

const json = (metodo, ruta, cuerpo) => fetch(`${PUB}${ruta}`, {
  method: metodo,
  headers: cuerpo ? { 'Content-Type': 'application/json' } : undefined,
  body: cuerpo ? JSON.stringify(cuerpo) : undefined,
}).then(leer);

const t = (token) => encodeURIComponent(token);

export const ovPublico = {
  contenido: () => json('GET', '/contenido'),
  visita: (sesion, utm, equipo = false) => json('POST', '/visitas', { sesion, utm, equipo }),
  /** La visita llegó al paso «Contratar» (embudo). */
  visitaContratar: (sesion, utm, equipo = false) => json('POST', '/visitas/contratar', { sesion, utm, equipo }),
  crear: (datos) => json('POST', '/solicitudes', datos),
  ver: (token) => json('GET', `/solicitudes/${t(token)}`),
  verificarPago: (token) => json('POST', `/solicitudes/${t(token)}/verificar-pago`),
  datos: (token, datos) => json('PUT', `/solicitudes/${t(token)}/datos`, datos),
  aceptar: (token, sha256) => json('POST', `/solicitudes/${t(token)}/aceptar`, { sha256 }),
  devolucion: (token, cuenta) => json('POST', `/solicitudes/${t(token)}/devolucion`, cuenta),
  chat: (sesion, mensaje, token) => json('POST', '/chat', { sesion, mensaje, token: token || undefined }),
  /** La dirección del PDF, para abrirlo con un enlace normal (sin esperar una descarga). */
  urlContratoPdf: (token) => `${PUB}/solicitudes/${t(token)}/contrato.pdf`,
  /** El PDF del contrato como blob (la vista previa no usa un iframe a la API). */
  contratoPdf: async (token) => {
    const r = await fetch(`${PUB}/solicitudes/${t(token)}/contrato.pdf`);
    if (!r.ok) throw new ErrorApi('No se pudo cargar el contrato.', r.status);
    return r.blob();
  },
};

// ---------------------------------------------------------------------------
// Módulo interno
// ---------------------------------------------------------------------------
const priv = async (sid, ruta, opciones) => leer(await fetchWithAuth(`/ov${ruta}`, sid, opciones));

// Los PDF suben como cuerpo binario (application/pdf): fetchWithAuth convierte
// cualquier objeto en JSON, así que esta va aparte.
const subirPdf = async (sid, ruta, archivo) => {
  const r = await fetch(`${API_BASE_URL}/ov${ruta}`, {
    method: 'POST', headers: { 'Content-Type': 'application/pdf', 'x-session-id': sid }, body: archivo,
  });
  return leer(r);
};

const bajarPdf = async (sid, ruta) => {
  const r = await fetch(`${API_BASE_URL}/ov${ruta}`, { headers: { 'x-session-id': sid } });
  if (!r.ok) throw new ErrorApi('No se pudo descargar el documento.', r.status);
  return r.blob();
};

export const ovAdmin = {
  listar: (sid, filtros = {}) => {
    const qs = new URLSearchParams(Object.entries(filtros).filter(([, v]) => v !== '' && v !== null && v !== undefined && v !== false)).toString();
    return priv(sid, `/solicitudes${qs ? `?${qs}` : ''}`);
  },
  detalle: (sid, id) => priv(sid, `/solicitudes/${id}`),
  migrupEnviado: (sid, id) => priv(sid, `/solicitudes/${id}/migrup-enviado`, { method: 'POST' }),
  revisarMigrup: (sid, id) => priv(sid, `/solicitudes/${id}/migrup-revisar`, { method: 'POST' }),
  subirFirmado: (sid, id, archivo) => subirPdf(sid, `/solicitudes/${id}/firmado`, archivo),
  reenviarCorreo: (sid, id) => priv(sid, `/solicitudes/${id}/reenviar-correo`, { method: 'POST' }),
  reenviarEnlace: (sid, id) => priv(sid, `/solicitudes/${id}/reenviar-enlace`, { method: 'POST' }),
  invitar: (sid, id) => priv(sid, `/solicitudes/${id}/invitar`, { method: 'POST' }),
  rechazar: (sid, id, motivo, { desiste = false } = {}) => priv(sid, `/solicitudes/${id}/rechazar`, { method: 'POST', body: { motivo, desiste } }),
  devolucionHecha: (sid, id) => priv(sid, `/solicitudes/${id}/devolucion-hecha`, { method: 'POST' }),
  darDeAlta: (sid, id) => priv(sid, `/solicitudes/${id}/dar-de-alta`, { method: 'POST' }),
  reintentarFactura: (sid, id) => priv(sid, `/solicitudes/${id}/reintentar-factura`, { method: 'POST', body: { revisadoSii: true } }),
  documento: (sid, id) => bajarPdf(sid, `/documentos/${id}/pdf`),
  contenido: (sid) => priv(sid, '/contenido'),
  guardarContenido: (sid, cambios) => priv(sid, '/contenido', { method: 'PUT', body: { cambios } }),
  restablecer: (sid, clave) => priv(sid, `/contenido/${encodeURIComponent(clave)}`, { method: 'DELETE' }),
  anexos: (sid) => priv(sid, '/anexos'),
  subirAnexo: (sid, nombre, archivo) => subirPdf(sid, `/anexos?nombre=${encodeURIComponent(nombre)}`, archivo),
  editarAnexo: (sid, id, cambios) => priv(sid, `/anexos/${id}`, { method: 'PATCH', body: cambios }),
  borrarAnexo: (sid, id) => priv(sid, `/anexos/${id}`, { method: 'DELETE' }),
  anexoPdf: (sid, id) => bajarPdf(sid, `/anexos/${id}/pdf`),
  chats: (sid, sinRespuesta) => priv(sid, `/chats${sinRespuesta ? '?sinRespuesta=1' : ''}`),
  mensajes: (sid, id) => priv(sid, `/chats/${id}`),
  // Modo prueba (23-10-2026): si está encendido, cuánto dejaron las pruebas y borrarlo.
  prueba: (sid) => priv(sid, '/prueba'),
  borrarPrueba: (sid) => priv(sid, '/prueba/borrar', { method: 'POST', body: { confirmar: true } }),
  // Contratos del equipo: renovaciones y contratos nuevos (14-11-2026).
  contratos: (sid) => priv(sid, '/contratos'),
  vencimientos: (sid) => priv(sid, '/contratos/vencimientos'),
  buscarEmpresas: (sid, q) => priv(sid, `/contratos/empresas?q=${encodeURIComponent(q || '')}`),
  prepararContrato: (sid, empresaId) => priv(sid, `/contratos/empresas/${empresaId}`),
  contrato: (sid, id) => priv(sid, `/contratos/${id}`),
  /** La vista previa del editor: el PDF real con lo que hay en pantalla (no guarda nada). */
  vistaPdf: async (sid, entrada) => {
    const r = await fetch(`${API_BASE_URL}/ov/contratos/vista.pdf`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-session-id': sid }, body: JSON.stringify(entrada),
    });
    if (!r.ok) {
      let msg = 'No se pudo armar el PDF.';
      try { msg = (await r.json()).message || msg; } catch { /* no era JSON */ }
      throw new ErrorApi(msg, r.status);
    }
    return r.blob();
  },
  guardarContrato: (sid, id, datos) => priv(sid, id ? `/contratos/${id}` : '/contratos', { method: id ? 'PUT' : 'POST', body: datos }),
  // pago = { yaPagado: true, fecha, nota } cuando el cliente ya pagó por transferencia (17-11-2026).
  enviarContrato: (sid, id, pago = null) => priv(sid, `/contratos/${id}/enviar`, { method: 'POST', body: pago ? { pago } : {} }),
  registrarPagoContrato: (sid, id, datos) => priv(sid, `/contratos/${id}/pago`, { method: 'POST', body: datos }),
  corregirContrato: (sid, id, datos) => priv(sid, `/contratos/${id}/corregir`, { method: 'POST', body: datos }),
  anularFacturaContrato: (sid, id, datos = {}) => priv(sid, `/contratos/${id}/anular-factura`, { method: 'POST', body: datos }),
  reenviarContrato: (sid, id) => priv(sid, `/contratos/${id}/reenviar`, { method: 'POST' }),
  descartarContrato: (sid, id) => priv(sid, `/contratos/${id}`, { method: 'DELETE' }),
  /** Una prueba del equipo deja de contar en el embudo (o vuelve a contar). */
  marcarInterna: (sid, id, interna) => priv(sid, `/solicitudes/${id}/interna`, { method: 'POST', body: { interna } }),
  embudo: (sid, filtros = {}) => {
    const qs = new URLSearchParams(Object.entries(filtros).filter(([, v]) => v)).toString();
    return priv(sid, `/embudo${qs ? `?${qs}` : ''}`);
  },
};

/**
 * Descarga un blob con ese nombre de archivo (02-12-2026). Abrirlo en otra
 * pestaña pierde el nombre: al guardarlo, el navegador propone un código al azar
 * y después no hay cómo encontrar de qué cliente era.
 */
export function descargarBlob(blob, nombre) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = nombre || 'documento.pdf';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Abre un blob PDF en otra pestaña (y libera la URL después). */
export function abrirBlob(blob) {
  const url = URL.createObjectURL(blob);
  window.open(url, '_blank', 'noopener');
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
