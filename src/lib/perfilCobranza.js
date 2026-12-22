// ============================================================================
// PERFIL «SOLO COBRANZA» · 21-12-2026
// ----------------------------------------------------------------------------
// Un administrador con usuario.solo_cobranza entra ÚNICAMENTE a Cobranza. Es una
// lista de lo PERMITIDO: lo que no está acá, no puede (una ruta nueva nace
// cerrada). Se aplica en requireSession, antes que cualquier otra puerta. No
// puede emitir, cambiar montos o planes, ver claves ni tocar la configuración.
// ============================================================================
const ID = '[0-9a-fA-F-]{36}';
const PERMITIDO = [
  ['GET', /^\/api\/companies\/lista$/],
  ['GET', /^\/api\/crm\/(notificaciones(\/stream|\/contabilizar)?|conectados)$/],
  ['PATCH', new RegExp(`^/api/crm/notificaciones/(${ID}/)?leer$`)],
  // Cobranza: mirar todo menos el Excel de precios; escribir solo pagos y gestiones.
  ['GET', new RegExp(`^/api/cobros/?$|^/api/cobros/(resumen|historico|control|progreso|indicadores|sugerencias-pago|gestion/resumen|gestion/empresa/${ID}|${ID}/abonos)$`)],
  ['POST', new RegExp(`^/api/cobros/(gestion|saldo-favor/${ID}/aplicar|${ID}/abonos)$`)],
  ['PUT', new RegExp(`^/api/cobros/(gestion/${ID}/promesa|${ID}/estado)$`)],
  ['GET', new RegExp(`^/api/cobros/plan(/.*)?$`)],
  ['POST', new RegExp(`^/api/cobros/plan/(casos|acuerdos|whatsapp|telefono|comprobantes|enlace-deuda|casos/${ID}/(rechazar|cerrar))$`)],
  ['GET', new RegExp(`^/api/conciliacion/cobros/${ID}/candidatos$`)],
  ['POST', new RegExp(`^/api/conciliacion/(sincronizar|cobros/${ID}/(pagar|enlace))$`)],
  ['GET', /^\/api\/dte\/(correos-log|facturas-sin-cobro|recordatorios\/(preview|progreso)|progreso-reenvio)$/],
  ['POST', /^\/api\/dte\/(reenviar-correo|reenviar-correos-masivo|enviar-recordatorios)$/],
  // Su propio WhatsApp (el servidor ya limita cada sesión a su dueño).
  ['GET', /^\/api\/whatsapp\/(sesiones|contactos|plantillas|conversaciones|adjuntos)(\/.*)?$/],
  ['POST', new RegExp(`^/api/whatsapp/(sesiones|sesiones/${ID}/(iniciar|cerrar|conversaciones)|conversaciones/${ID}/mensajes)$`)],
];

/** ¿Puede llamar a esta ruta? `ruta` sin los parámetros de búsqueda. */
export const cobranzaPuede = (metodo, ruta) => {
  const r = String(ruta || '').split('?')[0];
  if (/^\/api\/auth(\/|$)/.test(r)) return true;
  return PERMITIDO.some(([m, x]) => m === metodo && x.test(r));
};
