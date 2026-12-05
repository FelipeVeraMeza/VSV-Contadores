// ============================================================================
// AVISO AL CLIENTE: «SU PAGO QUEDÓ REGISTRADO» · 10-11-2026
// ----------------------------------------------------------------------------
// «Cuando yo marqué en el sistema que la factura X fue pagada, que le llegue un
// correo automático al cliente indicando que su pago está registrado»
// (Víctor, vía Felipe, 10-11-2026 · ticket OBSERVACIONES 09-11).
//
// Cuándo sale: solo cuando una PERSONA registra el pago desde el Cobro del Mes
// («Marcar pagada» o «Pagos») y deja marcada la casilla «Avisar al cliente».
// Lo automático (Flow que entra solo, aprobar en lote en la bandeja, marcar en
// lote) NO avisa: eso queda como decisión pendiente en el ticket, y en lote
// gastaría la cuota diaria de Resend (100) sin que nadie lo vea venir.
//
// Si el aviso falla, el pago YA está guardado: el aviso nunca deshace ni frena
// un pago. Se devuelve { enviado, para | motivo } para que la pantalla lo diga.
//
// CORRECCIÓN (10-11-2026): si después se revierte ese pago o se borra el abono,
// al cliente se le manda un correo de corrección (`avisarCorreccionPago`). Solo
// si se le había avisado y todavía no se le corrigió; el motivo interno de la
// reversión NO va en el correo.
//
// Rastro: queda en «Enviados» (correo_campana/correo_envio, como cualquier
// correo del sistema) y en la gestión de cobranza de la empresa (cobro_gestion,
// tipo «correo»), que es donde el equipo mira qué se le dijo a cada cliente.
// ============================================================================
import crypto from 'node:crypto';
import { pool } from '../database/db.js';
import { enviarCorreo } from './mailer.js';
import { abrirRegistroTanda, anotarEnvio, cerrarRegistroTanda } from './registroEnvio.js';
import { perfilDe, armarRemitente, armarHtml, cuotaDelDia, guardarFirmaInline, borrarAdjuntos } from '../controllers/correos.controllers.js';
import { escaparValor } from './htmlCorreo.js';
import { saldoDeCobro } from '../lib/montosCobro.js';
import { NOMBRE_MEDIO } from '../lib/pagoDeCobro.js';
import { correoDeRespuesta } from './responsablePorDefecto.js';

const CORREO_VALIDO = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const clp = (v) => `$${Math.round(Number(v) || 0).toLocaleString('es-CL')}`;
const esc = (v) => escaparValor(v);
const fechaLarga = (iso) => (iso
    ? new Date(`${String(iso).slice(0, 10)}T12:00:00Z`).toLocaleDateString('es-CL', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
    : '');
const mesDe = (periodo) => (periodo
    ? new Date(`${String(periodo).slice(0, 7)}-02T12:00:00Z`).toLocaleDateString('es-CL', { month: 'long', year: 'numeric', timeZone: 'UTC' })
    : '');

/** Las direcciones válidas de un texto con varias («a@x.cl; b@y.cl»), sin repetir. */
export const correosDeTexto = (texto) => [...new Set(
    String(texto || '').split(/[;,\s]+/).map((x) => x.trim().toLowerCase()).filter((x) => CORREO_VALIDO.test(x)))];

/**
 * El correo. Puro: lo prueba qa/casos/aviso-pago-cliente.test.mjs.
 * @param d { razonSocial, folio, periodo, monto, fecha, medio, falta }
 *          `falta` > 0 → fue un abono y se dice cuánto queda.
 */
export const correoPagoRegistrado = (d) => {
    const abono = Number(d.falta) > 0;
    const folio = String(d.folio || '').trim();
    const mes = mesDe(d.periodo);
    const asunto = `Pago registrado${folio ? ` · Factura N° ${folio}` : ''} – ${d.razonSocial}`;
    const filas = [
        ['Empresa', d.razonSocial],
        folio ? ['Factura', `N° ${folio}${mes ? ` · servicio de ${mes}` : ''}`] : null,
        ['Monto recibido', clp(d.monto)],
        d.fecha ? ['Fecha del pago', fechaLarga(d.fecha)] : null,
        d.medio ? ['Medio de pago', NOMBRE_MEDIO[d.medio] || d.medio] : null,
        abono ? ['Saldo pendiente', clp(d.falta)] : ['Estado', 'Pagada'],
    ].filter(Boolean).map(([k, v], i, todas) => `
  <tr>
    <td style="padding:6px 10px;border-bottom:1px solid #f1f5f9;color:#475569">${esc(k)}</td>
    <td style="padding:6px 10px;border-bottom:1px solid #f1f5f9;text-align:right;font-variant-numeric:tabular-nums;${i === todas.length - 1 ? 'font-weight:600;color:#0f172a' : 'color:#1f2937'}">${esc(v)}</td>
  </tr>`).join('');
    const cuerpo = `
<p>Estimados <strong>${esc(d.razonSocial)}</strong>:</p>
<p>Les confirmamos que registramos su pago${folio ? ` de la <strong>factura N° ${esc(folio)}</strong>` : ''}. Muchas gracias.</p>
<table style="border-collapse:collapse;width:100%;max-width:460px;margin:8px 0 16px;font-size:14px">${filas}</table>
${abono
        ? `<p>Este pago se registró como <strong>abono</strong>. Queda un saldo pendiente de <strong>${esc(clp(d.falta))}</strong> con IVA.</p>`
        : '<p>La factura queda <strong>pagada por completo</strong>. No necesitan hacer nada más.</p>'}
<p>Si ven algún dato que no corresponde, respondan este correo y lo revisamos.</p>
<p>Saludos cordiales,<br>Equipo Simple Pyme</p>`;
    return { asunto, cuerpo };
};

/** A quién se le escribe: el correo de la ficha y, si no hay, un contacto activo (primero el pagador). */
const destinatarios = async (empresaId, correoFicha) => {
    const ficha = correosDeTexto(correoFicha);
    if (ficha.length) return ficha;
    const { rows } = await pool.query(
        `SELECT lower(trim(email)) AS email FROM empresa_contacto
          WHERE empresa_id = $1::uuid AND COALESCE(activo, true) AND email LIKE '%@%'
          ORDER BY (rol = 'pagador') DESC, created_at LIMIT 5`, [empresaId]).catch(() => ({ rows: [] }));
    const uno = rows.map((r) => r.email).find((x) => CORREO_VALIDO.test(x));
    return uno ? [uno] : [];
};

/** El correo de corrección. Puro: lo prueba qa/casos/observaciones-0911.test.mjs. */
export const correoCorreccionPago = (d) => {
    const folio = String(d.folio || '').trim();
    const asunto = `Corrección: ${folio ? `Factura N° ${folio}` : 'su pago'} – ${d.razonSocial}`;
    const cuerpo = `
<p>Estimados <strong>${esc(d.razonSocial)}</strong>:</p>
<p>Les escribimos para corregir nuestro aviso anterior${folio ? ` sobre la <strong>factura N° ${esc(folio)}</strong>` : ''}: el pago quedó registrado por error en nuestro sistema.</p>
${Number(d.falta) > 0
        ? `<p>Según nuestros registros, la factura tiene un saldo pendiente de <strong>${esc(clp(d.falta))}</strong> con IVA.</p>`
        : '<p>Estamos revisando el estado de la factura y les confirmaremos a la brevedad.</p>'}
<p>Si ya realizaron el pago, respondan este correo con el comprobante y lo revisamos de inmediato. Disculpen la confusión.</p>
<p>Saludos cordiales,<br>Equipo Simple Pyme</p>`;
    return { asunto, cuerpo };
};

// Los textos que deja cada correo en la gestión de cobranza: con ellos se sabe
// si a un cliente se le avisó un pago y si ya se le corrigió.
const MARCA_AVISO = 'Aviso automático de pago registrado';
const MARCA_CORRECCION = 'Aviso de corrección de pago';

/** La factura con su saldo, para los dos correos. */
const facturaDelCobro = async (cobroId, org) => {
    const { rows: [c] } = await pool.query(
        `SELECT cm.id, cm.empresa_id, TRIM(cm.folio) AS folio, cm.estado, cm.es_prueba, to_char(cm.periodo, 'YYYY-MM') AS periodo,
                cm.monto_esperado, cm.monto_facturado, cm.monto_anulado, cm.tipo_dte::text AS tipo_dte,
                COALESCE((SELECT SUM(a.monto) FROM cobro_abono a WHERE a.cobro_id = cm.id), 0) AS abonado,
                e.razon_social, e.email_corporativo
           FROM cobro_mensual cm JOIN empresa e ON e.id = cm.empresa_id
          WHERE cm.id = $1::uuid AND cm.organizacion_id IS NOT DISTINCT FROM $2::uuid`, [cobroId, org]);
    if (!c) return null;
    const { falta } = saldoDeCobro({
        estado: c.estado, montoEsperado: Number(c.monto_esperado) || 0,
        montoFacturado: c.monto_facturado === null ? null : Number(c.monto_facturado),
        montoAnulado: Number(c.monto_anulado) || 0, tipoDte: c.tipo_dte, montoPagado: Number(c.abonado) || 0,
    });
    // Una factura marcada PAGADA a mano no tiene abonos: su saldo es 0 aunque la cuenta diga otra cosa.
    return { ...c, pendiente: c.estado === 'PAGADA' ? 0 : Math.max(0, Math.round(falta)) };
};

/** Envía un correo al cliente con el perfil de quien actúa y deja el rastro. Nunca lanza. */
async function enviarAlCliente({ usuario, c, asunto, cuerpo, textoGestion, enviar }) {
    const org = usuario?.organizacionId || null;
    const para = await destinatarios(c.empresa_id, c.email_corporativo);
    if (!para.length) return { enviado: false, motivo: 'la empresa no tiene correo registrado' };
    const cuota = await cuotaDelDia(org);
    if (cuota.quedan < para.length) return { enviado: false, motivo: `se acabó la cuota de correos de hoy (vuelve a las ${cuota.reinicia})` };

    const perfil = await perfilDe(usuario?.usuarioId);
    const remitente = armarRemitente(perfil);
    const responder = await correoDeRespuesta(perfil, org);
    const firma = await guardarFirmaInline(perfil?.firma_imagen);
    // La despedida ya va en el cuerpo: la firma de texto del perfil la repetiría.
    const html = armarHtml(cuerpo, '', firma ? perfil?.firma_imagen : null, null);
    const campanaId = await abrirRegistroTanda({ organizacionId: org, usuarioId: usuario?.usuarioId, asunto, remitente, total: para.length });
    try {
        const seguimientoId = crypto.randomUUID();
        const correo = {
            registro: false, seguimientoId, tipo: 'aviso_pago',
            to: para.join(', '), subject: asunto, html, from: remitente,
            ...(responder ? { replyTo: responder } : {}),
            ...(firma ? { attachments: [firma] } : {}),
        };
        await enviar(correo);
        for (const [i, dest] of para.entries()) {
            await anotarEnvio(campanaId, { id: i === 0 ? seguimientoId : null, proveedorId: correo.proveedorId, tipo: 'aviso_pago', cobroId: c.id || null, organizacionId: org, empresaId: c.empresa_id, razonSocial: c.razon_social, destinatario: dest, asunto, cuerpo: html, estado: 'enviado' });
        }
        await cerrarRegistroTanda(campanaId, { enviados: para.length, fallidos: 0 });
    } catch (e) {
        for (const dest of para) {
            await anotarEnvio(campanaId, { organizacionId: org, empresaId: c.empresa_id, razonSocial: c.razon_social, destinatario: dest, asunto, cuerpo: null, estado: 'fallido', motivo: e.message });
        }
        await cerrarRegistroTanda(campanaId, { enviados: 0, fallidos: para.length });
        return { enviado: false, motivo: 'el proveedor de correo no lo aceptó' };
    } finally {
        if (firma) await borrarAdjuntos([firma]);
    }
    await pool.query(
        `INSERT INTO cobro_gestion (organizacion_id, empresa_id, cobro_id, tipo, texto, usuario_id, usuario_nombre)
         VALUES ($1, $2, $3, 'correo', $4, $5, $6)`,
        [org, c.empresa_id, c.id, `${textoGestion} enviado a ${para.join(', ')}`, usuario?.usuarioId || null, usuario?.nombre || null])
        .catch((e) => console.error('⚠️ [AVISO PAGO] no se anotó en la gestión:', e.message));
    return { enviado: true, para: para.join(', ') };
}

/**
 * Manda el aviso de un pago ya guardado. Nunca lanza: devuelve el resultado.
 * @param usuario { usuarioId, nombre, organizacionId }  quien registró el pago
 * @param monto   lo que se registró ahora (con IVA)
 * @param enviar  la vía de envío; las pruebas pasan una que no sale a internet
 */
export async function avisarPagoAlCliente({ usuario, cobroId, monto, fecha = null, medio = null, enviar = enviarCorreo }) {
    try {
        const c = await facturaDelCobro(cobroId, usuario?.organizacionId || null);
        if (!c) return { enviado: false, motivo: 'no se encontró la factura' };
        if (c.es_prueba) return { enviado: false, motivo: 'es un cobro de prueba' };
        const { asunto, cuerpo } = correoPagoRegistrado({
            razonSocial: c.razon_social, folio: c.folio, periodo: c.periodo, monto, fecha, medio, falta: c.pendiente,
        });
        return await enviarAlCliente({
            usuario, c, asunto, cuerpo, enviar,
            textoGestion: `${MARCA_AVISO} (${clp(monto)}${c.pendiente ? `, quedan ${clp(c.pendiente)}` : ', pagada'})`,
        });
    } catch (e) {
        console.error('⚠️ [AVISO PAGO] no se pudo avisar al cliente:', e.message);
        return { enviado: false, motivo: 'error al preparar el correo' };
    }
}

/**
 * Después de revertir un pago o borrar un abono: si al cliente se le avisó un
 * pago de esta factura y no se le ha corregido, se le escribe. Nunca lanza.
 * Devuelve null si no había nada que corregir.
 */
export async function avisarCorreccionPago({ usuario, cobroId, enviar = enviarCorreo }) {
    const org = usuario?.organizacionId || null;
    try {
        const { rows: [m] } = await pool.query(
            `SELECT max(created_at) FILTER (WHERE texto LIKE $2) AS aviso, max(created_at) FILTER (WHERE texto LIKE $3) AS correccion
               FROM cobro_gestion WHERE cobro_id = $1::uuid AND tipo = 'correo'`,
            [cobroId, `${MARCA_AVISO}%`, `${MARCA_CORRECCION}%`]);
        if (!m?.aviso || (m.correccion && m.correccion >= m.aviso)) return null;
        const c = await facturaDelCobro(cobroId, org);
        if (!c || c.es_prueba) return null;
        const { asunto, cuerpo } = correoCorreccionPago({ razonSocial: c.razon_social, folio: c.folio, falta: c.pendiente });
        return await enviarAlCliente({
            usuario, c, asunto, cuerpo, enviar,
            textoGestion: `${MARCA_CORRECCION} (la factura queda con ${clp(c.pendiente)} por pagar)`,
        });
    } catch (e) {
        console.error('⚠️ [AVISO PAGO] no se pudo mandar la corrección:', e.message);
        return { enviado: false, motivo: 'error al preparar el correo' };
    }
}
