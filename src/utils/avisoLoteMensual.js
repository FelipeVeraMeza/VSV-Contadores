// ============================================================================
// AVISO: HOY TOCA EMITIR EL LOTE DEL MES · 30-11-2026
// ----------------------------------------------------------------------------
// Tarea «COBRANZA · Emitir el lote del mes en fecha fija». Pedía que el lote
// mensual saliera solo, en vez de depender de que alguien apriete el botón.
//
// LA DECISIÓN (Claude, por delegación de Felipe): el lote NO se emite solo.
// Cada mes se carga y revisa la planilla de precios antes de facturar (la de
// noviembre pasó de 74,7 % a 100 % de cobertura y hay precios que cambian mes a
// mes). Un lote automático mandaría al SII montos sin revisar, y eso solo se
// deshace con notas de crédito.
//
// LO QUE SÍ HACE: el día 28 de cada mes a las 09:00 (Chile) le avisa a cada
// administrador de la organización —campana, prioridad alta— que hoy toca
// emitir, con cuántos cobros quedan por emitir. Así deja de depender de la
// memoria de alguien, y la emisión sigue con la misma revisión de siempre.
// Una vez por mes y por persona: si el servidor se reinicia, no repite.
// ============================================================================
import cron from 'node-cron';
import { pool } from '../database/db.js';
import { notificar } from './notificaciones.js';
import { cobrosSinCrear } from '../services/cobrosPorPlan.js';

export const HORARIO = '0 9 28 * *';
export const TIPO = 'lote_mensual';

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto',
    'septiembre', 'octubre', 'noviembre', 'diciembre'];

/** El texto del aviso para el mes de servicio 'AAAA-MM' y la cantidad por emitir. */
export const textoAviso = (periodo, porEmitir, sinCrear = 0) => ({
    titulo: `Hoy toca emitir el lote de ${MESES[Number(periodo.slice(5, 7)) - 1]}`,
    // Con el mes sin preparar decía «no quedan cobros por emitir» el mismo día
    // en que faltaban todos (22-12-2026).
    descripcion: sinCrear > 0
        ? `Falta preparar ${sinCrear} cobro(s) del servicio de ${MESES[Number(periodo.slice(5, 7)) - 1]} ${periodo.slice(0, 4)}. `
          + 'Entra a Facturación → Cobranza, prepara la facturación mensual, revisa los precios y emite.'
        : porEmitir > 0
        ? `Quedan ${porEmitir} cobro(s) por emitir del servicio de ${MESES[Number(periodo.slice(5, 7)) - 1]} ${periodo.slice(0, 4)}. `
          + 'Revisa la planilla de precios y emite desde Facturación → Cobranza.'
        : `No quedan cobros por emitir del servicio de ${MESES[Number(periodo.slice(5, 7)) - 1]}: revisa que el lote esté completo.`,
});

/** Mes de servicio que se factura hoy (el mes en curso, en hora de Chile). */
export const periodoDeHoy = (ahora = new Date()) => new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Santiago', year: 'numeric', month: '2-digit',
}).format(ahora).slice(0, 7);

let corriendo = false;

/** Una pasada. Nunca lanza. Dependencias cambiables para la prueba. */
export async function pasadaAvisoLote({
    db = pool, avisar = notificar, ahora = () => new Date(), contarSinCrear = cobrosSinCrear,
} = {}) {
    if (corriendo) return { omitida: 'ya hay una pasada en curso' };
    corriendo = true;
    const periodo = periodoDeHoy(ahora());
    let avisados = 0;
    try {
        // Cada organización con cobranza, y cuántos cobros del mes faltan por emitir.
        const { rows: orgs } = await db.query(
            `SELECT organizacion_id,
                    COUNT(*) FILTER (WHERE estado = 'POR_EMITIR')::int AS por_emitir
               FROM cobro_mensual
              WHERE organizacion_id IS NOT NULL AND periodo = ($1 || '-01')::date AND es_prueba IS NOT TRUE
              GROUP BY organizacion_id`, [periodo]);
        for (const o of orgs) {
            const { rows: admins } = await db.query(
                `SELECT u.id FROM usuario u
                  WHERE u.organizacion_id = $1 AND u.activo AND u.rol::text = 'Administrador'
                    AND NOT EXISTS (SELECT 1 FROM notificacion n
                                     WHERE n.usuario_id = u.id AND n.tipo = $2
                                       AND n.entidad_id IS NOT DISTINCT FROM NULL AND n.titulo LIKE $3)`,
                [o.organizacion_id, TIPO, `%${MESES[Number(periodo.slice(5, 7)) - 1]}%`]);
            const falta = await contarSinCrear(db, { organizacionId: o.organizacion_id, mes: `'${periodo}-01'::date` })
                .catch((e) => { console.error('⚠️  Aviso del lote, cobros sin crear:', e.message); return { n: 0 }; });
            const { titulo, descripcion } = textoAviso(periodo, o.por_emitir, falta.n);
            for (const a of admins) {
                await avisar({ para: a.id, tipo: TIPO, prioridad: 'alta', organizacionId: o.organizacion_id,
                    titulo, descripcion, entidad: 'cobro_mensual' });
                avisados++;
            }
        }
        return { periodo, organizaciones: orgs.length, avisados };
    } catch (e) {
        console.error('⚠️  Aviso del lote mensual:', e.message);
        return { error: e.message };
    } finally {
        corriendo = false;
    }
}

let tarea = null;
/** Se llama una vez desde el arranque del servidor. */
export function iniciarAvisoLoteMensual() {
    if (tarea) return;
    tarea = cron.schedule(HORARIO, () => { pasadaAvisoLote(); }, { timezone: 'America/Santiago' });
    console.log('🧾 Aviso del lote mensual: el día 28 a las 09:00 (no emite, avisa).');
}
