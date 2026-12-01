// ============================================================================
// CARTOLA BCI, SOLA LOS DÍAS 1 Y 21 DE CADA MES · 30-11-2026
// ----------------------------------------------------------------------------
// EL PEDIDO
// Felipe: «que la extracción sea cada 1 de cada mes y con un botón en
// automático; las claves están en el env».
//
// EL PROBLEMA
// La cartola de la oficina llegaba al 29-05-2026: nadie corría el robot y la
// cuenta no tenía la clave guardada. Sin cartola, «Transferencia» en Cobro del
// Mes solo ofrecía depósitos de mayo y la conciliación quedaba coja.
//
// LO QUE HACE
// El día 1 de cada mes a las 07:00 (hora de Chile) descarga del banco, con la
// MISMA función del botón «Actualizar», cada cuenta con robot (BCI) que pueda
// entrar sola: la de la oficina con la clave del .env y las demás con su
// conexión guardada. Pide desde el mes de la última cartola hasta el actual, así
// que el mes que acaba de cerrar llega completo. Repetir no duplica: el
// anti-duplicados compara fecha, glosa, montos y saldo.
//
// Si el banco falla, vuelve a intentar los días 2 y 3 a la misma hora. Una
// cuenta que ya se descargó bien este mes (a mano o sola) se salta.
//
// DÓNDE CORRE: en producción. En un computador queda apagado (el robot abre un
// navegador visible y dos entradas al mismo banco a la vez se botan entre sí);
// BANCO_AUTO=1 lo prende y BANCO_AUTO=0 lo apaga en cualquier lado.
// ============================================================================
import cron from 'node-cron';
import { pool } from '../database/db.js';
import { bancoConRobot } from '../lib/cartola.js';
import { credencialesDeCuenta, sincronizarCuentaConRobot } from '../controllers/bancos.controllers.js';

// DOS VECES AL MES (30-11-2026): BCI cierra dos cartolas al mes (≈ día 20 y
// fin de mes) y «Período Anterior» muestra solo la última. Corriendo solo el
// día 1 se perdía la de la mitad del mes. Días 1-3 y 21-23 (2-3 y 22-23 =
// reintento si falló).
export const HORARIO = '0 7 1-3,21-23 * *';
export const CADA = 'los días 1 y 21 de cada mes a las 07:00 (reintenta los 2 días siguientes)';

/** ¿Corre la descarga automática en este proceso? */
export const automaticoEncendido = (env = process.env) => {
    if (env.BANCO_AUTO === '0') return false;
    if (env.BANCO_AUTO === '1') return true;
    return env.NODE_ENV === 'production';
};

/** El mes (AAAA-MM) de una fecha, en hora de Chile. */
export const mesChile = (fecha) => new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Santiago', year: 'numeric', month: '2-digit',
}).format(new Date(fecha)).slice(0, 7);

/** Día AAAA-MM-DD de una fecha, en hora de Chile. */
const diaChile = (fecha) => new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Santiago', year: 'numeric', month: '2-digit', day: '2-digit',
}).format(new Date(fecha));

/** Inicio de la ventana de `ahora`: el día 1 o el 21 del mes (hora de Chile). */
export const inicioVentana = (ahora = new Date()) => {
    const d = diaChile(ahora);
    return `${d.slice(0, 8)}${Number(d.slice(8)) >= 21 ? '21' : '01'}`;
};

/** ¿La cuenta ya se descargó bien en esta ventana (desde el 1 o el 21)? */
export const yaSeDescargoEsteMes = (cuenta, ahora = new Date()) => Boolean(
    cuenta.ultima_sincronizacion
    && diaChile(cuenta.ultima_sincronizacion) >= inicioVentana(ahora)
    && cuenta.ultimo_resultado && !/^Error/.test(cuenta.ultimo_resultado));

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
    ahora = () => new Date(),
    forzar = false,
} = {}) {
    if (corriendo) return { omitida: 'Ya hay una pasada en curso' };
    corriendo = true;
    const resultado = { cuentas: 0, nuevos: 0, saltadas: 0, errores: [] };
    try {
        for (const c of await cuentas()) {
            if (!bancoConRobot(c.banco)) continue;
            if (!forzar && yaSeDescargoEsteMes(c, ahora())) { resultado.saltadas++; continue; }
            const cred = await credenciales(c);
            if (!cred) continue;
            resultado.cuentas++;
            try {
                const r = await sincronizar(c, cred);
                resultado.nuevos += r.nuevos || 0;
                console.log(`🏦 Cartola automática (${c.banco} ${c.numero_cuenta || c.id}): ${r.nuevos} nuevo(s), ${r.duplicados} ya estaban.`);
            } catch (e) {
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
    tarea = cron.schedule(HORARIO, () => { pasadaBanco(); }, { timezone: 'America/Santiago' });
    estado = { ...estado, activa: true };
    console.log(`🏦 Cartola bancaria automática: ${CADA}.`);
}

export function detenerSincronizacionBanco() {
    tarea?.stop?.(); tarea = null;
    estado = { ...estado, activa: false };
}
