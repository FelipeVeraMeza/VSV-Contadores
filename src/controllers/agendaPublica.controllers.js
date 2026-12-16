// ============================================================================
// LANDING /agendar · API PÚBLICA · 16-12-2026
// ----------------------------------------------------------------------------
// Sin sesión a propósito: quien agenda todavía no es cliente. Lo que se crea
// (prospecto + reunión) es el mismo que crea la IA del WhatsApp; las reglas
// están en src/lib/agendaVentas.js y lo que toca la base en
// src/services/agenda/agendaVentas.js.
//
// Protecciones: límite por IP (en la ruta), trampa para robots (campo `sitio`),
// teléfono móvil chileno obligatorio, y nada de lo que escribe la persona se
// devuelve sin escapar ni se interpreta como HTML.
// ============================================================================
import { orgOv } from '../services/ov/solicitudes.js';
import {
  horasLibresDe, anfitrionDeVentas, reservar, prospectoParaReunion, ErrorAgenda, reunionParaSala, cambiarHora,
} from '../services/agenda/agendaVentas.js';
import {
  SERVICIOS_AGENDA, agruparPorDia, validarReservaPublica, REGLAS_AGENDA, diaHoraChile, etiquetaHorario,
  momentoSala, puedeCambiarHora,
} from '../lib/agendaVentas.js';
import { confirmarReunionAlCliente, avisarCambioAlCliente } from '../utils/confirmacionReunion.js';
import { reunionDeToken, enlaceSala } from '../utils/salaPublica.js';
import { configVideo } from '../utils/videoReunion.js';
import { notificarA } from '../utils/notificaciones.js';

// El número al que se puede escribir desde la landing. Se configura en el
// servidor (AGENDA_WHATSAPP=569XXXXXXXX); sin él, la landing no muestra el botón.
const whatsappVentas = () => String(process.env.AGENDA_WHATSAPP || '').replace(/\D/g, '') || null;

// GET /api/agenda/publico/horarios
export const horarios = async (_req, res) => {
  try {
    const org = await orgOv();
    const anfitrion = await anfitrionDeVentas(org);
    const libres = anfitrion ? await horasLibresDe(anfitrion.id) : [];
    res.set('Cache-Control', 'no-store');
    return res.json({
      success: true,
      servicios: SERVICIOS_AGENDA,
      dias: agruparPorDia(libres),
      conQuien: anfitrion?.nombre ? String(anfitrion.nombre).split(' ')[0] : null,
      whatsapp: whatsappVentas(),
      duracionMin: REGLAS_AGENDA.duracionMin,
    });
  } catch (e) {
    console.error('❌ Agenda pública · horarios:', e.message);
    return res.status(500).json({ success: false, message: 'No se pudo cargar la agenda. Inténtalo de nuevo.' });
  }
};

// POST /api/agenda/publico/reservar
export const reservarPublica = async (req, res) => {
  const v = validarReservaPublica(req.body || {});
  if (!v.ok) return res.status(400).json({ success: false, message: v.error });
  const d = v.datos;
  try {
    const org = await orgOv();
    const anfitrion = await anfitrionDeVentas(org);
    if (!anfitrion) return res.status(503).json({ success: false, message: 'La agenda no está disponible ahora. Escríbenos por WhatsApp.' });

    const necesidad = `${d.servicio.nombre}${d.mensaje ? `: ${d.mensaje}` : ''}`;
    const p = await prospectoParaReunion({
      organizacionId: org, nombre: d.nombre, telefono: d.telefono, correo: d.correo,
      necesidad, ejecutivoId: anfitrion.id, origen: 'web',
    });
    const r = await reservar({
      organizacionId: org, anfitrionId: anfitrion.id, personaId: p.personaId, dia: d.dia, hora: d.hora,
      titulo: `Videollamada · ${d.servicio.nombre} · ${d.nombre}`,
      descripcion: [
        `Agendada por la persona desde la página /agendar${p.esCliente ? ' (ya está en el CRM como cliente)' : ''}.`,
        `Servicio: ${d.servicio.nombre}`, d.mensaje ? `Lo que contó: ${d.mensaje}` : null,
        `Teléfono: +56 ${d.telefono}`, d.correo ? `Correo: ${d.correo}` : null,
      ].filter(Boolean).join('\n'),
    });
    // WhatsApp (desde el número de quien atiende, si está conectado) y correo.
    const aviso = await confirmarReunionAlCliente(r.reunion, { organizacionId: org, enlace: r.enlace });
    return res.status(201).json({
      success: true,
      // El enlace es el de la sala de Simple Pyme (fecha, cambiar hora y el
      // video adentro), no el del servidor de video.
      reunion: { cuando: r.cuando, iniciaAt: r.reunion.iniciaAt, duracionMin: r.reunion.duracionMin, enlace: enlaceSala(r.reunion.id) || r.enlace, conQuien: String(anfitrion.nombre || '').split(' ')[0] || null },
      aviso: { whatsapp: aviso.whatsapp, correo: aviso.correo },
    });
  } catch (e) {
    if (e instanceof ErrorAgenda) {
      return res.status(e.codigo === 'tomada' ? 409 : 400).json({ success: false, message: e.codigo === 'tomada' ? 'Esa hora se acaba de ocupar. Elige otra.' : e.message });
    }
    console.error('❌ Agenda pública · reservar:', e.message);
    return res.status(500).json({ success: false, message: 'No se pudo agendar. Inténtalo de nuevo o escríbenos por WhatsApp.' });
  }
};

// ============================================================================
// LA SALA DE LA REUNIÓN · /reunion/:token · 16-12-2026
// ----------------------------------------------------------------------------
// El cliente no tiene cuenta: lo que lo deja entrar es el token firmado del
// enlace (utils/salaPublica.js). Ve SOLO su reunión: la fecha, con quién y el
// título; nunca la descripción ni las notas (son del equipo). El nombre de la
// sala de video —que es la llave del video— viaja solo cuando la sala está
// abierta (10 minutos antes hasta una hora después del término).
// ============================================================================
const primerNombre = (t) => String(t || '').trim().split(/\s+/)[0] || null;

async function reunionDelToken(req, res) {
  const id = reunionDeToken(req.params.token);
  const r = id ? await reunionParaSala(id) : null;
  if (!r) {
    res.status(404).json({ success: false, message: 'Este enlace no es válido o la reunión ya no existe.' });
    return null;
  }
  return r;
}

const vistaSala = (r, ahora = new Date()) => {
  const dh = r.iniciaAt ? diaHoraChile(r.iniciaAt) : null;
  return {
    titulo: r.titulo,
    iniciaAt: r.iniciaAt,
    duracionMin: r.duracionMin || REGLAS_AGENDA.duracionMin,
    cuando: dh ? etiquetaHorario(dh) : null,
    dia: dh?.dia || null,
    hora: dh?.hora || null,
    momento: r.iniciaAt ? momentoSala(r, ahora) : 'terminada',
    puedeCambiar: !!r.iniciaAt && puedeCambiarHora(r, ahora),
    conQuien: primerNombre(r.anfitrionNombre),
    nombre: primerNombre(r.clienteNombre),
  };
};

// GET /api/agenda/publico/reunion/:token
export const verSala = async (req, res) => {
  try {
    const r = await reunionDelToken(req, res);
    if (!r) return;
    const ahora = new Date();
    const vista = vistaSala(r, ahora);
    const video = vista.momento === 'abierta' && r.sala
      ? configVideo({ usuario: { usuarioId: `cliente-${r.id}`, nombre: r.clienteNombre || 'Invitado' }, sala: r.sala, moderador: false })
      : null;
    res.set('Cache-Control', 'no-store');
    return res.json({ success: true, ahora: ahora.toISOString(), reunion: vista, video });
  } catch (e) {
    console.error('❌ Sala pública · ver:', e.message);
    return res.status(500).json({ success: false, message: 'No se pudo cargar la reunión. Inténtalo de nuevo.' });
  }
};

// GET /api/agenda/publico/reunion/:token/horarios
export const horariosSala = async (req, res) => {
  try {
    const r = await reunionDelToken(req, res);
    if (!r) return;
    if (!puedeCambiarHora(r)) return res.status(409).json({ success: false, message: 'Esta reunión ya no se puede cambiar.' });
    const libres = await horasLibresDe(r.creadoPor, { duracionMin: r.duracionMin || REGLAS_AGENDA.duracionMin, excluir: r.id });
    res.set('Cache-Control', 'no-store');
    return res.json({ success: true, dias: agruparPorDia(libres) });
  } catch (e) {
    console.error('❌ Sala pública · horarios:', e.message);
    return res.status(500).json({ success: false, message: 'No se pudo cargar la agenda. Inténtalo de nuevo.' });
  }
};

// POST /api/agenda/publico/reunion/:token/cambiar  { iniciaAt: 'AAAA-MM-DD HH:MM' }
export const cambiarSala = async (req, res) => {
  const m = String(req.body?.iniciaAt || '').match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})$/);
  if (!m) return res.status(400).json({ success: false, message: 'Elige un día y una hora.' });
  try {
    const r = await reunionDelToken(req, res);
    if (!r) return;
    const nueva = await cambiarHora({ reunionId: r.id, dia: m[1], hora: m[2] });
    // El mismo aviso que cuando la mueve el equipo: WhatsApp y correo, con el
    // enlace de esta misma sala (no cambia).
    const aviso = await avisarCambioAlCliente(nueva.reunion, { organizacionId: r.organizacionId, motivo: 'reagendada' });
    return res.json({ success: true, reunion: vistaSala(nueva.reunion), aviso: { whatsapp: aviso.whatsapp, correo: aviso.correo } });
  } catch (e) {
    if (e instanceof ErrorAgenda) {
      return res.status(e.codigo === 'tomada' ? 409 : 400).json({ success: false, message: e.codigo === 'tomada' ? 'Esa hora se acaba de ocupar. Elige otra.' : e.message });
    }
    console.error('❌ Sala pública · cambiar:', e.message);
    return res.status(500).json({ success: false, message: 'No se pudo cambiar la hora. Inténtalo de nuevo.' });
  }
};

// POST /api/agenda/publico/reunion/:token/entrar
// Le avisa a quien atiende que el cliente ya está en la sala. Una vez por
// reunión (en memoria: si el servidor se reinicia, a lo más llega dos veces).
const yaAvisado = new Map();
export const entrarSala = async (req, res) => {
  try {
    const r = await reunionDelToken(req, res);
    if (!r) return;
    if (momentoSala(r) !== 'abierta') return res.json({ success: true, avisado: false });
    if (!yaAvisado.has(r.id) && r.creadoPor) {
      yaAvisado.set(r.id, Date.now());
      for (const [k, t] of yaAvisado) if (Date.now() - t > 6 * 3600e3) yaAvisado.delete(k);
      await notificarA([r.creadoPor], {
        actor: { nombre: r.clienteNombre || 'El cliente', organizacionId: r.organizacionId },
        tipo: 'reunion_iniciada', titulo: `${r.clienteNombre || 'El cliente'} ya está en la sala`,
        descripcion: r.titulo, prioridad: 'alta', entidad: 'reunion', entidadId: r.id, organizacionId: r.organizacionId,
      }).catch(() => {});
    }
    return res.json({ success: true, avisado: true });
  } catch (e) {
    console.error('❌ Sala pública · entrar:', e.message);
    return res.status(500).json({ success: false, message: 'No se pudo avisar.' });
  }
};
