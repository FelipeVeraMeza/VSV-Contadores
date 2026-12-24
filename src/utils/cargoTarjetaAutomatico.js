// ============================================================================
// CARGO A LAS TARJETAS GUARDADAS · 09-12-2026
// ----------------------------------------------------------------------------
// Todos los días a las 09:00 (hora de Chile) corre services/flow/cargoTarjeta.js
// · corridaDelDia. Cobra SOLO lo que una persona pidió 1 o 2 días antes, y los
// reintentos de esos pedidos (regla del 23-12-2026). Sin pedidos no cobra nada.
// A las 12:00 y 15:00 se vuelve a intentar SOLO si la de la mañana falló (Flow
// o el banco sin leer): la tabla cargo_corrida no deja correr dos veces un día.
//
// Cada hora, a y media, se mira si la pasada corrió. Si no corrió y había cobros
// pedidos para hoy, avisa a los administradores una vez (punto 90).
//
// APAGADO salvo FLOW_CARGO_AUTOMATICO=1. Con FLOW_CARGO_MODO_PRUEBA (encendido
// salvo que valga 0) solo cobra a la empresa propia.
// ============================================================================
import cron from 'node-cron';
import { corridaDelDia, vigilarPasada, cargoEncendido, modoPrueba } from '../services/flow/cargoTarjeta.js';
import { flowConfigurado } from '../services/flow/flowApi.js';
import { organizacionDelSistema } from './credencialesFacturacion.js';
import { administradores } from '../services/bancos/avisos.js';
import { notificarA } from './notificaciones.js';
import { registrarComo } from './bitacora.js';

export const HORARIO = '0 9,12,15 * * *';
export const HORARIO_VIGILANCIA = '30 9-20 * * *';

const organizacion = async () => process.env.FLOW_ORGANIZACION_ID || await organizacionDelSistema();
const avisarA = (organizacionId) => async ({ prioridad, titulo, descripcion }) => {
    try {
        await notificarA(await administradores(organizacionId), { tipo: 'cargo_tarjeta', organizacionId, prioridad, titulo, descripcion });
    } catch (e) { console.warn('⚠️  Cargo a tarjetas: no se pudo avisar:', e.message); }
};

export async function pasadaCargo() {
    try {
        const organizacionId = await organizacion();
        const r = await corridaDelDia({ organizacionId, avisar: avisarA(organizacionId) });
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

const horaChile = () => new Date().toLocaleTimeString('en-GB', { timeZone: 'America/Santiago', hour: '2-digit', minute: '2-digit' });

/** ¿Salió la pasada de hoy? Nunca lanza. */
export async function pasadaVigilancia({ hora = horaChile() } = {}) {
    try {
        const organizacionId = await organizacion();
        const r = await vigilarPasada({ organizacionId, hora, avisar: avisarA(organizacionId) });
        if (r.avisado) console.warn(`⚠️  Cargo a tarjetas: ${r.pedidos} cobro(s) pedido(s) no salieron: ${r.motivo}.`);
        return r;
    } catch (e) {
        console.error('⚠️  Vigilancia del cargo a tarjetas:', e.message);
        return { error: e.message };
    }
}

// En el servidor de verdad se vigila aunque el cobro esté apagado: si se apagó con
// cobros pedidos, alguien tiene que saberlo. En un computador de desarrollo no: su
// interruptor apagado no dice nada del de producción.
const enServidor = (env = process.env) => env.NODE_ENV === 'production' || Boolean(env.RAILWAY_ENVIRONMENT_NAME);

let tarea = null; let vigilancia = null;

/** Se llama una vez desde el arranque del servidor. */
export function iniciarCargoTarjeta() {
    if (!vigilancia && (enServidor() || cargoEncendido())) {
        vigilancia = cron.schedule(HORARIO_VIGILANCIA, () => { pasadaVigilancia(); }, { timezone: 'America/Santiago' });
    }
    if (tarea) return;
    if (!cargoEncendido() || !flowConfigurado()) {
        console.log('💳 Cargo a tarjetas inscritas: apagado (FLOW_CARGO_AUTOMATICO=1 lo prende).');
        return;
    }
    tarea = cron.schedule(HORARIO, () => { pasadaCargo(); }, { timezone: 'America/Santiago' });
    console.log(`💳 Cobros con tarjeta pedidos: todos los días 09:00 (reintento 12:00 y 15:00 si falla)${modoPrueba() ? ' · MODO PRUEBA: solo la empresa propia' : ''}.`);
}

export function detenerCargoTarjeta() {
    tarea?.stop?.(); tarea = null;
    vigilancia?.stop?.(); vigilancia = null;
}
