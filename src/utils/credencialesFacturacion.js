// ============================================================================
// CREDENCIALES CON LAS QUE SE ENTRA AL SII A FACTURAR
// ----------------------------------------------------------------------------
// Regla del negocio: al portal del SII se entra con el RUT de una persona y su
// clave tributaria, y al firmar el documento se pide además la clave del
// certificado digital (.pfx). Ese certificado es PERSONAL: el de Victor no es
// el de Mati.
//
// Hasta el 31-jul-2026 los 5 robots leían esos datos directo del `.env`
// (`DTE_RUT`, `DTE_DV`, `DTE_PASS`, `SII_PFX_PASS`), que son los de la cuenta
// master. O sea que apretara el botón quien lo apretara, para el SII todas las
// facturas de la oficina las emitía la misma persona.
//
// Ahora se usan las del usuario que apretó, guardadas cifradas en
// `credencial_global` desde Mi Perfil. Si ese usuario todavía no las cargó, se
// cae a las del `.env`: así nadie se queda sin poder facturar mientras las
// completan.
// ============================================================================
import { obtenerCredencialGlobal } from '../controllers/credenciales.controllers.js';
import { pool } from '../database/db.js';
import { generateHash } from './crypto.js';
import { cleanRut } from '../lib/rut.js';

export const credencialesDelSistema = () => ({
    DTE_RUT: process.env.DTE_RUT || '',
    DTE_DV: process.env.DTE_DV || '',
    DTE_PASS: process.env.DTE_PASS || '',
    SII_PFX_PASS: process.env.SII_PFX_PASS || '',
    DTE_CIUDAD: process.env.DTE_CIUDAD || 'Santiago',
});

const completas = (c) => !!(c && c.DTE_RUT && c.DTE_DV && c.DTE_PASS);

// ============================================================================
// LA CUENTA DEL SISTEMA ES DE UNA ORGANIZACIÓN · 03-10-2026
// ----------------------------------------------------------------------------
// La cuenta del `.env` es la de una persona de UNA firma. Prestársela a
// cualquiera que no cargó las suyas tenía sentido con una sola firma; con dos,
// un usuario de la otra emitía documentos tributarios REALES con el RUT de esta,
// y bajaba o reenviaba sus facturas.
//
// La organización dueña sale de `DTE_ORGANIZACION_ID` si está, y si no, de la
// empresa del CRM con el RUT de la cuenta (hoy la persona titular está cargada
// como cliente de su firma). Si no se puede saber, no se presta a nadie: mejor
// pedir credenciales que facturar a nombre ajeno.
// ============================================================================
let orgDelSistema;   // undefined = todavía no calculada
export const organizacionDelSistema = async () => {
    if (process.env.DTE_ORGANIZACION_ID) return process.env.DTE_ORGANIZACION_ID;
    if (orgDelSistema !== undefined) return orgDelSistema;
    const { DTE_RUT, DTE_DV } = credencialesDelSistema();
    if (!DTE_RUT || !DTE_DV) return (orgDelSistema = null);
    const formas = [...new Set([`${DTE_RUT}-${DTE_DV}`, cleanRut(`${DTE_RUT}-${DTE_DV}`)])].map(generateHash);
    // Un error de la base NO se guarda: se vuelve a intentar en la próxima.
    const { rows } = await pool.query(
        `SELECT DISTINCT organizacion_id::text AS org FROM empresa
          WHERE rut_hash = ANY($1::text[]) AND organizacion_id IS NOT NULL`, [formas]);
    orgDelSistema = rows.length === 1 ? rows[0].org : null;
    if (!orgDelSistema) console.warn('⚠️  No se pudo saber de qué organización es la cuenta del SII del sistema: no se prestará. Define DTE_ORGANIZACION_ID.');
    return orgDelSistema;
};

export const puedeUsarCuentaDelSistema = async (organizacionId) => {
    const dueña = await organizacionDelSistema();
    return !!dueña && dueña === (organizacionId || null);
};

/**
 * Credenciales para el robot, según quién esté facturando.
 *
 * Devuelve siempre algo utilizable: las del usuario si están completas, y si no
 * las del sistema. `origen` sirve para dejarlo escrito en el log y saber después
 * con qué cuenta salió cada documento.
 */
//
// `soloPropias` (28-10-2026): un CLIENTE del portal factura por su empresa con
// SU cuenta y nada más. Está en la misma organización que la firma, así que la
// regla de arriba le habría prestado la cuenta del sistema —y la clave del
// certificado de la firma— para emitir a nombre ajeno. Con `soloPropias` o le
// alcanzan las suyas, o no factura.
export const credencialesParaFacturar = async (usuarioId, nombreUsuario = null, organizacionId = null, { soloPropias = false } = {}) => {
    const sistema = credencialesDelSistema();
    // Las del sistema, solo para la organización dueña de esa cuenta. Si no,
    // `credenciales: null` y quien llama le pide al usuario cargar las suyas.
    const delSistema = async (motivo) => (!soloPropias && await puedeUsarCuentaDelSistema(organizacionId)
        ? { credenciales: sistema, origen: 'sistema', motivo }
        : { credenciales: null, origen: 'ninguna', motivo });

    if (!usuarioId) {
        return delSistema('no se identificó al usuario');
    }

    let propias = null;
    try {
        propias = await obtenerCredencialGlobal(usuarioId);
    } catch (err) {
        console.warn(`⚠️  No se pudieron leer las credenciales de ${nombreUsuario || usuarioId}: ${err.message}`);
    }

    if (!completas(propias)) {
        return delSistema(propias ? 'las suyas están incompletas' : 'no tiene credenciales cargadas');
    }

    // La clave del certificado puede faltar aunque el resto esté: se completa
    // con la del sistema para no dejar el documento sin firmar.
    if (!propias.SII_PFX_PASS) {
        if (soloPropias) return { credenciales: null, origen: 'ninguna', motivo: 'falta la clave del certificado' };
        propias.SII_PFX_PASS = sistema.SII_PFX_PASS;
    }
    if (!propias.DTE_CIUDAD) {
        propias.DTE_CIUDAD = sistema.DTE_CIUDAD;
    }

    return { credenciales: propias, origen: 'usuario', motivo: null };
};

/** Una línea para el log, sin exponer claves. */
export const describirCredenciales = ({ credenciales, origen, motivo }, nombreUsuario) => {
    const quien = nombreUsuario || 'usuario desconocido';
    if (!credenciales) return `🔒 ${quien} no tiene cuenta del SII propia y su organización no es la dueña de la del sistema — ${motivo}.`;
    const rut = `${credenciales.DTE_RUT}-${credenciales.DTE_DV}`;
    return origen === 'usuario'
        ? `🔑 Facturando como ${quien} con SU cuenta del SII (${rut}).`
        : `🔑 Facturando como ${quien} con la cuenta del SISTEMA (${rut}) — ${motivo}.`;
};
