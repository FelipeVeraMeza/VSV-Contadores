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
// ============================================================================
import cron from 'node-cron';
import * as pf from '../services/flow/pagosFlow.js';
import { flowConfigurado } from '../services/flow/flowApi.js';
import { organizacionDelSistema } from './credencialesFacturacion.js';
import { registrarComo } from './bitacora.js';
import { hoyChile, sumarDias } from '../lib/hoyChile.js';

export const DIAS_ATRAS = 7;
export const HORARIO = '0 7 * * *';             // todos los días a las 07:00
const ESPERA_ARRANQUE_MS = 60 * 1000;           // que el servidor termine de levantar antes

/** Del día `hoy` hacia atrás: { desde, hasta } con `dias` días en total. */
export const rangoAutomatico = (hoy, dias = DIAS_ATRAS) => ({ desde: sumarDias(hoy, -(dias - 1)), hasta: hoy });

// Lo último que pasó, para mostrarlo en la bandeja («hoy 07:00 · 3 nuevos»).
let estado = { activa: false, ultima: null };
export const estadoSincronizacionFlow = () => ({ ...estado, horario: '07:00', dias: DIAS_ATRAS });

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
} = {}) {
  if (!configurado()) return { omitida: 'Flow no está configurado' };
  // Dos pasadas a la vez (el arranque y las 07:00 juntas) no ganan nada.
  if (corriendo) return { omitida: 'Ya hay una pasada en curso' };
  corriendo = true;
  const { desde, hasta } = rangoAutomatico(hoy());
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

let tarea = null;
let arranque = null;

/** Se llama una vez desde el arranque del servidor. */
export function iniciarSincronizacionFlow() {
  if (tarea) return;
  if (!flowConfigurado()) {
    console.log('💳 Pagos de Flow automáticos: apagados (faltan FLOW_API_KEY y FLOW_SECRET_KEY).');
    return;
  }
  tarea = cron.schedule(HORARIO, () => { pasadaFlow(); }, { timezone: 'America/Santiago' });
  arranque = setTimeout(() => { pasadaFlow(); }, ESPERA_ARRANQUE_MS);
  arranque.unref?.();
  estado = { ...estado, activa: true };
  console.log(`💳 Pagos de Flow automáticos: todos los días a las 07:00 (últimos ${DIAS_ATRAS} días).`);
}

export function detenerSincronizacionFlow() {
  tarea?.stop?.(); tarea = null;
  if (arranque) { clearTimeout(arranque); arranque = null; }
  estado = { ...estado, activa: false };
}
