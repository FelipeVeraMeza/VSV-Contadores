// CONTRATOS CON FIRMA PROPIA · 24-12-2026
// La lógica está en src/services/documentos/ (contratos.js y firmaPublica.js).
import * as S from '../services/documentos/contratos.js';
import * as P from '../services/documentos/firmaPublica.js';
import { ErrorFirma, hayFirma } from '../services/documentos/base.js';
import { registrar } from '../utils/bitacora.js';

const org = (req) => req.user?.organizacionId || null;
const responder = (res, e, que) => {
  if (e instanceof ErrorFirma) return res.status(e.status).json({ success: false, message: e.message, ...(e.estado ? { estado: e.estado } : {}), ...(e.problemas ? { problemas: e.problemas } : {}) });
  console.error(`❌ [CONTRATOS] ${que}:`, e?.message);
  return res.status(500).json({ success: false, message: `No se pudo ${que}.` });
};
const anota = (req, accion, descripcion, extra = {}) => registrar(req, { modulo: 'crm', accion, entidad: 'contrato', descripcion, ...extra });
/** `que` completa «No se pudo …». La función devuelve lo que viaja en la respuesta. */
const accion = (que, fn) => async (req, res) => {
  try { return res.json({ success: true, ...(await fn(req)) }); } catch (e) { return responder(res, e, que); }
};
const enviarPdf = (res, { contenido, nombre }, bajar) => {
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `${bajar ? 'attachment' : 'inline'}; filename="${nombre}"`);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  return res.send(Buffer.from(contenido));
};

// ---- Equipo ----
export const listar = accion('leer los contratos', async (req) => (await hayFirma() ? S.listar(org(req)) : { sinMigracion: true, items: [], planes: [], plantillas: [], resumen: null, config: null }));
export const ver = accion('abrir el contrato', async (req) => ({ contrato: await S.ver(org(req), req.params.id) }));
export const archivo = async (req, res) => {
  try { return enviarPdf(res, await S.descargar(org(req), req.params.id, ['original', 'firmado', 'manual'].includes(req.query.clase) ? req.query.clase : null), req.query.bajar === '1'); } catch (e) { return responder(res, e, 'abrir el archivo'); }
};
export const generar = accion('generar el contrato', async (req) => {
  const c = await S.generar(org(req), req.params.empresaId, req.user, { reemplazar: req.body?.reemplazar === true });
  await anota(req, 'contrato_generado', `Generó el contrato ${c.codigo} de ${c.razonSocial}`, { entidadId: c.id });
  return { contrato: c };
});
export const probar = accion('hacer la prueba', async (req) => {
  const c = await S.generar(org(req), req.params.empresaId, req.user, { prueba: true, correoPrueba: await S.correoDeUsuario(req.user?.usuarioId) });
  return { ...await S.enviar(org(req), c.id, req.user), codigo: c.codigo };
});
export const aprobar = accion('aprobar el contrato', async (req) => { const r = await S.aprobar(org(req), req.params.id, req.user); await anota(req, 'contrato_aprobado', 'Aprobó un contrato para enviarlo', { entidadId: r.id }); return r; });
export const enviar = accion('enviar el contrato', async (req) => { const r = await S.enviar(org(req), req.params.id, req.user); await anota(req, 'contrato_enviado', 'Envió un contrato a firmar', { entidadId: r.id }); return r; });
export const anular = accion('anular el contrato', async (req) => { const r = await S.anular(org(req), req.params.id, req.user, req.body?.motivo); await anota(req, 'contrato_anulado', 'Anuló un contrato', { entidadId: r.id, detalle: { motivo: req.body?.motivo || null } }); return r; });
export const revocar = accion('desactivar el enlace', async (req) => { const r = await S.revocar(org(req), req.params.id, req.user); await anota(req, 'contrato_enlace_revocado', 'Desactivó el enlace de un contrato', { entidadId: r.id }); return r; });
export const validar = accion('validar el contrato', async (req) => { const r = await S.validarManual(org(req), req.params.id, req.user, { aceptar: req.body?.aceptar === true, motivo: req.body?.motivo }); await anota(req, 'contrato_validado', r.estado === 'firmado' ? 'Validó un contrato firmado a mano' : 'Devolvió un contrato firmado a mano', { entidadId: r.id }); return r; });
export const cargar = accion('cargar el contrato', async (req) => { const r = await S.cargarFirmado(org(req), req.params.empresaId, req.user, { archivo: req.body?.archivo, fecha: req.body?.fecha }); await anota(req, 'contrato_cargado', `Cargó un contrato ya firmado (${r.codigo})`, { entidadId: r.id }); return r; });
export const completar = accion('guardar los datos', async (req) => { const r = await S.completarDatos(org(req), req.params.empresaId, req.body || {}); if (r.cambios.length) await anota(req, 'contrato_datos', `Completó datos para el contrato: ${r.cambios.join(', ')}`, { detalle: { empresaId: req.params.empresaId } }); return r; });
export const guardarPlantilla = accion('guardar la plantilla', async (req) => S.guardarPlantilla(org(req), req.body || {}, req.user));
export const aprobarPlantilla = accion('aprobar la plantilla', async (req) => { const r = await S.aprobarPlantilla(org(req), req.params.id, req.user); await anota(req, 'contrato_plantilla_aprobada', `Aprobó la versión ${r.version} de una plantilla de contrato`, { entidadId: r.id }); return r; });
export const vista = async (req, res) => { try { const { pdf } = await S.vistaPlantilla(org(req), req.body || {}); return enviarPdf(res, { contenido: pdf, nombre: 'vista-previa.pdf' }); } catch (e) { return responder(res, e, 'armar la vista previa'); } };
export const guardarConfig = accion('guardar los ajustes', async (req) => { const config = await S.guardarConfig(org(req), req.body || {}, req.user); await anota(req, 'contrato_ajustes', 'Cambió los ajustes de los contratos', { detalle: { automatico: config.automatico, recordatoriosActivos: config.recordatoriosActivos } }); return { config }; });

// ---- El cliente (sin sesión) ----
const origen = (req) => ({ ip: req.ip, agente: req.get('user-agent') });
export const verPublico = accion('abrir el contrato', async (req) => ({ contrato: await P.ver(req.params.token, origen(req)) }));
export const pdfPublico = async (req, res) => { try { return enviarPdf(res, await P.pdf(req.params.token), req.query.bajar === '1'); } catch (e) { return responder(res, e, 'abrir el contrato'); } };
export const codigoPublico = accion('mandar el código', async (req) => P.pedirCodigo(req.params.token, origen(req)));
export const firmarPublico = accion('firmar el contrato', async (req) => P.firmar(req.params.token, req.body || {}, origen(req)));
export const responderPublico = accion('enviar tu respuesta', async (req) => P.responder(req.params.token, req.body || {}, origen(req)));
export const subirPublico = accion('subir el archivo', async (req) => P.subir(req.params.token, req.body?.archivo, origen(req)));
