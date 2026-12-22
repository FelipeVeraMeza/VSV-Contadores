import { hayPlan } from '../services/cobranza/plan.js';
import { pool } from "../database/db.js";
import crypto from "crypto";
import bcrypt from "bcrypt";
import { generateHash, decrypt } from "../utils/crypto.js";
import { rutDesdeCuerpo } from "../lib/rut.js";
import { enviarCorreo } from "../utils/mailer.js";
import { FRONTEND_URL } from "../../config.js";
import { problemasDeClave } from "../lib/politicaClave.js";

/** RUT, nombre y correo de una fila de `usuario`, para que no se usen como clave. */
export const datosDeCuenta = (fila = {}) => {
    const leer = (v) => { try { return v ? String(decrypt(v) || '') : ''; } catch { return ''; } };
    return { rut: leer(fila.rut_encrypted), email: leer(fila.email_encrypted), nombre: fila.nombre || '' };
};

const CAMPOS_USUARIO =
    'SELECT id, nombre, rut_encrypted, email_encrypted, rol, clave, activo, organizacion_id FROM usuario';

// ============================================================================
// Cómo se identifica quien entra
// ----------------------------------------------------------------------------
// Regla del negocio: se entra con el **RUT sin dígito verificador** (18358147),
// porque un cliente se sabe su RUT y no el correo corporativo que le asignamos.
// La única excepción es la cuenta master, que entra con su correo — por eso la
// decisión es simple: si el texto trae una arroba es un correo, si no, un RUT.
//
// El RUT se guarda cifrado y se busca por `rut_hash`, que se calcula sobre el
// RUT COMPLETO ("18358147-3"). Como el usuario no escribe el dígito, se calcula
// acá con el módulo 11 y recién ahí se hashea.
//
// Se aceptan además las formas que la gente escribe igual aunque no se pidan:
// con puntos, con guion y con el dígito incluido.
// ============================================================================
const buscarUsuario = async (identificador) => {
    const texto = String(identificador ?? '').trim();
    if (!texto) return null;

    if (texto.includes('@')) {
        const { rows } = await pool.query(
            `${CAMPOS_USUARIO} WHERE email_hash = $1`,
            [generateHash(texto.toLowerCase())]
        );
        return rows[0] || null;
    }

    const limpio = texto.toUpperCase().replace(/[^0-9K]/g, '');
    if (!limpio) return null;

    const candidatos = [
        rutDesdeCuerpo(limpio),                                   // caso normal: falta el dígito
        limpio.length > 1 ? `${limpio.slice(0, -1)}-${limpio.slice(-1)}` : null, // ya venía con dígito
    ];

    for (const rut of candidatos) {
        if (!rut) continue;
        const { rows } = await pool.query(
            `${CAMPOS_USUARIO} WHERE rut_hash = $1`,
            [generateHash(rut)]
        );
        if (rows.length) return rows[0];
    }

    return null;
};

// Un hash bcrypt válido que no corresponde a ninguna clave: se compara contra él
// cuando el usuario no existe, para que esa respuesta tarde lo mismo que una
// clave equivocada.
const HASH_SEÑUELO = bcrypt.hashSync(crypto.randomUUID(), 10);

export const loginUser = async (req, res) => {
    const { identificador, email, clave } = req.body;

    try {
        // EL LOGIN NO DICE QUIÉN EXISTE · 03-10-2026
        // 1. «Cuenta suspendida» salía ANTES de mirar la clave: con solo un RUT
        //    se sabía si tenía cuenta y si estaba suspendida.
        // 2. Si el usuario no existía se respondía al instante, y si existía
        //    después de bcrypt (~70 ms): el tiempo decía lo mismo.
        // 3. Sin clave (o un usuario sin clave guardada) bcrypt lanzaba y era 500.
        // Ahora siempre se compara una clave, y el estado de la cuenta se dice
        // solo a quien la demostró.
        const user = await buscarUsuario(identificador ?? email);
        const claveTexto = typeof clave === 'string' ? clave : '';
        const hash = user?.clave || HASH_SEÑUELO;
        const realMatch = await bcrypt.compare(claveTexto, hash).catch(() => false);

        if (!user || !user.clave || !claveTexto || !realMatch) {
            return res.status(401).json({ message: 'Credenciales inválidas' });
        }

        if (!user.activo) {
            return res.status(403).json({
                success: false,
                message: 'Cuenta suspendida por seguridad. Contacte al administrador.'
            });
        }

        const companyResult = await pool.query(
            `SELECT e.id, e.razon_social, e.rut_encrypted
             FROM empresa e
             JOIN audita a ON a.empresa_id = e.id
             WHERE a.usuario_id = $1
               AND ($2::uuid IS NULL OR e.organizacion_id = $2)`,
            [user.id, user.organizacion_id || null]
        );

        const assignedCompanies = companyResult.rows.map(co => ({
            id: co.id,
            razonSocial: co.razon_social,
            rut: decrypt(co.rut_encrypted)
        }));

        const sessionId = crypto.randomUUID();
        const expiresAt = new Date(Date.now() + 1000 * 60 * 60 * 24); // 24 Horas de validez

        await pool.query(
            `INSERT INTO sessions (session_id, usuario_id, expires_at) VALUES ($1, $2, $3)`,
            [sessionId, user.id, expiresAt]
        );

        // Permisos de módulos, para CUALQUIER rol (19-10-2026). Antes solo se
        // leían para Administrador: a un Consultor o Cliente con módulos
        // recortados el menú le mostraba todo (el servidor sí lo frenaba, ver
        // requireSession, que ya los carga para todos). Ahora que Administración
        // los edita, el menú tiene que respetarlos.
        let modulos = null;
        {
            const modulosResult = await pool.query(
                `SELECT puede_ver_contabilidad, puede_ver_facturacion, puede_ver_rrhh,
                        puede_ver_operacion_renta, puede_ver_crm, puede_ver_admin
                 FROM admin_modulos
                 WHERE usuario_id = $1`,
                [user.id]
            );
            if (modulosResult.rows.length > 0) {
                modulos = modulosResult.rows[0];
            }
        }

        return res.json({
            id: user.id,
            nombre: user.nombre,
            email: decrypt(user.email_encrypted),
            // El perfil ("Mi Perfil") muestra el RUT; sin esto el campo salía vacío
            // y el usuario creía que no lo tenía registrado.
            rut: decrypt(user.rut_encrypted),
            rol: user.rol,
            assignedCompanies,
            sessionId,
            modulos,
            // Perfil «solo Cobranza»: el menú le muestra solo eso (el servidor lo exige).
            soloCobranza: await hayPlan().then((si) => si
                ? pool.query('SELECT solo_cobranza AS s FROM usuario WHERE id = $1', [user.id]).then((r) => r.rows[0]?.s === true) : false),
        });

    } catch (err) {
        console.error('❌ Error Crítico en Autenticación:', err.message);
        res.status(500).json({ message: 'No pudimos validar tu entrada. Inténtalo de nuevo en un momento.' });
    }
};
// CERRAR SESIÓN · 30-09-2026
// El botón «Salir» solo limpiaba el navegador: la sesión seguía viva en la base
// (y con renovación deslizante), así que quien hubiera copiado el id —un equipo
// compartido, un respaldo del navegador— seguía entrando. Ahora se borra.
// Responde 204 aunque la sesión ya no exista: cerrar dos veces no es un error.
export const logoutUser = async (req, res) => {
    const sessionId = req.header("x-session-id");
    try {
        if (sessionId) await pool.query('DELETE FROM sessions WHERE session_id = $1', [sessionId]);
        return res.status(204).end();
    } catch (error) {
        console.error('❌ Error cerrando sesión:', error.message);
        return res.status(500).json({ message: 'No se pudo cerrar la sesión.' });
    }
};

// ============================================================================
// ¿OLVIDASTE TU CLAVE? · 28-10-2026
// ----------------------------------------------------------------------------
// Se pide con el RUT (o el correo, la cuenta master) y el enlace va SIEMPRE al
// correo que la cuenta ya tenía registrado: la petición no trae ningún correo
// al que mandarlo, así que nadie puede desviarlo a una casilla propia.
//
// La respuesta es la misma exista o no la cuenta, y se da ANTES de buscarla:
// ni el texto ni el tiempo dicen quién tiene cuenta (mismo criterio que el
// login, ver loginUser).
//
// El enlace vale 30 minutos y una sola vez; de la base solo se guarda su hash.
// Al usarlo se cierran todas las sesiones abiertas de esa cuenta.
// ============================================================================
const MINUTOS_ENLACE = 30;
const hashToken = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');
const RESPUESTA_SOLICITUD = 'Si los datos corresponden a una cuenta, te enviamos un enlace al correo registrado. Revisa también la carpeta de spam.';

const correoRestablecer = (nombre, enlace) => `
<div style="font-family:Arial,Helvetica,sans-serif;max-width:520px;margin:0 auto;color:#1a1c1e">
  <h2 style="color:#199b4d;margin:0 0 12px">Restablece tu clave</h2>
  <p>Hola ${String(nombre || '').split(' ')[0] || ''},</p>
  <p>Recibimos una solicitud para cambiar la clave con la que entras a tu portal de Simple Pyme.</p>
  <p style="margin:24px 0">
    <a href="${enlace}" style="background:#199b4d;color:#fff;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:bold">Elegir una clave nueva</a>
  </p>
  <p style="font-size:13px;color:#52514e">El enlace sirve una sola vez y vence en ${MINUTOS_ENLACE} minutos.</p>
  <p style="font-size:13px;color:#52514e">Si no fuiste tú, ignora este correo: tu clave actual sigue igual.</p>
</div>`;

// INVITACIÓN: ELIGE TU CLAVE · 01-12-2026
// Al crear un usuario, el administrador tenía que inventarle una clave y
// dictársela (por WhatsApp, por teléfono): quedaba escrita en algún chat y casi
// nadie la cambiaba. Ahora puede mandarle este correo y la persona elige la suya.
// Mismo mecanismo que «¿Olvidaste tu clave?», con más plazo: el correo puede
// llegar un viernes en la tarde.
const HORAS_INVITACION = 72;
const correoBienvenida = (nombre, enlace) => `
<div style="font-family:Arial,Helvetica,sans-serif;max-width:520px;margin:0 auto;color:#1a1c1e">
  <h2 style="color:#199b4d;margin:0 0 12px">Te damos la bienvenida a Simple Pyme</h2>
  <p>Hola ${String(nombre || '').split(' ')[0] || ''},</p>
  <p>Te creamos una cuenta. Para entrar, elige tu clave con el botón de abajo. Después entras con tu <b>RUT sin dígito verificador</b> y esa clave.</p>
  <p style="margin:24px 0">
    <a href="${enlace}" style="background:#199b4d;color:#fff;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:bold">Elegir mi clave</a>
  </p>
  <p style="font-size:13px;color:#52514e">El enlace sirve una sola vez y vence en ${HORAS_INVITACION} horas. Si vence, usa «¿Olvidaste tu clave?» en la página de entrada.</p>
</div>`;

/**
 * Crea un enlace de un solo uso para elegir clave y lo manda al correo REGISTRADO
 * de la cuenta (nunca a uno que venga en la petición).
 * @returns {Promise<'enviado'|'sin_correo'|'reciente'>}
 */
export async function enviarEnlaceDeClave(user, { bienvenida = false } = {}) {
    const correo = user.email_encrypted ? String(decrypt(user.email_encrypted) || '').trim() : '';
    if (!correo.includes('@')) {
        console.warn(`⚠️ Enlace de clave: ${user.nombre} no tiene correo registrado. No se envió nada.`);
        return 'sin_correo';
    }

    // Un enlace por cuenta cada 2 minutos: apretar «enviar» varias veces no
    // le llena la bandeja a nadie.
    const { rows: reciente } = await pool.query(
        `SELECT 1 FROM restablecer_clave WHERE usuario_id = $1 AND created_at > NOW() - interval '2 minutes'`, [user.id]);
    if (reciente.length) return 'reciente';

    const token = crypto.randomBytes(32).toString('base64url');
    const minutos = bienvenida ? HORAS_INVITACION * 60 : MINUTOS_ENLACE;
    await pool.query(`UPDATE restablecer_clave SET usado_at = NOW() WHERE usuario_id = $1 AND usado_at IS NULL`, [user.id]);
    await pool.query(
        `INSERT INTO restablecer_clave (usuario_id, token_hash, expires_at)
         VALUES ($1, $2, NOW() + make_interval(mins => $3))`, [user.id, hashToken(token), minutos]);

    const base = (process.env.FRONTEND_URL || FRONTEND_URL).replace(/\/+$/, '');
    const enlace = `${base}/restablecer-clave?token=${token}${bienvenida ? '&bienvenida=1' : ''}`;
    await enviarCorreo({
        to: correo,
        subject: bienvenida ? 'Tu cuenta en Simple Pyme: elige tu clave' : 'Restablece tu clave · Simple Pyme',
        html: bienvenida ? correoBienvenida(user.nombre, enlace) : correoRestablecer(user.nombre, enlace),
        tipo: 'interno',
    });
    console.log(`📧 Enlace para ${bienvenida ? 'elegir' : 'restablecer'} la clave enviado a la cuenta de ${user.nombre}.`);
    return 'enviado';
}

const procesarSolicitud = async (identificador) => {
    const user = await buscarUsuario(identificador);
    if (!user || !user.activo) return;
    await enviarEnlaceDeClave(user);
};

// POST /api/auth/olvide-clave  { identificador }
export const solicitarRestablecerClave = (req, res) => {
    const identificador = String(req.body?.identificador ?? '').trim();
    res.json({ success: true, message: RESPUESTA_SOLICITUD });
    if (!identificador || identificador.length > 120) return;
    procesarSolicitud(identificador).catch((err) => {
        console.error('❌ Restablecer clave · no se pudo enviar el enlace:', err.message);
    });
};

// POST /api/auth/restablecer-clave  { token, clave }
export const restablecerClave = async (req, res) => {
    const token = String(req.body?.token ?? '');
    const clave = typeof req.body?.clave === 'string' ? req.body.clave : '';
    // Primero la forma (sin saber de quién es); el RUT y el nombre se miran
    // abajo, cuando el enlace ya demostró de qué cuenta se trata.
    const problemas = problemasDeClave(clave);
    if (problemas.length) {
        return res.status(400).json({ success: false, message: problemas.join(' '), problemas });
    }
    if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) {
        return res.status(400).json({ success: false, message: 'El enlace no es válido o ya venció. Pide uno nuevo.' });
    }

    const tx = await pool.connect();
    try {
        await tx.query('BEGIN');
        const { rows } = await tx.query(
            `SELECT r.id, r.usuario_id, u.nombre, u.rut_encrypted, u.email_encrypted
               FROM restablecer_clave r JOIN usuario u ON u.id = r.usuario_id
              WHERE r.token_hash = $1 AND r.usado_at IS NULL AND r.expires_at > NOW() AND u.activo = true
              FOR UPDATE OF r`, [hashToken(token)]);
        if (!rows.length) {
            await tx.query('ROLLBACK');
            return res.status(400).json({ success: false, message: 'El enlace no es válido o ya venció. Pide uno nuevo.' });
        }
        const { id, usuario_id } = rows[0];
        const propios = problemasDeClave(clave, datosDeCuenta(rows[0]));
        if (propios.length) {
            // El enlace NO se gasta: la persona corrige la clave y vuelve a intentar.
            await tx.query('ROLLBACK');
            return res.status(400).json({ success: false, message: propios.join(' '), problemas: propios });
        }
        await tx.query('UPDATE usuario SET clave = $1 WHERE id = $2', [await bcrypt.hash(clave, 10), usuario_id]);
        await tx.query('UPDATE restablecer_clave SET usado_at = NOW() WHERE id = $1', [id]);
        await tx.query('DELETE FROM sessions WHERE usuario_id = $1', [usuario_id]);
        await tx.query('COMMIT');
        return res.json({ success: true, message: 'Listo. Ya puedes entrar con tu clave nueva.' });
    } catch (err) {
        await tx.query('ROLLBACK').catch(() => {});
        console.error('❌ Restablecer clave:', err.message);
        return res.status(500).json({ success: false, message: 'No se pudo cambiar la clave. Inténtalo de nuevo.' });
    } finally {
        tx.release();
    }
};
