// ============================================================================
// A QUIÉN LE TOCA Y A DÓNDE SE RESPONDE · 10-11-2026
// ----------------------------------------------------------------------------
// Lo que pide un cliente desde su cuenta va al responsable de su empresa. Si no
// tiene (108 de 110 al 10-11-2026), al responsable por defecto de la
// organización (crm_config.responsable_defecto_id; Felipe eligió a Matías) y,
// si tampoco está, al administrador más antiguo, como era antes.
//
// Y a dónde responde el cliente: si el perfil de quien envía no tiene «correo
// de respuesta», se usa el del responsable por defecto. Sin Reply-To, la
// respuesta llegaba a la casilla del remitente en DonWeb (ver «El correo no
// pasa por Gmail»). Al 10-11-2026 ningún perfil del equipo tenía uno.
//
// LA COLUMNA PUEDE NO EXISTIR TODAVÍA: la agrega la migración
// 2026-11-10_crm_config_responsable_defecto.sql, que se aplica aparte. Mientras
// no esté, todo funciona con el criterio de antes en vez de reventar.
// ============================================================================
import { pool } from '../database/db.js';

const CORREO_VALIDO = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SIN_COLUMNA = '42703';   // undefined_column

const ADMIN_MAS_ANTIGUO = `(SELECT id FROM usuario WHERE rol = 'Administrador' AND activo
                              AND organizacion_id IS NOT DISTINCT FROM $2::uuid ORDER BY created_at LIMIT 1)`;
const DE_LA_EMPRESA = `(SELECT e.responsable_id FROM empresa e JOIN usuario x ON x.id = e.responsable_id AND x.activo WHERE e.id = $1)`;
const POR_DEFECTO = `(SELECT c.responsable_defecto_id FROM crm_config c JOIN usuario x ON x.id = c.responsable_defecto_id AND x.activo
                       WHERE c.organizacion_id IS NOT DISTINCT FROM $2::uuid)`;

/** { id, nombre } de quien recibe lo de esta empresa, o null. */
export async function responsableDeEmpresa(empresaId, organizacionId) {
    const consulta = (cadena) => pool.query(
        `SELECT u.id, u.nombre FROM usuario u WHERE u.activo AND u.id = COALESCE(${cadena.join(', ')})`,
        [empresaId || null, organizacionId || null]);
    try {
        const { rows: [r] } = await consulta([DE_LA_EMPRESA, POR_DEFECTO, ADMIN_MAS_ANTIGUO]);
        return r || null;
    } catch (e) {
        if (e.code !== SIN_COLUMNA) throw e;
        const { rows: [r] } = await consulta([DE_LA_EMPRESA, ADMIN_MAS_ANTIGUO]);
        return r || null;
    }
}

/** El Reply-To a usar: el del perfil de quien envía, o el del responsable por defecto. */
export async function correoDeRespuesta(perfil, organizacionId) {
    const propio = String(perfil?.correo_respuesta || '').trim();
    if (CORREO_VALIDO.test(propio)) return propio;
    const { rows: [r] } = await pool.query(
        `SELECT u.correo_respuesta FROM crm_config c JOIN usuario u ON u.id = c.responsable_defecto_id
          WHERE c.organizacion_id IS NOT DISTINCT FROM $1::uuid`, [organizacionId || null]).catch(() => ({ rows: [] }));
    const defecto = String(r?.correo_respuesta || '').trim();
    return CORREO_VALIDO.test(defecto) ? defecto : null;
}
