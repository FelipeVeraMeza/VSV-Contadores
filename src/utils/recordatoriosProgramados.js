// ============================================================================
// RECORDATORIOS DE PAGO PROGRAMADOS · 27-10-2026
// ----------------------------------------------------------------------------
// Felipe pidió una secuencia automática de cobranza: los días 5, 10 y 20 de
// cada mes, el recordatorio de pago a quien tiene facturas vencidas.
//
// LO QUE HACE
// Todos los días a las 10:00 (Chile) mira cada organización con los
// recordatorios ACTIVADOS (cobranza_config). Si hoy es uno de sus días y no se
// mandó ya, arma la lista de facturas vencidas y la manda con el MISMO envío
// del botón de Correo Masivo (enviarRecordatoriosPago, con `folios`). Deja una
// línea en el seguimiento de cada cliente («correo · recordatorio automático»).
//
// LO QUE NO HACE
// · No arranca solo: la tabla nace con `activo = false`. Hay que activarlo
//   desde el Cobro del Mes, y queda en la bitácora quién lo hizo.
// · No pasa el tope de Resend: como mucho TOPE_AUTOMATICO (500) correos en el
//   día, para no dejar sin cupo lo que se manda a mano (plan Free: 100/día).
// · No corre si hay otro envío de correos o el facturador masivo en marcha.
// · No corre con QA_SOLO_API=1 (lo controla server.js).
// ============================================================================
import cron from 'node-cron';
import { pool } from '../database/db.js';
import { hoyChile } from '../lib/hoyChile.js';
import { tocaRecordatorio, TOPE_AUTOMATICO } from '../lib/cobranza.js';
import { registrarComo } from './bitacora.js';
import { enviarRecordatoriosPago } from '../components/facturacion/scripts/revisar para envios/recordatorio_pago.mjs';
import { iniciarReglasCorreo } from '../services/correo/reglas.js';
import { correoOcupado } from '../controllers/dte.controllers.js';

export const HORARIO = '0 10 * * *';
let corriendo = false;

/** Una pasada. Nunca lanza: es mantenimiento y no puede tumbar el servidor. */
export async function pasadaRecordatorios({ hoy = hoyChile() } = {}) {
  if (corriendo) return { omitida: 'ya hay una pasada en curso' };
  corriendo = true;
  const resultados = [];
  try {
    const { rows: configs } = await pool.query(`SELECT *, to_char(ultimo_envio, 'YYYY-MM-DD') AS ultimo FROM cobranza_config WHERE activo`);
    for (const c of configs) {
      if (!tocaRecordatorio({ activo: c.activo, dias: c.dias, ultimoEnvio: c.ultimo }, hoy)) continue;
      if (correoOcupado()) {
        resultados.push({ org: c.organizacion_id, omitida: 'hay otro envío de correos en curso' });
        continue;
      }
      // Las facturas vencidas, la deuda más antigua primero: si hay que cortar
      // por el tope, que queden fuera las más recientes.
      const { rows: vencidas } = await pool.query(
        `SELECT TRIM(cm.folio) AS folio, cm.empresa_id, cm.id
           FROM cobro_mensual cm JOIN empresa e ON e.id = cm.empresa_id
          WHERE cm.organizacion_id = $1 AND cm.estado = 'PENDIENTE_PAGO' AND cm.es_prueba IS NOT TRUE
            AND NULLIF(TRIM(cm.folio), '') IS NOT NULL
            AND cm.fecha_vencimiento < (now() AT TIME ZONE 'America/Santiago')::date
            AND e.es_principal IS NOT TRUE
            -- Prometió pagar y la fecha no llega: se espera (05-12-2026).
            AND NOT EXISTS (SELECT 1 FROM cobro_gestion g WHERE g.tipo = 'promesa' AND g.promesa_estado = 'pendiente'
                             AND g.promesa_fecha >= (now() AT TIME ZONE 'America/Santiago')::date
                             AND (g.cobro_id = cm.id OR (g.cobro_id IS NULL AND g.empresa_id = cm.empresa_id)))
          ORDER BY cm.fecha_vencimiento ASC
          LIMIT $2`, [c.organizacion_id, TOPE_AUTOMATICO]);
      const usuario = { organizacionId: c.organizacion_id, usuarioId: null, nombre: 'Recordatorio programado' };
      let texto;
      if (!vencidas.length) {
        texto = 'Sin facturas vencidas: no se envió nada.';
      } else {
        // El seguimiento (cobro_gestion) lo anota enviarRecordatoriosPago por
        // cada correo que SALIÓ (23-11-2026); anotarlo acá lo duplicaba y
        // contaba también los que fallaron.
        const r = await enviarRecordatoriosPago({ folios: vencidas.map((v) => v.folio), usuario });
        texto = `${r?.enviados ?? 0} de ${vencidas.length} recordatorio(s) de facturas vencidas enviados.`;
      }
      await pool.query(
        `UPDATE cobranza_config SET ultimo_envio = $2::date, ultimo_resultado = $3 WHERE organizacion_id = $1`,
        [c.organizacion_id, hoy, texto]);
      try {
        await registrarComo({ nombre: 'Sistema (automático)', organizacionId: c.organizacion_id })({
          modulo: 'cobros', accion: 'recordatorios_programados',
          descripcion: `Recordatorio programado del día ${Number(hoy.slice(8, 10))}: ${texto}`,
          detalle: { folios: vencidas.map((v) => v.folio) },
        });
      } catch { /* el envío ya se hizo */ }
      resultados.push({ org: c.organizacion_id, enviados: vencidas.length });
    }
    return { resultados };
  } catch (e) {
    console.error('⚠️  Recordatorios programados:', e.message);
    return { error: e.message };
  } finally {
    corriendo = false;
  }
}

let tarea = null;
export function iniciarRecordatoriosProgramados() {
  if (tarea) return;
  iniciarReglasCorreo();
  tarea = cron.schedule(HORARIO, () => { pasadaRecordatorios(); }, { timezone: 'America/Santiago' });
  console.log('📨 Recordatorios de pago programados: se revisan a las 10:00 (solo organizaciones que los activaron).');
}
