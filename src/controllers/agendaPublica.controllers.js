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
import { horasLibresDe, anfitrionDeVentas, reservar, prospectoParaReunion, ErrorAgenda } from '../services/agenda/agendaVentas.js';
import { SERVICIOS_AGENDA, agruparPorDia, validarReservaPublica } from '../lib/agendaVentas.js';
import { confirmarReunionAlCliente } from '../utils/confirmacionReunion.js';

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
      duracionMin: 30,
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
      titulo: `Reunión de venta · ${d.servicio.nombre} · ${d.nombre}`,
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
      reunion: { cuando: r.cuando, iniciaAt: r.reunion.iniciaAt, duracionMin: r.reunion.duracionMin, enlace: r.enlace, conQuien: String(anfitrion.nombre || '').split(' ')[0] || null },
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
