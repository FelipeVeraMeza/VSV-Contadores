import { pool } from "../database/db.js";
import { encrypt, decrypt, generateHash } from "../utils/crypto.js";
import { cleanRut } from "../lib/rut.js";
import { registrar } from '../utils/bitacora.js';
import { veSoloAsignadas, empresaPermitida } from '../utils/scope.js';

// ¿A la empresa le falta algo básico? (19-10-2026, Administración). «Incompleta»
// es sin giro o sin correo. La dirección se cuenta aparte: medido ese día, NINGUNA
// de las 112 activas la tenía cargada, y contarla marcaba a todas por igual.
// 'Sin dirección' es el relleno que se guarda cuando el alta no trae dirección
// (las columnas de sucursal son NOT NULL).
const SIN_GIRO = `COALESCE(TRIM(e.giro), '') = ''`;
const SIN_CORREO = `COALESCE(TRIM(e.email_corporativo), '') = ''`;
const SIN_DIRECCION = `COALESCE(NULLIF(TRIM(s.direccion), 'Sin dirección'), '') = ''`;
const INCOMPLETA = `(${SIN_GIRO} OR ${SIN_CORREO})`;
const vacioARelleno = (v) => (v && !['Sin dirección', 'Sin especificar'].includes(String(v).trim()) ? v : '');

export const getAssignedCompanies = async (req, res) => {
    try {
        const usuarioId = req.user.usuarioId;
        const organizacionId = req.user?.organizacionId || null;

        const result = await pool.query(
            `SELECT e.id, e.razon_social, e.rut_encrypted, s.ciudad
             FROM empresa e
             JOIN audita a ON e.id = a.empresa_id
             JOIN sucursal s ON e.id = s.empresa_id
             AND s.es_casa_matriz = TRUE
             WHERE a.usuario_id = $1
               AND ($2::uuid IS NULL OR e.organizacion_id = $2)`,
            [usuarioId, organizacionId]
        );

        const companies = result.rows.map(co => ({
            id: co.id,
            razonSocial: co.razon_social,
            rut: co.rut_encrypted ? decrypt(co.rut_encrypted) : 'RUT no disponible',
            ciudad: co.ciudad || 'Sin ubicación'
        }));

        res.json(companies);
    } catch (error) {
        res.status(500).json({ message: "Error al obtener asignaciones" });
    }
};

// ============================================================================
// LISTA CANÓNICA DE EMPRESAS DE LA ORGANIZACIÓN
// ----------------------------------------------------------------------------
// Fuente ÚNICA para todo selector de empresa del sistema (header, RRHH,
// contabilidad, modales). Antes cada módulo armaba su propia lista y cada una
// devolvía un conjunto distinto:
//   /clientes/crm            → solo cartera vigente (excluía la empresa principal)
//   /companies               → paginada de a 10
//   /personas/empresas-lista → cortada a 50
// Por eso la empresa principal "no aparecía" en unos lados y sí en otros.
//
// Reglas: siempre acotado a la organización del usuario; quien solo ve lo
// asignado (rol Cliente, o `ve_solo_empresas_asignadas`) ve únicamente lo que
// tenga en `audita`; la principal va primero.
// ============================================================================
export const listCompaniesLista = async (req, res) => {
    try {
        const organizacionId = req.user?.organizacionId || null;

        // Antes acá se miraba SOLO `rol === 'Cliente'`, y como quien entra al
        // equipo desde cero es Administrador, se saltaba el recorte: el 19-08-2026
        // se midió que este selector —fuente única de TODOS los selectores del
        // sistema— le ofrecía las 99 empresas de la oficina a un usuario que no
        // tenía ninguna asignada. La regla es por usuario, no por rol.
        const params = [organizacionId];
        let auditaJoin = '';
        if (veSoloAsignadas(req) && req.user?.usuarioId) {
            params.push(req.user.usuarioId);
            // JOIN (no LEFT JOIN) a propósito: recorta antes del WHERE, así la
            // excepción de "la principal va siempre" tampoco se cuela.
            auditaJoin = ` JOIN audita a ON a.empresa_id = e.id AND a.usuario_id = $${params.length} `;
        }

        // Solo empresas ACTIVAS en cartera. El selector traía las 217, incluidas las
        // 83 de baja y las inactivas, y encontrar una era imposible.
        //
        // La empresa principal se incluye SIEMPRE, aunque esté marcada
        // en_cartera=false y activo=false: es la firma, no un cliente de la cartera,
        // y lleva su propio libro de compras y ventas. Sin esta excepción el
        // administrador perdía acceso a la contabilidad de su propia oficina.
        const { rows } = await pool.query(
            `SELECT DISTINCT e.id, e.razon_social, e.rut_encrypted, e.es_principal, e.en_cartera, e.activo
             FROM empresa e
             ${auditaJoin}
             WHERE e.organizacion_id IS NOT DISTINCT FROM $1::uuid
               AND (e.es_principal = true
                    OR (e.en_cartera IS NOT FALSE AND e.activo IS NOT FALSE))
               ${req.user?.rol === 'Cliente' ? 'AND e.es_principal IS NOT TRUE' : ''}
             ORDER BY e.es_principal DESC, e.razon_social ASC`,
            params
        );

        return res.status(200).json({
            success: true,
            empresas: rows.map(e => ({
                id: e.id,
                razonSocial: e.razon_social,
                // El selector del header busca también por RUT (14-12-2026).
                rut: decrypt(e.rut_encrypted) || null,
                esPrincipal: e.es_principal === true,
                enCartera: e.en_cartera !== false,
                activo: e.activo !== false,
            })),
        });
    } catch (error) {
        console.error('❌ listCompaniesLista:', error.message);
        return res.status(500).json({ success: false, message: 'Error al listar las empresas de la organización' });
    }
};

export const getCompanies = async (req, res) => {
    try {
        const { search } = req.query;
        // Un `limit` o `page` que no es número daba NaN → 500. Y sin tope, una
        // sola llamada bajaba la cartera entera con los RUT descifrados.
        // 1000: GestionUsuarios pide todas de una vez para el selector de asignación.
        const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 10, 1), 1000);
        const page = Math.max(parseInt(req.query.page, 10) || 0, 0);
        const offset = page * limit;

        // QUIÉN VE QUÉ · 03-10-2026
        // 1. El filtro de organización solo se ponía si el usuario TENÍA una: una
        //    cuenta sin organización —las que crea el registro público— recibía
        //    las empresas de TODAS, con su RUT.
        // 2. `usuarioId` lo elegía el navegador: quien solo ve lo asignado no lo
        //    mandaba y recibía la organización entera, o mandaba el id de otro.
        // Ahora la organización va siempre, y el recorte por asignación lo
        // decide el servidor.
        const yo = req.user || {};
        let usuarioId = null;
        if (veSoloAsignadas(req)) {
            usuarioId = yo.usuarioId || '00000000-0000-0000-0000-000000000000';
        } else if (req.query.usuarioId && req.query.usuarioId !== 'undefined' && req.query.usuarioId !== 'null') {
            usuarioId = String(req.query.usuarioId);   // mirar las de un usuario: la organización va igual abajo
        }

        let queryParams = [];
        let whereClauses = [];

        let query = `
            SELECT
                e.id, e.razon_social, e.rut_encrypted, e.giro, e.regimen_tributario,
                e.telefono_corporativo, e.email_corporativo, e.activo,
                s.direccion, s.comuna, s.ciudad,
                ${SIN_GIRO} AS sin_giro, ${SIN_CORREO} AS sin_correo, ${SIN_DIRECCION} AS sin_direccion,
                COUNT(*) OVER() as total_count
            FROM empresa e
            LEFT JOIN sucursal s ON e.id = s.empresa_id AND s.es_casa_matriz = TRUE
        `;

        if (usuarioId) {
            if (!/^[0-9a-f-]{36}$/i.test(usuarioId)) return res.status(400).json({ success: false, message: 'Usuario no válido.' });
            query += ` JOIN audita a ON a.empresa_id = e.id `;
            whereClauses.push(`a.usuario_id = $${queryParams.length + 1}`);
            queryParams.push(usuarioId);
        }

        // Filtro de organización (aislamiento entre dueños): SIEMPRE.
        const organizacionId = req.user?.organizacionId || null;
        whereClauses.push(`e.organizacion_id IS NOT DISTINCT FROM $${queryParams.length + 1}::uuid`);
        queryParams.push(organizacionId);

        // Filtros de Administración (19-10-2026): estado y «datos incompletos».
        if (req.query.estado === 'activas') whereClauses.push('e.activo = true');
        if (req.query.estado === 'inactivas') whereClauses.push('e.activo IS NOT TRUE');
        if (req.query.incompletas === '1') whereClauses.push(INCOMPLETA);

        if (search && search.trim() !== '') {
            const searchTerm = search.trim();
            const rutLimpio = cleanRut(searchTerm);
            const searchHash = generateHash(rutLimpio); 

            const ilikeTerm = `%${String(searchTerm).replace(/[\\%_]/g, c => '\\' + c)}%`;   // «_» o «%» se buscan como texto
            const idxNombre = queryParams.length + 1;
            const idxHash = queryParams.length + 2;

            whereClauses.push(`(e.razon_social ILIKE $${idxNombre} OR e.rut_hash = $${idxHash})`);
            queryParams.push(ilikeTerm);
            queryParams.push(searchHash);
        }

        if (whereClauses.length > 0) {
            query += ` WHERE ` + whereClauses.join(' AND ');
        }

        query += ` ORDER BY e.razon_social ASC LIMIT $${queryParams.length + 1} OFFSET $${queryParams.length + 2}`;
        queryParams.push(limit);
        queryParams.push(offset);

        const { rows } = await pool.query(query, queryParams);

        const companies = rows.map(co => ({
            id: co.id,
            razonSocial: co.razon_social,
            rut: co.rut_encrypted ? decrypt(co.rut_encrypted) : '',
            // Vacío es vacío (19-10-2026): «No especificado» o «Sin registro»
            // llegaban como si fueran datos y la tabla no podía marcar lo que falta.
            // Este listado solo lo usa Administración.
            giro: co.giro || '',
            regimenTributario: co.regimen_tributario || '',
            telefonoCorporativo: co.telefono_corporativo || '',
            emailCorporativo: co.email_corporativo || '',
            direccion: vacioARelleno(co.direccion),
            comuna: vacioARelleno(co.comuna),
            ciudad: vacioARelleno(co.ciudad),
            activo: co.activo === true,
            faltan: [co.sin_giro && 'giro', co.sin_correo && 'correo'].filter(Boolean),
        }));

        const totalCount = rows.length > 0 ? parseInt(rows[0].total_count) : 0;
        const hasNextPage = offset + rows.length < totalCount;

        return res.json({
            companies,
            nextPage: hasNextPage ? page + 1 : null,
            totalCount
        });

    } catch (err) {
        console.error('❌ Error Crítico en getCompanies:', err.message);
        res.status(500).json({ 
            success: false,
            message: 'Error de extracción en el búnker de datos.',
        });
    }
};

// RESUMEN DEL PANEL DE ADMINISTRACIÓN · 19-10-2026
// El panel eran dos tarjetas con frases («control total sobre el personal del
// búnker») y ningún dato. Ahora dice cuántos usuarios y empresas hay y qué les
// falta, para entrar directo a lo que hay que completar. Lo incompleto se
// cuenta sobre las ACTIVAS: las de baja no se trabajan.
export const resumenAdministracion = async (req, res) => {
    try {
        const org = req.user?.organizacionId || null;
        const { rows: [e] } = await pool.query(
            `SELECT COUNT(*)::int AS total,
                    COUNT(*) FILTER (WHERE e.activo)::int AS activas,
                    COUNT(*) FILTER (WHERE e.activo AND ${INCOMPLETA})::int AS incompletas,
                    COUNT(*) FILTER (WHERE e.activo AND ${SIN_GIRO})::int AS sin_giro,
                    COUNT(*) FILTER (WHERE e.activo AND ${SIN_CORREO})::int AS sin_correo,
                    COUNT(*) FILTER (WHERE e.activo AND ${SIN_DIRECCION})::int AS sin_direccion,
                    COUNT(*) FILTER (WHERE e.activo AND COALESCE(ec.web_password_encrypted, '') = '')::int AS sin_clave_empresa,
                    COUNT(*) FILTER (WHERE e.activo AND e.responsable_id IS NULL)::int AS sin_responsable,
                    COUNT(*) FILTER (WHERE e.activo AND e.plan_id IS NULL)::int AS sin_plan
               FROM empresa e
               LEFT JOIN sucursal s ON s.empresa_id = e.id AND s.es_casa_matriz = TRUE
               LEFT JOIN empresa_credenciales ec ON ec.empresa_id = e.id
              WHERE e.organizacion_id IS NOT DISTINCT FROM $1::uuid`, [org]);
        const { rows: [u] } = await pool.query(
            `SELECT COUNT(*)::int AS total,
                    COUNT(*) FILTER (WHERE u.activo)::int AS activos,
                    COUNT(*) FILTER (WHERE u.rol = 'Administrador')::int AS administradores,
                    COUNT(*) FILTER (WHERE u.rol = 'Consultor')::int AS consultores,
                    COUNT(*) FILTER (WHERE u.rol = 'Cliente')::int AS clientes,
                    COUNT(*) FILTER (WHERE u.activo AND NOT EXISTS (SELECT 1 FROM audita a WHERE a.usuario_id = u.id))::int AS sin_empresas
               FROM usuario u
              WHERE u.organizacion_id IS NOT DISTINCT FROM $1::uuid`, [org]);
        return res.json({ success: true, empresas: e, usuarios: u });
    } catch (err) {
        console.error('❌ Error en resumenAdministracion:', err.message);
        return res.status(500).json({ success: false, message: 'No se pudo armar el resumen.' });
    }
};

export const getCompanyById = async (req, res) => {
    try {
        const { id } = req.params;

        // LA FICHA, CON CLAVE DEL SII, SOLO A QUIEN LE TOCA · 03-10-2026
        // No se miraba de quién era la empresa: un administrador de otra
        // organización —o uno que solo ve lo asignado— leía la ficha completa de
        // cualquiera, con la clave del SII DESCIFRADA. Mismo portero que el resto.
        if (!await empresaPermitida(req, id)) {
            return res.status(404).json({
                success: false,
                message: "La entidad solicitada no existe en los registros maestros."
            });
        }

        const query = `
            SELECT
                e.id, e.razon_social, e.rut_encrypted, e.giro, e.regimen_tributario,
                e.telefono_corporativo, e.email_corporativo, e.nombre_rep, e.rut_rep_encrypted,
                e.activo,
                s.direccion, s.comuna, s.ciudad, s.telefono_sucursal,
                ec.sii_rut_encrypted, ec.sii_email_encrypted, ec.sii_password_encrypted, ec.web_password_encrypted
            FROM empresa e
            LEFT JOIN sucursal s ON e.id = s.empresa_id AND s.es_casa_matriz = TRUE
            LEFT JOIN empresa_credenciales ec ON e.id = ec.empresa_id
            WHERE e.id = $1
        `;

        const { rows } = await pool.query(query, [id]);

        if (rows.length === 0) {
            return res.status(404).json({ 
                success: false,
                message: "La entidad solicitada no existe en los registros maestros." 
            });
        }

        const co = rows[0];

        const fullExpediente = {
            id: co.id,
            razonSocial: co.razon_social,
            rut: co.rut_encrypted ? decrypt(co.rut_encrypted) : '',
            giro: co.giro || '',
            regimenTributario: co.regimen_tributario || '',
            activo: co.activo,
            direccion: vacioARelleno(co.direccion),
            comuna: vacioARelleno(co.comuna),
            ciudad: vacioARelleno(co.ciudad),
            telefonoCorporativo: co.telefono_corporativo || co.telefono_sucursal || '',
            emailCorporativo: co.email_corporativo || '',
            siiRut: co.sii_rut_encrypted ? decrypt(co.sii_rut_encrypted) : '',
            siiEmail: co.sii_email_encrypted ? decrypt(co.sii_email_encrypted) : '',
            // LAS CLAVES NO SALEN · 19-10-2026
            // Se mandaba la clave del SII descifrada y la pantalla la mostraba con
            // un «ojito». Ahora solo se dice si hay una guardada; para cambiarla
            // se escribe una nueva (vacío = se conserva). Mismo criterio que
            // /credenciales/global desde el 03-10.
            siiClaveGuardada: Boolean(co.sii_password_encrypted && decrypt(co.sii_password_encrypted)),
            webClaveGuardada: Boolean(co.web_password_encrypted && decrypt(co.web_password_encrypted)),
            nombreRep: co.nombre_rep || '',
            rutRep: co.rut_rep_encrypted ? decrypt(co.rut_rep_encrypted) : ''
        };

        return res.json(fullExpediente);

    } catch (err) {
        console.error("❌ Error Crítico en getCompanyById:", err.message);
        return res.status(500).json({ 
            success: false,
            message: "Fallo en la extracción de datos. Error interno de búnker.",
            details: process.env.NODE_ENV === 'development' ? err.message : null 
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
export const createCompany = async (req, res) => {
    const tx = await pool.connect();
    try { return await createCompanyEnTx(tx, req, res); }
    finally { tx.release(); }
};

const createCompanyEnTx = async (tx, req, res) => {
    const { 
        razonSocial, rut, giro, regimenTributario,
        telefonoCorporativo, emailCorporativo,
        siiRut, siiEmail, siiPassword, webPassword,
        direccion, comuna, ciudad,
        nombreRep, rutRep,
        usuarioId, activo
    } = req.body;
    // Desde el 19-10-2026 solo razón social y RUT son obligatorios: lo vacío
    // se guarda como NULL (o con el relleno de sucursal, que es NOT NULL).
    const texto = (v) => (v === null || v === undefined || String(v).trim() === '' ? null : String(v).trim());

    try {
        await tx.query('BEGIN');

        const rutStandard = cleanRut(rut);
        const rutHash = generateHash(rutStandard);
        const rutEncrypted = encrypt(rutStandard);

        const rutRepLimpio = rutRep ? cleanRut(rutRep) : null;
        const rutRepHash = rutRepLimpio ? generateHash(rutRepLimpio) : null;
        const rutRepEnc = rutRepLimpio ? encrypt(rutRepLimpio) : null;

        const companyQuery = `
            INSERT INTO empresa (
                razon_social, rut_encrypted, rut_hash, giro,
                regimen_tributario, telefono_corporativo, email_corporativo,
                nombre_rep, rut_rep_encrypted, rut_rep_hash, organizacion_id, activo
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
            RETURNING id
        `;

        const companyRes = await tx.query(companyQuery, [
            razonSocial.trim(),
            rutEncrypted,
            rutHash,
            texto(giro),
            texto(regimenTributario),
            texto(telefonoCorporativo),
            texto(emailCorporativo),
            texto(nombreRep),
            rutRepEnc,
            rutRepHash,
            req.user?.organizacionId || null,
            activo !== false
        ]);
        
        const newEmpresaId = companyRes.rows[0].id;

        // Las cuatro columnas de credenciales son NOT NULL y `encrypt('')`
        // devuelve null: faltaba `web_password_encrypted` y cualquier dato vacío
        // del SII hacía fallar el alta completa con un 500. Lo vacío se guarda
        // como cadena vacía, igual que en el alta del CRM (clientes.controllers).
        const cifrarOVacio = (v) => (v && String(v).trim() ? encrypt(String(v).trim()) : '');
        await tx.query(
            `INSERT INTO empresa_credenciales
                (empresa_id, sii_rut_encrypted, sii_email_encrypted, sii_password_encrypted, web_password_encrypted) 
             VALUES ($1, $2, $3, $4, $5)`,
            [newEmpresaId, cifrarOVacio(siiRut ? cleanRut(siiRut) : ''), cifrarOVacio(siiEmail), cifrarOVacio(siiPassword), cifrarOVacio(webPassword)]
        );

        await tx.query(
            `INSERT INTO sucursal (empresa_id, direccion, comuna, ciudad, es_casa_matriz)
             VALUES ($1, $2, $3, $4, TRUE)`,
            [newEmpresaId, texto(direccion) || 'Sin dirección', texto(comuna) || 'Sin especificar', texto(ciudad) || 'Sin especificar']
        );

        if (usuarioId) {
            await tx.query(
                'INSERT INTO audita (usuario_id, empresa_id) VALUES ($1, $2)', 
                [usuarioId, newEmpresaId]
            );
        }

        await tx.query('COMMIT');
        await registrar(req, {
            modulo: 'empresas', accion: 'crear',
            entidad: 'empresa', entidadId: newEmpresaId,
            descripcion: `Empresa creada desde Administración: ${razonSocial.trim()}`,
        });

        res.status(201).json({
            id: newEmpresaId,
            razonSocial,
            success: true,
            message: "Entidad registrada con éxito."
        });

    } catch (err) {
        await tx.query('ROLLBACK');
        console.error('❌ Fallo Crítico en Registro:', err.message);

        if (err.code === '23505') {
            return res.status(409).json({ message: 'El RUT ya existe en los registros maestros.' });
        }

        res.status(500).json({ message: 'Error de integridad al registrar en el búnker.' });
    }
};

// TRANSACCIÓN EN UN SOLO CLIENTE · 02-10-2026
// Antes esta función hacía `pool.query('BEGIN')` y `pool.query('COMMIT')` sobre
// el POOL: cada consulta puede salir por una conexión distinta, así que el
// BEGIN, los INSERT/UPDATE y el COMMIT no formaban una transacción (un error a
// mitad de camino dejaba la mitad guardada), y una conexión podía volver al
// pool con un BEGIN abierto y arrastrar consultas ajenas. Ahora todo pasa por
// un cliente propio que se libera al terminar.
export const updateCompany = async (req, res) => {
    const tx = await pool.connect();
    try { return await updateCompanyEnTx(tx, req, res); }
    finally { tx.release(); }
};

const updateCompanyEnTx = async (tx, req, res) => {
    const { id } = req.params;
    const {
        razonSocial, rut, giro, regimenTributario,
        telefonoCorporativo, emailCorporativo, activo,
        siiRut, siiEmail, siiPassword, webPassword,
        direccion, comuna, ciudad,
        nombreRep, rutRep
    } = req.body;
    const viene = (k) => Object.hasOwn(req.body || {}, k) && req.body[k] !== undefined;
    const texto = (v) => (v === null || v === undefined || String(v).trim() === '' ? null : String(v).trim());

    try {
        // La empresa tiene que ser de la organización de quien edita: con el id
        // de una empresa ajena se le cambiaban los datos y las claves del SII.
        const { rows: mia } = await tx.query(
            'SELECT razon_social FROM empresa WHERE id = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid',
            [id, req.user?.organizacionId || null]);
        if (!mia.length) return res.status(404).json({ success: false, message: 'Empresa no encontrada.' });

        await tx.query('BEGIN');

        // SOLO LO QUE VIENE · 19-10-2026
        // El esquema de edición es parcial, pero acá se escribían SIEMPRE todas
        // las columnas: un campo que no venía quedaba NULL (el `activo` incluido).
        // Mismo arreglo que updateUser del 03-10.
        const sets = [];
        const params = [];
        const poner = (col, val) => { params.push(val); sets.push(`${col} = $${params.length}`); };
        if (viene('razonSocial')) poner('razon_social', String(razonSocial).trim());
        if (viene('rut')) {
            const rutLimpio = cleanRut(rut);
            poner('rut_encrypted', encrypt(rutLimpio));
            poner('rut_hash', generateHash(rutLimpio));
        }
        if (viene('giro')) poner('giro', texto(giro));
        if (viene('regimenTributario')) poner('regimen_tributario', texto(regimenTributario));
        if (viene('telefonoCorporativo')) poner('telefono_corporativo', texto(telefonoCorporativo));
        if (viene('emailCorporativo')) poner('email_corporativo', texto(emailCorporativo));
        if (viene('activo')) poner('activo', activo === true);
        if (viene('nombreRep')) poner('nombre_rep', texto(nombreRep));
        if (viene('rutRep')) {
            const rutRepLimpio = texto(rutRep) ? cleanRut(rutRep) : null;
            poner('rut_rep_encrypted', rutRepLimpio ? encrypt(rutRepLimpio) : null);
            poner('rut_rep_hash', rutRepLimpio ? generateHash(rutRepLimpio) : null);
        }
        if (sets.length) {
            params.push(id);
            await tx.query(`UPDATE empresa SET ${sets.join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id = $${params.length}`, params);
        }

        // Un campo de credencial que no viene NO se pisa: antes un RUT o correo
        // del SII ausente se cifraba como texto vacío y borraba el guardado, y
        // el robot dejaba de poder entrar al portal de esa empresa.
        // 19-10-2026: 57 empresas no tenían fila de credenciales y el UPDATE no
        // encontraba nada: la clave escrita se perdía sin aviso. Ahora se crea
        // (las columnas son NOT NULL: lo vacío va como '', igual que el CRM).
        const siiRutNuevo = texto(siiRut) ? encrypt(cleanRut(siiRut)) : null;
        const siiEmailNuevo = texto(siiEmail) ? encrypt(String(siiEmail).trim()) : null;
        const siiClaveNueva = texto(siiPassword) ? encrypt(String(siiPassword).trim()) : null;
        const webClaveNueva = texto(webPassword) ? encrypt(String(webPassword).trim()) : null;
        if (siiRutNuevo || siiEmailNuevo || siiClaveNueva || webClaveNueva) {
            await tx.query(
                `INSERT INTO empresa_credenciales
                    (empresa_id, sii_rut_encrypted, sii_email_encrypted, sii_password_encrypted, web_password_encrypted)
                 VALUES ($5, COALESCE($1, ''), COALESCE($2, ''), COALESCE($3, ''), COALESCE($4, ''))
                 ON CONFLICT (empresa_id) DO UPDATE SET
                    sii_rut_encrypted = COALESCE($1, empresa_credenciales.sii_rut_encrypted),
                    sii_email_encrypted = COALESCE($2, empresa_credenciales.sii_email_encrypted),
                    sii_password_encrypted = COALESCE($3, empresa_credenciales.sii_password_encrypted),
                    web_password_encrypted = COALESCE($4, empresa_credenciales.web_password_encrypted),
                    updated_at = CURRENT_TIMESTAMP`,
                [siiRutNuevo, siiEmailNuevo, siiClaveNueva, webClaveNueva, id]
            );
        }

        // 220 de 237 empresas no tenían casa matriz: la dirección editada acá se
        // perdía. Si no existe, se crea, con el mismo relleno que el CRM.
        if (viene('direccion') || viene('comuna') || viene('ciudad')) {
            const dir = (v, porDefecto) => texto(v) || porDefecto;
            const upd = await tx.query(
                `UPDATE sucursal
                 SET direccion = $1, comuna = $2, ciudad = $3,
                     updated_at = CURRENT_TIMESTAMP
                 WHERE empresa_id = $4 AND es_casa_matriz = TRUE`,
                [dir(direccion, 'Sin dirección'), dir(comuna, 'Sin especificar'), dir(ciudad, 'Sin especificar'), id]
            );
            if (upd.rowCount === 0) {
                await tx.query(
                    `INSERT INTO sucursal (empresa_id, direccion, comuna, ciudad, es_casa_matriz)
                     VALUES ($1, $2, $3, $4, TRUE)`,
                    [id, dir(direccion, 'Sin dirección'), dir(comuna, 'Sin especificar'), dir(ciudad, 'Sin especificar')]
                );
            }
        }

        await tx.query('COMMIT');

        await registrar(req, {
            modulo: 'empresas', accion: 'editar',
            entidad: 'empresa', entidadId: id,
            descripcion: `Empresa modificada desde Administración: ${viene('razonSocial') ? String(razonSocial).trim() : mia[0].razon_social}`,
            detalle: { campos: Object.keys(req.body || {}).filter((k) => !/password/i.test(k)), cambioClaveSii: !!siiClaveNueva, cambioClaveEmpresa: !!webClaveNueva },
        });

        res.json({
            success: true,
            message: "Empresa actualizada."
        });

    } catch (err) {
        await tx.query('ROLLBACK');
        console.error('❌ Error crítico en updateCompany:', err.message);
        
        if (err.code === '23505') {
            return res.status(409).json({ 
                message: 'Conflicto de Seguridad: El RUT ingresado ya está vinculado a otra entidad.' 
            });
        }
        
        // Sin `details`: es el texto del error de la base.
        res.status(500).json({ 
            message: 'Error de integridad al procesar la actualización.',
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
export const deleteCompany = async (req, res) => {
    const tx = await pool.connect();
    try { return await deleteCompanyEnTx(tx, req, res); }
    finally { tx.release(); }
};

const deleteCompanyEnTx = async (tx, req, res) => {
    const { id } = req.params;

    try {
        await tx.query('BEGIN');
        // Solo empresas de la propia organización (antes bastaba el id), y la
        // bitácora se escribe DESPUÉS de borrar: si el DELETE fallaba quedaba
        // registrada una eliminación que no ocurrió.
        const { rows: previa } = await tx.query(
            'SELECT razon_social FROM empresa WHERE id = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid',
            [id, req.user?.organizacionId || null]);
        const result = previa.length
            ? await tx.query('DELETE FROM empresa WHERE id = $1', [id])
            : { rowCount: 0 };

        if (result.rowCount === 0) {
            await tx.query('ROLLBACK');
            return res.status(404).json({ 
                success: false, 
                message: "El ID de entidad no existe." 
            });
        }

        await tx.query('COMMIT');
        await registrar(req, {
            modulo: 'empresas', accion: 'eliminar',
            entidad: 'empresa', entidadId: id,
            descripcion: `Empresa eliminada: ${previa[0]?.razon_social || id}`,
        });
        res.json({ 
            success: true, 
            message: "La empresa se eliminó." 
        });

    } catch (err) {
        await tx.query('ROLLBACK');
        console.error('❌ Error crítico en la purga:', err.message);
        res.status(500).json({ 
            success: false, 
            message: "Fallo al intentar eliminar el registro.",
        });
    }
};
