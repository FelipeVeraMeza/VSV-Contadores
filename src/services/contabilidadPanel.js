// ============================================================================
// PANEL GENERAL DE CONTABILIDAD · LECTURA · 23-12-2026
// ----------------------------------------------------------------------------
// Una fila por empresa con lo mismo que su propio dashboard: ventas, compras,
// honorarios, qué falta contabilizar y cómo está con el SII. La base suma: traer
// los documentos de toda la cartera al navegador no escala.
//
// LAS REGLAS SON LAS DE src/lib/documento.js, escritas en SQL:
//   · el mes de un documento es el mes SII (documentoEnRango);
//   · está contabilizado si hay un comprobante con su clave completa: empresa,
//     clase, tipo, folio y RUT (claveDocumento);
//   · el total lleva el IVA derivado si vino en cero (calcularMontos), y la nota
//     de crédito resta.
// qa/casos/contabilidad-todas.test.mjs compara este SQL contra esas funciones
// con documentos al azar: si alguien cambia una regla en un solo lado, falla.
//
// Solo lee.
// ============================================================================
import { pool } from '../database/db.js';
import { decrypt } from '../utils/crypto.js';
import { esRangoDeMeses } from '../lib/documento.js';
import { situacionSii, tipoDeFallaGuardada, motivoLegible } from '../lib/panelContable.js';
import { huellaDeClave } from '../utils/credencialesSii.js';

const RUT_LIMPIO = (col) => `regexp_replace(upper(coalesce(${col}, '')), '[^0-9K]', '', 'g')`;
const DIA = `(d.fecha_emision AT TIME ZONE 'UTC')::date`;

const TOTAL = `(CASE WHEN d.tipo_dte = 61 THEN -1 ELSE 1 END) * (
        coalesce(d.monto_neto, 0) + CASE WHEN d.tipo_dte IN (34, 110) THEN 0
            WHEN coalesce(d.monto_iva, 0) > 0 THEN d.monto_iva
            ELSE floor(coalesce(d.monto_neto, 0) * 0.19 + 0.5) END)`;

// Las tablas de la firma no guardan el mes SII: ahí el mes es el de emisión.
const libro = ({ tabla, clase, rut, firma }) => `
    SELECT ${firma ? '$2::uuid' : 'd.empresa_id'} AS empresa_id, '${clase}'::text AS clase, d.tipo_dte, d.folio,
           ${RUT_LIMPIO(`d.${rut}`)} AS rut, ${DIA} AS dia,
           ${firma ? `to_char(${DIA}, 'YYYY-MM')` : `coalesce(to_char(d.periodo_tributario, 'YYYY-MM'), to_char(${DIA}, 'YYYY-MM'))`} AS mes,
           ${TOTAL} AS total
      FROM ${tabla} d
     ${firma
        ? `LEFT JOIN empresa e ON e.id = d.empresa_id
     WHERE $2::uuid IS NOT NULL AND (d.empresa_id IS NULL OR e.organizacion_id IS NOT DISTINCT FROM $3::uuid)`
        : `WHERE d.empresa_id = ANY($1::uuid[]) AND d.empresa_id IS DISTINCT FROM $2::uuid`}`;

const SQL_DOCUMENTOS = `
    WITH docs AS (
        ${[
        libro({ tabla: 'documentos_emitidos_empresa', clase: 'venta', rut: 'rut_cliente' }),
        libro({ tabla: 'documentos_recibidos_empresa', clase: 'compra', rut: 'rut_proveedor' }),
        libro({ tabla: 'documentos_emitidos', clase: 'venta', rut: 'rut_cliente', firma: true }),
        libro({ tabla: 'documentos_recibidos', clase: 'compra', rut: 'rut_proveedor', firma: true }),
    ].join('\n        UNION ALL\n')}
    ), en_rango AS (
        SELECT docs.*, EXISTS (
                   SELECT 1 FROM comprobantes c
                    WHERE c.empresa_id = docs.empresa_id AND c.clase = docs.clase AND c.folio = docs.folio
                      AND coalesce(c.tipo_dte, 0) = coalesce(docs.tipo_dte, 0)
                      AND ${RUT_LIMPIO('c.rut_contraparte')} = docs.rut) AS hecho
          FROM docs
         WHERE CASE WHEN $4::boolean THEN mes BETWEEN left($5, 7) AND left($6, 7)
                    ELSE dia BETWEEN $5::date AND $6::date END
    )
    SELECT empresa_id, clase, mes, count(*)::int AS docs, count(*) FILTER (WHERE hecho)::int AS hechos,
           count(*) FILTER (WHERE NOT hecho AND tipo_dte IN (56, 61))::int AS notas_pendientes,
           coalesce(sum(total), 0)::float8 AS monto,
           coalesce(sum(total) FILTER (WHERE NOT hecho), 0)::float8 AS monto_pendiente
      FROM en_rango GROUP BY 1, 2, 3`;

// LA HISTORIA DE LAS EXTRACCIONES sale de dos partes que ya se escriben solas:
//   · la bitácora: «Extraer del SII» de Contabilidad, de una empresa o de todas;
//   · el historial del F29: lo que se extrajo desde Declaraciones.
// El F29 también anota lo que bajó Contabilidad («origen: contabilidad»): si la
// bitácora ya lo tiene, esa copia no se cuenta dos veces.
// `huella`: con qué clave se probó. `entro`: si de verdad se entró al SII (el F29
// también anota cuando recalcula con lo ya descargado, y eso no prueba la clave).
const SQL_EXTRACCIONES = `
    SELECT b.id, b.entidad_id::uuid AS empresa_id, b.created_at AS at, b.usuario_nombre AS usuario,
           b.resultado = 'ok' AS ok, b.resultado, b.detalle->>'falla' AS tipo, b.detalle->>'motivo' AS motivo,
           b.detalle->>'desde' AS desde, b.detalle->>'hasta' AS hasta,
           CASE WHEN b.detalle->>'lote' = 'true' THEN 'todas' ELSE 'contabilidad' END AS origen,
           (b.detalle->>'compras')::int AS compras, (b.detalle->>'ventas')::int AS ventas,
           (b.detalle->>'honorarios')::int AS honorarios, (b.detalle->>'omitidos')::int AS omitidos,
           b.detalle->>'huella' AS huella, true AS entro
      FROM bitacora_sistema b
     WHERE b.modulo = 'contabilidad' AND b.accion = 'extraer_sii' AND b.entidad = 'empresa'
       AND b.organizacion_id IS NOT DISTINCT FROM $1::uuid
    UNION ALL
    SELECT ev.id, d.empresa_id, ev.created_at, ev.usuario_nombre,
           coalesce(ev.detalle->>'error', 'false') <> 'true' AND av.texto IS NULL,
           CASE WHEN ev.detalle->>'error' = 'true' THEN 'error' WHEN av.texto IS NOT NULL THEN 'parcial' ELSE 'ok' END,
           CASE WHEN ev.detalle->>'error' = 'true' THEN ev.detalle->>'falla' WHEN av.texto IS NOT NULL THEN 'incompleta' END,
           CASE WHEN ev.detalle->>'error' = 'true' THEN ev.motivo ELSE av.texto END,
           to_char(d.periodo, 'YYYY-MM'), to_char(d.periodo, 'YYYY-MM'),
           CASE WHEN ev.detalle->>'origen' = 'contabilidad' THEN 'contabilidad' ELSE 'f29' END,
           (ev.detalle->>'compras')::int, (ev.detalle->>'ventas')::int,
           CASE WHEN jsonb_typeof(ev.detalle->'honorarios') = 'number' THEN (ev.detalle->>'honorarios')::int END,
           (ev.detalle->>'omitidos')::int, ev.detalle->>'huella', coalesce(ev.detalle->>'reutilizado', 'false') <> 'true'
      FROM f29_evento ev JOIN f29_declaracion d ON d.id = ev.declaracion_id
      LEFT JOIN LATERAL (
            SELECT string_agg(a, ' ') AS texto FROM jsonb_array_elements_text(
                CASE WHEN jsonb_typeof(ev.detalle->'avisos') = 'array' THEN ev.detalle->'avisos' ELSE '[]'::jsonb END) a) av ON true
     WHERE ev.tipo = 'extraccion' AND d.organizacion_id IS NOT DISTINCT FROM $1::uuid
       AND NOT (coalesce(ev.detalle->>'origen', '') = 'contabilidad' AND EXISTS (
            SELECT 1 FROM bitacora_sistema b
             WHERE b.entidad = 'empresa' AND b.entidad_id = d.empresa_id::text AND b.accion = 'extraer_sii'
               AND b.created_at BETWEEN ev.created_at - interval '30 minutes' AND ev.created_at + interval '30 minutes'))`;

/** Las mismas empresas del selector de arriba: activas en cartera, más la principal. */
export const empresasDelPanel = async ({ organizacionId, visibles = null, soloIds = null }, db = pool) => {
    const { rows } = await db.query(
        `SELECT e.id, e.razon_social, e.es_principal, e.rut_encrypted, c.web_password_encrypted, c.updated_at AS clave_at
           FROM empresa e LEFT JOIN empresa_credenciales c ON c.empresa_id = e.id
          WHERE e.organizacion_id IS NOT DISTINCT FROM $1::uuid
            AND (e.es_principal IS TRUE OR (e.en_cartera IS NOT FALSE AND e.activo IS NOT FALSE))
            AND ($2::uuid[] IS NULL OR e.id = ANY($2::uuid[]))
            AND ($3::uuid[] IS NULL OR e.id = ANY($3::uuid[]))
          ORDER BY e.es_principal DESC NULLS LAST, e.razon_social`,
        [organizacionId || null, visibles, soloIds]);
    const abierto = (v) => { try { return String((v && decrypt(v)) || '').trim(); } catch { return ''; } };
    return rows.map(e => {
        const rut = abierto(e.rut_encrypted);
        return {
            empresaId: e.id, razonSocial: e.razon_social, esPrincipal: e.es_principal === true,
            rut: rut || null, tieneClave: Boolean(abierto(e.web_password_encrypted)), claveCambiadaAt: e.clave_at || null,
            huella: huellaDeClave(e.web_password_encrypted),
        };
    });
};

// La última extracción de cada empresa y el último rechazo de la clave que siga
// en pie: uno posterior a la última vez que se entró bien.
const leerUltimas = async (organizacionId, ids, db) => (await db.query(
    `SELECT u.*, r.at AS rechazo_at, r.huella AS rechazo_huella FROM (
        SELECT empresa_id, max(at) FILTER (WHERE ok) AS ultima_ok, max(at) FILTER (WHERE resultado <> 'error' AND entro) AS entro_at,
               (array_agg(to_jsonb(x) ORDER BY at DESC))[1] AS ultima,
               (array_agg(to_jsonb(x) ORDER BY at DESC) FILTER (WHERE tipo = 'clave' AND coalesce(motivo, '') !~* 'm[aá]ximo de sesiones'))[1] AS clave
          FROM (${SQL_EXTRACCIONES}) x WHERE empresa_id = ANY($2::uuid[]) GROUP BY 1) u
       LEFT JOIN LATERAL (
            SELECT (u.clave->>'at')::timestamptz AS at, u.clave->>'huella' AS huella
             WHERE u.clave IS NOT NULL AND (u.entro_at IS NULL OR (u.clave->>'at')::timestamptz > u.entro_at)) r ON true`,
    [organizacionId || null, ids])).rows;

const situacionDe = (e, r) => situacionSii({
    ...e, tieneRut: Boolean(e.rut), ultima: r?.ultima || null,
    rechazo: r?.rechazo_at ? { at: r.rechazo_at, huella: r.rechazo_huella } : null,
});

/** Las empresas del panel con su situación, sin sumar documentos: para decidir a cuáles se les extrae. */
export const empresasConSituacion = async (filtro, db = pool) => {
    const empresas = await empresasDelPanel(filtro, db);
    if (!empresas.length) return [];
    const de = new Map((await leerUltimas(filtro.organizacionId, empresas.map(e => e.empresaId), db)).map(r => [r.empresa_id, r]));
    return empresas.map(e => ({ ...e, situacion: situacionDe(e, de.get(e.empresaId)) }));
};

/**
 * EL LOTE QUE SE CORTÓ (24-12-2026): se lanzó y nunca se anotó su final, porque el
 * servidor se reinició (un despliegue). Vivía solo en memoria: si nadie tenía la
 * pantalla abierta, no se enteraba nadie. Se da por cortado a los 15 minutos sin
 * terminar ninguna empresa, y se deja de ofrecer a los 3 días.
 */
export const leerCorte = async (organizacionId, db = pool) => {
    const { rows: [l] } = await db.query(
        `SELECT b.created_at AS at, b.usuario_nombre AS usuario, b.detalle FROM bitacora_sistema b
          WHERE b.modulo = 'contabilidad' AND b.accion = 'extraer_todas' AND b.organizacion_id IS NOT DISTINCT FROM $1::uuid
            AND b.created_at > now() - interval '3 days'
          ORDER BY b.created_at DESC LIMIT 1`, [organizacionId || null]);
    const pedidas = l?.detalle?.empresas;
    if (!Array.isArray(pedidas)) return null;
    const { rows } = await db.query(
        `SELECT accion, entidad_id, created_at > now() - interval '15 minutes' AS reciente FROM bitacora_sistema
          WHERE modulo = 'contabilidad' AND accion IN ('extraer_todas', 'extraer_todas_fin', 'extraer_sii') AND created_at >= $2
            AND organizacion_id IS NOT DISTINCT FROM $1::uuid AND (accion <> 'extraer_sii' OR detalle->>'lote' = 'true')`,
        [organizacionId || null, l.at]);
    if (rows.some(r => r.accion === 'extraer_todas_fin' || r.reciente)) return null;
    const hechas = new Set(rows.map(r => r.entidad_id));
    const faltan = pedidas.filter(id => !hechas.has(id));
    return faltan.length ? { at: l.at, usuario: l.usuario, desde: l.detalle.desde, hasta: l.detalle.hasta, total: pedidas.length, faltan } : null;
};

export const leerPanel = async ({ organizacionId, visibles = null, desde, hasta }, db = pool) => {
    const empresas = await empresasDelPanel({ organizacionId, visibles }, db);
    if (!empresas.length) return { empresas: [], meses: [] };
    const ids = empresas.map(e => e.empresaId);
    const firma = empresas.find(e => e.esPrincipal)?.empresaId || null;

    const [docs, hon, gastos, ext] = await Promise.all([
        db.query(SQL_DOCUMENTOS, [ids, firma, organizacionId || null, esRangoDeMeses(desde, hasta), desde, hasta]),
        db.query(
            `SELECT empresa_id, to_char(fecha, 'YYYY-MM') AS mes, count(*)::int AS n,
                    count(*) FILTER (WHERE comprobante_id IS NULL)::int AS pendientes, coalesce(sum(monto_bruto), 0)::float8 AS monto
               FROM honorario_recibido
              WHERE empresa_id = ANY($1::uuid[]) AND NOT anulada AND fecha BETWEEN $2::date AND $3::date
              GROUP BY 1, 2`, [ids, desde, hasta]),
        db.query(
            `SELECT empresa_id, sum(cantidad)::int AS n, sum(total)::float8 AS monto
               FROM gasto_menor_envio WHERE empresa_id = ANY($1::uuid[]) AND estado = 'pendiente' GROUP BY 1`, [ids]),
        leerUltimas(organizacionId, ids, db),
    ]);
    const extDe = new Map(ext.map(r => [r.empresa_id, r]));

    const filas = new Map(empresas.map(e => [e.empresaId, {
        ...e, docsVentas: 0, docsCompras: 0, montoVentas: 0, montoCompras: 0, docs: 0, contabilizados: 0, pendientes: 0,
        montoPendiente: 0, notasPendientes: 0, honorarios: 0, honorariosPendientes: 0, montoHonorarios: 0,
        gastosPendientes: 0, montoGastos: 0, ultima: null, ultimaOk: null,
    }]));
    const meses = new Map();
    const mesDe = (m) => {
        if (!meses.has(m)) meses.set(m, { periodo: m, ventas: 0, montoVentas: 0, compras: 0, montoCompras: 0, honorarios: 0, montoHonorarios: 0, pendientes: 0, conDocs: new Set() });
        return meses.get(m);
    };
    for (const r of docs.rows) {
        const f = filas.get(r.empresa_id), m = mesDe(r.mes);
        const esVenta = r.clase === 'venta';
        f[esVenta ? 'docsVentas' : 'docsCompras'] += r.docs;
        f[esVenta ? 'montoVentas' : 'montoCompras'] += r.monto;
        f.docs += r.docs; f.contabilizados += r.hechos; f.pendientes += r.docs - r.hechos;
        f.montoPendiente += r.monto_pendiente; f.notasPendientes += r.notas_pendientes;
        m[esVenta ? 'ventas' : 'compras'] += r.docs;
        m[esVenta ? 'montoVentas' : 'montoCompras'] += r.monto;
        m.pendientes += r.docs - r.hechos; m.conDocs.add(r.empresa_id);
    }
    for (const r of hon.rows) {
        const f = filas.get(r.empresa_id), m = mesDe(r.mes);
        f.honorarios += r.n; f.honorariosPendientes += r.pendientes; f.montoHonorarios += r.monto;
        m.honorarios += r.n; m.montoHonorarios += r.monto; m.conDocs.add(r.empresa_id);
    }
    for (const r of gastos.rows) Object.assign(filas.get(r.empresa_id), { gastosPendientes: r.n, montoGastos: r.monto });
    for (const r of ext) {
        const f = filas.get(r.empresa_id), u = r.ultima;
        f.ultimaOk = r.ultima_ok;
        f.ultima = { at: u.at, ok: u.ok, parcial: u.resultado === 'parcial', tipo: u.ok ? null : tipoDeFallaGuardada(u.motivo, u.tipo), motivo: motivoLegible(u.motivo), desde: u.desde, hasta: u.hasta, usuario: u.usuario, origen: u.origen };
    }
    return {
        // La huella y la fecha de la clave se quedan en el servidor.
        empresas: [...filas.values()].map(({ tieneClave, claveCambiadaAt, huella, ...f }) => ({
            ...f, situacion: situacionDe({ ...f, tieneClave, claveCambiadaAt, huella }, extDe.get(f.empresaId)),
        })),
        meses: [...meses.values()].map(({ conDocs, ...m }) => ({ ...m, empresas: conDocs.size })).sort((a, b) => b.periodo.localeCompare(a.periodo)),
    };
};

/**
 * EL REGISTRO: cada extracción (quién, cuándo, qué meses, qué trajo o por qué
 * falló) y cada cambio de clave. Nunca trae la clave.
 * `ver`: todo | fallas | claves
 */
export const leerRegistro = async ({ organizacionId, visibles = null, empresaId = null, ver = 'todo', buscar = '', limite = 50, pagina = 0 }, db = pool) => {
    const tope = Math.min(200, Math.max(1, limite));
    const { rows } = await db.query(
        `SELECT x.*, e.razon_social FROM (
            ${SQL_EXTRACCIONES}
            UNION ALL
            SELECT b.id, b.entidad_id::uuid, b.created_at, b.usuario_nombre, true, 'clave', NULL, b.descripcion,
                   NULL, NULL, 'clave', NULL, NULL, NULL, NULL, NULL, false
              FROM bitacora_sistema b
             WHERE b.accion = 'cambiar_clave_sii' AND b.entidad = 'empresa' AND b.organizacion_id IS NOT DISTINCT FROM $1::uuid
         ) x JOIN empresa e ON e.id = x.empresa_id
          WHERE e.organizacion_id IS NOT DISTINCT FROM $1::uuid
            AND ($2::uuid[] IS NULL OR x.empresa_id = ANY($2::uuid[]))
            AND ($3::uuid IS NULL OR x.empresa_id = $3::uuid)
            AND ($4 = 'todo' OR ($4 = 'claves' AND x.resultado = 'clave') OR ($4 = 'fallas' AND x.resultado IN ('error', 'parcial')))
            AND ($5 = '' OR strpos(lower(e.razon_social), lower($5)) > 0)
          ORDER BY x.at DESC LIMIT $6 OFFSET $7`,
        [organizacionId || null, visibles, empresaId, ver, String(buscar || '').trim().slice(0, 80), tope + 1, Math.max(0, pagina) * tope]);
    return {
        hayMas: rows.length > tope,
        registro: rows.slice(0, tope).map(r => ({
            id: r.id, empresaId: r.empresa_id, razonSocial: r.razon_social, at: r.at, usuario: r.usuario || 'Sistema', resultado: r.resultado,
            tipo: ['error', 'parcial'].includes(r.resultado) ? tipoDeFallaGuardada(r.motivo, r.tipo) : null, motivo: motivoLegible(r.motivo), desde: r.desde, hasta: r.hasta, origen: r.origen,
            compras: r.compras, ventas: r.ventas, honorarios: r.honorarios, omitidos: r.omitidos,
        })),
    };
};
