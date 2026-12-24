// ============================================================================
// MÓDULO IVA · F29 MENSUAL POR CLIENTE · 20-10-2026
// ----------------------------------------------------------------------------
// Una declaración por cliente y mes (f29_declaracion), con su historial
// (f29_evento). El flujo es el que el equipo ya hacía a mano:
//
//   pendiente → datos listos → guardado (en el SII) → notificado → declarado
//
// con dos salidas: «vencido» (pasó la fecha sin pago) y «no declarar».
//
// De dónde sale cada cifra:
//   · compras y ventas: los documentos que el robot del SII ya carga por
//     empresa (documentos_*_empresa), agrupados por PERIODO TRIBUTARIO;
//   · impuesto único: las liquidaciones aprobadas de Remuneraciones;
//   · remanente: el que dejó la declaración del mes anterior;
//   · tasa de PPM: la ficha tributaria del cliente;
//   · honorarios: las boletas recibidas del SII (honorario_recibido). Desde el
//     15-12-2026 «Extraer del SII» del F29 también las trae, mes a mes.
// Todo se puede ajustar a mano; el ajuste pide motivo y queda en el historial.
//
// SU MUNDO: cada consulta va acotada a la organización del usuario y, si entra
// «desde cero», a sus empresas asignadas (utils/declaracionesComun.js, alcance).
// ============================================================================
import { pool } from '../database/db.js';
import { empresaPermitida, empresasVisibles } from '../utils/scope.js';
import { decrypt, encrypt, generateHash } from '../utils/crypto.js';
import { formatRut, cleanRut, validateRut } from '../lib/rut.js';
import { registrar } from '../utils/bitacora.js';
import { notificar } from '../utils/notificaciones.js';
import { avisarQueHayQueContabilizar } from '../utils/avisoContabilizar.js';
import {
    calcularF29, alertasF29, lineasSii, CAMPOS_ENTRADA_F29, ETIQUETA_CAMPO_F29, resumirDocumentos, extrasDeOrigen,
} from '../lib/f29Calculo.js';
import {
    puedeIrF29, esRetrocesoF29, ESTADO_EMPRESA_DE_F29, ESTADO_F29, vencimientoDelPeriodo,
    sumarMesesPeriodo, nombrePeriodo, ESTADOS_F29, ESTADO_F29_DE_EMPRESA, tipoFallaExtraccion,
    resumirFallaNavegador,
} from '../lib/declaraciones.js';
import {
    leerPeriodo, fechaPeriodo, feriados, indicadoresDe, tasaRetencionDe, alcance, filaPermitida,
    anotarF29, correosDeAviso, aEntero, aTasa, aDecimal, equipoDe, errorFechaPago,
} from '../utils/declaracionesComun.js';
import { correoF29, lanzarAvisos, progresoAvisos } from '../utils/avisosDeclaracion.js';
import { ejecutarRobotSII } from '../components/contabilidad/scripts/sincronizador_sii.mjs';
import { sinReintento as sinReintentoSii, explicar as explicarFallaSii } from '../services/extraccionSii.js';
import { cargarJSONaBD } from '../components/contabilidad/scripts/subir_documentos_db.mjs';
import { credencialesSiiDeEmpresa } from '../utils/credencialesSii.js';
import { leerPropuestaF29Sii } from '../services/propuestaF29Sii.js';
import { ejecutarRobotBheRecibidas } from '../sii_core/sii_boleta_honorarios/bheRecibidas.mjs';
import { guardarHonorariosSii } from '../services/honorariosSii.js';
import { compararConPropuesta, compararComprasVentas } from '../lib/propuestaF29.js';
import { enParalelo, crearCupo } from '../lib/enParalelo.js';
import {
    estadoSincronizacion, comenzarSincronizacion, avanzarSincronizacion, terminarSincronizacion,
} from '../utils/estadoSincronizacion.js';
import { estadoRobot } from '../components/facturacion/scripts/factura_masiva.mjs';

const descifrarRut = (v) => {
    try { const x = v ? decrypt(v) : null; return x ? formatRut(x) : null; } catch { return null; }
};

const periodoDeFila = (d) => (d?.periodo instanceof Date
    ? `${d.periodo.getFullYear()}-${String(d.periodo.getMonth() + 1).padStart(2, '0')}`
    : String(d?.periodo || '').slice(0, 7));

const iso = (v) => (v instanceof Date
    ? `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`
    : (v ? String(v).slice(0, 10) : null));

// Las columnas que el cálculo lee y escribe. Se listan para no mandar a la
// pantalla ni aceptar de ella nada que no sea parte del formulario.
const CAMPOS_CALCULADOS = ['remanente_reajustado', 'credito_fiscal', 'iva_determinado', 'iva_pagar',
    'remanente_siguiente', 'base_ppm', 'ppm', 'retencion_honorarios', 'total_pagar', 'sin_movimiento'];

// Fuentes que no pisa un recálculo: lo que alguien ajustó a mano se respeta.
const FUENTE_MANUAL = 'manual';

// ---------------------------------------------------------------------------
// LA CARTERA DEL MES · a quién hay que declararle
// ---------------------------------------------------------------------------
// Nunca una empresa creada por un usuario Cliente. Después, la ficha manda:
// con ficha, declara si la ficha dice «declara F29», aunque la empresa esté
// inactiva o fuera de cartera (15-12-2026: «la lista que manda es esta»; hay
// clientes de F29 que siguen inactivos para el cobro). Sin ficha, la misma vara
// que el Cobro del Mes (en cartera y activa) y se respeta el «NO DECLARAR».
const SQL_CARTERA_F29 = `
    (
        SELECT u.rol::text FROM audita a JOIN usuario u ON a.usuario_id = u.id
         WHERE a.empresa_id = e.id ORDER BY a.fecha_asignacion ASC LIMIT 1
    ) IS DISTINCT FROM 'Cliente'
    AND (CASE WHEN f.empresa_id IS NOT NULL THEN f.declara_f29 IS TRUE
              ELSE e.en_cartera IS NOT FALSE
                   AND e.activo IS NOT FALSE
                   AND e.estado_f29 IS DISTINCT FROM 'NO DECLARAR' END)`;

/** Crea las declaraciones que falten del periodo. Devuelve cuántas creó. */
export const generarPeriodoF29 = async ({ organizacionId, periodo, req = null, soloEmpresas = null }) => {
    const params = [organizacionId || null, fechaPeriodo(periodo)];
    let filtro = '';
    if (Array.isArray(soloEmpresas)) {
        params.push(soloEmpresas);
        filtro = `AND e.id = ANY($3::uuid[])`;
    }
    const { rows: cartera } = await pool.query(
        `SELECT e.id, e.razon_social, e.responsable_id, e.organizacion_id,
                f.tasa_ppm, f.dia_vencimiento_f29
           FROM empresa e
           LEFT JOIN empresa_ficha_tributaria f ON f.empresa_id = e.id
          WHERE e.organizacion_id IS NOT DISTINCT FROM $1::uuid
            AND ${SQL_CARTERA_F29}
            AND NOT EXISTS (SELECT 1 FROM f29_declaracion d
                             WHERE d.empresa_id = e.id AND d.periodo = $2::date AND d.vigente)
            ${filtro}
          ORDER BY e.razon_social`,
        params);
    if (!cartera.length) return 0;

    const anterior = sumarMesesPeriodo(periodo, -1);
    const [fer, indAct, indAnt, tasaRet] = await Promise.all([
        feriados(), indicadoresDe(periodo), indicadoresDe(anterior), tasaRetencionDe(Number(periodo.slice(0, 4))),
    ]);
    const { rows: remanentes } = await pool.query(
        `SELECT empresa_id, remanente_siguiente FROM f29_declaracion
          WHERE periodo = $1::date AND vigente AND empresa_id = ANY($2::uuid[])`,
        [fechaPeriodo(anterior), cartera.map(c => c.id)]);
    const remDe = new Map(remanentes.map(r => [r.empresa_id, Number(r.remanente_siguiente) || 0]));

    const ahora = new Date().toISOString();
    const quien = req?.user?.nombre || 'Sistema';
    let creadas = 0;
    const cli = await pool.connect();
    try {
        await cli.query('BEGIN');
        for (const e of cartera) {
            const origen = {
                remanente_anterior: { fuente: remDe.has(e.id) ? 'sistema' : 'sin_dato', fecha: ahora, usuario: quien },
                tasa_ppm: { fuente: e.tasa_ppm != null ? 'ficha' : 'sin_dato', fecha: ahora, usuario: quien },
                tasa_retencion: { fuente: 'parametro', fecha: ahora, usuario: quien },
                utm_actual: { fuente: indAct.utm ? 'parametro' : 'sin_dato', fecha: ahora, usuario: quien },
                utm_anterior: { fuente: indAnt.utm ? 'parametro' : 'sin_dato', fecha: ahora, usuario: quien },
            };
            const entrada = {
                remanente_anterior: remDe.get(e.id) || 0,
                utm_anterior: indAnt.utm, utm_actual: indAct.utm,
                tasa_ppm: Number(e.tasa_ppm) || 0, tasa_retencion: tasaRet,
            };
            const calc = calcularF29(entrada);
            const { rows: [nueva] } = await cli.query(
                `INSERT INTO f29_declaracion
                    (organizacion_id, empresa_id, periodo, estado, responsable_id, vencimiento,
                     remanente_anterior, utm_anterior, utm_actual, tasa_ppm, tasa_retencion,
                     remanente_reajustado, credito_fiscal, iva_determinado, iva_pagar, remanente_siguiente,
                     base_ppm, ppm, retencion_honorarios, total_pagar, sin_movimiento, origen)
                 VALUES ($1,$2,$3::date,'pendiente',$4,$5::date,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21::jsonb)
                 ON CONFLICT DO NOTHING
                 RETURNING id`,
                [e.organizacion_id, e.id, fechaPeriodo(periodo), e.responsable_id,
                 vencimientoDelPeriodo(periodo, e.dia_vencimiento_f29 || 20, fer),
                 entrada.remanente_anterior, entrada.utm_anterior, entrada.utm_actual,
                 entrada.tasa_ppm, entrada.tasa_retencion,
                 calc.remanente_reajustado, calc.credito_fiscal, calc.iva_determinado, calc.iva_pagar,
                 calc.remanente_siguiente, calc.base_ppm, calc.ppm, calc.retencion_honorarios,
                 calc.total_pagar, calc.sin_movimiento, JSON.stringify(origen)]);
            if (nueva) {
                creadas++;
                await anotarF29(cli, nueva.id, req, {
                    tipo: 'creacion', hasta: 'pendiente', organizacionId: e.organizacion_id,
                    detalle: { periodo },
                });
            }
        }
        await cli.query('COMMIT');
    } catch (e) {
        await cli.query('ROLLBACK').catch(() => {});
        throw e;
    } finally {
        cli.release();
    }
    return creadas;
};

// ---------------------------------------------------------------------------
// LISTA DEL MES
// ---------------------------------------------------------------------------
export const listarF29 = async (req, res) => {
    try {
        const periodo = leerPeriodo(req.query.periodo);
        if (!periodo) return res.status(400).json({ success: false, message: 'Período inválido (YYYY-MM).' });
        const s = await alcance(req, 'd', 2);

        const { rows } = await pool.query(
            `SELECT d.id, d.empresa_id, d.periodo, d.estado, d.vencimiento, d.sin_movimiento,
                    d.ventas_netas, d.ventas_exentas, d.compras_netas, d.compras_exentas,
                    d.debito_fiscal, d.credito_fiscal, d.iva_pagar, d.remanente_siguiente,
                    d.ppm, d.tasa_ppm, d.retencion_honorarios, d.impuesto_unico, d.total_pagar,
                    d.dte_emitidos, d.dte_recibidos, d.alertas, d.extraido_at, d.notificado_at,
                    d.declarado_at, d.fecha_pago, d.fuera_de_plazo, d.updated_at,
                    d.responsable_id, u.nombre AS responsable_nombre,
                    e.razon_social, e.rut_encrypted, e.email_corporativo, e.estado_pago,
                    f.correos_aviso, f.canal_aviso,
                    (SELECT max(ev.created_at) FROM f29_evento ev WHERE ev.declaracion_id = d.id) AS ultimo_evento,
                    EXISTS (SELECT 1 FROM f29_evento ev WHERE ev.declaracion_id = d.id AND ev.tipo = 'inicio') AS iniciado,
                    -- PPM ACUMULADO DEL AÑO (14-12-2026): enero hasta este mes,
                    -- el que se imputa en la Operación Renta.
                    (SELECT COALESCE(sum(a.ppm), 0) FROM f29_declaracion a
                      WHERE a.empresa_id = d.empresa_id AND a.vigente
                        AND a.periodo >= date_trunc('year', d.periodo)::date
                        AND a.periodo <= d.periodo) AS ppm_acumulado,
                    -- Cuántos meses entran en esa suma: el sistema tiene F29 desde
                    -- sep-2026, y un acumulado de 3 meses no es el del año.
                    (SELECT count(*)::int FROM f29_declaracion a
                      WHERE a.empresa_id = d.empresa_id AND a.vigente
                        AND a.periodo >= date_trunc('year', d.periodo)::date
                        AND a.periodo <= d.periodo) AS ppm_meses,
                    -- MESES ANTERIORES SIN CERRAR (22-10-2026): «ver si tiene algo
                    -- pendiente» sin abrir mes por mes. Hasta 24 meses atrás.
                    ARRAY(SELECT to_char(p.periodo, 'YYYY-MM') FROM f29_declaracion p
                           WHERE p.empresa_id = d.empresa_id AND p.vigente AND p.periodo < d.periodo
                             AND p.periodo >= (d.periodo - interval '24 months')
                             AND p.estado NOT IN ('declarado', 'no_declarar')
                           ORDER BY p.periodo) AS periodos_pendientes,
                    -- LA ÚLTIMA PROPUESTA DEL SII (14-12-2026): para decir en el
                    -- Dashboard si coincide y si quedó guardada en el SII.
                    ps.total_sii AS sii_total, ps.rcv_cuadra AS sii_cuadra,
                    ps.guardado_sii AS sii_guardado, ps.created_at AS sii_leido_at
               FROM f29_declaracion d
               JOIN empresa e ON e.id = d.empresa_id
               LEFT JOIN usuario u ON u.id = d.responsable_id
               LEFT JOIN empresa_ficha_tributaria f ON f.empresa_id = d.empresa_id
               LEFT JOIN LATERAL (
                    SELECT pu.total_sii, pu.rcv_cuadra, pu.guardado_sii, pu.created_at
                      FROM f29_propuesta_sii pu
                     WHERE pu.declaracion_id = d.id AND pu.resultado = 'leida'
                     ORDER BY pu.created_at DESC
                     LIMIT 1) ps ON true
              WHERE d.periodo = $1::date AND d.vigente AND ${s.sql}
              ORDER BY e.razon_social`,
            [fechaPeriodo(periodo), ...s.params]);

        // Cuántos clientes de la cartera todavía no tienen declaración este mes:
        // así la pantalla puede ofrecer «generar» sin adivinar.
        const visibles = s.params[1] || null;
        const { rows: [faltan] } = await pool.query(
            `SELECT count(*)::int AS n
               FROM empresa e
               LEFT JOIN empresa_ficha_tributaria f ON f.empresa_id = e.id
              WHERE e.organizacion_id IS NOT DISTINCT FROM $1::uuid
                AND ${SQL_CARTERA_F29}
                AND NOT EXISTS (SELECT 1 FROM f29_declaracion d
                                 WHERE d.empresa_id = e.id AND d.periodo = $2::date AND d.vigente)
                AND ($3::uuid[] IS NULL OR e.id = ANY($3::uuid[]))`,
            [req.user?.organizacionId || null, fechaPeriodo(periodo), visibles]);

        const declaraciones = rows.map(r => ({
            ...r,
            periodo: periodoDeFila(r),
            vencimiento: iso(r.vencimiento),
            fecha_pago: iso(r.fecha_pago),
            rut: descifrarRut(r.rut_encrypted),
            rut_encrypted: undefined,
            correos: correosDeAviso(r),
            moroso: r.estado_pago === 'NO PAGADO' || r.estado_pago === 'SERVICIO SUSPENDIDO',
        }));

        const porEstado = Object.fromEntries(ESTADOS_F29.map(e => [e, 0]));
        let totalPagar = 0, porNotificar = 0;
        for (const d of declaraciones) {
            porEstado[d.estado] = (porEstado[d.estado] || 0) + 1;
            if (!['declarado', 'no_declarar'].includes(d.estado)) totalPagar += Number(d.total_pagar) || 0;
            if (d.estado === 'guardado') porNotificar++;
        }

        return res.json({
            success: true,
            periodo,
            equipo: await equipoDe(req),
            declaraciones,
            resumen: { total: declaraciones.length, porEstado, totalPagar, porNotificar, sinGenerar: faltan?.n || 0 },
        });
    } catch (error) {
        console.error('❌ [IVA] Error listando:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo cargar el mes.' });
    }
};

export const generarF29 = async (req, res) => {
    try {
        const periodo = leerPeriodo(req.body?.periodo);
        if (!periodo) return res.status(400).json({ success: false, message: 'Período inválido (YYYY-MM).' });
        const visibles = await empresasVisibles(req);
        const creadas = await generarPeriodoF29({
            organizacionId: req.user?.organizacionId || null, periodo, req, soloEmpresas: visibles,
        });
        await registrar(req, { modulo: 'iva', accion: 'generar', descripcion: `Generó ${creadas} declaración(es) F29 de ${nombrePeriodo(periodo)}` });
        return res.json({ success: true, creadas, message: creadas ? `Se crearon ${creadas} declaraciones.` : 'Todos los clientes ya tenían su declaración.' });
    } catch (error) {
        console.error('❌ [IVA] Error generando:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo generar el mes.' });
    }
};

// EL DÍA DEL DOCUMENTO · 04-12-2026. Lo que baja del SII trae solo el día y queda
// a las 00:00 UTC; en hora de Chile eso es la noche ANTERIOR, y las facturas del
// día 1 se iban al mes pasado (MR. PASTA, septiembre: 10 compras por $4.613.149).
// Las que emite el sistema sí traen hora, y esa se lee en hora de Chile.
export const fechaDocumento = (col) => `(CASE WHEN (${col} AT TIME ZONE 'UTC')::time = '00:00'
        THEN ${col} AT TIME ZONE 'UTC' ELSE ${col} AT TIME ZONE 'America/Santiago' END)`;

// ---------------------------------------------------------------------------
// DETALLE
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// CUÁNTO DEL MES ESTÁ CONTABILIZADO · 17-11-2026
// ---------------------------------------------------------------------------
// El F29 y la contabilidad leen los mismos documentos. Esto dice, en el
// detalle del F29, cuántos de los documentos del mes ya tienen su asiento:
// «Contabilidad: 12 de 40 compras y 30 de 30 ventas». No bloquea nada; es para
// saber si el mes está cerrado en los dos lados. Las boletas y comprobantes de
// pago (39, 41, 48) entran como total del mes y no se cuentan acá.
const contabilidadDelPeriodo = async (empresaId, periodo, esPrincipal) => {
    const p = fechaPeriodo(periodo);
    const t = esPrincipal
        ? { ventas: 'documentos_emitidos', compras: 'documentos_recibidos', conPeriodo: false }
        : { ventas: 'documentos_emitidos_empresa', compras: 'documentos_recibidos_empresa', conPeriodo: true };
    const filtro = t.conPeriodo
        ? `(x.periodo_tributario = $2::date
            OR (x.periodo_tributario IS NULL AND date_trunc('month', ${fechaDocumento('x.fecha_emision')})::date = $2::date))`
        : `date_trunc('month', ${fechaDocumento('x.fecha_emision')})::date = $2::date`;
    const contar = async (tabla, clase, colRut) => {
        const { rows: [r] } = await pool.query(
            `SELECT count(*)::int AS documentos,
                    count(*) FILTER (WHERE EXISTS (
                        SELECT 1 FROM comprobantes c
                         WHERE c.empresa_id = x.empresa_id AND c.clase = $3
                           AND c.tipo_dte = x.tipo_dte AND c.folio = x.folio
                           AND regexp_replace(upper(coalesce(c.rut_contraparte, '')), '[^0-9K]', '', 'g')
                             = regexp_replace(upper(coalesce(x.${colRut}, '')), '[^0-9K]', '', 'g')))::int AS contabilizados
               FROM ${tabla} x
              WHERE x.empresa_id = $1 AND x.tipo_dte NOT IN (39, 41, 48) AND ${filtro}`,
            [empresaId, p, clase]);
        return { documentos: r?.documentos || 0, contabilizados: r?.contabilizados || 0 };
    };
    const [ventas, compras] = await Promise.all([
        contar(t.ventas, 'venta', 'rut_cliente'),
        contar(t.compras, 'compra', 'rut_proveedor'),
    ]);
    return { ventas, compras };
};

const leerDetalle = async (req, d) => {
    const periodo = periodoDeFila(d);
    const anteriorP = sumarMesesPeriodo(periodo, -1);
    const [{ rows: [emp] }, { rows: eventos }, { rows: historial }, { rows: [ficha] }, { rows: [resp] }, { rows: vecinos }, { rows: pendientes }] = await Promise.all([
        pool.query(`SELECT razon_social, rut_encrypted, email_corporativo, estado_pago, giro, regimen_tributario, es_principal
                      FROM empresa WHERE id = $1`, [d.empresa_id]),
        pool.query(`SELECT id, tipo, estado_desde, estado_hasta, motivo, detalle, usuario_nombre, created_at
                      FROM f29_evento WHERE declaracion_id = $1 ORDER BY created_at DESC LIMIT 100`, [d.id]),
        pool.query(`SELECT periodo, estado, ventas_netas, compras_netas, iva_pagar, ppm, total_pagar,
                           remanente_siguiente, tasa_ppm
                      FROM f29_declaracion
                     WHERE empresa_id = $1 AND vigente AND periodo < $2::date
                     ORDER BY periodo DESC LIMIT 12`, [d.empresa_id, fechaPeriodo(periodo)]),
        pool.query(`SELECT * FROM empresa_ficha_tributaria WHERE empresa_id = $1`, [d.empresa_id]),
        pool.query(`SELECT nombre FROM usuario WHERE id = $1`, [d.responsable_id]),
        // El mes anterior y el siguiente del MISMO cliente, para recorrerlos
        // desde el detalle sin volver a la lista (22-10-2026).
        pool.query(`(SELECT 'anterior' AS lado, id, to_char(periodo, 'YYYY-MM') AS periodo, estado FROM f29_declaracion
                      WHERE empresa_id = $1 AND vigente AND periodo < $2::date ORDER BY periodo DESC LIMIT 1)
                    UNION ALL
                    (SELECT 'siguiente', id, to_char(periodo, 'YYYY-MM'), estado FROM f29_declaracion
                      WHERE empresa_id = $1 AND vigente AND periodo > $2::date ORDER BY periodo ASC LIMIT 1)`,
            [d.empresa_id, fechaPeriodo(periodo)]),
        // Los OTROS meses sin cerrar de este cliente (24 meses atrás y hacia adelante).
        pool.query(`SELECT id, to_char(periodo, 'YYYY-MM') AS periodo, estado, total_pagar FROM f29_declaracion
                     WHERE empresa_id = $1 AND vigente AND id <> $2
                       AND periodo >= ($3::date - interval '24 months')
                       AND estado NOT IN ('declarado', 'no_declarar')
                     ORDER BY periodo`, [d.empresa_id, d.id, fechaPeriodo(periodo)]),
    ]);
    const anterior = historial.find(h => periodoDeFila(h) === anteriorP) || null;
    // La propuesta: la de la tabla (desde el 14-12-2026) si es la más nueva; si
    // no, la del historial (lecturas anteriores a la tabla).
    const deEventos = propuestaDeEventos(eventos);
    const deTabla = await propuestaDeTabla(d.id).catch(() => null);
    const propuesta = deTabla && (!deEventos.propuesta_sii || new Date(deTabla.fecha) >= new Date(deEventos.propuesta_sii.fecha))
        ? deTabla : deEventos.propuesta_sii;
    let contabilidad = null;
    try { contabilidad = await contabilidadDelPeriodo(d.empresa_id, periodo, emp?.es_principal === true); }
    catch (e) { console.error(`⚠️ [IVA] No se pudo contar lo contabilizado: ${e.message}`); }
    return {
        ...d,
        periodo,
        contabilidad,
        vencimiento: iso(d.vencimiento),
        fecha_pago: iso(d.fecha_pago),
        responsable_nombre: resp?.nombre || null,
        empresa: emp ? {
            razon_social: emp.razon_social, rut: descifrarRut(emp.rut_encrypted), giro: emp.giro,
            regimen: emp.regimen_tributario, estado_pago: emp.estado_pago, email: emp.email_corporativo,
        } : null,
        correos: correosDeAviso({ correos_aviso: ficha?.correos_aviso, email_corporativo: emp?.email_corporativo }),
        ficha: ficha || null,
        vecinos: Object.fromEntries(vecinos.map(v => [v.lado, { id: v.id, periodo: v.periodo, estado: v.estado }])),
        otros_pendientes: pendientes.map(x => ({ ...x, total_pagar: Number(x.total_pagar) || 0 })),
        eventos,
        historial: historial.map(h => ({ ...h, periodo: periodoDeFila(h) })),
        anterior: anterior ? { ...anterior, periodo: periodoDeFila(anterior) } : null,
        lineas: lineasSii(d),
        propuesta_sii: propuesta,
        propuesta_sii_falla: deEventos.propuesta_sii_falla,
    };
};

/** La última lectura buena de f29_propuesta_sii, con la misma forma que la del historial. */
const propuestaDeTabla = async (declaracionId) => {
    const { rows: [u] } = await pool.query(
        `SELECT id, created_at, usuario_nombre, total_sii, mensaje_sii, rut_sii, habia_guardada,
                guardado_sii, guardado_mensaje, asistentes, periodo
           FROM f29_propuesta_ultima WHERE declaracion_id = $1`, [declaracionId]);
    if (!u) return null;
    const { rows: lineas } = await pool.query(
        `SELECT codigo, glosa, valor_sii FROM f29_propuesta_linea WHERE propuesta_id = $1`, [u.id]);
    return {
        fecha: u.created_at, usuario: u.usuario_nombre, total: u.total_sii === null ? null : Number(u.total_sii),
        mensaje: u.mensaje_sii, rut: u.rut_sii, habiaGuardada: u.habia_guardada,
        guardadoSii: u.guardado_sii === null ? null : { guardado: u.guardado_sii, mensaje: u.guardado_mensaje },
        asistentes: u.asistentes || [], periodo: iso(u.periodo)?.slice(0, 7) || null,
        codigos: Object.fromEntries(lineas.map(l => [l.codigo, { glosa: l.glosa || '', valor: l.valor_sii === null ? null : Number(l.valor_sii) }])),
    };
};

// LA PROPUESTA DEL SII (14-12-2026) vive en el historial: cada lectura es un
// evento 'propuesta_sii' con lo leído en `detalle`. La última que salió bien
// se muestra junto a nuestro cálculo; si el intento más nuevo falló, también.
const propuestaDeEventos = (eventos = []) => {
    const lecturas = eventos.filter(e => e.tipo === 'propuesta_sii');
    const buena = lecturas.find(e => !e.detalle?.error);
    const ultima = lecturas[0];
    const conQuien = (e) => ({ fecha: e.created_at, usuario: e.usuario_nombre });
    return {
        propuesta_sii: buena ? { ...buena.detalle, ...conQuien(buena), mensaje: buena.detalle?.mensaje || buena.motivo || null } : null,
        propuesta_sii_falla: ultima && ultima.detalle?.error
            ? { motivo: ultima.motivo, falla: ultima.detalle.falla || 'otro', ...conQuien(ultima) } : null,
    };
};

// Lecturas en curso, por declaración. En memoria: si el servidor se reinicia,
// la pantalla deja de ver «en curso» y se puede lanzar de nuevo.
const lecturasPropuesta = new Map();
const GUARDAR_LECTURA_MS = 10 * 60 * 1000;

/**
 * POST /api/iva/:id/propuesta-sii · entra a «Declarar y Pagar F29» con el RUT
 * de la empresa y lee la propuesta del período. NUNCA envía la declaración
 * (ver src/services/propuestaF29Sii.js). Responde al tiro; el avance se
 * consulta en GET …/propuesta-sii/progreso.
 */
// ---------------------------------------------------------------------------
// LA PROPUESTA DEL SII EN LA BASE · 14-12-2026
// Cada vez que «Iniciar» entra al SII queda una fila en f29_propuesta_sii
// (qué dijo el SII, si se guardó el formulario, la foto de nuestro cálculo y
// si las compras y ventas cuadraban) y una fila por código en
// f29_propuesta_linea. Si la declaración todavía se puede corregir, se
// recalcula al tiro: el remanente (504) y la tasa PPM (115) del SII entran al
// cálculo (ver recalcularDeclaracion).
// ---------------------------------------------------------------------------
const RESULTADO_PROPUESTA = (r) => (!r.ok ? 'error' : r.yaDeclarado ? 'ya_declarado' : r.sinInformacion ? 'sin_informacion'
    : r.guardada ? 'guardada_previa' : 'leida');

export const guardarLecturaPropuesta = async (d, req, r, { duracionMs = null } = {}) => {
    const periodo = periodoDeFila(d);
    const p = r.propuesta || null;
    const foto = Object.fromEntries([...CAMPOS_ENTRADA_F29, ...CAMPOS_CALCULADOS].map(k => [k, d[k] === undefined ? null : d[k]]));
    const { lineas } = compararConPropuesta(d, p);
    const rcv = p ? compararComprasVentas(d, p) : null;
    const nuestro = Object.fromEntries(lineas.map(l => [l.codigo, l.valor]));
    nuestro['511'] = Math.round(Number(d.credito_compras) || 0);
    const total = p ? (p.codigos?.['91']?.valor ?? p.total ?? null) : null;
    const cli = await pool.connect();
    try {
        await cli.query('BEGIN');
        const { rows: [fila] } = await cli.query(
            `INSERT INTO f29_propuesta_sii
                (declaracion_id, organizacion_id, empresa_id, periodo, resultado, total_sii, mensaje_sii, rut_sii,
                 habia_guardada, guardado_sii, guardado_mensaje, calculo_sistema, total_sistema,
                 rcv_cuadra, dif_debito, dif_credito, dif_total, asistentes, error, falla, duracion_ms,
                 usuario_id, usuario_nombre)
             VALUES ($1, $2, $3, $4::date, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, $13, $14, $15, $16, $17,
                     $18::jsonb, $19, $20, $21, $22, $23)
             RETURNING id`,
            [d.id, d.organizacion_id || null, d.empresa_id, fechaPeriodo(periodo), RESULTADO_PROPUESTA(r),
             total, p?.mensaje || r.mensaje || null, p?.rut || null,
             Boolean(p?.habiaGuardada), p?.guardadoSii ? Boolean(p.guardadoSii.guardado) : null, p?.guardadoSii?.mensaje || null,
             JSON.stringify(foto), Math.round(Number(d.total_pagar) || 0),
             rcv && !rcv.sinDato ? rcv.cuadra : null, rcv?.filas[0]?.diferencia ?? null, rcv?.filas[1]?.diferencia ?? null,
             total === null ? null : Math.round(Number(d.total_pagar) || 0) - total,
             p ? JSON.stringify(p.asistentes || []) : null, r.ok ? null : (r.error || null), r.ok ? null : (r.falla || tipoFallaExtraccion(r.error)),
             duracionMs, req?.user?.id || null, req?.user?.nombre || null]);
        const codigos = Object.entries(p?.codigos || {});
        if (codigos.length) {
            const dif = (c, v) => (nuestro[c] === undefined || v === null || v === undefined ? null : nuestro[c] - v);
            await cli.query(
                `INSERT INTO f29_propuesta_linea (propuesta_id, codigo, glosa, valor_sii, valor_sistema, diferencia)
                 SELECT $1, x.codigo, x.glosa, x.valor_sii, x.valor_sistema, x.diferencia
                   FROM unnest($2::text[], $3::text[], $4::numeric[], $5::numeric[], $6::numeric[])
                        AS x(codigo, glosa, valor_sii, valor_sistema, diferencia)
                 ON CONFLICT (propuesta_id, codigo) DO NOTHING`,
                [fila.id, codigos.map(([c]) => c), codigos.map(([, x]) => x.glosa || null),
                 codigos.map(([, x]) => (x.valor ?? null)), codigos.map(([c]) => (nuestro[c] ?? null)),
                 codigos.map(([c, x]) => dif(c, x.valor))]);
        }
        await cli.query('COMMIT');
        return fila.id;
    } catch (e) {
        await cli.query('ROLLBACK').catch(() => {});
        throw e;
    } finally {
        cli.release();
    }
};

/** Recalcula con lo que trajo el SII, si la declaración todavía se corrige. Devuelve el total nuevo o null. */
export const recalcularConPropuesta = async (declaracionId, req) => {
    const { rows: [d] } = await pool.query(`SELECT * FROM f29_declaracion WHERE id = $1`, [declaracionId]);
    if (!d || !['pendiente', 'datos_listos', 'guardado'].includes(d.estado)) return null;
    const r = await recalcularDeclaracion(d, req);
    const cli = await pool.connect();
    try {
        await cli.query('BEGIN');
        await guardarCalculo(cli, d.id, r);
        await anotarF29(cli, d.id, req, {
            tipo: 'recalculo', desde: d.estado, hasta: d.estado,
            motivo: 'Con la propuesta del SII (remanente, tasa PPM, anticipo de cambio de sujeto) y las boletas de honorarios',
            detalle: { total_pagar: r.calc.total_pagar, antes: Number(d.total_pagar) || 0, alertas: r.alertas.length },
        });
        await cli.query('COMMIT');
        return r.calc.total_pagar;
    } catch (e) {
        await cli.query('ROLLBACK').catch(() => {});
        throw e;
    } finally {
        cli.release();
    }
};

/**
 * EL ROBOT DE LA PROPUESTA PARA UNA DECLARACIÓN (lo de «Iniciar»): cifras al
 * día, «Declarar y Pagar F29» con la clave de la empresa, y a la base lo leído
 * (propuesta, tasa del SII a la ficha, recálculo, historial). Lo usan el botón
 * de cada F29 y el proceso masivo (15-12-2026). Deja el resultado en `estado`
 * ({ total, guardadoSii, yaDeclarado, guardada, error, falla, detalle }).
 */
// Fallas del SII que se arreglan solas volviendo a intentar. Las de clave, no.
const FALLA_PASAJERA_SII = /no gener[oó] la propuesta|no mostr[oó] la propuesta|no mostr[oó] la elecci[oó]n del per[ií]odo|no termin[oó] de cargar|volvi[oó] tres veces|timeout|timed out|net::|navigation|target closed|protocol error|session closed/i;
const ESPERA_REINTENTO_MS = 20000;
/** Por qué conviene reintentar la propuesta una vez, o null si no. */
export const debeReintentarPropuesta = (r) => {
    if (!r || r.noReintentar) return null;
    if (!r.ok) {
        if (tipoFallaExtraccion(r.error) === 'clave') return null;
        return FALLA_PASAJERA_SII.test(r.error || '') ? r.error : null;
    }
    const g = r.propuesta?.guardadoSii;
    if (g && g.guardado === false && !g.bloqueado && /no confirm[oó] que se guard[oó]/i.test(g.mensaje || '')) return g.mensaje;
    return null;
};

const correrPropuestaF29 = async (d, reqCopia, cred, estado) => {
    const periodo = periodoDeFila(d);
    const [anio, mes] = periodo.split('-').map(Number);
    const t0 = Date.now();
    // Nuestras cifras al día (compras y ventas del RCV, boletas de
    // honorarios): si no coinciden con el SII el robot no guarda.
    // La ventana del PPM se acepta solo si coincide (15-12-2026): el robot
    // necesita saber si la tasa es nuestra (ficha / a mano) o vino del SII.
    let sistema = { ...d, tasa_ppm_fuente: d.origen?.tasa_ppm?.fuente || null };
    try {
        const fresco = await recalcularDeclaracion(d, reqCopia);
        sistema = { ...d, ...fresco.entrada, ...fresco.calc, tasa_ppm_fuente: fresco.origen?.tasa_ppm?.fuente || null };
    } catch (e) {
        console.warn('⚠️ [IVA] Se compara con el cálculo guardado:', e.message);
    }
    const leerUna = () => leerPropuestaF29Sii({
        rutLogin: cred.rutLogin, clave: cred.clave, rutEmpresa: cred.rutEmpresa, mes, anio, sistema,
        etiqueta: `la propuesta F29 de ${cred.razonSocial}`,
        onProgreso: (t) => { estado.detalle = t; },
    });
    // El error del navegador en una línea (15-12-2026): sin el stderr de
    // Puppeteer, que llenaba el panel y la base.
    const leer = async () => {
        const x = await leerUna();
        return x && !x.ok && x.error ? { ...x, error: resumirFallaNavegador(x.error) } : x;
    };
    let r = await leer();
    // Una falla pasajera del SII (página en blanco, «Cargando...» sin fin) se
    // reintenta UNA vez, con sesión nueva, como haría una persona (HM y
    // MR. PASTA 11-2026, 15-12-2026). Si el primer intento sí guardó, el SII
    // muestra «información guardada» y el robot sigue por «Declara tu F29».
    const porQue = debeReintentarPropuesta(r);
    if (porQue) {
        console.warn(`🔁 [IVA] Propuesta de ${cred.razonSocial}: se reintenta una vez (${porQue.slice(0, 160)})`);
        estado.detalle = `El SII falló (${porQue.slice(0, 120)}): se reintenta en ${Math.round(ESPERA_REINTENTO_MS / 1000)} s…`;
        await new Promise(ok => setTimeout(ok, ESPERA_REINTENTO_MS));
        r = await leer();
        if (!r.ok) r = { ...r, error: `${r.error} (falló dos veces: también en el reintento)` };
    }
    // A la base (f29_propuesta_sii + líneas) y, si se leyó, recalcular
    // con lo del SII. Si esto falla, la lectura igual queda en el
    // historial (f29_evento, más abajo).
    try {
        const { rows: [actual] } = await pool.query(`SELECT * FROM f29_declaracion WHERE id = $1`, [d.id]);
        await guardarLecturaPropuesta(actual || d, reqCopia, r, { duracionMs: Date.now() - t0 });
        if (r.ok && r.propuesta) {
            // La tasa del SII a la ficha ANTES de recalcular: así el PPM del
            // sistema queda con la misma tasa que aceptó el robot.
            await guardarTasaDelSii(actual || d, r.propuesta.asistentes, reqCopia);
            const nuevo = await recalcularConPropuesta(d.id, reqCopia);
            if (nuevo !== null) estado.totalSistema = nuevo;
        }
    } catch (e) {
        console.error('❌ [IVA] No se pudo guardar la lectura de la propuesta en la base:', e.message);
    }
    if (r.ok) {
        const sm = r.sinMovimiento || null;
        await anotarF29(null, d.id, reqCopia, {
            tipo: 'propuesta_sii',
            motivo: sm?.declarado ? `Declarada SIN MOVIMIENTO por el robot: ${sm.mensaje}`
                : sm ? `${r.mensaje} ${sm.mensaje}`
                : r.yaDeclarado || r.guardada || r.sinInformacion ? r.mensaje : null,
            detalle: r.yaDeclarado ? { yaDeclarado: true, noOfrecido: Boolean(r.noOfrecido), mensaje: r.mensaje }
                : r.sinInformacion ? { sinInformacion: true, mensaje: r.mensaje, opciones: r.opciones || [], sinMovimiento: sm }
                : r.guardada ? { guardada: true, opciones: r.opciones || [], mensaje: r.mensaje }
                : { ...r.propuesta, periodo },
        });
        estado.yaDeclarado = Boolean(r.yaDeclarado);
        estado.noOfrecido = Boolean(r.noOfrecido);
        estado.mensaje = r.mensaje || null;
        estado.sinInformacion = Boolean(r.sinInformacion);
        estado.sinMovimiento = r.sinMovimiento || null;
        // Presentada sin movimiento en el SII → «Declarado» en la app, igual
        // desde «Iniciar» que desde el masivo.
        if (r.sinMovimiento?.declarado) {
            try {
                estado.estadoApp = await marcarDeclaradoSinMovimiento(d.id, reqCopia, r.sinMovimiento.mensaje);
            } catch (e) {
                estado.avisoApp = `Quedó declarada sin movimiento en el SII, pero no se pudo marcar en la app: ${e.message}`;
            }
        }
        estado.guardada = Boolean(r.guardada);
        estado.total = r.propuesta?.total ?? null;
        estado.guardadoSii = r.propuesta?.guardadoSii || null;
    } else {
        const falla = tipoFallaExtraccion(r.error);
        await anotarF29(null, d.id, reqCopia, { tipo: 'propuesta_sii', motivo: r.error, detalle: { error: true, falla } });
        Object.assign(estado, { error: r.error, falla });
    }
};

export const leerPropuestaSiiF29 = async (req, res) => {
    try {
        const d = await filaPermitida(req, 'f29_declaracion', req.params.id);
        if (!d) return res.status(404).json({ success: false, message: 'Esa declaración no existe.' });
        if (lecturasPropuesta.get(d.id)?.activo) return res.json({ success: true, iniciado: true, yaEnCurso: true });
        let cred;
        try {
            cred = await credencialesSiiDeEmpresa(d.empresa_id, req.user?.organizacionId);
        } catch (e) {
            return res.status(400).json({ success: false, message: e.message, falla: tipoFallaExtraccion(e.message) });
        }
        const periodo = periodoDeFila(d);
        const [anio, mes] = periodo.split('-').map(Number);
        const estado = { activo: true, detalle: 'Entrando al SII…', inicio: new Date().toISOString() };
        lecturasPropuesta.set(d.id, estado);
        const reqCopia = { user: { ...req.user } };

        correrPropuestaF29(d, reqCopia, cred, estado).catch((e) => {
            console.error('❌ [IVA] La lectura de la propuesta se cortó:', e);
            Object.assign(estado, { error: 'La lectura se cortó por un problema del servidor.', falla: 'otro' });
        }).finally(() => {
            estado.activo = false;
            estado.fin = new Date().toISOString();
            setTimeout(() => { if (lecturasPropuesta.get(d.id) === estado) lecturasPropuesta.delete(d.id); }, GUARDAR_LECTURA_MS).unref?.();
        });

        await registrar(req, {
            modulo: 'iva', accion: 'propuesta_sii', entidad: 'f29_declaracion', entidadId: d.id,
            descripcion: `Inició el F29 en el SII de ${cred.razonSocial} (${nombrePeriodo(periodo)}): propuesta y «Guardar Formulario», sin enviar`,
        });
        return res.json({ success: true, iniciado: true });
    } catch (error) {
        console.error('❌ [IVA] Error lanzando la lectura de la propuesta:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo leer la propuesta del SII.' });
    }
};

export const progresoPropuestaSiiF29 = async (req, res) => {
    const d = await filaPermitida(req, 'f29_declaracion', req.params.id).catch(() => null);
    if (!d) return res.status(404).json({ success: false, message: 'Esa declaración no existe.' });
    const e = lecturasPropuesta.get(d.id);
    return res.json({ success: true, activo: Boolean(e?.activo), ...(e || {}) });
};

export const detalleF29 = async (req, res) => {
    try {
        const d = await filaPermitida(req, 'f29_declaracion', req.params.id);
        if (!d) return res.status(404).json({ success: false, message: 'Esa declaración no existe.' });
        return res.json({ success: true, declaracion: await leerDetalle(req, d) });
    } catch (error) {
        console.error('❌ [IVA] Error leyendo el detalle:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo leer la declaración.' });
    }
};

// ---------------------------------------------------------------------------
// RECALCULAR DESDE LAS FUENTES
// ---------------------------------------------------------------------------
/** Compras y ventas del periodo desde los libros de la empresa. */
const documentosDelPeriodo = async (empresaId, periodo, esPrincipal) => {
    const p = fechaPeriodo(periodo);
    const folioMes = Number(periodo.replace('-', ''));
    // La firma guarda sus libros en las tablas base, que no tienen periodo
    // tributario: ahí se ubica por fecha de emisión.
    const tablas = esPrincipal
        ? { ventas: 'documentos_emitidos', compras: 'documentos_recibidos', conPeriodo: false }
        : { ventas: 'documentos_emitidos_empresa', compras: 'documentos_recibidos_empresa', conPeriodo: true };

    const filtro = tablas.conPeriodo
        ? `(periodo_tributario = $2::date
            OR (periodo_tributario IS NULL AND tipo_dte NOT IN (39, 41, 48)
                AND date_trunc('month', ${fechaDocumento('fecha_emision')})::date = $2::date)
            OR (periodo_tributario IS NULL AND tipo_dte IN (39, 41, 48) AND folio = $3))`
        : `(date_trunc('month', ${fechaDocumento('fecha_emision')})::date = $2::date
            OR (tipo_dte IN (39, 41, 48) AND folio = $3))`;
    const sinPeriodo = tablas.conPeriodo ? `count(*) FILTER (WHERE periodo_tributario IS NULL AND tipo_dte NOT IN (39, 41, 48))` : '0';

    const leer = async (tabla, colEtiqueta) => {
        const { rows } = await pool.query(
            `SELECT tipo_dte,
                    sum(monto_neto)::numeric AS neto, sum(monto_iva)::numeric AS iva, sum(monto_total)::numeric AS total,
                    count(*)::int AS filas, max(created_at) AS bajado,
                    ${sinPeriodo}::int AS sin_periodo,
                    string_agg(CASE WHEN tipo_dte IN (39, 41, 48) THEN ${colEtiqueta} END, '|') AS etiquetas
               FROM ${tabla}
              WHERE empresa_id = $1 AND ${filtro}
              GROUP BY tipo_dte`,
            [empresaId, p, folioMes]);
        return rows.map(r => {
            // Una fila «total del mes» vale por los documentos que resume: la
            // etiqueta dice «Boletas del mes · 176 documentos».
            let cantidad = r.filas;
            if ([39, 41, 48].includes(Number(r.tipo_dte)) && r.etiquetas) {
                cantidad = r.etiquetas.split('|').reduce((s, et) => {
                    const m = String(et).match(/·\s*([\d.]+)\s+documentos/);
                    return s + (m ? Number(m[1].replace(/\./g, '')) : 1);
                }, 0);
            }
            return { tipo_dte: Number(r.tipo_dte), neto: Number(r.neto) || 0, iva: Number(r.iva) || 0,
                     total: Number(r.total) || 0, cantidad, sin_periodo: r.sin_periodo, bajado: r.bajado };
        });
    };

    const [ventas, compras] = await Promise.all([
        leer(tablas.ventas, 'razon_social_cliente'),
        leer(tablas.compras, 'razon_social_proveedor'),
    ]);
    const todos = [...ventas, ...compras];
    return { ventas, compras, sinPeriodo: todos.reduce((s, r) => s + (r.sin_periodo || 0), 0),
             bajado: todos.reduce((m, r) => (r.bajado && (!m || new Date(r.bajado) > m) ? new Date(r.bajado) : m), null) };
};

/** Impuesto único del mes desde Remuneraciones. */
const remuneracionesDelPeriodo = async (empresaId, periodo) => {
    const { rows: [r] } = await pool.query(
        `SELECT
            COALESCE(sum(d.monto) FILTER (WHERE d.naturaleza = 'DESCUENTO' AND d.codigo = '205'
                                            AND l.estado IN ('aprobada', 'pagada')), 0)::numeric AS impuesto,
            count(DISTINCT l.id) FILTER (WHERE l.estado NOT IN ('aprobada', 'pagada', 'anulada'))::int AS sin_aprobar,
            (SELECT count(*) FROM rem_trabajador t WHERE t.empresa_id = $1
               AND (t.fecha_termino IS NULL OR t.fecha_termino >= $2::date))::int AS trabajadores
           FROM rem_liquidacion l
           LEFT JOIN rem_liquidacion_detalle d ON d.liquidacion_id = l.id
          WHERE l.empresa_id = $1 AND l.periodo = $2::date`,
        [empresaId, fechaPeriodo(periodo)]);
    return { impuesto: Number(r?.impuesto) || 0, sinAprobar: r?.sin_aprobar || 0, trabajadores: r?.trabajadores || 0 };
};

/**
 * Boletas de honorarios RECIBIDAS del mes (las trae el robot de BHE a
 * honorario_recibido). Solo las que tienen retención: esas van al código 151.
 */
const honorariosDelPeriodo = async (empresaId, periodo) => {
    const { rows: [h] } = await pool.query(
        `SELECT count(*)::int AS boletas,
                COALESCE(sum(monto_bruto), 0)::numeric AS bruto,
                COALESCE(sum(monto_retencion), 0)::numeric AS retencion
           FROM honorario_recibido
          WHERE empresa_id = $1 AND tipo = 'BHE' AND NOT anulada AND monto_retencion > 0
            AND fecha >= $2::date AND fecha < ($2::date + interval '1 month')`,
        [empresaId, fechaPeriodo(periodo)]);
    return { boletas: h?.boletas || 0, bruto: Math.round(Number(h?.bruto) || 0), retencion: Math.round(Number(h?.retencion) || 0) };
};

/** La última propuesta del SII leída para esta declaración: { fecha, lineas: { '504': n, … } } o null. */
const propuestaSiiVigente = async (declaracionId) => {
    const { rows } = await pool.query(
        `SELECT u.created_at, l.codigo, l.valor_sii
           FROM f29_propuesta_ultima u
           JOIN f29_propuesta_linea l ON l.propuesta_id = u.id
          WHERE u.declaracion_id = $1`, [declaracionId]);
    if (!rows.length) return null;
    return { fecha: rows[0].created_at, lineas: Object.fromEntries(rows.filter(r => r.valor_sii !== null).map(r => [r.codigo, Number(r.valor_sii)])) };
};

const clpTxt = (v) => `$${Math.round(Number(v) || 0).toLocaleString('es-CL')}`;

/**
 * Con el remanente tomado del SII (504, ya reajustado) sobran dos alertas del
 * cálculo: «no calza con el que dejó el mes pasado» (lo dice mejor
 * 'remanente_sii') y «falta la UTM: no se reajustó» (ya viene reajustado).
 */
const sinAlertasTapadas = (alertas, origen) => (origen?.remanente_anterior?.reajustado && origen.remanente_anterior.fuente !== FUENTE_MANUAL
    ? alertas.filter(a => !['remanente', 'utm'].includes(a.codigo))
    : alertas);

/**
 * Avisos de coincidencia con el SII (14-12-2026):
 *  · el remanente que trae el SII no es el que dejó nuestro mes anterior →
 *    nuestro mes anterior está mal (Entre Planchas: octubre con una fracción
 *    de las ventas);
 *  · la tasa PPM se tomó del SII → confirmarla en la ficha;
 *  · la ficha dice una tasa y el SII otra.
 */
const alertasCoincidenciaSii = ({ periodo, ant, sii, entrada, origen, ficha }) => {
    const out = [];
    if (!sii) return out;
    const mesAnt = nombrePeriodo(sumarMesesPeriodo(periodo, -1));
    // Sin 504 en la propuesta el SII no arrastra remanente: es $0 (ANGHELLS 11-2026).
    const rem504 = sii.lineas['504'] ?? 0;
    if (ant) {
        const nuestro = Math.round(Number(ant.remanente_siguiente) || 0);
        // El SII reajusta por UTM: hasta 2 % (o $1.000) es reajuste, no error.
        if (Math.abs(nuestro - rem504) > Math.max(1000, rem504 * 0.02)) {
            out.push({ codigo: 'remanente_sii', nivel: 'aviso',
                texto: `El remanente que trae el SII de ${mesAnt} (${clpTxt(rem504)}) no es el de nuestro F29 de ${mesAnt} (${clpTxt(nuestro)}). Se usa el del SII; revisa ${mesAnt}: puede tener documentos incompletos.` });
        }
    }
    if (origen.tasa_ppm?.fuente === 'sii') {
        out.push({ codigo: 'tasa_ppm_sii', nivel: 'aviso',
            texto: `La tasa PPM (${String(entrada.tasa_ppm).replace('.', ',')} %) se tomó de la propuesta del SII: confírmala en «Ficha del cliente».` });
    }
    const t115 = sii.lineas['115'];
    if (ficha && t115 != null && Math.abs(Number(ficha.tasa_ppm) - t115) > 0.0005) {
        out.push({ codigo: 'tasa_ppm_distinta', nivel: 'aviso',
            texto: `La ficha dice tasa PPM ${String(Number(ficha.tasa_ppm)).replace('.', ',')} % y el SII propone ${String(t115).replace('.', ',')} %.` });
    }
    return out;
};

/**
 * Recalcula una declaración desde sus fuentes, respetando lo ajustado a mano.
 * La usan el botón «Recalcular», la extracción del SII y la revisión diaria.
 */
export const recalcularDeclaracion = async (d, req = null, { forzar = [] } = {}) => {
    const periodo = periodoDeFila(d);
    const anteriorP = sumarMesesPeriodo(periodo, -1);
    const origen = { ...(d.origen || {}) };
    const ahora = new Date().toISOString();
    const quien = req?.user?.nombre || 'Sistema';
    const entrada = Object.fromEntries(CAMPOS_ENTRADA_F29.map(k => [k, d[k]]));

    const poner = (campo, valor, fuente, extra = null) => {
        if (origen[campo]?.fuente === FUENTE_MANUAL && !forzar.includes(campo)) return false;
        entrada[campo] = valor;
        origen[campo] = { fuente, fecha: ahora, usuario: quien, ...(extra || {}) };
        return true;
    };

    const { rows: [emp] } = await pool.query(
        `SELECT es_principal, estado_pago FROM empresa WHERE id = $1`, [d.empresa_id]);
    const [docs, rem, indAct, indAnt, { rows: [ant] }, { rows: hist3 }, { rows: [ficha] }, hon, sii] = await Promise.all([
        documentosDelPeriodo(d.empresa_id, periodo, emp?.es_principal === true),
        remuneracionesDelPeriodo(d.empresa_id, periodo),
        indicadoresDe(periodo),
        indicadoresDe(anteriorP),
        pool.query(`SELECT * FROM f29_declaracion WHERE empresa_id = $1 AND periodo = $2::date AND vigente`,
            [d.empresa_id, fechaPeriodo(anteriorP)]),
        pool.query(`SELECT total_pagar FROM f29_declaracion WHERE empresa_id = $1 AND vigente
                       AND periodo < $2::date ORDER BY periodo DESC LIMIT 3`, [d.empresa_id, fechaPeriodo(periodo)]),
        pool.query(`SELECT tasa_ppm, tasa_ppm_desde FROM empresa_ficha_tributaria WHERE empresa_id = $1`, [d.empresa_id]),
        honorariosDelPeriodo(d.empresa_id, periodo),
        propuestaSiiVigente(d.id),
    ]);

    const v = resumirDocumentos(docs.ventas);
    const c = resumirDocumentos(docs.compras);
    const hayDocs = docs.ventas.length + docs.compras.length > 0;
    if (hayDocs || d.extraido_at) {
        poner('ventas_netas', v.neto, 'sii');
        poner('ventas_exentas', v.exento, 'sii');
        poner('debito_fiscal', v.iva, 'sii');
        poner('dte_emitidos', v.cantidad, 'sii');
        poner('compras_netas', c.neto, 'sii');
        poner('compras_exentas', c.exento, 'sii');
        poner('credito_compras', c.iva, 'sii');
        poner('dte_recibidos', c.cantidad, 'sii');
    }
    if (rem.trabajadores > 0 || rem.impuesto > 0) poner('impuesto_unico', rem.impuesto, 'remuneraciones');
    // COINCIDIR CON EL SII (14-12-2026). Primero lo escrito a mano, después el
    // SII (boletas de honorarios y la propuesta leída por «Iniciar»), al final
    // lo nuestro (mes anterior, ficha).
    // Remanente: el 504 de la propuesta es el que el SII arrastra del F29 que
    // DE VERDAD se presentó, ya reajustado. Sin propuesta, el de nuestro mes
    // anterior, como antes.
    // ANGHELLS 11-2026 (15-12-2026): la propuesta leída trae la línea 504
    // VACÍA → el SII no arrastra remanente: $0, no el de nuestro mes anterior
    // (que puede estar sin cerrar). Felipe: «en SII manda».
    const rem504 = sii?.lineas?.['504'];
    if (sii) {
        poner('remanente_anterior', rem504 ?? 0, 'sii', { reajustado: true, de: rem504 != null ? 'propuesta F29 (504)' : 'propuesta F29 (sin 504: el SII no arrastra remanente)', leida: sii.fecha });
    } else if (ant) poner('remanente_anterior', Number(ant.remanente_siguiente) || 0, 'sistema');
    // Anticipo cambio de sujeto (598, 15-12-2026): de la propuesta del SII hasta
    // que el RCV traiga los «otros impuestos» de cada factura (RF33). Escrito
    // a mano, manda lo escrito.
    if (origen.anticipo_imputar?.fuente !== FUENTE_MANUAL && sii) {
        const a598 = sii.lineas?.['598'];
        if (a598 != null && a598 > 0) {
            origen.anticipo_imputar = { fuente: 'sii', valor: a598, de: 'propuesta F29 (556/598)', leida: sii.fecha, fecha: ahora, usuario: quien };
        } else delete origen.anticipo_imputar;
    }
    if (indAct.utm) poner('utm_actual', indAct.utm, 'parametro');
    if (indAnt.utm) poner('utm_anterior', indAnt.utm, 'parametro');
    const rigeFicha = ficha?.tasa_ppm != null && (!ficha.tasa_ppm_desde || iso(ficha.tasa_ppm_desde) <= `${periodo}-31`);
    const tasa115 = sii?.lineas?.['115'];
    if (rigeFicha) {
        poner('tasa_ppm', Number(ficha.tasa_ppm), 'ficha');
    } else if (tasa115 != null && tasa115 > 0) {
        // Sin tasa en la ficha: la del asistente PPM del SII. Se avisa para
        // confirmarla en la ficha (puede no ser la que el contador quiere).
        poner('tasa_ppm', tasa115, 'sii', { de: 'propuesta F29 (115)', leida: sii.fecha });
    }
    // Honorarios: las boletas recibidas del mes que traen retención (las que
    // el prestador retuvo él mismo no van al 151). La retención es la suma de
    // cada boleta, como en el SII.
    if (hon.boletas > 0) {
        poner('honorarios_brutos', hon.bruto, 'sii', { retencion: hon.retencion, boletas: hon.boletas, de: 'boletas de honorarios recibidas' });
    }
    // Sin tasa en la ficha (o rige desde un mes posterior) y sin tasa escrita a
    // mano: el PPM sale $0 y es un error, no un aviso (17-11-2026).
    const tasaPpmSinDato = !['ficha', FUENTE_MANUAL, 'sii'].includes(origen.tasa_ppm?.fuente);
    if (tasaPpmSinDato) origen.tasa_ppm = { fuente: 'sin_dato', fecha: ahora, usuario: quien };

    const calc = calcularF29({ ...entrada, ...extrasDeOrigen(origen) });
    const completa = { ...entrada, ...calc };
    const alertas = alertasF29(completa, ant || null, {
        docsSinPeriodo: docs.sinPeriodo,
        liquidacionesSinAprobar: rem.sinAprobar,
        trabajadores: rem.trabajadores,
        moroso: emp?.estado_pago === 'NO PAGADO' || emp?.estado_pago === 'SERVICIO SUSPENDIDO',
        historial3: hist3,
        tasaPpmSinDato,
        // Con el mes sin terminar al descargar, faltan documentos (04-12-2026).
        bajadoAMedias: hayDocs && !mesYaDescargado(d) && docs.bajado && !mesYaDescargado({ ...d, extraido_at: docs.bajado })
            ? docs.bajado : null,
    });
    alertas.push(...alertasCoincidenciaSii({ periodo, ant, sii, entrada, origen, ficha: rigeFicha ? ficha : null }));
    alertas.splice(0, alertas.length, ...sinAlertasTapadas(alertas, origen));
    if (!hayDocs && !d.extraido_at) {
        alertas.unshift({ codigo: 'sin_documentos', nivel: 'aviso',
            texto: 'No hay documentos del SII cargados para este mes. Extrae del SII o ingresa las cifras a mano.' });
    }
    return { entrada, calc, origen, alertas, hayDocs };
};

const guardarCalculo = async (cli, id, { entrada, calc, origen, alertas }) => {
    const cols = [...CAMPOS_ENTRADA_F29, ...CAMPOS_CALCULADOS];
    const valores = cols.map(k => (k in calc ? calc[k] : entrada[k]));
    const sets = cols.map((k, i) => `${k} = $${i + 2}`).join(', ');
    await cli.query(
        `UPDATE f29_declaracion
            SET ${sets}, origen = $${cols.length + 2}::jsonb, alertas = $${cols.length + 3}::jsonb, updated_at = now()
          WHERE id = $1`,
        [id, ...valores.map(x => (x === undefined ? null : x)), JSON.stringify(origen), JSON.stringify(alertas)]);
};

export const recalcularF29 = async (req, res) => {
    const cli = await pool.connect();
    try {
        const d = await filaPermitida(req, 'f29_declaracion', req.params.id);
        if (!d) return res.status(404).json({ success: false, message: 'Esa declaración no existe.' });
        if (['notificado', 'declarado', 'vencido'].includes(d.estado)) {
            return res.status(409).json({ success: false,
                message: 'El cliente ya recibió estas cifras. Para cambiarlas, vuelve la declaración a «Datos listos» (con motivo).' });
        }
        const forzar = Array.isArray(req.body?.forzar) ? req.body.forzar.filter(k => CAMPOS_ENTRADA_F29.includes(k)) : [];
        const r = await recalcularDeclaracion(d, req, { forzar });

        await cli.query('BEGIN');
        await guardarCalculo(cli, d.id, r);
        // Con datos del SII o de remuneraciones, la declaración tiene sus datos.
        let nuevoEstado = d.estado;
        if (d.estado === 'pendiente' && r.hayDocs) {
            nuevoEstado = 'datos_listos';
            await cli.query(`UPDATE f29_declaracion SET estado = 'datos_listos' WHERE id = $1`, [d.id]);
        }
        await anotarF29(cli, d.id, req, {
            tipo: 'recalculo', desde: d.estado, hasta: nuevoEstado,
            detalle: { total_pagar: r.calc.total_pagar, alertas: r.alertas.length, forzados: forzar },
        });
        await cli.query('COMMIT');
        if (nuevoEstado !== d.estado) await reflejarEnEmpresa(d.empresa_id, periodoDeFila(d), nuevoEstado, { ...r.entrada, ...r.calc });

        const { rows: [actual] } = await pool.query(`SELECT * FROM f29_declaracion WHERE id = $1`, [d.id]);
        return res.json({ success: true, declaracion: await leerDetalle(req, actual) });
    } catch (error) {
        await cli.query('ROLLBACK').catch(() => {});
        console.error('❌ [IVA] Error recalculando:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo recalcular.' });
    } finally {
        cli.release();
    }
};

// ---------------------------------------------------------------------------
// AJUSTE MANUAL
// ---------------------------------------------------------------------------
export const editarF29 = async (req, res) => {
    const cli = await pool.connect();
    try {
        const d = await filaPermitida(req, 'f29_declaracion', req.params.id);
        if (!d) return res.status(404).json({ success: false, message: 'Esa declaración no existe.' });

        const campos = req.body?.campos || {};
        const motivo = String(req.body?.motivo || '').trim();
        const cambios = {};
        for (const [k, v] of Object.entries(campos)) {
            if (!CAMPOS_ENTRADA_F29.includes(k)) continue;
            const valor = ['tasa_ppm', 'tasa_retencion'].includes(k) ? aTasa(v)
                : ['utm_actual', 'utm_anterior'].includes(k) ? aDecimal(v) : aEntero(v);
            if (Number(valor) !== Number(d[k] ?? 0)) cambios[k] = valor;
        }
        const tocaNotas = req.body?.notas !== undefined && req.body.notas !== d.notas;
        const tocaResp = req.body?.responsableId !== undefined && req.body.responsableId !== d.responsable_id;

        if (!Object.keys(cambios).length && !tocaNotas && !tocaResp) {
            return res.status(400).json({ success: false, message: 'No había nada que cambiar.' });
        }
        if (Object.keys(cambios).length && ['notificado', 'declarado', 'vencido'].includes(d.estado)) {
            return res.status(409).json({ success: false,
                message: 'El cliente ya recibió estas cifras. Vuelve la declaración a «Datos listos» (con motivo) para corregirlas.' });
        }
        // Pisar un dato que vino del SII, de Remuneraciones o del mes anterior
        // pide motivo: es lo único que explica después por qué no calza.
        const pisaFuente = Object.keys(cambios).some(k => {
            const f = d.origen?.[k]?.fuente;
            return f && !['manual', 'sin_dato'].includes(f);
        });
        if (pisaFuente && motivo.length < 5) {
            return res.status(400).json({ success: false, message: 'Escribe el motivo del ajuste: reemplaza un dato que vino del sistema.' });
        }
        if (tocaResp && req.body.responsableId) {
            const { rows: ok } = await pool.query(
                `SELECT 1 FROM usuario WHERE id = $1::uuid AND organizacion_id IS NOT DISTINCT FROM $2::uuid AND activo`,
                [req.body.responsableId, req.user?.organizacionId || null]);
            if (!ok.length) return res.status(400).json({ success: false, message: 'Ese responsable no es de tu equipo.' });
        }

        const ahora = new Date().toISOString();
        const origen = { ...(d.origen || {}) };
        const entrada = Object.fromEntries(CAMPOS_ENTRADA_F29.map(k => [k, d[k]]));
        for (const [k, v] of Object.entries(cambios)) {
            entrada[k] = v;
            origen[k] = { fuente: FUENTE_MANUAL, fecha: ahora, usuario: req.user?.nombre || null, motivo: motivo || null, anterior: Number(d[k] ?? 0) };
        }
        const calc = calcularF29({ ...entrada, ...extrasDeOrigen(origen) });
        const { rows: [ant] } = await pool.query(
            `SELECT remanente_siguiente, total_pagar FROM f29_declaracion WHERE empresa_id = $1 AND periodo = $2::date AND vigente`,
            [d.empresa_id, fechaPeriodo(sumarMesesPeriodo(periodoDeFila(d), -1))]);
        // Las alertas que dependen de fuentes externas se conservan; las del
        // cálculo se rehacen con las cifras nuevas.
        const externas = (d.alertas || []).filter(a => ['periodo', 'liquidaciones', 'moroso', 'sin_documentos', 'mes_incompleto',
            'remanente_sii', 'tasa_ppm_sii', 'tasa_ppm_distinta'].includes(a.codigo));
        const alertas = sinAlertasTapadas([...externas, ...alertasF29({ ...entrada, ...calc }, ant || null, {})], origen);

        await cli.query('BEGIN');
        if (Object.keys(cambios).length) await guardarCalculo(cli, d.id, { entrada, calc, origen, alertas });
        if (tocaNotas) await cli.query(`UPDATE f29_declaracion SET notas = $2, updated_at = now() WHERE id = $1`, [d.id, req.body.notas || null]);
        if (tocaResp) await cli.query(`UPDATE f29_declaracion SET responsable_id = $2, updated_at = now() WHERE id = $1`, [d.id, req.body.responsableId || null]);
        // Con cifras ingresadas a mano, una declaración pendiente ya tiene datos.
        let nuevoEstado = d.estado;
        if (d.estado === 'pendiente' && Object.keys(cambios).length) {
            nuevoEstado = 'datos_listos';
            await cli.query(`UPDATE f29_declaracion SET estado = 'datos_listos' WHERE id = $1`, [d.id]);
        }
        await anotarF29(cli, d.id, req, {
            tipo: 'ajuste', desde: d.estado, hasta: nuevoEstado, motivo: motivo || null,
            detalle: {
                cambios: Object.fromEntries(Object.entries(cambios).map(([k, v]) => [k, { de: Number(d[k] ?? 0), a: v, etiqueta: ETIQUETA_CAMPO_F29[k] }])),
                ...(tocaResp ? { responsable: req.body.responsableId || null } : {}),
                ...(tocaNotas ? { notas: true } : {}),
            },
        });
        await cli.query('COMMIT');
        if (nuevoEstado !== d.estado) await reflejarEnEmpresa(d.empresa_id, periodoDeFila(d), nuevoEstado, { ...entrada, ...calc });
        if (tocaResp && req.body.responsableId) {
            notificar({
                para: req.body.responsableId, actor: req.user, tipo: 'f29_asignado',
                titulo: `Te asignaron el F29 de ${nombrePeriodo(periodoDeFila(d))}`,
                entidad: 'f29', entidadId: d.id, organizacionId: req.user?.organizacionId,
            });
        }

        const { rows: [actual] } = await pool.query(`SELECT * FROM f29_declaracion WHERE id = $1`, [d.id]);
        return res.json({ success: true, declaracion: await leerDetalle(req, actual) });
    } catch (error) {
        await cli.query('ROLLBACK').catch(() => {});
        console.error('❌ [IVA] Error editando:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo guardar el cambio.' });
    } finally {
        cli.release();
    }
};

// ---------------------------------------------------------------------------
// ESTADOS
// ---------------------------------------------------------------------------
/**
 * Refleja el estado en la empresa, que leen el CRM, el score y el bot. Solo si
 * el periodo es igual o más nuevo que el que ya tiene: cerrar un mes atrasado
 * no puede borrar el estado del mes en curso.
 */
export const reflejarEnEmpresa = async (empresaId, periodo, estado, cifras = null) => {
    try {
        await pool.query(
            `UPDATE empresa
                SET estado_f29 = $2, estado_f29_periodo = $3::date,
                    impuesto_pagar = COALESCE($4, impuesto_pagar),
                    impuesto_unico = COALESCE($5, impuesto_unico),
                    updated_at = now()
              WHERE id = $1
                AND (estado_f29_periodo IS NULL OR estado_f29_periodo <= $3::date)`,
            [empresaId, ESTADO_EMPRESA_DE_F29[estado], fechaPeriodo(periodo),
             cifras ? Math.round(Number(cifras.total_pagar) || 0) : null,
             cifras && cifras.impuesto_unico !== undefined ? Math.round(Number(cifras.impuesto_unico) || 0) : null]);
    } catch (e) {
        console.error(`⚠️ [IVA] No se pudo reflejar el estado en la empresa: ${e.message}`);
    }
};

/**
 * Cambia el estado de una declaración, con todas sus reglas. Lanza un Error
 * con `status` si no se puede. Devuelve la fila actualizada.
 */
// El SII ya confirmó que el mes no se trabaja por el camino normal: «Existe una
// declaración vigente», «ya no ofrece el período» (ya_declarado) o «no
// presentas información» (sin_informacion, se declara a mano sin movimiento).
// Entonces se puede marcar declarado aunque no haya pasado por «Guardado»
// (AGUA YA 11-2026, 15-12-2026: el botón «Marcar declarado» chocaba con la regla).
export const siiConfirmaDeclarable = async (declaracionId) => {
    const { rows: [u] } = await pool.query(
        `SELECT resultado FROM f29_propuesta_sii
          WHERE declaracion_id = $1 AND resultado <> 'error'
          ORDER BY created_at DESC LIMIT 1`, [declaracionId]);
    return ['ya_declarado', 'sin_informacion'].includes(u?.resultado) ? u.resultado : null;
};
const MOTIVO_SII_DECLARADO = {
    ya_declarado: 'El SII ya tiene este mes declarado (lo leyó el robot en «Declarar y Pagar F29»).',
    sin_informacion: 'Sin movimientos en el SII: declarada a mano con «Declarar sin movimiento».',
};

export const aplicarEstadoF29 = async (d, hasta, req, { motivo = '', fechaPago = null, folio = null, origenCambio = 'estado', saltarReglas = false } = {}) => {
    const desde = d.estado;
    const falla = (status, message) => { const e = new Error(message); e.status = status; throw e; };
    if (!ESTADO_F29[hasta]) falla(400, 'Estado desconocido.');
    if (desde === hasta) falla(400, 'La declaración ya está en ese estado.');
    if (!saltarReglas) {
        const atajoSii = hasta === 'declarado' && ['pendiente', 'datos_listos'].includes(desde)
            ? await siiConfirmaDeclarable(d.id) : null;
        if (atajoSii && !String(motivo || '').trim()) motivo = MOTIVO_SII_DECLARADO[atajoSii];
        if (!puedeIrF29(desde, hasta) && !atajoSii) {
            falla(409, hasta === 'declarado' && ['pendiente', 'datos_listos'].includes(desde)
                ? `No se puede pasar de «${ESTADO_F29[desde].label}» a «Declarado» sin haberla guardado en el SII. Si ya está declarada en el SII, aprieta «Iniciar»: cuando el robot confirma que el SII la tiene declarada (o sin movimientos), se puede marcar declarado directo.`
                : `No se puede pasar de «${ESTADO_F29[desde].label}» a «${ESTADO_F29[hasta].label}».`);
        }
        if (esRetrocesoF29(desde, hasta) && String(motivo).trim().length < 5) falla(400, 'Volver atrás pide motivo.');
        if (hasta === 'no_declarar' && String(motivo).trim().length < 5) falla(400, 'Excluir un mes pide motivo.');
        const fechaMala = errorFechaPago(fechaPago, periodoDeFila(d));
        if (fechaMala) falla(400, fechaMala);
        if (hasta === 'declarado' && Number(d.total_pagar) > 0 && !fechaPago) {
            falla(400, 'Para marcarla declarada, indica la fecha de pago del cliente.');
        }
        if (hasta === 'guardado' && (d.alertas || []).some(a => a.nivel === 'error') && String(motivo).trim().length < 5) {
            falla(400, 'Tiene alertas sin resolver: corrígelas o explica en el motivo por qué se guarda igual.');
        }
    }

    const sets = ['estado = $2', 'updated_at = now()'];
    const vals = [d.id, hasta];
    const u = req?.user?.usuarioId || null;
    if (hasta === 'guardado')   { vals.push(u); sets.push(`guardado_at = now(), guardado_por = $${vals.length}`); }
    if (hasta === 'notificado') { vals.push(u); sets.push(`notificado_at = now(), notificado_por = $${vals.length}`); }
    if (hasta === 'declarado') {
        vals.push(u); sets.push(`declarado_at = now(), declarado_por = $${vals.length}`);
        vals.push(fechaPago || null); sets.push(`fecha_pago = $${vals.length}::date`);
        vals.push(folio ? String(folio).slice(0, 30) : null); sets.push(`folio_sii = COALESCE($${vals.length}, folio_sii)`);
        sets.push(`fuera_de_plazo = COALESCE(COALESCE($${vals.length - 1}::date, now()::date) > vencimiento, false)`);
    }

    const cli = await pool.connect();
    try {
        await cli.query('BEGIN');
        const { rows: [act] } = await cli.query(
            `UPDATE f29_declaracion SET ${sets.join(', ')} WHERE id = $1 AND estado = $${vals.length + 1} RETURNING *`,
            [...vals, desde]);
        if (!act) falla(409, 'Alguien cambió esta declaración recién. Recarga y vuelve a intentar.');
        await anotarF29(cli, d.id, req, {
            tipo: origenCambio, desde, hasta, motivo: String(motivo || '').trim() || null,
            organizacionId: d.organizacion_id,
            detalle: hasta === 'declarado' ? { fecha_pago: fechaPago, folio } : null,
        });
        await cli.query('COMMIT');
        await reflejarEnEmpresa(d.empresa_id, periodoDeFila(d), hasta, act);
        return act;
    } catch (e) {
        await cli.query('ROLLBACK').catch(() => {});
        throw e;
    } finally {
        cli.release();
    }
};

export const cambiarEstadoF29 = async (req, res) => {
    try {
        const d = await filaPermitida(req, 'f29_declaracion', req.params.id);
        if (!d) return res.status(404).json({ success: false, message: 'Esa declaración no existe.' });
        const { estado, motivo, fechaPago, folio } = req.body || {};
        const fp = fechaPago && /^\d{4}-\d{2}-\d{2}$/.test(fechaPago) ? fechaPago : null;
        const act = await aplicarEstadoF29(d, estado, req, { motivo, fechaPago: fp, folio });
        return res.json({ success: true, declaracion: await leerDetalle(req, act) });
    } catch (error) {
        if (error.status) return res.status(error.status).json({ success: false, message: error.message });
        console.error('❌ [IVA] Error cambiando estado:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo cambiar el estado.' });
    }
};

/** Varias a la vez (p. ej. «marcar guardadas» después de guardarlas en el SII). */
export const estadoMasivoF29 = async (req, res) => {
    try {
        const { ids, estado, motivo, fechaPago, folio } = req.body || {};
        if (!Array.isArray(ids) || !ids.length || ids.length > 500) {
            return res.status(400).json({ success: false, message: 'Elige entre 1 y 500 declaraciones.' });
        }
        // «Notificado → declarado» de varias a la vez (22-10-2026): la fecha de
        // pago se pide una vez y vale para todas las elegidas.
        const fp = fechaPago && /^\d{4}-\d{2}-\d{2}$/.test(fechaPago) ? fechaPago : null;
        const ok = [], fallas = [];
        for (const id of ids) {
            const d = await filaPermitida(req, 'f29_declaracion', id);
            if (!d) { fallas.push({ id, motivo: 'No existe.' }); continue; }
            try {
                await aplicarEstadoF29(d, estado, req, { motivo, fechaPago: fp, folio });
                ok.push(id);
            } catch (e) {
                fallas.push({ id, motivo: e.message });
            }
        }
        return res.json({ success: true, cambiadas: ok.length, fallas });
    } catch (error) {
        console.error('❌ [IVA] Error en el cambio masivo:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo aplicar el cambio.' });
    }
};

// ---------------------------------------------------------------------------
// COMENZAR EL PROCESO · 22-10-2026
// ---------------------------------------------------------------------------
// El botón «Comenzar proceso» de una declaración pendiente: quien lo aprieta la
// toma (si no tenía responsable), se traen las cifras que el sistema ya tiene
// (SII cargado, Remuneraciones, mes anterior) y queda anotado en el historial
// que el mes se empezó a trabajar. No entra al SII: eso es «Extraer del SII».
export const comenzarF29 = async (req, res) => {
    const cli = await pool.connect();
    try {
        const d = await filaPermitida(req, 'f29_declaracion', req.params.id);
        if (!d) return res.status(404).json({ success: false, message: 'Esa declaración no existe.' });
        if (!['pendiente', 'datos_listos'].includes(d.estado)) {
            return res.status(409).json({ success: false, message: 'Esta declaración ya está en curso.' });
        }
        const r = await recalcularDeclaracion(d, req);
        await cli.query('BEGIN');
        await guardarCalculo(cli, d.id, r);
        if (!d.responsable_id && req.user?.usuarioId) {
            await cli.query(`UPDATE f29_declaracion SET responsable_id = $2 WHERE id = $1 AND responsable_id IS NULL`, [d.id, req.user.usuarioId]);
        }
        let nuevo = d.estado;
        if (d.estado === 'pendiente' && r.hayDocs) {
            nuevo = 'datos_listos';
            await cli.query(`UPDATE f29_declaracion SET estado = 'datos_listos' WHERE id = $1`, [d.id]);
        }
        await anotarF29(cli, d.id, req, {
            tipo: 'inicio', desde: d.estado, hasta: nuevo,
            detalle: { con_documentos: r.hayDocs, total_pagar: r.calc.total_pagar },
        });
        await cli.query('COMMIT');
        if (nuevo !== d.estado) await reflejarEnEmpresa(d.empresa_id, periodoDeFila(d), nuevo, { ...r.entrada, ...r.calc });
        const { rows: [actual] } = await pool.query(`SELECT * FROM f29_declaracion WHERE id = $1`, [d.id]);
        return res.json({ success: true, conDocumentos: r.hayDocs, declaracion: await leerDetalle(req, actual) });
    } catch (error) {
        await cli.query('ROLLBACK').catch(() => {});
        console.error('❌ [IVA] Error comenzando el proceso:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo comenzar el proceso.' });
    } finally {
        cli.release();
    }
};

// ---------------------------------------------------------------------------
// VISTA MENSUAL POR CLIENTE · 22-10-2026
// ---------------------------------------------------------------------------
// Cliente por fila y un mes por columna: el estado y el monto de cada mes, para
// ver de un vistazo qué quedó pendiente atrás.
export const mesesF29 = async (req, res) => {
    try {
        const hasta = leerPeriodo(req.query.hasta);
        const n = Math.min(12, Math.max(3, parseInt(req.query.meses, 10) || 6));
        if (!hasta) return res.status(400).json({ success: false, message: 'Período inválido (YYYY-MM).' });
        const meses = Array.from({ length: n }, (_, i) => sumarMesesPeriodo(hasta, i - n + 1));
        const s = await alcance(req, 'd', 3);
        const { rows } = await pool.query(
            `SELECT d.id, d.empresa_id, to_char(d.periodo, 'YYYY-MM') AS periodo, d.estado, d.total_pagar,
                    d.iva_pagar, d.ppm, d.remanente_siguiente, d.vencimiento, d.fecha_pago,
                    e.razon_social, e.rut_encrypted, u.nombre AS responsable_nombre, d.responsable_id
               FROM f29_declaracion d
               JOIN empresa e ON e.id = d.empresa_id
               LEFT JOIN usuario u ON u.id = d.responsable_id
              WHERE d.vigente AND d.periodo BETWEEN $1::date AND $2::date AND ${s.sql}
              ORDER BY e.razon_social, d.periodo`,
            [fechaPeriodo(meses[0]), fechaPeriodo(hasta), ...s.params]);
        const porEmpresa = new Map();
        for (const r of rows) {
            if (!porEmpresa.has(r.empresa_id)) {
                porEmpresa.set(r.empresa_id, {
                    empresa_id: r.empresa_id, razon_social: r.razon_social, rut: descifrarRut(r.rut_encrypted),
                    responsable_nombre: null, celdas: {}, pendientes: 0, por_pagar: 0,
                });
            }
            const f = porEmpresa.get(r.empresa_id);
            f.responsable_nombre = r.responsable_nombre || f.responsable_nombre;
            f.responsable_id = r.responsable_id || f.responsable_id || null;
            f.celdas[r.periodo] = {
                id: r.id, estado: r.estado, total_pagar: Number(r.total_pagar) || 0,
                iva_pagar: Number(r.iva_pagar) || 0, ppm: Number(r.ppm) || 0,
                remanente_siguiente: Number(r.remanente_siguiente) || 0,
                vencimiento: iso(r.vencimiento), fecha_pago: iso(r.fecha_pago),
            };
            if (!['declarado', 'no_declarar'].includes(r.estado)) {
                f.pendientes++;
                f.por_pagar += Number(r.total_pagar) || 0;
            }
        }
        return res.json({ success: true, meses, filas: [...porEmpresa.values()] });
    } catch (error) {
        console.error('❌ [IVA] Error en la vista mensual:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo cargar la vista mensual.' });
    }
};

// ---------------------------------------------------------------------------
// AVISOS AL CLIENTE
// ---------------------------------------------------------------------------
const puedeAvisar = (d, tipo) => {
    if (tipo === 'disponible') {
        if (!['guardado', 'notificado', 'vencido'].includes(d.estado)) return 'Solo se avisa lo que ya está guardado en el SII.';
        if (Number(d.total_pagar) <= 0) return 'No tiene impuesto a pagar: corresponde el aviso «declarado».';
        return null;
    }
    if (tipo === 'declarado') {
        if (d.estado === 'declarado') return null;
        if (d.estado === 'guardado' && Number(d.total_pagar) <= 0) return null;
        return 'El aviso «declarado» es para declaraciones pagadas o sin impuesto ya guardadas.';
    }
    return 'Tipo de aviso desconocido.';
};

const itemsDeAviso = async (req, ids, tipo) => {
    const items = [], rechazos = [];
    for (const id of ids) {
        const d = await filaPermitida(req, 'f29_declaracion', id);
        if (!d) { rechazos.push({ id, motivo: 'No existe.' }); continue; }
        const no = puedeAvisar(d, tipo);
        const { rows: [e] } = await pool.query(
            `SELECT e.razon_social, e.rut_encrypted, e.email_corporativo, f.correos_aviso
               FROM empresa e LEFT JOIN empresa_ficha_tributaria f ON f.empresa_id = e.id WHERE e.id = $1`, [d.empresa_id]);
        if (no) { rechazos.push({ id, razonSocial: e?.razon_social, motivo: no }); continue; }
        const datos = { ...d, periodo: periodoDeFila(d), vencimiento: iso(d.vencimiento), razon_social: e.razon_social, rut: descifrarRut(e.rut_encrypted) };
        const { asunto, cuerpo } = correoF29(datos, tipo);
        items.push({ id: d.id, empresaId: d.empresa_id, razonSocial: e.razon_social, correos: correosDeAviso(e), asunto, cuerpo, declaracion: d });
    }
    return { items, rechazos };
};

export const vistaAvisoF29 = async (req, res) => {
    try {
        const tipo = req.query.tipo === 'declarado' ? 'declarado' : 'disponible';
        const d = await filaPermitida(req, 'f29_declaracion', req.params.id);
        if (!d) return res.status(404).json({ success: false, message: 'Esa declaración no existe.' });
        const { rows: [e] } = await pool.query(
            `SELECT e.razon_social, e.rut_encrypted, e.email_corporativo, f.correos_aviso
               FROM empresa e LEFT JOIN empresa_ficha_tributaria f ON f.empresa_id = e.id WHERE e.id = $1`, [d.empresa_id]);
        const datos = { ...d, periodo: periodoDeFila(d), vencimiento: iso(d.vencimiento), razon_social: e.razon_social, rut: descifrarRut(e.rut_encrypted) };
        const { asunto, cuerpo } = correoF29(datos, tipo);
        return res.json({ success: true, asunto, cuerpo, correos: correosDeAviso(e), bloqueo: puedeAvisar(d, tipo) });
    } catch (error) {
        console.error('❌ [IVA] Error armando la vista previa:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo armar la vista previa.' });
    }
};

export const avisarF29 = async (req, res) => {
    try {
        const { ids, tipo, prueba, correoPrueba } = req.body || {};
        if (!Array.isArray(ids) || !ids.length || ids.length > 300) {
            return res.status(400).json({ success: false, message: 'Elige entre 1 y 300 declaraciones.' });
        }
        if (!['disponible', 'declarado'].includes(tipo)) return res.status(400).json({ success: false, message: 'Tipo de aviso desconocido.' });
        if (prueba && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(correoPrueba || ''))) {
            return res.status(400).json({ success: false, message: 'Para la prueba, indica a qué correo mandarla.' });
        }
        const { items, rechazos } = await itemsDeAviso(req, ids, tipo);
        if (!items.length) return res.status(400).json({ success: false, message: 'Ninguna de las elegidas se puede avisar.', rechazos });

        const estado = await lanzarAvisos({
            req, modulo: 'f29', items, prueba: !!prueba, correoPrueba,
            alEnviar: async (it, usuario) => {
                const reqSistema = { user: usuario };
                const { rows: [d] } = await pool.query(`SELECT * FROM f29_declaracion WHERE id = $1`, [it.id]);
                if (!d) return;
                // «Disponible» deja la declaración notificada; «declarado» sobre una
                // guardada sin impuesto la cierra (la oficina la presentó).
                const destino = tipo === 'disponible' ? 'notificado' : 'declarado';
                if (d.estado === destino) {
                    await anotarF29(null, d.id, reqSistema, { tipo: 'aviso', desde: d.estado, hasta: d.estado, detalle: { aviso: tipo, reenvio: true } });
                    return;
                }
                if (tipo === 'disponible' && d.estado === 'vencido') {
                    await anotarF29(null, d.id, reqSistema, { tipo: 'aviso', desde: d.estado, hasta: d.estado, detalle: { aviso: tipo } });
                    return;
                }
                try {
                    await aplicarEstadoF29(d, destino, reqSistema, { origenCambio: 'aviso', saltarReglas: true });
                } catch (e) {
                    console.error(`⚠️ [IVA] Aviso enviado pero no se pudo cambiar el estado de ${it.razonSocial}: ${e.message}`);
                }
            },
        });
        await registrar(req, { modulo: 'iva', accion: 'avisar', descripcion: `${prueba ? 'Prueba de aviso' : 'Aviso'} F29 «${tipo}» a ${items.length} cliente(s)` });
        return res.json({ success: true, iniciado: true, total: items.length, rechazos, progreso: estado });
    } catch (error) {
        if (error.status) return res.status(error.status).json({ success: false, message: error.message });
        console.error('❌ [IVA] Error lanzando avisos:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudieron enviar los avisos.' });
    }
};

export const progresoAvisosF29 = (req, res) =>
    res.json({ success: true, progreso: progresoAvisos('f29', req.user?.organizacionId) });

// ---------------------------------------------------------------------------
// EXTRAER DEL SII · cada cliente con SUS claves
// ---------------------------------------------------------------------------
const extracciones = new Map(); // org → estado

export const progresoExtraccionF29 = (req, res) =>
    res.json({ success: true, progreso: extracciones.get(req.user?.organizacionId || 'null') || null });

// ---------------------------------------------------------------------------
// DESCARGAR DEL SII UNA SOLA VEZ · 17-11-2026
// ---------------------------------------------------------------------------
// «Que la información se cargue una sola vez en contabilidad, se descargue
// una sola vez y se haga el IVA listo.» Contabilidad y F29 ya guardaban en las
// MISMAS tablas (documentos_*_empresa), pero cada uno corría su propio robot:
// el F29 volvía a entrar al SII aunque Contabilidad hubiera bajado el mes esa
// misma mañana, y una descarga de Contabilidad no dejaba el F29 listo.
//
// Ahora: (1) una descarga de Contabilidad marca el F29 de esos meses como
// extraído y lo recalcula (pasa a «datos listos»); (2) «Extraer» del F29
// reutiliza los documentos si el mes ya se descargó DESPUÉS de cerrar, salvo
// que se pida a propósito volver a descargar (forzar).

/** ¿El mes ya se descargó completo? Sí, si se descargó después de que terminó. */
export const mesYaDescargado = (d) => {
    if (!d?.extraido_at) return false;
    const [a, m] = periodoDeFila(d).split('-').map(Number);
    const finDeMes = new Date(a, m, 1);           // 1.º del mes siguiente, hora Chile
    return new Date(d.extraido_at) >= finDeMes;
};

/**
 * Después de que Contabilidad bajó documentos del SII de `periodos`
 * ('AAAA-MM'), deja el F29 de esos meses al día: marca la extracción, lo
 * recalcula y, si había documentos, lo pasa de pendiente a datos listos.
 * Solo toca declaraciones que todavía se pueden cambiar. Nunca lanza.
 * Devuelve [{ periodo, estado }] de las que tocó.
 */
export const refrescarF29TrasDescarga = async (empresaId, periodos = [], req = null, detalleCarga = null) => {
    const tocadas = [];
    for (const periodo of periodos) {
        try {
            const { rows: [d] } = await pool.query(
                `SELECT * FROM f29_declaracion WHERE empresa_id = $1 AND periodo = $2::date AND vigente`,
                [empresaId, fechaPeriodo(periodo)]);
            if (!d || !['pendiente', 'datos_listos'].includes(d.estado)) continue;
            await pool.query(`UPDATE f29_declaracion SET extraido_at = now() WHERE id = $1`, [d.id]);
            const { rows: [fresca] } = await pool.query(`SELECT * FROM f29_declaracion WHERE id = $1`, [d.id]);
            const calc = await recalcularDeclaracion(fresca, req);
            const hasta = fresca.estado === 'pendiente' && calc.hayDocs ? 'datos_listos' : fresca.estado;
            const cli = await pool.connect();
            try {
                await cli.query('BEGIN');
                await guardarCalculo(cli, d.id, calc);
                if (hasta !== fresca.estado) await cli.query(`UPDATE f29_declaracion SET estado = $2 WHERE id = $1`, [d.id, hasta]);
                await anotarF29(cli, d.id, req, {
                    tipo: 'extraccion', desde: fresca.estado, hasta,
                    motivo: 'Descargado desde Contabilidad',
                    detalle: { origen: 'contabilidad', ...(detalleCarga || {}) },
                });
                await cli.query('COMMIT');
            } catch (e) {
                await cli.query('ROLLBACK').catch(() => {});
                throw e;
            } finally { cli.release(); }
            if (hasta !== fresca.estado) await reflejarEnEmpresa(empresaId, periodo, hasta, { ...calc.entrada, ...calc.calc });
            tocadas.push({ periodo, estado: hasta });
        } catch (e) {
            console.error(`⚠️ [IVA] No se pudo dejar al día el F29 ${periodo} tras la descarga: ${e.message}`);
        }
    }
    return tocadas;
};

/**
 * BOLETAS DE HONORARIOS DEL MES, AL EXTRAER EL F29 (15-12-2026)
 * Sin ellas el 151 sale $0 y, si el cliente recibió boletas, el robot de la
 * propuesta no guarda (MR. PASTA 11-2026: SII $7.198, sistema $0). Antes solo
 * las traía «Extraer del SII» de Contabilidad. Nunca lanza: si falla, es un
 * aviso y la extracción del RCV sigue valiendo.
 */
const traerHonorariosDelMes = async (empresaId, cred, mes, anio, etiqueta) => {
    const out = { leidas: 0, nuevas: 0, avisos: [] };
    try {
        const r = await ejecutarRobotBheRecibidas({
            rutLogin: cred.rutLogin, clave: cred.clave, rutEmpresa: cred.rutEmpresa, meses: [{ anio, mes }], etiqueta,
            onMesListo: async ({ boletas }) => {
                const g = await guardarHonorariosSii(empresaId, boletas);
                out.leidas += boletas.length;
                out.nuevas += g.nuevas;
                if (g.anuladasContabilizadas.length) {
                    out.avisos.push(`El SII anuló boletas de honorarios ya contabilizadas: ${g.anuladasContabilizadas.join(', ')}. Revisa sus asientos.`);
                }
            },
        });
        if (!r.success) out.avisos.push(`No se pudieron leer las boletas de honorarios: ${r.error}`);
    } catch (e) {
        out.avisos.push(`No se pudieron guardar las boletas de honorarios: ${e.message}`);
    }
    return out;
};

/**
 * EXTRAER UNA DECLARACIÓN (lo de «Extraer del SII»): compras y ventas del mes
 * del RCV con la clave de SU empresa (si el mes ya está descargado completo, no
 * se vuelve a entrar), las boletas de honorarios del mes, recálculo y
 * pendiente → datos listos. Lo usan la extracción masiva y el proceso masivo.
 * `honorariosSiempre`: las boletas se bajan aunque el mes ya esté descargado
 * (el proceso masivo, 15-12-2026: «debe extraer el mes… y los honorarios»).
 * Nunca lanza: devuelve { ok, nombre, reutilizada, cred } o { ok: false, nombre,
 * motivo, tipo }, y la falla queda en el historial del F29.
 */
const extraerUnaF29 = async (d, reqCopia, { forzar = false, honorariosSiempre = false, avisar = () => {} } = {}) => {
    const periodo = periodoDeFila(d);
    const [anio, mes] = periodo.split('-').map(Number);
    let nombre = d.empresa_id;
    let huella = null; // con qué clave se probó (utils/credencialesSii.js)
    try {
        // Las claves de ESTA empresa, de SU organización. Nunca las del servidor.
        const cred = await credencialesSiiDeEmpresa(d.empresa_id, reqCopia.user.organizacionId);
        nombre = cred.razonSocial;
        huella = cred.huella;
        // EL MES YA ESTÁ DESCARGADO (17-11-2026): no se vuelve a
        // entrar al SII; se recalcula con lo que ya hay.
        const reutiliza = !forzar && mesYaDescargado(d);
        let r = { success: true, avisos: [] };
        let carga = { compras: 0, ventas: 0, resumenes: 0, reutilizado: true, descargadoAt: d.extraido_at };
        if (reutiliza) {
            avisar(`${nombre}: compras y ventas ya descargadas, sin entrar al RCV`, nombre);
        } else {
            avisar(`Extrayendo ${nombre}`, nombre);
            const robot = () => ejecutarRobotSII({
                rutLogin: cred.rutLogin, clave: cred.clave, rutEmpresa: cred.rutEmpresa,
                mesDesde: mes, anioDesde: anio, mesHasta: mes, anioHasta: anio,
                // Si otra extracción usa la misma clave del SII, se
                // espera el turno en vez de botarle la sesión
                // (A&L, 10-12-2026: «#tabCompra»). Ver utils/candadoSii.js.
                etiqueta: `la extracción del F29 de ${nombre}`,
                onProgreso: (p) => { if (p?.etapa === 'espera') avisar(`${nombre}: ${p.detalle}`, nombre); },
            });
            r = await robot();
            // UN REINTENTO, como ya hacía «Extraer del SII» de
            // Contabilidad: casi siempre es el portal lento o una
            // sesión cortada. Una clave mala no mejora reintentando.
            if (!r.success && !sinReintentoSii(r.error)) {
                avisar(`${nombre}: el SII se cortó, entrando de nuevo…`, nombre);
                await new Promise(res => setTimeout(res, 5000));
                r = await robot();
            }
            if (!r.success) throw new Error(explicarFallaSii(r.error || 'El robot no pudo completar la extracción.'));
            carga = await cargarJSONaBD(d.empresa_id, r.documentos);
            if (!carga) throw new Error('Se extrajo del SII pero falló la escritura en la base.');
            await pool.query(`UPDATE f29_declaracion SET extraido_at = now() WHERE id = $1`, [d.id]);
        }
        // Las boletas de honorarios del mismo mes, antes de recalcular.
        if (!reutiliza || honorariosSiempre) {
            avisar(`${nombre}: boletas de honorarios`, nombre);
            const hon = await traerHonorariosDelMes(d.empresa_id, cred, mes, anio, `las boletas de honorarios de ${nombre}`);
            carga.honorarios = hon.leidas;
            r.avisos = [...(r.avisos || []), ...hon.avisos];
        }
        const { rows: [fresca] } = await pool.query(`SELECT * FROM f29_declaracion WHERE id = $1`, [d.id]);
        const calc = await recalcularDeclaracion(fresca, reqCopia);
        const cli = await pool.connect();
        try {
            await cli.query('BEGIN');
            await guardarCalculo(cli, d.id, calc);
            if (fresca.estado === 'pendiente') await cli.query(`UPDATE f29_declaracion SET estado = 'datos_listos' WHERE id = $1`, [d.id]);
            await anotarF29(cli, d.id, reqCopia, {
                tipo: 'extraccion', desde: fresca.estado, hasta: fresca.estado === 'pendiente' ? 'datos_listos' : fresca.estado,
                // `omitidos`: los que ya estaban guardados. Sin él,
                // «compras: 0» se leía como «no trajo nada» (A&L
                // nov., 10-12: trajo 2 que ya estaban).
                detalle: { compras: carga.compras, ventas: carga.ventas, honorarios: carga.honorarios ?? null, omitidos: carga.omitidos || 0, resumenes: carga.resumenes, errores: carga.errores || 0, avisos: r.avisos || [],
                           ...(carga.reutilizado ? { reutilizado: true, descargado_at: carga.descargadoAt } : {}) },
            });
            await cli.query('COMMIT');
        } catch (e) {
            await cli.query('ROLLBACK').catch(() => {});
            throw e;
        } finally { cli.release(); }
        if (fresca.estado === 'pendiente') await reflejarEnEmpresa(d.empresa_id, periodo, 'datos_listos', { ...calc.entrada, ...calc.calc });
        // «Hay que contabilizar» a quien la lanzó (10-12-2026),
        // solo si entraron documentos nuevos (no al reutilizar).
        if (!carga.reutilizado) {
            await avisarQueHayQueContabilizar({
                usuarioId: reqCopia.user?.usuarioId, organizacionId: reqCopia.user?.organizacionId,
                empresaId: d.empresa_id, razonSocial: nombre, desde: periodo, hasta: periodo,
                compras: carga.compras, ventas: carga.ventas,
            });
        }
        return { ok: true, nombre, reutilizada: reutiliza, cred };
    } catch (e) {
        // El tipo de falla (16-11-2026) es lo que permite decir
        // «estas tienen la clave mala» y ofrecer cambiarla ahí mismo.
        const tipo = tipoFallaExtraccion(e.message);
        await anotarF29(null, d.id, reqCopia, { tipo: 'extraccion', desde: d.estado, hasta: d.estado, motivo: e.message, detalle: { error: true, falla: tipo, ...(huella ? { huella } : {}) } }).catch(() => {});
        // Sin clave no hubo credenciales de dónde sacar el nombre: el panel
        // mostraba el id de la empresa (SUHOUSE 11-2026, 15-12-2026).
        if (nombre === d.empresa_id) {
            nombre = (await pool.query(`SELECT razon_social FROM empresa WHERE id = $1`, [d.empresa_id]).catch(() => ({ rows: [] }))).rows[0]?.razon_social || nombre;
        }
        return { ok: false, nombre, motivo: e.message, tipo };
    }
};

export const extraerF29 = async (req, res) => {
    try {
        const { ids } = req.body || {};
        // `forzar`: volver a entrar al SII aunque el mes ya esté descargado.
        const forzar = req.body?.forzar === true;
        if (!Array.isArray(ids) || !ids.length || ids.length > 150) {
            return res.status(400).json({ success: false, message: 'Elige entre 1 y 150 declaraciones.' });
        }
        // Una sola extracción masiva a la vez: con la misma cuenta, el portal bota
        // la sesión del otro.
        if (estadoSincronizacion.activo) {
            return res.status(409).json({ success: false, message: `Ya hay una extracción del SII en curso${estadoSincronizacion.lanzadoPor ? ` (la lanzó ${estadoSincronizacion.lanzadoPor})` : ''}.` });
        }
        if (estadoRobot.activo) {
            return res.status(409).json({ success: false, message: 'El facturador masivo está emitiendo en el SII. Espera a que termine.' });
        }
        const decls = [];
        for (const id of ids) {
            const d = await filaPermitida(req, 'f29_declaracion', id);
            if (d && !['notificado', 'declarado', 'vencido'].includes(d.estado)) decls.push(d);
        }
        if (!decls.length) return res.status(400).json({ success: false, message: 'Ninguna de las elegidas se puede extraer (ya fueron avisadas o declaradas).' });

        const org = req.user?.organizacionId || 'null';
        const estado = { activo: true, total: decls.length, actual: 0, exitos: 0, fallidos: 0, errores: [], ultimo: null,
                         reutilizadas: 0,
                         iniciado: new Date().toISOString(), terminado: null, lanzadoPor: req.user?.nombre || null };
        extracciones.set(org, estado);
        comenzarSincronizacion(req.user?.nombre || null);
        estadoSincronizacion.total = decls.length;
        const reqCopia = { user: { ...req.user } };

        (async () => {
            try {
                for (const d of decls) {
                    estado.actual++;
                    const cuenta = ` (${estado.actual} de ${estado.total})`;
                    const r = await extraerUnaF29(d, reqCopia, {
                        forzar,
                        avisar: (texto, nombre) => {
                            if (nombre) estado.ultimo = nombre;
                            avanzarSincronizacion('f29', estado.actual, texto + cuenta);
                        },
                    });
                    if (r.ok) {
                        estado.exitos++;
                        if (r.reutilizada) estado.reutilizadas++;
                    } else {
                        estado.fallidos++;
                        estado.errores.push({ id: d.id, empresaId: d.empresa_id, razonSocial: r.nombre, motivo: r.motivo, tipo: r.tipo });
                    }
                }
                terminarSincronizacion(estado.fallidos === 0, `Extracción F29: ${estado.exitos} listas, ${estado.fallidos} con error`
                    + (estado.reutilizadas ? `, ${estado.reutilizadas} sin entrar al SII (ya estaban descargadas).` : '.'));
            } catch (e) {
                terminarSincronizacion(false, 'La extracción se cortó por un error.', e.message);
            } finally {
                estado.activo = false;
                estado.terminado = new Date().toISOString();
            }
        })();

        await registrar(req, { modulo: 'iva', accion: 'extraer', descripcion: `Lanzó la extracción del SII de ${decls.length} cliente(s)` });
        return res.json({ success: true, iniciado: true, total: decls.length, progreso: estado });
    } catch (error) {
        console.error('❌ [IVA] Error lanzando la extracción:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo lanzar la extracción.' });
    }
};

// ---------------------------------------------------------------------------
// INICIAR EN EL SII, EN MASA · 15-12-2026
// ---------------------------------------------------------------------------
// Felipe: «si ya tiene la información del SII no extrae, pero debe extraer el
// mes como normal lo hace y los honorarios y después entrar al SII… que se
// abran al menos 4 pantallas… y aun así debería iniciar el proceso de nuevo…
// cuidado con los botones… cuando inicie debería [seguir] automáticamente».
//
// Por cada declaración elegida, una tras otra dentro de su «pantalla»:
//   1. extraerUnaF29 (compras y ventas si faltan, honorarios SIEMPRE, recálculo);
//   2. si eso salió bien, correrPropuestaF29: lo mismo que «Iniciar» (PPM,
//      propuesta, «Guardar y declarar más tarde»). NUNCA envía.
// Hasta F29_PARALELO empresas a la vez (4 si no se dice; tope 10). El 15-12-2026
// se probó 10 por defecto y el contenedor de Railway se quedó sin recursos para
// abrir tantos Chrome (55 F29 con error sin entrar al SII): Felipe lo dejó en 4. Cada empresa
// entra con SU clave y escribe solo en SU declaración: nada se comparte entre
// pantallas. Dos empresas con la misma clave de ingreso se esperan (candadoSii).
// ---------------------------------------------------------------------------
const procesos = new Map(); // org → estado del proceso masivo
export const paraleloF29 = () => Math.min(10, Math.max(1, parseInt(process.env.F29_PARALELO, 10) || 4));
// Lo que todavía se puede iniciar: lo avisado, declarado o vencido ya no.
const ESTADOS_INICIABLES = ['pendiente', 'datos_listos', 'guardado'];

/**
 * El lote, con los pasos inyectables para probarlo sin el SII
 * (qa/casos/f29-proceso-masivo.test.mjs). Llena `estado.filas` y los contadores.
 */
// FLUJO COMPLETO · 15-12-2026. El robot guarda el borrador en el SII solo
// cuando ventas, compras, honorarios y PPM coinciden; si lo guardó, la app
// queda igual («Guardado») sin que alguien apriete «Marcar guardadas», y a
// nombre de quien lanzó el flujo si no tenía responsable (como «Comenzar»).
// El SII no tiene información del mes (AGUA YA 11-2026). Si nuestro cálculo
// tampoco tiene cifras, se declara «sin movimiento»; si las tiene, NO: ahí hay
// que usar «Formulario en Pantalla». En los dos casos lo presenta una persona.
export const motivoSinInformacion = (d) => {
    const cifras = ['ventas_netas', 'ventas_exentas', 'compras_netas', 'compras_exentas', 'total_pagar', 'retencion_honorarios', 'impuesto_unico']
        .some(k => Math.round(Number(d?.[k]) || 0) > 0);
    return cifras
        ? 'Hacer a mano: el SII no tiene información de este mes, pero nuestro cálculo sí tiene cifras. No la declares sin movimiento: revísala y usa «Formulario en Pantalla» en el SII.'
        : ['remanente_anterior', 'ppm', 'anticipo_imputar'].some(k => Math.round(Number(d?.[k]) || 0) !== 0)
            ? 'Hacer a mano: sin movimientos en el SII, pero nuestro F29 trae remanente, PPM o anticipo distinto de $0. Revísalo antes de declararla sin movimiento.'
            : 'Hacer a mano: sin movimientos en el SII. Declárala con «Declarar sin movimiento» en el SII y después márcala declarada (el robot la presenta solo cuando todo el F29 está en $0).';
};

const MOTIVO_ROBOT = 'El robot guardó el borrador en el SII (sin enviar): las cifras coinciden.';
// El robot presentó el F29 sin movimiento (todo en $0): «Declarado» en la app.
export const marcarDeclaradoSinMovimiento = async (id, req, mensaje = '') => {
    let d = (await pool.query(`SELECT * FROM f29_declaracion WHERE id = $1`, [id])).rows[0];
    if (!d) return null;
    if (!d.responsable_id && req?.user?.usuarioId) {
        await pool.query(`UPDATE f29_declaracion SET responsable_id = $2 WHERE id = $1 AND responsable_id IS NULL`, [id, req.user.usuarioId]);
    }
    if (['declarado', 'no_declarar'].includes(d.estado)) return d.estado;
    d = await aplicarEstadoF29(d, 'declarado', req, {
        motivo: `El robot la declaró SIN MOVIMIENTO en el SII (todo en $0)${mensaje ? `: ${mensaje}` : '.'}`,
    });
    return d.estado;
};

export const marcarGuardadoPorRobot = async (id, req) => {
    let d = (await pool.query(`SELECT * FROM f29_declaracion WHERE id = $1`, [id])).rows[0];
    if (!d) return null;
    if (!d.responsable_id && req?.user?.usuarioId) {
        await pool.query(`UPDATE f29_declaracion SET responsable_id = $2 WHERE id = $1 AND responsable_id IS NULL`, [id, req.user.usuarioId]);
    }
    // Sin movimiento el F29 sigue «Pendiente»: pasa por «Datos listos» (el
    // camino normal no deja saltar de pendiente a guardado).
    if (d.estado === 'pendiente') d = await aplicarEstadoF29(d, 'datos_listos', req, { motivo: MOTIVO_ROBOT });
    if (d.estado === 'datos_listos') d = await aplicarEstadoF29(d, 'guardado', req, { motivo: MOTIVO_ROBOT });
    return d.estado;
};

// CUANDO EL SERVIDOR NO PUEDE ABRIR EL NAVEGADOR · 15-12-2026
// Con 10 a la vez, Chrome murió al arrancar en Railway («spawn … EAGAIN»,
// «pthread_create: Resource temporarily unavailable») y 55 F29 de noviembre
// quedaron con error sin haber entrado al SII. Ahora esa empresa vuelve a la
// cola (espera ESPERA_SIN_RECURSOS_MS, hasta INTENTOS_SIN_RECURSOS veces) y el
// cupo baja de a uno, como mucho una vez por PAUSA_BAJAR_MS. Solo se reintenta
// cuando el navegador NO abrió: nunca después de «Enviar».
const ESPERA_SIN_RECURSOS_MS = 30000;
const INTENTOS_SIN_RECURSOS = 3;
const PAUSA_BAJAR_MS = 60000;
const REENCOLAR = Symbol('reencolar');
const SE_ENVIO = /Se apret[óo] «Enviar»/;
const esSinRecursos = (texto, tipo) => !SE_ENVIO.test(String(texto || ''))
    && (tipo === 'servidor' || tipoFallaExtraccion(texto) === 'servidor');

export const procesarLoteF29 = async (decls, reqCopia, estado, {
    extraer = extraerUnaF29, propuesta = correrPropuestaF29, leerFila = async (id) => (await pool.query(`SELECT * FROM f29_declaracion WHERE id = $1`, [id])).rows[0],
    paralelo = paraleloF29(), alAvanzar = () => {}, marcarGuardado = marcarGuardadoPorRobot,
    credencialesParaSeguir = (d, req) => soloCredencialesF29(d, req),
    esperaSinRecursosMs = ESPERA_SIN_RECURSOS_MS, intentosSinRecursos = INTENTOS_SIN_RECURSOS, pausaBajarMs = PAUSA_BAJAR_MS,
} = {}) => {
    const filas = new Map(estado.filas.map(f => [f.id, f]));
    const cupo = crearCupo(paralelo, { pausaBajarMs });
    estado.paralelo = cupo.limite;

    const unaEmpresa = async (d, fila, intento) => {
        const puedeReencolar = intento < intentosSinRecursos;
        const fin = (etapa, extra = {}) => {
            // Sin más intentos por falta de recursos: se dice cuántos fueron.
            if (etapa === 'error' && extra.tipo === 'servidor' && intento > 1) {
                extra = { ...extra, motivo: `${extra.motivo} Se intentó ${intento} veces.` };
            }
            Object.assign(fila, { etapa, ...extra, fin: new Date().toISOString() });
            estado.terminadas++;
            if (etapa === 'error') estado.fallidas++;
            alAvanzar(estado);
        };
        try {
            fila.etapa = 'extrayendo';
            fila.inicio = new Date().toISOString();
            alAvanzar(estado);
            let ex = await extraer(d, reqCopia, { honorariosSiempre: true, avisar: (t, nombre) => { fila.detalle = t; if (nombre) fila.razonSocial = nombre; } });
            if (ex.nombre) fila.razonSocial = ex.nombre;
            fila.reutilizada = Boolean(ex.reutilizada);
            // El navegador no abrió por falta de recursos: no se entró al SII.
            // A la cola, o error «servidor» si ya no quedan intentos (entrar al
            // F29 también necesita un navegador).
            if (!ex.ok && esSinRecursos(ex.motivo, ex.tipo)) {
                if (puedeReencolar) return REENCOLAR;
                return fin('error', { paso: 'extraer', motivo: resumirFallaNavegador(ex.motivo), tipo: 'servidor' });
            }
            // La extracción falló por el SII (no por la clave): igual se entra a
            // «Declarar y Pagar F29» con lo que hay (Felipe, 15-12-2026: «al tener
            // 0 igual debe guardar»; SEMBRANDO UN SUEÑO 11-2026). Es seguro: si
            // las cifras del SII no coinciden con las nuestras, el robot no guarda.
            // Sin clave o con la clave mala no hay cómo entrar: ahí se detiene.
            let avisoExtraccion = null;
            if (!ex.ok && !['clave', 'sin_clave', 'datos'].includes(ex.tipo)) {
                const solo = await credencialesParaSeguir(d, reqCopia);
                if (solo.ok) {
                    avisoExtraccion = `No se pudo extraer (${resumirFallaNavegador(ex.motivo)}); se entró igual al SII con las cifras que ya tenía la app.`;
                    ex = { ...solo, nombre: ex.nombre || solo.nombre };
                }
            }
            if (!ex.ok) return fin('error', { paso: 'extraer', motivo: resumirFallaNavegador(ex.motivo), tipo: ex.tipo || null });

            fila.etapa = 'sii';
            fila.detalle = 'Entrando a «Declarar y Pagar F29»…';
            alAvanzar(estado);
            const fresca = await leerFila(d.id);
            // El detalle de cada F29 muestra el avance del robot igual que con «Iniciar».
            const lectura = { activo: true, detalle: fila.detalle, inicio: new Date().toISOString(), masivo: true };
            lecturasPropuesta.set(d.id, lectura);
            const espejo = setInterval(() => { fila.detalle = lectura.detalle; }, 1000);
            try {
                await propuesta(fresca || d, reqCopia, ex.cred, lectura);
            } finally {
                clearInterval(espejo);
                lectura.activo = false;
                lectura.fin = new Date().toISOString();
                setTimeout(() => { if (lecturasPropuesta.get(d.id) === lectura) lecturasPropuesta.delete(d.id); }, GUARDAR_LECTURA_MS).unref?.();
            }
            if (lectura.error) {
                const motivo = resumirFallaNavegador(lectura.error);
                if (esSinRecursos(motivo, lectura.falla)) {
                    if (puedeReencolar) return REENCOLAR;
                    return fin('error', { paso: 'sii', motivo, tipo: 'servidor' });
                }
                return fin('error', { paso: 'sii', motivo: avisoExtraccion ? `${motivo} (${avisoExtraccion})` : motivo, tipo: lectura.falla || null });
            }
            const g = lectura.guardadoSii;
            const sm = lectura.sinMovimiento || null;
            let estadoApp = lectura.estadoApp || null, avisoApp = lectura.avisoApp || null;
            if (sm?.declarado) estado.declaradas = (estado.declaradas || 0) + 1;
            if (g?.guardado) {
                estado.guardadas++;
                try { estadoApp = await marcarGuardado(d.id, reqCopia); } catch (e) {
                    avisoApp = `Quedó guardado en el SII, pero no se pudo marcar en la app: ${e.message}`;
                }
            }
            return fin('listo', {
                estadoApp, avisoApp: [avisoExtraccion, avisoApp].filter(Boolean).join(' ') || null,
                total: lectura.total ?? null,
                guardado: g?.guardado === true,
                yaDeclarado: Boolean(lectura.yaDeclarado),
                sinInformacion: Boolean(lectura.sinInformacion),
                declaradoSinMovimiento: Boolean(sm?.declarado),
                motivo: lectura.yaDeclarado ? (lectura.noOfrecido && lectura.mensaje ? lectura.mensaje : 'El SII ya tiene este mes declarado.')
                    : sm?.declarado ? `Declarada SIN MOVIMIENTO en el SII (recibida con éxito)${estadoApp === 'declarado' ? ' y «Declarado» en la app' : ''}.`
                    : sm ? sm.mensaje
                    : lectura.sinInformacion ? motivoSinInformacion(fresca || d)
                    : lectura.guardada ? 'El SII tiene un F29 guardado y no ofreció «Declara tu F29».'
                    : g && !g.guardado ? (g.mensaje || 'No se guardó en el SII.') : null,
                detalle: null,
            });
        } catch (e) {
            console.error(`❌ [IVA] Proceso masivo, ${fila.razonSocial}:`, String(e.message).slice(0, 300));
            if (esSinRecursos(e.message) && puedeReencolar) return REENCOLAR;
            return fin('error', { paso: fila.etapa === 'sii' ? 'sii' : 'extraer', motivo: resumirFallaNavegador(e.message), tipo: tipoFallaExtraccion(e.message) });
        }
    };

    await enParalelo(decls, paralelo, async (d) => {
        const fila = filas.get(d.id);
        for (let intento = 1; ; intento++) {
            await cupo.tomar();
            let r;
            try { r = await unaEmpresa(d, fila, intento); } finally { cupo.soltar(); }
            if (r !== REENCOLAR) return r;
            estado.reintentosServidor = (estado.reintentosServidor || 0) + 1;
            if (cupo.bajar()) {
                estado.paralelo = cupo.limite;
                estado.avisoParalelo = `El servidor no pudo abrir más navegadores: bajó a ${cupo.limite} a la vez.`;
                console.warn(`⚠️ [IVA] Proceso masivo: sin recursos para abrir el navegador, baja a ${cupo.limite} a la vez.`);
            }
            Object.assign(fila, {
                etapa: 'en_cola',
                detalle: `El servidor no pudo abrir el navegador: se reintenta en ${Math.round(esperaSinRecursosMs / 1000)} s (intento ${intento + 1} de ${intentosSinRecursos}).`,
            });
            alAvanzar(estado);
            await new Promise(ok => setTimeout(ok, esperaSinRecursosMs));
        }
    });
    return estado;
};

// SOLO F29 EN EL SII · 15-12-2026: sin bajar compras, ventas ni honorarios;
// se entra con lo que ya está en la app. Solo se lee la clave de la empresa.
// El robot igual guarda únicamente si todo coincide con el SII.
export const soloCredencialesF29 = async (d, reqCopia) => {
    try {
        const cred = await credencialesSiiDeEmpresa(d.empresa_id, reqCopia?.user?.organizacionId);
        return { ok: true, cred, nombre: cred.razonSocial, reutilizada: true };
    } catch (e) {
        return { ok: false, motivo: e.message, tipo: tipoFallaExtraccion(e.message) };
    }
};

export const procesarF29 = async (req, res) => {
    try {
        const ids = Array.isArray(req.body?.ids) ? req.body.ids : [];
        if (!ids.length || ids.length > 150) return res.status(400).json({ success: false, message: 'Elige entre 1 y 150 declaraciones.' });
        const org = req.user?.organizacionId || 'null';
        if (procesos.get(org)?.activo) return res.status(409).json({ success: false, message: 'Ya hay un proceso en el SII en curso: espera a que termine.' });
        if (estadoSincronizacion.activo) {
            return res.status(409).json({ success: false, message: `Ya hay una extracción del SII en curso${estadoSincronizacion.lanzadoPor ? ` (la lanzó ${estadoSincronizacion.lanzadoPor})` : ''}.` });
        }
        if (estadoRobot.activo) return res.status(409).json({ success: false, message: 'El facturador masivo está emitiendo en el SII. Espera a que termine.' });

        const decls = [];
        const omitidas = [];
        for (const id of ids) {
            const d = await filaPermitida(req, 'f29_declaracion', id);
            if (!d) continue;
            if (!ESTADOS_INICIABLES.includes(d.estado)) omitidas.push(d.id);
            else if (lecturasPropuesta.get(d.id)?.activo) omitidas.push(d.id);
            else decls.push(d);
        }
        if (!decls.length) return res.status(400).json({ success: false, message: 'Ninguna de las elegidas se puede iniciar (ya fueron avisadas o declaradas, o el robot ya está en ellas).' });

        const { rows: nombres } = await pool.query(`SELECT id, razon_social FROM empresa WHERE id = ANY($1::uuid[])`, [decls.map(d => d.empresa_id)]);
        const nombreDe = new Map(nombres.map(n => [n.id, n.razon_social]));
        const paralelo = paraleloF29();
        const soloF29 = req.body?.soloF29 === true;
        const estado = {
            activo: true, total: decls.length, terminadas: 0, fallidas: 0, guardadas: 0, paralelo,
            modo: soloF29 ? 'solo_f29' : 'completo',
            omitidas: omitidas.length, lanzadoPor: req.user?.nombre || null,
            iniciado: new Date().toISOString(), terminado: null,
            filas: decls.map(d => ({ id: d.id, empresaId: d.empresa_id, razonSocial: nombreDe.get(d.empresa_id) || d.empresa_id, periodo: periodoDeFila(d), etapa: 'en_cola' })),
        };
        procesos.set(org, estado);
        // La misma marca que la extracción masiva: mientras corre, nadie lanza otra.
        comenzarSincronizacion(req.user?.nombre || null);
        estadoSincronizacion.total = decls.length;
        const reqCopia = { user: { ...req.user } };
        const alAvanzar = (e) => {
            const enCurso = e.filas.filter(f => ['extrayendo', 'sii'].includes(f.etapa)).map(f => f.razonSocial);
            avanzarSincronizacion('f29', e.terminadas, `Iniciando en el SII: ${e.terminadas} de ${e.total}${enCurso.length ? ` · ahora: ${enCurso.join(', ')}` : ''}`);
        };

        procesarLoteF29(decls, reqCopia, estado, { paralelo, alAvanzar, ...(soloF29 ? { extraer: soloCredencialesF29 } : {}) })
            .then(() => terminarSincronizacion(estado.fallidas === 0,
                `F29 en el SII: ${estado.terminadas - estado.fallidas} listas (${estado.guardadas} guardadas), ${estado.fallidas} con error.`))
            .catch((e) => terminarSincronizacion(false, 'El proceso en el SII se cortó por un error.', e.message))
            .finally(() => { estado.activo = false; estado.terminado = new Date().toISOString(); });

        await registrar(req, { modulo: 'iva', accion: 'propuesta_sii',
            descripcion: soloF29
                ? `Solo F29 en el SII: ${decls.length} F29 (${paralelo} a la vez), sin extraer; propuesta con «Guardar Formulario», sin enviar`
                : `Inició en el SII ${decls.length} F29 (${paralelo} a la vez): extracción, honorarios y propuesta con «Guardar Formulario», sin enviar` });
        return res.json({ success: true, iniciado: true, total: decls.length, omitidas: omitidas.length, progreso: estado });
    } catch (error) {
        console.error('❌ [IVA] Error lanzando el proceso en el SII:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo iniciar el proceso en el SII.' });
    }
};

export const progresoProcesoF29 = (req, res) =>
    res.json({ success: true, progreso: procesos.get(req.user?.organizacionId || 'null') || null });

// ---------------------------------------------------------------------------
// PROBLEMAS DE LA EXTRACCIÓN · 16-11-2026
// ---------------------------------------------------------------------------
// «Decir cuáles tienen problemas de clave.» El progreso de la extracción vive en
// memoria y se pierde al reiniciar el servidor; esto sale del historial: por
// cada declaración del mes, su ÚLTIMA extracción, y si falló, por qué. Una que
// después se extrajo bien deja de aparecer sola.
export const problemasExtraccionF29 = async (req, res) => {
    try {
        const periodo = leerPeriodo(req.query.periodo);
        if (!periodo) return res.status(400).json({ success: false, message: 'Período inválido (YYYY-MM).' });
        const s = await alcance(req, 'd', 2);
        // Además de la última extracción, lo que se sabe SIN entrar al SII: si
        // falta la clave o el RUT, la extracción va a fallar igual. Desde el
        // 14-12-2026 se entra con el RUT de la empresa y su «Clave SII · Empresa»
        // (web_password_encrypted): el RUT del representante ya no hace falta.
        const { rows } = await pool.query(
            `SELECT d.id, d.empresa_id, d.estado, e.razon_social,
                    e.rut_encrypted, ec.web_password_encrypted,
                    ev.motivo, ev.detalle, ev.created_at, ev.usuario_nombre
               FROM f29_declaracion d
               JOIN empresa e ON e.id = d.empresa_id
               LEFT JOIN empresa_credenciales ec ON ec.empresa_id = e.id
               LEFT JOIN LATERAL (
                    SELECT motivo, detalle, created_at, usuario_nombre FROM f29_evento
                     WHERE declaracion_id = d.id AND tipo = 'extraccion'
                     ORDER BY created_at DESC LIMIT 1) ev ON true
              WHERE d.periodo = $1::date AND d.vigente AND ${s.sql}
                AND d.estado NOT IN ('declarado', 'no_declarar')
              ORDER BY e.razon_social`,
            [fechaPeriodo(periodo), ...s.params]);
        const lleno = (x) => { try { const v = x ? decrypt(x) : null; return Boolean(v && String(v).trim()); } catch { return false; } };
        const problemas = [];
        for (const r of rows) {
            const faltan = [];
            if (!lleno(r.rut_encrypted)) faltan.push('el RUT de la empresa');
            const sinClave = !lleno(r.web_password_encrypted);
            const base = { id: r.id, empresaId: r.empresa_id, razonSocial: r.razon_social, estado: r.estado };
            if (sinClave || faltan.length) {
                problemas.push({ ...base, origen: 'ficha',
                    tipo: sinClave ? 'sin_clave' : 'datos',
                    motivo: `Falta ${[...faltan, ...(sinClave ? ['la clave del SII de la empresa'] : [])].join(' y ')}.`,
                    faltaRut: false });
                continue;
            }
            if (r.detalle?.error === true) {
                // En una línea: los eventos anteriores al 15-12-2026 guardaron el
                // stderr completo de Puppeteer.
                problemas.push({ ...base, origen: 'extraccion', tipo: tipoFallaExtraccion(r.motivo),
                    motivo: resumirFallaNavegador(r.motivo), fecha: r.created_at, usuario: r.usuario_nombre, faltaRut: false });
            }
        }
        return res.json({ success: true, problemas });
    } catch (error) {
        console.error('❌ [IVA] Error leyendo los problemas de extracción:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudieron leer los problemas de la extracción.' });
    }
};

// LA CLAVE NUEVA DEL SII, desde el mismo aviso de «clave rechazada» (16-11-2026).
// Antes había que ir a la ficha del cliente, buscar el campo y volver. Desde el
// 14-12-2026 es la «Clave SII · Empresa» (web_password_encrypted), con la que el
// robot entra: queda cambiada en la ficha del CRM, que lee la misma columna.
// Misma tabla y misma forma de guardar que la ficha (clientes.controllers).
export const guardarClaveSiiF29 = async (req, res) => {
    try {
        const empresaId = req.params.empresaId;
        if (!await empresaPermitida(req, empresaId)) {
            return res.status(404).json({ success: false, message: 'Esa empresa no existe.' });
        }
        // La «Clave SII · Empresa». El RUT del representante se sigue aceptando
        // (pantallas viejas), pero ya no hace falta para entrar al SII.
        const clave = typeof req.body?.clave === 'string' ? req.body.clave.trim() : '';
        const rutRep = typeof req.body?.rutRepresentante === 'string' ? req.body.rutRepresentante.trim() : '';
        if (!clave && !rutRep) return res.status(400).json({ success: false, message: 'Escribe la clave del SII.' });
        if (clave.length > 100) return res.status(400).json({ success: false, message: 'La clave es demasiado larga.' });
        if (rutRep && !validateRut(rutRep)) {
            return res.status(400).json({ success: false, message: 'El RUT del representante no es válido (revisa el dígito verificador).' });
        }
        const cli = await pool.connect();
        try {
            await cli.query('BEGIN');
            if (clave) {
                const cifrada = encrypt(clave);
                if (!cifrada) throw new Error('SIN_LLAVE');
                await cli.query(
                    `INSERT INTO empresa_credenciales
                        (empresa_id, sii_rut_encrypted, sii_email_encrypted, sii_password_encrypted, web_password_encrypted)
                     SELECT e.id, COALESCE(e.rut_encrypted, ''), '', '', $2
                       FROM empresa e WHERE e.id = $1
                     ON CONFLICT (empresa_id) DO UPDATE SET
                        web_password_encrypted = $2, updated_at = NOW()`,
                    [empresaId, cifrada]);
            }
            if (rutRep) {
                // Igual que la ficha del cliente: limpio, cifrado y con su hash.
                const limpio = cleanRut(rutRep);
                await cli.query(`UPDATE empresa SET rut_rep_encrypted = $2, rut_rep_hash = $3 WHERE id = $1`,
                    [empresaId, encrypt(limpio), generateHash(limpio)]);
            }
            await cli.query('COMMIT');
        } catch (e) {
            await cli.query('ROLLBACK').catch(() => {});
            if (e.message === 'SIN_LLAVE') return res.status(500).json({ success: false, message: 'El servidor no pudo cifrar la clave.' });
            throw e;
        } finally { cli.release(); }
        const { rows: [e] } = await pool.query(`SELECT razon_social FROM empresa WHERE id = $1`, [empresaId]);
        const que = [clave && 'la clave del SII de la empresa', rutRep && 'el RUT del representante'].filter(Boolean).join(' y ');
        // La bitácora dice QUIÉN cambió qué y de qué empresa; nunca el valor.
        await registrar(req, {
            modulo: 'iva', accion: 'cambiar_clave_sii', entidad: 'empresa', entidadId: empresaId,
            descripcion: `Cambió ${que} de ${e?.razon_social || 'la empresa'} desde ${req.body?.origen === 'contabilidad' ? 'Contabilidad' : 'el F29'}`,
        });
        return res.json({ success: true, message: `Guardado: ${que}.` });
    } catch (error) {
        console.error('❌ [IVA] Error guardando la clave del SII:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo guardar la clave.' });
    }
};

// ---------------------------------------------------------------------------
// FICHA TRIBUTARIA
// ---------------------------------------------------------------------------
export const leerFicha = async (req, res) => {
    try {
        if (!await empresaPermitida(req, req.params.empresaId)) {
            return res.status(404).json({ success: false, message: 'Esa empresa no existe.' });
        }
        const { rows: [f] } = await pool.query(`SELECT * FROM empresa_ficha_tributaria WHERE empresa_id = $1`, [req.params.empresaId]);
        return res.json({ success: true, ficha: f || null });
    } catch (error) {
        console.error('❌ [IVA] Error leyendo la ficha:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo leer la ficha.' });
    }
};

export const guardarFicha = async (req, res) => {
    try {
        const empresaId = req.params.empresaId;
        const emp = await empresaPermitida(req, empresaId);
        if (!emp) return res.status(404).json({ success: false, message: 'Esa empresa no existe.' });
        const b = req.body || {};
        const bool = (v, def) => (v === undefined ? def : v === true || v === 'true');
        const { rows: [prev] } = await pool.query(`SELECT * FROM empresa_ficha_tributaria WHERE empresa_id = $1`, [empresaId]);
        const f = {
            declara_f29: bool(b.declaraF29, prev?.declara_f29 ?? true),
            tasa_ppm: b.tasaPpm === undefined ? prev?.tasa_ppm ?? null : (b.tasaPpm === '' || b.tasaPpm === null ? null : aTasa(b.tasaPpm)),
            tasa_ppm_origen: b.tasaPpmOrigen === undefined ? prev?.tasa_ppm_origen ?? null : (['sii', 'cliente'].includes(b.tasaPpmOrigen) ? b.tasaPpmOrigen : null),
            tasa_ppm_desde: b.tasaPpmDesde === undefined ? prev?.tasa_ppm_desde ?? null : (/^\d{4}-\d{2}(-\d{2})?$/.test(String(b.tasaPpmDesde || '')) ? `${String(b.tasaPpmDesde).slice(0, 7)}-01` : null),
            // El F29 vence siempre el 20 (14-12-2026); ya no se acepta el 12.
            dia_vencimiento_f29: 20,
            posterga_iva: bool(b.postergaIva, prev?.posterga_iva ?? false),
            recibe_honorarios: bool(b.recibeHonorarios, prev?.recibe_honorarios ?? false),
            declara_previred: bool(b.declaraPrevired, prev?.declara_previred ?? false),
            dia_vencimiento_previred: [10, 13].includes(Number(b.diaVencimientoPrevired)) ? Number(b.diaVencimientoPrevired) : (prev?.dia_vencimiento_previred ?? 13),
            ccaf: b.ccaf === undefined ? prev?.ccaf ?? null : (String(b.ccaf || '').trim().slice(0, 60) || null),
            canal_aviso: ['correo', 'whatsapp', 'ambos'].includes(b.canalAviso) ? b.canalAviso : (prev?.canal_aviso ?? 'correo'),
            correos_aviso: b.correosAviso === undefined ? prev?.correos_aviso ?? null : (String(b.correosAviso || '').trim().slice(0, 500) || null),
            notas: b.notas === undefined ? prev?.notas ?? null : (String(b.notas || '').trim().slice(0, 2000) || null),
        };
        if (f.tasa_ppm !== null && (f.tasa_ppm < 0 || f.tasa_ppm > 50)) {
            return res.status(400).json({ success: false, message: 'La tasa de PPM debe estar entre 0 y 50 %.' });
        }
        const cols = Object.keys(f);
        await pool.query(
            `INSERT INTO empresa_ficha_tributaria (empresa_id, organizacion_id, ${cols.join(', ')}, updated_por)
             VALUES ($1, $2, ${cols.map((_, i) => `$${i + 3}`).join(', ')}, $${cols.length + 3})
             ON CONFLICT (empresa_id) DO UPDATE SET
                ${cols.map(c => `${c} = EXCLUDED.${c}`).join(', ')},
                updated_por = EXCLUDED.updated_por, updated_at = now()`,
            [empresaId, emp.organizacion_id, ...cols.map(c => f[c]), req.user?.usuarioId || null]);
        await registrar(req, { modulo: 'iva', accion: 'ficha', entidad: 'empresa', entidadId: empresaId, descripcion: 'Actualizó la ficha tributaria', detalle: f });
        const { rows: [ficha] } = await pool.query(`SELECT * FROM empresa_ficha_tributaria WHERE empresa_id = $1`, [empresaId]);
        return res.json({ success: true, ficha });
    } catch (error) {
        console.error('❌ [IVA] Error guardando la ficha:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo guardar la ficha.' });
    }
};

// ---------------------------------------------------------------------------
// TASAS DE PPM DEL MES (código 115) · 17-11-2026
// ---------------------------------------------------------------------------
// «Que salga la información de la tasa de la renta, el 115 del formulario.»
// Al 17-11 ninguna ficha tenía la tasa, así que todos los F29 calculaban PPM $0.
// Cargarla de a una desde la ficha de cada cliente eran 108 viajes; esto deja
// verlas y escribirlas todas juntas desde la lista del mes.

// Las declaraciones abiertas del mes con la tasa que rige para cada una.
export const tasasPpmF29 = async (req, res) => {
    try {
        const periodo = leerPeriodo(req.query.periodo);
        if (!periodo) return res.status(400).json({ success: false, message: 'Período inválido (YYYY-MM).' });
        const s = await alcance(req, 'd', 2);
        const { rows } = await pool.query(
            `SELECT d.id, d.empresa_id, d.estado, d.ventas_netas, d.ventas_exentas, d.tasa_ppm AS tasa_declaracion,
                    d.origen->'tasa_ppm'->>'fuente' AS fuente, e.razon_social,
                    f.tasa_ppm AS tasa_ficha, f.tasa_ppm_origen, f.tasa_ppm_desde
               FROM f29_declaracion d
               JOIN empresa e ON e.id = d.empresa_id
               LEFT JOIN empresa_ficha_tributaria f ON f.empresa_id = d.empresa_id
              WHERE d.periodo = $1::date AND d.vigente AND ${s.sql}
                AND d.estado NOT IN ('declarado', 'no_declarar')
              ORDER BY e.razon_social`,
            [fechaPeriodo(periodo), ...s.params]);
        const fin = `${periodo}-31`;
        const clientes = rows.map(r => {
            const rigeFicha = r.tasa_ficha != null && (!r.tasa_ppm_desde || iso(r.tasa_ppm_desde) <= fin);
            const conocida = rigeFicha || r.fuente === FUENTE_MANUAL;
            return {
                id: r.id, empresaId: r.empresa_id, razonSocial: r.razon_social, estado: r.estado,
                ingresos: Math.round(Number(r.ventas_netas) + Number(r.ventas_exentas)) || 0,
                tasa: conocida ? Number(rigeFicha && r.fuente !== FUENTE_MANUAL ? r.tasa_ficha : r.tasa_declaracion) : null,
                fuente: !conocida ? 'sin_dato' : (r.fuente === FUENTE_MANUAL ? 'manual' : 'ficha'),
                tasaFicha: r.tasa_ficha != null ? Number(r.tasa_ficha) : null,
                origenFicha: r.tasa_ppm_origen || null,
                desde: r.tasa_ppm_desde ? iso(r.tasa_ppm_desde).slice(0, 7) : null,
            };
        });
        return res.json({ success: true, clientes, faltan: clientes.filter(c => c.fuente === 'sin_dato').length });
    } catch (error) {
        console.error('❌ [IVA] Error leyendo las tasas de PPM:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudieron leer las tasas de PPM.' });
    }
};

// Guarda varias tasas en la ficha de cada cliente y recalcula su F29 del mes.
// Body: { periodo: 'AAAA-MM', tasas: [{ empresaId, tasa }] }.
// Solo recalcula las que siguen abiertas a cambios (pendiente y datos listos).
// Una «guardada» ya se copió al SII: se informa para que se corrija allá.
/**
 * La tasa de PPM a la ficha tributaria, desde `periodo` en adelante. Si la que
 * había regía «desde» un mes posterior, se borra ese «desde». La usan «Tasas de
 * PPM» / «Usar X % en la ficha» y el robot de la propuesta (la tasa del SII).
 */
const escribirTasaEnFicha = async (db, { empresaId, organizacionId, tasa, usuarioId, periodo }) => {
    // Último día real del mes: «2026-11-31» no existe y Postgres lo rechaza
    // (15-12-2026: «Usar 0,125 % en la ficha» fallaba en todo mes de 30 días).
    const [a, m] = periodo.split('-').map(Number);
    const fin = `${periodo}-${String(new Date(Date.UTC(a, m, 0)).getUTCDate()).padStart(2, '0')}`;
    await db.query(
        `INSERT INTO empresa_ficha_tributaria (empresa_id, organizacion_id, tasa_ppm, tasa_ppm_origen, updated_por)
         VALUES ($1, $2, $3, 'sii', $4)
         ON CONFLICT (empresa_id) DO UPDATE SET
            tasa_ppm = EXCLUDED.tasa_ppm,
            tasa_ppm_origen = COALESCE(empresa_ficha_tributaria.tasa_ppm_origen, 'sii'),
            tasa_ppm_desde = CASE WHEN empresa_ficha_tributaria.tasa_ppm_desde > $5::date
                                  THEN NULL ELSE empresa_ficha_tributaria.tasa_ppm_desde END,
            updated_por = EXCLUDED.updated_por, updated_at = now()`,
        [empresaId, organizacionId, tasa, usuarioId || null, fin]);
};

/**
 * Después de «Iniciar»: si el robot aceptó la ventana del PPM con una tasa del
 * SII, esa tasa queda en la ficha (Felipe, 15-12-2026: «la tasa que me dé el
 * SII, esa se guarda»). Devuelve la tasa guardada o null. Nunca lanza.
 */
export const guardarTasaDelSii = async (d, asistentes, req) => {
    try {
        const rev = (asistentes || []).find(a => a?.revisionPpm)?.revisionPpm;
        const tasa = rev?.ok ? rev.tasaParaFicha : null;
        if (tasa == null || !(tasa >= 0 && tasa <= 50)) return null;
        const periodo = periodoDeFila(d);
        await escribirTasaEnFicha(pool, { empresaId: d.empresa_id, organizacionId: d.organizacion_id, tasa, usuarioId: req.user?.usuarioId, periodo });
        await registrar(req, { modulo: 'iva', accion: 'ficha', entidad: 'empresa', entidadId: d.empresa_id,
            descripcion: `Tasa de PPM ${String(tasa).replace('.', ',')} % tomada del SII (propuesta del F29 de ${nombrePeriodo(periodo)})` });
        return tasa;
    } catch (e) {
        console.error('❌ [IVA] No se pudo guardar la tasa de PPM del SII en la ficha:', e.message);
        return null;
    }
};

export const guardarTasasPpmF29 = async (req, res) => {
    try {
        const periodo = leerPeriodo(req.body?.periodo);
        const lista = Array.isArray(req.body?.tasas) ? req.body.tasas : [];
        if (!periodo) return res.status(400).json({ success: false, message: 'Período inválido (YYYY-MM).' });
        if (!lista.length || lista.length > 300) {
            return res.status(400).json({ success: false, message: 'Indica entre 1 y 300 tasas.' });
        }
        const limpias = [];
        for (const t of lista) {
            const id = String(t?.empresaId || '');
            if (!/^[0-9a-f-]{36}$/i.test(id)) return res.status(400).json({ success: false, message: 'Empresa inválida.' });
            if (t?.tasa === '' || t?.tasa === null || t?.tasa === undefined) continue;
            const tasa = aTasa(t.tasa);
            if (!(tasa >= 0 && tasa <= 50)) {
                return res.status(400).json({ success: false, message: `La tasa de PPM debe estar entre 0 y 50 % (llegó «${t.tasa}»).` });
            }
            limpias.push({ empresaId: id, tasa });
        }
        if (!limpias.length) return res.status(400).json({ success: false, message: 'No llegó ninguna tasa escrita.' });

        const r = { guardadas: 0, recalculadas: 0, yaGuardadasEnSii: [], rechazadas: [] };
        for (const { empresaId, tasa } of limpias) {
            const emp = await empresaPermitida(req, empresaId);
            if (!emp) { r.rechazadas.push(empresaId); continue; }
            const cli = await pool.connect();
            try {
                await cli.query('BEGIN');
                // Si la tasa anterior regía «desde» un mes posterior, se borra el
                // «desde»: la que se escribe ahora es para este mes en adelante.
                await escribirTasaEnFicha(cli, { empresaId, organizacionId: emp.organizacion_id, tasa, usuarioId: req.user?.usuarioId, periodo });
                await cli.query('COMMIT');
                r.guardadas++;
            } catch (e) {
                await cli.query('ROLLBACK').catch(() => {});
                throw e;
            } finally { cli.release(); }

            await registrar(req, { modulo: 'iva', accion: 'ficha', entidad: 'empresa', entidadId: empresaId,
                descripcion: `Tasa de PPM ${String(tasa).replace('.', ',')} % desde el F29 de ${nombrePeriodo(periodo)}` });

            const { rows: [d] } = await pool.query(
                `SELECT * FROM f29_declaracion WHERE empresa_id = $1 AND periodo = $2::date AND vigente`,
                [empresaId, fechaPeriodo(periodo)]);
            if (!d) continue;
            if (d.estado === 'guardado') {
                const { rows: [e] } = await pool.query(`SELECT razon_social FROM empresa WHERE id = $1`, [empresaId]);
                r.yaGuardadasEnSii.push(e?.razon_social || empresaId);
                continue;
            }
            if (!['pendiente', 'datos_listos'].includes(d.estado)) continue;
            // La tasa nueva pisa también una escrita a mano en ESTE mes: es justo
            // lo que se acaba de pedir.
            const calc = await recalcularDeclaracion(d, req, { forzar: ['tasa_ppm'] });
            const c2 = await pool.connect();
            try {
                await c2.query('BEGIN');
                await guardarCalculo(c2, d.id, calc);
                await anotarF29(c2, d.id, req, { tipo: 'recalculo', desde: d.estado, hasta: d.estado,
                    motivo: `Tasa de PPM ${String(tasa).replace('.', ',')} %`,
                    detalle: { total_pagar: calc.calc.total_pagar, tasa_ppm: tasa } });
                await c2.query('COMMIT');
                r.recalculadas++;
            } catch (e) {
                await c2.query('ROLLBACK').catch(() => {});
                throw e;
            } finally { c2.release(); }
        }
        return res.json({ success: true, ...r });
    } catch (error) {
        console.error('❌ [IVA] Error guardando las tasas de PPM:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudieron guardar las tasas de PPM.' });
    }
};

// ---------------------------------------------------------------------------
// INDICADORES (UTM / UF) · son nacionales: se comparten entre organizaciones
// ---------------------------------------------------------------------------
export const leerIndicadores = async (req, res) => {
    try {
        const periodo = leerPeriodo(req.query.periodo);
        if (!periodo) return res.status(400).json({ success: false, message: 'Período inválido (YYYY-MM).' });
        const anterior = sumarMesesPeriodo(periodo, -1);
        const [a, b] = await Promise.all([indicadoresDe(periodo), indicadoresDe(anterior)]);
        return res.json({ success: true, periodo, actual: a, anterior: { periodo: anterior, ...b } });
    } catch (error) {
        console.error('❌ [IVA] Error leyendo indicadores:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudieron leer los indicadores.' });
    }
};

export const guardarIndicadores = async (req, res) => {
    try {
        const periodo = leerPeriodo(req.body?.periodo);
        const utm = aDecimal(req.body?.utm);
        const uf = req.body?.uf !== undefined && req.body?.uf !== '' ? aDecimal(req.body.uf) : null;
        if (!periodo || !(utm > 10000 && utm < 1000000)) {
            return res.status(400).json({ success: false, message: 'Indica el período y una UTM válida (en pesos).' });
        }
        // Si el mes no existe, se crea copiando los demás parámetros del último
        // mes conocido (topes y tasas cambian poco); RRHH los corrige si cambian.
        await pool.query(
            `INSERT INTO rem_parametro_previsional
                (periodo, uf, utm, uta, sueldo_minimo, tope_imponible_afp_uf, tope_imponible_cesantia_uf,
                 tasa_sis, tasa_cesantia_trabajador, tasa_cesantia_empleador_indef, tasa_cesantia_empleador_plazo)
             SELECT $1::date, COALESCE($3::numeric, p.uf), $2::numeric, $2::numeric * 12, p.sueldo_minimo, p.tope_imponible_afp_uf,
                    p.tope_imponible_cesantia_uf, p.tasa_sis, p.tasa_cesantia_trabajador,
                    p.tasa_cesantia_empleador_indef, p.tasa_cesantia_empleador_plazo
               FROM (SELECT * FROM rem_parametro_previsional ORDER BY abs(periodo - $1::date) LIMIT 1) p
             ON CONFLICT (periodo) DO UPDATE SET utm = EXCLUDED.utm, uta = EXCLUDED.uta,
                uf = COALESCE($3::numeric, rem_parametro_previsional.uf)`,
            [fechaPeriodo(periodo), utm, uf]);
        await registrar(req, { modulo: 'iva', accion: 'indicadores', descripcion: `UTM de ${nombrePeriodo(periodo)}: $${utm}` });
        return res.json({ success: true });
    } catch (error) {
        console.error('❌ [IVA] Error guardando indicadores:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudieron guardar los indicadores.' });
    }
};

// ---------------------------------------------------------------------------
// DESDE EL CRM · si alguien cambia el F29 en la ficha del cliente, la
// declaración del mes lo sigue (con el cambio en su historial).
// ---------------------------------------------------------------------------
export const seguirCambioDelCrm = async (req, empresaId, periodo, estadoEmpresa) => {
    try {
        const hasta = ESTADO_F29_DE_EMPRESA[String(estadoEmpresa || '').toUpperCase()];
        if (!hasta || !periodo) return;
        const { rows: [d] } = await pool.query(
            `SELECT * FROM f29_declaracion WHERE empresa_id = $1 AND periodo = $2::date AND vigente`,
            [empresaId, fechaPeriodo(periodo)]);
        if (!d || d.estado === hasta) return;
        await aplicarEstadoF29(d, hasta, req, { origenCambio: 'crm', saltarReglas: true, motivo: 'Cambiado desde la ficha del cliente en el CRM' });
    } catch (e) {
        console.error(`⚠️ [IVA] No se pudo seguir el cambio del CRM: ${e.message}`);
    }
};
