// ============================================================================
// LO QUE RESEND NOS AVISA DE CADA CORREO · 04-12-2026
// ----------------------------------------------------------------------------
// Entregado, rebotado, abierto, clic, spam, y las respuestas de los clientes.
// Las reglas están en lib/correoResend.js; acá se aplican en la base.
//
// · UNA SOLA VEZ: Resend reintenta. El svix_id se guarda en la MISMA transacción
//   que el cambio: si algo falla, no queda marcado como visto y el reintento
//   lo vuelve a procesar.
// · EL AVISO PUEDE GANARLE A LA FILA: «enviado» llega milésimas después de
//   mandar, a veces antes de que el correo quede anotado. Si es reciente y no
//   hay fila, se pide el reintento (REINTENTAR) en vez de darlo por perdido.
// · Los avisos a personas van DESPUÉS del COMMIT.
// ============================================================================
import { pool } from '../../database/db.js';
import { notificar } from '../../utils/notificaciones.js';
import { responsableDeEmpresa } from '../../utils/responsablePorDefecto.js';
import { sanitizarHtmlCorreo } from '../../utils/htmlCorreo.js';
import { verRecibido } from './resendApi.js';
import {
    cambiosPorEvento, estadoEntregaNuevo, alertaRebotes,
    envioDesdeDireccion, esRespuestaAutomatica, uidDesdeProveedor,
} from '../../lib/correoResend.js';

export const REINTENTAR = 'reintentar';
const ESPERA_FILA_MS = 2 * 60 * 1000;
const COLUMNAS = new Set(['entregado_at', 'demorado_at', 'rebotado_at', 'rebote_tipo', 'rebote_detalle',
    'spam_at', 'abierto_at', 'clic_at', 'clic_pago_at', 'aperturas', 'clics']);

export async function procesarEvento({ svixId, evento, pedirCuerpo = verRecibido, ahora = Date.now() }) {
    const tipo = String(evento?.type || '');
    const datos = evento?.data || {};
    if (tipo === 'email.received') return procesarRecibido({ svixId, datos, pedirCuerpo });

    const cambios = cambiosPorEvento(tipo, datos);
    if (!cambios || !datos.email_id) return 'ignorado';

    const despues = [];
    const c = await pool.connect();
    try {
        await c.query('BEGIN');
        // Un correo a varias direcciones puede tener varias filas con el mismo id.
        const { rows: filas } = await c.query(
            'SELECT * FROM correo_envio WHERE proveedor_id = $1 ORDER BY created_at, id FOR UPDATE', [datos.email_id]);
        const edad = ahora - new Date(evento.created_at || ahora).getTime();
        if (!filas.length && edad < ESPERA_FILA_MS) { await c.query('ROLLBACK'); return REINTENTAR; }

        const f = filas[0] || null;
        const { rowCount: nuevo } = await c.query(
            `INSERT INTO correo_evento (svix_id, tipo, proveedor_id, envio_id, organizacion_id, datos, ocurrido_at)
             VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7) ON CONFLICT (svix_id) DO NOTHING`,
            [svixId, tipo, datos.email_id, f?.id || null, f?.organizacion_id || null,
             JSON.stringify(datos), evento.created_at || null]);
        if (!nuevo) { await c.query('ROLLBACK'); return 'repetido'; }

        for (const fila of filas) {
            const sets = ['estado_entrega = $2', 'ultimo_evento_at = now()'];
            const args = [fila.id, estadoEntregaNuevo(fila.estado_entrega, cambios.entrega)];
            for (const [col, v] of Object.entries(cambios.columnas || {})) {
                if (!COLUMNAS.has(col)) continue;
                if (v === 'now') sets.push(`${col} = now()`);
                else if (v === 'primero') sets.push(`${col} = COALESCE(${col}, now())`);
                else { args.push(v); sets.push(`${col} = $${args.length}`); }
            }
            for (const col of Object.keys(cambios.sumar || {})) if (COLUMNAS.has(col)) sets.push(`${col} = ${col} + 1`);
            // Un programado que ya salió pasa a enviado recién ahora.
            if (fila.estado === 'programado' && cambios.entrega !== 'programado') sets.push("estado = 'enviado'", 'enviado_at = now()');
            if (tipo === 'email.bounced') sets.push("estado = 'rebotado'", `motivo = 'Rebotó: la dirección no lo recibió'`);
            await c.query(`UPDATE correo_envio SET ${sets.join(', ')} WHERE id = $1`, args);
        }

        if (f) {
            // Con varias direcciones en el mismo correo, Resend no dice cuál
            // rebotó: no se marca ninguna, para no bloquear a la que sí sirve.
            const unica = (datos.to || []).length === 1 ? String(datos.to[0]).toLowerCase() : null;
            const duro = cambios.columnas?.rebote_tipo === 'duro';
            if (duro && !f.es_prueba) {
                if (unica) await c.query(
                    `INSERT INTO correo_invalido (organizacion_id, correo, empresa_id, motivo, envio_id)
                     VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`,
                    [f.organizacion_id, unica, f.empresa_id, cambios.columnas.rebote_detalle, f.id]);
                const { rows: [tel] } = await c.query("SELECT COALESCE(NULLIF(whatsapp, ''), telefono_corporativo) AS t FROM empresa WHERE id = $1", [f.empresa_id]);
                const fono = String(tel?.t || '').replace(/\D/g, '');
                despues.push(() => avisar(f, {
                    tipo: 'correo_rebotado', prioridad: 'alta',
                    titulo: `Correo rebotado: ${f.razon_social || f.destinatario}`,
                    descripcion: `${f.destinatario} no existe o no recibe correos. Corrige la dirección en su ficha.${fono.length >= 8 ? ` Mientras, escríbele por WhatsApp: https://wa.me/${fono.length === 9 ? `56${fono}` : fono}` : ''}`,
                }));
            }
            if (tipo === 'email.complained' && unica) await c.query(
                `INSERT INTO correo_baja (organizacion_id, correo, motivo, origen, campana_id)
                 VALUES ($1,$2,'Lo marcó como spam','spam',$3) ON CONFLICT DO NOTHING`,
                [f.organizacion_id, unica, f.campana_id]);
            // Primer clic al enlace de pago: queda en el seguimiento del cobro.
            // «Nota» y no «contacto»: los antivirus también abren enlaces.
            if (cambios.columnas?.clic_pago_at && !f.clic_pago_at && f.cobro_id && f.empresa_id) await c.query(
                `INSERT INTO cobro_gestion (organizacion_id, empresa_id, cobro_id, tipo, texto, usuario_nombre)
                 VALUES ($1,$2,$3,'nota','Se abrió el enlace de pago desde el correo','Octopus')`,
                [f.organizacion_id, f.empresa_id, f.cobro_id]);
            if (tipo === 'email.bounced' && f.campana_id) {
                const { rows: [t] } = await c.query(
                    `SELECT count(*)::int AS total, count(rebotado_at)::int AS rebotes FROM correo_envio WHERE campana_id = $1`, [f.campana_id]);
                if (alertaRebotes(t)) {
                    const { rowCount } = await c.query(
                        'UPDATE correo_campana SET alerta_rebotes_at = now() WHERE id = $1 AND alerta_rebotes_at IS NULL', [f.campana_id]);
                    if (rowCount) despues.push(() => avisar(f, {
                        tipo: 'correo_rebotes', prioridad: 'alta', titulo: `Muchos rebotes: ${t.rebotes} de ${t.total} correos`,
                        descripcion: `En «${f.asunto_final || 'el último envío'}». Revisa las direcciones antes de volver a enviar.`,
                    }));
                }
            }
        }
        await c.query('COMMIT');
    } catch (e) {
        await c.query('ROLLBACK').catch(() => {});
        throw e;
    } finally { c.release(); }
    for (const fn of despues) await fn().catch(e => console.error('⚠️ [RESEND] aviso:', e.message));
    return 'ok';
}

// A quién se le avisa: quien mandó el correo; si no hay, el responsable del cliente.
async function avisar(fila, aviso) {
    let para = null;
    if (fila.campana_id) {
        const { rows } = await pool.query('SELECT enviado_por FROM correo_campana WHERE id = $1', [fila.campana_id]);
        para = rows[0]?.enviado_por || null;
    }
    if (!para && fila.organizacion_id) {
        const r = await responsableDeEmpresa(fila.empresa_id, fila.organizacion_id);
        para = r?.id || (typeof r === 'string' ? r : null);
    }
    if (para) await notificar({ para, organizacionId: fila.organizacion_id, entidad: 'correo_envio', entidadId: fila.id, ...aviso });
}

// ---- La respuesta de un cliente ---------------------------------------------
// Solo entra lo que trae una dirección r-<envío> firmada por nosotros: cualquier
// otra cosa que llegue al subdominio no tiene dueño y se ignora.
async function procesarRecibido({ svixId, datos, pedirCuerpo }) {
    const envioId = envioDesdeDireccion([...(datos.to || []), ...(datos.cc || [])],
        process.env.CORREO_RESPUESTAS_SECRETO || process.env.ENCRYPTION_KEY || '');
    if (!envioId || !datos.email_id) return 'ignorado';
    const { rows: [f] } = await pool.query('SELECT * FROM correo_envio WHERE id = $1', [envioId]);
    if (!f) return 'ignorado';

    // Si el cuerpo no se puede leer se lanza: Resend reintenta y no queda una
    // respuesta vacía en la bandeja.
    const completo = await pedirCuerpo(datos.email_id);
    const crudo = String(datos.from || completo.from || '');
    const deCorreo = (crudo.match(/<([^>]+)>/)?.[1] || crudo).trim().toLowerCase();
    const deNombre = crudo.includes('<') ? crudo.split('<')[0].replace(/"/g, '').trim() : null;
    const asunto = String(datos.subject || '(sin asunto)').slice(0, 500);
    const automatica = esRespuestaAutomatica({ asunto, encabezados: completo.headers || {}, de: crudo });
    const adjuntos = (datos.attachments || []).filter(a => a.filename && a.content_disposition !== 'inline')
        .map(a => ({ nombre: a.filename, tipo: a.content_type || null, bytes: a.size || 0 }));

    const c = await pool.connect();
    let recibidoId;
    try {
        await c.query('BEGIN');
        const { rowCount: nuevo } = await c.query(
            `INSERT INTO correo_evento (svix_id, tipo, proveedor_id, envio_id, organizacion_id, datos)
             VALUES ($1,'email.received',$2,$3,$4,$5::jsonb) ON CONFLICT (svix_id) DO NOTHING`,
            [svixId, datos.email_id, f.id, f.organizacion_id, JSON.stringify(datos)]);
        if (!nuevo) { await c.query('ROLLBACK'); return 'repetido'; }
        const { rows } = await c.query(
            `INSERT INTO correo_recibido
                (organizacion_id, buzon, uid, uid_validity, message_id, de_nombre, de_correo, para, asunto, fecha,
                 cuerpo_texto, cuerpo_html, tiene_adjuntos, adjuntos, empresa_id, origen, proveedor_id, envio_id, es_automatica)
             VALUES ($1,'RESEND',$2,0,$3,$4,$5,$6,$7,COALESCE($8::timestamptz, now()),$9,$10,$11,$12::jsonb,$13,'resend',$14,$15,$16)
             ON CONFLICT DO NOTHING RETURNING id`,
            [f.organizacion_id, uidDesdeProveedor(datos.email_id), datos.message_id?.slice(0, 500) || null,
             deNombre?.slice(0, 300) || null, deCorreo.slice(0, 320), (datos.to || []).join(', ').slice(0, 2000), asunto,
             datos.created_at || null, completo.text || null, completo.html ? sanitizarHtmlCorreo(completo.html) : null,
             adjuntos.length > 0, JSON.stringify(adjuntos), f.empresa_id, datos.email_id, f.id, automatica]);
        recibidoId = rows[0]?.id;
        if (recibidoId && f.cobro_id && f.empresa_id && !automatica) await c.query(
            `INSERT INTO cobro_gestion (organizacion_id, empresa_id, cobro_id, tipo, texto, usuario_nombre)
             VALUES ($1,$2,$3,'nota',$4,'Octopus')`,
            [f.organizacion_id, f.empresa_id, f.cobro_id, `El cliente respondió el correo: «${asunto.slice(0, 120)}»`]);
        await c.query('COMMIT');
    } catch (e) {
        await c.query('ROLLBACK').catch(() => {});
        throw e;
    } finally { c.release(); }

    if (recibidoId && !automatica) await avisar(f, {
        tipo: 'correo_respuesta', titulo: `${f.razon_social || deNombre || deCorreo} respondió un correo`,
        descripcion: asunto + (adjuntos.length && f.cobro_id ? ' · Trae adjunto: puede ser un comprobante de pago.' : ''),
    }).catch(e => console.error('⚠️ [RESEND] aviso:', e.message));
    return 'ok';
}
