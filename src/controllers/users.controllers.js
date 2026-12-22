import { hayPlan } from '../services/cobranza/plan.js';
import { pool } from "../database/db.js";
import bcrypt from "bcrypt";
import { generateHash, encrypt, decrypt } from "../utils/crypto.js";
import { cleanRut } from "../lib/rut.js";
import { registrar } from '../utils/bitacora.js';
import crypto from "crypto";
import { problemasDeClave } from "../lib/politicaClave.js";
import { enviarEnlaceDeClave } from "./auth.controllers.js";

// ============================================================================
// PERMISOS POR MÓDULO DESDE ADMINISTRACIÓN · 19-10-2026
// `admin_modulos` (una fila por usuario; sin fila = ve todo) ya recortaba el
// menú y las rutas, pero no había pantalla para cambiarla: solo por consola.
// Estas dos funciones traducen entre la tabla y lo que manda la pantalla.
// ============================================================================
const MODULOS = {
    contabilidad: 'puede_ver_contabilidad',
    facturacion: 'puede_ver_facturacion',
    rrhh: 'puede_ver_rrhh',
    operacionRenta: 'puede_ver_operacion_renta',
    crm: 'puede_ver_crm',
    admin: 'puede_ver_admin',
};

/** Fila de admin_modulos → { contabilidad, facturacion, … } (null = sin fila). */
export const modulosAPantalla = (fila) => Object.fromEntries(
    Object.entries(MODULOS).map(([k, col]) => [k, fila[col] !== false])
);

/** Guarda los módulos que vengan; los que no vienen quedan como estaban. */
const guardarModulos = async (tx, usuarioId, modulos) => {
    const cols = Object.entries(MODULOS).filter(([k]) => typeof modulos?.[k] === 'boolean');
    if (!cols.length) return;
    // Sin fila previa, lo no enviado queda en true (es lo que veía hasta hoy).
    await tx.query(
        `INSERT INTO admin_modulos (usuario_id, ${cols.map(([, c]) => c).join(', ')})
         VALUES ($1, ${cols.map((_, i) => `$${i + 2}`).join(', ')})
         ON CONFLICT (usuario_id) DO UPDATE SET ${cols.map(([, c]) => `${c} = EXCLUDED.${c}`).join(', ')}`,
        [usuarioId, ...cols.map(([k]) => modulos[k])]
    );
};

/** ¿Cuántos administradores activos CON acceso a Administración quedan, sin contar a `exceptoId`? */
const adminsConPanelRestantes = async (ejecutor, organizacionId, exceptoId) => {
    const { rows } = await ejecutor.query(
        `SELECT COUNT(*)::int AS n
           FROM usuario u LEFT JOIN admin_modulos am ON am.usuario_id = u.id
          WHERE u.rol = 'Administrador' AND u.activo = true AND u.id <> $2
            AND COALESCE(am.puede_ver_admin, true)
            AND u.organizacion_id IS NOT DISTINCT FROM $1::uuid`,
        [organizacionId || null, exceptoId]
    );
    return rows[0].n;
};

export const getUsers = async (req, res) => {
    try {
        // Con tope y sin negativos: `limit=-1` o `page=-5` llegaban a Postgres
        // («LIMIT must not be negative» → 500) (03-10-2026).
        const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 10, 1), 500);
        const page = Math.max(parseInt(req.query.page, 10) || 0, 0);
        const search = req.query.search ? req.query.search.trim() : ""; 
        const offset = page * limit;

        const searchTerm = `%${String(search).replace(/[\\%_]/g, c => '\\' + c)}%`;   // «_» o «%» se buscan como texto, no como comodín
        const searchHash = search ? generateHash(cleanRut(search)) : null;

        const query = `
            SELECT 
                u.id, 
                u.nombre, 
                u.rut_encrypted, 
                u.email_encrypted, 
                u.rol,
                u.activo,
                u.ve_solo_empresas_asignadas,${await hayPlan() ? ' u.solo_cobranza,' : ''}
                -- 19-10-2026: último acceso y permisos por módulo, para la tabla
                -- de Administración (antes no se veían en ninguna parte).
                (SELECT MAX(COALESCE(s.last_seen_at, s.created_at)) FROM sessions s WHERE s.usuario_id = u.id) AS ultimo_acceso,
                (SELECT to_jsonb(am) - 'id' - 'usuario_id' - 'created_at' FROM admin_modulos am WHERE am.usuario_id = u.id) AS modulos,
                COALESCE(
                    JSON_AGG(a.empresa_id) FILTER (WHERE a.empresa_id IS NOT NULL),
                    '[]'
                ) as "assignedCompanies"
            FROM usuario u
            LEFT JOIN audita a ON u.id = a.usuario_id
            WHERE (u.nombre ILIKE $3 OR u.rut_hash = $4)
              -- Aislamiento por tenant: esta consulta no filtraba por organización,
              -- así que un administrador veía (y podía editar) los usuarios de las
              -- demás organizaciones. createUser ya crea dentro de la del que llama.
              AND u.organizacion_id IS NOT DISTINCT FROM $5::uuid
            GROUP BY u.id
            ORDER BY 
                CASE 
                    WHEN u.rol = 'Administrador' THEN 1
                    WHEN u.rol = 'Consultor' THEN 2
                    ELSE 3
                END ASC,
                u.nombre ASC
            LIMIT $1 OFFSET $2
        `;

        const { rows } = await pool.query(query, [
            limit, offset, searchTerm, searchHash, req.user?.organizacionId || null
        ]);

        const decryptedUsers = rows.map(u => ({
            id: u.id,
            nombre: u.nombre,
            rol: u.rol,
            activo: u.activo,
            rut: u.rut_encrypted ? decrypt(u.rut_encrypted) : 'RUT_PROTEGIDO',
            email: u.email_encrypted ? decrypt(u.email_encrypted) : 'EMAIL_PROTEGIDO',
            assignedCompanies: u.assignedCompanies,
            veSoloEmpresasAsignadas: u.ve_solo_empresas_asignadas === true,
            soloCobranza: u.solo_cobranza === true,
            ultimoAcceso: u.ultimo_acceso,
            // null = sin fila en admin_modulos = ve todos los módulos.
            modulos: u.modulos ? modulosAPantalla(u.modulos) : null,
        }));

        res.json({
            users: decryptedUsers,
            nextPage: rows.length === limit ? page + 1 : null
        });

    } catch (err) {
        console.error("❌ Error Crítico en getUsers:", err.message);
        res.status(500).json({ message: "No se pudo cargar la lista de usuarios." });
    }
};


// ============================================================================
// 🛡️ RESGUARDOS AL TOCAR CUENTAS DE ADMINISTRADOR
// ----------------------------------------------------------------------------
// Hasta el 31-jul las cuentas de Administrador simplemente NO se podían editar
// ni borrar desde la aplicación: había que hacerlo por consola. Eso dejaba a
// cada organización dependiendo de alguien externo para armar su equipo.
//
// Abrirlo sin resguardos es peligroso: si un administrador se baja el rol a sí
// mismo, o borra al único que queda, esa organización se queda SIN NADIE que
// pueda crear usuarios o empresas. Queda muerta y solo se arregla por consola,
// que es justo lo que se está eliminando.
//
// Cuatro candados, en el backend y no en la pantalla:
//   1. Nadie cambia su propio rol.
//   2. Nadie se desactiva a sí mismo.
//   3. Nadie se borra a sí mismo.
//   4. Ninguna organización se queda sin un Administrador ACTIVO.
// ============================================================================

/** ¿Cuántos administradores activos quedan en la organización, sin contar a `exceptoId`? */
const adminsActivosRestantes = async (organizacionId, exceptoId) => {
    const { rows } = await pool.query(
        `SELECT COUNT(*)::int AS n
           FROM usuario
          WHERE rol = 'Administrador'
            AND activo = true
            AND id <> $2
            AND organizacion_id IS NOT DISTINCT FROM $1::uuid`,
        [organizacionId || null, exceptoId]
    );
    return rows[0].n;
};

/**
 * Revisa los cuatro candados. Devuelve un mensaje si hay que frenar, o null.
 * `objetivo` es la fila actual del usuario que se va a tocar.
 */
const motivoParaFrenar = async ({ req, objetivo, nuevoRol, nuevoActivo, esBorrado }) => {
    const soyYo = req.user?.usuarioId === objetivo.id;

    if (soyYo && esBorrado) return 'No puedes eliminar tu propia cuenta.';
    if (soyYo && nuevoRol && nuevoRol !== objetivo.rol) return 'No puedes cambiar tu propio rol. Pídeselo a otro administrador.';
    if (soyYo && nuevoActivo === false) return 'No puedes desactivar tu propia cuenta.';

    // Aislamiento: un administrador solo toca usuarios de SU organización.
    const miOrg = req.user?.organizacionId || null;
    if ((objetivo.organizacion_id || null) !== miOrg) {
        return 'Ese usuario pertenece a otra organización.';
    }

    // El último administrador activo no se puede borrar, desactivar ni degradar.
    const dejaDeSerAdmin = objetivo.rol === 'Administrador' && (
        esBorrado ||
        nuevoActivo === false ||
        (nuevoRol && nuevoRol !== 'Administrador')
    );
    if (dejaDeSerAdmin) {
        const quedan = await adminsActivosRestantes(objetivo.organizacion_id, objetivo.id);
        if (quedan === 0) {
            return 'Es el único administrador activo de la organización. Nombra a otro antes de quitarle el rol, desactivarlo o eliminarlo.';
        }
    }

    return null;
};

// TRANSACCIÓN EN UN SOLO CLIENTE · 02-10-2026
// Antes esta función hacía `pool.query('BEGIN')` y `pool.query('COMMIT')` sobre
// el POOL: cada consulta puede salir por una conexión distinta, así que el
// BEGIN, los INSERT/UPDATE y el COMMIT no formaban una transacción (un error a
// mitad de camino dejaba la mitad guardada), y una conexión podía volver al
// pool con un BEGIN abierto y arrastrar consultas ajenas. Ahora todo pasa por
// un cliente propio que se libera al terminar.
export const createUser = async (req, res) => {
    const tx = await pool.connect();
    try { return await createUserEnTx(tx, req, res); }
    finally { tx.release(); }
};

// LAS EMPRESAS QUE SE ASIGNAN SON DE TU ORGANIZACIÓN · 03-10-2026
// `audita` aceptaba cualquier id: un administrador podía colgarle a su usuario
// empresas de otra organización. Devuelve los ids ajenos (vacío si todo bien).
const empresasAjenas = async (ejecutor, req, ids) => {
    const lista = [...new Set((Array.isArray(ids) ? ids : []).filter(Boolean).map(String))];
    if (!lista.length) return [];
    const { rows } = await ejecutor.query(
        `SELECT id::text FROM empresa WHERE id = ANY($1::uuid[]) AND organizacion_id IS NOT DISTINCT FROM $2::uuid`,
        [lista, req.user?.organizacionId || null]);
    const propias = new Set(rows.map(r => r.id));
    return lista.filter(id => !propias.has(id));
};

const createUserEnTx = async (tx, req, res) => {
    const { nombre, rut, clave, email, rol, assignedCompanies, activo, veSoloEmpresasAsignadas, modulos, invitar } = req.body;

    // DOS FORMAS DE DARLE CLAVE · 01-12-2026
    //   · invitar: se le manda un correo para que elija la suya (recomendado).
    //     Mientras no la elija, la cuenta tiene una clave aleatoria que nadie sabe.
    //   · clave: el administrador la pone, y tiene que pasar la regla única
    //     (src/lib/politicaClave.js), no solo «8 caracteres».
    // El esquema deja la clave opcional (lo comparte con la edición): sin clave
    // ni invitación bcrypt lanzaba y era 500, y con '' se creaba una cuenta de
    // clave vacía.
    const porInvitacion = invitar === true && !(typeof clave === 'string' && clave);
    if (!porInvitacion) {
        const problemas = problemasDeClave(clave, { rut, nombre, email });
        if (problemas.length) {
            return res.status(400).json({ success: false, message: `Clave: ${problemas.join(' ')}`, problemas });
        }
    }
    if ((await empresasAjenas(tx, req, assignedCompanies)).length) {
        return res.status(400).json({ success: false, message: 'Hay empresas asignadas que no son de tu organización.' });
    }

    try {
        await tx.query('BEGIN');

        const rutLimpio = cleanRut(rut); 
        const emailLimpio = email.toLowerCase().trim();

        const saltRounds = 10;
        const hashedPassword = await bcrypt.hash(porInvitacion ? crypto.randomBytes(32).toString('base64url') : clave, saltRounds);

        const rutEncrypted = encrypt(rutLimpio);
        const rutHash = generateHash(rutLimpio);
        
        const emailEncrypted = encrypt(emailLimpio);
        const emailHash = generateHash(emailLimpio);

        const userQuery = `
            INSERT INTO usuario (
                nombre,
                rut_encrypted,
                rut_hash,
                email_encrypted,
                email_hash,
                clave,
                rol,
                activo,
                organizacion_id,
                ve_solo_empresas_asignadas
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
            RETURNING id, nombre, rol, activo
        `;

        const result = await tx.query(userQuery, [
            nombre.trim(),
            rutEncrypted,
            rutHash,
            emailEncrypted,
            emailHash,
            hashedPassword,
            rol,
            activo ?? true,
            req.user?.organizacionId || null,
            veSoloEmpresasAsignadas === true
        ]);

        const newUser = result.rows[0];
        if (modulos) await guardarModulos(tx, newUser.id, modulos);

        if (assignedCompanies && Array.isArray(assignedCompanies) && assignedCompanies.length > 0) {
            for (const empresaId of assignedCompanies) {
                await tx.query(
                    'INSERT INTO audita (usuario_id, empresa_id) VALUES ($1, $2)', 
                    [newUser.id, empresaId]
                );
            }
        }

        await tx.query('COMMIT');

        // La invitación sale DESPUÉS de guardar: si el correo falla, la cuenta
        // existe igual y se puede reenviar desde su ficha.
        let invitacion = null;
        if (porInvitacion) {
            invitacion = await enviarEnlaceDeClave(
                { id: newUser.id, nombre: newUser.nombre, email_encrypted: emailEncrypted }, { bienvenida: true })
                .catch((e) => { console.error('❌ Invitación de usuario:', e.message); return 'error'; });
        }

        await registrar(req, {
            modulo: 'usuarios', accion: 'crear',
            entidad: 'usuario', entidadId: newUser.id,
            descripcion: `Usuario creado: ${newUser.nombre} (${rol})${porInvitacion ? ' · con invitación por correo' : ''}`,
            detalle: { rol, empresasAsignadas: assignedCompanies?.length || 0, invitacion },
        });

        res.status(201).json({
            ...newUser,
            rut: rutLimpio,
            email: emailLimpio,
            invitacion,
        });

    } catch (error) {
        await tx.query('ROLLBACK');
        console.error("❌ Error Crítico en createUser:", error.message);

        if (error.code === '23505') {
            return res.status(409).json({ 
                success: false,
                message: "Ya existe un usuario con ese RUT o ese correo." 
            });
        }

        res.status(500).json({ 
            success: false,
            message: "No se pudo crear el usuario. Inténtalo de nuevo."
        });
    }
};

/**
 * Registro público (POST /auth/register). Es la ÚNICA vía de alta sin sesión, así
 * que el rol NO puede venir del cuerpo de la petición: se fuerza a 'Cliente'.
 *
 * Antes la ruta llamaba directo a `createUser`, que lee `rol` de `req.body`, y el
 * esquema acepta 'Administrador' como valor válido: cualquiera con acceso a la API
 * podía crearse una cuenta de administrador. Tampoco se permite autoasignarse
 * empresas.
 */
export const registerPublicUser = (req, res) => {
    // Tampoco elige sus módulos ni qué empresas ve (19-10-2026: el esquema ahora
    // los acepta porque Administración los edita).
    // Ni invitación (01-12-2026): sería una forma de mandar correos de Simple Pyme
    // a cualquier casilla sin sesión.
    req.body = { ...req.body, rol: 'Cliente', activo: true, assignedCompanies: [], veSoloEmpresasAsignadas: true, modulos: undefined, invitar: false };
    return createUser(req, res);
};

// TRANSACCIÓN EN UN SOLO CLIENTE · 02-10-2026
// Antes esta función hacía `pool.query('BEGIN')` y `pool.query('COMMIT')` sobre
// el POOL: cada consulta puede salir por una conexión distinta, así que el
// BEGIN, los INSERT/UPDATE y el COMMIT no formaban una transacción (un error a
// mitad de camino dejaba la mitad guardada), y una conexión podía volver al
// pool con un BEGIN abierto y arrastrar consultas ajenas. Ahora todo pasa por
// un cliente propio que se libera al terminar.
export const updateUser = async (req, res) => {
    const tx = await pool.connect();
    try { return await updateUserEnTx(tx, req, res); }
    finally { tx.release(); }
};

const updateUserEnTx = async (tx, req, res) => {
    const { id } = req.params;
    const {
        nombre,
        rut,
        email,
        rol,
        clave,
        activo,
        assignedCompanies,
        veSoloEmpresasAsignadas,
        modulos
    } = req.body;
    const viene = (k) => Object.hasOwn(req.body || {}, k) && req.body[k] !== undefined;

    if (viene('assignedCompanies') && (await empresasAjenas(tx, req, assignedCompanies)).length) {
        return res.status(400).json({ success: false, message: 'Hay empresas asignadas que no son de tu organización.' });
    }

    try {
        await tx.query('BEGIN');

        const checkUser = await tx.query('SELECT id, rol, activo, organizacion_id FROM usuario WHERE id = $1', [id]);
        
        if (checkUser.rows.length === 0) {
            await tx.query('ROLLBACK');
            return res.status(404).json({ message: "Usuario no localizado en el registro." });
        }

        const frenar = await motivoParaFrenar({
            req, objetivo: checkUser.rows[0], nuevoRol: rol, nuevoActivo: activo, esBorrado: false,
        });
        if (frenar) {
            await tx.query('ROLLBACK');
            return res.status(403).json({ success: false, message: frenar });
        }

        // Quitar el acceso a Administración (19-10-2026): a uno mismo no —se
        // quedaría afuera sin poder deshacerlo—, y al último administrador que lo
        // tiene tampoco, por la misma razón que los candados de arriba.
        if (modulos?.admin === false) {
            const objetivo = checkUser.rows[0];
            if (req.user?.usuarioId === objetivo.id) {
                await tx.query('ROLLBACK');
                return res.status(403).json({ success: false, message: 'No puedes quitarte el acceso a Administración. Pídeselo a otro administrador.' });
            }
            if (objetivo.rol === 'Administrador' && (await adminsConPanelRestantes(tx, objetivo.organizacion_id, objetivo.id)) === 0) {
                await tx.query('ROLLBACK');
                return res.status(403).json({ success: false, message: 'Es el único administrador con acceso a Administración. Dáselo a otro antes de quitárselo.' });
            }
        }

        // SOLO LO QUE VIENE · 03-10-2026
        // El esquema de edición es parcial, pero acá se escribían SIEMPRE todos
        // los campos: sin `rut` el RUT quedaba vacío (y el usuario ya no podía
        // entrar con él), sin `email` reventaba en `.toLowerCase()` (500), sin
        // `activo` quedaba NULL, y sin `assignedCompanies` se le borraban todas
        // sus empresas. Ahora se arma el UPDATE con lo enviado.
        const sets = [];
        const params = [];
        const poner = (col, val) => { params.push(val); sets.push(`${col} = $${params.length}`); };
        if (viene('nombre')) poner('nombre', String(nombre).trim());
        if (viene('rut')) {
            const rutLimpio = cleanRut(rut);
            poner('rut_encrypted', encrypt(rutLimpio));
            poner('rut_hash', generateHash(rutLimpio));
        }
        if (viene('email')) {
            const emailLimpio = String(email).toLowerCase().trim();
            poner('email_encrypted', encrypt(emailLimpio));
            poner('email_hash', generateHash(emailLimpio));
        }
        if (viene('rol')) poner('rol', rol);
        if (viene('activo')) poner('activo', activo === true);
        if (viene('veSoloEmpresasAsignadas')) poner('ve_solo_empresas_asignadas', veSoloEmpresasAsignadas === true);
        // PERFIL «SOLO COBRANZA» · 21-12-2026 (lib/perfilCobranza.js). Nadie se lo
        // pone a sí mismo: quedaría fuera de Administración sin poder volver.
        if (viene('soloCobranza') && await hayPlan()) {
            if (req.body.soloCobranza === true && String(id) === String(req.user?.usuarioId)) {
                await tx.query('ROLLBACK');
                return res.status(400).json({ success: false, message: 'No puedes dejarte a ti mismo con el perfil de solo Cobranza.' });
            }
            poner('solo_cobranza', req.body.soloCobranza === true);
        }
        // Una clave que no pasa la regla se RECHAZA con el motivo (01-12-2026).
        // Antes una de menos de 8 caracteres se ignoraba en silencio: el
        // administrador veía «Cambios guardados» y la clave seguía siendo la vieja.
        const cambiaClave = typeof clave === 'string' && clave !== '';
        if (cambiaClave) {
            const problemas = problemasDeClave(clave, { rut, nombre, email });
            if (problemas.length) {
                await tx.query('ROLLBACK');
                return res.status(400).json({ success: false, message: `Clave: ${problemas.join(' ')}`, problemas });
            }
            poner('clave', await bcrypt.hash(clave, 10));
        }

        if (sets.length) {
            params.push(id);
            await tx.query(`UPDATE usuario SET ${sets.join(', ')} WHERE id = $${params.length}`, params);
        }
        // Una clave nueva puesta por un administrador es, casi siempre, porque la
        // anterior se perdió o se filtró: las sesiones abiertas con ella se cierran.
        if (cambiaClave) await tx.query('DELETE FROM sessions WHERE usuario_id = $1', [id]);

        if (viene('assignedCompanies')) {
            await tx.query('DELETE FROM audita WHERE usuario_id = $1', [id]);
            for (const empresaId of new Set((Array.isArray(assignedCompanies) ? assignedCompanies : []).filter(Boolean))) {
                await tx.query(
                    'INSERT INTO audita (usuario_id, empresa_id) VALUES ($1, $2)',
                    [id, empresaId]
                );
            }
        }
        if (viene('modulos')) await guardarModulos(tx, id, modulos);

        await tx.query('COMMIT');

        await registrar(req, {
            modulo: 'usuarios', accion: 'editar',
            entidad: 'usuario', entidadId: id,
            descripcion: `Usuario modificado: ${nombre}${clave ? ' (incluida la contraseña)' : ''}`,
            detalle: { rol, activo, cambioClave: !!clave, veSoloEmpresasAsignadas, modulos },
        });

        res.json({ 
            success: true,
            message: "Cambios guardados." 
        });

    } catch (error) {
        await tx.query('ROLLBACK');
        console.error("❌ Error en updateUser:", error.message);

        if (error.code === '23505') {
            return res.status(409).json({ message: "Conflicto: El RUT o Email ya pertenecen a otro usuario." });
        }

        res.status(500).json({ success: false, message: "No se pudieron guardar los cambios del usuario. Inténtalo de nuevo." });
    }
};

// TRANSACCIÓN EN UN SOLO CLIENTE · 02-10-2026
// Antes esta función hacía `pool.query('BEGIN')` y `pool.query('COMMIT')` sobre
// el POOL: cada consulta puede salir por una conexión distinta, así que el
// BEGIN, los INSERT/UPDATE y el COMMIT no formaban una transacción (un error a
// mitad de camino dejaba la mitad guardada), y una conexión podía volver al
// pool con un BEGIN abierto y arrastrar consultas ajenas. Ahora todo pasa por
// un cliente propio que se libera al terminar.
export const updateOwnProfile = async (req, res) => {
    const tx = await pool.connect();
    try { return await updateOwnProfileEnTx(tx, req, res); }
    finally { tx.release(); }
};

const updateOwnProfileEnTx = async (tx, req, res) => {
    const { id } = req.params;
    const { nombre, rut, email, clave } = req.body;
    const sessionUser = req.user;

    try {
        // Sin registro de los datos: se escribían el nombre y el correo de cada
        // persona que editaba su perfil en el log del servidor (03-10-2026).

        // Validación: solo puedes actualizar tu propio perfil
        if (sessionUser.usuarioId !== id) {
            console.log('❌ ID no coincide');
            return res.status(403).json({
                success: false,
                message: "Acceso Restringido: Solo puedes actualizar tu propio perfil."
            });
        }

        await tx.query('BEGIN');

        const checkUser = await tx.query('SELECT id, email_hash, rut_hash, clave FROM usuario WHERE id = $1', [id]);

        if (checkUser.rows.length === 0) {
            await tx.query('ROLLBACK');
            return res.status(404).json({ success: false, message: "Usuario no encontrado." });
        }

        // LO QUE DA LA CUENTA PIDE LA CLAVE ACTUAL · 01-12-2026
        // Con la sesión abierta (un equipo prestado, un navegador olvidado) se
        // podía cambiar la clave sin saber la anterior —la pantalla la pedía, pero
        // el servidor nunca la miraba— o cambiar el correo y después pedir
        // «¿Olvidaste tu clave?» a la casilla nueva. Las dos cosas entregan la
        // cuenta, así que ahora exigen la clave actual, verificada aquí.
        {
            const actual = checkUser.rows[0];
            const cambiaClave = typeof clave === 'string' && clave !== '';
            const cambiaCorreo = !!email && generateHash(String(email).toLowerCase().trim()) !== actual.email_hash;
            const cambiaRut = !!(rut && String(rut).trim()) && generateHash(cleanRut(rut)) !== actual.rut_hash;
            if (cambiaClave || cambiaCorreo || cambiaRut) {
                const claveActual = typeof req.body?.claveActual === 'string' ? req.body.claveActual : '';
                const correcta = !!claveActual && !!actual.clave && await bcrypt.compare(claveActual, actual.clave).catch(() => false);
                if (!correcta) {
                    await tx.query('ROLLBACK');
                    return res.status(403).json({
                        success: false,
                        message: claveActual ? 'La clave actual no es correcta.' : 'Para cambiar tu clave, tu correo o tu RUT escribe tu clave actual.',
                    });
                }
            }
            if (cambiaClave) {
                const problemas = problemasDeClave(clave, { rut, nombre, email });
                if (problemas.length) {
                    await tx.query('ROLLBACK');
                    return res.status(400).json({ success: false, message: `Clave nueva: ${problemas.join(' ')}`, problemas });
                }
            }
        }

        // EL CLIENTE NO CAMBIA SU CORREO NI SU RUT (28-10-2026). El enlace de
        // «¿Olvidaste tu clave?» va al correo registrado, y el RUT es con lo que
        // entra: si los pudiera cambiar con la sesión abierta, quien la tuviera
        // (un equipo prestado) se quedaba con la cuenta. Los cambia Simple Pyme.
        if (sessionUser.rol === 'Cliente') {
            const actual = checkUser.rows[0];
            const cambiaCorreo = email && generateHash(String(email).toLowerCase().trim()) !== actual.email_hash;
            const cambiaRut = rut && String(rut).trim() && generateHash(cleanRut(rut)) !== actual.rut_hash;
            if (cambiaCorreo || cambiaRut) {
                await tx.query('ROLLBACK');
                return res.status(403).json({
                    success: false,
                    message: 'Tu correo y tu RUT los cambia Simple Pyme. Escríbenos y lo actualizamos.',
                });
            }
        }

        // Validar que email no esté vacío
        if (!email || !email.trim()) {
            await tx.query('ROLLBACK');
            return res.status(400).json({ success: false, message: "El email es requerido." });
        }

        if (!nombre || !nombre.trim()) {
            await tx.query('ROLLBACK');
            return res.status(400).json({ success: false, message: "El nombre es requerido." });
        }

        const emailLimpio = email.toLowerCase().trim();
        const emailEncrypted = encrypt(emailLimpio);
        const emailHash = generateHash(emailLimpio);

        let query = `UPDATE usuario SET nombre = $1, email_encrypted = $2, email_hash = $3`;
        let params = [nombre.trim(), emailEncrypted, emailHash];

        // RUT es opcional - solo actualiza si se proporciona
        if (rut && rut.trim()) {
            const rutLimpio = cleanRut(rut);
            const rutEncrypted = encrypt(rutLimpio);
            const rutHash = generateHash(rutLimpio);
            query += `, rut_encrypted = $${params.length + 1}, rut_hash = $${params.length + 2}`;
            params.push(rutEncrypted, rutHash);
        }

        // Contraseña es opcional
        let paramIndex = params.length + 1;
        if (typeof clave === 'string' && clave !== '') {
            const saltRounds = 10;
            const hashedPassword = await bcrypt.hash(clave, saltRounds);
            query += `, clave = $${paramIndex}`;
            params.push(hashedPassword);
            paramIndex++;
        }

        query += ` WHERE id = $${paramIndex}`;
        params.push(id);


        await tx.query(query, params);
        // Con clave nueva se cierran las OTRAS sesiones (otro equipo, un
        // navegador olvidado); la actual sigue (03-10-2026).
        if (typeof clave === 'string' && clave !== '') {
            await tx.query('DELETE FROM sessions WHERE usuario_id = $1 AND session_id <> $2', [id, sessionUser.sessionId || '']);
        }
        await tx.query('COMMIT');

        console.log('✅ Perfil actualizado correctamente');

        res.json({
            success: true,
            message: "Perfil actualizado correctamente."
        });

    } catch (error) {
        try {
            await tx.query('ROLLBACK');
        } catch (rollbackError) {
            console.error("⚠️ Error en ROLLBACK:", rollbackError.message);
        }

        console.error("❌ Error en updateOwnProfile:", error.message);
        console.error("📍 Stack:", error.stack);

        if (error.code === '23505') {
            return res.status(409).json({
                success: false,
                message: "Conflicto: El RUT o Email ya pertenecen a otro usuario."
            });
        }

        res.status(500).json({
            success: false,
            error: "Error interno al actualizar el perfil.",
        });
    }
};

// TRANSACCIÓN EN UN SOLO CLIENTE · 02-10-2026
// Antes esta función hacía `pool.query('BEGIN')` y `pool.query('COMMIT')` sobre
// el POOL: cada consulta puede salir por una conexión distinta, así que el
// BEGIN, los INSERT/UPDATE y el COMMIT no formaban una transacción (un error a
// mitad de camino dejaba la mitad guardada), y una conexión podía volver al
// pool con un BEGIN abierto y arrastrar consultas ajenas. Ahora todo pasa por
// un cliente propio que se libera al terminar.
export const deleteUser = async (req, res) => {
    const tx = await pool.connect();
    try { return await deleteUserEnTx(tx, req, res); }
    finally { tx.release(); }
};

const deleteUserEnTx = async (tx, req, res) => {
    const { id } = req.params;

    try {
        await tx.query('BEGIN');

        const checkUser = await tx.query('SELECT id, rol, nombre, activo, organizacion_id FROM usuario WHERE id = $1', [id]);
        
        if (checkUser.rows.length === 0) {
            await tx.query('ROLLBACK');
            return res.status(404).json({ success: false, message: "Usuario no encontrado." });
        }

        const userToDelete = checkUser.rows[0];

        const frenar = await motivoParaFrenar({ req, objetivo: userToDelete, esBorrado: true });
        if (frenar) {
            await tx.query('ROLLBACK');
            return res.status(403).json({ success: false, message: frenar });
        }

        await tx.query('DELETE FROM sessions WHERE usuario_id = $1', [id]);
        await tx.query('DELETE FROM audita WHERE usuario_id = $1', [id]);

        await tx.query('DELETE FROM usuario WHERE id = $1', [id]);

        await tx.query('COMMIT');

        await registrar(req, {
            modulo: 'usuarios', accion: 'eliminar',
            entidad: 'usuario', entidadId: id,
            descripcion: `Usuario eliminado: ${userToDelete.nombre} (${userToDelete.rol})`,
        });

        return res.status(200).json({ 
            success: true, 
            message: `Se eliminó la cuenta de ${userToDelete.nombre}.` 
        });

    } catch (error) {
        await tx.query('ROLLBACK');
        console.error("❌ Error en deleteUser:", error.message);
        
        return res.status(500).json({ 
            success: false, 
            message: "Fallo de integridad al intentar eliminar el registro." 
        });
    }
};

// ENVIAR ENLACE PARA ELEGIR CLAVE · 01-12-2026
// POST /api/users/:id/enlace-clave  { bienvenida?: boolean }
// Reemplaza el «te pongo una clave y te la dicto»: el usuario recibe en SU
// correo registrado un enlace de un solo uso. Solo administradores, y solo para
// cuentas de su organización. No cambia la clave actual hasta que el enlace se usa.
export const enviarEnlaceClaveUsuario = async (req, res) => {
    try {
        const { rows: [u] } = await pool.query(
            `SELECT id, nombre, email_encrypted, activo FROM usuario
              WHERE id = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid`,
            [req.params.id, req.user?.organizacionId || null]);
        if (!u) return res.status(404).json({ success: false, message: 'Usuario no encontrado.' });
        if (!u.activo) return res.status(400).json({ success: false, message: 'La cuenta está desactivada: actívala antes de mandarle el enlace.' });
        const r = await enviarEnlaceDeClave(u, { bienvenida: req.body?.bienvenida === true });
        if (r === 'sin_correo') return res.status(400).json({ success: false, message: 'La cuenta no tiene correo registrado. Ponle uno y vuelve a intentar.' });
        if (r === 'reciente') return res.status(429).json({ success: false, message: 'Ya se le mandó un enlace hace menos de 2 minutos.' });
        await registrar(req, {
            modulo: 'usuarios', accion: 'enviar_enlace_clave', entidad: 'usuario', entidadId: u.id,
            descripcion: `Enlace para elegir clave enviado a ${u.nombre}`,
        });
        return res.json({ success: true, message: `Le enviamos el enlace a ${u.nombre}. Vence en ${req.body?.bienvenida === true ? '72 horas' : '30 minutos'}.` });
    } catch (e) {
        console.error('❌ Enlace de clave:', e.message);
        return res.status(500).json({ success: false, message: 'No se pudo enviar el enlace.' });
    }
};
