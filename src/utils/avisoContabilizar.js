// ============================================================================
// «HAY QUE CONTABILIZAR» DESPUÉS DE EXTRAER DEL SII · 10-12-2026
// ----------------------------------------------------------------------------
// Pedido por Felipe: después de extraer, a quien lanzó la extracción le sale un
// aviso flotante de que hay que contabilizar, con la lista de asientos y su
// número de cuenta, y se contabiliza ahí mismo, ventas y compras.
//
// El aviso es una NOTIFICACIÓN normal (tabla `notificacion`, sin DDL nuevo):
// queda guardada aunque la persona no esté conectada, sale en la campana y se
// empuja en vivo. La pantalla (components/ui/AvisoContabilizar.jsx) la dibuja
// flotante y la abre en el panel de revisión de Compras/Ventas.
//
//   tipo      'contabilizar_sii'
//   entidad   'contabilizar'      entidad_id = la empresa
//   descripcion empieza con «Del dd-mm-aaaa al dd-mm-aaaa»: es el período que
//               abre el panel. Se lee con PERIODO_AVISO (lo usa también la pantalla).
//
// NO CONTABILIZA NADA. Contabilizar sigue siendo una decisión del contador
// (ver «Extraer del SII ya NO contabiliza solo» en MovimientosContables.jsx).
//
// Una sola por empresa y persona: si ya había una sin leer, se marca leída y la
// nueva abarca los dos períodos. Si no, extraer tres veces la misma empresa
// dejaba tres avisos iguales.
//
// Nunca lanza: un aviso que falla no puede tumbar la extracción.
// ============================================================================
import { pool } from '../database/db.js';
import { notificar } from './notificaciones.js';

export const TIPO_AVISO_CONTABILIZAR = 'contabilizar_sii';
export const PERIODO_AVISO = /Del (\d{2})-(\d{2})-(\d{4}) al (\d{2})-(\d{2})-(\d{4})/;

const aDdMmAaaa = (iso) => iso.split('-').reverse().join('-');
const primerDia = (p) => `${p}-01`;
const ultimoDia = (p) => {
    const [a, m] = p.split('-').map(Number);
    return `${p}-${String(new Date(a, m, 0).getDate()).padStart(2, '0')}`;
};
const ES_PERIODO = /^\d{4}-\d{2}$/;
const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;

/**
 * @param {object} a
 * @param {string} a.usuarioId       quien lanzó la extracción
 * @param {string} a.empresaId
 * @param {string} a.razonSocial
 * @param {string} a.desde           'YYYY-MM'
 * @param {string} a.hasta           'YYYY-MM'
 * @param {number} a.compras         documentos nuevos
 * @param {number} a.ventas
 */
export async function avisarQueHayQueContabilizar({
    usuarioId, organizacionId = null, empresaId, razonSocial, desde, hasta, compras = 0, ventas = 0,
}) {
    try {
        const nuevos = (Number(compras) || 0) + (Number(ventas) || 0);
        if (!usuarioId || !empresaId || nuevos <= 0 || !ES_PERIODO.test(desde) || !ES_PERIODO.test(hasta)) return;
        let d = primerDia(desde <= hasta ? desde : hasta);
        let h = ultimoDia(desde <= hasta ? hasta : desde);

        const { rows: previos } = await pool.query(
            `SELECT id, descripcion FROM notificacion
              WHERE usuario_id = $1 AND tipo = $2 AND entidad_id = $3 AND leida_at IS NULL`,
            [usuarioId, TIPO_AVISO_CONTABILIZAR, empresaId]);
        for (const p of previos) {
            const m = PERIODO_AVISO.exec(p.descripcion || '');
            if (!m) continue;
            const pd = `${m[3]}-${m[2]}-${m[1]}`;
            const ph = `${m[6]}-${m[5]}-${m[4]}`;
            if (pd < d) d = pd;
            if (ph > h) h = ph;
        }
        if (previos.length) {
            await pool.query(`UPDATE notificacion SET leida_at = now() WHERE id = ANY($1::uuid[])`, [previos.map(p => p.id)]);
        }

        await notificar({
            // Sin `actor`: `notificar` descarta los avisos a uno mismo, y este es
            // justamente para quien hizo la extracción.
            para: usuarioId,
            organizacionId,
            tipo: TIPO_AVISO_CONTABILIZAR,
            titulo: `Hay que contabilizar ${razonSocial || 'la empresa'}`.slice(0, 200),
            descripcion: `Del ${aDdMmAaaa(d)} al ${aDdMmAaaa(h)} · se extrajeron del SII `
                + `${plural(Number(compras) || 0, 'compra', 'compras')} y ${plural(Number(ventas) || 0, 'venta', 'ventas')}. `
                + 'Revisa las cuentas y contabiliza.',
            entidad: 'contabilizar',
            entidadId: empresaId,
            prioridad: 'alta',
        });
    } catch (e) {
        console.warn('⚠️ No se pudo dejar el aviso de contabilizar:', e.message);
    }
}
