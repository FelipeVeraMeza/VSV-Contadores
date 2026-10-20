// ============================================================================
// EL CICLO DIARIO DE LAS DECLARACIONES · 20-10-2026
// ----------------------------------------------------------------------------
// Una pasada cada mañana (07:00 hora de Chile, ver config/zonaHoraria.js) que
// hace lo que hoy depende de que alguien se acuerde:
//
//   1. Genera las declaraciones F29 y las planillas Previred del mes que toca,
//      para cada organización. Es idempotente: si ya existen, no hace nada.
//   2. Marca VENCIDO el F29 guardado o notificado con impuesto a pagar cuya
//      fecha ya pasó sin pago, y VENCIDA la planilla de Previred cargada o
//      notificada en la misma situación. Avisa al responsable.
//   3. Recuerda al responsable lo que vence en dos días y sigue abierto.
//
// Corre sin sesión: los cambios quedan en el historial a nombre de «Sistema».
// Cada organización por separado, y cada declaración con sus propias reglas:
// nada de lo que pasa en una toca a otra.
// ============================================================================
import cron from 'node-cron';
import { pool } from '../database/db.js';
import { notificar } from './notificaciones.js';
import { periodoQueToca, nombrePeriodo } from '../lib/declaraciones.js';
import { generarPeriodoF29, aplicarEstadoF29 } from '../controllers/iva.controllers.js';
import { generarPeriodoPrevired, aplicarEstadoPrevired } from '../controllers/previred.controllers.js';

const hoyChile = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
const sumarDias = (iso, n) => {
    const d = new Date(`${iso}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
};

let corriendo = false;

export const pasadaDiaria = async () => {
    if (corriendo) return;
    corriendo = true;
    const resumen = { f29Creadas: 0, previredCreadas: 0, f29Vencidas: 0, previredVencidas: 0, recordatorios: 0 };
    try {
        const periodo = periodoQueToca();
        const hoy = hoyChile();

        // 1 · Generar el mes, organización por organización.
        const { rows: orgs } = await pool.query(`SELECT id FROM organizacion`);
        for (const o of orgs) {
            try { resumen.f29Creadas += await generarPeriodoF29({ organizacionId: o.id, periodo }); }
            catch (e) { console.error(`⚠️ [CICLO] F29 de la organización ${o.id}: ${e.message}`); }
            try { resumen.previredCreadas += await generarPeriodoPrevired({ organizacionId: o.id, periodo }); }
            catch (e) { console.error(`⚠️ [CICLO] Previred de la organización ${o.id}: ${e.message}`); }
        }

        // 2 · Vencidos.
        const { rows: f29v } = await pool.query(
            `SELECT d.*, e.razon_social FROM f29_declaracion d JOIN empresa e ON e.id = d.empresa_id
              WHERE d.vigente AND d.estado IN ('guardado', 'notificado') AND d.total_pagar > 0
                AND d.vencimiento < $1::date`, [hoy]);
        for (const d of f29v) {
            try {
                await aplicarEstadoF29(d, 'vencido', null, { origenCambio: 'sistema', saltarReglas: true, motivo: 'Pasó la fecha de vencimiento sin pago registrado.' });
                resumen.f29Vencidas++;
                if (d.responsable_id) {
                    await notificar({
                        para: d.responsable_id, tipo: 'f29_vencido', prioridad: 'alta', organizacionId: d.organizacion_id,
                        titulo: `F29 vencido: ${d.razon_social}`,
                        descripcion: `El F29 de ${nombrePeriodo(String(d.periodo instanceof Date ? d.periodo.toISOString() : d.periodo).slice(0, 7))} venció sin pago registrado.`,
                        entidad: 'f29', entidadId: d.id,
                    });
                }
            } catch (e) { console.error(`⚠️ [CICLO] No se pudo marcar vencido el F29 ${d.id}: ${e.message}`); }
        }
        const { rows: prv } = await pool.query(
            `SELECT p.*, e.razon_social FROM previred_planilla p JOIN empresa e ON e.id = p.empresa_id
              WHERE p.estado IN ('cargada', 'notificada') AND p.total_pagar > 0 AND p.vencimiento < $1::date`, [hoy]);
        for (const p of prv) {
            try {
                await aplicarEstadoPrevired(p, 'vencida', null, { origenCambio: 'sistema', saltarReglas: true, motivo: 'Pasó la fecha de pago sin pago registrado.' });
                resumen.previredVencidas++;
                if (p.responsable_id) {
                    await notificar({
                        para: p.responsable_id, tipo: 'previred_vencida', prioridad: 'alta', organizacionId: p.organizacion_id,
                        titulo: `Previred vencida: ${p.razon_social}`,
                        descripcion: 'La planilla venció sin pago registrado. Evalúa declararla sin pago (DNP).',
                        entidad: 'previred', entidadId: p.id,
                    });
                }
            } catch (e) { console.error(`⚠️ [CICLO] No se pudo marcar vencida la planilla ${p.id}: ${e.message}`); }
        }

        // 3 · Lo que vence en dos días y sigue abierto.
        const en2 = sumarDias(hoy, 2);
        const { rows: porVencer } = await pool.query(
            `SELECT 'f29' AS modulo, d.id, d.organizacion_id, d.responsable_id, e.razon_social, d.estado
               FROM f29_declaracion d JOIN empresa e ON e.id = d.empresa_id
              WHERE d.vigente AND d.vencimiento = $1::date
                AND d.estado IN ('pendiente', 'datos_listos', 'guardado', 'notificado') AND d.responsable_id IS NOT NULL
             UNION ALL
             SELECT 'previred', p.id, p.organizacion_id, p.responsable_id, e.razon_social, p.estado
               FROM previred_planilla p JOIN empresa e ON e.id = p.empresa_id
              WHERE p.vencimiento = $1::date
                AND p.estado IN ('pendiente', 'datos_listos', 'validada', 'cargada', 'notificada') AND p.responsable_id IS NOT NULL`,
            [en2]);
        for (const r of porVencer) {
            await notificar({
                para: r.responsable_id, tipo: `${r.modulo}_por_vencer`, prioridad: 'media', organizacionId: r.organizacion_id,
                titulo: `${r.modulo === 'f29' ? 'F29' : 'Previred'} vence en 2 días: ${r.razon_social}`,
                descripcion: `Sigue en «${r.estado.replace('_', ' ')}».`,
                entidad: r.modulo, entidadId: r.id,
            });
            resumen.recordatorios++;
        }

        const algo = Object.values(resumen).some(v => v > 0);
        if (algo) console.log(`🗓️  [CICLO] Declaraciones: ${JSON.stringify(resumen)}`);
    } catch (e) {
        // Sin las tablas (migración pendiente) el ciclo no hace nada y lo dice una vez.
        console.error(`⚠️ [CICLO] La pasada diaria de declaraciones falló: ${e.message}`);
    } finally {
        corriendo = false;
    }
    return resumen;
};

let iniciado = false;
export function iniciarCicloDeclaraciones() {
    if (iniciado) return;
    iniciado = true;
    // Una pasada al arrancar (con un minuto de gracia para que el resto del
    // servidor termine de levantar) y después cada mañana.
    setTimeout(() => { pasadaDiaria(); }, 60_000);
    cron.schedule('0 7 * * *', () => { pasadaDiaria(); }, { timezone: 'America/Santiago' });
}
