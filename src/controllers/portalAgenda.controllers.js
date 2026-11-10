// ============================================================================
// CUENTA DEL CLIENTE · REUNIONES Y GASTOS MENORES · 10-11-2026
// ----------------------------------------------------------------------------
// Ticket OBSERVACIONES 09-11, punto 4 (Víctor, vía Felipe):
//   · «El cliente debe poder agendar reuniones en su sesión y tomar las
//      reuniones de ahí mismo», con correo al agendar y el mismo día.
//   · «Un Excel genérico para que el cliente descargue el formato y agregue
//      sus gastos menores (gastos sin factura)».
//
// Todo vive en la MISMA página del cliente (su Inicio), sin pantalla aparte:
// es la regla del 28-10-2026 para todo lo del cliente.
//
// REUNIONES. El cliente es un usuario del sistema, así que entra a la reunión
// como participante, por el mismo camino que el equipo (/api/reuniones/:id/
// entrar, abierto para él en RUTAS_DEL_CLIENTE). La reunión queda CONVOCADA por
// el responsable de la empresa —no por el cliente—: así aparece en la agenda de
// quien la tiene que atender y es esa persona la que deja la nota de lo
// acordado al colgar. La bitácora dice que la pidió el cliente.
//
// GASTOS MENORES. El cliente sube la planilla llena; se revisa al tiro con
// src/lib/gastosMenores.js y, si está bien, entra como TICKET al responsable
// con el archivo adjunto y el resumen por tipo de gasto. Si una fila tiene un
// problema no se crea nada: se le dice qué fila y qué arreglar.
// ============================================================================
import { pool } from '../database/db.js';
import { registrar } from '../utils/bitacora.js';
import { notificarA } from '../utils/notificaciones.js';
import { instanteDesdeTexto, hoyChile } from '../lib/hoyChile.js';
import { avisarReunionAlCliente, cuandoEnChile } from '../utils/avisoReunionCliente.js';
import { leerPlanillaAislada, pareceXlsx } from '../utils/leerPlanillaAislada.js';
import { responsableDeEmpresa } from '../utils/responsablePorDefecto.js';
import { empresaDelPortal } from './portal.controllers.js';
import { hayTablasGastos } from './gastosMenores.controllers.js';
import crypto from 'node:crypto';

const clp = (v) => `$${Math.round(Number(v) || 0).toLocaleString('es-CL')}`;
const noEsTuya = (res) => res.status(404).json({ success: false, message: 'Esa empresa no está en tu cuenta.' });

// Quién atiende a la empresa: su responsable → el responsable por defecto de
// la organización → el administrador más antiguo (utils/responsablePorDefecto.js).
const responsableDe = responsableDeEmpresa;

// Que esa persona no tenga ya otra reunión a esa hora (sin contar `excepto`).
const horarioTomado = async (usuarioId, inicio, dur, excepto = null) => {
    const { rows: [choque] } = await pool.query(
        `SELECT 1 FROM reunion r JOIN reunion_participante rp ON rp.reunion_id = r.id AND rp.usuario_id = $1
          WHERE r.estado IN ('agendada', 'en_curso') AND r.inicia_at IS NOT NULL
            AND ($4::uuid IS NULL OR r.id <> $4::uuid)
            AND r.inicia_at < $2::timestamptz + make_interval(mins => $3)
            AND r.inicia_at + make_interval(mins => r.duracion_min) > $2::timestamptz
          LIMIT 1`, [usuarioId, inicio, dur, excepto]);
    return !!choque;
};

// ---------------------------------------------------------------------------
// REUNIONES
// ---------------------------------------------------------------------------
// Horario en que el cliente puede pedir una hora (Víctor, 10-11-2026): lunes a
// viernes de 9:30 a 17:00. La reunión tiene que TERMINAR a las 17:00, así que
// con 30 minutos la última empieza a las 16:30. Al menos 2 horas de aviso y
// hasta 60 días adelante. Es una regla de la oficina: se ajusta acá.
// `desdeMin` y `hastaMin` son minutos desde medianoche (9:30 = 570, 17:00 = 1020).
export const AGENDA_CLIENTE = { desdeMin: 570, hastaMin: 1020, avisoMinHoras: 2, maxDias: 60, duracionMin: 30 };
const hhmm = (min) => `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}`;

/** Por qué no se puede agendar a esa hora, o null. Pura: la prueba la suite del portal. */
export const problemaDeHorario = (inicioIso, ahora = new Date()) => {
    const inicio = new Date(inicioIso);
    if (Number.isNaN(inicio.getTime())) return 'La fecha de la reunión no es válida.';
    if (inicio.getTime() < ahora.getTime() + AGENDA_CLIENTE.avisoMinHoras * 3600e3) {
        return `Agenda con al menos ${AGENDA_CLIENTE.avisoMinHoras} horas de anticipación.`;
    }
    if (inicio.getTime() > ahora.getTime() + AGENDA_CLIENTE.maxDias * 864e5) {
        return `Se puede agendar hasta ${AGENDA_CLIENTE.maxDias} días adelante.`;
    }
    const partes = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/Santiago', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false,
    }).formatToParts(inicio).map((p) => [p.type, p.value]));
    if (partes.weekday === 'Sat' || partes.weekday === 'Sun') return 'Las reuniones se agendan de lunes a viernes.';
    const minutos = (Number(partes.hour) % 24) * 60 + Number(partes.minute);
    if (minutos < AGENDA_CLIENTE.desdeMin || minutos + AGENDA_CLIENTE.duracionMin > AGENDA_CLIENTE.hastaMin) {
        return `El horario de reuniones es de ${hhmm(AGENDA_CLIENTE.desdeMin)} a ${hhmm(AGENDA_CLIENTE.hastaMin)} (la última empieza a las ${hhmm(AGENDA_CLIENTE.hastaMin - AGENDA_CLIENTE.duracionMin)}).`;
    }
    return null;
};

// GET /api/portal/reuniones · las suyas: próximas y las últimas pasadas.
export const listarReunionesCliente = async (req, res) => {
    try {
        const { rows } = await pool.query(
            `SELECT r.id, r.titulo, r.descripcion, r.inicia_at, r.duracion_min, r.estado, r.empresa_id,
                    (SELECT string_agg(o.nombre, ', ' ORDER BY o.nombre) FROM reunion_participante op JOIN usuario o ON o.id = op.usuario_id
                      WHERE op.reunion_id = r.id AND op.usuario_id <> $2) AS con_quien,
                    (r.estado IN ('agendada', 'en_curso') AND (r.inicia_at IS NULL OR r.inicia_at > now() - interval '12 hours')) AS proxima
               FROM reunion r
               JOIN reunion_participante rp ON rp.reunion_id = r.id AND rp.usuario_id = $2
              WHERE r.organizacion_id IS NOT DISTINCT FROM $1::uuid
                AND r.estado <> 'cancelada'
              ORDER BY proxima DESC, CASE WHEN r.estado IN ('agendada','en_curso') THEN r.inicia_at END ASC NULLS LAST, r.inicia_at DESC
              LIMIT 20`, [req.user.organizacionId || null, req.user.usuarioId]);
        // Sin la sala ni las notas: la sala la entrega «Entrar» y las notas son de la oficina.
        const lista = rows.map((r) => ({
            id: r.id, titulo: r.titulo, tema: String(r.descripcion || '').split('\n\n— ')[0] || null,
            iniciaAt: r.inicia_at, duracionMin: r.duracion_min, estado: r.estado, conQuien: r.con_quien || null,
            proxima: r.proxima === true,
        }));
        return res.json({
            success: true,
            proximas: lista.filter((r) => r.proxima),
            pasadas: lista.filter((r) => !r.proxima).slice(0, 5),
            horario: AGENDA_CLIENTE,
        });
    } catch (error) {
        console.error('❌ Portal · reuniones:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudieron cargar tus reuniones.' });
    }
};

// POST /api/portal/empresas/:id/reuniones   { iniciaAt: 'aaaa-mm-ddThh:mm' (Chile), tema }
export const agendarReunionCliente = async (req, res) => {
    const empresa = await empresaDelPortal(req, req.params.id).catch(() => null);
    if (!empresa) return noEsTuya(res);
    const org = req.user.organizacionId || null;

    const tema = String(req.body?.tema || '').replace(/\s+\n/g, '\n').trim();
    if (tema.length < 5) return res.status(400).json({ success: false, message: 'Cuéntanos en pocas palabras de qué quieres hablar.' });
    if (tema.length > 500) return res.status(400).json({ success: false, message: 'El tema puede tener hasta 500 caracteres.' });
    const inicio = instanteDesdeTexto(req.body?.iniciaAt, 9);
    const problema = inicio ? problemaDeHorario(inicio) : 'Indica el día y la hora.';
    if (problema) return res.status(400).json({ success: false, message: problema });

    try {
        const destino = await responsableDe(empresa.id, org);
        if (!destino) return res.status(409).json({ success: false, message: 'Tu empresa todavía no tiene a alguien asignado. Escríbenos y lo dejamos listo.' });
        const dur = AGENDA_CLIENTE.duracionMin;

        if (await horarioTomado(destino.id, inicio, dur)) return res.status(409).json({ success: false, message: 'Ese horario ya está tomado. Elige otra hora.' });

        const { rows: [r] } = await pool.query(
            `INSERT INTO reunion (organizacion_id, titulo, descripcion, sala, inicia_at, duracion_min, estado, empresa_id, creado_por)
             VALUES ($1, $2, $3, $4, $5, $6, 'agendada', $7, $8)
             RETURNING id, organizacion_id, titulo, descripcion, inicia_at, duracion_min, empresa_id`,
            [org, `Reunión con ${empresa.razon_social}`.slice(0, 200),
             `${tema}\n\n— Agendada por ${req.user.nombre || 'el cliente'} desde su cuenta.`,
             `vsv-${crypto.randomBytes(12).toString('hex')}`, inicio, dur, empresa.id, destino.id]);
        await pool.query(
            `INSERT INTO reunion_participante (reunion_id, usuario_id, rol)
             VALUES ($1, $2, 'anfitrion'), ($1, $3, 'invitado') ON CONFLICT DO NOTHING`,
            [r.id, destino.id, req.user.usuarioId]);

        const cuando = cuandoEnChile(r.inicia_at);
        await notificarA([destino.id], {
            actor: req.user, tipo: 'reunion_agendada',
            titulo: `${empresa.razon_social} agendó una reunión`,
            descripcion: `Cuándo: ${cuando}\nDuración: ${dur} minutos\nTema: ${tema}`,
            entidad: 'reunion', entidadId: r.id,
        }).catch(() => {});
        const aviso = await avisarReunionAlCliente({
            tipo: 'agendada', reunion: r, clienteId: req.user.usuarioId, clienteNombre: req.user.nombre,
            remitenteId: destino.id, conQuien: destino.nombre, razonSocial: empresa.razon_social,
        });
        await registrar(req, {
            modulo: 'portal', accion: 'agendar_reunion', entidad: 'reunion', entidadId: r.id,
            descripcion: `Portal · ${empresa.razon_social} agendó una reunión para el ${cuando} con ${destino.nombre}`,
            detalle: { empresaId: empresa.id, iniciaAt: r.inicia_at, aviso },
        }).catch(() => {});

        return res.status(201).json({
            success: true,
            reunion: { id: r.id, titulo: r.titulo, tema, iniciaAt: r.inicia_at, duracionMin: dur, estado: 'agendada', conQuien: destino.nombre },
            aviso,
        });
    } catch (error) {
        console.error('❌ Portal · agendar reunión:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo agendar la reunión. Inténtalo de nuevo.' });
    }
};

// ---------------------------------------------------------------------------
// CANCELAR O CAMBIAR LA HORA · desde su Inicio · 10-11-2026
// ---------------------------------------------------------------------------
// Solo SUS reuniones (es participante), solo las que siguen agendadas y no han
// empezado. Al cambiar de hora valen las mismas reglas que al agendar.
const reunionDelCliente = async (req, id) => {
    if (!/^[0-9a-f-]{36}$/i.test(String(id || ''))) return null;
    const { rows: [r] } = await pool.query(
        `SELECT r.id, r.organizacion_id, r.titulo, r.descripcion, r.inicia_at, r.duracion_min, r.empresa_id, r.estado, r.creado_por,
                e.razon_social
           FROM reunion r
           JOIN reunion_participante rp ON rp.reunion_id = r.id AND rp.usuario_id = $2
           LEFT JOIN empresa e ON e.id = r.empresa_id
          WHERE r.id = $1 AND r.organizacion_id IS NOT DISTINCT FROM $3::uuid`,
        [id, req.user.usuarioId, req.user.organizacionId || null]);
    return r || null;
};
const delEquipo = async (reunionId, clienteId) => (await pool.query(
    `SELECT u.id, u.nombre FROM reunion_participante rp JOIN usuario u ON u.id = rp.usuario_id
      WHERE rp.reunion_id = $1 AND rp.usuario_id <> $2 AND u.rol::text <> 'Cliente'`, [reunionId, clienteId])).rows;

// POST /api/portal/reuniones/:id/cancelar
export const cancelarReunionCliente = async (req, res) => {
    try {
        const r = await reunionDelCliente(req, req.params.id);
        if (!r) return res.status(404).json({ success: false, message: 'Esa reunión no está en tu cuenta.' });
        if (r.estado !== 'agendada' || (r.inicia_at && new Date(r.inicia_at) <= new Date())) {
            return res.status(409).json({ success: false, message: 'Solo se puede cancelar una reunión que todavía no empieza.' });
        }
        await pool.query(`UPDATE reunion SET estado = 'cancelada', updated_at = now() WHERE id = $1`, [r.id]);
        const equipo = await delEquipo(r.id, req.user.usuarioId);
        await notificarA(equipo.map((u) => u.id), {
            actor: req.user, tipo: 'reunion_agendada',   // urgente: va por correo al tiro
            titulo: `${r.razon_social || 'El cliente'} canceló la reunión`,
            descripcion: `Era el ${cuandoEnChile(r.inicia_at)}`, entidad: 'reunion', entidadId: r.id,
        }).catch(() => {});
        const aviso = await avisarReunionAlCliente({
            tipo: 'cancelada', reunion: r, clienteId: req.user.usuarioId, clienteNombre: req.user.nombre,
            remitenteId: equipo[0]?.id || r.creado_por, conQuien: equipo.map((u) => u.nombre).join(', '), razonSocial: r.razon_social,
        });
        await registrar(req, {
            modulo: 'portal', accion: 'cancelar_reunion', entidad: 'reunion', entidadId: r.id,
            descripcion: `Portal · ${r.razon_social || 'el cliente'} canceló la reunión del ${cuandoEnChile(r.inicia_at)}`,
        }).catch(() => {});
        return res.json({ success: true, aviso });
    } catch (error) {
        console.error('❌ Portal · cancelar reunión:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo cancelar la reunión.' });
    }
};

// PATCH /api/portal/reuniones/:id   { iniciaAt }
export const reagendarReunionCliente = async (req, res) => {
    try {
        const r = await reunionDelCliente(req, req.params.id);
        if (!r) return res.status(404).json({ success: false, message: 'Esa reunión no está en tu cuenta.' });
        if (r.estado !== 'agendada' || (r.inicia_at && new Date(r.inicia_at) <= new Date())) {
            return res.status(409).json({ success: false, message: 'Solo se puede cambiar una reunión que todavía no empieza.' });
        }
        const inicio = instanteDesdeTexto(req.body?.iniciaAt, 9);
        const problema = inicio ? problemaDeHorario(inicio) : 'Indica el día y la hora.';
        if (problema) return res.status(400).json({ success: false, message: problema });
        const equipo = await delEquipo(r.id, req.user.usuarioId);
        for (const u of equipo) {
            if (await horarioTomado(u.id, inicio, r.duracion_min || AGENDA_CLIENTE.duracionMin, r.id)) {
                return res.status(409).json({ success: false, message: 'Ese horario ya está tomado. Elige otra hora.' });
            }
        }
        const { rows: [nueva] } = await pool.query(
            `UPDATE reunion SET inicia_at = $2, recordatorio_at = NULL, updated_at = now() WHERE id = $1
             RETURNING id, organizacion_id, titulo, descripcion, inicia_at, duracion_min, empresa_id`, [r.id, inicio]);
        // El recordatorio del día tiene que volver a salir para la fecha nueva.
        await pool.query(`DELETE FROM notificacion WHERE usuario_id = $1 AND tipo = 'reunion_recordatorio' AND entidad = 'reunion' AND entidad_id = $2`,
            [req.user.usuarioId, r.id]).catch(() => {});
        await notificarA(equipo.map((u) => u.id), {
            actor: req.user, tipo: 'reunion_agendada',
            titulo: `${r.razon_social || 'El cliente'} cambió la hora de la reunión`,
            descripcion: `Antes: ${cuandoEnChile(r.inicia_at)}\nAhora: ${cuandoEnChile(nueva.inicia_at)}`, entidad: 'reunion', entidadId: r.id,
        }).catch(() => {});
        const aviso = await avisarReunionAlCliente({
            tipo: 'cambiada', reunion: nueva, clienteId: req.user.usuarioId, clienteNombre: req.user.nombre,
            remitenteId: equipo[0]?.id || r.creado_por, conQuien: equipo.map((u) => u.nombre).join(', '), razonSocial: r.razon_social,
        });
        await registrar(req, {
            modulo: 'portal', accion: 'reagendar_reunion', entidad: 'reunion', entidadId: r.id,
            descripcion: `Portal · ${r.razon_social || 'el cliente'} movió la reunión del ${cuandoEnChile(r.inicia_at)} al ${cuandoEnChile(nueva.inicia_at)}`,
        }).catch(() => {});
        return res.json({ success: true, reunion: { id: r.id, iniciaAt: nueva.inicia_at }, aviso });
    } catch (error) {
        console.error('❌ Portal · cambiar hora:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo cambiar la hora.' });
    }
};

// ---------------------------------------------------------------------------
// GASTOS MENORES
// ---------------------------------------------------------------------------
const MAX_ENVIO = 7 * 1024 * 1024;   // planilla + fotos: el body JSON llega a 10 MB y el base64 crece un tercio
const MAX_RESPALDOS = 15;

// Las fotos o PDF de las boletas (10-11-2026): el tipo sale de los primeros
// bytes, no del nombre ni de lo que diga el navegador.
export const tipoDeRespaldo = (b) => {
    if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
    if (b.length > 8 && b[0] === 0x89 && b.slice(1, 4).toString() === 'PNG') return 'image/png';
    if (b.length > 12 && b.slice(0, 4).toString() === 'RIFF' && b.slice(8, 12).toString() === 'WEBP') return 'image/webp';
    if (b.length > 5 && b.slice(0, 5).toString() === '%PDF-') return 'application/pdf';
    return null;
};

/** La huella de los gastos: la misma planilla (o los mismos gastos en otro archivo) da la misma. */
export const huellaDeGastos = (gastos) => crypto.createHash('sha256')
    .update(gastos.map((g) => `${g.fecha}|${g.proveedor}|${g.concepto}|${g.monto}|${g.documento}`).sort().join('\n'))
    .digest('hex').slice(0, 16);
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const fechaCorta = (iso) => String(iso).slice(0, 10).split('-').reverse().join('-');

/** El texto del ticket. Puro: lo prueba la suite del portal. */
export const textoTicketGastos = ({ empresa, revision, archivo, enviadoPor, respaldos = 0, huella = '' }) => {
    const fechas = revision.gastos.map((g) => g.fecha).sort();
    const lineas = [
        `QUÉ`,
        `${empresa} envió su planilla de gastos menores (gastos sin factura): ${revision.gastos.length} gasto${revision.gastos.length === 1 ? '' : 's'} por ${clp(revision.total)}, del ${fechaCorta(fechas[0])} al ${fechaCorta(fechas[fechas.length - 1])}.`,
        ``,
        `POR CONCEPTO`,
        ...revision.porConcepto.map((t) => `· ${t.concepto}: ${clp(t.monto)} (${t.cantidad})`),
        ``,
        `PARA CONTABILIZAR`,
        `· Revisar y autorizar en Contabilidad → Gastos menores (con la empresa elegida). Cada gasto trae su cuenta propuesta según el concepto; se puede cambiar antes de autorizar.`,
        `· Sin factura no hay crédito fiscal: cada gasto va por su total, sin separar IVA.`,
        revision.sinRut ? `· ${revision.sinRut} gasto${revision.sinRut === 1 ? '' : 's'} sin RUT de proveedor.` : `· Todos los gastos traen RUT de proveedor.`,
        revision.sinRespaldo
            ? `· ${revision.sinRespaldo} gasto${revision.sinRespaldo === 1 ? '' : 's'} marcado${revision.sinRespaldo === 1 ? '' : 's'} «Sin respaldo»: confirmar con el cliente antes de registrarlo${revision.sinRespaldo === 1 ? '' : 's'}.`
            : `· Todos los gastos dicen tener respaldo.`,
        `· El detalle fila por fila está en el archivo adjunto «${archivo}».`,
        respaldos ? `· Vienen ${respaldos} foto${respaldos === 1 ? '' : 's'} o PDF de boletas adjuntos.` : `· No vienen fotos de las boletas.`,
        ``,
        `HECHO CUANDO`,
        `Los gastos están registrados en la contabilidad de ${empresa} y el cliente sabe si alguno no se aceptó.`,
        ``,
        `— Enviado por ${enviadoPor || 'el cliente'} desde su cuenta.`,
        huella ? `Huella de la planilla: ${huella}` : '',
    ].filter((l, i, todas) => l !== '' || i < todas.length - 1);
    return lineas.join('\n');
};

/** El mes con más gastos, para el título: «noviembre 2026». */
const mesPrincipal = (gastos) => {
    const cuenta = gastos.reduce((acc, g) => { const m = g.fecha.slice(0, 7); acc[m] = (acc[m] || 0) + 1; return acc; }, {});
    const [m] = Object.entries(cuenta).sort((a, b) => b[1] - a[1] || b[0].localeCompare(a[0]))[0] || [];
    return m ? `${MESES[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}` : '';
};

// POST /api/portal/empresas/:id/gastos-menores   { nombre, dataBase64, respaldos?: [{ nombre, dataBase64 }] }
export const enviarGastosMenores = async (req, res) => {
    const empresa = await empresaDelPortal(req, req.params.id).catch(() => null);
    if (!empresa) return noEsTuya(res);
    const org = req.user.organizacionId || null;

    const nombre = String(req.body?.nombre || '').trim().slice(0, 200);
    const data = req.body?.dataBase64;
    if (!nombre || typeof data !== 'string' || !data) return res.status(400).json({ success: false, message: 'Falta el archivo.' });
    // Solo .xlsx DE VERDAD: el nombre y la firma del archivo (un ZIP). El .xls
    // viejo se lee por otro camino del paquete y no se acepta (10-11-2026).
    if (!/\.xlsx$/i.test(nombre)) return res.status(400).json({ success: false, message: 'Sube la planilla en Excel (.xlsx), usando el formato que se descarga acá.' });
    const buffer = Buffer.from(data.includes(',') ? data.split(',').pop() : data, 'base64');
    if (!buffer.length) return res.status(400).json({ success: false, message: 'El archivo está vacío.' });
    if (!pareceXlsx(buffer)) return res.status(400).json({ success: false, message: 'El archivo no es un Excel válido. Descarga el formato y vuelve a llenarlo.' });

    const crudos = Array.isArray(req.body?.respaldos) ? req.body.respaldos : [];
    if (crudos.length > MAX_RESPALDOS) return res.status(400).json({ success: false, message: `Puedes adjuntar hasta ${MAX_RESPALDOS} fotos o PDF por envío.` });
    const respaldos = [];
    for (const f of crudos) {
        const b = Buffer.from(String(f?.dataBase64 || '').split(',').pop(), 'base64');
        const mime = b.length ? tipoDeRespaldo(b) : null;
        if (!mime) return res.status(400).json({ success: false, message: `«${String(f?.nombre || 'archivo').slice(0, 60)}» no es una foto (JPG, PNG o WEBP) ni un PDF.` });
        respaldos.push({ nombre: String(f?.nombre || 'respaldo').trim().slice(0, 200) || 'respaldo', mime, b });
    }
    const total = buffer.length + respaldos.reduce((s, r) => s + r.b.length, 0);
    if (total > MAX_ENVIO) return res.status(413).json({ success: false, message: 'Entre la planilla y las fotos pasan de 7 MB. Envía las fotos en dos partes.' });

    let revision;
    try {
        // En un hilo aislado: el archivo lo armó alguien de afuera (ver leerPlanillaAislada.js).
        revision = await leerPlanillaAislada(buffer, { hoy: hoyChile() });
    } catch {
        return res.status(400).json({ success: false, message: 'No pudimos leer el archivo. Descarga el formato y vuelve a llenarlo.' });
    }
    if (revision.errores.length) {
        return res.status(400).json({
            success: false, errores: revision.errores.slice(0, 20),
            message: `Hay ${revision.errores.length} fila${revision.errores.length === 1 ? '' : 's'} por corregir antes de enviar.`,
        });
    }
    if (!revision.gastos.length) return res.status(400).json({ success: false, message: 'La planilla no tiene gastos.' });

    // LA MISMA PLANILLA DOS VECES (10-11-2026): eran dos tickets y el riesgo de
    // contabilizar el gasto doble. La huella es de los gastos, no del archivo:
    // también pilla los mismos gastos guardados en otro Excel.
    const huella = huellaDeGastos(revision.gastos);
    const conTablas = await hayTablasGastos().catch(() => false);
    const { rows: [repetidaEnvio] } = conTablas ? await pool.query(
        `SELECT to_char(created_at AT TIME ZONE 'America/Santiago', 'DD-MM-YYYY') AS dia FROM gasto_menor_envio
          WHERE empresa_id = $1 AND huella = $2 AND estado <> 'rechazado' ORDER BY created_at DESC LIMIT 1`, [empresa.id, huella]) : { rows: [] };
    if (repetidaEnvio) {
        return res.status(409).json({ success: false, message: `Estos mismos gastos ya nos los enviaste el ${repetidaEnvio.dia}. Si agregaste gastos nuevos, envía solo los nuevos.` });
    }
    const { rows: [repetida] } = await pool.query(
        `SELECT to_char(created_at AT TIME ZONE 'America/Santiago', 'DD-MM-YYYY') AS dia FROM tarea
          WHERE empresa_id = $1 AND origen = 'cliente' AND estado <> 'cancelada' AND descripcion LIKE $2
          ORDER BY created_at DESC LIMIT 1`, [empresa.id, `%Huella de la planilla: ${huella}%`]);
    if (repetida) {
        return res.status(409).json({ success: false, message: `Estos mismos gastos ya nos los enviaste el ${repetida.dia}. Si agregaste gastos nuevos, envía solo los nuevos.` });
    }

    try {
        const destino = await responsableDe(empresa.id, org);
        const titulo = `Gastos menores de ${empresa.razon_social} · ${mesPrincipal(revision.gastos)}`.slice(0, 200);
        const { rows: [t] } = await pool.query(
            `INSERT INTO tarea (organizacion_id, empresa_id, titulo, descripcion, tipo, prioridad, estado,
                                responsable_id, origen, creado_por, visibilidad)
             VALUES ($1, $2, $3, $4, 'ticket', 'media', 'pendiente', $5, 'cliente', $6, 'proyecto')
             RETURNING id`,
            [org, empresa.id, titulo,
             textoTicketGastos({ empresa: empresa.razon_social, revision, archivo: nombre, enviadoPor: req.user.nombre, respaldos: respaldos.length, huella }),
             destino?.id || null, req.user.usuarioId]);
        await pool.query(
            `INSERT INTO tarea_adjunto (tarea_id, nombre, mime, tamano, contenido, subido_por, usuario_nombre)
             VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [t.id, nombre, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer.length, buffer,
             req.user.usuarioId, req.user.nombre || null]);
        for (const r of respaldos) {
            await pool.query(
                `INSERT INTO tarea_adjunto (tarea_id, nombre, mime, tamano, contenido, subido_por, usuario_nombre)
                 VALUES ($1, $2, $3, $4, $5, $6, $7)`,
                [t.id, r.nombre, r.mime, r.b.length, r.b, req.user.usuarioId, req.user.nombre || null]);
        }
        // EL ENVÍO PARA LA BANDEJA DEL CONTADOR (Víctor, 10-11-2026): cada gasto con
        // su cuenta propuesta. Si la migración no está, queda solo el ticket.
        let envioId = null;
        if (conTablas) {
            const { rows: [env] } = await pool.query(
                `INSERT INTO gasto_menor_envio (organizacion_id, empresa_id, tarea_id, huella, archivo, cantidad, total, enviado_por, enviado_nombre)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
                [org, empresa.id, t.id, huella, nombre, revision.gastos.length, revision.total, req.user.usuarioId, req.user.nombre || null]);
            envioId = env.id;
            for (const g of revision.gastos) {
                await pool.query(
                    `INSERT INTO gasto_menor (envio_id, fila, fecha, proveedor, rut_proveedor, concepto, detalle, monto, documento, respaldo, cuenta_propuesta)
                     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
                    [envioId, g.fila, g.fecha, g.proveedor, g.rut || null, g.concepto, g.detalle || null, g.monto, g.documento || null, g.respaldo, g.cuenta]);
            }
        }
        await notificarA([destino?.id], {
            actor: req.user, tipo: 'tarea_asignada',
            titulo: `${empresa.razon_social} envió sus gastos menores`,
            descripcion: `${revision.gastos.length} gastos por ${clp(revision.total)}`,
            prioridad: 'media', entidad: 'tarea', entidadId: t.id,
        }).catch(() => {});
        await registrar(req, {
            modulo: 'portal', accion: 'gastos_menores', entidad: 'tarea', entidadId: t.id,
            descripcion: `Portal · ${empresa.razon_social} envió ${revision.gastos.length} gastos menores por ${clp(revision.total)}`,
            detalle: { empresaId: empresa.id, gastos: revision.gastos.length, total: revision.total, archivo: nombre },
        }).catch(() => {});

        return res.status(201).json({
            success: true, ticketId: t.id,
            gastos: revision.gastos.length, total: revision.total, porConcepto: revision.porConcepto, sinRespaldo: revision.sinRespaldo,
            respaldos: respaldos.length, envioId,
        });
    } catch (error) {
        console.error('❌ Portal · gastos menores:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo enviar la planilla. Inténtalo de nuevo.' });
    }
};
