// ============================================================================
// MÓDULO PREVIRED · PLANILLA MENSUAL POR CLIENTE · 20-10-2026
// ----------------------------------------------------------------------------
// Una planilla por cliente y mes de remuneraciones (previred_planilla) con una
// línea por trabajador (previred_linea) y su historial (previred_evento).
//
//   pendiente → datos listos → validada → cargada en Previred → notificada → pagada
//
// con salidas «sin trabajadores», «declarada sin pago» (DNP) y «vencida».
//
// De dónde salen los datos: de las liquidaciones APROBADAS o PAGADAS del módulo
// Remuneraciones. Para los clientes que llevan los sueldos fuera del sistema,
// las líneas se cargan a mano o desde un Excel.
//
// CADA CLIENTE CON SUS CLAVES: el usuario y la clave de Previred se guardan
// cifrados por empresa (empresa_credenciales) y verlos queda en la bitácora.
//
// SU MUNDO: todo va acotado a la organización del usuario y, si entra «desde
// cero», a sus empresas asignadas.
// ============================================================================
import { pool } from '../database/db.js';
import { empresaPermitida, empresasVisibles } from '../utils/scope.js';
import { decrypt, encrypt, generateHash } from '../utils/crypto.js';
import { formatRut, cleanRut, validateRut } from '../lib/rut.js';
import { registrar } from '../utils/bitacora.js';
import {
    validarLinea, totalesPlanilla, generarArchivo, LAYOUT_VERSION, LAYOUT_VALIDADO, MOVIMIENTOS,
} from '../lib/previredLayout.js';
import {
    puedeIrPrevired, esRetrocesoPrevired, ESTADO_PREVIRED, ESTADOS_PREVIRED, vencimientoDelPeriodo, nombrePeriodo,
    sumarMesesPeriodo,
} from '../lib/declaraciones.js';
import {
    leerPeriodo, fechaPeriodo, feriados, parametrosVigentes, alcance, filaPermitida, anotarPrevired,
    correosDeAviso, aEntero, aDecimal, equipoDe, errorFechaPago,
} from '../utils/declaracionesComun.js';
import { correoPrevired, lanzarAvisos, progresoAvisos } from '../utils/avisosDeclaracion.js';

const leer = (v) => { try { return v ? decrypt(v) : null; } catch { return null; } };
const rutVisible = (v) => { const x = leer(v); return x ? formatRut(x) : null; };

const periodoDeFila = (d) => (d?.periodo instanceof Date
    ? `${d.periodo.getFullYear()}-${String(d.periodo.getMonth() + 1).padStart(2, '0')}`
    : String(d?.periodo || '').slice(0, 7));
const iso = (v) => (v instanceof Date
    ? `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`
    : (v ? String(v).slice(0, 10) : null));

// Columnas de una línea que la pantalla puede escribir.
const CAMPOS_LINEA = {
    nombres: 'texto', apellido_paterno: 'texto', apellido_materno: 'texto', sexo: 'texto',
    nacionalidad: 'texto', tipo_jornada: 'texto', dias_trabajados: 'decimal', renta_imponible: 'entero',
    afp: 'texto', cotizacion_afp: 'entero', sis: 'entero', salud: 'texto', cotizacion_salud: 'entero',
    renta_imponible_cesantia: 'entero', cesantia_trabajador: 'entero', cesantia_empleador: 'entero',
    mutual: 'entero', cargas: 'entero', tramo_asignacion: 'texto', asignacion_familiar: 'entero',
    movimiento: 'texto', movimiento_desde: 'fecha', movimiento_hasta: 'fecha', impuesto_unico: 'entero',
};

const normalizarCampo = (tipo, v) => {
    if (tipo === 'entero') return aEntero(v);
    if (tipo === 'decimal') return aDecimal(v);
    if (tipo === 'fecha') return /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? v : null;
    const s = String(v ?? '').trim();
    return s ? s.slice(0, 120) : null;
};

// ---------------------------------------------------------------------------
// LA CARTERA DEL MES · a quién hay que hacerle Previred
// ---------------------------------------------------------------------------
// Clientes activos que la ficha marca con Previred, o que tienen trabajadores
// vigentes en Remuneraciones ese mes.
const SQL_CARTERA_PREVIRED = `
    e.en_cartera IS NOT FALSE
    AND e.activo IS NOT FALSE
    AND (
        f.declara_previred IS TRUE
        OR EXISTS (SELECT 1 FROM rem_trabajador t
                    WHERE t.empresa_id = e.id
                      AND (t.fecha_ingreso IS NULL OR t.fecha_ingreso <= ($2::date + interval '1 month' - interval '1 day'))
                      AND (t.fecha_termino IS NULL OR t.fecha_termino >= $2::date))
    )`;

export const generarPeriodoPrevired = async ({ organizacionId, periodo, req = null, soloEmpresas = null }) => {
    const params = [organizacionId || null, fechaPeriodo(periodo)];
    let filtro = '';
    if (Array.isArray(soloEmpresas)) { params.push(soloEmpresas); filtro = 'AND e.id = ANY($3::uuid[])'; }
    const { rows: cartera } = await pool.query(
        `SELECT e.id, e.organizacion_id, e.responsable_id, f.dia_vencimiento_previred
           FROM empresa e
           LEFT JOIN empresa_ficha_tributaria f ON f.empresa_id = e.id
          WHERE e.organizacion_id IS NOT DISTINCT FROM $1::uuid
            AND ${SQL_CARTERA_PREVIRED}
            AND NOT EXISTS (SELECT 1 FROM previred_planilla p WHERE p.empresa_id = e.id AND p.periodo = $2::date)
            ${filtro}`,
        params);
    if (!cartera.length) return 0;
    const fer = await feriados();
    let creadas = 0;
    for (const e of cartera) {
        const { rows: [p] } = await pool.query(
            `INSERT INTO previred_planilla (organizacion_id, empresa_id, periodo, responsable_id, vencimiento, layout_version)
             VALUES ($1, $2, $3::date, $4, $5::date, $6)
             ON CONFLICT (empresa_id, periodo) DO NOTHING RETURNING *`,
            [e.organizacion_id, e.id, fechaPeriodo(periodo), e.responsable_id,
             vencimientoDelPeriodo(periodo, e.dia_vencimiento_previred || 13, fer), LAYOUT_VERSION]);
        if (!p) continue;
        creadas++;
        await anotarPrevired(null, p.id, req, { tipo: 'creacion', hasta: 'pendiente', organizacionId: e.organizacion_id, detalle: { periodo } });
        // Si ya hay liquidaciones aprobadas, la planilla nace con sus líneas.
        try { await cargarDesdeLiquidaciones(p, req); } catch (err) {
            console.error(`⚠️ [PREVIRED] No se pudieron cargar las liquidaciones de ${e.id}: ${err.message}`);
        }
    }
    return creadas;
};

// ---------------------------------------------------------------------------
// LÍNEAS DESDE LAS LIQUIDACIONES
// ---------------------------------------------------------------------------
const contexto = async (planilla) => {
    const periodo = periodoDeFila(planilla);
    const [param, { rows: [cfg] }] = await Promise.all([
        parametrosVigentes(periodo),
        pool.query(`SELECT mutual, tasa_mutual FROM rem_config_empresa WHERE empresa_id = $1`, [planilla.empresa_id]),
    ]);
    const uf = Number(param?.uf) || 0;
    return {
        periodo,
        topeAfp: uf && param?.tope_imponible_afp_uf ? Math.round(uf * Number(param.tope_imponible_afp_uf)) : null,
        topeCesantia: uf && param?.tope_imponible_cesantia_uf ? Math.round(uf * Number(param.tope_imponible_cesantia_uf)) : null,
        mutual: cfg?.mutual || null,
        tasaMutual: Number(cfg?.tasa_mutual) || 0,
    };
};

export const cargarDesdeLiquidaciones = async (planilla, req) => {
    const periodo = periodoDeFila(planilla);
    const ctx = await contexto(planilla);
    const { rows: liqs } = await pool.query(
        `SELECT l.id AS liquidacion_id, l.trabajador_id, l.dias_trabajados, l.total_imponible,
                t.rut_encrypted, t.rut_hash, t.nombres, t.apellido_paterno, t.apellido_materno,
                t.sexo, t.nacionalidad, t.tipo_jornada, t.cargas_normales, t.cargas_maternales, t.cargas_invalidas,
                t.asignacion_familiar_tramo, t.fecha_ingreso, t.fecha_termino, t.tipo_contrato,
                af.nombre AS afp, s.nombre AS salud
           FROM rem_liquidacion l
           JOIN rem_trabajador t ON t.id = l.trabajador_id
           LEFT JOIN rem_afp af ON af.id = t.afp_id
           LEFT JOIN rem_salud s ON s.id = t.salud_id
          WHERE l.empresa_id = $1 AND l.periodo = $2::date AND l.estado IN ('aprobada', 'pagada')
          ORDER BY t.apellido_paterno, t.nombres`,
        [planilla.empresa_id, fechaPeriodo(periodo)]);
    const ids = liqs.map(l => l.liquidacion_id);
    const { rows: dets } = ids.length ? await pool.query(
        `SELECT liquidacion_id, naturaleza, codigo, sum(monto)::numeric AS total
           FROM rem_liquidacion_detalle WHERE liquidacion_id = ANY($1::uuid[])
          GROUP BY liquidacion_id, naturaleza, codigo`, [ids]) : { rows: [] };
    const { rows: licencias } = ids.length ? await pool.query(
        `SELECT trabajador_id, min(fecha_inicio) AS desde, max(fecha_fin) AS hasta
           FROM rem_licencia_medica WHERE empresa_id = $1 AND periodo = $2::date GROUP BY trabajador_id`,
        [planilla.empresa_id, fechaPeriodo(periodo)]) : { rows: [] };
    const licDe = new Map(licencias.map(l => [l.trabajador_id, l]));
    const suma = (liqId, nat, codigos) => dets
        .filter(d => d.liquidacion_id === liqId && d.naturaleza === nat && codigos.includes(d.codigo))
        .reduce((s, d) => s + Number(d.total), 0);

    const inicio = fechaPeriodo(periodo);
    const fin = new Date(Date.UTC(Number(periodo.slice(0, 4)), Number(periodo.slice(5, 7)), 0)).toISOString().slice(0, 10);
    const dentro = (f) => { const x = iso(f); return x && x >= inicio && x <= fin; };

    const lineas = liqs.map((l, i) => {
        const imponible = Math.round(Number(l.total_imponible) || 0);
        const cesTrab = Math.round(suma(l.liquidacion_id, 'DESCUENTO', ['AFC']));
        const cesEmp = Math.round(suma(l.liquidacion_id, 'APORTE', ['AFC-E']));
        // Movimiento del mes: licencia, retiro o ingreso, en ese orden.
        let movimiento = '0', desde = null, hasta = null;
        const lic = licDe.get(l.trabajador_id);
        if (lic) { movimiento = '3'; desde = iso(lic.desde); hasta = iso(lic.hasta); }
        else if (dentro(l.fecha_termino)) { movimiento = '2'; desde = iso(l.fecha_termino); hasta = iso(l.fecha_termino); }
        else if (dentro(l.fecha_ingreso)) { movimiento = l.tipo_contrato === 'indefinido' ? '1' : '7'; desde = iso(l.fecha_ingreso); }
        return {
            trabajador_id: l.trabajador_id, liquidacion_id: l.liquidacion_id, origen: 'liquidacion',
            rut_encrypted: l.rut_encrypted, rut_hash: l.rut_hash,
            nombres: l.nombres, apellido_paterno: l.apellido_paterno, apellido_materno: l.apellido_materno,
            sexo: l.sexo, nacionalidad: l.nacionalidad, tipo_jornada: l.tipo_jornada,
            dias_trabajados: Number(l.dias_trabajados) || 0,
            renta_imponible: ctx.topeAfp ? Math.min(imponible, ctx.topeAfp) : imponible,
            afp: l.afp, cotizacion_afp: Math.round(suma(l.liquidacion_id, 'DESCUENTO', ['200'])),
            sis: Math.round(suma(l.liquidacion_id, 'APORTE', ['SIS'])),
            salud: l.salud, cotizacion_salud: Math.round(suma(l.liquidacion_id, 'DESCUENTO', ['201', '202'])),
            renta_imponible_cesantia: (cesTrab || cesEmp) ? (ctx.topeCesantia ? Math.min(imponible, ctx.topeCesantia) : imponible) : 0,
            cesantia_trabajador: cesTrab, cesantia_empleador: cesEmp,
            mutual: Math.round(suma(l.liquidacion_id, 'APORTE', ['MUT'])),
            cargas: (Number(l.cargas_normales) || 0) + (Number(l.cargas_maternales) || 0) + (Number(l.cargas_invalidas) || 0),
            tramo_asignacion: l.asignacion_familiar_tramo || null,
            asignacion_familiar: Math.round(suma(l.liquidacion_id, 'HABER', ['102', '105'])),
            movimiento, movimiento_desde: desde, movimiento_hasta: hasta,
            impuesto_unico: Math.round(suma(l.liquidacion_id, 'DESCUENTO', ['205'])),
            orden: i,
        };
    });

    const cli = await pool.connect();
    try {
        await cli.query('BEGIN');
        // Se reemplazan solo las líneas que vinieron de liquidaciones; lo que se
        // cargó a mano o por Excel se respeta.
        await cli.query(`DELETE FROM previred_linea WHERE planilla_id = $1 AND origen = 'liquidacion'`, [planilla.id]);
        for (const l of lineas) {
            const cols = Object.keys(l);
            await cli.query(
                `INSERT INTO previred_linea (planilla_id, ${cols.join(', ')})
                 VALUES ($1, ${cols.map((_, i) => `$${i + 2}`).join(', ')})`,
                [planilla.id, ...cols.map(c => l[c])]);
        }
        let estado = planilla.estado;
        if (planilla.estado === 'pendiente' && lineas.length) {
            estado = 'datos_listos';
            await cli.query(`UPDATE previred_planilla SET estado = 'datos_listos' WHERE id = $1`, [planilla.id]);
        }
        await anotarPrevired(cli, planilla.id, req, {
            tipo: 'liquidaciones', desde: planilla.estado, hasta: estado,
            organizacionId: planilla.organizacion_id, detalle: { lineas: lineas.length },
        });
        await cli.query('COMMIT');
    } catch (e) {
        await cli.query('ROLLBACK').catch(() => {});
        throw e;
    } finally {
        cli.release();
    }
    await validarYResumir(planilla.id);
    return lineas.length;
};

/** Valida todas las líneas, guarda errores por línea y los totales de la planilla. */
export const validarYResumir = async (planillaId) => {
    const { rows: [p] } = await pool.query(`SELECT * FROM previred_planilla WHERE id = $1`, [planillaId]);
    if (!p) return null;
    const ctx = await contexto(p);
    const { rows: lineas } = await pool.query(`SELECT * FROM previred_linea WHERE planilla_id = $1 ORDER BY orden, created_at`, [planillaId]);
    let errores = 0, advertencias = 0;
    for (const l of lineas) {
        const v = validarLinea({ ...l, rut: leer(l.rut_encrypted) }, ctx);
        errores += v.errores.length;
        advertencias += v.advertencias.length;
        await pool.query(`UPDATE previred_linea SET errores = $2::jsonb, advertencias = $3::jsonb WHERE id = $1`,
            [l.id, JSON.stringify(v.errores), JSON.stringify(v.advertencias)]);
    }
    const { totales, total } = totalesPlanilla(lineas);
    const { rows: [act] } = await pool.query(
        `UPDATE previred_planilla
            SET trabajadores = $2, errores = $3, advertencias = $4, totales = $5::jsonb, total_pagar = $6, updated_at = now()
          WHERE id = $1 RETURNING *`,
        [planillaId, lineas.length, errores, advertencias, JSON.stringify(totales), total]);
    return act;
};

// ---------------------------------------------------------------------------
// LISTA Y DETALLE
// ---------------------------------------------------------------------------
export const listarPrevired = async (req, res) => {
    try {
        const periodo = leerPeriodo(req.query.periodo);
        if (!periodo) return res.status(400).json({ success: false, message: 'Período inválido (YYYY-MM).' });
        const s = await alcance(req, 'p', 2);
        const { rows } = await pool.query(
            `SELECT p.id, p.empresa_id, p.periodo, p.estado, p.vencimiento, p.trabajadores, p.errores, p.advertencias,
                    p.totales, p.total_pagar, p.archivo_at, p.cargada_at, p.notificada_at, p.pagada_at, p.fecha_pago,
                    p.responsable_id, u.nombre AS responsable_nombre, p.updated_at,
                    e.razon_social, e.rut_encrypted, e.email_corporativo, f.correos_aviso,
                    (c.previred_password_encrypted IS NOT NULL AND c.previred_password_encrypted <> '') AS tiene_clave,
                    -- LISTA DE CONTROL DEL MES (22-10-2026): liquidaciones del mes,
                    -- carga a Previred, aviso al cliente, DNP y meses sin cerrar.
                    (SELECT count(*) FROM rem_trabajador t WHERE t.empresa_id = p.empresa_id
                        AND (t.fecha_ingreso IS NULL OR t.fecha_ingreso <= (p.periodo + interval '1 month' - interval '1 day'))
                        AND (t.fecha_termino IS NULL OR t.fecha_termino >= p.periodo))::int AS liq_vigentes,
                    (SELECT count(*) FROM rem_liquidacion l WHERE l.empresa_id = p.empresa_id AND l.periodo = p.periodo
                        AND l.estado IN ('aprobada', 'pagada'))::int AS liq_aprobadas,
                    -- LAS CIFRAS DE LA PLANILLA (14-12-2026): lo que no queda en
                    -- «totales» (que es lo que se paga por institución) se suma de
                    -- las líneas: renta imponible, SIS, asignación familiar y
                    -- movimientos de personal.
                    lin.renta_imponible, lin.sis, lin.asignacion_familiar, lin.cargas, lin.movimientos,
                    EXISTS (SELECT 1 FROM previred_evento ev WHERE ev.planilla_id = p.id AND ev.estado_hasta = 'dnp') AS tuvo_dnp,
                    EXISTS (SELECT 1 FROM previred_evento ev WHERE ev.planilla_id = p.id AND ev.tipo = 'inicio') AS iniciado,
                    ARRAY(SELECT to_char(q.periodo, 'YYYY-MM') FROM previred_planilla q
                           WHERE q.empresa_id = p.empresa_id AND q.periodo < p.periodo
                             AND q.periodo >= (p.periodo - interval '24 months')
                             AND q.estado NOT IN ('pagada', 'sin_trabajadores')
                           ORDER BY q.periodo) AS periodos_pendientes
               FROM previred_planilla p
               JOIN empresa e ON e.id = p.empresa_id
               LEFT JOIN usuario u ON u.id = p.responsable_id
               LEFT JOIN empresa_ficha_tributaria f ON f.empresa_id = p.empresa_id
               LEFT JOIN empresa_credenciales c ON c.empresa_id = p.empresa_id
               LEFT JOIN LATERAL (
                    SELECT COALESCE(sum(l.renta_imponible), 0) AS renta_imponible,
                           COALESCE(sum(l.sis), 0) AS sis,
                           COALESCE(sum(l.asignacion_familiar), 0) AS asignacion_familiar,
                           COALESCE(sum(l.cargas), 0)::int AS cargas,
                           count(*) FILTER (WHERE l.movimiento <> '0')::int AS movimientos
                      FROM previred_linea l WHERE l.planilla_id = p.id) lin ON true
              WHERE p.periodo = $1::date AND ${s.sql}
              ORDER BY e.razon_social`,
            [fechaPeriodo(periodo), ...s.params]);
        const visibles = s.params[1] || null;
        const { rows: [faltan] } = await pool.query(
            `SELECT count(*)::int AS n
               FROM empresa e LEFT JOIN empresa_ficha_tributaria f ON f.empresa_id = e.id
              WHERE e.organizacion_id IS NOT DISTINCT FROM $1::uuid AND ${SQL_CARTERA_PREVIRED}
                AND NOT EXISTS (SELECT 1 FROM previred_planilla p WHERE p.empresa_id = e.id AND p.periodo = $2::date)
                AND ($3::uuid[] IS NULL OR e.id = ANY($3::uuid[]))`,
            [req.user?.organizacionId || null, fechaPeriodo(periodo), visibles]);

        const planillas = rows.map(r => ({
            ...r, periodo: periodoDeFila(r), vencimiento: iso(r.vencimiento), fecha_pago: iso(r.fecha_pago),
            rut: rutVisible(r.rut_encrypted), rut_encrypted: undefined, correos: correosDeAviso(r),
        }));
        const porEstado = Object.fromEntries(ESTADOS_PREVIRED.map(e => [e, 0]));
        let totalPagar = 0, trabajadores = 0;
        for (const p of planillas) {
            porEstado[p.estado] = (porEstado[p.estado] || 0) + 1;
            trabajadores += Number(p.trabajadores) || 0;
            if (!['pagada', 'sin_trabajadores'].includes(p.estado)) totalPagar += Number(p.total_pagar) || 0;
        }
        return res.json({
            success: true, periodo, planillas, equipo: await equipoDe(req),
            resumen: { total: planillas.length, porEstado, totalPagar, trabajadores, sinGenerar: faltan?.n || 0 },
            layout: { version: LAYOUT_VERSION, validado: LAYOUT_VALIDADO },
        });
    } catch (error) {
        console.error('❌ [PREVIRED] Error listando:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo cargar el mes.' });
    }
};

export const generarPrevired = async (req, res) => {
    try {
        const periodo = leerPeriodo(req.body?.periodo);
        if (!periodo) return res.status(400).json({ success: false, message: 'Período inválido (YYYY-MM).' });
        const creadas = await generarPeriodoPrevired({
            organizacionId: req.user?.organizacionId || null, periodo, req, soloEmpresas: await empresasVisibles(req),
        });
        await registrar(req, { modulo: 'previred', accion: 'generar', descripcion: `Generó ${creadas} planilla(s) Previred de ${nombrePeriodo(periodo)}` });
        return res.json({ success: true, creadas, message: creadas ? `Se crearon ${creadas} planillas.` : 'No había clientes nuevos con trabajadores para este mes.' });
    } catch (error) {
        console.error('❌ [PREVIRED] Error generando:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo generar el mes.' });
    }
};

/** Agrega una planilla para un cliente puntual (lleva sueldos fuera del sistema). */
export const crearPlanilla = async (req, res) => {
    try {
        const periodo = leerPeriodo(req.body?.periodo);
        const emp = await empresaPermitida(req, req.body?.empresaId);
        if (!periodo || !emp) return res.status(400).json({ success: false, message: 'Indica un cliente y un período válidos.' });
        const fer = await feriados();
        const { rows: [f] } = await pool.query(`SELECT dia_vencimiento_previred FROM empresa_ficha_tributaria WHERE empresa_id = $1`, [emp.id]);
        const { rows: [e] } = await pool.query(`SELECT responsable_id FROM empresa WHERE id = $1`, [emp.id]);
        const { rows: [p] } = await pool.query(
            `INSERT INTO previred_planilla (organizacion_id, empresa_id, periodo, responsable_id, vencimiento, layout_version)
             VALUES ($1, $2, $3::date, $4, $5::date, $6)
             ON CONFLICT (empresa_id, periodo) DO NOTHING RETURNING *`,
            [emp.organizacion_id, emp.id, fechaPeriodo(periodo), e?.responsable_id || null,
             vencimientoDelPeriodo(periodo, f?.dia_vencimiento_previred || 13, fer), LAYOUT_VERSION]);
        if (!p) return res.status(409).json({ success: false, message: 'Ese cliente ya tiene planilla de ese mes.' });
        await anotarPrevired(null, p.id, req, { tipo: 'creacion', hasta: 'pendiente', detalle: { periodo, manual: true } });
        return res.json({ success: true, id: p.id });
    } catch (error) {
        console.error('❌ [PREVIRED] Error creando la planilla:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo crear la planilla.' });
    }
};

const leerDetalle = async (p) => {
    const periodo = periodoDeFila(p);
    const [{ rows: lineas }, { rows: eventos }, { rows: [emp] }, { rows: [liq] }, ctx, { rows: [resp] }, { rows: vecinos }, { rows: pendientes }] = await Promise.all([
        pool.query(`SELECT * FROM previred_linea WHERE planilla_id = $1 ORDER BY orden, created_at`, [p.id]),
        pool.query(`SELECT id, tipo, estado_desde, estado_hasta, motivo, detalle, usuario_nombre, created_at
                      FROM previred_evento WHERE planilla_id = $1 ORDER BY created_at DESC LIMIT 100`, [p.id]),
        pool.query(`SELECT e.razon_social, e.rut_encrypted, e.email_corporativo, f.correos_aviso, f.ccaf,
                           (c.previred_password_encrypted IS NOT NULL AND c.previred_password_encrypted <> '') AS tiene_clave,
                           c.previred_rut_encrypted
                      FROM empresa e
                      LEFT JOIN empresa_ficha_tributaria f ON f.empresa_id = e.id
                      LEFT JOIN empresa_credenciales c ON c.empresa_id = e.id
                     WHERE e.id = $1`, [p.empresa_id]),
        pool.query(`SELECT count(*)::int AS total,
                           count(*) FILTER (WHERE estado IN ('aprobada', 'pagada'))::int AS aprobadas,
                           (SELECT count(*) FROM rem_trabajador t WHERE t.empresa_id = $1
                               AND (t.fecha_termino IS NULL OR t.fecha_termino >= $2::date))::int AS vigentes
                      FROM rem_liquidacion WHERE empresa_id = $1 AND periodo = $2::date`, [p.empresa_id, fechaPeriodo(periodo)]),
        contexto(p),
        pool.query(`SELECT nombre FROM usuario WHERE id = $1`, [p.responsable_id]),
        pool.query(`(SELECT 'anterior' AS lado, id, to_char(periodo, 'YYYY-MM') AS periodo, estado FROM previred_planilla
                      WHERE empresa_id = $1 AND periodo < $2::date ORDER BY periodo DESC LIMIT 1)
                    UNION ALL
                    (SELECT 'siguiente', id, to_char(periodo, 'YYYY-MM'), estado FROM previred_planilla
                      WHERE empresa_id = $1 AND periodo > $2::date ORDER BY periodo ASC LIMIT 1)`,
            [p.empresa_id, fechaPeriodo(periodo)]),
        pool.query(`SELECT id, to_char(periodo, 'YYYY-MM') AS periodo, estado, total_pagar FROM previred_planilla
                     WHERE empresa_id = $1 AND id <> $2 AND periodo >= ($3::date - interval '24 months')
                       AND estado NOT IN ('pagada', 'sin_trabajadores')
                     ORDER BY periodo`, [p.empresa_id, p.id, fechaPeriodo(periodo)]),
    ]);
    return {
        ...p, periodo, vencimiento: iso(p.vencimiento), fecha_pago: iso(p.fecha_pago),
        responsable_nombre: resp?.nombre || null,
        empresa: emp ? {
            razon_social: emp.razon_social, rut: rutVisible(emp.rut_encrypted), ccaf: emp.ccaf,
            tiene_clave: emp.tiene_clave, usuario_previred: rutVisible(emp.previred_rut_encrypted),
        } : null,
        correos: correosDeAviso(emp || {}),
        lineas: lineas.map(l => ({
            ...l, rut: rutVisible(l.rut_encrypted), rut_encrypted: undefined, rut_hash: undefined,
            movimiento_desde: iso(l.movimiento_desde), movimiento_hasta: iso(l.movimiento_hasta),
        })),
        eventos,
        vecinos: Object.fromEntries(vecinos.map(v => [v.lado, { id: v.id, periodo: v.periodo, estado: v.estado }])),
        otros_pendientes: pendientes.map(x => ({ ...x, total_pagar: Number(x.total_pagar) || 0 })),
        liquidaciones: liq || { total: 0, aprobadas: 0, vigentes: 0 },
        topes: { afp: ctx.topeAfp, cesantia: ctx.topeCesantia, mutual: ctx.mutual },
        layout: { version: LAYOUT_VERSION, validado: LAYOUT_VALIDADO },
        movimientos: MOVIMIENTOS,
    };
};

export const detallePrevired = async (req, res) => {
    try {
        const p = await filaPermitida(req, 'previred_planilla', req.params.id);
        if (!p) return res.status(404).json({ success: false, message: 'Esa planilla no existe.' });
        return res.json({ success: true, planilla: await leerDetalle(p) });
    } catch (error) {
        console.error('❌ [PREVIRED] Error leyendo el detalle:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo leer la planilla.' });
    }
};

const bloqueadaParaEditar = (p) => ['cargada', 'notificada', 'pagada', 'dnp', 'vencida'].includes(p.estado);

export const recargarLiquidaciones = async (req, res) => {
    try {
        const p = await filaPermitida(req, 'previred_planilla', req.params.id);
        if (!p) return res.status(404).json({ success: false, message: 'Esa planilla no existe.' });
        if (bloqueadaParaEditar(p)) return res.status(409).json({ success: false, message: 'La planilla ya se cargó en Previred. Vuélvela a «Validada» para cambiarla.' });
        const n = await cargarDesdeLiquidaciones(p, req);
        const { rows: [act] } = await pool.query(`SELECT * FROM previred_planilla WHERE id = $1`, [p.id]);
        return res.json({ success: true, cargadas: n, planilla: await leerDetalle(act) });
    } catch (error) {
        console.error('❌ [PREVIRED] Error cargando liquidaciones:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudieron cargar las liquidaciones.' });
    }
};

// ---------------------------------------------------------------------------
// LÍNEAS A MANO / POR EXCEL
// ---------------------------------------------------------------------------
const armarLinea = (b) => {
    const l = {};
    for (const [k, tipo] of Object.entries(CAMPOS_LINEA)) {
        if (b[k] !== undefined) l[k] = normalizarCampo(tipo, b[k]);
    }
    if (l.sexo) l.sexo = String(l.sexo).toUpperCase().slice(0, 1);
    if (l.tipo_jornada) l.tipo_jornada = /parc/i.test(l.tipo_jornada) ? 'parcial' : 'completa';
    if (l.movimiento) l.movimiento = MOVIMIENTOS[l.movimiento] ? l.movimiento : '0';
    if (b.rut !== undefined) {
        const limpio = cleanRut(String(b.rut || ''));
        l.rut_encrypted = limpio ? encrypt(limpio) : null;
        l.rut_hash = limpio ? generateHash(limpio.replace('-', '')) : null;
    }
    return l;
};

export const agregarLineas = async (req, res) => {
    try {
        const p = await filaPermitida(req, 'previred_planilla', req.params.id);
        if (!p) return res.status(404).json({ success: false, message: 'Esa planilla no existe.' });
        if (bloqueadaParaEditar(p)) return res.status(409).json({ success: false, message: 'La planilla ya se cargó en Previred.' });
        const lote = Array.isArray(req.body?.lineas) ? req.body.lineas : [req.body || {}];
        if (!lote.length || lote.length > 500) return res.status(400).json({ success: false, message: 'Entre 1 y 500 trabajadores por vez.' });
        const origen = req.body?.origen === 'excel' ? 'excel' : 'manual';
        const { rows: [{ max }] } = await pool.query(`SELECT COALESCE(max(orden), -1) AS max FROM previred_linea WHERE planilla_id = $1`, [p.id]);
        let orden = Number(max) + 1;
        for (const b of lote) {
            const l = { ...armarLinea(b), origen, orden: orden++ };
            const cols = Object.keys(l);
            await pool.query(
                `INSERT INTO previred_linea (planilla_id, ${cols.join(', ')}) VALUES ($1, ${cols.map((_, i) => `$${i + 2}`).join(', ')})`,
                [p.id, ...cols.map(c => l[c])]);
        }
        if (p.estado === 'pendiente') await pool.query(`UPDATE previred_planilla SET estado = 'datos_listos' WHERE id = $1`, [p.id]);
        await anotarPrevired(null, p.id, req, { tipo: 'lineas', desde: p.estado, hasta: p.estado === 'pendiente' ? 'datos_listos' : p.estado, detalle: { agregadas: lote.length, origen } });
        await validarYResumir(p.id);
        const { rows: [act] } = await pool.query(`SELECT * FROM previred_planilla WHERE id = $1`, [p.id]);
        return res.json({ success: true, planilla: await leerDetalle(act) });
    } catch (error) {
        console.error('❌ [PREVIRED] Error agregando líneas:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudieron agregar los trabajadores.' });
    }
};

const lineaPermitida = async (req, lineaId) => {
    if (!/^[0-9a-f-]{36}$/i.test(String(lineaId || ''))) return null;
    const { rows: [l] } = await pool.query(`SELECT * FROM previred_linea WHERE id = $1::uuid`, [lineaId]);
    if (!l) return null;
    const p = await filaPermitida(req, 'previred_planilla', l.planilla_id);
    return p ? { l, p } : null;
};

export const editarLinea = async (req, res) => {
    try {
        const r = await lineaPermitida(req, req.params.lineaId);
        if (!r) return res.status(404).json({ success: false, message: 'Esa línea no existe.' });
        if (bloqueadaParaEditar(r.p)) return res.status(409).json({ success: false, message: 'La planilla ya se cargó en Previred.' });
        const l = armarLinea(req.body || {});
        const cols = Object.keys(l);
        if (!cols.length) return res.status(400).json({ success: false, message: 'No había nada que cambiar.' });
        await pool.query(
            `UPDATE previred_linea SET ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')}, updated_at = now() WHERE id = $1`,
            [r.l.id, ...cols.map(c => l[c])]);
        // Si la planilla estaba validada y alguien cambia un dato, vuelve a revisión.
        if (r.p.estado === 'validada') await pool.query(`UPDATE previred_planilla SET estado = 'datos_listos' WHERE id = $1`, [r.p.id]);
        await anotarPrevired(null, r.p.id, req, {
            tipo: 'ajuste', desde: r.p.estado, hasta: r.p.estado === 'validada' ? 'datos_listos' : r.p.estado,
            detalle: { linea: r.l.id, campos: cols.filter(c => !c.startsWith('rut_')) },
        });
        await validarYResumir(r.p.id);
        const { rows: [act] } = await pool.query(`SELECT * FROM previred_planilla WHERE id = $1`, [r.p.id]);
        return res.json({ success: true, planilla: await leerDetalle(act) });
    } catch (error) {
        console.error('❌ [PREVIRED] Error editando la línea:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo guardar el cambio.' });
    }
};

export const borrarLinea = async (req, res) => {
    try {
        const r = await lineaPermitida(req, req.params.lineaId);
        if (!r) return res.status(404).json({ success: false, message: 'Esa línea no existe.' });
        if (bloqueadaParaEditar(r.p)) return res.status(409).json({ success: false, message: 'La planilla ya se cargó en Previred.' });
        await pool.query(`DELETE FROM previred_linea WHERE id = $1`, [r.l.id]);
        await anotarPrevired(null, r.p.id, req, { tipo: 'ajuste', desde: r.p.estado, hasta: r.p.estado, detalle: { borrada: r.l.id, nombre: `${r.l.nombres || ''} ${r.l.apellido_paterno || ''}`.trim() } });
        await validarYResumir(r.p.id);
        const { rows: [act] } = await pool.query(`SELECT * FROM previred_planilla WHERE id = $1`, [r.p.id]);
        return res.json({ success: true, planilla: await leerDetalle(act) });
    } catch (error) {
        console.error('❌ [PREVIRED] Error borrando la línea:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo borrar la línea.' });
    }
};

// ---------------------------------------------------------------------------
// VALIDAR, ARCHIVO Y ESTADOS
// ---------------------------------------------------------------------------
export const validarPlanilla = async (req, res) => {
    try {
        const p = await filaPermitida(req, 'previred_planilla', req.params.id);
        if (!p) return res.status(404).json({ success: false, message: 'Esa planilla no existe.' });
        const act = await validarYResumir(p.id);
        let estado = act.estado;
        if (act.estado === 'datos_listos' && act.errores === 0 && act.trabajadores > 0) {
            await pool.query(`UPDATE previred_planilla SET estado = 'validada' WHERE id = $1`, [p.id]);
            estado = 'validada';
        }
        await anotarPrevired(null, p.id, req, { tipo: 'validacion', desde: act.estado, hasta: estado, detalle: { errores: act.errores, advertencias: act.advertencias } });
        const { rows: [fin] } = await pool.query(`SELECT * FROM previred_planilla WHERE id = $1`, [p.id]);
        return res.json({ success: true, planilla: await leerDetalle(fin) });
    } catch (error) {
        console.error('❌ [PREVIRED] Error validando:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo validar.' });
    }
};

export const archivoPrevired = async (req, res) => {
    try {
        const p = await filaPermitida(req, 'previred_planilla', req.params.id);
        if (!p) return res.status(404).json({ success: false, message: 'Esa planilla no existe.' });
        const act = await validarYResumir(p.id);
        if (act.errores > 0) return res.status(409).json({ success: false, message: `La planilla tiene ${act.errores} error(es). Corrígelos antes de generar el archivo.` });
        if (!act.trabajadores) return res.status(409).json({ success: false, message: 'La planilla no tiene trabajadores.' });
        const ctx = await contexto(p);
        const { rows: lineas } = await pool.query(`SELECT * FROM previred_linea WHERE planilla_id = $1 ORDER BY orden, created_at`, [p.id]);
        const contenido = generarArchivo(lineas.map(l => ({ ...l, rut: leer(l.rut_encrypted) })), { periodo: ctx.periodo, mutual: ctx.mutual });
        await pool.query(`UPDATE previred_planilla SET archivo_at = now(), archivo_por = $2, layout_version = $3 WHERE id = $1`,
            [p.id, req.user?.usuarioId || null, LAYOUT_VERSION]);
        await anotarPrevired(null, p.id, req, { tipo: 'archivo', desde: p.estado, hasta: p.estado, detalle: { lineas: lineas.length, layout: LAYOUT_VERSION } });
        const { rows: [emp] } = await pool.query(`SELECT rut_encrypted FROM empresa WHERE id = $1`, [p.empresa_id]);
        const rutEmp = (leer(emp?.rut_encrypted) || 'empresa').replace(/[^0-9kK]/g, '');
        await registrar(req, { modulo: 'previred', accion: 'archivo', entidad: 'empresa', entidadId: p.empresa_id, descripcion: `Generó el archivo Previred de ${nombrePeriodo(ctx.periodo)}` });
        return res.json({
            success: true, nombre: `previred_${rutEmp}_${ctx.periodo.replace('-', '')}.txt`, contenido,
            layout: { version: LAYOUT_VERSION, validado: LAYOUT_VALIDADO },
        });
    } catch (error) {
        console.error('❌ [PREVIRED] Error generando el archivo:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo generar el archivo.' });
    }
};

export const aplicarEstadoPrevired = async (p, hasta, req, { motivo = '', fechaPago = null, folio = null, origenCambio = 'estado', saltarReglas = false } = {}) => {
    const desde = p.estado;
    const falla = (status, message) => { const e = new Error(message); e.status = status; throw e; };
    if (!ESTADO_PREVIRED[hasta]) falla(400, 'Estado desconocido.');
    if (desde === hasta) falla(400, 'La planilla ya está en ese estado.');
    if (!saltarReglas) {
        if (!puedeIrPrevired(desde, hasta)) falla(409, `No se puede pasar de «${ESTADO_PREVIRED[desde].label}» a «${ESTADO_PREVIRED[hasta].label}».`);
        if (esRetrocesoPrevired(desde, hasta) && String(motivo).trim().length < 5) falla(400, 'Volver atrás pide motivo.');
        if (hasta === 'validada' && (p.errores > 0 || !p.trabajadores)) falla(409, 'Solo se valida una planilla con trabajadores y sin errores.');
        if (hasta === 'sin_trabajadores' && String(motivo).trim().length < 5) falla(400, 'Indica por qué no tiene trabajadores este mes.');
        if (hasta === 'pagada' && !fechaPago) falla(400, 'Indica la fecha de pago.');
        const fechaMala = errorFechaPago(fechaPago, periodoDeFila(p));
        if (fechaMala) falla(400, fechaMala);
    }
    const sets = ['estado = $2', 'updated_at = now()'];
    const vals = [p.id, hasta];
    if (hasta === 'cargada') sets.push('cargada_at = now()');
    if (hasta === 'notificada') sets.push('notificada_at = now()');
    if (hasta === 'pagada') {
        sets.push('pagada_at = now()');
        vals.push(fechaPago); sets.push(`fecha_pago = $${vals.length}::date`);
        vals.push(folio ? String(folio).slice(0, 40) : null); sets.push(`folio = COALESCE($${vals.length}, folio)`);
    }
    const cli = await pool.connect();
    try {
        await cli.query('BEGIN');
        const { rows: [act] } = await cli.query(
            `UPDATE previred_planilla SET ${sets.join(', ')} WHERE id = $1 AND estado = $${vals.length + 1} RETURNING *`,
            [...vals, desde]);
        if (!act) falla(409, 'Alguien cambió esta planilla recién. Recarga y vuelve a intentar.');
        await anotarPrevired(cli, p.id, req, {
            tipo: origenCambio, desde, hasta, motivo: String(motivo || '').trim() || null,
            organizacionId: p.organizacion_id, detalle: hasta === 'pagada' ? { fecha_pago: fechaPago, folio } : null,
        });
        await cli.query('COMMIT');
        return act;
    } catch (e) {
        await cli.query('ROLLBACK').catch(() => {});
        throw e;
    } finally {
        cli.release();
    }
};

export const cambiarEstadoPrevired = async (req, res) => {
    try {
        const p = await filaPermitida(req, 'previred_planilla', req.params.id);
        if (!p) return res.status(404).json({ success: false, message: 'Esa planilla no existe.' });
        const { estado, motivo, fechaPago, folio } = req.body || {};
        const fp = fechaPago && /^\d{4}-\d{2}-\d{2}$/.test(fechaPago) ? fechaPago : null;
        const act = await aplicarEstadoPrevired(p, estado, req, { motivo, fechaPago: fp, folio });
        return res.json({ success: true, planilla: await leerDetalle(act) });
    } catch (error) {
        if (error.status) return res.status(error.status).json({ success: false, message: error.message });
        console.error('❌ [PREVIRED] Error cambiando estado:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo cambiar el estado.' });
    }
};

export const editarPlanilla = async (req, res) => {
    try {
        const p = await filaPermitida(req, 'previred_planilla', req.params.id);
        if (!p) return res.status(404).json({ success: false, message: 'Esa planilla no existe.' });
        const b = req.body || {};
        const sets = [], vals = [p.id];
        if (b.notas !== undefined) { vals.push(String(b.notas || '').slice(0, 2000) || null); sets.push(`notas = $${vals.length}`); }
        if (b.responsableId !== undefined) {
            if (b.responsableId) {
                const { rows: ok } = await pool.query(
                    `SELECT 1 FROM usuario WHERE id = $1::uuid AND organizacion_id IS NOT DISTINCT FROM $2::uuid AND activo`,
                    [b.responsableId, req.user?.organizacionId || null]);
                if (!ok.length) return res.status(400).json({ success: false, message: 'Ese responsable no es de tu equipo.' });
            }
            vals.push(b.responsableId || null); sets.push(`responsable_id = $${vals.length}`);
        }
        if (!sets.length) return res.status(400).json({ success: false, message: 'No había nada que cambiar.' });
        await pool.query(`UPDATE previred_planilla SET ${sets.join(', ')}, updated_at = now() WHERE id = $1`, vals);
        await anotarPrevired(null, p.id, req, { tipo: 'ajuste', desde: p.estado, hasta: p.estado, detalle: { campos: Object.keys(b) } });
        const { rows: [act] } = await pool.query(`SELECT * FROM previred_planilla WHERE id = $1`, [p.id]);
        return res.json({ success: true, planilla: await leerDetalle(act) });
    } catch (error) {
        console.error('❌ [PREVIRED] Error editando la planilla:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo guardar.' });
    }
};

// ---------------------------------------------------------------------------
// COMENZAR EL PROCESO · 22-10-2026
// ---------------------------------------------------------------------------
// Quien lo aprieta toma la planilla (si no tenía responsable), se cargan los
// trabajadores desde las liquidaciones aprobadas y se valida. Queda en el
// historial que el mes se empezó a trabajar.
export const comenzarPrevired = async (req, res) => {
    try {
        const p = await filaPermitida(req, 'previred_planilla', req.params.id);
        if (!p) return res.status(404).json({ success: false, message: 'Esa planilla no existe.' });
        if (!['pendiente', 'datos_listos'].includes(p.estado)) {
            return res.status(409).json({ success: false, message: 'Esta planilla ya está en curso.' });
        }
        if (!p.responsable_id && req.user?.usuarioId) {
            await pool.query(`UPDATE previred_planilla SET responsable_id = $2 WHERE id = $1 AND responsable_id IS NULL`, [p.id, req.user.usuarioId]);
        }
        const cargadas = await cargarDesdeLiquidaciones(p, req);
        const act = await validarYResumir(p.id);
        await anotarPrevired(null, p.id, req, {
            tipo: 'inicio', desde: p.estado, hasta: act?.estado || p.estado,
            detalle: { lineas: cargadas, errores: act?.errores || 0 },
        });
        const { rows: [fin] } = await pool.query(`SELECT * FROM previred_planilla WHERE id = $1`, [p.id]);
        return res.json({ success: true, cargadas, planilla: await leerDetalle(fin) });
    } catch (error) {
        console.error('❌ [PREVIRED] Error comenzando el proceso:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo comenzar el proceso.' });
    }
};

/** Varias a la vez: «cargadas en Previred», «pagadas», «declaradas sin pago». */
export const estadoMasivoPrevired = async (req, res) => {
    try {
        const { ids, estado, motivo, fechaPago, folio } = req.body || {};
        if (!Array.isArray(ids) || !ids.length || ids.length > 500) {
            return res.status(400).json({ success: false, message: 'Elige entre 1 y 500 planillas.' });
        }
        const fp = fechaPago && /^\d{4}-\d{2}-\d{2}$/.test(fechaPago) ? fechaPago : null;
        const ok = [], fallas = [];
        for (const id of ids) {
            const p = await filaPermitida(req, 'previred_planilla', id);
            if (!p) { fallas.push({ id, motivo: 'No existe.' }); continue; }
            try {
                await aplicarEstadoPrevired(p, estado, req, { motivo, fechaPago: fp, folio });
                ok.push(id);
            } catch (e) {
                fallas.push({ id, motivo: e.message });
            }
        }
        return res.json({ success: true, cambiadas: ok.length, fallas });
    } catch (error) {
        console.error('❌ [PREVIRED] Error en el cambio masivo:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo aplicar el cambio.' });
    }
};

/** Cliente por fila y un mes por columna, con el estado de cada planilla. */
export const mesesPrevired = async (req, res) => {
    try {
        const hasta = leerPeriodo(req.query.hasta);
        const n = Math.min(12, Math.max(3, parseInt(req.query.meses, 10) || 6));
        if (!hasta) return res.status(400).json({ success: false, message: 'Período inválido (YYYY-MM).' });
        const meses = Array.from({ length: n }, (_, i) => sumarMesesPeriodo(hasta, i - n + 1));
        const s = await alcance(req, 'p', 3);
        const { rows } = await pool.query(
            `SELECT p.id, p.empresa_id, to_char(p.periodo, 'YYYY-MM') AS periodo, p.estado, p.total_pagar,
                    p.trabajadores, p.errores, p.vencimiento, p.fecha_pago,
                    e.razon_social, e.rut_encrypted, u.nombre AS responsable_nombre, p.responsable_id
               FROM previred_planilla p
               JOIN empresa e ON e.id = p.empresa_id
               LEFT JOIN usuario u ON u.id = p.responsable_id
              WHERE p.periodo BETWEEN $1::date AND $2::date AND ${s.sql}
              ORDER BY e.razon_social, p.periodo`,
            [fechaPeriodo(meses[0]), fechaPeriodo(hasta), ...s.params]);
        const porEmpresa = new Map();
        for (const r of rows) {
            if (!porEmpresa.has(r.empresa_id)) {
                porEmpresa.set(r.empresa_id, {
                    empresa_id: r.empresa_id, razon_social: r.razon_social, rut: rutVisible(r.rut_encrypted),
                    responsable_nombre: null, celdas: {}, pendientes: 0, por_pagar: 0,
                });
            }
            const f = porEmpresa.get(r.empresa_id);
            f.responsable_nombre = r.responsable_nombre || f.responsable_nombre;
            f.responsable_id = r.responsable_id || f.responsable_id || null;
            f.celdas[r.periodo] = {
                id: r.id, estado: r.estado, total_pagar: Number(r.total_pagar) || 0,
                trabajadores: Number(r.trabajadores) || 0, errores: Number(r.errores) || 0,
                vencimiento: iso(r.vencimiento), fecha_pago: iso(r.fecha_pago),
            };
            if (!['pagada', 'sin_trabajadores'].includes(r.estado)) {
                f.pendientes++;
                f.por_pagar += Number(r.total_pagar) || 0;
            }
        }
        return res.json({ success: true, meses, filas: [...porEmpresa.values()] });
    } catch (error) {
        console.error('❌ [PREVIRED] Error en la vista mensual:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo cargar la vista mensual.' });
    }
};

// ---------------------------------------------------------------------------
// AVISOS
// ---------------------------------------------------------------------------
export const avisarPrevired = async (req, res) => {
    try {
        const { ids, prueba, correoPrueba } = req.body || {};
        if (!Array.isArray(ids) || !ids.length || ids.length > 300) return res.status(400).json({ success: false, message: 'Elige entre 1 y 300 planillas.' });
        if (prueba && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(correoPrueba || ''))) {
            return res.status(400).json({ success: false, message: 'Para la prueba, indica a qué correo mandarla.' });
        }
        const items = [], rechazos = [];
        for (const id of ids) {
            const p = await filaPermitida(req, 'previred_planilla', id);
            if (!p) { rechazos.push({ id, motivo: 'No existe.' }); continue; }
            const { rows: [e] } = await pool.query(
                `SELECT e.razon_social, e.rut_encrypted, e.email_corporativo, f.correos_aviso
                   FROM empresa e LEFT JOIN empresa_ficha_tributaria f ON f.empresa_id = e.id WHERE e.id = $1`, [p.empresa_id]);
            if (!['cargada', 'notificada', 'vencida', 'dnp'].includes(p.estado)) {
                rechazos.push({ id, razonSocial: e?.razon_social, motivo: 'Solo se avisa una planilla ya cargada en Previred.' });
                continue;
            }
            const { asunto, cuerpo } = correoPrevired({ ...p, periodo: periodoDeFila(p), vencimiento: iso(p.vencimiento), razon_social: e.razon_social, rut: rutVisible(e.rut_encrypted) });
            items.push({ id: p.id, empresaId: p.empresa_id, razonSocial: e.razon_social, correos: correosDeAviso(e), asunto, cuerpo });
        }
        if (!items.length) return res.status(400).json({ success: false, message: 'Ninguna de las elegidas se puede avisar.', rechazos });
        const estado = await lanzarAvisos({
            req, modulo: 'previred', items, prueba: !!prueba, correoPrueba,
            alEnviar: async (it, usuario) => {
                const reqSistema = { user: usuario };
                const { rows: [p] } = await pool.query(`SELECT * FROM previred_planilla WHERE id = $1`, [it.id]);
                if (!p) return;
                if (p.estado === 'cargada') {
                    try { await aplicarEstadoPrevired(p, 'notificada', reqSistema, { origenCambio: 'aviso', saltarReglas: true }); }
                    catch (e) { console.error(`⚠️ [PREVIRED] Aviso enviado pero no se pudo cambiar el estado: ${e.message}`); }
                } else {
                    await anotarPrevired(null, p.id, reqSistema, { tipo: 'aviso', desde: p.estado, hasta: p.estado });
                }
            },
        });
        await registrar(req, { modulo: 'previred', accion: 'avisar', descripcion: `${prueba ? 'Prueba de aviso' : 'Aviso'} Previred a ${items.length} cliente(s)` });
        return res.json({ success: true, iniciado: true, total: items.length, rechazos, progreso: estado });
    } catch (error) {
        if (error.status) return res.status(error.status).json({ success: false, message: error.message });
        console.error('❌ [PREVIRED] Error lanzando avisos:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudieron enviar los avisos.' });
    }
};

export const progresoAvisosPrevired = (req, res) =>
    res.json({ success: true, progreso: progresoAvisos('previred', req.user?.organizacionId) });

// ---------------------------------------------------------------------------
// CLAVES DE PREVIRED · cada cliente las suyas
// ---------------------------------------------------------------------------
export const leerCredencialesPrevired = async (req, res) => {
    try {
        const empresaId = req.params.empresaId;
        if (!await empresaPermitida(req, empresaId)) return res.status(404).json({ success: false, message: 'Esa empresa no existe.' });
        const { rows: [c] } = await pool.query(
            `SELECT e.razon_social, c.previred_rut_encrypted, c.previred_password_encrypted
               FROM empresa e LEFT JOIN empresa_credenciales c ON c.empresa_id = e.id
              WHERE e.id = $1 AND e.organizacion_id IS NOT DISTINCT FROM $2::uuid`,
            [empresaId, req.user?.organizacionId || null]);
        if (!c) return res.status(404).json({ success: false, message: 'Esa empresa no existe.' });
        // El rastro va ANTES de entregar la clave: mejor no entregarla que
        // entregarla sin registro.
        await registrar(req, {
            modulo: 'previred', accion: 'ver_credenciales', entidad: 'empresa', entidadId: empresaId,
            descripcion: `Consultó la clave de Previred de «${c.razon_social}»`,
        });
        return res.json({ success: true, credenciales: { usuario: rutVisible(c.previred_rut_encrypted), clave: leer(c.previred_password_encrypted) } });
    } catch (error) {
        console.error('❌ [PREVIRED] Error leyendo credenciales:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudieron leer las credenciales.' });
    }
};

export const guardarCredencialesPrevired = async (req, res) => {
    try {
        const empresaId = req.params.empresaId;
        const emp = await empresaPermitida(req, empresaId);
        if (!emp) return res.status(404).json({ success: false, message: 'Esa empresa no existe.' });
        const { usuario, clave } = req.body || {};
        if (usuario !== undefined && usuario !== '' && !validateRut(String(usuario))) {
            return res.status(400).json({ success: false, message: 'El usuario de Previred es un RUT: revisa el dígito verificador.' });
        }
        const u = usuario === undefined ? null : (usuario ? encrypt(cleanRut(String(usuario))) : '');
        const k = clave === undefined ? null : (clave ? encrypt(String(clave)) : '');
        if (u === null && k === null) return res.status(400).json({ success: false, message: 'No había nada que guardar.' });
        await pool.query(
            `INSERT INTO empresa_credenciales
                (empresa_id, sii_rut_encrypted, sii_email_encrypted, sii_password_encrypted, web_password_encrypted,
                 previred_rut_encrypted, previred_password_encrypted)
             SELECT e.id, COALESCE(e.rut_encrypted, ''), '', '', '', COALESCE($2, ''), COALESCE($3, '')
               FROM empresa e WHERE e.id = $1
             ON CONFLICT (empresa_id) DO UPDATE SET
                previred_rut_encrypted = COALESCE($2, empresa_credenciales.previred_rut_encrypted),
                previred_password_encrypted = COALESCE($3, empresa_credenciales.previred_password_encrypted),
                updated_at = now()`,
            [empresaId, u, k]);
        await registrar(req, {
            modulo: 'previred', accion: 'guardar_credenciales', entidad: 'empresa', entidadId: empresaId,
            descripcion: 'Actualizó las credenciales de Previred',
        });
        return res.json({ success: true });
    } catch (error) {
        console.error('❌ [PREVIRED] Error guardando credenciales:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudieron guardar las credenciales.' });
    }
};
