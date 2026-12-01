// ============================================================================
// LA CLAVE DEL BANCO DE LA OFICINA VIENE DEL .env · 30-11-2026
// ----------------------------------------------------------------------------
// Felipe: «extraer toda la info [de la cartola BCI], cada 1 de cada mes y con
// un botón, que las claves están en el env».
//
// La cuenta BCI de la oficina nunca tuvo la clave guardada en la base (ver la
// nota del 16-11 en pagosFlow.js), así que el robot no se corría nunca y la
// cartola se quedó en el 29-05-2026. Las credenciales SÍ están en el .env
// (BANCO_RUT, BANCO_DV, BANCO_PASS), que es lo que el robot leía en su primera
// versión.
//
// A QUIÉN SE LE PRESTA: solo a la cuenta BCI de la empresa PRINCIPAL de la
// organización dueña del sistema (la misma regla que la cuenta del SII del .env,
// ver credencialesFacturacion.js). Una cuenta de otra empresa u otra firma nunca
// entra con la clave de la oficina. Si la cuenta tiene su propia conexión
// guardada, manda la guardada.
//
// UNA SOLA CUENTA: la BCI más antigua de esa empresa (o la que diga
// BANCO_CUENTA_ID). La suite de QA crea una cuenta en la empresa principal, la
// pasa a BCI y le borra la conexión: sin esta regla el robot entraba al banco de
// verdad con la clave de la oficina (30-11-2026).
// ============================================================================
import { pool } from '../database/db.js';
import { organizacionDelSistema } from './credencialesFacturacion.js';

/** RUT y clave de la banca en línea desde el .env, o null si faltan. */
export const credencialesBancoDelEnv = (env = process.env) => {
    const rut = String(env.BANCO_RUT || '').replace(/[^0-9]/g, '');
    const dv = String(env.BANCO_DV || '').replace(/[^0-9kK]/g, '');
    const clave = env.BANCO_PASS || '';
    if (!rut || !dv || !clave) return null;
    return { usuario: `${rut}-${dv.toUpperCase()}`, clave };
};

const tieneGuardada = (c) => Boolean(c?.usuario_encrypted && c?.clave_encrypted);

/**
 * ¿Esta cuenta entra al banco con la clave del .env?
 * `cuenta`: fila de cuenta_bancaria (con `es_principal` si ya se leyó).
 */
export const usaClaveDelEnv = async (cuenta, {
    env = process.env,
    organizacion = organizacionDelSistema,
    esPrincipal = async (empresaId) => (await pool.query(
        'SELECT es_principal FROM empresa WHERE id = $1', [empresaId])).rows[0]?.es_principal === true,
    cuentaDeLaOficina = async (empresaId) => (await pool.query(
        `SELECT id FROM cuenta_bancaria WHERE empresa_id = $1 AND banco = 'BCI' AND activo
          ORDER BY created_at LIMIT 1`, [empresaId])).rows[0]?.id || null,
} = {}) => {
    if (!cuenta || String(cuenta.banco || '').toUpperCase() !== 'BCI') return false;
    if (tieneGuardada(cuenta)) return false;
    if (!credencialesBancoDelEnv(env)) return false;
    const dueña = await organizacion();
    if (!dueña || String(dueña) !== String(cuenta.organizacion_id)) return false;
    const principal = cuenta.es_principal !== undefined ? cuenta.es_principal === true : await esPrincipal(cuenta.empresa_id);
    if (!principal) return false;
    const elegida = env.BANCO_CUENTA_ID || await cuentaDeLaOficina(cuenta.empresa_id);
    return Boolean(elegida) && String(elegida) === String(cuenta.id);
};
