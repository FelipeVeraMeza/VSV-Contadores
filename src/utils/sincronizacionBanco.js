// ============================================================================
// CARTOLA BCI, SOLA CADA 3 HORAS · 04-12-2026
// ----------------------------------------------------------------------------
// EL PEDIDO
// Felipe: «debería hacer la extracción siempre a las 8 am y cada ciertas horas
// hasta las 12 de la noche, y después para hasta las 8 am».
//
// LO QUE HACE
// A las 08, 11, 14, 17, 20 y 23 h (hora de Chile) entra al banco con la MISMA
// función del botón «Actualizar» y trae el mes en curso («Movimientos desde
// Última Cartola»). Si el banco cerró una cartola nueva (≈ día 20 y fin de mes)
// la trae en la misma entrada. Antes corría solo los días 1 y 21 y el mes en
// curso no se veía. Repetir no duplica: ver fusionarCartola en lib/cartola.js.
//
// PARA NO BLOQUEAR LA CLAVE
//   · Si el banco RECHAZA la clave, no se insiste: queda detenida hasta que
//     alguien la pruebe a mano con «Actualizar».
//   · Una falla que no es de la clave se reintenta UNA vez, a los 10 minutos
//     (21-12-2026): casi siempre es el portal del banco que estaba lento.
//   · Con 2 fallas seguidas de otro tipo, se vuelve a probar al día siguiente.
//   · Si alguien actualizó hace menos de una hora, esa vuelta se salta.
//
// DÓNDE CORRE: en producción. En un computador queda apagado (dos entradas al
// mismo banco a la vez se botan entre sí); BANCO_AUTO=1 lo prende y BANCO_AUTO=0
// lo apaga en cualquier lado.
// ============================================================================
import cron from 'node-cron';
import { pool } from '../database/db.js';
import { bancoConRobot } from '../lib/cartola.js';
import { avisarFallaRobot } from '../services/bancos/avisos.js';
import { credencialesDeCuenta, sincronizarCuentaConRobot } from '../controllers/bancos.controllers.js';

export const HORARIO = '0 8,11,14,17,20,23 * * *';
export const CADA = 'cada 3 horas, de 08:00 a 23:00';

/** ¿Corre la descarga automática en este proceso? */
export const automaticoEncendido = (env = process.env) => {
    if (env.BANCO_AUTO === '0') return false;
    if (env.BANCO_AUTO === '1') return true;
    // Railway pone RAILWAY_ENVIRONMENT_NAME solo; NODE_ENV no está entre sus
    // variables configuradas y sin ella el automático quedaría apagado.
    return env.NODE_ENV === 'production' || Boolean(env.RAILWAY_ENVIRONMENT_NAME);
};

/** Día AAAA-MM-DD de una fecha, en hora de Chile. */
export const diaChile = (fecha) => new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Santiago', year: 'numeric', month: '2-digit', day: '2-digit',
}).format(new Date(fecha));

// Fallas seguidas por cuenta (en memoria: un despliegue las borra).
const fallas = new Map();
export const olvidarFallas = () => fallas.clear();

/** Por qué esta vuelta NO entra al banco con la cuenta; null = entra. */
export const motivoDeSalto = (cuenta, ahora = new Date(), seguidas = fallas.get(cuenta.id) || 0) => {
    if (!cuenta.ultima_sincronizacion) return null;
    const r = String(cuenta.ultimo_resultado || '');
    if (/^Error: El banco rechazó/.test(r)) return 'clave rechazada: hay que probarla a mano';
    const esError = /^Error/.test(r);
    if (esError && seguidas >= 2 && diaChile(cuenta.ultima_sincronizacion) === diaChile(ahora)) return 'dos fallas seguidas: se prueba mañana';
    // Una cartola subida en Excel no cuenta: no trae lo de hoy.
    const haceMin = (new Date(ahora) - new Date(cuenta.ultima_sincronizacion)) / 60000;
    if (!esError && !/^Cartola Excel/.test(r) && haceMin < 60) return 'recién actualizada';
    return null;
};

/** ¿Vale la pena reintentar a los 10 minutos? Nunca si el problema es la clave. */
export const REINTENTO_MS = 10 * 60_000;
export const mereceReintento = (r) => Array.isArray(r?.errores) && r.errores.length > 0
    && r.errores.every((e) => !/rechazó el ingreso|clave|curso/i.test(e.error));

let corriendo = false;
let estado = { activa: false, ultima: null };
export const estadoSincronizacionBanco = () => ({ ...estado, cada: CADA });

/**
 * Una pasada por todas las cuentas que pueden entrar solas. Nunca lanza.
 * Las dependencias se cambian en las pruebas (qa/casos/sincronizacion-banco.test.mjs).
 */
export async function pasadaBanco({
    cuentas = async () => (await pool.query(
        `SELECT c.*, e.es_principal FROM cuenta_bancaria c JOIN empresa e ON e.id = c.empresa_id
          WHERE c.activo ORDER BY e.es_principal DESC NULLS LAST, c.created_at`)).rows,
    credenciales = credencialesDeCuenta,
    sincronizar = (c, cred) => sincronizarCuentaConRobot(c, cred, { origen: 'Automático' }),
    avisar = avisarFallaRobot,
    ahora = () => new Date(),
    forzar = false,
} = {}) {
    if (corriendo) return { omitida: 'Ya hay una pasada en curso' };
    corriendo = true;
    const resultado = { cuentas: 0, nuevos: 0, saltadas: 0, errores: [] };
    try {
        for (const c of await cuentas()) {
            if (!bancoConRobot(c.banco)) continue;
            const salto = forzar ? null : motivoDeSalto(c, ahora());
            if (salto) { resultado.saltadas++; console.log(`🏦 Cartola automática (${c.banco}): se salta, ${salto}.`); continue; }
            const cred = await credenciales(c);
            if (!cred) continue;
            resultado.cuentas++;
            try {
                const r = await sincronizar(c, cred);
                resultado.nuevos += r.nuevos || 0;
                fallas.delete(c.id);
                console.log(`🏦 Cartola automática (${c.banco} ${c.numero_cuenta || c.id}): ${r.nuevos} nuevo(s), ${r.duplicados} ya estaban.`);
            } catch (e) {
                fallas.set(c.id, (fallas.get(c.id) || 0) + 1);
                // Una falla suelta se arregla sola en la próxima vuelta; la segunda
                // seguida, o una clave rechazada, necesita a alguien.
                if (fallas.get(c.id) === 2 || /rechazó el ingreso/.test(e.message)) await avisar(c, e.message);
                resultado.errores.push({ cuenta: c.id, error: e.message });
                console.error(`⚠️  Cartola automática (${c.banco} ${c.numero_cuenta || c.id}): ${e.message}`);
            }
        }
        estado = { ...estado, ultima: { at: ahora().toISOString(), ...resultado } };
        return resultado;
    } catch (e) {
        console.error('⚠️  Cartola automática: no se pudo completar la pasada:', e.message);
        estado = { ...estado, ultima: { at: ahora().toISOString(), error: e.message } };
        return { error: e.message };
    } finally {
        corriendo = false;
    }
}

let tarea = null;

/** Se llama una vez desde el arranque del servidor. */
export function iniciarSincronizacionBanco() {
    if (tarea) return;
    if (!automaticoEncendido()) {
        console.log('🏦 Cartola bancaria automática: apagada en este proceso (BANCO_AUTO=1 la prende).');
        return;
    }
    tarea = cron.schedule(HORARIO, async () => {
        const r = await pasadaBanco();
        if (mereceReintento(r)) {
            console.log('🏦 Cartola automática: se reintenta en 10 minutos.');
            setTimeout(() => { pasadaBanco(); }, REINTENTO_MS).unref?.();
        }
    }, { timezone: 'America/Santiago' });
    estado = { ...estado, activa: true };
    console.log(`🏦 Cartola bancaria automática: ${CADA}.`);
}

export function detenerSincronizacionBanco() {
    tarea?.stop?.(); tarea = null;
    estado = { ...estado, activa: false };
}
