// Las rutas /api/cobros/plan/… · 21-12-2026. La lógica vive en
// services/cobranza/ y lib/cobranzaPlan.js; acá solo se valida y se anota quién.
import { registrar } from '../utils/bitacora.js';
import * as P from '../services/cobranza/plan.js';
import { enviarWhatsappCobranza } from '../services/cobranza/whatsapp.js';
import { enlaceDeDeuda } from '../services/flow/pagosFlow.js';
import { PLANTILLAS, CAMPOS, errorDePlantilla, CASOS } from '../lib/cobranzaPlan.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const id = (v, que = 'la empresa') => { if (!UUID.test(String(v || ''))) throw new P.ErrorCobranza(`Falta ${que}.`); return String(v); };
const org = (req) => req.user?.organizacionId || null;
/** Un error con mensaje para la persona se devuelve tal cual; el resto, no. */
const con = (que, fn) => async (req, res) => {
  try { const r = await fn(req, res); if (!res.headersSent) res.json({ success: true, ...r }); } catch (e) {
    const estado = e.estado || (e.name === 'ErrorPago' || e.constructor?.name === 'ErrorPago' ? e.status || e.codigo || 400 : 500);
    if (estado === 500) console.error(`❌ Cobranza · ${que}:`, e.message);
    res.status(estado).json({ success: false, message: estado === 500 ? `No se pudo ${que}.` : e.message, motivo: e.motivo, puedeForzar: e.puedeForzar, espera: e.espera });
  }
};
const anotar = (req, accion, entidad, entidadId, descripcion, detalle = {}) =>
  registrar(req, { modulo: 'cobranza', accion, entidad, entidadId, descripcion, detalle });

export const verHoy = con('armar la cobranza de hoy', (req) => P.cobranzaDeHoy(org(req), req.user));
export const verControl = con('armar el control', (req) => P.controlDeCobranza(org(req)));
export const verPlan = con('leer la configuración', async (req) => ({
  plan: await P.leerPlan(org(req)), hayPlan: await P.hayPlan(), campos: CAMPOS,
  plantillas: Object.entries(PLANTILLAS).map(([k, p]) => ({ id: k, ...p })),
}));
export const guardarPlan = con('guardar la configuración', async (req) => {
  for (const [k, t] of Object.entries(req.body?.plan?.plantillas || {})) {
    const malo = String(t || '').trim() && errorDePlantilla(t);
    if (malo) throw new P.ErrorCobranza(`${PLANTILLAS[k]?.nombre || k}: ${malo}`);
  }
  const antes = await P.leerPlan(org(req));
  const plan = await P.guardarPlan(org(req), req.body?.plan, req.user);
  await anotar(req, 'plan_cobranza', 'config', null, `Configuración de Cobranza: máximo ${plan.maxSemana} avisos por semana, ${plan.horasEntre} h entre avisos, secuencia ${plan.secuencia.activa ? `ACTIVA (${plan.secuencia.dias.join(', ')})` : 'apagada'}, meta ${plan.metaPct} %`, { antes, plan });
  return { plan };
});

export const abrirCaso = con('abrir el caso', async (req) => {
  const b = req.body || {};
  if (b.tipo === 'acuerdo' || b.tipo === 'comprobante') throw new P.ErrorCobranza('Ese caso no se abre así.');
  const k = await P.abrirCaso({ org: org(req), usuario: req.user, empresaId: id(b.empresaId), cobroId: b.cobroId ? id(b.cobroId, 'la factura') : null, tipo: String(b.tipo || ''), motivo: b.motivo });
  await anotar(req, 'caso_cobranza', 'empresa', k.empresaId, `${CASOS[k.tipo].nombre} · ${k.razonSocial}${k.motivo ? `: ${k.motivo}` : ''}`, { casoId: k.id, cobroId: k.cobroId });
  return { caso: k };
});
export const resolverCaso = (accion) => con('resolver el caso', async (req) => {
  const k = await P.resolverCaso({ org: org(req), usuario: req.user, id: id(req.params.id, 'el caso'), accion });
  await anotar(req, `caso_${accion}`, 'empresa', k.empresaId, `${CASOS[k.tipo].nombre} · ${k.razonSocial}: ${k.estado}`, { casoId: k.id, cobroId: k.cobroId });
  return { caso: k };
});
export const crearAcuerdo = con('crear el acuerdo', async (req) => {
  const b = req.body || {};
  const k = await P.crearAcuerdo({ org: org(req), usuario: req.user, empresaId: id(b.empresaId), cuotas: b.cuotas, primera: b.primera, motivo: b.motivo });
  await anotar(req, 'acuerdo_cuotas', 'empresa', k.empresaId, `Acuerdo con ${k.razonSocial}: $${k.detalle.total.toLocaleString('es-CL')} en ${k.detalle.cuotas.length} cuotas desde el ${k.detalle.cuotas[0].fecha}`, k.detalle);
  return { caso: k };
});

export const enviarWhatsapp = con('enviar el WhatsApp', async (req) => {
  const b = req.body || {};
  const r = await enviarWhatsappCobranza({ org: org(req), usuario: req.user, sesionId: id(b.sesionId, 'el WhatsApp desde donde sale'), telefono: b.telefono, texto: b.texto,
    cobroIds: (Array.isArray(b.cobroIds) ? b.cobroIds : []).map((x) => id(x, 'la factura')), conPdf: b.conPdf === true, forzar: b.forzar === true, guardarNumero: b.guardarNumero === true });
  await anotar(req, 'whatsapp_cobranza', 'empresa', r.empresaId, `WhatsApp de cobranza a ${r.razonSocial} · factura(s) ${r.folios.join(', ')}${b.forzar ? ' · enviado igual pese al aviso' : ''}`, { folios: r.folios, forzado: b.forzar === true });
  return r;
});
export const verWhatsapp = con('leer los WhatsApp', async (req) => ({ porEmpresa: await P.estadoDeWhatsapp(org(req), req.user?.usuarioId) }));
export const verContactos = con('leer los contactos', async (req) => ({ contactos: await P.contactosDe(org(req), id(req.params.empresaId)) }));
export const guardarTelefono = con('guardar el teléfono', async (req) => {
  const empresaId = id(req.body?.empresaId);
  const guardado = await P.guardarTelefono(org(req), empresaId, req.body?.telefono);
  if (guardado) await anotar(req, 'telefono_cliente', 'empresa', empresaId, 'Teléfono agregado a la ficha desde Cobranza');
  return { guardado };
});
export const enlaceDeuda = con('crear el enlace de pago', async (req) => {
  const cobros = Array.isArray(req.body?.cobroIds) && req.body.cobroIds.length ? req.body.cobroIds.map((x) => id(x, 'la factura')) : null;
  const r = await enlaceDeDeuda({ organizacionId: org(req), empresaId: id(req.body?.empresaId), cobroIds: cobros, creadoPor: req.user?.usuarioId || null });
  await anotar(req, 'enlace_deuda', 'empresa', req.body.empresaId, `Enlace de pago por ${r.folios.length} factura(s): ${r.folios.join(', ')}`, { folios: r.folios });
  return { enlace: r.enlace, monto: Math.round(Number(r.pago?.monto) || 0), folios: r.folios, reutilizado: r.reutilizado };
});

export const asignarResponsable = con('asignar al responsable', async (req) => {
  const empresaId = id(req.body?.empresaId);
  const razon = await P.asignarResponsable(org(req), empresaId, req.body?.usuarioId ? id(req.body.usuarioId, 'la persona') : null);
  await anotar(req, 'responsable_cobranza', 'empresa', empresaId, `Responsable de cobranza de ${razon}: ${req.body?.usuarioId ? 'asignado' : 'el de siempre'}`, { usuarioId: req.body?.usuarioId || null });
  return {};
});
export const verFicha = con('leer la ficha', async (req) => {
  const e = id(req.params.empresaId); const o = org(req);
  return { hayPlan: await P.hayPlan(), casos: await P.casosVivos(o, { empresaId: e }), historial: await P.historialDe(o, e), comprobantes: await P.comprobantesDe(o, e) };
});
export const subirComprobante = con('guardar el comprobante', async (req) => {
  const b = req.body || {};
  const r = await P.guardarComprobante({ org: org(req), usuario: req.user, cobroId: id(b.cobroId, 'la factura'), nombre: b.nombre, mime: b.mime, base64: b.base64 });
  await anotar(req, 'comprobante_pago', 'cobro', b.cobroId, `Comprobante adjunto: ${r.nombre}`);
  return { comprobante: r };
});
export const bajarComprobante = con('abrir el comprobante', async (req, res) => {
  const r = await P.leerComprobante(org(req), id(req.params.id, 'el archivo'));
  // Nunca se interpreta en el navegador como otra cosa que lo que es.
  res.set({ 'Content-Type': r.mime, 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': `inline; filename="${encodeURIComponent(r.nombre)}"`, 'Cache-Control': 'private, no-store' });
  res.send(r.contenido);
});
