// ============================================================================
// VALIDAR EL SQL DE LOS MÓDULOS IVA (F29) Y PREVIRED · 20-10-2026
// ----------------------------------------------------------------------------
//   node qa/validar-sql-declaraciones.mjs
//
// `node --check` y `vite build` no ven lo que vive dentro de los strings SQL:
// un nombre de columna o un tipo mal deducido revientan recién en producción.
// Acá cada consulta se PREPARA contra Postgres —valida tablas, columnas y la
// deducción de tipos— y se descarta con DEALLOCATE. No ejecuta ni escribe nada.
//
// Las consultas con piezas dinámicas se arman con la misma lógica del código
// (mismas listas de columnas), para que el validador no se quede atrás.
// Necesita la migración 2026-10-20_modulos_iva_previred.sql aplicada.
// ============================================================================
import { pool } from '../src/database/db.js';
import { CAMPOS_ENTRADA_F29 } from '../src/lib/f29Calculo.js';

const CALCULADOS = ['remanente_reajustado', 'credito_fiscal', 'iva_determinado', 'iva_pagar',
    'remanente_siguiente', 'base_ppm', 'ppm', 'retencion_honorarios', 'total_pagar', 'sin_movimiento'];

const CARTERA_F29 = `
    e.en_cartera IS NOT FALSE AND e.activo IS NOT FALSE
    AND (SELECT u.rol::text FROM audita a JOIN usuario u ON a.usuario_id = u.id
          WHERE a.empresa_id = e.id ORDER BY a.fecha_asignacion ASC LIMIT 1) IS DISTINCT FROM 'Cliente'
    AND (CASE WHEN f.empresa_id IS NOT NULL THEN f.declara_f29 ELSE e.estado_f29 IS DISTINCT FROM 'NO DECLARAR' END)`;
const CARTERA_PREVIRED = `
    e.en_cartera IS NOT FALSE AND e.activo IS NOT FALSE
    AND (f.declara_previred IS TRUE OR EXISTS (SELECT 1 FROM rem_trabajador t WHERE t.empresa_id = e.id
          AND (t.fecha_ingreso IS NULL OR t.fecha_ingreso <= ($2::date + interval '1 month' - interval '1 day'))
          AND (t.fecha_termino IS NULL OR t.fecha_termino >= $2::date)))`;

const colsCalc = [...CAMPOS_ENTRADA_F29, ...CALCULADOS];
const filtroDocs = `(periodo_tributario = $2::date
    OR (periodo_tributario IS NULL AND tipo_dte NOT IN (39, 41, 48)
        AND date_trunc('month', fecha_emision AT TIME ZONE 'America/Santiago')::date = $2::date)
    OR (periodo_tributario IS NULL AND tipo_dte IN (39, 41, 48) AND folio = $3))`;
const fichaCols = ['declara_f29', 'tasa_ppm', 'tasa_ppm_origen', 'tasa_ppm_desde', 'dia_vencimiento_f29', 'posterga_iva',
    'recibe_honorarios', 'declara_previred', 'dia_vencimiento_previred', 'ccaf', 'canal_aviso', 'correos_aviso', 'notas'];

const CONSULTAS = {
    // ── iva.controllers.js
    cartera_f29: `SELECT e.id, e.razon_social, e.responsable_id, e.organizacion_id, f.tasa_ppm, f.dia_vencimiento_f29
        FROM empresa e LEFT JOIN empresa_ficha_tributaria f ON f.empresa_id = e.id
        WHERE e.organizacion_id IS NOT DISTINCT FROM $1::uuid AND ${CARTERA_F29}
          AND NOT EXISTS (SELECT 1 FROM f29_declaracion d WHERE d.empresa_id = e.id AND d.periodo = $2::date AND d.vigente)
          AND e.id = ANY($3::uuid[]) ORDER BY e.razon_social`,
    remanentes: `SELECT empresa_id, remanente_siguiente FROM f29_declaracion WHERE periodo = $1::date AND vigente AND empresa_id = ANY($2::uuid[])`,
    insertar_f29: `INSERT INTO f29_declaracion
        (organizacion_id, empresa_id, periodo, estado, responsable_id, vencimiento,
         remanente_anterior, utm_anterior, utm_actual, tasa_ppm, tasa_retencion,
         remanente_reajustado, credito_fiscal, iva_determinado, iva_pagar, remanente_siguiente,
         base_ppm, ppm, retencion_honorarios, total_pagar, sin_movimiento, origen)
        VALUES ($1,$2,$3::date,'pendiente',$4,$5::date,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21::jsonb)
        ON CONFLICT DO NOTHING RETURNING id`,
    lista_f29: `SELECT d.id, d.empresa_id, d.periodo, d.estado, d.vencimiento, d.sin_movimiento,
        d.ventas_netas, d.ventas_exentas, d.compras_netas, d.compras_exentas, d.debito_fiscal, d.credito_fiscal, d.iva_pagar,
        d.remanente_siguiente, d.ppm, d.tasa_ppm, d.retencion_honorarios, d.impuesto_unico, d.total_pagar,
        d.dte_emitidos, d.dte_recibidos, d.alertas, d.extraido_at, d.notificado_at, d.declarado_at, d.fecha_pago,
        d.fuera_de_plazo, d.updated_at, d.responsable_id, u.nombre AS responsable_nombre,
        e.razon_social, e.rut_encrypted, e.email_corporativo, e.estado_pago, f.correos_aviso, f.canal_aviso,
        (SELECT max(ev.created_at) FROM f29_evento ev WHERE ev.declaracion_id = d.id) AS ultimo_evento
        FROM f29_declaracion d JOIN empresa e ON e.id = d.empresa_id
        LEFT JOIN usuario u ON u.id = d.responsable_id
        LEFT JOIN empresa_ficha_tributaria f ON f.empresa_id = d.empresa_id
        WHERE d.periodo = $1::date AND d.vigente AND d.organizacion_id IS NOT DISTINCT FROM $2::uuid AND d.empresa_id = ANY($3::uuid[])
        ORDER BY e.razon_social`,
    sin_generar_f29: `SELECT count(*)::int AS n FROM empresa e LEFT JOIN empresa_ficha_tributaria f ON f.empresa_id = e.id
        WHERE e.organizacion_id IS NOT DISTINCT FROM $1::uuid AND ${CARTERA_F29}
          AND NOT EXISTS (SELECT 1 FROM f29_declaracion d WHERE d.empresa_id = e.id AND d.periodo = $2::date AND d.vigente)
          AND ($3::uuid[] IS NULL OR e.id = ANY($3::uuid[]))`,
    fila_permitida: `SELECT t.* FROM f29_declaracion t WHERE t.id = $1::uuid AND t.organizacion_id IS NOT DISTINCT FROM $2::uuid`,
    eventos_f29: `SELECT id, tipo, estado_desde, estado_hasta, motivo, detalle, usuario_nombre, created_at FROM f29_evento WHERE declaracion_id = $1 ORDER BY created_at DESC LIMIT 100`,
    historial_f29: `SELECT periodo, estado, ventas_netas, compras_netas, iva_pagar, ppm, total_pagar, remanente_siguiente, tasa_ppm
        FROM f29_declaracion WHERE empresa_id = $1 AND vigente AND periodo < $2::date ORDER BY periodo DESC LIMIT 12`,
    docs_empresa: `SELECT tipo_dte, sum(monto_neto)::numeric AS neto, sum(monto_iva)::numeric AS iva, sum(monto_total)::numeric AS total,
        count(*)::int AS filas, count(*) FILTER (WHERE periodo_tributario IS NULL AND tipo_dte NOT IN (39, 41, 48))::int AS sin_periodo,
        string_agg(CASE WHEN tipo_dte IN (39, 41, 48) THEN razon_social_cliente END, '|') AS etiquetas
        FROM documentos_emitidos_empresa WHERE empresa_id = $1 AND ${filtroDocs} GROUP BY tipo_dte`,
    docs_firma: `SELECT tipo_dte, sum(monto_neto)::numeric AS neto, sum(monto_iva)::numeric AS iva, sum(monto_total)::numeric AS total,
        count(*)::int AS filas, 0::int AS sin_periodo,
        string_agg(CASE WHEN tipo_dte IN (39, 41, 48) THEN razon_social_proveedor END, '|') AS etiquetas
        FROM documentos_recibidos WHERE empresa_id = $1
          AND (date_trunc('month', fecha_emision AT TIME ZONE 'America/Santiago')::date = $2::date OR (tipo_dte IN (39, 41, 48) AND folio = $3))
        GROUP BY tipo_dte`,
    remuneraciones: `SELECT
        COALESCE(sum(d.monto) FILTER (WHERE d.naturaleza = 'DESCUENTO' AND d.codigo = '205' AND l.estado IN ('aprobada', 'pagada')), 0)::numeric AS impuesto,
        count(DISTINCT l.id) FILTER (WHERE l.estado NOT IN ('aprobada', 'pagada', 'anulada'))::int AS sin_aprobar,
        (SELECT count(*) FROM rem_trabajador t WHERE t.empresa_id = $1 AND (t.fecha_termino IS NULL OR t.fecha_termino >= $2::date))::int AS trabajadores
        FROM rem_liquidacion l LEFT JOIN rem_liquidacion_detalle d ON d.liquidacion_id = l.id
        WHERE l.empresa_id = $1 AND l.periodo = $2::date`,
    guardar_calculo: `UPDATE f29_declaracion SET ${colsCalc.map((k, i) => `${k} = $${i + 2}`).join(', ')},
        origen = $${colsCalc.length + 2}::jsonb, alertas = $${colsCalc.length + 3}::jsonb, updated_at = now() WHERE id = $1`,
    reflejar_empresa: `UPDATE empresa SET estado_f29 = $2, estado_f29_periodo = $3::date,
        impuesto_pagar = COALESCE($4, impuesto_pagar), impuesto_unico = COALESCE($5, impuesto_unico), updated_at = now()
        WHERE id = $1 AND (estado_f29_periodo IS NULL OR estado_f29_periodo <= $3::date)`,
    estado_declarado: `UPDATE f29_declaracion SET estado = $2, updated_at = now(), declarado_at = now(), declarado_por = $3,
        fecha_pago = $4::date, folio_sii = COALESCE($5, folio_sii),
        fuera_de_plazo = COALESCE(COALESCE($4::date, now()::date) > vencimiento, false)
        WHERE id = $1 AND estado = $6 RETURNING *`,
    evento: `INSERT INTO f29_evento (declaracion_id, organizacion_id, tipo, estado_desde, estado_hasta, motivo, detalle, usuario_id, usuario_nombre)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    ficha_upsert: `INSERT INTO empresa_ficha_tributaria (empresa_id, organizacion_id, ${fichaCols.join(', ')}, updated_por)
        VALUES ($1, $2, ${fichaCols.map((_, i) => `$${i + 3}`).join(', ')}, $${fichaCols.length + 3})
        ON CONFLICT (empresa_id) DO UPDATE SET ${fichaCols.map(c => `${c} = EXCLUDED.${c}`).join(', ')},
        updated_por = EXCLUDED.updated_por, updated_at = now()`,
    indicadores: `INSERT INTO rem_parametro_previsional
        (periodo, uf, utm, uta, sueldo_minimo, tope_imponible_afp_uf, tope_imponible_cesantia_uf,
         tasa_sis, tasa_cesantia_trabajador, tasa_cesantia_empleador_indef, tasa_cesantia_empleador_plazo)
        SELECT $1::date, COALESCE($3::numeric, p.uf), $2::numeric, $2::numeric * 12, p.sueldo_minimo, p.tope_imponible_afp_uf,
               p.tope_imponible_cesantia_uf, p.tasa_sis, p.tasa_cesantia_trabajador, p.tasa_cesantia_empleador_indef, p.tasa_cesantia_empleador_plazo
        FROM (SELECT * FROM rem_parametro_previsional ORDER BY abs(periodo - $1::date) LIMIT 1) p
        ON CONFLICT (periodo) DO UPDATE SET utm = EXCLUDED.utm, uta = EXCLUDED.uta, uf = COALESCE($3::numeric, rem_parametro_previsional.uf)`,
    feriados: `SELECT to_char(fecha, 'YYYY-MM-DD') AS f FROM feriado`,
    retencion: `SELECT tasa_retencion_honorarios FROM parametro_tributario_anual WHERE anio <= $1 ORDER BY anio DESC LIMIT 1`,
    equipo: `SELECT id, nombre FROM usuario WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid AND activo AND rol::text <> 'Cliente' ORDER BY nombre`,

    // ── previred.controllers.js
    cartera_previred: `SELECT e.id, e.organizacion_id, e.responsable_id, f.dia_vencimiento_previred
        FROM empresa e LEFT JOIN empresa_ficha_tributaria f ON f.empresa_id = e.id
        WHERE e.organizacion_id IS NOT DISTINCT FROM $1::uuid AND ${CARTERA_PREVIRED}
          AND NOT EXISTS (SELECT 1 FROM previred_planilla p WHERE p.empresa_id = e.id AND p.periodo = $2::date)
          AND e.id = ANY($3::uuid[])`,
    insertar_planilla: `INSERT INTO previred_planilla (organizacion_id, empresa_id, periodo, responsable_id, vencimiento, layout_version)
        VALUES ($1, $2, $3::date, $4, $5::date, $6) ON CONFLICT (empresa_id, periodo) DO NOTHING RETURNING *`,
    liquidaciones: `SELECT l.id AS liquidacion_id, l.trabajador_id, l.dias_trabajados, l.total_imponible,
        t.rut_encrypted, t.rut_hash, t.nombres, t.apellido_paterno, t.apellido_materno, t.sexo, t.nacionalidad, t.tipo_jornada,
        t.cargas_normales, t.cargas_maternales, t.cargas_invalidas, t.asignacion_familiar_tramo, t.fecha_ingreso, t.fecha_termino,
        t.tipo_contrato, af.nombre AS afp, s.nombre AS salud
        FROM rem_liquidacion l JOIN rem_trabajador t ON t.id = l.trabajador_id
        LEFT JOIN rem_afp af ON af.id = t.afp_id LEFT JOIN rem_salud s ON s.id = t.salud_id
        WHERE l.empresa_id = $1 AND l.periodo = $2::date AND l.estado IN ('aprobada', 'pagada') ORDER BY t.apellido_paterno, t.nombres`,
    licencias: `SELECT trabajador_id, min(fecha_inicio) AS desde, max(fecha_fin) AS hasta
        FROM rem_licencia_medica WHERE empresa_id = $1 AND periodo = $2::date GROUP BY trabajador_id`,
    insertar_linea: `INSERT INTO previred_linea (planilla_id, trabajador_id, liquidacion_id, origen, rut_encrypted, rut_hash, nombres,
        apellido_paterno, apellido_materno, sexo, nacionalidad, tipo_jornada, dias_trabajados, renta_imponible, afp, cotizacion_afp,
        sis, salud, cotizacion_salud, renta_imponible_cesantia, cesantia_trabajador, cesantia_empleador, mutual, cargas,
        tramo_asignacion, asignacion_familiar, movimiento, movimiento_desde, movimiento_hasta, impuesto_unico, orden)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,$31)`,
    resumir: `UPDATE previred_planilla SET trabajadores = $2, errores = $3, advertencias = $4, totales = $5::jsonb, total_pagar = $6, updated_at = now()
        WHERE id = $1 RETURNING *`,
    lista_previred: `SELECT p.id, p.estado, p.totales, p.total_pagar, e.razon_social,
        (c.previred_password_encrypted IS NOT NULL AND c.previred_password_encrypted <> '') AS tiene_clave
        FROM previred_planilla p JOIN empresa e ON e.id = p.empresa_id LEFT JOIN usuario u ON u.id = p.responsable_id
        LEFT JOIN empresa_ficha_tributaria f ON f.empresa_id = p.empresa_id LEFT JOIN empresa_credenciales c ON c.empresa_id = p.empresa_id
        WHERE p.periodo = $1::date AND p.organizacion_id IS NOT DISTINCT FROM $2::uuid ORDER BY e.razon_social`,
    estado_pagada: `UPDATE previred_planilla SET estado = $2, updated_at = now(), pagada_at = now(), fecha_pago = $3::date,
        folio = COALESCE($4, folio) WHERE id = $1 AND estado = $5 RETURNING *`,
    credenciales_previred: `INSERT INTO empresa_credenciales (empresa_id, sii_rut_encrypted, sii_email_encrypted, sii_password_encrypted,
        web_password_encrypted, previred_rut_encrypted, previred_password_encrypted)
        SELECT e.id, COALESCE(e.rut_encrypted, ''), '', '', '', COALESCE($2, ''), COALESCE($3, '') FROM empresa e WHERE e.id = $1
        ON CONFLICT (empresa_id) DO UPDATE SET
        previred_rut_encrypted = COALESCE($2, empresa_credenciales.previred_rut_encrypted),
        previred_password_encrypted = COALESCE($3, empresa_credenciales.previred_password_encrypted), updated_at = now()`,
    contexto: `SELECT mutual, tasa_mutual FROM rem_config_empresa WHERE empresa_id = $1`,

    // ── cicloDeclaraciones.js
    vencidos_f29: `SELECT d.*, e.razon_social FROM f29_declaracion d JOIN empresa e ON e.id = d.empresa_id
        WHERE d.vigente AND d.estado IN ('guardado', 'notificado') AND d.total_pagar > 0 AND d.vencimiento < $1::date`,
    por_vencer: `SELECT 'f29' AS modulo, d.id, d.organizacion_id, d.responsable_id, e.razon_social, d.estado
        FROM f29_declaracion d JOIN empresa e ON e.id = d.empresa_id
        WHERE d.vigente AND d.vencimiento = $1::date AND d.estado IN ('pendiente', 'datos_listos', 'guardado', 'notificado') AND d.responsable_id IS NOT NULL
        UNION ALL
        SELECT 'previred', p.id, p.organizacion_id, p.responsable_id, e.razon_social, p.estado
        FROM previred_planilla p JOIN empresa e ON e.id = p.empresa_id
        WHERE p.vencimiento = $1::date AND p.estado IN ('pendiente', 'datos_listos', 'validada', 'cargada', 'notificada') AND p.responsable_id IS NOT NULL`,

    // ── 22-10-2026: meses pendientes, vista por cliente, comenzar y detalle
    f29_pendientes_lista: `SELECT d.id,
        EXISTS (SELECT 1 FROM f29_evento ev WHERE ev.declaracion_id = d.id AND ev.tipo = 'inicio') AS iniciado,
        ARRAY(SELECT to_char(p.periodo, 'YYYY-MM') FROM f29_declaracion p
               WHERE p.empresa_id = d.empresa_id AND p.vigente AND p.periodo < d.periodo
                 AND p.periodo >= (d.periodo - interval '24 months') AND p.estado NOT IN ('declarado', 'no_declarar')
               ORDER BY p.periodo) AS periodos_pendientes
        FROM f29_declaracion d WHERE d.periodo = $1::date`,
    f29_meses: `SELECT d.id, d.empresa_id, to_char(d.periodo, 'YYYY-MM') AS periodo, d.estado, d.total_pagar, d.responsable_id
        FROM f29_declaracion d JOIN empresa e ON e.id = d.empresa_id
        WHERE d.vigente AND d.periodo BETWEEN $1::date AND $2::date AND d.organizacion_id IS NOT DISTINCT FROM $3::uuid`,
    f29_vecinos: `(SELECT 'anterior' AS lado, id, to_char(periodo, 'YYYY-MM') AS periodo, estado FROM f29_declaracion
          WHERE empresa_id = $1 AND vigente AND periodo < $2::date ORDER BY periodo DESC LIMIT 1)
        UNION ALL
        (SELECT 'siguiente', id, to_char(periodo, 'YYYY-MM'), estado FROM f29_declaracion
          WHERE empresa_id = $1 AND vigente AND periodo > $2::date ORDER BY periodo ASC LIMIT 1)`,
    f29_otros_pendientes: `SELECT id, to_char(periodo, 'YYYY-MM') AS periodo, estado, total_pagar FROM f29_declaracion
        WHERE empresa_id = $1 AND vigente AND id <> $2 AND periodo >= ($3::date - interval '24 months')
          AND estado NOT IN ('declarado', 'no_declarar') ORDER BY periodo`,
    f29_tomar: `UPDATE f29_declaracion SET responsable_id = $2 WHERE id = $1 AND responsable_id IS NULL`,
    previred_control: `SELECT p.id,
        (SELECT count(*) FROM rem_trabajador t WHERE t.empresa_id = p.empresa_id
            AND (t.fecha_ingreso IS NULL OR t.fecha_ingreso <= (p.periodo + interval '1 month' - interval '1 day'))
            AND (t.fecha_termino IS NULL OR t.fecha_termino >= p.periodo))::int AS liq_vigentes,
        (SELECT count(*) FROM rem_liquidacion l WHERE l.empresa_id = p.empresa_id AND l.periodo = p.periodo
            AND l.estado IN ('aprobada', 'pagada'))::int AS liq_aprobadas,
        EXISTS (SELECT 1 FROM previred_evento ev WHERE ev.planilla_id = p.id AND ev.estado_hasta = 'dnp') AS tuvo_dnp,
        ARRAY(SELECT to_char(q.periodo, 'YYYY-MM') FROM previred_planilla q WHERE q.empresa_id = p.empresa_id
               AND q.periodo < p.periodo AND q.periodo >= (p.periodo - interval '24 months')
               AND q.estado NOT IN ('pagada', 'sin_trabajadores') ORDER BY q.periodo) AS periodos_pendientes
        FROM previred_planilla p WHERE p.periodo = $1::date`,
    previred_vecinos: `(SELECT 'anterior' AS lado, id, to_char(periodo, 'YYYY-MM') AS periodo, estado FROM previred_planilla
          WHERE empresa_id = $1 AND periodo < $2::date ORDER BY periodo DESC LIMIT 1)
        UNION ALL
        (SELECT 'siguiente', id, to_char(periodo, 'YYYY-MM'), estado FROM previred_planilla
          WHERE empresa_id = $1 AND periodo > $2::date ORDER BY periodo ASC LIMIT 1)`,

    // ── Tasas de PPM del mes (17-11-2026)
    f29_tasas_ppm: `SELECT d.id, d.empresa_id, d.estado, d.ventas_netas, d.ventas_exentas, d.tasa_ppm AS tasa_declaracion,
            d.origen->'tasa_ppm'->>'fuente' AS fuente, e.razon_social,
            f.tasa_ppm AS tasa_ficha, f.tasa_ppm_origen, f.tasa_ppm_desde
        FROM f29_declaracion d JOIN empresa e ON e.id = d.empresa_id
        LEFT JOIN empresa_ficha_tributaria f ON f.empresa_id = d.empresa_id
        WHERE d.periodo = $1::date AND d.vigente AND d.organizacion_id IS NOT DISTINCT FROM $2::uuid
          AND d.empresa_id = ANY($3::uuid[]) AND d.estado NOT IN ('declarado', 'no_declarar') ORDER BY e.razon_social`,
    f29_guardar_tasa_ppm: `INSERT INTO empresa_ficha_tributaria (empresa_id, organizacion_id, tasa_ppm, tasa_ppm_origen, updated_por)
        VALUES ($1, $2, $3, 'sii', $4)
        ON CONFLICT (empresa_id) DO UPDATE SET
            tasa_ppm = EXCLUDED.tasa_ppm,
            tasa_ppm_origen = COALESCE(empresa_ficha_tributaria.tasa_ppm_origen, 'sii'),
            tasa_ppm_desde = CASE WHEN empresa_ficha_tributaria.tasa_ppm_desde > $5::date
                                  THEN NULL ELSE empresa_ficha_tributaria.tasa_ppm_desde END,
            updated_por = EXCLUDED.updated_por, updated_at = now()`,

    // ── Cuánto del mes está contabilizado (17-11-2026), cliente y firma
    f29_contabilizado_empresa: `SELECT count(*)::int AS documentos,
            count(*) FILTER (WHERE EXISTS (SELECT 1 FROM comprobantes c
                WHERE c.empresa_id = x.empresa_id AND c.clase = $3 AND c.tipo_dte = x.tipo_dte AND c.folio = x.folio
                  AND regexp_replace(upper(coalesce(c.rut_contraparte, '')), '[^0-9K]', '', 'g')
                    = regexp_replace(upper(coalesce(x.rut_proveedor, '')), '[^0-9K]', '', 'g')))::int AS contabilizados
        FROM documentos_recibidos_empresa x
        WHERE x.empresa_id = $1 AND x.tipo_dte NOT IN (39, 41, 48)
          AND (x.periodo_tributario = $2::date
            OR (x.periodo_tributario IS NULL AND date_trunc('month', x.fecha_emision AT TIME ZONE 'America/Santiago')::date = $2::date))`,
    f29_contabilizado_firma: `SELECT count(*)::int AS documentos,
            count(*) FILTER (WHERE EXISTS (SELECT 1 FROM comprobantes c
                WHERE c.empresa_id = x.empresa_id AND c.clase = $3 AND c.tipo_dte = x.tipo_dte AND c.folio = x.folio
                  AND regexp_replace(upper(coalesce(c.rut_contraparte, '')), '[^0-9K]', '', 'g')
                    = regexp_replace(upper(coalesce(x.rut_cliente, '')), '[^0-9K]', '', 'g')))::int AS contabilizados
        FROM documentos_emitidos x
        WHERE x.empresa_id = $1 AND x.tipo_dte NOT IN (39, 41, 48)
          AND date_trunc('month', x.fecha_emision AT TIME ZONE 'America/Santiago')::date = $2::date`,

    // ── CRM y cargador
    crm_lista_previred: `SELECT (to_jsonb(ec)->>'previred_password_encrypted') AS previred_password_encrypted FROM empresa_credenciales ec LIMIT 1`,
    resumen_con_periodo: `UPDATE documentos_emitidos_empresa SET monto_neto = $1, monto_iva = $2, monto_total = $3, fecha_emision = $4,
        razon_social_cliente = $5, periodo_tributario = $7::date WHERE id = $6`,
};

let malas = 0;
// Cada PREPARE va dentro de su propia transacción y con un nombre único por
// corrida (22-10-2026): el pooler de Supabase reparte las sentencias sueltas
// entre conexiones, así que un DEALLOCATE podía caer en otra conexión y la
// corrida siguiente fallaba con «prepared statement already exists».
const sufijo = Date.now().toString(36);
const cli = await pool.connect();
try {
    for (const [nombre, sql] of Object.entries(CONSULTAS)) {
        const q = `q_${nombre}_${sufijo}`;
        try {
            await cli.query('BEGIN');
            await cli.query(`PREPARE ${q} AS ${sql}`);
            await cli.query(`DEALLOCATE ${q}`);
            await cli.query('ROLLBACK');
            console.log(`  ✔ ${nombre}`);
        } catch (e) {
            await cli.query('ROLLBACK').catch(() => {});
            malas++;
            console.log(`  ✖ ${nombre}: ${e.message}`);
        }
    }
} finally {
    cli.release();
    await pool.end();
}
console.log(`\n${Object.keys(CONSULTAS).length - malas} bien, ${malas} con error`);
process.exit(malas ? 1 : 0);
