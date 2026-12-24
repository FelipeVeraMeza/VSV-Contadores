// Contratos de contabilidad con firma propia · 24-12-2026 · ver src/controllers/contratosFirma.controllers.js
import { fetchWithAuth } from './apiClient';

const B = '/contratos-firma';
const post = (sid, ruta, body = {}) => fetchWithAuth(`${B}${ruta}`, sid, { method: 'POST', body });
export const contratosApi = {
  listar: (sid) => fetchWithAuth(B, sid),
  ver: (sid, id) => fetchWithAuth(`${B}/${id}`, sid),
  generar: (sid, empresaId, reemplazar = false) => post(sid, `/empresa/${empresaId}/generar`, { reemplazar }),
  probar: (sid, empresaId) => post(sid, `/empresa/${empresaId}/prueba`),
  cargar: (sid, empresaId, datos) => post(sid, `/empresa/${empresaId}/cargar`, datos),
  completar: (sid, empresaId, datos) => fetchWithAuth(`${B}/empresa/${empresaId}/datos`, sid, { method: 'PUT', body: datos }),
  mover: (sid, id, accion, body = {}) => post(sid, `/${id}/${accion}`, body), // aprobar · enviar · anular · revocar · validar
  guardarPlantilla: (sid, datos) => post(sid, '/plantillas', datos),
  aprobarPlantilla: (sid, id) => post(sid, `/plantillas/${id}/aprobar`),
  ajustes: (sid, datos) => fetchWithAuth(`${B}/ajustes`, sid, { method: 'PUT', body: datos }),
};

const CAMPOS_CONTRATO = ['direccion', 'comuna', 'nombre_rep', 'rut_rep', 'email_corporativo'];
/** Entra al SII con la clave de la empresa y llena SOLO lo que está vacío en la ficha. */
export async function traerDelSii(sid, empresaId, leer) {
  const { cambios = [] } = await leer(fetchWithAuth(`/clientes/crm/${empresaId}/sii/consultar`, sid, { method: 'POST' }));
  const campos = cambios.filter((c) => CAMPOS_CONTRATO.includes(c.campo) && (!c.actual || /^sin direcci/i.test(c.actual))).map((c) => c.campo);
  if (!campos.length) throw new Error('El SII no trae los datos que faltan.');
  return leer(fetchWithAuth(`/clientes/crm/${empresaId}/sii/aplicar`, sid, { method: 'POST', body: { campos } }));
}

/** Abre un PDF que pide sesión. La pestaña se abre con el clic: después el navegador la bloquea. */
export async function abrirPdf(pendiente) {
  const w = window.open('', '_blank');
  try {
    const r = await pendiente();
    if (!r.ok) { const d = await r.json().catch(() => ({})); throw new Error(d.message || 'No se pudo abrir el archivo.'); }
    const url = URL.createObjectURL(await r.blob());
    if (w) w.location.href = url; else window.location.assign(url);
    setTimeout(() => URL.revokeObjectURL(url), 120_000);
  } catch (e) { w?.close(); throw e; }
}
export const pdfContrato = (sid, id, clase) => () => fetchWithAuth(`${B}/${id}/archivo${clase ? `?clase=${clase}` : ''}`, sid);
export const pdfVista = (sid, datos) => () => post(sid, '/plantillas/vista', datos);

export const leerArchivo = (f) => new Promise((ok, mal) => {
  if (!f) return mal(new Error('Elige un archivo.'));
  if (f.size > 6 * 1024 * 1024) return mal(new Error('El archivo pasa de 6 MB.'));
  const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => mal(new Error('No se pudo leer el archivo.')); r.readAsDataURL(f);
  return undefined;
});
