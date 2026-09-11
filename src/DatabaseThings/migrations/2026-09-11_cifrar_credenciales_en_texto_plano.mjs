/**
 * =============================================================================
 * CIFRAR LAS CREDENCIALES QUE ESTABAN EN TEXTO PLANO
 * =============================================================================
 * EL HALLAZGO (11-09-2026)
 * Al revisar las claves del SII apareció que 37 credenciales estaban guardadas
 * SIN CIFRAR, en columnas que se llaman `_encrypted`:
 *
 *     claves SII:  129 cifradas · 35 EN TEXTO PLANO · 14 vacías
 *     claves web:  174 cifradas ·  2 EN TEXTO PLANO
 *
 * Una clave cifrada tiene el formato `iv_hex:data_hex` y mide 65 caracteres.
 * Las que no tienen dos puntos nunca pasaron por `encrypt()`.
 *
 * POR QUÉ SE PUEDE MIGRAR SIN MIEDO
 * Antes de tocar nada se comprobó de dónde venían, porque si hubiera un camino
 * vivo en el código que guarda sin cifrar, la migración se desharía sola:
 *
 *   · las 35 son TODAS del 10-04-2026, el mismo día: fue una carga inicial
 *   · ninguna se ha tocado desde entonces, mientras las cifradas llegan a agosto
 *   · los DOS caminos que escriben credenciales hoy sí cifran:
 *        clientes.controllers.js:872   → encrypt(claveWeb)
 *        companies.controllers.js:296  → encrypt(siiPassword)
 *
 * No hay bug activo. Es deuda de la carga inicial.
 *
 * POR QUÉ ESTO ES UN .mjs Y NO UN .sql
 * El cifrado se hace con `encrypt()` de utils/crypto.js —aes-256-cbc con IV
 * aleatorio por valor— y eso no se puede hacer desde SQL. La llave vive en el
 * entorno del servidor, no en la base.
 *
 * LO QUE HACE, EN ORDEN
 *   1. respalda las filas tal como están, EN LA BASE
 *      (un archivo con claves en texto plano en el disco sería peor)
 *   2. cifra solo las que no lo están
 *   3. VERIFICA que cada una se descifra y devuelve lo mismo que había
 *   4. si alguna no se puede leer de vuelta, DESHACE TODO
 *
 * El paso 4 es el que importa: cifrar sin verificar dejaría 37 claves
 * ilegibles, y esas empresas se quedarían sin acceso al SII.
 *
 * CÓMO SE CORRE
 *     node src/DatabaseThings/migrations/2026-09-11_cifrar_credenciales_en_texto_plano.mjs
 *
 * Es idempotente: correrlo dos veces no hace nada la segunda, porque las
 * cifradas ya no cumplen el criterio de búsqueda.
 *
 * CÓMO SE DESHACE
 *     UPDATE empresa_credenciales ec
 *        SET sii_password_encrypted = r.sii_password_encrypted,
 *            web_password_encrypted = r.web_password_encrypted
 *       FROM respaldo_credenciales_sin_cifrar_20260911 r
 *      WHERE r.empresa_id = ec.empresa_id;
 * =============================================================================
 */
import 'dotenv/config';
import { pool } from '../../database/db.js';
import { encrypt, decrypt } from '../../utils/crypto.js';

const RESPALDO = 'respaldo_credenciales_sin_cifrar_20260911';

const main = async () => {
    const c = await pool.connect();
    let aplicado = false;
    try {
        await c.query('BEGIN');

        // ── 1 · Las que faltan por cifrar ────────────────────────────────────
        const { rows: planas } = await c.query(
            `SELECT empresa_id, sii_password_encrypted AS sii, web_password_encrypted AS web
               FROM empresa_credenciales
              WHERE (sii_password_encrypted NOT LIKE '%:%' AND sii_password_encrypted <> '')
                 OR (web_password_encrypted NOT LIKE '%:%' AND web_password_encrypted <> '')`);

        if (!planas.length) {
            console.log('✅ No hay credenciales sin cifrar. Nada que hacer.');
            await c.query('ROLLBACK');
            return;
        }
        console.log(`▶️  ${planas.length} fila(s) con credenciales en texto plano.`);

        // ── 2 · Respaldo, dentro de la misma transacción ─────────────────────
        // Si la migración se deshace, el respaldo se deshace con ella: no queda
        // una tabla con claves en texto plano de un intento fallido.
        await c.query(`DROP TABLE IF EXISTS ${RESPALDO}`);
        await c.query(
            `CREATE TABLE ${RESPALDO} AS
             SELECT empresa_id, sii_password_encrypted, web_password_encrypted,
                    updated_at, NOW() AS respaldado_at
               FROM empresa_credenciales
              WHERE (sii_password_encrypted NOT LIKE '%:%' AND sii_password_encrypted <> '')
                 OR (web_password_encrypted NOT LIKE '%:%' AND web_password_encrypted <> '')`);
        console.log(`💾 Respaldo en «${RESPALDO}».`);

        // ── 3 · Cifrar ───────────────────────────────────────────────────────
        let nSii = 0, nWeb = 0;
        for (const f of planas) {
            const sets = [], vals = [];
            if (f.sii && !f.sii.includes(':')) {
                sets.push(`sii_password_encrypted = $${sets.length + 1}`);
                vals.push(encrypt(f.sii)); nSii++;
            }
            if (f.web && !f.web.includes(':')) {
                sets.push(`web_password_encrypted = $${sets.length + 1}`);
                vals.push(encrypt(f.web)); nWeb++;
            }
            if (!sets.length) continue;
            vals.push(f.empresa_id);
            // `updated_at` NO se toca: la fecha dice cuándo se cambió la clave,
            // no cuándo se cifró. Moverla borraría ese dato.
            await c.query(
                `UPDATE empresa_credenciales SET ${sets.join(', ')} WHERE empresa_id = $${vals.length}`,
                vals);
        }
        console.log(`🔐 Cifradas: ${nSii} del SII, ${nWeb} web.`);

        // ── 4 · VERIFICAR QUE SE LEEN DE VUELTA ──────────────────────────────
        // Lo que decide si esto se aplica o se deshace.
        let ok = 0;
        const fallan = [];
        for (const f of planas) {
            const { rows: [n] } = await c.query(
                `SELECT sii_password_encrypted AS sii, web_password_encrypted AS web
                   FROM empresa_credenciales WHERE empresa_id = $1`, [f.empresa_id]);
            for (const [campo, antes, ahora] of [['sii', f.sii, n.sii], ['web', f.web, n.web]]) {
                if (!antes || antes.includes(':')) continue;
                try {
                    if (decrypt(ahora) === antes) ok++;
                    else fallan.push(`${f.empresa_id} (${campo}): no coincide`);
                } catch (e) {
                    fallan.push(`${f.empresa_id} (${campo}): ${e.message}`);
                }
            }
        }
        console.log(`🔍 Verificación: ${ok} descifran y coinciden · ${fallan.length} fallan.`);

        if (fallan.length) {
            console.error('❌ NO SE APLICA. Credenciales que no se pueden leer de vuelta:');
            for (const f of fallan.slice(0, 5)) console.error(`   · ${f}`);
            await c.query('ROLLBACK');
            process.exitCode = 1;
            return;
        }

        await c.query('COMMIT');
        aplicado = true;
        console.log('✅ Migración aplicada y verificada.');
    } catch (err) {
        await c.query('ROLLBACK').catch(() => {});
        console.error('❌ Error, se deshizo todo:', err.message);
        process.exitCode = 1;
    } finally {
        c.release();
        if (aplicado) {
            const { rows: [n] } = await pool.query(
                `SELECT COUNT(*) FILTER (WHERE sii_password_encrypted NOT LIKE '%:%'
                                           AND sii_password_encrypted <> '')::int
                      + COUNT(*) FILTER (WHERE web_password_encrypted NOT LIKE '%:%'
                                           AND web_password_encrypted <> '')::int AS planas
                   FROM empresa_credenciales`);
            console.log(`📊 Quedan sin cifrar: ${n.planas}`);
        }
        await pool.end();
    }
};

main();
