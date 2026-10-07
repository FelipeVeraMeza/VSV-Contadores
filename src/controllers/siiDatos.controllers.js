// COMPLETAR LA FICHA CON LOS DATOS DEL SII · 06-10-2026 (punto G)
// Ver src/services/sii/datosEmpresaSii.js.
import { pool } from '../database/db.js';
import { decrypt, encrypt, generateHash } from '../utils/crypto.js';
import { cleanRut } from '../lib/rut.js';
import { registrar, registrarComo } from '../utils/bitacora.js';
import { empresaPermitida } from '../utils/scope.js';
import { leerDatosDelSii, cambiosPropuestos, CAMPOS_SII, ErrorSii } from '../services/sii/datosEmpresaSii.js';

// Lo leído del SII se guarda 20 minutos: «aplicar» usa lo mismo que se mostró,
// sin volver a entrar al SII.
const LEIDO = new Map();
const VIGENCIA_MS = 20 * 60_000;

const descifrar = (v) => { try { return v ? decrypt(v) : null; } catch { return null; } };

async function fichaActual(empresaId, cliente = pool) {
    const { rows: [e] } = await cliente.query(
        `SELECT e.id, e.organizacion_id, e.razon_social, e.giro, e.email_corporativo, e.telefono_corporativo,
                e.nombre_rep, e.rut_encrypted, e.rut_rep_encrypted, c.web_password_encrypted,
                s.direccion, s.comuna
           FROM empresa e
           LEFT JOIN empresa_credenciales c ON c.empresa_id = e.id
           LEFT JOIN LATERAL (SELECT direccion, comuna FROM sucursal
                               WHERE empresa_id = e.id ORDER BY es_casa_matriz DESC NULLS LAST, created_at LIMIT 1) s ON true
          WHERE e.id = $1`, [empresaId]);
    if (e) e.rut_rep = descifrar(e.rut_rep_encrypted);
    return e || null;
}

async function aplicar(empresaId, campos, datos) {
    const elegidos = CAMPOS_SII.filter((c) => campos.includes(c.campo) && c.de(datos));
    if (!elegidos.length) return [];
    const deEmpresa = elegidos.filter((c) => !['direccion', 'comuna', 'rut_rep'].includes(c.campo));
    const rutRep = elegidos.find((c) => c.campo === 'rut_rep');
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        if (deEmpresa.length) {
            const sets = deEmpresa.map((c, i) => `${c.campo} = $${i + 2}`);
            await client.query(`UPDATE empresa SET ${sets.join(', ')}, updated_at = now() WHERE id = $1`,
                [empresaId, ...deEmpresa.map((c) => String(c.de(datos)).slice(0, 250))]);
        }
        // El RUT del representante va cifrado y con su hash, como en la ficha.
        if (rutRep) {
            const limpio = cleanRut(String(rutRep.de(datos)));
            await client.query(`UPDATE empresa SET rut_rep_encrypted = $2, rut_rep_hash = $3, updated_at = now() WHERE id = $1`,
                [empresaId, encrypt(limpio), generateHash(limpio)]);
        }
        // La lista de representantes de la empresa: su principal sigue a la ficha.
        const nombreRep = elegidos.find((c) => c.campo === 'nombre_rep');
        if (nombreRep || rutRep) {
            const limpio = rutRep ? cleanRut(String(rutRep.de(datos))) : null;
            await client.query(
                `UPDATE empresa_representante
                    SET nombre = COALESCE($2, nombre),
                        rut_encrypted = COALESCE($3, rut_encrypted), rut_hash = COALESCE($4, rut_hash), updated_at = now()
                  WHERE empresa_id = $1 AND principal`,
                [empresaId, nombreRep ? String(nombreRep.de(datos)).slice(0, 200) : null,
                 limpio ? encrypt(limpio) : null, limpio ? generateHash(limpio) : null]);
        }
        const dir = elegidos.find((c) => c.campo === 'direccion');
        const com = elegidos.find((c) => c.campo === 'comuna');
        if (dir || com) {
            const { rowCount } = await client.query(
                `UPDATE sucursal SET direccion = COALESCE($2, direccion), comuna = COALESCE($3, comuna), updated_at = now()
                  WHERE id = (SELECT id FROM sucursal WHERE empresa_id = $1 ORDER BY es_casa_matriz DESC NULLS LAST, created_at LIMIT 1)`,
                [empresaId, dir ? dir.de(datos) : null, com ? com.de(datos) : null]);
            if (!rowCount) {
                await client.query(
                    `INSERT INTO sucursal (empresa_id, direccion, comuna, ciudad, es_casa_matriz) VALUES ($1, $2, $3, $3, true)`,
                    [empresaId, dir ? dir.de(datos) : 'Sin dirección', com ? com.de(datos) : null]);
            }
        }
        await client.query('COMMIT');
        return elegidos.map((c) => c.etiqueta);
    } catch (e) {
        await client.query('ROLLBACK').catch(() => {});
        throw e;
    } finally {
        client.release();
    }
}

const responder = (res, e) => {
    if (e instanceof ErrorSii) return res.status(e.status).json({ success: false, message: e.message });
    console.error('❌ [SII datos]', e.message);
    return res.status(500).json({ success: false, message: 'No se pudo leer el SII. Intenta de nuevo en unos minutos.' });
};

/** POST /api/clientes/crm/:empresaId/sii/consultar → qué cambiaría en la ficha. */
export const consultarDatosSii = async (req, res) => {
    try {
        const { empresaId } = req.params;
        if (!(await empresaPermitida(req, empresaId))) return res.status(404).json({ success: false, message: 'No existe esa empresa.' });
        const e = await fichaActual(empresaId);
        const rutEmpresa = descifrar(e?.rut_encrypted);
        const clave = descifrar(e?.web_password_encrypted);
        if (!rutEmpresa || !clave) {
            throw new ErrorSii('Para traer los datos del SII hace falta el RUT de la empresa y su «Clave SII · Empresa» en la ficha.');
        }
        const datos = await leerDatosDelSii({ rutEmpresa, clave });
        LEIDO.set(empresaId, { datos, at: Date.now() });
        await registrar(req, { modulo: 'clientes', accion: 'sii_datos_consultar', entidad: 'empresa', entidadId: empresaId, descripcion: 'Consulta de datos de la empresa en el SII.' });
        return res.json({ success: true, datos, cambios: cambiosPropuestos(e, datos) });
    } catch (e) { return responder(res, e); }
};

/** POST /api/clientes/crm/:empresaId/sii/aplicar { campos } → aplica lo elegido. */
export const aplicarDatosSii = async (req, res) => {
    try {
        const { empresaId } = req.params;
        if (!(await empresaPermitida(req, empresaId))) return res.status(404).json({ success: false, message: 'No existe esa empresa.' });
        const leido = LEIDO.get(empresaId);
        if (!leido || Date.now() - leido.at > VIGENCIA_MS) throw new ErrorSii('Vuelve a consultar el SII: la lectura anterior venció.', 409);
        const campos = Array.isArray(req.body?.campos) ? req.body.campos.map(String) : [];
        const aplicados = await aplicar(empresaId, campos, leido.datos);
        await registrar(req, {
            modulo: 'clientes', accion: 'sii_datos_aplicar', entidad: 'empresa', entidadId: empresaId,
            descripcion: aplicados.length ? `Datos del SII aplicados: ${aplicados.join(', ')}.` : 'No se aplicó ningún dato del SII.',
        });
        return res.json({ success: true, aplicados });
    } catch (e) { return responder(res, e); }
};

/**
 * Al crear un cliente con su clave de empresa: completa en segundo plano SOLO
 * los campos vacíos (nunca pisa lo que se escribió a mano). No lanza: si el SII
 * falla, el cliente queda creado igual y el motivo queda en la bitácora.
 */
export function completarDesdeSiiEnFondo(empresaId, usuario) {
    setImmediate(async () => {
        const anotar = registrarComo(usuario);
        try {
            const e = await fichaActual(empresaId);
            const rutEmpresa = descifrar(e?.rut_encrypted);
            const clave = descifrar(e?.web_password_encrypted);
            if (!rutEmpresa || !clave) return;
            const datos = await leerDatosDelSii({ rutEmpresa, clave });
            const cambios = cambiosPropuestos(e, datos, { soloVacios: true });
            const aplicados = await aplicar(empresaId, cambios.map((c) => c.campo), datos);
            await anotar({
                modulo: 'clientes', accion: 'sii_datos_auto', entidad: 'empresa', entidadId: empresaId,
                descripcion: aplicados.length ? `Cliente nuevo completado con el SII: ${aplicados.join(', ')}.` : 'Cliente nuevo: el SII no aportó datos que faltaran.',
            });
        } catch (err) {
            await anotar({
                modulo: 'clientes', accion: 'sii_datos_auto', entidad: 'empresa', entidadId: empresaId, resultado: 'error',
                descripcion: `No se pudieron traer los datos del SII: ${err.message}`,
            }).catch(() => {});
        }
    });
}
