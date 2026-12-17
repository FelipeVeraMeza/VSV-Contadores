// OFICINA VIRTUAL · RUTAS PÚBLICAS · 20-10-2026
// ----------------------------------------------------------------------------
// Las llama el navegador del cliente, que no tiene cuenta en el sistema. El
// acceso a una solicitud es su token (32 bytes al azar, en la URL del enlace).
// Ninguna respuesta lleva datos de otro expediente, y un token inexistente o
// mal formado responde exactamente lo mismo (no se puede saber si existe).
// Ver src/services/ov/solicitudes.js.
// ============================================================================
import * as sol from '../services/ov/solicitudes.js';
import { responderChat } from '../services/ov/chat.js';
import { leerContenido } from '../services/ov/admin.js';
import { nombreArchivoContrato, disposicionPdf } from '../lib/ovNombreArchivo.js';
import { enlaceWhatsapp } from '../lib/ovSeguimiento.js';
import { PRECIO_NETO, PRECIO_IVA, PRECIO_TOTAL, EQUIVALENTE_MENSUAL, DIRECCION_OV, PLANES_OV } from '../lib/ovSolicitud.js';

const responderError = (res, e, contexto) => {
  if (e instanceof sol.ErrorOv) return res.status(e.status || 400).json({ success: false, message: e.message, ...e.extra });
  console.error(`❌ [OV] ${contexto}:`, e.message);
  return res.status(500).json({ success: false, message: 'No se pudo completar. Intenta de nuevo en un momento.' });
};

// Nada de lo que pasa por un token se guarda en cachés intermedios.
const sinCache = (res) => res.set('Cache-Control', 'no-store');

export const contenido = async (_req, res) => {
  try {
    const org = await sol.orgOv();
    const c = await leerContenido(org);
    // El botón de WhatsApp de la página (17-12-2026): el número de la empresa
    // (+56 9 2013 4015) o OV_WHATSAPP_VENTAS.
    const { numeroWhatsappVentas } = await import('../services/ov/seguimiento.js');
    const numero = await numeroWhatsappVentas().catch(() => null);
    res.set('Cache-Control', 'public, max-age=60');
    return res.json({
      success: true, contenido: c, direccion: DIRECCION_OV,
      whatsappVentas: enlaceWhatsapp(numero),
      // Modo prueba (OV_MODO_PRUEBA=1): la pantalla avisa que no se cobra.
      modoPrueba: sol.modoPrueba(),
      // El precio lo pone el sistema, no un texto editable.
      precio: { neto: PRECIO_NETO, iva: PRECIO_IVA, total: PRECIO_TOTAL, mensual: EQUIVALENTE_MENSUAL },
      // Los tres plazos (12-11-2026), el anual primero.
      planes: PLANES_OV.map(({ id, nombre, plazo, plazoLargo, meses, neto, iva, total, mensual, porAno, ahorro }) => (
        { id, nombre, plazo, plazoLargo, meses, neto, iva, total, mensual, porAno, ahorro })),
    });
  } catch (e) { return responderError(res, e, 'contenido'); }
};

export const visita = async (req, res) => {
  try {
    await sol.registrarVisita({ sesion: req.body?.sesion, utm: req.body?.utm, equipo: req.body?.equipo === true });
    return res.json({ success: true });
  } catch (e) { return responderError(res, e, 'visita'); }
};

/** La visita llegó al paso «Contratar» (embudo, 20-11-2026). */
export const visitaContratar = async (req, res) => {
  try {
    await sol.registrarVisita({ sesion: req.body?.sesion, utm: req.body?.utm, equipo: req.body?.equipo === true, paso: 'contratar' });
    return res.json({ success: true });
  } catch (e) { return responderError(res, e, 'visita'); }
};

export const crear = async (req, res) => {
  sinCache(res);
  try {
    const r = await sol.crearSolicitud({
      nombre: typeof req.body?.nombre === 'string' ? req.body.nombre.slice(0, 200) : null,
      correo: req.body?.correo, whatsapp: typeof req.body?.whatsapp === 'string' ? req.body.whatsapp.slice(0, 30) : null, utm: req.body?.utm, tokenPrevio: req.body?.tokenPrevio || null, otra: req.body?.otra === true,
      plan: typeof req.body?.plan === 'string' ? req.body.plan : null,
      extras: Array.isArray(req.body?.extras) ? req.body.extras : [],
      equipo: req.body?.equipo === true,
    });
    return res.status(201).json({ success: true, ...r });
  } catch (e) { return responderError(res, e, 'crear'); }
};

export const ver = async (req, res) => {
  sinCache(res);
  try {
    const solicitud = await sol.verSolicitud(req.params.token);
    // ¿Volvió después de invitarlo? Se avisa aparte: no frena la página.
    import('../services/correo/reglas.js').then((r) => r.avisarVueltaOv(solicitud.codigo)).catch(() => {});
    return res.json({ success: true, solicitud });
  }
  catch (e) { return responderError(res, e, 'ver'); }
};

export const verificarPago = async (req, res) => {
  sinCache(res);
  try { return res.json({ success: true, solicitud: await sol.verificarPago(req.params.token) }); }
  catch (e) { return responderError(res, e, 'verificar pago'); }
};

export const datos = async (req, res) => {
  sinCache(res);
  try { return res.json({ success: true, solicitud: await sol.guardarDatos(req.params.token, req.body || {}) }); }
  catch (e) { return responderError(res, e, 'datos'); }
};

export const contratoPdf = async (req, res) => {
  sinCache(res);
  try {
    const d = await sol.contratoPublico(req.params.token);
    res.set('Content-Type', 'application/pdf');
    res.set('Content-Disposition', disposicionPdf(nombreArchivoContrato({ codigo: d.codigo, cliente: d.cliente, etapa: d.tipo })));
    // La vista previa la arma el navegador con un blob (fetch con CORS): la API
    // no se abre a iframes de otro dominio.
    return res.send(d.contenido);
  } catch (e) { return responderError(res, e, 'contrato'); }
};

export const aceptar = async (req, res) => {
  sinCache(res);
  try {
    const r = await sol.aceptar(req.params.token, { sha256: req.body?.sha256, ip: req.ip, ua: req.get('user-agent') });
    return res.json({ success: true, ...r });
  } catch (e) { return responderError(res, e, 'aceptar'); }
};

export const devolucion = async (req, res) => {
  sinCache(res);
  try { return res.json({ success: true, ...(await sol.solicitarDevolucion(req.params.token, req.body || {})) }); }
  catch (e) { return responderError(res, e, 'devolución'); }
};

export const chat = async (req, res) => {
  sinCache(res);
  try {
    const r = await responderChat({ sesion: req.body?.sesion, mensaje: req.body?.mensaje, token: req.body?.token || null, ip: req.ip });
    return res.json({ success: true, ...r });
  } catch (e) { return responderError(res, e, 'chat'); }
};
