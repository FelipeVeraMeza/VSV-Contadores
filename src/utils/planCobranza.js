// ============================================================================
// LO QUE COBRANZA HACE SOLA, UNA VEZ AL DÍA · 21-12-2026
// ----------------------------------------------------------------------------
// De lunes a viernes a las 9:30 (Chile), nunca en feriado. TODO nace apagado y
// se enciende en Cobranza → Control:
//   · secuencia: el recordatorio por correo los días elegidos respecto del
//     vencimiento. Pasa por el mismo envío de siempre, así que respeta el tope,
//     las promesas, las disputas y los acuerdos.
//   · llamada: una tarea «llamar» por cliente con muchos días de atraso.
//   · reporte: los lunes, el resumen a los administradores (aviso interno).
// Siempre, si está la migración: avisa cuando un cliente suspendido ya pagó.
// Nunca manda WhatsApp solo.
// ============================================================================
import cron from 'node-cron';
import { pool } from '../database/db.js';
import { hoyChile } from '../lib/hoyChile.js';
import * as P from '../services/cobranza/plan.js';
import { notificarA } from './notificaciones.js';
import { registrarComo } from './bitacora.js';

export const HORARIO = '30 9 * * 1-5';
const pesos = (n) => `$${Math.round(Number(n) || 0).toLocaleString('es-CL')}`;
let corriendo = false;

const administradores = async (org) => (await pool.query(
  `SELECT id FROM usuario WHERE organizacion_id = $1 AND activo AND rol::text = 'Administrador' AND solo_cobranza IS NOT TRUE`, [org])).rows.map((r) => r.id);

/** Una pasada. Nunca lanza. Las dependencias se cambian en las pruebas. */
export async function pasadaPlanCobranza({ hoy = hoyChile(), avisar = notificarA, enviar = null, ocupado = null } = {}) {
  if (corriendo) return { omitida: 'ya hay una en curso' };
  corriendo = true;
  const r = { secuencia: 0, llamadas: 0, reportes: 0, reactivar: 0 };
  try {
    if (!await P.hayPlan()) return { omitida: 'falta la migración' };
    if ((await P.feriadosDe(Number(hoy.slice(0, 4)))).has(hoy)) return { omitida: 'feriado' };
    const { rows: orgs } = await pool.query(`SELECT o.id, to_char(c.ultimo_reporte, 'YYYY-MM-DD') AS ultimo_reporte FROM organizacion o JOIN cobranza_config c ON c.organizacion_id = o.id`);
    for (const { id: org, ultimo_reporte: ultimoReporte } of orgs) {
      const plan = await P.leerPlan(org);
      const bitacora = registrarComo({ nombre: 'Sistema (automático)', organizacionId: org });

      if (plan.secuencia.activa) {
        const tocan = await P.tocaHoyLaSecuencia(org, plan.secuencia.dias, hoy);
        const estaOcupado = ocupado || (await import('../controllers/dte.controllers.js')).correoOcupado;
        if (tocan.length && !estaOcupado()) {
          const mandar = enviar || (await import('../components/facturacion/scripts/revisar para envios/recordatorio_pago.mjs')).enviarRecordatoriosPago;
          const s = await mandar({ folios: tocan.map((t) => t.folio), usuario: { organizacionId: org, usuarioId: null, nombre: 'Secuencia de cobranza' } });
          r.secuencia += s?.enviados ?? 0;
          await bitacora({ modulo: 'cobranza', accion: 'secuencia', descripcion: `Automático · secuencia de cobranza: ${s?.enviados ?? 0} de ${tocan.length} recordatorios enviados`, detalle: { folios: tocan.map((t) => `${t.folio}:${t.paso}`) } }).catch(() => {});
        }
      }

      if (plan.llamada.activa) {
        const { items } = await P.cobranzaDeHoy(org, null);
        for (const x of items.filter((i) => i.tipo === 'llamar')) {
          // Una tarea abierta por cliente: no se acumulan.
          const { rowCount } = await pool.query(
            `INSERT INTO tarea (organizacion_id, empresa_id, titulo, descripcion, tipo, prioridad, estado, responsable_id, vence_at, origen, visibilidad)
             SELECT $1, $2, $3, $4, 'llamada', 'alta', 'pendiente', $5, now() + interval '1 day', 'manual', 'proyecto'
              WHERE NOT EXISTS (SELECT 1 FROM tarea t WHERE t.empresa_id = $2 AND t.tipo = 'llamada' AND t.titulo LIKE 'Cobranza · llamar%' AND t.estado NOT IN ('completada', 'cancelada'))`,
            [org, x.empresaId, `Cobranza · llamar a ${x.razonSocial}`.slice(0, 200), `Debe ${pesos(x.falta)} (factura ${x.facturas.map((f) => f.folio).join(', ')}) y lleva ${x.atraso} días de atraso. Al terminar, anota en su ficha de cobranza qué dijo.`, x.responsableId]);
          r.llamadas += rowCount;
        }
      }

      // Suspendido que ya pagó: se avisa una vez.
      const { rows: listos } = await pool.query(
        `UPDATE cobranza_caso k SET avisado_at = now() FROM empresa e
          WHERE e.id = k.empresa_id AND k.organizacion_id = $1 AND k.tipo = 'suspension' AND k.estado = 'aprobado' AND k.avisado_at IS NULL
            AND NOT EXISTS (SELECT 1 FROM cobro_mensual c WHERE c.empresa_id = k.empresa_id AND c.estado = 'PENDIENTE_PAGO' AND c.fecha_vencimiento < $2::date)
          RETURNING k.empresa_id, e.razon_social`, [org, hoy]);
      const jefes = listos.length || plan.reporteSemanal ? await administradores(org) : [];
      for (const x of listos) {
        await avisar(jefes, { tipo: 'cobranza', organizacionId: org, entidad: 'empresa', entidadId: x.empresa_id, prioridad: 'alta', titulo: `${x.razon_social} ya pagó: reactiva su servicio`, descripcion: 'Estaba suspendido por deuda. Ciérralo en Cobranza → Hoy cuando lo reactives.' });
        r.reactivar += 1;
      }

      const lunes = new Date(`${hoy}T12:00:00Z`).getUTCDay() === 1;
      if (plan.reporteSemanal && lunes && ultimoReporte !== hoy) {
        const c = await P.controlDeCobranza(org);
        const { rows: [v] } = await pool.query(`SELECT count(*)::int AS n, count(DISTINCT empresa_id)::int AS clientes FROM cobro_mensual WHERE organizacion_id = $1 AND estado = 'PENDIENTE_PAGO' AND es_prueba IS NOT TRUE AND fecha_vencimiento < $2::date`, [org, hoy]);
        const { items } = await P.cobranzaDeHoy(org, null);
        const top = [...new Map(items.filter((i) => i.falta > 0).map((i) => [i.empresaId, i])).values()].sort((a, b) => b.falta - a.falta).slice(0, 3);
        await avisar(jefes, { tipo: 'cobranza', organizacionId: org, prioridad: 'media', titulo: `Cobranza de la semana: ${c.meta.pct ?? 0} % cobrado (meta ${c.meta.objetivo} %)`,
          descripcion: `Entró ${pesos(c.meta.cobrado)} de ${pesos(c.meta.porCobrar)}. Hay ${v.n} facturas vencidas de ${v.clientes} clientes.${top.length ? ` Los que más deben: ${top.map((t) => `${t.razonSocial} ${pesos(t.falta)}`).join(', ')}.` : ''}` });
        await pool.query('UPDATE cobranza_config SET ultimo_reporte = $2::date WHERE organizacion_id = $1', [org, hoy]);
        r.reportes += 1;
      }
    }
    return r;
  } catch (e) {
    console.error('⚠️  Plan de cobranza:', e.message);
    return { error: e.message };
  } finally { corriendo = false; }
}

let tarea = null;
export function iniciarPlanCobranza() {
  if (tarea) return;
  tarea = cron.schedule(HORARIO, () => { pasadaPlanCobranza(); }, { timezone: 'America/Santiago' });
  console.log('📋 Plan de cobranza: se revisa de lunes a viernes a las 9:30 (lo automático, solo si está encendido).');
}
