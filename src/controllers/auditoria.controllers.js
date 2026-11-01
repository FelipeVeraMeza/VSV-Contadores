// ============================================================================
// AUDITORÍA · leer la bitácora (RF-14.4, RNF-9.2)
// ----------------------------------------------------------------------------
// `bitacora_sistema` se escribe desde el 31-07-2026 (utils/bitacora.js) pero no
// había forma de LEERLA sin entrar a la base. Esto la expone, solo para
// administradores y solo de su organización.
//
// SOLO LECTURA, a propósito: el historial es append-only (RNF-9.3). Acá no hay
// PUT ni DELETE, y no se agregan.
//
// `detalle` no se devuelve en la lista: puede traer destinatarios o montos y
// la lista no lo necesita. `utils/bitacora.js` ya prohíbe guardar claves ahí.
// ============================================================================
import { pool } from '../database/db.js';

const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const MAX = 200;

export const listarAuditoria = async (req, res) => {
    try {
        const { desde, hasta, modulo, usuario, q } = req.query;
        const limite = Math.min(Math.max(parseInt(req.query.limite, 10) || 50, 1), MAX);
        const params = [req.user?.organizacionId || null];
        const where = ['b.organizacion_id IS NOT DISTINCT FROM $1::uuid'];

        // Las fechas son días de Chile: «hasta 2026-10-31» incluye ese día entero.
        if (desde && FECHA.test(desde)) {
            params.push(desde);
            where.push(`b.created_at >= ($${params.length}::date::timestamp AT TIME ZONE 'America/Santiago')`);
        }
        if (hasta && FECHA.test(hasta)) {
            params.push(hasta);
            where.push(`b.created_at < (($${params.length}::date + 1)::timestamp AT TIME ZONE 'America/Santiago')`);
        }
        if (typeof modulo === 'string' && modulo.trim()) {
            params.push(modulo.trim().toLowerCase().slice(0, 40));
            where.push(`b.modulo = $${params.length}`);
        }
        if (typeof usuario === 'string' && usuario.trim()) {
            params.push(`%${usuario.trim().slice(0, 80)}%`);
            where.push(`b.usuario_nombre ILIKE $${params.length}`);
        }
        if (typeof q === 'string' && q.trim()) {
            params.push(`%${q.trim().slice(0, 120)}%`);
            where.push(`(b.descripcion ILIKE $${params.length} OR b.accion ILIKE $${params.length})`);
        }

        const filtro = where.join(' AND ');
        const [lista, conteo] = await Promise.all([
            pool.query(
                `SELECT b.id, b.created_at AS fecha, b.usuario_nombre, b.usuario_rol, b.modulo,
                        b.accion, b.entidad, b.descripcion, b.resultado
                   FROM bitacora_sistema b
                  WHERE ${filtro}
                  ORDER BY b.created_at DESC
                  LIMIT ${limite}`, params),
            pool.query(`SELECT count(*)::int AS n FROM bitacora_sistema b WHERE ${filtro}`, params),
        ]);

        return res.json({ success: true, eventos: lista.rows, total: conteo.rows[0].n, limite });
    } catch (error) {
        console.error('❌ Error leyendo la auditoría:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo leer la auditoría.' });
    }
};
