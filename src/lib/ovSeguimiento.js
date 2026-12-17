// ============================================================================
// OFICINA VIRTUAL · SEGUIMIENTO A QUIEN NO TERMINÓ DE PAGAR · 17-12-2026
// ----------------------------------------------------------------------------
// Pedido de Felipe (17-12-2026): «si el cliente no genera la compra le
// mandamos un WhatsApp y un correo cada 2 días y ver qué pasó; si es por
// WhatsApp, la IA debería generar la venta».
//
// Reglas puras (sin base ni red): cuándo toca escribirle, qué se le dice y
// cómo reconoce el bot a alguien que viene de la oficina virtual. El envío
// está en src/services/ov/seguimiento.js.
//
//   · primer mensaje a las 2 horas de quedar sin pagar; después, cada 2 días;
//   · MÁXIMO 3 mensajes (2 h, ~2 días, ~4 días): más es spam y quema el número;
//   · se corta si pagó, si abrió otra solicitud (se sigue esa) o si respondió
//     por WhatsApp (ahí ya conversa con la IA o con una persona).
// ============================================================================

export const MAX_TOQUES = 3;
export const HORAS_PRIMER_TOQUE = 2;
export const HORAS_ENTRE_TOQUES = 48;
// Solo se sigue a quien quedó sin pagar en los últimos 14 días.
export const DIAS_VENTANA = 14;
// Prefijo del evento en ov_evento: es la cuenta de los mensajes enviados.
export const EVENTO_SEGUIMIENTO = 'Seguimiento automático';

const HORA = 3600 * 1000;

/**
 * ¿Toca escribirle ahora? Devuelve el número del mensaje (1, 2 o 3) o null.
 * `toques` son las fechas de los seguimientos ya enviados (cualquier orden).
 */
export function toqueQueCorresponde({ creada, toques = [], ahora = new Date() }) {
  const t0 = new Date(creada).getTime();
  const now = new Date(ahora).getTime();
  if (!Number.isFinite(t0) || !Number.isFinite(now)) return null;
  if (now - t0 > DIAS_VENTANA * 24 * HORA) return null;
  if (toques.length >= MAX_TOQUES) return null;
  if (!toques.length) return now - t0 >= HORAS_PRIMER_TOQUE * HORA ? 1 : null;
  const ultimo = Math.max(...toques.map((f) => new Date(f).getTime()));
  return now - ultimo >= HORAS_ENTRE_TOQUES * HORA ? toques.length + 1 : null;
}

/** De 9:00 a 20:00 en Chile, de lunes a sábado: nadie recibe ventas de noche. */
export function horaDeEscribir(ahora = new Date()) {
  const f = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'America/Santiago', hour: '2-digit', hourCycle: 'h23', weekday: 'short',
  }).formatToParts(new Date(ahora)).map((p) => [p.type, p.value]));
  const hora = Number(f.hour);
  return f.weekday !== 'Sun' && hora >= 9 && hora < 20;
}

const primerNombre = (n) => {
  const p = String(n || '').trim().split(/\s+/)[0] || '';
  return p ? p.charAt(0).toUpperCase() + p.slice(1).toLowerCase() : '';
};

/**
 * El WhatsApp de cada mensaje. Corto, sin presión y con una pregunta: lo que
 * conteste es justamente «qué pasó», y lo atiende la IA.
 */
export function textoWhatsappSeguimiento({ n, nombre = '', total, plazo = '12 meses', enlace }) {
  const hola = `Hola${primerNombre(nombre) ? ` ${primerNombre(nombre)}` : ''}, te escribe Matías de Simple Pyme 👋`;
  const precio = total ? ` (${total} por ${plazo}, IVA incluido)` : '';
  if (n === 1) {
    return `${hola}\n\nVi que empezaste a contratar la oficina virtual en Providencia${precio} y no alcanzaste a pagar. ¿Tuviste algún problema con el pago o te quedó alguna duda? Te ayudo por aquí.\n\nSi quieres terminar, tu solicitud quedó guardada: ${enlace}`;
  }
  if (n === 2) {
    return `${hola}\n\n¿Pudiste ver lo de tu oficina virtual? Si algo no te convenció (precio, el contrato, la patente, cómo funciona la correspondencia), cuéntame y lo vemos.\n\nTu solicitud sigue aquí: ${enlace}`;
  }
  return `${hola}\n\nTe escribo por última vez por tu oficina virtual. Si ya no la necesitas, no hay problema. Si te sirve, puedes terminar aquí: ${enlace}\n\nY si prefieres que lo veamos en una videollamada de 15 minutos, dime y te agendo.`;
}

/** El asunto del correo de cada mensaje. */
export const asuntoSeguimiento = (n) => (n === 1
  ? '¿Tuviste algún problema con tu oficina virtual?'
  : n === 2 ? '¿Te quedó alguna duda sobre la oficina virtual?' : 'Tu oficina virtual sigue guardada');

// ----------------------------------------------------------------------------
// EL BOTÓN DE WHATSAPP DE LA LANDING
/** El WhatsApp de la empresa (Simple Pyme), al que llevan los botones de la página. */
export const NUMERO_WHATSAPP_EMPRESA = '56920134015';

// ----------------------------------------------------------------------------
// El mensaje que el botón deja escrito. Si llega a una sesión conectada con la
// IA apagada (hoy el personal de Matías), el bot reconoce la frase y contesta
// ESE chat: solo a quien viene de la página, nunca a la familia ni a los amigos.
// El número de la empresa no está conectado: ahí contesta una persona.
export const MENSAJE_BOTON_WHATSAPP = 'Hola, vengo de la página de la oficina virtual y quiero más información.';
export const PATRON_MENSAJE_BOTON = 'vengo de la página de la oficina virtual';
export const esMensajeDeLaLanding = (texto) => String(texto || '').toLowerCase().includes(PATRON_MENSAJE_BOTON);

/** wa.me con el mensaje escrito. `numero` en cualquier formato; null si no sirve. */
export function enlaceWhatsapp(numero, mensaje = MENSAJE_BOTON_WHATSAPP) {
  let d = String(numero || '').replace(/\D/g, '');
  if (d.length === 9 && d.startsWith('9')) d = `56${d}`;
  if (d.length < 10 || d.length > 13) return null;
  return `https://wa.me/${d}?text=${encodeURIComponent(mensaje)}`;
}

/**
 * Lo que la IA sabe de un contacto que viene de la oficina virtual. Va antes
 * del resto del conocimiento: la IA vende la oficina virtual a $70.000 + IVA,
 * pero la página la vende más barata, y a quien viene de la página se le
 * respeta el precio de la página.
 */
export function contextoLeadOv({ solicitud = null, enlaceContratar }) {
  const lineas = ['## Viene de la página de la oficina virtual'];
  if (solicitud) {
    lineas.push(`Empezó a contratar la oficina virtual en la página web (solicitud ${solicitud.codigo}, plan ${solicitud.plan}) y NO alcanzó a pagar.`);
    lineas.push(`Su precio es el de la página: ${solicitud.neto} + IVA (${solicitud.total} en total) por ${solicitud.plazo}. Respeta ESE precio: no le cotices la oficina virtual a otro valor.`);
    lineas.push(`Para pagar, mándale SU enlace (ahí paga con Flow, completa sus datos y firma): ${solicitud.enlace}`);
  } else {
    lineas.push('Escribió desde el botón de WhatsApp de la página de la oficina virtual.');
    lineas.push('El precio de la página es $45.000 + IVA ($53.550) por 12 meses; 3 y 5 años tienen descuento. Respeta ese precio: no le cotices la oficina virtual a otro valor.');
    lineas.push(`Para contratar, mándale este enlace (elige el plazo, paga con Flow y firma en línea): ${enlaceContratar}`);
  }
  lineas.push('Pregúntale qué lo frenó (precio, dudas del contrato, patente, correspondencia) y resuélvelo. No generes un cobro aparte para la oficina virtual ([[PAGO]] no): el pago va por ese enlace. Si quiere hablar con alguien, ofrécele una videollamada de 15 minutos.');
  return lineas.join('\n');
}
