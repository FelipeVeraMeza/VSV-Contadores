// ============================================================================
// OPERACIÓN RENTA · FORMULARIO DEL CLIENTE Y PANEL DEL EQUIPO · 04-12-2026
// ----------------------------------------------------------------------------
// Dos caras de lo mismo:
//   · PÚBLICA: el cliente entra con el RUT de su empresa, sin cuenta. Un RUT lo
//     conoce cualquiera, así que por acá nunca sale una clave ni un dato entero
//     (correo y RUT van tapados), ni lo que el cliente ya respondió. Tampoco
//     cambia la ficha: las respuestas quedan aparte para que el equipo las revise.
//   · DEL EQUIPO: quién lo abrió, quién lo envió y cuántas veces, las respuestas
//     y las novedades de la renta de cada cliente.
// ============================================================================
import { pool } from '../database/db.js';
import { encrypt, decrypt, generateHash } from '../utils/crypto.js';
import { cleanRut, formatRut, validateRut } from '../lib/rut.js';
import { empresaPermitida, empresasVisibles } from '../utils/scope.js';
import { organizacionDelSistema } from '../utils/credencialesFacturacion.js';
import { registrar } from '../utils/bitacora.js';
import {
    anioTributarioActual, anioTributarioValido, aniosTributarios, estadoRenta, taparCorreo, taparRut, validarCuenta, validarRenta,
} from '../lib/rentaFormulario.js';
import { correosDe, MARCA_BIENVENIDA, validarExterna } from '../lib/rentaServicio.js';
import { hoyChile } from '../lib/hoyChile.js';
import { ErrorRenta, claveAccesoDe, clavesAFicha, externasDelAnio, filasPanel, hashRut, enlaceFormularioRut, mandarClaveAcceso, revisarAcceso } from '../services/renta/servicio.js';
import * as cc from '../services/renta/codigoCorreccion.js';
import { enlacePagoRenta } from '../services/renta/enlacePago.js';

const fallo = (res, error, mensaje) => {
    // 42P01: la tabla no existe todavía (falta la migración del 04-12-2026).
    const sinTabla = error.code === '42P01';
    console.error('❌ [RENTA]', error.message);
    return res.status(sinTabla ? 503 : 500).json({
        success: false, message: sinTabla ? 'El formulario de renta todavía no está habilitado.' : mensaje,
    });
};

const anotar = (db, { organizacionId, empresaId, anio, tipo, texto = null, usuario = null }) => db.query(
    `INSERT INTO renta_evento (organizacion_id, empresa_id, anio_tributario, tipo, texto, usuario_id, usuario_nombre)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [organizacionId, empresaId, anio, tipo, texto, usuario?.usuarioId || null, usuario?.nombre || null]);

const leerAnio = (v) => {
    const n = Number(v);
    return Number.isInteger(n) && n >= 2020 && n <= 2100 ? n : anioTributarioActual();
};

const rutLegible = (cifrado) => {
    const r = cifrado ? decrypt(cifrado) : null;
    return r ? formatRut(r) : null;
};

// ---------------------------------------------------------------------------
// PÚBLICA
// ---------------------------------------------------------------------------
/** La empresa de ese RUT, si es cliente de la firma. */
const empresaDelRut = async (rut) => {
    if (typeof rut !== 'string' || !validateRut(rut)) return null;
    const { rows } = await pool.query(
        `SELECT e.id, e.organizacion_id, e.razon_social, e.giro, e.email_corporativo, e.rut_rep_encrypted,
                NULLIF(c.web_password_encrypted, '') IS NOT NULL AS tiene_clave_empresa,
                NULLIF(c.sii_password_encrypted, '') IS NOT NULL AS tiene_clave_rep
           FROM empresa e
           LEFT JOIN empresa_credenciales c ON c.empresa_id = e.id
          WHERE e.rut_hash = $1 AND e.organizacion_id IS NOT DISTINCT FROM $2::uuid
            AND e.es_principal IS NOT TRUE
          LIMIT 1`,
        [generateHash(cleanRut(rut)), await organizacionDelSistema()]);
    return rows[0] || null;
};

const NO_ESTA = 'No encontramos una empresa con ese RUT. Revísalo o escríbenos por WhatsApp.';

// LA CLAVE DE ACCESO · 10-12-2026: la renta pagada tiene una clave (va en el
// correo). Con ella se entra y se corrige sin pedir el código; sin ella, no se
// abre (16-12-2026: tampoco las rentas antiguas sin clave).
const MENSAJE_CLAVE = {
    falta: 'Escribe la clave de acceso que te mandamos por correo (8 letras y números).',
    incorrecta: 'La clave no calza. Revísala en el correo: son 8 letras y números.',
    bloqueado: 'Demasiados intentos con una clave equivocada. Intenta en una hora o escríbenos por WhatsApp.',
    cancelada: 'Esa renta está cancelada. Si es un error, escríbenos por WhatsApp.',
};
// 15-12-2026: la clave dice el AÑO (un pago = un año tributario). → { estado, anio }
// La IP va para que los intentos fallidos se cuenten por quien prueba, no solo por empresa.
const accesoDe = (e, req) => revisarAcceso({ empresaId: e.id, clave: req.body?.clave, ip: req.ip });
const entra = (a) => a.estado === 'ok';
// Los años pagados que se pueden declarar hoy; siempre incluye el de la clave.
const aniosPagados = (a) => [...new Set([a.anio, ...(a.anios || [])])]
    .filter((n) => anioTributarioValido(n)).sort((x, y) => y - x);
// El año que pide el navegador, si está pagado; sin año, el de la clave.
const anioPedido = (a, v) => {
    if (v === undefined || v === null || v === '') return a.anio;
    const n = Number(v);
    return aniosPagados(a).includes(n) ? n : null;
};
const NO_PAGADO = 'Ese año no está contratado. Para declararlo, escríbenos por WhatsApp.';
const sinAcceso = (res, a) => res.status(403).json({ success: false, pideClave: true, claveInvalida: a.estado !== 'falta', message: MENSAJE_CLAVE[a.estado] });

// EL AÑO QUE ELIGE UNA EXTERNA · 15-12-2026: uno de los que se pueden declarar
// (lib/rentaFormulario.js · aniosTributarios). Sin año (página vieja en caché),
// el año en curso, como antes.
const anioDeExterna = (v) => (v === undefined || v === null || v === '' ? anioTributarioActual() : anioTributarioValido(v));
const ANIO_INVALIDO = 'Elige el año tributario que quieres declarar.';

/** Los envíos de una externa, por año. */
const enviosExterna = async (rut) => {
    const { rows } = await pool.query(
        `SELECT anio_tributario, max(created_at) AS enviado_at
           FROM renta_formulario
          WHERE rut_hash = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid AND empresa_id IS NULL
          GROUP BY anio_tributario`,
        [hashRut(rut), await organizacionDelSistema()]);
    return { envios: Object.fromEntries(rows.map((r) => [r.anio_tributario, r.enviado_at])) };
};

const fichaDe = (e) => ({
    tieneCorreo: Boolean(taparCorreo(e.email_corporativo)),
    tieneRutRep: Boolean(taparRut(decrypt(e.rut_rep_encrypted))),
});

export const buscarEmpresaRenta = async (req, res) => {
    try {
        const e = await empresaDelRut(req.body?.rut);
        if (!e) {
            // Un RUT válido que no está en el CRM: puede llenar el formulario
            // largo (externas, 04-12-2026). Nunca se crea la empresa desde acá.
            if (typeof req.body?.rut !== 'string' || !validateRut(req.body.rut)) {
                return res.status(404).json({ success: false, message: NO_ESTA });
            }
            // 16-12-2026: elige uno o varios años; llena un formulario por año.
            const { envios } = await enviosExterna(req.body.rut).catch(() => ({ envios: {} }));
            return res.status(404).json({
                success: false, externa: true, anios: aniosTributarios(), envios,
                message: 'Ese RUT no está entre nuestros clientes. Si quieres que hagamos tu renta, completa el formulario para empresas nuevas.',
            });
        }
        const acceso = await accesoDe(e, req);
        if (!entra(acceso)) return sinAcceso(res, acceso);
        const { anio } = acceso;
        const anios = aniosPagados(acceso);
        const { rows: enviados } = await pool.query(
            `SELECT DISTINCT ON (anio_tributario) anio_tributario, created_at AS enviado_at,
                    datos->'datosBancarios' IS NULL AS sin_cuenta
               FROM renta_formulario
              WHERE empresa_id = $1 AND anio_tributario = ANY($2::int[]) ORDER BY anio_tributario, version DESC`, [e.id, [anio, ...anios]]);
        const envios = Object.fromEntries(enviados.map((r) => [r.anio_tributario, r.enviado_at]));
        // Buscar el RUT ya NO anota «lo abrió» (09-12-2026): lo hace cualquiera
        // que tenga el RUT, también el equipo probando. Eso lo anota /abrio, cuando
        // el cliente empieza a escribir.
        // Tampoco sale el giro ni si hay claves en la ficha: con un RUT basta
        // para pedir esto, y a quien no es el cliente no le sirve saberlo.
        return res.json({
            success: true, anio, razonSocial: e.razon_social,
            // 16-12-2026: elige uno o varios años; solo los pagados se pueden llenar.
            anios, aniosTodos: aniosTributarios(), envios,
            correo: taparCorreo(e.email_corporativo),
            rutRepresentante: taparRut(decrypt(e.rut_rep_encrypted)),
            enviadoAt: envios[anio] || null,
            // 21-12-2026: los años ya enviados a los que solo les falta la cuenta bancaria.
            faltaCuenta: enviados.filter((r) => r.sin_cuenta).map((r) => r.anio_tributario),
            // Entró con su clave: para corregir no se le pide el código del correo.
            conClave: acceso.estado === 'ok',
        });
    } catch (error) {
        return fallo(res, error, 'No pudimos buscar tu empresa. Intenta de nuevo.');
    }
};

/**
 * El cliente empezó a llenar el formulario (escribió el primer dato). Una vez
 * por día. Responde lo mismo exista o no el RUT: no sirve para averiguar nada.
 */
export const marcarAperturaRenta = async (req, res) => {
    try {
        const e = await empresaDelRut(req.body?.rut);
        const acceso = e ? await accesoDe(e, req) : null;
        const anio = acceso && entra(acceso) ? anioPedido(acceso, req.body?.anio) : null;
        if (anio) {
            await pool.query(
                `INSERT INTO renta_evento (organizacion_id, empresa_id, anio_tributario, tipo)
                 SELECT $1, $2, $3, 'apertura'
                  WHERE NOT EXISTS (
                    SELECT 1 FROM renta_evento
                     WHERE empresa_id = $2 AND anio_tributario = $3 AND tipo = 'apertura'
                       AND (created_at AT TIME ZONE 'America/Santiago')::date = (now() AT TIME ZONE 'America/Santiago')::date)`,
                [e.organizacion_id, e.id, anio]);
        }
        return res.json({ success: true });
    } catch (error) {
        return fallo(res, error, 'No se pudo anotar.');
    }
};

// ---------------------------------------------------------------------------
// CORREGIR UN ENVÍO: con un código al correo que ya tenemos · 09-12-2026
// ---------------------------------------------------------------------------
/**
 * A quién va el código y con qué clave se guarda: SOLO externas, al correo de
 * su PRIMER envío (el de uno posterior lo pudo escribir cualquiera), del año
 * que eligió. Una empresa del CRM corrige con su clave de acceso (16-12-2026).
 * → { cliente: true } si es del CRM; null si el año no se puede declarar.
 */
const destinoCodigo = async (rut, anioPedido) => {
    if (await empresaDelRut(rut)) return { cliente: true };
    const anio = anioDeExterna(anioPedido);
    if (!anio) return null;
    const org = await organizacionDelSistema();
    const { rows: [x] } = await pool.query(
        `SELECT datos, razon_social FROM renta_formulario
          WHERE rut_hash = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid AND anio_tributario = $3 AND empresa_id IS NULL
          ORDER BY version ASC LIMIT 1`, [hashRut(rut), org, anio]);
    return {
        anio, clave: cc.claveExterna(hashRut(rut), anio), correos: correosDe(x?.datos?.correo), hayEnvio: Boolean(x),
        razonSocial: x?.razon_social || null, organizacionId: org, empresaId: null,
    };
};

// «¿No tienes tu clave?» (21-12-2026): llega SOLO al correo de la ficha del CRM.
const MENSAJE_PEDIR_CLAVE = {
    sin_pago: { status: 409, message: 'Todavía no vemos el pago de tu Operación Renta. Si ya transferiste, respóndenos el correo o escríbenos por WhatsApp: al registrar tu pago te llega la clave.' },
    sin_correo: { status: 409, message: 'No tenemos un correo registrado para mandarte la clave. Escríbenos por WhatsApp y te ayudamos.' },
    espera: { status: 429, message: 'Ya te mandamos la clave. Revisa tu correo (también el spam) o espera un minuto para pedirla de nuevo.' },
    bloqueado: { status: 429, message: 'Pediste la clave varias veces. Revisa tu correo (también el spam) o escríbenos por WhatsApp.' },
    error: { status: 502, message: 'No pudimos mandarte la clave. Intenta de nuevo o escríbenos por WhatsApp.' },
};

export const pedirClaveRenta = async (req, res) => {
    try {
        const rut = req.body?.rut;
        if (typeof rut !== 'string' || !validateRut(rut)) return res.status(400).json({ success: false, message: 'Revisa el RUT: el dígito verificador no calza.' });
        const e = await empresaDelRut(rut);
        if (!e) return res.status(404).json({ success: false, message: NO_ESTA });
        const r = await mandarClaveAcceso({ empresaId: e.id });
        if (r.estado === 'ok') return res.json({ success: true, correo: taparCorreo(r.correos.join(', ')) });
        const m = MENSAJE_PEDIR_CLAVE[r.estado] || MENSAJE_PEDIR_CLAVE.error;
        return res.status(m.status).json({ success: false, message: m.message });
    } catch (error) {
        return fallo(res, error, 'No pudimos mandarte la clave. Intenta de nuevo.');
    }
};

const SIN_CORREO = 'No tenemos un correo registrado para mandarte el código. Escríbenos por WhatsApp y lo corregimos contigo.';
const CON_CLAVE = { success: false, pideClave: true, message: 'Para corregir, entra con la clave de acceso que te mandamos por correo.' };

export const pedirCodigoRenta = async (req, res) => {
    try {
        const rut = req.body?.rut;
        if (typeof rut !== 'string' || !validateRut(rut)) return res.status(400).json({ success: false, message: 'Revisa el RUT: el dígito verificador no calza.' });
        const d = await destinoCodigo(rut, req.body?.anio);
        if (!d) return res.status(400).json({ success: false, message: ANIO_INVALIDO });
        if (d.cliente) return res.status(409).json(CON_CLAVE);
        const { anio } = d;
        if (!d.hayEnvio) return res.status(409).json({ success: false, message: 'Todavía no hay un envío que corregir: completa el formulario.' });
        if (!d.correos.length) return res.status(409).json({ success: false, sinCorreo: true, message: SIN_CORREO });
        const g = cc.generar(d.clave);
        if (g.espera) return res.status(429).json({ success: false, message: `Ya te mandamos un código. Para pedir otro, espera ${g.espera} segundos.` });
        if (g.bloqueado) return res.status(429).json({ success: false, message: 'Pediste demasiados códigos. Intenta en una hora o escríbenos por WhatsApp.' });
        try {
            await cc.mandarCodigo({ correos: d.correos, codigo: g.codigo, razonSocial: d.razonSocial, anio, organizacionId: d.organizacionId, empresaId: d.empresaId });
        } catch (error) {
            cc.olvidar(d.clave);
            console.error('❌ [RENTA] No salió el código para corregir:', error.message);
            return res.status(502).json({ success: false, message: 'No pudimos mandarte el código. Intenta de nuevo o escríbenos por WhatsApp.' });
        }
        return res.json({ success: true, correo: taparCorreo(d.correos.join(', ')) });
    } catch (error) {
        return fallo(res, error, 'No pudimos mandarte el código. Intenta de nuevo.');
    }
};

/** Revisa el código antes de mostrar el formulario (no lo gasta: lo gasta el envío). */
export const verificarCodigoRenta = async (req, res) => {
    try {
        const rut = req.body?.rut;
        if (typeof rut !== 'string' || !validateRut(rut)) return res.status(400).json({ success: false, message: 'Revisa el RUT: el dígito verificador no calza.' });
        const d = await destinoCodigo(rut, req.body?.anio);
        if (!d) return res.status(400).json({ success: false, message: ANIO_INVALIDO });
        if (d.cliente) return res.status(409).json(CON_CLAVE);
        const r = cc.revisar(d.clave, req.body?.codigo);
        if (r !== 'ok') return res.status(403).json({ success: false, codigoInvalido: r, message: cc.MENSAJE_CODIGO[r] });
        return res.json({ success: true });
    } catch (error) {
        return fallo(res, error, 'No pudimos revisar el código. Intenta de nuevo.');
    }
};

/** Dentro de la transacción del envío: gasta el código o dice por qué no sirve. */
const codigoDeCorreccion = (clave, codigo) => {
    const r = cc.revisar(clave, codigo, { consumir: true });
    return r === 'ok' ? null : { success: false, codigoInvalido: r, message: cc.MENSAJE_CODIGO[r] };
};

export const enviarFormularioRenta = async (req, res) => {
    try {
        const e = await empresaDelRut(req.body?.rut);
        if (!e) return res.status(404).json({ success: false, message: NO_ESTA });
        const acceso = await accesoDe(e, req);
        if (!entra(acceso)) return sinAcceso(res, acceso);
        // UN año por envío, y solo uno pagado.
        const anio = anioPedido(acceso, req.body?.anio);
        if (!anio) return res.status(403).json({ success: false, message: NO_PAGADO });
        const { errores, datos, claves } = validarRenta(req.body?.respuestas, fichaDe(e));
        if (Object.keys(errores).length) {
            return res.status(400).json({ success: false, message: 'Faltan datos por completar.', errores });
        }
        const clavesCifradas = Object.keys(claves).length ? encrypt(JSON.stringify(claves)) : null;
        if (Object.keys(claves).length && !clavesCifradas) throw new Error('No se pudieron cifrar las claves.');
        // Lo que dejó «sigue igual» se guarda con el valor de hoy de la ficha.
        datos.cambios = ['correo', 'rutRepresentante'].filter((c) => datos[c]);
        datos.correo ||= e.email_corporativo;
        datos.rutRepresentante ||= cleanRut(decrypt(e.rut_rep_encrypted) || '');

        const c = await pool.connect();
        try {
            await c.query('BEGIN');
            // Dos envíos a la vez (doble clic) se atienden de a uno.
            await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`renta:${e.id}:${anio}`]);
            const { rows: [{ ultima }] } = await c.query(
                `SELECT COALESCE(max(version), 0)::int AS ultima FROM renta_formulario
                  WHERE empresa_id = $1 AND anio_tributario = $2`, [e.id, anio]);
            if (ultima && req.body?.corregir !== true) {
                await c.query('ROLLBACK');
                return res.status(409).json({ success: false, yaEnviado: true, message: 'Este formulario ya fue enviado.' });
            }
            // Corrigió desde la página anterior (sin la pregunta): la cuenta que ya dio no se pierde.
            if (ultima && !datos.datosBancarios) {
                const { rows: [antes] } = await c.query(
                    `SELECT datos->'datosBancarios' AS cuenta FROM renta_formulario
                      WHERE empresa_id = $1 AND anio_tributario = $2 AND version = $3`, [e.id, anio, ultima]);
                if (antes?.cuenta) datos.datosBancarios = antes.cuenta;
            }
            // Corregir reemplaza lo que usa el equipo: ya entró con su clave de acceso.
            await c.query(
                `INSERT INTO renta_formulario (organizacion_id, empresa_id, anio_tributario, version, datos, claves_encrypted)
                 VALUES ($1, $2, $3, $4, $5::jsonb, $6)`,
                [e.organizacion_id, e.id, anio, ultima + 1, JSON.stringify(datos), clavesCifradas]);
            await anotar(c, { organizacionId: e.organizacion_id, empresaId: e.id, anio, tipo: ultima ? 'reenvio' : 'envio' });
            await c.query('COMMIT');
        } catch (error) {
            await c.query('ROLLBACK').catch(() => {});
            throw error;
        } finally { c.release(); }
        return res.status(201).json({ success: true });
    } catch (error) {
        return fallo(res, error, 'No pudimos guardar tus respuestas. Intenta de nuevo.');
    }
};

/**
 * COMPLETAR SOLO LA CUENTA BANCARIA · 21-12-2026. Ya envió el formulario antes
 * de que la preguntáramos: la agrega al mismo envío, sin tocar sus respuestas,
 * sus claves ni la revisión. Si ya hay una, no se cambia por acá: se corrige.
 */
export const completarCuentaRenta = async (req, res) => {
    try {
        const e = await empresaDelRut(req.body?.rut);
        if (!e) return res.status(404).json({ success: false, message: NO_ESTA });
        const acceso = await accesoDe(e, req);
        if (!entra(acceso)) return sinAcceso(res, acceso);
        const anio = anioPedido(acceso, req.body?.anio);
        if (!anio) return res.status(403).json({ success: false, message: NO_PAGADO });
        const { errores, datosBancarios } = validarCuenta(req.body?.cuenta);
        if (Object.keys(errores).length) {
            return res.status(400).json({ success: false, message: 'Faltan datos por completar.', errores });
        }
        const c = await pool.connect();
        try {
            await c.query('BEGIN');
            // El mismo candado del envío: una corrección a la vez no se cruza.
            await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`renta:${e.id}:${anio}`]);
            const { rows: [f] } = await c.query(
                `SELECT id, datos->'datosBancarios' IS NULL AS sin_cuenta FROM renta_formulario
                  WHERE empresa_id = $1 AND anio_tributario = $2 ORDER BY version DESC LIMIT 1 FOR UPDATE`, [e.id, anio]);
            if (!f || !f.sin_cuenta) {
                await c.query('ROLLBACK');
                return res.status(409).json({ success: false, ...(f ? { yaTiene: true } : {}), message: f
                    ? 'Ya tenemos la cuenta de tu empresa. Si cambió, usa «Corregir y enviar de nuevo».'
                    : 'Primero completa y envía el formulario.' });
            }
            await c.query(`UPDATE renta_formulario SET datos = datos || jsonb_build_object('datosBancarios', $2::jsonb) WHERE id = $1`, [f.id, JSON.stringify(datosBancarios)]);
            await anotar(c, { organizacionId: e.organizacion_id, empresaId: e.id, anio, tipo: 'novedad', texto: 'El cliente agregó la cuenta bancaria de la empresa' });
            await c.query('COMMIT');
        } catch (error) {
            await c.query('ROLLBACK').catch(() => {});
            throw error;
        } finally { c.release(); }
        return res.json({ success: true });
    } catch (error) {
        return fallo(res, error, 'No pudimos guardar la cuenta. Intenta de nuevo.');
    }
};

/**
 * El formulario LARGO de una externa (RUT que no está en el CRM). Queda «por
 * dar de alta»: el equipo la crea en el CRM con un botón. Nunca desde acá.
 */
export const enviarFormularioExterna = async (req, res) => {
    try {
        const rut = req.body?.rut;
        if (typeof rut !== 'string' || !validateRut(rut)) {
            return res.status(400).json({ success: false, message: 'Revisa el RUT: el dígito verificador no calza.' });
        }
        // Si entretanto quedó en el CRM, va por el formulario de siempre.
        if (await empresaDelRut(rut)) {
            return res.status(409).json({ success: false, esCliente: true, message: 'Ese RUT ya está entre nuestros clientes. Vuelve a entrar con él.' });
        }
        const { errores, datos, claves } = validarExterna(req.body?.respuestas, hoyChile());
        const anio = anioDeExterna(req.body?.anio);
        if (!anio) errores.anioTributario = ANIO_INVALIDO;
        if (Object.keys(errores).length) {
            return res.status(400).json({ success: false, message: 'Faltan datos por completar.', errores });
        }
        const clavesCifradas = Object.keys(claves).length ? encrypt(JSON.stringify(claves)) : null;
        if (Object.keys(claves).length && !clavesCifradas) throw new Error('No se pudieron cifrar las claves.');
        const { razonSocial, ...resto } = datos;
        resto.cambios = [];

        const org = await organizacionDelSistema();
        const hash = hashRut(rut);
        const c = await pool.connect();
        try {
            await c.query('BEGIN');
            // 16-12-2026: puede dejar varios años pendientes, cada uno en su propio envío.
            await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`renta-ext:${hash}`]);
            const { rows: [{ ultima, resuelta }] } = await c.query(
                `SELECT COALESCE(max(version), 0)::int AS ultima, bool_or(alta_estado <> 'por_dar_de_alta') AS resuelta
                   FROM renta_formulario
                  WHERE rut_hash = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid AND anio_tributario = $3 AND empresa_id IS NULL`,
                [hash, org, anio]);
            if (ultima && req.body?.corregir !== true) {
                await c.query('ROLLBACK');
                return res.status(409).json({ success: false, yaEnviado: true, message: 'Este formulario ya fue enviado.' });
            }
            const sinCodigo = ultima ? codigoDeCorreccion(cc.claveExterna(hash, anio), req.body?.codigo) : null;
            if (sinCodigo) {
                await c.query('ROLLBACK');
                return res.status(403).json(sinCodigo);
            }
            // Una descartada que vuelve a escribir vuelve a la lista del equipo.
            // Solo la de ESTE año (09-12-2026): antes revivían también las de años anteriores.
            if (resuelta) {
                await c.query(
                    `UPDATE renta_formulario SET alta_estado = 'por_dar_de_alta'
                      WHERE rut_hash = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid AND empresa_id IS NULL AND alta_estado = 'descartada'
                        AND anio_tributario = $3`,
                    [hash, org, anio]);
            }
            await c.query(
                `INSERT INTO renta_formulario
                    (organizacion_id, empresa_id, anio_tributario, version, datos, claves_encrypted, rut_hash, rut_encrypted, razon_social, alta_estado)
                 VALUES ($1, NULL, $2, $3, $4::jsonb, $5, $6, $7, $8, 'por_dar_de_alta')`,
                [org, anio, ultima + 1, JSON.stringify(resto), clavesCifradas, hash, encrypt(cleanRut(rut)), razonSocial]);
            await c.query('COMMIT');
        } catch (error) {
            await c.query('ROLLBACK').catch(() => {});
            throw error;
        } finally { c.release(); }
        return res.status(201).json({ success: true });
    } catch (error) {
        return fallo(res, error, 'No pudimos guardar tus respuestas. Intenta de nuevo.');
    }
};

// ---------------------------------------------------------------------------
// DEL EQUIPO
// ---------------------------------------------------------------------------
export const panelRenta = async (req, res) => {
    try {
        const anio = leerAnio(req.query.anio);
        const visibles = await empresasVisibles(req);
        const params = [req.user?.organizacionId || null, anio, visibles];
        // Con contrato de renta del año (services/renta/servicio.js · filasPanel),
        // los marcados «Contrato renta» en el CRM, y quien abrió o envió el formulario.
        const clientes = await filasPanel({ organizacionId: params[0], anio, visibles });
        // Las externas que llenaron el formulario largo y esperan el alta. Un
        // usuario con cartera acotada no las ve: no son de nadie todavía.
        // De TODOS los años (15-12-2026): eligen el año que declaran, y una de
        // un año atrasado no puede quedar escondida en otra pestaña.
        const externas = visibles === null ? await externasDelAnio({ organizacionId: params[0], anio: null, soloPendientes: true }) : [];
        const { rows: novedades } = await pool.query(
            `SELECT ev.id, ev.empresa_id, e.razon_social, ev.tipo, ev.texto, ev.usuario_nombre, ev.created_at
               FROM renta_evento ev JOIN empresa e ON e.id = ev.empresa_id
              WHERE ev.organizacion_id IS NOT DISTINCT FROM $1::uuid AND ev.anio_tributario = $2
                AND ($3::uuid[] IS NULL OR ev.empresa_id = ANY($3::uuid[]))
              ORDER BY ev.created_at DESC LIMIT 200`, params);
        return res.json({
            success: true, anio,
            clientes: clientes.map((c) => ({
                ...c, estado: estadoRenta({ version: c.version, revisadoAt: c.revisado_at, aperturas: c.aperturas }),
            })),
            externas: externas.map(({ datos, ...x }) => ({ ...x, correo: datos?.correo || null })),
            novedades,
        });
    } catch (error) {
        return fallo(res, error, 'No se pudo cargar el panel de renta.');
    }
};

/** El último envío de cada cliente del año, para descargarlo en Excel. Sin claves. */
export const respuestasRenta = async (req, res) => {
    try {
        const anio = leerAnio(req.query.anio);
        const { rows } = await pool.query(
            `SELECT DISTINCT ON (f.empresa_id)
                    f.empresa_id, e.razon_social, e.rut_encrypted, f.version, f.datos, f.created_at,
                    f.revisado_at, f.revisado_por,
                    NULLIF(c.web_password_encrypted, '') IS NOT NULL AS tiene_clave_empresa,
                    NULLIF(c.sii_password_encrypted, '') IS NOT NULL AS tiene_clave_rep
               FROM renta_formulario f
               JOIN empresa e ON e.id = f.empresa_id
               LEFT JOIN empresa_credenciales c ON c.empresa_id = f.empresa_id
              WHERE f.organizacion_id IS NOT DISTINCT FROM $1::uuid AND f.anio_tributario = $2
                AND ($3::uuid[] IS NULL OR f.empresa_id = ANY($3::uuid[]))
              ORDER BY f.empresa_id, f.version DESC`,
            [req.user?.organizacionId || null, anio, await empresasVisibles(req)]);
        await registrar(req, {
            modulo: 'renta', accion: 'descargar_respuestas', descripcion: `Descargó las respuestas de la renta ${anio - 1} (${rows.length})`,
        });
        return res.json({
            success: true, anio,
            respuestas: rows.map(({ rut_encrypted, ...r }) => ({ ...r, rut: rutLegible(rut_encrypted) }))
                .sort((a, b) => a.razon_social.localeCompare(b.razon_social, 'es')),
        });
    } catch (error) {
        return fallo(res, error, 'No se pudieron leer las respuestas.');
    }
};

export const clienteRenta = async (req, res) => {
    try {
        const { empresaId } = req.params;
        if (!await empresaPermitida(req, empresaId)) return res.status(404).json({ success: false, message: 'Esa empresa no existe.' });
        const anio = leerAnio(req.query.anio);
        const [{ rows: [empresa] }, { rows: formularios }, { rows: eventos }, { rows: [contrato] }] = await Promise.all([
            pool.query(
                `SELECT e.razon_social, e.rut_encrypted,
                        NULLIF(c.web_password_encrypted, '') IS NOT NULL AS tiene_clave_empresa,
                        NULLIF(c.sii_password_encrypted, '') IS NOT NULL AS tiene_clave_rep
                   FROM empresa e LEFT JOIN empresa_credenciales c ON c.empresa_id = e.id WHERE e.id = $1`, [empresaId]),
            pool.query(
                `SELECT id, version, datos, revisado_at, revisado_por, created_at FROM renta_formulario
                  WHERE empresa_id = $1 AND anio_tributario = $2 ORDER BY version DESC`, [empresaId, anio]),
            pool.query(
                `SELECT id, tipo, texto, usuario_nombre, created_at FROM renta_evento
                  WHERE empresa_id = $1 AND anio_tributario = $2 ORDER BY created_at DESC`, [empresaId, anio]),
            // El servicio del año (04-12-2026): estado, precio, link y factura.
            pool.query(
                `SELECT rc.id AS contrato_id, rc.estado, rc.via, rc.precio_neto, rc.precio_base, rc.nota, rc.link_enviado_at, rc.pagado_at, rc.contratada_at,
                        rc.medio_pago, rc.etapa, rc.etapa_at, rc.acceso_encrypted, mv.descripcion AS abono_glosa, mv.abono AS abono_monto,
                        to_char(mv.fecha, 'YYYY-MM-DD') AS abono_fecha, mv.estado AS abono_estado,
                        rc.doc_estado, rc.doc_folio, rc.doc_error, rc.doc_emitido_at, rc.actualizado_por,
                        p.estado AS pago_estado, p.commerce_order, p.email AS pago_correo, p.monto AS pago_monto, p.vence_at,
                        CASE WHEN p.estado = 'pendiente' AND (p.vence_at IS NULL OR p.vence_at > now()) THEN p.url END AS link_url,
                        (SELECT max(ev.created_at) FROM renta_evento ev
                          WHERE ev.empresa_id = rc.empresa_id AND ev.anio_tributario = rc.anio_tributario
                            AND ev.tipo = 'servicio' AND ev.texto LIKE $3) AS bienvenida_at
                   FROM renta_contrato rc LEFT JOIN pago_flow p ON p.id = rc.pago_flow_id
                   LEFT JOIN movimientos_bancarios mv ON mv.id = rc.movimiento_id
                  WHERE rc.empresa_id = $1 AND rc.anio_tributario = $2`, [empresaId, anio, `${MARCA_BIENVENIDA}%`]).catch((e) => {
                // Sin la migración del servicio el detalle sigue funcionando.
                if (e.code === '42P01') return { rows: [] };
                throw e;
            }),
        ]);
        const { rut_encrypted, ...resto } = empresa;
        let k = null;
        if (contrato) {
            const { acceso_encrypted, contrato_id, ...x } = contrato;
            // 21-12-2026: el link que se copia es el nuestro, que sirve aunque Flow anule el suyo.
            if (x.estado === 'link_enviado') x.link_url = enlacePagoRenta(contrato_id) || x.link_url;
            // 16-12-2026: sin clave el cliente no entra; una renta pagada o contratada siempre la tiene.
            const clave = acceso_encrypted ? decrypt(acceso_encrypted) : await claveAccesoDe(pool, { empresaId, anio });
            k = { ...x, clave_acceso: clave, link_cliente: clave ? enlaceFormularioRut(rutLegible(rut_encrypted), clave) : null };
        }
        return res.json({ success: true, empresa: { ...resto, rut: rutLegible(rut_encrypted) }, formularios, eventos, contrato: k });
    } catch (error) {
        return fallo(res, error, 'No se pudo cargar la renta de este cliente.');
    }
};

export const agregarNovedadRenta = async (req, res) => {
    try {
        const { empresaId } = req.params;
        const empresa = await empresaPermitida(req, empresaId);
        if (!empresa) return res.status(404).json({ success: false, message: 'Esa empresa no existe.' });
        const texto = typeof req.body?.texto === 'string' ? req.body.texto.trim().slice(0, 1000) : '';
        if (!texto) return res.status(400).json({ success: false, message: 'Escribe la novedad.' });
        await anotar(pool, {
            organizacionId: empresa.organizacion_id, empresaId, anio: leerAnio(req.body?.anio), tipo: 'novedad', texto, usuario: req.user,
        });
        return res.status(201).json({ success: true });
    } catch (error) {
        return fallo(res, error, 'No se pudo guardar la novedad.');
    }
};

const formularioPermitido = async (req) => {
    const { rows: [f] } = await pool.query(`SELECT * FROM renta_formulario WHERE id = $1`, [req.params.id]);
    if (!f) return null;
    // Una externa todavía sin ficha: la ve quien ve toda la cartera de su organización.
    if (!f.empresa_id) {
        return (f.organizacion_id || null) === (req.user?.organizacionId || null) && await empresasVisibles(req) === null ? f : null;
    }
    return await empresaPermitida(req, f.empresa_id) ? f : null;
};

export const marcarRevisadoRenta = async (req, res) => {
    try {
        const f = await formularioPermitido(req);
        if (!f) return res.status(404).json({ success: false, message: 'Ese formulario no existe.' });
        const revisado = req.body?.revisado !== false;
        await pool.query(
            `UPDATE renta_formulario SET revisado_at = CASE WHEN $2::boolean THEN now() END, revisado_por = $3 WHERE id = $1`,
            [f.id, revisado, revisado ? req.user?.nombre || null : null]);
        // Una externa sin ficha no tiene historial todavía (renta_evento exige empresa).
        if (f.empresa_id) await anotar(pool, {
            organizacionId: f.organizacion_id, empresaId: f.empresa_id, anio: f.anio_tributario, tipo: 'revisado',
            texto: revisado ? 'Marcado como revisado' : 'Vuelto a «por revisar»', usuario: req.user,
        });
        return res.json({ success: true });
    } catch (error) {
        return fallo(res, error, 'No se pudo guardar la revisión.');
    }
};

/**
 * El equipo anota (o corrige) la cuenta bancaria que el cliente dijo por otro
 * lado. Solo en el último envío. En el historial va el banco y el final del
 * número, nunca el número entero.
 */
export const cuentaDelEquipoRenta = async (req, res) => {
    try {
        const f = await formularioPermitido(req);
        if (!f) return res.status(404).json({ success: false, message: 'Ese formulario no existe.' });
        const { errores, datosBancarios } = validarCuenta(req.body);
        if (Object.keys(errores).length) {
            return res.status(400).json({ success: false, message: Object.values(errores).join(' '), errores });
        }
        const { rowCount } = await pool.query(
            `UPDATE renta_formulario f SET datos = f.datos || jsonb_build_object('datosBancarios', $2::jsonb)
              WHERE f.id = $1 AND NOT EXISTS (
                SELECT 1 FROM renta_formulario x
                 WHERE x.anio_tributario = f.anio_tributario AND x.version > f.version
                   AND ( x.empresa_id = f.empresa_id
                      OR (f.empresa_id IS NULL AND x.empresa_id IS NULL AND x.rut_hash = f.rut_hash
                          AND x.organizacion_id IS NOT DISTINCT FROM f.organizacion_id)))`,
            [f.id, JSON.stringify(datosBancarios)]);
        if (!rowCount) return res.status(409).json({ success: false, message: 'El cliente mandó un envío más nuevo. Ábrelo de nuevo y anótala ahí.' });
        const texto = `${f.datos?.datosBancarios ? 'Cambió' : 'Anotó'} la cuenta bancaria de la empresa (${datosBancarios.banco}, termina en ${datosBancarios.numeroCuenta.slice(-4)})`;
        // Una externa sin ficha no tiene historial todavía (renta_evento exige empresa).
        if (f.empresa_id) await anotar(pool, {
            organizacionId: f.organizacion_id, empresaId: f.empresa_id, anio: f.anio_tributario, tipo: 'novedad', texto, usuario: req.user,
        });
        await registrar(req, {
            modulo: 'renta', accion: 'cuenta_bancaria', entidad: f.empresa_id ? 'empresa' : 'renta_formulario', entidadId: f.empresa_id || f.id,
            descripcion: `${texto} · renta ${f.anio_tributario - 1}`,
        });
        return res.json({ success: true });
    } catch (error) {
        return fallo(res, error, 'No se pudo guardar la cuenta.');
    }
};

/** Las claves que escribió el cliente. Queda anotado quién las vio. */
export const clavesFormularioRenta = async (req, res) => {
    try {
        const f = await formularioPermitido(req);
        if (!f) return res.status(404).json({ success: false, message: 'Ese formulario no existe.' });
        const claro = f.claves_encrypted ? decrypt(f.claves_encrypted) : null;
        if (f.claves_encrypted && !claro) throw new Error('No se pudieron descifrar las claves.');
        await registrar(req, {
            modulo: 'renta', accion: 'ver_claves', entidad: 'empresa', entidadId: f.empresa_id,
            descripcion: `Vio las claves del SII del formulario de renta ${f.anio_tributario}`,
        });
        return res.json({ success: true, claves: claro ? JSON.parse(claro) : {} });
    } catch (error) {
        return fallo(res, error, 'No se pudieron leer las claves.');
    }
};

/**
 * «Pasar a la ficha» (09-12-2026): las claves de la empresa y del representante
 * de este envío reemplazan las de la ficha y salen del formulario.
 */
export const clavesAFichaRenta = async (req, res) => {
    try {
        const f = await formularioPermitido(req);
        if (!f) return res.status(404).json({ success: false, message: 'Ese formulario no existe.' });
        const r = await clavesAFicha({ formulario: f, usuario: req.user });
        // La bitácora dice QUÉ se pasó y de qué empresa; nunca el valor.
        await registrar(req, {
            modulo: 'renta', accion: 'claves_a_ficha', entidad: 'empresa', entidadId: f.empresa_id,
            descripcion: `Pasó a la ficha ${r.descripcion} desde el formulario de renta ${f.anio_tributario}`,
        });
        return res.json({ success: true, pasadas: r.pasadas, rutRepresentante: r.rutRepresentante });
    } catch (error) {
        if (error instanceof ErrorRenta) return res.status(error.status).json({ success: false, message: error.message });
        return fallo(res, error, 'No se pudieron pasar las claves a la ficha.');
    }
};
