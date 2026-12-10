// ============================================================================
// OPERACIÓN RENTA · INSISTIR CON EL FORMULARIO, SOLO · 10-12-2026
// ----------------------------------------------------------------------------
// Pedido de Felipe: «si no completa el link de formulario en 1 semana hay que
// insistir». Todos los días a las 10:00 (hora de Chile) corre
// services/renta/servicio.js · insistirFormularios: a quien recibió el correo
// de bienvenida, tiene la renta contratada y no ha enviado el formulario, un
// correo cada 7 días, como mucho 3, como mucho 30 por día (cupo de Resend).
//
// APAGADO salvo RENTA_INSISTIR_AUTOMATICO=1.
// ============================================================================
import cron from 'node-cron';
import { insistirFormularios } from '../services/renta/servicio.js';
import { registrarComo } from './bitacora.js';
import { organizacionDelSistema } from './credencialesFacturacion.js';

export const HORARIO = '0 10 * * *';

export const insistenciaEncendida = () => process.env.RENTA_INSISTIR_AUTOMATICO === '1';

export async function pasadaInsistencia() {
    try {
        const r = await insistirFormularios();
        if (!r.enviados.length && !r.fallidos.length) return r;
        console.log(`📨 Renta: insistencia del formulario a ${r.enviados.length} cliente(s)${r.fallidos.length ? `, ${r.fallidos.length} no salieron` : ''}.`);
        const organizacionId = await organizacionDelSistema().catch(() => null);
        await registrarComo({ nombre: 'Sistema (automático)', organizacionId })({
            modulo: 'renta', accion: 'insistencia_formulario', resultado: r.fallidos.length ? 'error' : 'ok',
            descripcion: `Insistencia del formulario de la renta: ${r.enviados.length} enviada(s)${r.fallidos.length ? `, ${r.fallidos.length} fallida(s)` : ''}.`,
            detalle: r,
        }).catch(() => {});
        return r;
    } catch (e) {
        console.error('⚠️  Renta · insistencia:', e.message);
        return { error: e.message };
    }
}

let tarea = null;

/** Se llama una vez desde el arranque del servidor. */
export function iniciarInsistenciaRenta() {
    if (tarea) return;
    if (!insistenciaEncendida()) {
        console.log('📨 Renta · insistir con el formulario: apagado (RENTA_INSISTIR_AUTOMATICO=1 lo prende).');
        return;
    }
    tarea = cron.schedule(HORARIO, () => { pasadaInsistencia(); }, { timezone: 'America/Santiago' });
    console.log('📨 Renta · insistir con el formulario: todos los días 10:00, cada 7 días, máximo 3 por cliente.');
}
