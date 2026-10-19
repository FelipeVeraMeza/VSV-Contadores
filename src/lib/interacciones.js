// LÓGICA PURA DE «INTERACCIONES» (CRM) · 19-10-2026
// La pestaña era una maqueta con clientes inventados; ahora lee el historial
// real (src/controllers/interacciones.controllers.js). Acá vive cómo se lee
// cada cosa en la pantalla, para probarlo sin navegador
// (qa/casos/interacciones.test.mjs).
import { sumarDias } from './hoyChile.js';

export const FILTROS = [
  { id: '', nombre: 'Todo' },
  { id: 'whatsapp', nombre: 'WhatsApp' },
  { id: 'correo', nombre: 'Correos' },
  { id: 'reunion', nombre: 'Reuniones' },
  { id: 'llamada', nombre: 'Llamadas' },
  { id: 'nota', nombre: 'Notas y tickets' },
  { id: 'cambio', nombre: 'Cambios' },
];

export const ETAPAS = { prospecto: 'Prospecto', activo: 'Cliente activo', inactivo: 'Inactivo', perdido: 'Perdido' };

const ZONA = 'America/Santiago';
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

/** 'AAAA-MM-DD' del instante, en hora de Chile. */
export const diaDe = (fecha) => {
  const f = new Date(fecha);
  return Number.isNaN(f.getTime()) ? '' : f.toLocaleDateString('en-CA', { timeZone: ZONA });
};
/** '15:19' en hora de Chile. */
export const horaDe = (fecha) => {
  const f = new Date(fecha);
  return Number.isNaN(f.getTime()) ? '' : f.toLocaleTimeString('es-CL', { timeZone: ZONA, hour: '2-digit', minute: '2-digit', hour12: false });
};

/** «Hoy», «Ayer», «Mañana» o «lunes 13 de octubre» (con el año si no es el actual). */
export const etiquetaDia = (dia, hoy) => {
  if (!dia) return 'Sin fecha';
  if (dia === hoy) return 'Hoy';
  if (dia === sumarDias(hoy, -1)) return 'Ayer';
  if (dia === sumarDias(hoy, 1)) return 'Mañana';
  const [a, m, d] = dia.split('-').map(Number);
  const semana = DIAS[new Date(Date.UTC(a, m - 1, d, 12)).getUTCDay()];
  // Solo la primera letra en mayúscula: con CSS `capitalize` salía «Viernes 16 De Octubre».
  return `${semana.charAt(0).toUpperCase()}${semana.slice(1)} ${d} de ${MESES[m - 1]}${String(a) !== hoy.slice(0, 4) ? ` de ${a}` : ''}`;
};

/** Agrupa por día (en hora de Chile), respetando el orden en que vienen. */
export const agruparPorDia = (items = [], hoy) => {
  const grupos = [];
  const porDia = new Map();
  for (const it of items) {
    const dia = diaDe(it.fecha);
    if (!porDia.has(dia)) { const g = { dia, etiqueta: etiquetaDia(dia, hoy), items: [] }; porDia.set(dia, g); grupos.push(g); }
    porDia.get(dia).items.push(it);
  }
  return grupos;
};

/** Agrega una página a lo ya cargado sin repetir (por id). */
export const juntarPaginas = (antes = [], nuevos = []) => {
  const vistos = new Set(antes.map((i) => i.id));
  return [...antes, ...nuevos.filter((i) => !vistos.has(i.id))];
};

const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;

/**
 * Cómo se lee una interacción: { titulo, detalle, etiqueta, tono, alerta }.
 * `titulo` es de QUIÉN se trata (o qué fue, si no es de nadie en particular).
 */
export const resumenItem = (it) => {
  const x = it?.extra || {};
  const quien = [it?.persona?.nombre, it?.empresa?.nombre].filter(Boolean).join(' · ');
  const texto = String(it?.texto || '').trim();
  switch (it?.tipo) {
    case 'whatsapp': {
      const partes = [plural(it.cantidad || 0, 'mensaje', 'mensajes'), `${x.entrantes || 0} recibidos`, `${x.salientes || 0} enviados`];
      if (x.ia) partes.push(`${x.ia} por la IA`);
      return { titulo: quien || x.telefono || 'Contacto sin nombre', detalle: partes.join(' · '), cita: texto, etiqueta: 'WhatsApp', tono: 'emerald' };
    }
    case 'campana':
      return {
        titulo: 'Correo masivo', cita: texto, etiqueta: 'Correo', tono: 'sky',
        detalle: `${plural(x.enviados ?? it.cantidad ?? 0, 'enviado', 'enviados')}${x.fallidos ? ` · ${plural(x.fallidos, 'fallido', 'fallidos')}` : ''}`,
        alerta: x.fallidos > 0,
      };
    case 'correo':
      return {
        titulo: quien || 'Correo', cita: texto, etiqueta: 'Correo', tono: 'sky',
        detalle: x.estado === 'fallido' ? `No se pudo enviar a ${x.destinatario || 'su correo'}${x.motivo ? `: ${x.motivo}` : ''}` : `Enviado a ${x.destinatario || 'su correo'}`,
        alerta: x.estado === 'fallido',
      };
    case 'facturas':
      if (it.empresa) {
        return {
          titulo: quien, etiqueta: 'Factura', tono: 'sky', cita: '',
          detalle: x.estado === 'enviado' ? `${texto} enviada a ${x.destinatario || 'su correo'}` : `${texto}: no se pudo enviar${x.motivo ? ` (${x.motivo})` : ''}`,
          alerta: x.estado !== 'enviado',
        };
      }
      return {
        titulo: 'Envío de facturas', etiqueta: 'Factura', tono: 'sky', cita: '',
        detalle: `${plural(x.enviados ?? it.cantidad ?? 0, 'factura enviada', 'facturas enviadas')}${x.fallidos ? ` · ${plural(x.fallidos, 'fallida', 'fallidas')}` : ''}${x.folios?.length ? ` · N° ${x.folios.join(', ')}${(it.cantidad || 0) > x.folios.length ? '…' : ''}` : ''}`,
        alerta: x.fallidos > 0,
      };
    case 'reunion': {
      const estado = { agendada: 'agendada', en_curso: 'en curso', terminada: 'terminada', cancelada: 'cancelada' }[x.estado] || x.estado || '';
      return {
        titulo: quien || 'Reunión interna', cita: texto, etiqueta: 'Reunión', tono: 'violet',
        detalle: [x.duracionMin ? `${x.duracionMin} min` : '', estado].filter(Boolean).join(' · '),
        extraTexto: x.notas || '',
      };
    }
    case 'llamada':
      return { titulo: quien || 'Llamada', cita: texto, etiqueta: 'Llamada', tono: 'amber', detalle: '' };
    case 'ticket':
      return {
        titulo: quien || 'Ticket', cita: texto, etiqueta: 'Ticket', tono: 'rose',
        detalle: [x.prioridad && `prioridad ${x.prioridad}`, x.responsable && `para ${x.responsable}`].filter(Boolean).join(' · '),
      };
    case 'etapa':
      return {
        titulo: quien || 'Prospecto', etiqueta: 'Etapa', tono: 'slate', cita: texto,
        // Sin etapa anterior es un prospecto nuevo: «— → Prospecto» no se entendía.
        detalle: x.de ? `${ETAPAS[x.de] || x.de} → ${ETAPAS[x.a] || x.a || '—'}` : `Entró como ${ETAPAS[x.a] || x.a || '—'}`,
      };
    case 'cambio':
      return { titulo: quien || 'Cambio', cita: texto, etiqueta: 'Cambio', tono: 'slate', detalle: '' };
    case 'accion':
      return { titulo: quien || 'Acción', cita: texto, etiqueta: x.accion === 'reunion' ? 'Reunión' : 'Seguimiento', tono: 'slate', detalle: '' };
    default:
      return { titulo: quien || 'Nota', cita: texto, etiqueta: 'Nota', tono: 'slate', detalle: x.esIa ? 'escrita por la IA' : '' };
  }
};
