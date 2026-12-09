// =============================================================================
// PLANTILLAS PARA REVIVIR PROSPECTOS · 08-12-2026 (#5)
// -----------------------------------------------------------------------------
// Un mensaje corto de WhatsApp según lo que la persona pidió. Saluda por el
// primer nombre solo si es un nombre de verdad (a «MAS» o «La Pam! 💜» no se
// le escribe «Hola MAS»). Siempre termina con una pregunta fácil de responder:
// lo que se busca es que conteste, no venderle en el primer mensaje.
// El texto se puede editar antes de abrir WhatsApp.
// =============================================================================
import { pareceApodo, necesidadVisible } from './embudoProspectos.js';

const TEMAS = [
  { id: 'inicio', prueba: /inicio de actividades|iniciar actividades|formaliz|crear (una |mi )?empresa|constituir|sociedad|spa\b/i,
    texto: (n, quien) => `Hola${n}, te escribe ${quien} de Simple Pyme. Hace un tiempo nos consultaste por formalizar tu negocio. ¿Lo sigues pensando? Si quieres, te explico en 5 minutos los pasos y lo que cuesta, sin compromiso.` },
  { id: 'renta', prueba: /renta|declaraci[oó]n anual|operaci[oó]n renta|f22/i,
    texto: (n, quien) => `Hola${n}, te escribe ${quien} de Simple Pyme. Nos consultaste por la declaración de renta. Estamos armando la agenda de la Operación Renta 2027: ¿te reservo un cupo?` },
  { id: 'oficina', prueba: /oficina virtual|domicilio tributario|direcci[oó]n comercial/i,
    texto: (n, quien) => `Hola${n}, te escribe ${quien} de Simple Pyme. Vimos que te interesó la oficina virtual. ¿Te ayudo a terminar la contratación? Se hace en el día.` },
  { id: 'contabilidad', prueba: /contab|contador|f29|iva|libro|boleta|factur|remunerac|sueldo/i,
    texto: (n, quien) => `Hola${n}, te escribe ${quien} de Simple Pyme. Nos habías consultado por la contabilidad de tu empresa. ¿Sigues buscando contador? Te cuento cómo trabajamos y el valor según tus ventas.` },
];
const GENERICO = (n, quien) => `Hola${n}, te escribe ${quien} de Simple Pyme. Hace un tiempo nos escribiste y quedamos al debe con tu respuesta. ¿En qué te podemos ayudar?`;

/** El primer nombre, si es un nombre de verdad. */
export function primerNombre(p = {}) {
  const n = String(p.nombre || p.nombreCompleto || '').trim();
  if (pareceApodo(n)) return '';
  const primero = n.split(/\s+/)[0] || '';
  return primero.charAt(0).toUpperCase() + primero.slice(1).toLowerCase();
}

/** El tema que corresponde a lo que pidió. */
export function temaDe(p = {}) {
  const texto = [necesidadVisible(p), ...(p.servicios || [])].join(' ');
  return TEMAS.find((t) => t.prueba.test(texto))?.id || 'generico';
}

/**
 * El mensaje para reactivar.
 * @param {object} p      el prospecto (nombre, necesidad, servicios…)
 * @param {string} quien  primer nombre de quien escribe («Matías»)
 */
export function mensajeReactivacion(p = {}, quien = 'el equipo') {
  const n = primerNombre(p);
  const saludo = n ? ` ${n}` : '';
  const tema = TEMAS.find((t) => t.id === temaDe(p));
  return (tema ? tema.texto : GENERICO)(saludo, quien);
}

/** wa.me con el texto ya escrito. */
export const enlaceConTexto = (numeroWa, texto) =>
  numeroWa ? `https://wa.me/${numeroWa}${texto ? `?text=${encodeURIComponent(texto)}` : ''}` : null;
