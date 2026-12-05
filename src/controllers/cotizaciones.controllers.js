// ============================================================================
// COTIZACIONES DEL PROSPECTO · 01-12-2026
// ----------------------------------------------------------------------------
// Tarea «VENTA · Cotizaciones». HECHO CUANDO: una cotización se arma desde el
// prospecto, se envía por correo o WhatsApp y queda en su ficha.
//
//   GET  /api/personas/:id/cotizaciones                 las de esa persona
//   POST /api/personas/:id/cotizaciones                 crear (borrador)
//   POST /api/personas/:id/cotizaciones/:cid/enviar     { canal: 'correo'|'whatsapp', para? }
//   PUT  /api/personas/:id/cotizaciones/:cid/estado     { estado: 'aceptada'|'rechazada' }
//
// Los permisos son los de la ficha (cargarPersonaPermitida): quien no puede ver
// a la persona tampoco ve ni cotiza.
//
// Al ENVIAR:
//   · correo: sale con el remitente y la firma de quien envía (como el resto
//     de los correos del CRM) y Reply-To a su casilla.
//   · WhatsApp: se devuelve el texto y el enlace wa.me para abrirlo con un
//     clic; el envío lo confirma la persona en su WhatsApp.
//   · el prospecto avanza a «Propuesta enviada» (solo hacia adelante, igual
//     que la IA de WhatsApp: Ganado, Perdido o En pausa los decide una persona),
//   · y queda una nota en su ficha con el número y el total.
// ============================================================================
import { pool } from '../database/db.js';
import { cargarPersonaPermitida } from './personas.controllers.js';
import { normalizarItems, totalesDe, problemasDeCotizacion, textoWhatsapp, htmlCorreo, pesos, VALIDEZ_POR_DEFECTO } from '../lib/cotizacion.js';
import { enviarCorreo } from '../utils/mailer.js';
import { perfilDe, armarRemitente } from './correos.controllers.js';
import { registrar } from '../utils/bitacora.js';

const NO_ENCONTRADO = { success: false, message: 'Cliente no encontrado.' };
const ORDEN_ETAPA = ['Por contactar', 'En conversación', 'Reunión', 'Propuesta enviada'];
const CORREO_VALIDO = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const aPantalla = (r) => ({
    id: r.id, numero: r.numero, items: r.items || [], afectaIva: r.afecta_iva,
    neto: Number(r.neto), iva: Number(r.iva), total: Number(r.total),
    validezDias: r.validez_dias, notas: r.notas, estado: r.estado,
    canalEnvio: r.canal_envio, enviadaA: r.enviada_a, enviadaAt: r.enviada_at,
    respondidaAt: r.respondida_at, creadoPorNombre: r.creado_por_nombre, createdAt: r.created_at,
});

const nombreDe = (p) => [p.nombre, p.apellidos].filter(Boolean).join(' ').trim();

export const listarCotizaciones = async (req, res) => {
    try {
        const p = await cargarPersonaPermitida(req, req.params.id);
        if (!p) return res.status(404).json(NO_ENCONTRADO);
        const { rows } = await pool.query(
            `SELECT * FROM cotizacion WHERE persona_id = $1 ORDER BY created_at DESC LIMIT 50`, [p.id]);
        return res.json({ success: true, cotizaciones: rows.map(aPantalla) });
    } catch (e) {
        // Sin la migración 2026-12-01_cotizaciones.sql la tabla no existe: la
        // ficha lo dice en vez de mostrar un error.
        if (e.code === '42P01') return res.json({ success: true, cotizaciones: [], sinTabla: true });
        console.error('❌ Cotizaciones · listar:', e.message);
        return res.status(500).json({ success: false, message: 'No se pudieron cargar las cotizaciones.' });
    }
};

export const crearCotizacion = async (req, res) => {
    const problemas = problemasDeCotizacion(req.body || {});
    if (problemas.length) return res.status(400).json({ success: false, message: problemas.join(' '), problemas });
    const c = await pool.connect();
    try {
        const p = await cargarPersonaPermitida(req, req.params.id, c);
        if (!p) return res.status(404).json(NO_ENCONTRADO);
        const items = normalizarItems(req.body.items);
        const afectaIva = req.body.afectaIva !== false;
        const { neto, iva, total } = totalesDe(items, { afectaIva });
        const validez = Math.round(Number(req.body.validezDias) || VALIDEZ_POR_DEFECTO);
        const notas = String(req.body.notas || '').trim().slice(0, 2000) || null;

        await c.query('BEGIN');
        // El número es correlativo por organización. El candado evita que dos
        // personas cotizando a la vez saquen el mismo número.
        await c.query(`SELECT pg_advisory_xact_lock(hashtext('cotizacion:' || COALESCE($1::text, 'sin-org')))`, [p.organizacion_id]);
        const { rows: [{ siguiente }] } = await c.query(
            `SELECT COALESCE(MAX(numero), 0) + 1 AS siguiente FROM cotizacion WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid`,
            [p.organizacion_id]);
        const { rows: [r] } = await c.query(
            `INSERT INTO cotizacion (organizacion_id, persona_id, numero, items, afecta_iva, neto, iva, total,
                                     validez_dias, notas, creado_por, creado_por_nombre)
             VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING *`,
            [p.organizacion_id, p.id, siguiente, JSON.stringify(items), afectaIva, neto, iva, total,
             validez, notas, req.user?.usuarioId || null, req.user?.nombre || null]);
        await c.query('COMMIT');
        await registrar(req, {
            modulo: 'crm', accion: 'cotizacion_crear', entidad: 'persona', entidadId: p.id,
            descripcion: `Cotización N° ${r.numero} por ${pesos(total)}`, detalle: { cotizacionId: r.id },
        });
        return res.status(201).json({ success: true, cotizacion: aPantalla(r) });
    } catch (e) {
        await c.query('ROLLBACK').catch(() => {});
        if (e.code === '42P01') {
            return res.status(503).json({ success: false, message: 'Las cotizaciones se activan al aplicar la migración 2026-12-01_cotizaciones.sql.' });
        }
        console.error('❌ Cotizaciones · crear:', e.message);
        return res.status(500).json({ success: false, message: 'No se pudo guardar la cotización.' });
    } finally {
        c.release();
    }
};

async function correoDePersona(personaId) {
    const { rows } = await pool.query(
        `SELECT correo FROM persona_correo WHERE persona_id = $1 ORDER BY principal DESC NULLS LAST LIMIT 1`, [personaId]);
    return rows[0]?.correo || null;
}
async function telefonoDePersona(personaId) {
    const { rows } = await pool.query(
        `SELECT telefono FROM persona_telefono WHERE persona_id = $1 ORDER BY principal DESC NULLS LAST LIMIT 1`, [personaId]);
    return rows[0]?.telefono || null;
}
/** +56 9 xxxx xxxx → 569xxxxxxxx (sin el +). Un número de 9 dígitos se toma como chileno. */
export const telefonoWa = (t) => {
    const d = String(t || '').replace(/\D/g, '');
    if (d.length === 9) return `56${d}`;
    if (d.length === 8) return `569${d}`;
    return d.length >= 10 ? d : null;
};

export const enviarCotizacion = async (req, res) => {
    const canal = req.body?.canal;
    if (!['correo', 'whatsapp'].includes(canal)) {
        return res.status(400).json({ success: false, message: 'Elige cómo enviarla: correo o WhatsApp.' });
    }
    try {
        const p = await cargarPersonaPermitida(req, req.params.id);
        if (!p) return res.status(404).json(NO_ENCONTRADO);
        const { rows: [r] } = await pool.query(
            `SELECT * FROM cotizacion WHERE id = $1 AND persona_id = $2`, [req.params.cid, p.id]);
        if (!r) return res.status(404).json({ success: false, message: 'Cotización no encontrada.' });
        const { rows: [per] } = await pool.query(`SELECT nombre, apellidos FROM persona WHERE id = $1`, [p.id]);
        const cot = aPantalla(r);
        const ahora = new Date();
        const perfil = await perfilDe(req.user?.usuarioId);
        const firma = perfil?.nombre_remitente || perfil?.nombre || req.user?.nombre || '';
        let destino; let respuesta = {};

        if (canal === 'correo') {
            destino = String(req.body?.para || await correoDePersona(p.id) || '').trim();
            if (!CORREO_VALIDO.test(destino)) {
                return res.status(400).json({ success: false, message: 'Esta persona no tiene un correo válido. Escríbelo para enviarla.' });
            }
            await enviarCorreo({
                to: destino,
                from: armarRemitente(perfil),
                replyTo: perfil?.correo_respuesta || perfil?.correo_remitente || undefined,
                subject: `Cotización N° ${cot.numero} · Simple Pyme`,
                html: htmlCorreo({ ...cot, enviadaAt: ahora }, { nombre: per?.nombre, remitente: firma }),
                registro: { tipo: 'cotizacion', organizacionId: req.user?.organizacionId || null, razonSocial: per?.nombre || null, guardarCuerpo: true },
            });
        } else {
            const tel = telefonoWa(req.body?.para || await telefonoDePersona(p.id));
            if (!tel) return res.status(400).json({ success: false, message: 'Esta persona no tiene un teléfono válido para WhatsApp.' });
            destino = `+${tel}`;
            const texto = textoWhatsapp({ ...cot, enviadaAt: ahora }, { nombre: per?.nombre, remitente: firma });
            respuesta = { texto, enlace: `https://wa.me/${tel}?text=${encodeURIComponent(texto)}` };
        }

        const c = await pool.connect();
        try {
            await c.query('BEGIN');
            await c.query(
                `UPDATE cotizacion SET estado = CASE WHEN estado = 'borrador' THEN 'enviada' ELSE estado END,
                        canal_envio = $2, enviada_a = $3, enviada_at = $4, updated_at = now()
                  WHERE id = $1`, [r.id, canal, destino, ahora]);
            // Solo hacia adelante y solo para quien está en carrera.
            if (['prospecto', 'activo'].includes(p.estado)) {
                const iActual = ORDEN_ETAPA.indexOf(p.estado_comercial || 'Por contactar');
                if (iActual >= 0 && iActual < ORDEN_ETAPA.indexOf('Propuesta enviada')) {
                    await c.query(`UPDATE persona SET estado_comercial = 'Propuesta enviada', updated_at = now() WHERE id = $1`, [p.id]);
                }
            }
            await c.query(`UPDATE persona SET fecha_ultimo_contacto = now() WHERE id = $1`, [p.id]);
            await c.query(
                `INSERT INTO nota (persona_id, texto, usuario_id, usuario_nombre, es_ia) VALUES ($1, $2, $3, $4, false)`,
                [p.id, `Cotización N° ${cot.numero} enviada por ${canal === 'correo' ? 'correo' : 'WhatsApp'} a ${destino}: ${pesos(cot.total)}${cot.afectaIva ? ' IVA incluido' : ''}.`,
                 req.user?.usuarioId || null, req.user?.nombre || null]);
            await c.query('COMMIT');
        } catch (e) {
            await c.query('ROLLBACK').catch(() => {});
            throw e;
        } finally {
            c.release();
        }
        await registrar(req, {
            modulo: 'crm', accion: 'cotizacion_enviar', entidad: 'persona', entidadId: p.id,
            descripcion: `Cotización N° ${cot.numero} enviada por ${canal} (${pesos(cot.total)})`,
        });
        return res.json({ success: true, canal, destino, ...respuesta });
    } catch (e) {
        console.error('❌ Cotizaciones · enviar:', e.message);
        return res.status(500).json({ success: false, message: 'No se pudo enviar la cotización.' });
    }
};

export const cambiarEstadoCotizacion = async (req, res) => {
    const estado = req.body?.estado;
    if (!['aceptada', 'rechazada'].includes(estado)) {
        return res.status(400).json({ success: false, message: 'Estado no válido.' });
    }
    try {
        const p = await cargarPersonaPermitida(req, req.params.id);
        if (!p) return res.status(404).json(NO_ENCONTRADO);
        const { rows: [r] } = await pool.query(
            `UPDATE cotizacion SET estado = $3, respondida_at = now(), updated_at = now()
              WHERE id = $1 AND persona_id = $2 RETURNING *`, [req.params.cid, p.id, estado]);
        if (!r) return res.status(404).json({ success: false, message: 'Cotización no encontrada.' });
        await registrar(req, {
            modulo: 'crm', accion: 'cotizacion_estado', entidad: 'persona', entidadId: p.id,
            descripcion: `Cotización N° ${r.numero} ${estado}`,
        });
        return res.json({ success: true, cotizacion: aPantalla(r) });
    } catch (e) {
        console.error('❌ Cotizaciones · estado:', e.message);
        return res.status(500).json({ success: false, message: 'No se pudo cambiar el estado.' });
    }
};
