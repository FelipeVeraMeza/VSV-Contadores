// OFICINA VIRTUAL · MÓDULO INTERNO · 20-10-2026
// Con sesión y el permiso del CRM (server.js). Todo acotado a la organización
// de quien pregunta. Ver src/services/ov/admin.js.
import * as adm from '../services/ov/admin.js';
import { ErrorOv } from '../services/ov/solicitudes.js';
import { registrar } from '../utils/bitacora.js';
import { nombreArchivoContrato, nombreDelClienteFila, disposicionPdf } from '../lib/ovNombreArchivo.js';

const org = (req) => req.user?.organizacionId || null;
const usuario = (req) => ({ usuarioId: req.user?.usuarioId || null, nombre: req.user?.nombre || null, rol: req.user?.rol || null });

const responderError = (res, e, contexto) => {
  if (e instanceof ErrorOv) return res.status(e.status || 400).json({ success: false, message: e.message, ...e.extra });
  console.error(`❌ [OV] ${contexto}:`, e.message);
  return res.status(500).json({ success: false, message: 'No se pudo completar la operación.' });
};

// Lo que mueve un expediente queda en la bitácora del sistema, además de su
// propio historial (ov_evento).
const bitacora = (req, accion, s, descripcion) => registrar(req, {
  modulo: 'oficina_virtual', accion, entidad: 'ov_solicitud', entidadId: s?.id || req.params.id || null,
  descripcion: `${s?.codigo || ''} ${descripcion}`.trim(),
});

export const listar = async (req, res) => {
  try {
    const { estado, desde, hasta, canal, q, vencidas } = req.query;
    return res.json({ success: true, ...(await adm.listar(org(req), { estado, desde, hasta, canal, q, incluirVencidas: vencidas === '1' })) });
  } catch (e) { return responderError(res, e, 'listar'); }
};

export const detalle = async (req, res) => {
  try { return res.json({ success: true, ...(await adm.detalle(org(req), req.params.id)) }); }
  catch (e) { return responderError(res, e, 'detalle'); }
};

const accion = (nombre, fn, texto) => async (req, res) => {
  try {
    const s = await fn(req);
    const sol = s?.solicitud || s;
    await bitacora(req, nombre, sol, texto(sol, req));
    return res.json({ success: true, ...(s?.solicitud ? s : { solicitud: s }) });
  } catch (e) { return responderError(res, e, nombre); }
};

// Embudo: «No contar» una prueba del equipo / «Contar» de nuevo (20-11-2026).
export const marcarInterna = accion('embudo_interna', (req) => adm.marcarInterna(org(req), req.params.id, req.body?.interna === true, usuario(req)),
  (s) => (s?.interna ? 'marcada como prueba del equipo (no cuenta en el embudo)' : 'vuelve a contar en el embudo'));
export const migrupEnviado = accion('migrup_enviado', (req) => adm.migrupEnviado(org(req), req.params.id, usuario(req)), () => 'enviado a firma en MiGrup');
export const firmado = accion('subir_firmado', (req) => adm.subirFirmado(org(req), req.params.id, { pdf: req.body }, usuario(req)), (s) => `PDF firmado subido; correo final: ${s?.correo_resultado || '—'}`);
export const reenviarCorreo = accion('reenviar_correo', (req) => adm.enviarCorreoFinal(org(req), req.params.id, usuario(req)), (s) => `correo final reenviado: ${s?.correo_resultado || '—'}`);
export const rechazar = accion('rechazar', (req) => adm.rechazar(org(req), req.params.id, req.body?.motivo, usuario(req), { desiste: req.body?.desiste === true }), (_s, req) => `rechazada: ${String(req.body?.motivo || '').slice(0, 120)}`);
export const devolucionHecha = accion('devolucion_hecha', (req) => adm.devolucionHecha(org(req), req.params.id, usuario(req)), () => 'devolución hecha');
// Reintentar la factura que falló, con el visto bueno de quien revisó el SII (22-10-2026).
export const reintentarFactura = accion('reintentar_factura', async (req) => {
  const { reintentarFactura: reintentar } = await import('../services/ov/documentoTributario.js');
  return reintentar(org(req), req.params.id, usuario(req), { revisadoSii: req.body?.revisadoSii === true });
}, () => 'reintento de la factura (revisó el SII)');
// «Revisar en MiGrup» (11-12-2026): busca el contrato; si está lo liga, si no
// lo vuelve a enviar. Nunca reenvía algo que ya está (ver firmaMigrup.js).
export const revisarMigrup = async (req, res) => {
  try {
    const { revisarEnMigrup } = await import('../services/ov/firmaMigrup.js');
    const r = await revisarEnMigrup(org(req), req.params.id, usuario(req));
    await bitacora(req, 'migrup_revisar', null, r.encontrado
      ? `revisado en MiGrup: estaba («${r.estado || '?'}»), ligado sin reenviar`
      : r.esperaPago ? 'revisado en MiGrup: no estaba; sube cuando el cliente pague'
        : `revisado en MiGrup: no estaba; reenvío ${r.reenviado ? 'hecho' : `fallido (${r.motivo || '?'})`}`);
    return res.json({ success: true, ...r });
  } catch (e) { return responderError(res, e, 'revisar en MiGrup'); }
};
export const darDeAlta = accion('alta_crm', (req) => adm.darDeAlta(org(req), req.params.id, usuario(req)), () => 'dado de alta en el CRM');

export const reenviarEnlace = async (req, res) => {
  try { return res.json({ success: true, ...(await adm.reenviarEnlace(org(req), req.params.id)) }); }
  catch (e) { return responderError(res, e, 'reenviar enlace'); }
};

// «Vimos que te interesó»: a quien llegó al pago y no terminó (05-12-2026).
export const invitarATerminar = async (req, res) => {
  try {
    const r = await adm.invitarATerminar(org(req), req.params.id, usuario(req));
    return res.json({ success: true, ...r });
  } catch (e) { return responderError(res, e, 'invitar a terminar'); }
};

const enviarPdf = (res, contenido, nombre) => {
  res.set('Content-Type', 'application/pdf');
  res.set('Content-Disposition', disposicionPdf(nombre));
  res.set('Cache-Control', 'private, no-store');
  return res.send(contenido);
};

export const documento = async (req, res) => {
  try {
    const d = await adm.documento(org(req), req.params.id);
    return enviarPdf(res, d.contenido, nombreArchivoContrato({ codigo: d.codigo, cliente: nombreDelClienteFila(d), etapa: `${d.tipo} v${d.version}` }));
  } catch (e) { return responderError(res, e, 'documento'); }
};

export const leerContenido = async (req, res) => {
  try { return res.json({ success: true, contenido: await adm.leerContenido(org(req)) }); }
  catch (e) { return responderError(res, e, 'contenido'); }
};
export const guardarContenido = async (req, res) => {
  try {
    const contenido = await adm.guardarContenido(org(req), req.body?.cambios, usuario(req));
    await registrar(req, { modulo: 'oficina_virtual', accion: 'editar_contenido', descripcion: `Textos de la landing: ${Object.keys(req.body?.cambios || {}).join(', ')}` });
    return res.json({ success: true, contenido });
  } catch (e) { return responderError(res, e, 'guardar contenido'); }
};
export const restablecerContenido = async (req, res) => {
  try { return res.json({ success: true, contenido: await adm.restablecerContenido(org(req), req.params.clave) }); }
  catch (e) { return responderError(res, e, 'restablecer contenido'); }
};

export const listarAnexos = async (req, res) => {
  try { return res.json({ success: true, anexos: await adm.listarAnexos(org(req)) }); }
  catch (e) { return responderError(res, e, 'anexos'); }
};
export const subirAnexo = async (req, res) => {
  try {
    const a = await adm.subirAnexo(org(req), { nombre: req.query.nombre, pdf: req.body }, usuario(req));
    await registrar(req, { modulo: 'oficina_virtual', accion: 'subir_anexo', entidad: 'ov_anexo', entidadId: a.id, descripcion: `Anexo «${a.nombre}»` });
    return res.status(201).json({ success: true, anexo: a });
  } catch (e) { return responderError(res, e, 'subir anexo'); }
};
export const editarAnexo = async (req, res) => {
  try { return res.json({ success: true, anexo: await adm.editarAnexo(org(req), req.params.id, req.body || {}) }); }
  catch (e) { return responderError(res, e, 'editar anexo'); }
};
export const borrarAnexo = async (req, res) => {
  try {
    await adm.borrarAnexo(org(req), req.params.id);
    await registrar(req, { modulo: 'oficina_virtual', accion: 'borrar_anexo', entidad: 'ov_anexo', entidadId: req.params.id });
    return res.json({ success: true });
  } catch (e) { return responderError(res, e, 'borrar anexo'); }
};
export const anexoPdf = async (req, res) => {
  try { const a = await adm.anexoPdf(org(req), req.params.id); return enviarPdf(res, a.contenido, a.nombre); }
  catch (e) { return responderError(res, e, 'anexo'); }
};

export const chats = async (req, res) => {
  try { return res.json({ success: true, chats: await adm.listarChats(org(req), { sinRespuesta: req.query.sinRespuesta === '1' }) }); }
  catch (e) { return responderError(res, e, 'chats'); }
};
export const mensajesChat = async (req, res) => {
  try { return res.json({ success: true, mensajes: await adm.mensajesDeChat(org(req), req.params.id) }); }
  catch (e) { return responderError(res, e, 'mensajes'); }
};

export const embudo = async (req, res) => {
  try { return res.json({ success: true, ...(await adm.embudo(org(req), { desde: req.query.desde, hasta: req.query.hasta })) }); }
  catch (e) { return responderError(res, e, 'embudo'); }
};

// MODO PRUEBA (23-10-2026): si está encendido y cuánto dejaron las pruebas.
export const prueba = async (req, res) => {
  try {
    const { modoPrueba } = await import('../services/ov/solicitudes.js');
    return res.json({ success: true, modoPrueba: modoPrueba(), datos: await adm.datosDePrueba(org(req)) });
  } catch (e) { return responderError(res, e, 'prueba'); }
};

export const borrarPrueba = async (req, res) => {
  try {
    const r = await adm.borrarDatosDePrueba(org(req), usuario(req), { confirmar: req.body?.confirmar === true });
    await registrar(req, {
      modulo: 'oficina_virtual', accion: 'borrar_datos_prueba',
      descripcion: `Borró los datos de prueba: ${r.solicitudes} solicitudes, ${r.empresas} empresas, ${r.personas} personas, ${r.cobros} cobros y ${r.tareas} tareas.`,
      detalle: r,
    });
    return res.json({ success: true, borrados: r });
  } catch (e) { return responderError(res, e, 'borrar datos de prueba'); }
};

// ---------------------------------------------------------------------------
// CONTRATOS DEL EQUIPO · renovaciones y contratos nuevos (14-11-2026)
// Ver src/services/ov/contratosEquipo.js.
// ---------------------------------------------------------------------------
const ce = () => import('../services/ov/contratosEquipo.js');
const bitacoraContrato = (req, accionNombre, ct, descripcion) => registrar(req, {
  modulo: 'oficina_virtual', accion: accionNombre, entidad: 'ov_solicitud', entidadId: ct?.id || req.params.id || null,
  descripcion: `${ct?.codigo || ''} ${descripcion}`.trim(),
});

export const contratos = async (req, res) => {
  try { return res.json({ success: true, contratos: await (await ce()).listarContratos(org(req)) }); }
  catch (e) { return responderError(res, e, 'listar contratos'); }
};
export const contratosEmpresas = async (req, res) => {
  try { return res.json({ success: true, empresas: await (await ce()).buscarEmpresas(org(req), req.query.q) }); }
  catch (e) { return responderError(res, e, 'buscar empresas'); }
};
export const contratoDesdeEmpresa = async (req, res) => {
  try { return res.json({ success: true, ...(await (await ce()).prepararDesdeEmpresa(org(req), req.params.empresaId)) }); }
  catch (e) { return responderError(res, e, 'preparar contrato'); }
};
export const contrato = async (req, res) => {
  try { return res.json({ success: true, contrato: await (await ce()).verContrato(org(req), req.params.id) }); }
  catch (e) { return responderError(res, e, 'ver contrato'); }
};
/** La vista previa del editor: el PDF real con lo que hay en pantalla, sin guardar. */
export const vistaPdfContrato = async (req, res) => {
  try {
    const pdf = await (await ce()).vistaPdf(req.body || {});
    res.set({ 'Content-Type': 'application/pdf', 'Cache-Control': 'no-store', 'Content-Length': pdf.length });
    return res.end(pdf);
  } catch (e) { return responderError(res, e, 'vista previa del contrato'); }
};
export const guardarContrato = async (req, res) => {
  try {
    const ct = await (await ce()).guardarContrato(org(req), { ...(req.body || {}), id: req.params.id || null }, usuario(req));
    await bitacoraContrato(req, req.params.id ? 'contrato_editado' : 'contrato_creado', ct, `contrato del equipo guardado (${ct.motivo})`);
    return res.json({ success: true, contrato: ct });
  } catch (e) { return responderError(res, e, 'guardar contrato'); }
};
export const enviarContrato = async (req, res) => {
  try {
    // «Ya pagó» (17-11-2026): { pago: { yaPagado: true, fecha, nota } }.
    const pago = req.body?.pago?.yaPagado ? { yaPagado: true, fecha: req.body.pago.fecha || null, nota: req.body.pago.nota || '' } : null;
    const r = await (await ce()).enviarContrato(org(req), req.params.id, usuario(req), { pago });
    await bitacoraContrato(req, 'contrato_enviado', r.contrato, pago ? 'contrato enviado al cliente, pagado por transferencia (firma)' : 'contrato enviado al cliente (pago y firma)');
    return res.json({ success: true, ...r });
  } catch (e) { return responderError(res, e, 'enviar contrato'); }
};
/** Enviado y sin la firma del cliente: se corrige el mismo contrato (04-12-2026). */
export const corregirContrato = async (req, res) => {
  try {
    const r = await (await ce()).corregirContrato(org(req), { ...(req.body || {}), id: req.params.id }, usuario(req));
    await bitacoraContrato(req, 'contrato_corregido', r.contrato, 'contrato corregido y reenviado antes de la firma del cliente');
    return res.json({ success: true, ...r });
  } catch (e) { return responderError(res, e, 'corregir contrato'); }
};
/** Nota de crédito para la factura del contrato, antes de corregirlo (solo administrador). */
export const anularFacturaContrato = async (req, res) => {
  try {
    const m = await import('../services/ov/documentoTributario.js');
    const r = await m.anularFactura(org(req), req.params.id, usuario(req), { revisadoSii: req.body?.revisadoSii === true });
    const ct = await (await ce()).verContrato(org(req), req.params.id);
    await bitacoraContrato(req, 'contrato_factura_anulada', ct, `factura ${r.folio} anulada${r.nota ? ` con la nota de crédito ${r.nota}` : ''}`);
    return res.json({ success: true, contrato: ct, ...r });
  } catch (e) { return responderError(res, e, 'anular la factura del contrato'); }
};
/** Un contrato enviado y sin pagar: el cliente pagó por transferencia (solo administrador). */
export const registrarPagoContrato = async (req, res) => {
  try {
    const r = await (await ce()).registrarPagoContrato(org(req), req.params.id, usuario(req), { fecha: req.body?.fecha || null, nota: req.body?.nota || '' });
    await bitacoraContrato(req, 'contrato_pago_manual', r.contrato, 'pago por transferencia registrado');
    return res.json({ success: true, ...r });
  } catch (e) { return responderError(res, e, 'registrar pago del contrato'); }
};
export const reenviarContrato = async (req, res) => {
  try {
    const r = await (await ce()).reenviarContrato(org(req), req.params.id, usuario(req));
    await bitacoraContrato(req, 'contrato_reenviado', r.contrato, 'contrato reenviado al cliente');
    return res.json({ success: true, ...r });
  } catch (e) { return responderError(res, e, 'reenviar contrato'); }
};
export const descartarContrato = async (req, res) => {
  try {
    const r = await (await ce()).descartarContrato(org(req), req.params.id);
    await bitacoraContrato(req, 'contrato_descartado', r, 'borrador descartado');
    return res.json({ success: true, ...r });
  } catch (e) { return responderError(res, e, 'descartar contrato'); }
};
export const contratosVencimientos = async (req, res) => {
  try { return res.json({ success: true, ...(await (await ce()).vencimientos(org(req))) }); }
  catch (e) { return responderError(res, e, 'vencimientos'); }
};
