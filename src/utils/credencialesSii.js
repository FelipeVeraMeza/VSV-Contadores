// ============================================================================
// Credenciales para entrar al SII por un cliente
// ----------------------------------------------------------------------------
// REGLA DESDE EL 14-12-2026 (Felipe): al SII se entra con el RUT DE LA EMPRESA y
// SU clave («Clave SII · Empresa» en la ficha del CRM), no con la del
// representante legal. Así lo hace el equipo a mano para declarar el IVA: se
// selecciona la empresa (ej. MR. PASTA) y se entra con su propio RUT.
//
//   1. RUT de la empresa            (empresa.rut_encrypted)                      → usuario del login
//   2. Clave SII · Empresa          (empresa_credenciales.web_password_encrypted) → clave del login
//
// Antes se entraba con el RUT del representante (empresa.rut_rep_encrypted) y
// la «Clave SII · Representante» (empresa_credenciales.sii_password_encrypted),
// y ya dentro se seleccionaba la empresa. Esas dos se siguen guardando (las usa
// Operación Renta), pero el robot ya no las necesita.
//
// Todo se lee y descifra ACÁ, en el servidor: la clave nunca viaja al navegador.
// ============================================================================
import { pool } from '../database/db.js';
import { decrypt, generateHash } from './crypto.js';

const lleno = (cifrado) => {
    const valor = cifrado ? decrypt(cifrado) : null;
    return valor && String(valor).trim() ? String(valor).trim() : null;
};

/**
 * LA HUELLA DE LA CLAVE GUARDADA (24-12-2026): sale del texto YA CIFRADO, nunca de
 * la clave, así que no sirve para adivinarla. Cambia cada vez que se guarda una.
 * Con ella se sabe si la clave que el SII rechazó sigue siendo la misma, sin
 * mirar la fecha de la fila, que también cambia al guardar la de Previred.
 */
export const huellaDeClave = (cifrada) => (cifrada ? generateHash(cifrada).slice(0, 16) : null);

/** ¿Es la empresa propia (la oficina)? A esa no se le extrae: ver MENSAJE_PROPIA. */
export const esEmpresaPropia = async (empresaId, organizacionId = null) => {
    const { rows } = await pool.query(
        `SELECT 1 FROM empresa WHERE id = $1 AND es_principal IS TRUE AND ($2::uuid IS NULL OR organizacion_id = $2::uuid)`,
        [empresaId, organizacionId]);
    return rows.length > 0;
};

/**
 * Devuelve las credenciales listas para el robot, o lanza un Error con un mensaje
 * que nombra la empresa y qué le falta exactamente.
 */
export const credencialesSiiDeEmpresa = async (empresaId, organizacionId = null) => {
    const { rows } = await pool.query(
        `SELECT e.razon_social, e.organizacion_id,
                e.rut_encrypted, e.rut_rep_encrypted, e.nombre_rep,
                c.sii_password_encrypted, c.web_password_encrypted
           FROM empresa e
           LEFT JOIN empresa_credenciales c ON c.empresa_id = e.id
          WHERE e.id = $1`,
        [empresaId]
    );

    if (!rows.length) throw new Error('La empresa no existe.');
    const fila = rows[0];

    // Aislamiento entre organizaciones: no se extrae de una empresa ajena.
    if (organizacionId && (fila.organizacion_id || null) !== organizacionId) {
        throw new Error('Esa empresa no pertenece a tu organización.');
    }

    const razonSocial = fila.razon_social || 'la empresa';
    const rutEmpresa       = lleno(fila.rut_encrypted);
    const rutRepresentante = lleno(fila.rut_rep_encrypted);
    // «Clave SII · Empresa» en la ficha. La columna se llama `web_password` por
    // historia; es la clave del SII de la empresa.
    const clave            = lleno(fila.web_password_encrypted);

    // «la clave del SII de la empresa»: tipoFallaExtraccion (src/lib/declaraciones.js)
    // reconoce «la clave del SII» para decir «Sin clave» y ofrecer colocarla.
    const faltan = [];
    if (!rutEmpresa) faltan.push('el RUT de la empresa');
    if (!clave)      faltan.push('la clave del SII de la empresa');

    if (faltan.length) {
        const lista = faltan.length === 1
            ? faltan[0]
            : `${faltan.slice(0, -1).join(', ')} y ${faltan[faltan.length - 1]}`;
        throw new Error(
            `No se puede extraer de ${razonSocial}: falta ${lista}. ` +
            `Complétalo en la ficha del cliente y vuelve a intentar.`
        );
    }

    // `rutLogin` es con el que se entra; `rutEmpresa`, la que se consulta: hoy
    // son el mismo RUT.
    return { rutLogin: rutEmpresa, rutEmpresa, rutRepresentante, clave, razonSocial, nombreRep: fila.nombre_rep || null, huella: huellaDeClave(fila.web_password_encrypted) };
};
