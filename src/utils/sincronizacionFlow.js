// ============================================================================
// PAGOS DE FLOW, TODOS LOS DÍAS SOLOS · 19-10-2026
// ----------------------------------------------------------------------------
// EL PEDIDO
// Felipe: «Traer pagos de Flow debe ser diario en automático también».
//
// EL PROBLEMA
// La bandeja «Pagos por aprobar» solo se enteraba de un pago de Flow por dos
// caminos: el aviso que Flow manda al pagar (urlConfirmation) o el botón
// «Traer pagos de Flow». Los pagos del botón de la web (que no usan nuestros
// enlaces, y al 19-10-2026 eran 38 de los 40 de la bandeja) NO avisan: si nadie
// aprieta el botón no aparecen. Con eso, un cliente que ya pagó puede figurar
// moroso y quedar fuera del Cobro del Mes del 26.
//
// LO QUE HACE
// Una vez al día (07:00, hora de Chile) y una vez al arrancar el servidor, trae
// de Flow los pagos de los últimos 7 días con la MISMA función del botón
// (`pagosFlow.sincronizar`). Siete días y no uno porque Flow completa después
// el depósito y la comisión de un pago, y porque un día con el servidor caído
// no debe dejar un hueco. Volver a traer un pago no lo duplica: se guarda por
// número de orden (ON CONFLICT).
//
// LO QUE NO HACE
// No aprueba nada ni marca facturas pagadas: los pagos llegan a la bandeja y
// esperan el visto bueno, igual que con el botón (decisión de Felipe, 06-10).
// SALVO EL PAGO POR LINK · 21-12-2026 (Felipe: «solo y siempre y cuando el
// cliente pague por el link»): después de traer los pagos, el link de una factura
// pagado por su saldo la deja pagada (services/flow/pagoPorEnlace.js), y los
// depósitos de Flow que ya están en la cartola se unen a sus pagos.
// ============================================================================
import cron from 'node-cron';
import * as pf from '../services/flow/pagosFlow.js';
import { flowConfigurado } from '../services/flow/flowApi.js';
import { organizacionDelSistema } from './credencialesFacturacion.js';
import { registrarComo } from './bitacora.js';
import { hoyChile, sumarDias } from '../lib/hoyChile.js';

// CADA 30 MINUTOS, NO SOLO A LAS 07:00 · 11-11-2026
// Un cliente pagó con el botón de la web a las 10:03 y a las 10:07; a las 13:50
// en «Marcar pagada» no aparecía ninguno de los dos («busco y no sale»): la
// pasada del día había sido a las 07:00 y la siguiente era la del otro día.
// Ahora, además de la pasada completa de las 07:00 (7 días), hay una rápida
// cada media hora en horario de oficina con ayer y hoy (2 llamadas a Flow).
export const DIAS_ATRAS = 7;
export const HORARIO = '0 7 * * *';             // todos los días a las 07:00, 7 días
export const DIAS_RAPIDA = 2;                   // ayer y hoy: lo que alguien puede estar buscando
export const HORARIO_RAPIDO = '*/30 8-21 * * *'; // cada 30 min de 08:00 a 21:30
export const CADA = 'cada 30 min de 08:00 a 22:00 (y completo a las 07:00)';
const ESPERA_ARRANQUE_MS = 60 * 1000;           // que el servidor termine de levantar antes

/** Del día `hoy` hacia atrás: { desde, hasta } con `dias` días en total. */
export const rangoAutomatico = (hoy, dias = DIAS_ATRAS) => ({ desde: sumarDias(hoy, -(dias - 1)), hasta: hoy });

// Lo último que pasó, para mostrarlo en la bandeja («hoy 07:00 · 3 nuevos»).
let estado = { activa: false, ultima: null };
export const estadoSincronizacionFlow = () => ({ ...estado, horario: '07:00', cada: CADA, dias: DIAS_ATRAS });

/**
 * El botón «Traer pagos de Flow» (y el de «Marcar pagada») también cuentan como
 * la última vez: si no, la bandeja decía «última vez hoy 07:00» con pagos de
 * las 13:00 ya traídos a mano.
 */
export function anotarPasada({ desde, hasta, ...r }, ahora = new Date()) {
  estado = { ...estado, ultima: { at: ahora.toISOString(), desde, hasta, ...r, error: null } };
}

let corriendo = false;

/**
 * Una pasada. Las dependencias se pueden cambiar para probarla sin Flow ni base
 * (qa/casos/sincronizacion-flow.test.mjs). Nunca lanza: es mantenimiento, no
 * parte de una petición, y no puede tumbar el servidor.
 */
export async function pasadaFlow({
  sincronizar = pf.sincronizar,
  configurado = flowConfigurado,
  organizacion = async () => process.env.FLOW_ORGANIZACION_ID || organizacionDelSistema(),
  hoy = hoyChile,
  bitacora = (org) => registrarComo({ nombre: 'Sistema (automático)', organizacionId: org }),
  ahora = () => new Date(),
  dias = DIAS_ATRAS,
  // Lo que se hace después de traer los pagos. Solo con la sincronización real:
  // una prueba que pasa su propia `sincronizar` nunca toca la base (21-12-2026).
  despues = sincronizar === pf.sincronizar ? despuesDeTraer : null,
} = {}) {
  if (!configurado()) return { omitida: 'Flow no está configurado' };
  // Dos pasadas a la vez (el arranque y las 07:00 juntas) no ganan nada.
  if (corriendo) return { omitida: 'Ya hay una pasada en curso' };
  corriendo = true;
  const { desde, hasta } = rangoAutomatico(hoy(), dias);
  try {
    const org = await organizacion();
    // Sin saber de quién es la cuenta de Flow, los pagos quedarían sin dueño y
    // no aparecerían en ninguna bandeja: mejor no traer nada y avisar.
    if (!org) {
      console.warn('⚠️  Pagos de Flow automáticos: no se sabe de qué organización es la cuenta. Define FLOW_ORGANIZACION_ID.');
      estado = { ...estado, ultima: { at: ahora().toISOString(), desde, hasta, error: 'Falta FLOW_ORGANIZACION_ID' } };
      return { omitida: 'Sin organización' };
    }
    const r = await sincronizar({ organizacionId: org, desde, hasta });
    if (despues) Object.assign(r, await despues(org));
    estado = { ...estado, ultima: { at: ahora().toISOString(), desde, hasta, ...r, error: null } };
    if (r.nuevos || r.pagados) {
      console.log(`💳 Flow automático: ${r.nuevos} pago(s) nuevo(s), ${r.pagados} recién pagado(s) (${desde} al ${hasta}).`);
      // Los pagos ya quedaron guardados: si la bitácora falla, la pasada igual
      // cuenta como hecha.
      try {
        await bitacora(org)({
          modulo: 'cobros', accion: 'flow_sincronizar',
          descripcion: `Automático · pagos de Flow del ${desde} al ${hasta}: ${r.leidos} leídos, ${r.nuevos} nuevos.`, detalle: r,
        });
      } catch (e) {
        console.warn('⚠️  Flow automático: no se pudo anotar en la bitácora:', e.message);
      }
    }
    return r;
  } catch (e) {
    console.error('⚠️  No se pudieron traer los pagos de Flow:', e.message);
    estado = { ...estado, ultima: { at: ahora().toISOString(), desde, hasta, error: e.message } };
    return { error: e.message };
  } finally {
    corriendo = false;
  }
}

/** Aprueba los pagos por link y une los depósitos de Flow. Nunca lanza. */
export async function despuesDeTraer(org) {
  const r = {};
  try {
    const auto = await (await import('../services/flow/pagoPorEnlace.js')).aplicarPagosPorLink({ organizacionId: org, origen: 'pasada automática' });
    if (auto.aprobados.length || auto.ligados.length) r.automaticos = auto.aprobados.length + auto.ligados.length;
  } catch (e) { console.warn('⚠️  Pagos por link de Flow:', e.message); }
  try {
    const d = await pf.ligarDepositos({ organizacionId: org });
    if (d.depositos) r.depositos = d.depositos;
  } catch (e) { console.warn('⚠️  Depósitos de Flow:', e.message); }
  return r;
}

let tarea = null;
let tareaRapida = null;
let arranque = null;

/** Se llama una vez desde el arranque del servidor. */
export function iniciarSincronizacionFlow() {
  if (tarea) return;
  if (!flowConfigurado()) {
    console.log('💳 Pagos de Flow automáticos: apagados (faltan FLOW_API_KEY y FLOW_SECRET_KEY).');
    return;
  }
  tarea = cron.schedule(HORARIO, () => { pasadaFlow(); }, { timezone: 'America/Santiago' });
  tareaRapida = cron.schedule(HORARIO_RAPIDO, () => { pasadaFlow({ dias: DIAS_RAPIDA }); }, { timezone: 'America/Santiago' });
  arranque = setTimeout(() => { pasadaFlow(); }, ESPERA_ARRANQUE_MS);
  arranque.unref?.();
  estado = { ...estado, activa: true };
  console.log(`💳 Pagos de Flow automáticos: ${CADA}.`);
}

export function detenerSincronizacionFlow() {
  tarea?.stop?.(); tarea = null;
  tareaRapida?.stop?.(); tareaRapida = null;
  if (arranque) { clearTimeout(arranque); arranque = null; }
  estado = { ...estado, activa: false };
}
