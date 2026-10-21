// OFICINA VIRTUAL · AVISO DE RENOVACIÓN · 21-10-2026
// ----------------------------------------------------------------------------
// «La cobranza anual: el próximo año, 2 meses antes, me gustaría recordarle la
// oficina virtual para que renueve» (Felipe, 21-10-2026).
//
// POR QUÉ IMPORTA: el contrato NO se renueva solo (cláusula 7ª: hace falta un
// acuerdo escrito y el pago del nuevo período), pero el plan es anual y el
// Cobro del Mes lo vuelve a incluir a los 12 meses. Sin este aviso, lo primero
// que sabría el cliente es que le llegó una factura que no pidió.
//
// LO QUE HACE (lo llama el barrido de cada 10 minutos, una vez por aviso):
//   · 60 días antes del último día: correo al cliente, tarea para Matías
//     («preparar la renovación») y aviso en la campana.
//   · 15 días antes: un segundo correo, más corto, y el aviso en la campana.
// Cada aviso queda en el historial del expediente, y por eso no se repite.
// Las solicitudes de prueba no reciben avisos.
// ============================================================================
import { pool } from '../../database/db.js';
import { hoyChile, sumarDias, instanteChile } from '../../lib/hoyChile.js';
import { fechaCorta } from '../../lib/ovSolicitud.js';
import { enTransaccion, anotar, dia, esPrueba } from './solicitudes.js';
import { crearTarea, avisarEquipo } from './avisos.js';
import * as correos from './correos.js';

// [días antes del último día, si lleva tarea]
export const AVISOS_RENOVACION = [[60, true], [15, false]];
export const marcaAviso = (dias) => `Aviso de renovación enviado (${dias} días antes)`;

/**
 * Qué aviso le toca hoy a un contrato que vence `fin`, o null. Si quedó atrás
 * el de 60 (el contrato entró al sistema tarde), va solo el más cercano: nunca
 * dos el mismo día.
 */
export function avisoQueToca(fin, hoy, enviados = []) {
  if (!fin || hoy > fin) return null;
  const pendientes = AVISOS_RENOVACION.filter(([d]) => hoy >= sumarDias(fin, -d) && !enviados.includes(d));
  if (!pendientes.length) return null;
  return pendientes.reduce((a, b) => (b[0] < a[0] ? b : a));   // el de menos días
}

export async function avisosDeRenovacion({ hoy = hoyChile(), envio = null } = {}) {
  // Solo contratos firmados y entregados, que vencen dentro de los próximos 60 días.
  const { rows } = await pool.query(
    `SELECT s.*, ARRAY(SELECT e.detalle FROM ov_evento e WHERE e.solicitud_id = s.id AND e.detalle LIKE 'Aviso de renovación enviado%') AS avisos
       FROM ov_solicitud s
      WHERE s.estado = 'entregada' AND s.fin_vigencia IS NOT NULL
        AND s.fin_vigencia >= $1::date AND s.fin_vigencia <= ($1::date + 60)`, [hoy]);
  const enviados = [];
  for (const s of rows) {
    if (esPrueba(s)) continue;
    const fin = dia(s.fin_vigencia);
    const hechos = AVISOS_RENOVACION.map(([d]) => d).filter((d) => (s.avisos || []).includes(marcaAviso(d)));
    const toca = avisoQueToca(fin, hoy, hechos);
    if (!toca) continue;
    const [dias, conTarea] = toca;
    try {
      await correos.correoRenovacion(s, { fin, dias }, envio || undefined);
      await enTransaccion(async (c) => {
        await anotar(c, s, marcaAviso(dias));
        if (conTarea) {
          await crearTarea(c, {
            organizacionId: s.organizacion_id, empresaId: s.empresa_id, personaId: s.persona_id, prioridad: 'alta',
            venceAt: instanteChile(sumarDias(fin, -30), 18),
            titulo: `Renovación de la oficina virtual ${s.codigo}: vence el ${fechaCorta(fin)}`,
            descripcion: [
              `El contrato de ${s.razon_social} vence el ${fechaCorta(fin)} y NO se renueva solo (cláusula 7ª).`,
              'Al cliente ya le llegó el aviso por correo.',
              '1. Confirma con el cliente si renueva.',
              '2. Si renueva: nuevo contrato o anexo con las fechas del nuevo período, y el pago antes del vencimiento.',
              '3. Si no renueva: que el Cobro del Mes NO le facture el año siguiente (sácalo de la cartera o cambia su plan).',
            ].join('\n'),
          });
        }
      });
      await avisarEquipo(s.organizacion_id, {
        titulo: `Oficina virtual ${s.codigo}: vence en ${dias} días`, descripcion: `${s.razon_social} · último día ${fechaCorta(fin)}. Se le avisó por correo.`,
        solicitudId: s.id, prioridad: dias <= 15 ? 'alta' : 'media',
      });
      enviados.push({ codigo: s.codigo, dias });
    } catch (e) {
      // Sin la marca en el historial: el próximo barrido lo vuelve a intentar.
      console.warn(`⚠️ [OV] ${s.codigo}: no salió el aviso de renovación:`, e.message);
    }
  }
  return { revisados: rows.length, enviados };
}
