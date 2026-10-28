// ¿YA SE LE EMITIÓ ESTE MES? · 27-10-2026
// Antes de emitir a mano: si la empresa ya tiene una factura con folio para el
// mismo mes de servicio, se pregunta. No bloquea —a veces corresponde una
// segunda (un servicio puntual además del honorario)—, pero se decide antes de
// que el documento exista en el SII, que después solo se anula con nota.
import { posibleDuplicadoApi } from '@/services/cobrosService';
import { textoMes } from '@/lib/vencimiento';

const ES_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** true = seguir con la emisión. Si la consulta falla, no estorba: sigue. */
export const confirmarSiYaEmitida = async (sessionId, empresaId, periodo) => {
  if (!sessionId || !ES_UUID.test(String(empresaId || '')) || !periodo) return true;
  try {
    const r = await posibleDuplicadoApi(sessionId, empresaId, String(periodo).slice(0, 7));
    const d = await r.json();
    const ya = d?.existentes || [];
    if (!ya.length) return true;
    const lista = ya.map((x) => `· folio ${x.folio} por $${Math.round(x.monto).toLocaleString('es-CL')} neto, emitida el ${x.emitida} (${x.estado === 'PAGADA' ? 'pagada' : 'pendiente'})`).join('\n');
    return window.confirm(
      `Esta empresa YA tiene factura del servicio de ${textoMes(periodo)}:\n${lista}\n\n`
      + '¿Emitir otra de todos modos? (Aceptar = sí, es otra factura distinta)');
  } catch {
    return true;
  }
};
