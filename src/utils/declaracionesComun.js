// ============================================================================
// LO QUE COMPARTEN LOS MÓDULOS IVA (F29) Y PREVIRED · 20-10-2026
// ----------------------------------------------------------------------------
// Parámetros (feriados, UTM, tasa de retención), el recorte de qué empresas ve
// cada usuario y el registro del historial. Va en un solo lugar para que los
// dos módulos no puedan contradecirse en lo que es «su mundo»: un usuario ve
// las empresas de SU organización y, si entra «desde cero», solo las que tiene
// asignadas. Es la misma regla de src/utils/scope.js; acá se aplica a las
// tablas nuevas.
// ============================================================================
import { pool } from '../database/db.js';
import { empresasVisibles } from './scope.js';
import { periodoValido } from '../lib/declaraciones.js';

/** 'YYYY-MM' del query/body, o null. */
export const leerPeriodo = (v) => periodoValido(v);

/** '2026-09' → '2026-09-01' para Postgres. */
export const fechaPeriodo = (periodo) => `${periodo}-01`;

// ---------------------------------------------------------------------------
// FERIADOS · se leen una vez por hora: cambian por ley, no a cada rato.
// ---------------------------------------------------------------------------
let feriadosCache = null;
let feriadosLeidos = 0;
export const feriados = async () => {
    if (feriadosCache && Date.now() - feriadosLeidos < 3600_000) return feriadosCache;
    try {
        const { rows } = await pool.query(`SELECT to_char(fecha, 'YYYY-MM-DD') AS f FROM feriado`);
        feriadosCache = new Set(rows.map(r => r.f));
        feriadosLeidos = Date.now();
    } catch {
        // Sin la tabla (migración pendiente) se calcula solo con fines de semana.
        feriadosCache = new Set();
    }
    return feriadosCache;
};

// ---------------------------------------------------------------------------
// INDICADORES · UTM y UF del mes, desde los parámetros de Remuneraciones
// ---------------------------------------------------------------------------
export const indicadoresDe = async (periodo) => {
    const { rows } = await pool.query(
        `SELECT utm, uf, tope_imponible_afp_uf, tope_imponible_cesantia_uf
           FROM rem_parametro_previsional WHERE periodo = $1::date`,
        [fechaPeriodo(periodo)]);
    const r = rows[0];
    return r ? {
        utm: Number(r.utm) || null,
        uf: Number(r.uf) || null,
        topeAfpUf: Number(r.tope_imponible_afp_uf) || null,
        topeCesantiaUf: Number(r.tope_imponible_cesantia_uf) || null,
    } : { utm: null, uf: null, topeAfpUf: null, topeCesantiaUf: null };
};

/** Los últimos parámetros conocidos en o antes del periodo (para topes). */
export const parametrosVigentes = async (periodo) => {
    const { rows } = await pool.query(
        `SELECT * FROM rem_parametro_previsional WHERE periodo <= $1::date ORDER BY periodo DESC LIMIT 1`,
        [fechaPeriodo(periodo)]);
    return rows[0] || null;
};

export const tasaRetencionDe = async (anio) => {
    try {
        const { rows } = await pool.query(
            `SELECT tasa_retencion_honorarios FROM parametro_tributario_anual
              WHERE anio <= $1 ORDER BY anio DESC LIMIT 1`, [Number(anio)]);
        return rows[0] ? Number(rows[0].tasa_retencion_honorarios) : 0;
    } catch { return 0; }
};

// ---------------------------------------------------------------------------
// SU MUNDO · qué empresas puede ver este usuario
// ---------------------------------------------------------------------------
/**
 * Fragmento SQL + parámetros para acotar una consulta a lo que el usuario ve.
 * `alias` es la tabla con empresa_id y organizacion_id (la declaración o la
 * planilla). `desde` es el número del primer parámetro libre.
 *
 *   const s = await alcance(req, 'd', 2);
 *   pool.query(`… WHERE d.periodo = $1 AND ${s.sql}`, [periodo, ...s.params])
 */
export const alcance = async (req, alias, desde) => {
    const org = req.user?.organizacionId || null;
    const visibles = await empresasVisibles(req);
    if (visibles === null) {
        return { sql: `${alias}.organizacion_id IS NOT DISTINCT FROM $${desde}::uuid`, params: [org] };
    }
    return {
        sql: `${alias}.organizacion_id IS NOT DISTINCT FROM $${desde}::uuid AND ${alias}.empresa_id = ANY($${desde + 1}::uuid[])`,
        params: [org, visibles],
    };
};

/**
 * Trae una fila de `tabla` por id SOLO si es del mundo del usuario. null = 404.
 * Nunca «sin filtro»: una declaración de otra organización simplemente no existe.
 */
export const filaPermitida = async (req, tabla, id) => {
    if (!/^[0-9a-f-]{36}$/i.test(String(id || ''))) return null;
    const s = await alcance(req, 't', 2);
    const { rows } = await pool.query(
        `SELECT t.* FROM ${tabla} t WHERE t.id = $1::uuid AND ${s.sql}`,
        [id, ...s.params]);
    return rows[0] || null;
};

/** Quienes pueden ser responsables: el equipo activo de la organización. */
export const equipoDe = async (req) => {
    const { rows } = await pool.query(
        `SELECT id, nombre FROM usuario
          WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid AND activo AND rol::text <> 'Cliente'
          ORDER BY nombre`, [req.user?.organizacionId || null]);
    return rows;
};

// ---------------------------------------------------------------------------
// HISTORIAL
// ---------------------------------------------------------------------------
export const anotarEvento = async (cliente, tabla, columna, id, req, {
    tipo, desde = null, hasta = null, motivo = null, detalle = null, organizacionId = undefined,
} = {}) => {
    const db = cliente || pool;
    try {
        await db.query(
            `INSERT INTO ${tabla} (${columna}, organizacion_id, tipo, estado_desde, estado_hasta, motivo, detalle, usuario_id, usuario_nombre)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
            [id, organizacionId !== undefined ? organizacionId : (req?.user?.organizacionId || null),
             tipo, desde, hasta, motivo ? String(motivo).slice(0, 1000) : null,
             detalle ? JSON.stringify(detalle) : null,
             req?.user?.usuarioId || null, req?.user?.nombre || (req ? null : 'Sistema')]);
    } catch (e) {
        // Dentro de una transacción el error tiene que subir: un cambio sin su
        // rastro no se guarda. Fuera de una, se avisa y se sigue.
        if (cliente) throw e;
        console.error(`⚠️ [${tabla}] No se pudo anotar el evento: ${e.message}`);
    }
};

export const anotarF29 = (cliente, id, req, datos) => anotarEvento(cliente, 'f29_evento', 'declaracion_id', id, req, datos);
export const anotarPrevired = (cliente, id, req, datos) => anotarEvento(cliente, 'previred_evento', 'planilla_id', id, req, datos);

/**
 * ¿Es razonable esta fecha de pago? Devuelve el motivo si no, o null.
 * QA 22-10-2026: el servidor aceptaba cualquier fecha —una de 2030 o una de
 * antes del mes declarado— y con ella se calcula «pagado fuera de plazo».
 */
export const errorFechaPago = (fecha, periodo) => {
    if (!fecha) return null;
    const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
    if (fecha > hoy) return 'La fecha de pago no puede ser futura.';
    if (periodo && fecha < `${periodo}-01`) return 'La fecha de pago es anterior al mes que se declara.';
    return null;
};

/** Correos de aviso de una empresa: los de la ficha o el corporativo. */
export const correosDeAviso = (fila) => {
    const crudo = [fila.correos_aviso, fila.email_corporativo].find(v => v && String(v).trim()) || '';
    return [...new Set(String(crudo).split(/[;,\s]+/).map(c => c.trim().toLowerCase())
        .filter(c => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(c)))];
};

/** Entero en pesos desde lo que mande la pantalla ('1.234.567', 1234567, ''). */
export const aEntero = (v) => {
    if (v === null || v === undefined || v === '') return 0;
    if (typeof v === 'number') return Number.isFinite(v) ? Math.round(v) : 0;
    const s = String(v).trim();
    // Con coma decimal (tasas: '0,25') se respeta el decimal; en montos el punto es de miles.
    if (/^-?\d+,\d+$/.test(s)) return Math.round(Number(s.replace(',', '.')));
    const x = Number(s.replace(/\./g, '').replace(',', '.'));
    return Number.isFinite(x) ? Math.round(x) : 0;
};

/**
 * Una TASA en %: '0,25', '0.25' y '1.125' son decimales, nunca miles. Va aparte
 * de aDecimal porque '0.125' leído con regla de miles sería 125 %.
 */
export const aTasa = (v) => {
    if (v === null || v === undefined || v === '') return 0;
    const x = typeof v === 'number' ? v : Number(String(v).trim().replace(',', '.'));
    return Number.isFinite(x) ? x : 0;
};

/** Un monto con decimales (UTM, UF): '69.200', '69.200,50' y 69200.5. */
export const aDecimal = (v) => {
    if (v === null || v === undefined || v === '') return 0;
    if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
    const s = String(v).trim();
    let x;
    if (/,\d+$/.test(s)) x = Number(s.replace(/\./g, '').replace(',', '.'));      // 69.200,50
    else if (/^\d{1,3}(\.\d{3})+$/.test(s)) x = Number(s.replace(/\./g, ''));     // 69.200 (miles)
    else x = Number(s);                                                           // 0.25
    return Number.isFinite(x) ? x : 0;
};
