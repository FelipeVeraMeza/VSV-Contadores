// ============================================================================
// CARGO A LAS TARJETAS INSCRITAS, SOLO · 09-12-2026
// ----------------------------------------------------------------------------
// Todos los días a las 09:00 (hora de Chile) corre services/flow/cargoTarjeta.js
// · corridaDelDia. La regla decide qué corresponde cada día: el 3 la tanda del
// mes, el 5 los reintentos, otros días las facturas que salieron atrasadas.
// A las 12:00 y 15:00 se vuelve a intentar SOLO si la de la mañana falló (Flow
// o el banco sin leer): la tabla cargo_corrida no deja correr dos veces un día.
//
// APAGADO salvo FLOW_CARGO_AUTOMATICO=1. Con FLOW_CARGO_MODO_PRUEBA (encendido
// salvo que valga 0) solo cobra a la empresa propia.
// ============================================================================
import cron from 'node-cron';
import { corridaDelDia, cargoEncendido, modoPrueba } from '../services/flow/cargoTarjeta.js';
import { flowConfigurado } from '../services/flow/flowApi.js';
import { organizacionDelSistema } from './credencialesFacturacion.js';
import { administradores } from '../services/bancos/avisos.js';
import { notificarA } from './notificaciones.js';
import { registrarComo } from './bitacora.js';

export const HORARIO = '0 9,12,15 * * *';

export async function pasadaCargo() {
    try {
        const organizacionId = process.env.FLOW_ORGANIZACION_ID || await organizacionDelSistema();
        const avisar = async ({ prioridad, titulo, descripcion }) => {
            try {
                await notificarA(await administradores(organizacionId), { tipo: 'cargo_tarjeta', organizacionId, prioridad, titulo, descripcion });
            } catch (e) { console.warn('⚠️  Cargo a tarjetas: no se pudo avisar:', e.message); }
        };
        const r = await corridaDelDia({ organizacionId, avisar });
        if (r.omitida) return r;
        console.log(`💳 Cargo a tarjetas ${r.dia || ''}: ${r.cobrados?.length || 0} cobrado(s), ${r.rechazados?.length || 0} rechazado(s)${r.fallida ? ` · no corrió: ${r.fallida}` : ''}.`);
        await registrarComo({ nombre: 'Sistema (automático)', organizacionId })({
            modulo: 'cobros', accion: 'cargo_tarjeta_corrida', resultado: r.fallida || r.error ? 'error' : 'ok',
            descripcion: r.fallida ? `Cargo a tarjetas no corrió: ${r.fallida}`
                : `Cargo a tarjetas: ${r.cobrados.length} cobrado(s), ${r.rechazados.length} rechazado(s), ${r.revisar.length} para revisar.`,
            detalle: r,
        }).catch(() => {});
        return r;
    } catch (e) {
        console.error('⚠️  Cargo a tarjetas:', e.message);
        return { error: e.message };
    }
}

let tarea = null;

/** Se llama una vez desde el arranque del servidor. */
export function iniciarCargoTarjeta() {
    if (tarea) return;
    if (!cargoEncendido() || !flowConfigurado()) {
        console.log('💳 Cargo a tarjetas inscritas: apagado (FLOW_CARGO_AUTOMATICO=1 lo prende).');
        return;
    }
    tarea = cron.schedule(HORARIO, () => { pasadaCargo(); }, { timezone: 'America/Santiago' });
    console.log(`💳 Cargo a tarjetas inscritas: todos los días 09:00 (reintento 12:00 y 15:00 si falla)${modoPrueba() ? ' · MODO PRUEBA: solo la empresa propia' : ''}.`);
}

export function detenerCargoTarjeta() {
    tarea?.stop?.(); tarea = null;
}
