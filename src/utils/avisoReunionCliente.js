// ============================================================================
// REUNIONES DEL CLIENTE: CORREO AL AGENDAR Y RECORDATORIO DEL DÍA · 10-11-2026
// ----------------------------------------------------------------------------
// «El cliente debe poder agendar reuniones en su sesión y tomar las reuniones
// de ahí mismo. Le debe llegar un correo recordatorio cuando agende la reunión
// y el mismo día de la reunión» (Víctor, vía Felipe · ticket OBSERVACIONES 09-11).
//
// El cliente es un USUARIO del sistema (rol Cliente), así que participa de la
// reunión como cualquiera: la lista de participantes es el permiso. Lo que
// faltaba era decírselo por correo, con la hora escrita completa y el camino
// para entrar (su cuenta → Inicio → Reuniones), sin el enlace suelto de la sala.
//
// El recordatorio del día corre a las 08:00 de Chile y avisa UNA vez por
// reunión y cliente: la marca es la notificación `reunion_recordatorio` que se
// le deja en la campana (sin columna nueva en la base).
// ============================================================================
import crypto from 'node:crypto';
import cron from 'node-cron';
import { pool } from '../database/db.js';
import { decrypt } from './crypto.js';
import { enviarCorreo } from './mailer.js';
import { notificar } from './notificaciones.js';
import { abrirRegistroTanda, anotarEnvio, cerrarRegistroTanda } from './registroEnvio.js';
import { perfilDe, armarRemitente, armarHtml, cuotaDelDia } from '../controllers/correos.controllers.js';
import { escaparValor } from './htmlCorreo.js';
import { FRONTEND_URL } from '../../config.js';
import { correoDeRespuesta } from './responsablePorDefecto.js';

const CORREO_VALIDO = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const esc = (v) => escaparValor(v);
const URL_APP = () => (process.env.FRONTEND_URL || FRONTEND_URL).replace(/\/+$/, '');

/** «martes 12 de noviembre, 15:30 h», en hora de Chile. */
export const cuandoEnChile = (iso) => {
    if (!iso) return '';
    const d = new Date(iso);
    const dia = d.toLocaleDateString('es-CL', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'America/Santiago' });
    const hora = d.toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'America/Santiago' });
    return `${dia}, ${hora} h`;
};

/**
 * El correo. Puro: lo prueba qa/casos/portal-reuniones-gastos.test.mjs.
 * @param tipo 'agendada' | 'hoy' | 'cambiada' | 'cancelada'
 * @param r    { titulo, iniciaAt, duracionMin, motivo, conQuien, razonSocial }
 */
const ASUNTO = {
    agendada: (c) => `Reunión agendada con Simple Pyme · ${c}`,
    hoy: (c) => `Recordatorio: hoy tienes reunión con Simple Pyme · ${c.split(', ').pop()}`,
    cambiada: (c) => `Cambió la hora de tu reunión con Simple Pyme · ${c}`,
    cancelada: (c) => `Se canceló tu reunión con Simple Pyme · ${c}`,
};
const INTRO = {
    agendada: 'Tu reunión por videollamada con Simple Pyme quedó <strong>agendada</strong>.',
    hoy: 'Te recordamos que <strong>hoy</strong> tienes una reunión por videollamada con Simple Pyme.',
    cambiada: 'Tu reunión por videollamada con Simple Pyme <strong>cambió de hora</strong>. Estos son los datos nuevos:',
    cancelada: 'Tu reunión por videollamada con Simple Pyme quedó <strong>cancelada</strong>.',
};
export const correoReunionCliente = (tipo, r) => {
    const cuando = cuandoEnChile(r.iniciaAt);
    const asunto = (ASUNTO[tipo] || ASUNTO.agendada)(cuando);
    const filas = [
        ['Cuándo', cuando],
        ['Duración', `${Number(r.duracionMin) || 30} minutos`],
        r.conQuien ? ['Con', r.conQuien] : null,
        r.razonSocial ? ['Empresa', r.razonSocial] : null,
        r.motivo ? ['Tema', r.motivo] : null,
    ].filter(Boolean).map(([k, v]) => `
  <tr>
    <td style="padding:6px 10px;border-bottom:1px solid #f1f5f9;color:#475569;vertical-align:top">${esc(k)}</td>
    <td style="padding:6px 10px;border-bottom:1px solid #f1f5f9;color:#1f2937">${esc(v)}</td>
  </tr>`).join('');
    const entrada = `${URL_APP()}/login`;
    const cuerpo = `
<p>Hola${r.nombre ? ` <strong>${esc(r.nombre)}</strong>` : ''}:</p>
<p>${INTRO[tipo] || INTRO.agendada}</p>
<table style="border-collapse:collapse;width:100%;max-width:460px;margin:8px 0 16px;font-size:14px">${filas}</table>
${tipo === 'cancelada'
        ? `<p>Si quieres agendar otra, entra a tu cuenta en <a href="${esc(entrada)}">${esc(entrada.replace(/^https?:\/\//, ''))}</a> y en <strong>Inicio → Reuniones</strong> elige otra hora.</p>`
        : `<p><strong>Para entrar:</strong> ingresa a tu cuenta en <a href="${esc(entrada)}">${esc(entrada.replace(/^https?:\/\//, ''))}</a>,
y en <strong>Inicio → Reuniones</strong> presiona <strong>Entrar</strong> a la hora de la reunión. Funciona desde el computador o el celular, sin instalar nada.</p>
<p>Si necesitas cambiar la hora o cancelarla, hazlo desde ahí mismo o responde este correo.</p>`}
<p>Saludos cordiales,<br>Equipo Simple Pyme</p>`;
    return { asunto, cuerpo };
};

/** El correo del usuario cliente (su cuenta) y, si no tiene, el de su empresa. */
export const correoDelCliente = async (usuarioId, empresaId) => {
    const { rows: [u] } = await pool.query('SELECT email_encrypted FROM usuario WHERE id = $1', [usuarioId]);
    let propio = '';
    try { propio = u?.email_encrypted ? String(decrypt(u.email_encrypted) || '').trim().toLowerCase() : ''; } catch { propio = ''; }
    if (CORREO_VALIDO.test(propio)) return propio;
    if (!empresaId) return null;
    const { rows: [e] } = await pool.query('SELECT email_corporativo FROM empresa WHERE id = $1', [empresaId]);
    return String(e?.email_corporativo || '').split(/[;,\s]+/).map((x) => x.trim().toLowerCase()).find((x) => CORREO_VALIDO.test(x)) || null;
};

/**
 * Manda el correo de una reunión a un usuario cliente. Nunca lanza.
 * @param remitenteId  el usuario del equipo que figura como remitente (su perfil de correo)
 */
export async function avisarReunionAlCliente({ tipo, reunion, clienteId, clienteNombre, remitenteId, conQuien, razonSocial, enviar = enviarCorreo }) {
    const org = reunion.organizacion_id ?? reunion.organizacionId ?? null;
    try {
        const para = await correoDelCliente(clienteId, reunion.empresa_id ?? reunion.empresaId ?? null);
        if (!para) return { enviado: false, motivo: 'el cliente no tiene correo registrado' };
        const cuota = await cuotaDelDia(org);
        if (cuota.quedan < 1) return { enviado: false, motivo: 'se acabó la cuota de correos de hoy' };

        const { asunto, cuerpo } = correoReunionCliente(tipo, {
            nombre: clienteNombre, titulo: reunion.titulo, iniciaAt: reunion.inicia_at ?? reunion.iniciaAt,
            duracionMin: reunion.duracion_min ?? reunion.duracionMin, motivo: reunion.descripcion, conQuien, razonSocial,
        });
        const perfil = await perfilDe(remitenteId);
        const remitente = armarRemitente(perfil);
        const responder = await correoDeRespuesta(perfil, org);
        const html = armarHtml(cuerpo, '', null, null);
        const campanaId = await abrirRegistroTanda({ organizacionId: org, usuarioId: remitenteId, asunto, remitente, total: 1 });
        try {
            const seguimientoId = crypto.randomUUID();
            const correo = { registro: false, seguimientoId, tipo: 'reunion', to: para, subject: asunto, html, from: remitente, ...(responder ? { replyTo: responder } : {}) };
            await enviar(correo);
            await anotarEnvio(campanaId, { id: seguimientoId, proveedorId: correo.proveedorId, tipo: 'reunion', organizacionId: org, empresaId: reunion.empresa_id ?? null, razonSocial: razonSocial || null, destinatario: para, asunto, cuerpo: html, estado: 'enviado' });
            await cerrarRegistroTanda(campanaId, { enviados: 1, fallidos: 0 });
            return { enviado: true, para };
        } catch (e) {
            await anotarEnvio(campanaId, { organizacionId: org, empresaId: reunion.empresa_id ?? null, razonSocial: razonSocial || null, destinatario: para, asunto, cuerpo: null, estado: 'fallido', motivo: e.message });
            await cerrarRegistroTanda(campanaId, { enviados: 0, fallidos: 1 });
            return { enviado: false, motivo: 'el proveedor de correo no lo aceptó' };
        }
    } catch (e) {
        console.error('⚠️ [REUNIÓN CLIENTE] no se pudo avisar:', e.message);
        return { enviado: false, motivo: 'error al preparar el correo' };
    }
}

// ---------------------------------------------------------------------------
// CUENTAS DE CLIENTE INVITADAS POR EL EQUIPO · 10-11-2026
// ---------------------------------------------------------------------------
// El equipo puede invitar a la cuenta del cliente desde Comunicaciones →
// Reuniones. A esa cuenta no le sirve el aviso interno («Convoca», «Temas»):
// le va SU correo, con cómo entrar desde su Inicio.

/** De estos usuarios, cuáles son cuentas de cliente. */
export async function clientesEntre(ids = []) {
    const lista = [...new Set((ids || []).filter(Boolean))];
    if (!lista.length) return new Set();
    const { rows } = await pool.query(`SELECT id FROM usuario WHERE id = ANY($1::uuid[]) AND rol::text = 'Cliente'`, [lista]);
    return new Set(rows.map((r) => r.id));
}

/**
 * Avisa a las cuentas de cliente que participan de la reunión. Nunca lanza.
 * @param tipo 'agendada' | 'cambiada' | 'cancelada'
 * @param remitenteId  quien hace el cambio (su perfil de correo)
 * @param soloA  si viene, solo a esos usuarios (los recién invitados)
 */
export async function avisarClientesDeReunion({ reunionId, tipo, remitenteId, soloA = null, enviar = enviarCorreo }) {
    try {
        const { rows } = await pool.query(
            `SELECT r.id, r.organizacion_id, r.titulo, r.descripcion, r.inicia_at, r.duracion_min, r.empresa_id,
                    e.razon_social, u.id AS cliente_id, u.nombre AS cliente_nombre,
                    (SELECT string_agg(o.nombre, ', ' ORDER BY o.nombre) FROM reunion_participante op JOIN usuario o ON o.id = op.usuario_id
                      WHERE op.reunion_id = r.id AND o.rol::text <> 'Cliente') AS con_quien
               FROM reunion r
               JOIN reunion_participante rp ON rp.reunion_id = r.id
               JOIN usuario u ON u.id = rp.usuario_id AND u.rol::text = 'Cliente' AND u.activo
               LEFT JOIN empresa e ON e.id = r.empresa_id
              WHERE r.id = $1 AND ($2::uuid[] IS NULL OR u.id = ANY($2::uuid[]))`,
            [reunionId, soloA ? [...soloA] : null]);
        const resultados = [];
        for (const f of rows) {
            // Si cambió la hora, el recordatorio del día tiene que volver a salir.
            if (tipo !== 'agendada') {
                await pool.query(`DELETE FROM notificacion WHERE usuario_id = $1 AND tipo = 'reunion_recordatorio' AND entidad = 'reunion' AND entidad_id = $2`,
                    [f.cliente_id, f.id]).catch(() => {});
            }
            resultados.push(await avisarReunionAlCliente({
                tipo, reunion: f, clienteId: f.cliente_id, clienteNombre: f.cliente_nombre,
                remitenteId, conQuien: f.con_quien, razonSocial: f.razon_social, enviar,
            }));
        }
        return resultados;
    } catch (e) {
        console.error('⚠️ [REUNIÓN CLIENTE] avisar a los clientes:', e.message);
        return [];
    }
}

// ---------------------------------------------------------------------------
// EL RECORDATORIO DEL DÍA · 08:00 de Chile
// ---------------------------------------------------------------------------
export const HORARIO_RECORDATORIO = '0 8 * * *';
let corriendo = false;

/** Una pasada: reuniones agendadas para HOY (Chile) con un participante cliente aún sin recordar. */
export async function pasadaRecordatorioReuniones({ enviar = enviarCorreo } = {}) {
    if (corriendo) return { saltada: true };
    corriendo = true;
    let enviados = 0, fallidos = 0;
    try {
        const { rows } = await pool.query(
            `SELECT r.id, r.organizacion_id, r.titulo, r.descripcion, r.inicia_at, r.duracion_min, r.empresa_id,
                    e.razon_social, u.id AS cliente_id, u.nombre AS cliente_nombre,
                    (SELECT string_agg(o.nombre, ', ' ORDER BY o.nombre) FROM reunion_participante op JOIN usuario o ON o.id = op.usuario_id
                      WHERE op.reunion_id = r.id AND o.rol::text <> 'Cliente') AS con_quien,
                    (SELECT op.usuario_id FROM reunion_participante op JOIN usuario o ON o.id = op.usuario_id
                      WHERE op.reunion_id = r.id AND o.rol::text <> 'Cliente' ORDER BY (op.rol = 'anfitrion') DESC LIMIT 1) AS remitente_id
               FROM reunion r
               JOIN reunion_participante rp ON rp.reunion_id = r.id
               JOIN usuario u ON u.id = rp.usuario_id AND u.rol::text = 'Cliente' AND u.activo
               LEFT JOIN empresa e ON e.id = r.empresa_id
              WHERE r.estado = 'agendada'
                AND (r.inicia_at AT TIME ZONE 'America/Santiago')::date = (now() AT TIME ZONE 'America/Santiago')::date
                AND r.inicia_at > now()
                AND NOT EXISTS (SELECT 1 FROM notificacion n WHERE n.usuario_id = u.id AND n.tipo = 'reunion_recordatorio'
                                  AND n.entidad = 'reunion' AND n.entidad_id = r.id)`);
        for (const f of rows) {
            const r = await avisarReunionAlCliente({
                tipo: 'hoy', reunion: f, clienteId: f.cliente_id, clienteNombre: f.cliente_nombre,
                remitenteId: f.remitente_id, conQuien: f.con_quien, razonSocial: f.razon_social, enviar,
            });
            r.enviado ? enviados++ : fallidos++;
            // La marca de «ya se recordó» es este aviso en su campana, salga o no el correo:
            // un cliente sin correo no debe intentarse cada mañana hasta la reunión.
            await notificar({
                para: f.cliente_id, tipo: 'reunion_recordatorio', organizacionId: f.organizacion_id,
                titulo: `Hoy tienes reunión: ${cuandoEnChile(f.inicia_at).split(', ').pop()}`,
                descripcion: f.con_quien ? `Con ${f.con_quien}` : null, entidad: 'reunion', entidadId: f.id,
            });
        }
        if (rows.length) console.log(`📅 Recordatorio de reuniones de clientes: ${enviados} enviados, ${fallidos} sin enviar.`);
        return { revisadas: rows.length, enviados, fallidos };
    } catch (e) {
        console.error('⚠️ [REUNIÓN CLIENTE] pasada del recordatorio:', e.message);
        return { error: e.message };
    } finally {
        corriendo = false;
    }
}

let tarea = null;
export function iniciarRecordatorioReunionesCliente() {
    if (tarea) return;
    tarea = cron.schedule(HORARIO_RECORDATORIO, () => { pasadaRecordatorioReuniones(); }, { timezone: 'America/Santiago' });
    console.log('📅 Recordatorio de reuniones de clientes: cada día a las 08:00.');
}
