// ============================================================================
// WHATSAPP DE COBRANZA · 21-12-2026
// ----------------------------------------------------------------------------
// Sale desde el WhatsApp de quien lo aprieta, de a un cliente. Acá se aplican
// las reglas que la pantalla no puede saltarse: horario, feriados, tope por
// cliente, «no me escriban», y una pausa entre un envío y el siguiente (mandar
// en ráfaga desde un número personal es la forma más rápida de que lo bloqueen).
// ============================================================================
import { pool } from '../../database/db.js';
import * as bot from '../whatsapp/whatsappBot.js';
import * as repo from '../whatsapp/whatsappRepo.js';
import { notificarA } from '../../utils/notificaciones.js';
import { fueraDeHorario, pareceComprobante, pideNoEscribir } from '../../lib/cobranzaPlan.js';
import { ErrorCobranza, frenosDeCobranza, feriadosDe, casosVivos, guardarTelefono, hayPlan, abrirCaso } from './plan.js';

export const PAUSA_MS = 30_000;
const ultimoEnvio = new Map();     // usuario → cuándo salió el último

/** Valida todo antes de tocar WhatsApp. Las dependencias se cambian en las pruebas. */
export async function enviarWhatsappCobranza({ org, usuario, sesionId, telefono, texto, cobroIds = [], conPdf = false, forzar = false, guardarNumero = false }, {
  wa = bot, ahora = new Date(), bajarPdf = null, frenos = frenosDeCobranza,
} = {}) {
  const mensaje = String(texto || '').trim();
  if (!mensaje) throw new ErrorCobranza('Escribe el mensaje.');
  if (mensaje.length > 3000) throw new ErrorCobranza('El mensaje es demasiado largo.');
  const tel = repo.numeroChileno(telefono);
  if (!tel) throw new ErrorCobranza('El número no es válido. Usa uno chileno, por ejemplo 9 1234 5678.');
  if (!Array.isArray(cobroIds) || !cobroIds.length || cobroIds.length > 30) throw new ErrorCobranza('Falta la factura.');

  const { rows: cobros } = await pool.query(
    `SELECT cm.id, cm.empresa_id, TRIM(cm.folio) AS folio, cm.estado, e.razon_social FROM cobro_mensual cm JOIN empresa e ON e.id = cm.empresa_id
      WHERE cm.id = ANY($1::uuid[]) AND cm.organizacion_id IS NOT DISTINCT FROM $2::uuid`, [cobroIds, org]);
  if (cobros.length !== new Set(cobroIds).size) throw new ErrorCobranza('Una de las facturas no existe.', 404);
  const empresaId = cobros[0].empresa_id;
  if (cobros.some((c) => c.empresa_id !== empresaId)) throw new ErrorCobranza('Las facturas tienen que ser del mismo cliente.');
  if (cobros.some((c) => c.estado !== 'PENDIENTE_PAGO')) throw new ErrorCobranza('Una de las facturas ya no está pendiente: recarga la lista.', 409);

  // La sesión tiene que ser del que envía: los WhatsApp son personales.
  const { rows: [s] } = await pool.query('SELECT id, nombre FROM whatsapp_sesion WHERE id = $1 AND creado_por = $2 AND organizacion_id = $3 AND activo', [sesionId, usuario?.usuarioId || null, org]);
  if (!s) throw new ErrorCobranza('Ese WhatsApp no es tuyo o no está vinculado.', 403);

  const cierre = fueraDeHorario(ahora, await feriadosDe(ahora.getFullYear()));
  if (cierre) throw new ErrorCobranza(cierre, 409, { motivo: 'horario' });
  if ((await casosVivos(org, { empresaId })).some((k) => k.tipo === 'sin_whatsapp' && k.estado === 'aprobado')) {
    throw new ErrorCobranza('Este cliente pidió que no le escriban por WhatsApp. Usa el correo o llámalo.', 409, { motivo: 'sin_whatsapp' });
  }
  if (!forzar) {
    const frena = await frenos(org, { ahora });
    const porque = cobros.map((c) => frena({ id: c.id, empresaId })).find(Boolean);
    if (porque) throw new ErrorCobranza(`No conviene escribirle: ${porque}.`, 409, { motivo: 'freno', puedeForzar: true });
  }
  const ant = ultimoEnvio.get(usuario?.usuarioId) || 0;
  const falta = PAUSA_MS - (ahora.getTime() - ant);
  if (ant && falta > 0) throw new ErrorCobranza(`Espera ${Math.ceil(falta / 1000)} segundos entre un mensaje y otro: así WhatsApp no bloquea tu número.`, 429, { motivo: 'pausa', espera: Math.ceil(falta / 1000) });
  ultimoEnvio.set(usuario?.usuarioId, ahora.getTime());

  try {
    if (!await wa.existeEnWhatsapp(sesionId, tel)) throw new ErrorCobranza(`El +${tel} no tiene WhatsApp.`);
    let conv = await repo.conversacionPorTelefono(sesionId, tel);
    const nueva = !conv;
    if (!conv) conv = await repo.obtenerOCrearConversacion(sesionId, `${tel}@s.whatsapp.net`, cobros[0].razon_social, tel);
    // Si contesta, lo atiende una persona: la IA de ventas no se mete en una cobranza.
    if (nueva) await repo.setAutoIaConversacion(conv.id, false);
    if (!conv.empresa_id) await repo.vincularConversacion(conv.id, empresaId);
    await wa.enviarTexto(sesionId, conv, mensaje, { enviadoPor: usuario.usuarioId });
    for (const c of cobros) {
      await pool.query(
        `INSERT INTO cobro_gestion (organizacion_id, empresa_id, cobro_id, tipo, texto, usuario_id, usuario_nombre) VALUES ($1, $2, $3, 'whatsapp', $4, $5, $6)`,
        [org, empresaId, c.id, `WhatsApp de cobranza · factura ${c.folio}`, usuario.usuarioId, usuario.nombre || null]);
    }
    if (guardarNumero) await guardarTelefono(org, empresaId, tel).catch(() => false);
    // El PDF se baja del SII y tarda cerca de un minuto: va después, solo.
    if (conPdf) {
      (async () => {
        const bajar = bajarPdf || (await import('../../components/facturacion/scripts/buscar_pdf_folio.mjs')).buscarYDescargarPdf;
        const fallas = [];
        for (const c of cobros) {
          try {
            const pdf = await bajar(c.folio);
            await wa.enviarDocumento(sesionId, conv, { contenido: Buffer.from(pdf?.contenido || pdf?.pdf || pdf), nombre: `Factura ${c.folio}.pdf`, mime: 'application/pdf' }, { enviadoPor: usuario.usuarioId });
          } catch (e) { fallas.push(`${c.folio}: ${e.message}`); }
        }
        if (fallas.length) await notificarA([usuario.usuarioId], { tipo: 'whatsapp', titulo: `No salió el PDF para ${cobros[0].razon_social}`, descripcion: `El mensaje sí se envió. ${fallas.join(' · ')}`, organizacionId: org, prioridad: 'alta' });
      })().catch((e) => console.error('[Cobranza] PDF por WhatsApp:', e.message));
    }
    return { empresaId, razonSocial: cobros[0].razon_social, conversacionId: conv.id, folios: cobros.map((c) => c.folio), pdfEnCamino: conPdf };
  } catch (e) {
    // No salió: no se castiga con la pausa.
    ultimoEnvio.delete(usuario?.usuarioId);
    if (e instanceof ErrorCobranza) throw e;
    throw new ErrorCobranza(e.message || 'No se pudo enviar.');
  }
}

/**
 * CONTESTÓ UN DEUDOR (lo llama el bot con cada entrante). Avisa al dueño del
 * WhatsApp y al responsable de cobranza —a este último, sin el texto: el chat es
 * personal—, y deja «por revisar» lo que parece un comprobante. Nunca marca
 * nada como pagado.
 */
export async function alRecibirWhatsapp({ sesion, conv, texto = '', tipo = 'text' }, { avisar = notificarA } = {}) {
  if (!sesion?.organizacion_id || !conv?.empresa_id) return null;
  const { rows: [d] } = await pool.query(
    `SELECT e.razon_social, e.responsable_id ${await hayPlan() ? ', e.cobranza_responsable_id' : ', NULL::uuid AS cobranza_responsable_id'},
            EXISTS (SELECT 1 FROM cobro_gestion g WHERE g.empresa_id = e.id AND g.tipo = 'whatsapp' AND g.created_at > now() - interval '10 days') AS cobrado,
            EXISTS (SELECT 1 FROM cobro_mensual c WHERE c.empresa_id = e.id AND c.estado = 'PENDIENTE_PAGO') AS debe,
            EXISTS (SELECT 1 FROM notificacion n WHERE n.entidad = 'empresa' AND n.entidad_id = e.id AND n.tipo = 'cobranza_respuesta' AND n.created_at > now() - interval '6 hours') AS avisado
       FROM empresa e WHERE e.id = $1`, [conv.empresa_id]);
  if (!d?.cobrado || !d.debe) return null;
  const org = sesion.organizacion_id;
  const comprobante = pareceComprobante({ texto, tipo });
  const noMas = pideNoEscribir(texto);
  if (await hayPlan()) {
    const usuario = { usuarioId: null, nombre: 'WhatsApp' };
    if (comprobante) await abrirCaso({ org, usuario, empresaId: conv.empresa_id, tipo: 'comprobante', motivo: tipo === 'text' ? 'Dice que ya pagó por WhatsApp.' : 'Mandó un archivo por WhatsApp: puede ser el comprobante.', detalle: { conversacionId: conv.id } }).catch((e) => { if (e.estado !== 409) throw e; });
    if (noMas) await abrirCaso({ org, usuario, empresaId: conv.empresa_id, tipo: 'sin_whatsapp', motivo: 'Lo pidió el cliente por WhatsApp.' }).catch((e) => { if (e.estado !== 409) throw e; });
  }
  if (!d.avisado) {
    const responsable = d.cobranza_responsable_id || d.responsable_id;
    const quienes = [...new Set([sesion.creado_por, responsable].filter(Boolean))];
    for (const id of quienes) {
      await avisar([id], {
        tipo: 'cobranza_respuesta', organizacionId: org, entidad: 'empresa', entidadId: conv.empresa_id, prioridad: comprobante ? 'alta' : 'media',
        titulo: comprobante ? `${d.razon_social} dice que ya pagó` : `${d.razon_social} respondió la cobranza`,
        descripcion: id === sesion.creado_por ? (String(texto).slice(0, 200) || 'Mandó un archivo.') : 'Respondió por WhatsApp. Míralo en Cobranza → Hoy.',
      });
    }
  }
  return { comprobante, noMas };
}
