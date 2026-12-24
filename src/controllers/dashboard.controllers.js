import { fechasQueVienen, pendientesDeHoy, soloSusModulos } from '../services/dashboardHoy.js';
import { anotarUso, guardarInicio, leerInicio, usoDelEquipo } from '../services/inicioPersona.js';
import { resumenPdf } from '../services/dashboardPdf.js';
import { alcanceProspectos } from './prospectos.controllers.js';
import { decrypt } from '../utils/crypto.js';
import { metaDelMes } from '../services/cobranza/plan.js';
import { pool } from "../database/db.js";
import { empresaPermitida } from '../utils/scope.js';

// ============================================================================
// PANEL DE INICIO · NÚMEROS DE VERDAD (03-10-2026)
// ----------------------------------------------------------------------------
// Antes devolvía SIEMPRE lo mismo, para cualquier empresa:
//     ingresos $1 · gastos $2 · 3 DTE emitidos · 12 empleados activos
// y la pantalla de inicio lo mostraba como si fuera la empresa elegida. Es el
// mismo problema que se retiró de Renta y del panel contable el 10-09: un número
// inventado en la primera pantalla es peor que un cero. Tampoco revisaba de
// quién era la empresa.
//
// Ahora sale de los libros (mismo criterio que dteConsulta.controllers.js):
//   · la firma (empresa principal) lleva su libro en documentos_emitidos /
//     documentos_recibidos; en sus VENTAS `empresa_id` es el cliente facturado,
//     así que se suman las de los clientes de su organización.
//   · las demás empresas, en documentos_emitidos_empresa / _recibidos_empresa.
// Una nota de crédito (61) resta y una de débito (56) suma. El mes es el de Chile.
// ============================================================================
const SUMA_NETA = `COALESCE(SUM(CASE WHEN d.tipo_dte = 61 THEN -d.monto_total ELSE d.monto_total END), 0)::float8`;
const TIPOS = `d.tipo_dte IN (33, 34, 39, 46, 56, 61)`;
const MES_CHILE = `date_trunc('month', (now() AT TIME ZONE 'America/Santiago')::date)`;

// El mes que se mira: el de hoy, o uno ya cerrado («2026-11», validado antes).
const MES_ESCRITO = /^20\d{2}-(0[1-9]|1[0-2])$/;
const mesSql = (mes) => (mes && MES_ESCRITO.test(mes) ? `'${mes}-01'::date` : MES_CHILE);

// Serie de 12 meses, proveedores, actividad, cobranza y vencimientos (30-11-2026).
// Cada parte por separado: si una falla, el resto del panel igual sale.
const intentar = async (fn, porDefecto) => { try { return await fn(); } catch (e) { console.warn('⚠️ Dashboard:', e.message); return porDefecto; } };

export async function datosExtra({ firma, org, empresaId, tablaVentas, filtroVentas, valVentas, tablaCompras, usuarioId = null, soloLibros = false, mes = null }) {
    const MES = mesSql(mes);
    const DESDE_12 = `(date_trunc('month', (now() AT TIME ZONE 'America/Santiago')::date) - INTERVAL '11 months')`;
    const serie = await intentar(async () => {
        const [v, c] = await Promise.all([
            pool.query(`SELECT to_char(date_trunc('month', d.fecha_emision), 'YYYY-MM') AS mes, ${SUMA_NETA} AS total
                          FROM ${tablaVentas} d WHERE ${filtroVentas} AND ${TIPOS} AND d.fecha_emision >= ${DESDE_12} GROUP BY 1`, [valVentas]),
            pool.query(`SELECT to_char(date_trunc('month', d.fecha_emision), 'YYYY-MM') AS mes, ${SUMA_NETA} AS total
                          FROM ${tablaCompras} d WHERE d.empresa_id = $1::uuid AND ${TIPOS} AND d.fecha_emision >= ${DESDE_12} GROUP BY 1`, [empresaId]),
        ]);
        const ventas = new Map(v.rows.map((r) => [r.mes, Math.round(r.total)]));
        const compras = new Map(c.rows.map((r) => [r.mes, Math.round(r.total)]));
        const hoy = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Santiago' }));
        return Array.from({ length: 12 }, (_, i) => {
            const f = new Date(hoy.getFullYear(), hoy.getMonth() - 11 + i, 1);
            const k = `${f.getFullYear()}-${String(f.getMonth() + 1).padStart(2, '0')}`;
            const ingresos = ventas.get(k) || 0; const gastos = compras.get(k) || 0;
            return { mes: k, ingresos, gastos, resultado: ingresos - gastos };
        });
    }, []);

    const proveedores = await intentar(async () => (await pool.query(
        `SELECT COALESCE(NULLIF(TRIM(d.razon_social_proveedor), ''), 'Sin nombre') AS nombre, ${SUMA_NETA} AS monto, COUNT(*)::int AS documentos
           FROM ${tablaCompras} d
          WHERE d.empresa_id = $1::uuid AND ${TIPOS} AND date_trunc('month', d.fecha_emision) = ${MES}
          GROUP BY 1 HAVING ${SUMA_NETA} > 0 ORDER BY 2 DESC LIMIT 5`, [empresaId])).rows
        .map((r) => ({ nombre: r.nombre, monto: Math.round(r.monto), documentos: r.documentos })), []);

    // La bitácora de la organización (la firma) o lo que toca a esta empresa.
    const actividad = await intentar(async () => (await pool.query(
        `SELECT modulo, accion, descripcion, usuario_nombre, created_at
           FROM bitacora_sistema
          WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid
            AND ($2::boolean OR entidad_id::text = $3::text)
            AND COALESCE(resultado, 'ok') <> 'error'
            -- El historial de cada tarea se lee en la tarea; acá taparía lo demás.
            AND NOT (modulo = 'tareas' AND accion = 'cambio')
            -- Lo que crean las pruebas automáticas (marca «QA-…» o «QA ») no es
            -- actividad del negocio.
            AND COALESCE(descripcion, '') !~ '(^|[^A-Za-z])QA[- ]'
          ORDER BY created_at DESC LIMIT 6`, [org, firma, String(empresaId)])).rows, []);

    // LA COMPARACIÓN JUSTA · 21-12-2026. El 21 de diciembre se comparaba contra
    // noviembre COMPLETO: a mitad de mes todo salía «cayendo». Ahora, contra los
    // mismos días del mes anterior. Un mes ya cerrado sí va contra el mes completo.
    const mismosDias = await intentar(async () => {
        const HASTA = mes ? MES : `(date_trunc('month', ${MES_CHILE} - interval '1 month') + ((now() AT TIME ZONE 'America/Santiago') - date_trunc('month', now() AT TIME ZONE 'America/Santiago')))`;
        const suma = async (tabla, filtro, val) => (await pool.query(
            `SELECT ${SUMA_NETA} AS total FROM ${tabla} d WHERE ${filtro} AND ${TIPOS}
                AND d.fecha_emision >= date_trunc('month', ${MES} - interval '1 month') AND d.fecha_emision < ${HASTA}`, [val])).rows[0].total;
        const [i, g] = await Promise.all([suma(tablaVentas, filtroVentas, valVentas), suma(tablaCompras, 'd.empresa_id = $1::uuid', empresaId)]);
        return { ingresos: Math.round(i), gastos: Math.round(g) };
    }, null);

    if (!firma) return { serie, proveedores, actividad, cobranza: null, vencimientos: null, oficinas: null, mismosDias };

    // La pantalla pide lo de la oficina aparte (GET /dashboard/hoy): acá, solo los libros.
    if (soloLibros) return { serie, proveedores, actividad, mismosDias };
    const { cobranza, vencimientos, oficinas, hoy, meta } = await datosOficina({ org, usuarioId });
    return { serie, proveedores, actividad, cobranza, vencimientos, oficinas, hoy, meta, mismosDias };
}

/**
 * LO DE LA OFICINA · 21-12-2026: cobranza, fechas, oficinas virtuales, lo de hoy,
 * la meta y el banco. No depende de la empresa elegida arriba.
 */
export async function datosOficina({ org, usuarioId = null }) {
    // Cobranza real de la oficina: saldo con IVA y abonos (la misma cuenta del resto).
    const leerCobranza = () => intentar(async () => {
        const { saldoDeCobro } = await import('../lib/montosCobro.js');
        const { rows } = await pool.query(
            `SELECT cm.id, cm.empresa_id, e.razon_social, cm.monto_esperado, cm.monto_facturado, cm.monto_anulado, cm.tipo_dte,
                    cm.estado, to_char(cm.fecha_vencimiento, 'YYYY-MM-DD') AS vence,
                    COALESCE((SELECT SUM(a.monto) FROM cobro_abono a WHERE a.cobro_id = cm.id), 0) AS pagado
               FROM cobro_mensual cm JOIN empresa e ON e.id = cm.empresa_id
              WHERE cm.organizacion_id IS NOT DISTINCT FROM $1::uuid AND cm.estado = 'PENDIENTE_PAGO'
                AND cm.es_prueba IS NOT TRUE AND e.es_principal IS NOT TRUE`, [org]);
        const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
        const en7 = new Date(Date.parse(`${hoy}T12:00:00Z`) + 7 * 864e5).toISOString().slice(0, 10);
        // CUÁNTO DEBERÍA ENTRAR EN 7 DÍAS (22-12-2026): lo que vence, más lo ya
        // vencido que el cliente prometió pagar en esos días. Nunca dos veces.
        const promesas = await intentar(async () => new Map((await pool.query(
            `SELECT DISTINCT ON (COALESCE(cobro_id, empresa_id)) COALESCE(cobro_id, empresa_id) AS id, promesa_monto::float8 AS monto FROM cobro_gestion
              WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid AND tipo = 'promesa' AND promesa_estado = 'pendiente' AND promesa_fecha BETWEEN $2::date AND $3::date
              ORDER BY COALESCE(cobro_id, empresa_id), created_at DESC`, [org, hoy, en7])).rows.map((p) => [p.id, p.monto])), new Map());
        const entra = { monto: 0, facturas: 0, promesas: 0 };
        const prometido = new Map(); // empresa → vencido suyo, para la promesa por todo
        let porCobrar = 0; let vencido = 0;
        const deuda = new Map();
        for (const r of rows) {
            const falta = saldoDeCobro({
                montoEsperado: Number(r.monto_esperado) || 0, montoFacturado: r.monto_facturado == null ? null : Number(r.monto_facturado),
                montoAnulado: Number(r.monto_anulado) || 0, tipoDte: r.tipo_dte, estado: r.estado, montoPagado: Number(r.pagado) || 0,
            }).falta;
            if (falta <= 0) continue;
            porCobrar += falta;
            const d = deuda.get(r.empresa_id) || { empresaId: r.empresa_id, nombre: r.razon_social, monto: 0, vencido: 0, dias: 0 };
            d.monto += falta;
            if (r.vence && r.vence < hoy) {
                vencido += falta; d.vencido += falta;
                d.dias = Math.max(d.dias, Math.round((new Date(`${hoy}T12:00:00`) - new Date(`${r.vence}T12:00:00`)) / 864e5));
                if (promesas.has(r.id)) { entra.monto += Math.min(falta, promesas.get(r.id) || falta); entra.promesas += 1; }
                else if (promesas.has(r.empresa_id)) prometido.set(r.empresa_id, (prometido.get(r.empresa_id) || 0) + falta);
            } else if (r.vence && r.vence <= en7) { entra.monto += falta; entra.facturas += 1; }
            deuda.set(r.empresa_id, d);
        }
        for (const [id, debe] of prometido) { entra.monto += Math.min(debe, promesas.get(id) || debe); entra.promesas += 1; }
        const deudores = [...deuda.values()].filter((d) => d.vencido > 0)
            .sort((a, b) => b.dias - a.dias || b.vencido - a.vencido).slice(0, 3)
            .map((d) => ({ empresaId: d.empresaId, nombre: d.nombre, monto: Math.round(d.vencido), dias: d.dias }));
        return { porCobrar: Math.round(porCobrar), vencido: Math.round(vencido), clientesConDeuda: deuda.size, deudores, en7: { ...entra, monto: Math.round(entra.monto) } };
    }, null);

    // Lo que viene, con conteos reales y ya corrido al día hábil.
    const leerVencimientos = () => intentar(() => fechasQueVienen(org), null);

    // Oficinas virtuales (01-12-2026, tarea «DASHBOARD · Indicador de oficinas
    // virtuales»): la MISMA cuenta que «Oficina virtual → Por renovar», para que
    // el número del inicio y el de esa pantalla no puedan diferir. Cuentan los
    // planes «OFICINA VIRTUAL…» vigentes en el CRM; la fecha sale del contrato
    // o, en los antiguos, se estima por su última factura.
    const leerOficinas = () => intentar(async () => {
        const { vencimientos: vencimientosOv } = await import('../services/ov/contratosEquipo.js');
        const { resumen, lista, diasAviso } = await vencimientosOv(org);
        return {
            total: resumen.total,
            vigentes: lista.filter((x) => x.estado === 'vigente' || x.estado === 'mensual').length,
            porVencer: resumen.porVencer,
            vencidas: resumen.vencidos,
            sinFecha: resumen.sinFecha,
            diasAviso,
        };
    }, null);

    // PARA HOY, la meta y el banco · 21-12-2026 (services/dashboardHoy.js).
    const [cobranza, vencimientos, oficinas, meta] = await Promise.all([
        leerCobranza(), leerVencimientos(), leerOficinas(), intentar(() => metaDelMes(org), null)]);
    const hoy = await intentar(() => pendientesDeHoy({ org, usuarioId, cobranza, oficinas }), null);
    return { cobranza, vencimientos, oficinas, hoy, meta };
}

/** GET /dashboard/hoy · lo de la oficina, recortado a los módulos de la persona. */
export const getOficinaHoy = async (req, res) => {
    try {
        const modulos = req.user?.modulos || null;
        const ve = (m) => !modulos || modulos[`puede_ver_${m}`] !== false;
        const d = await datosOficina({ org: req.user?.organizacionId || null, usuarioId: req.user?.usuarioId || null });
        return res.json({
            success: true,
            // Cada parte puede venir en null (falló): la pantalla lo dice, no pone un cero.
            pendientes: d.hoy ? soloSusModulos(d.hoy.pendientes, modulos) : null,
            banco: ve('facturacion') ? d.hoy?.banco || null : null,
            meta: ve('facturacion') ? d.meta : null,
            cobranza: ve('facturacion') ? d.cobranza : null,
            oficinas: ve('crm') ? d.oficinas : null,
            vencimientos: (d.vencimientos || []).filter((v) => ve(MODULO_FECHA[v.clave])),
        });
    } catch (error) {
        console.error('❌ Dashboard · hoy:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo leer lo de hoy.' });
    }
};
const MODULO_FECHA = { lote: 'facturacion', vencen: 'facturacion', previred: 'rrhh', f29: 'contabilidad', renta: 'operacion_renta', renta_precio: 'operacion_renta' };

/** GET /dashboard/factura?folio=1797 · el buscador del inicio: de quién es, cómo está y en qué mes. */
export const buscarFactura = async (req, res) => {
    const folio = String(req.query.folio || '').trim();
    if (!/^\d{1,10}$/.test(folio)) return res.json({ success: true, facturas: [] });
    try {
        const { rows } = await pool.query(
            `SELECT TRIM(c.folio) AS folio, e.razon_social AS cliente, c.estado, to_char(c.periodo, 'YYYY-MM') AS periodo
               FROM cobro_mensual c JOIN empresa e ON e.id = c.empresa_id
              WHERE c.organizacion_id IS NOT DISTINCT FROM $1::uuid AND TRIM(c.folio) = $2 AND c.es_prueba IS NOT TRUE
              ORDER BY c.periodo DESC LIMIT 5`, [req.user?.organizacionId || null, folio]);
        return res.json({ success: true, facturas: rows });
    } catch (error) {
        console.error('❌ Dashboard · factura:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo buscar la factura.' });
    }
};

const mesDeHoy = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Santiago' }).slice(0, 7);

export const getDashboardData = async (req, res) => {
    let { empresaId } = req.query;
    // Otro mes (22-12-2026): uno ya cerrado. El de hoy, uno futuro o basura = el de hoy.
    const mes = MES_ESCRITO.test(String(req.query.mes || '')) && req.query.mes < mesDeHoy() ? String(req.query.mes) : null;
    const MES = mesSql(mes);
    // «Todas las empresas» (21-12-2026): el panel no pedía nada y mostraba $0 en
    // todo. Son las cifras de la oficina: las de su empresa principal.
    if (empresaId === 'oficina' && req.user?.rol === 'Administrador') {
        const { rows: [p] } = await pool.query('SELECT id FROM empresa WHERE es_principal AND organizacion_id IS NOT DISTINCT FROM $1::uuid ORDER BY created_at LIMIT 1', [req.user?.organizacionId || null]);
        empresaId = p?.id;
    }

    if (!empresaId) {
        return res.status(400).json({
            success: false,
            message: "Contexto insuficiente: Se requiere ID de entidad para extraer métricas."
        });
    }

    try {
        const empresa = await empresaPermitida(req, empresaId);
        if (!empresa) return res.status(404).json({ success: false, message: 'Empresa no encontrada.' });

        const { rows: [e] } = await pool.query('SELECT es_principal, razon_social, rut_encrypted FROM empresa WHERE id = $1', [empresaId]);
        const firma = e?.es_principal === true;
        const org = req.user?.organizacionId || null;

        // Ventas: de qué tabla y con qué filtro. $1 es la empresa o la organización.
        const [tablaVentas, filtroVentas, valVentas] = firma
            ? ['documentos_emitidos', `d.empresa_id IN (SELECT id FROM empresa WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid)`, org]
            : ['documentos_emitidos_empresa', 'd.empresa_id = $1::uuid', empresaId];
        const tablaCompras = firma ? 'documentos_recibidos' : 'documentos_recibidos_empresa';

        const [ventas, compras, anio, trab] = await Promise.all([
            pool.query(
                `SELECT ${SUMA_NETA} AS total, COUNT(*) FILTER (WHERE d.tipo_dte <> 61)::int AS dte
                   FROM ${tablaVentas} d
                  WHERE ${filtroVentas} AND ${TIPOS} AND date_trunc('month', d.fecha_emision) = ${MES}`,
                [valVentas]),
            pool.query(
                `SELECT ${SUMA_NETA} AS total
                   FROM ${tablaCompras} d
                  WHERE d.empresa_id = $1::uuid AND ${TIPOS} AND date_trunc('month', d.fecha_emision) = ${MES}`,
                [empresaId]),
            pool.query(
                `SELECT EXTRACT(MONTH FROM d.fecha_emision)::int AS mes, ${SUMA_NETA} AS total
                   FROM ${tablaVentas} d
                  WHERE ${filtroVentas} AND ${TIPOS}
                    AND date_trunc('year', d.fecha_emision) = date_trunc('year', ${MES_CHILE})
                  GROUP BY 1`,
                [valVentas]),
            pool.query(
                `SELECT COUNT(*)::int AS n FROM rem_trabajador
                  WHERE empresa_id = $1::uuid AND estado_contrato = 'activo'`,
                [empresaId]),
        ]);

        const chartData = Array(12).fill(0);
        for (const r of anio.rows) chartData[r.mes - 1] = Math.round(r.total);

        // ── EL RESTO DEL PANEL, TAMBIÉN DE VERDAD · 30-11-2026 ──────────────────
        // Tarea «DECIDIR · Qué sobra y qué falta en el dashboard». El 23-11 la
        // pantalla volvió a mostrar números INVENTADOS (serie, gastos, actividad,
        // vencimientos, cobranza «Ejemplo»), contra la regla de arriba. Decisión:
        // nada inventado; cada sección sale de aquí o no se muestra.
        const extra = await datosExtra({ firma, org, empresaId, tablaVentas, filtroVentas, valVentas, tablaCompras, usuarioId: req.user?.usuarioId || null, soloLibros: req.enPdf || req.query.parte === 'libros', mes });

        const respuesta = {
            success: true,
            ingresosMes: Math.round(ventas.rows[0].total),
            gastosMes: Math.round(compras.rows[0].total),
            dteEmitidos: ventas.rows[0].dte,
            mes: mes || mesDeHoy(),
            empleadosActivos: trab.rows[0].n,
            chartData,
            ...extra,
            message: "Sincronización de métricas completada."
        };
        if (!req.enPdf) return res.json(respuesta);
        // GET /dashboard/pdf: las mismas cifras, en una hoja.
        const elMes = respuesta.mes;
        const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
        const pdf = await resumenPdf({ nombre: e.razon_social, rut: e.rut_encrypted ? decrypt(e.rut_encrypted) : null, mes: elMes, datos: respuesta, hechoPor: req.user?.nombre || null,
            parcial: elMes === hoy.slice(0, 7) ? `hasta el ${Number(hoy.slice(8))}` : null });
        const archivo = String(e.razon_social).normalize('NFD').replace(/[^\w ]+/g, '').trim().replace(/\s+/g, '-').slice(0, 60);
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="Resumen-${elMes}-${archivo || 'empresa'}.pdf"`);
        return res.send(pdf);
    } catch (error) {
        console.error("❌ Error en Dashboard Controller:", error.message);
        res.status(500).json({
            success: false,
            message: "Fallo en el puente de datos del búnker."
        });
    }
};

/** GET /dashboard/pdf?empresaId=…&mes=2026-11 · el resumen para descargar. */
export const getDashboardPdf = (req, res) => { req.enPdf = true; return getDashboardData(req, res); };

/** GET /dashboard/buscar?q=… · personas de contacto y prospectos, por nombre, correo o teléfono. */
const PLANO = (c) => `translate(lower(${c}), 'áéíóúüñ', 'aeiouun')`;
export const buscarPersonas = async (req, res) => {
    const q = String(req.query.q || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim().slice(0, 80);
    if (q.length < 3) return res.json({ success: true, personas: [] });
    // Cada palabra tiene que aparecer; los comodines que escriba la persona son texto.
    const palabras = q.split(/\s+/).slice(0, 5).map((p) => `%${p.replace(/[\\%_]/g, '\\$&')}%`);
    const digitos = q.replace(/\D/g, ''); const tel = digitos.length >= 6 && !/[a-z]/.test(q) ? `%${digitos.slice(-8)}%` : null;
    try {
        const [w, params] = alcanceProspectos(req, 'p', [palabras, tel]);
        const [contactos, prospectos] = await Promise.all([
            pool.query(
                `SELECT * FROM (
                    SELECT c.nombre, c.rol, c.empresa_id, e.razon_social AS empresa,
                           ${PLANO("concat_ws(' ', c.nombre, c.email)")} AS texto, regexp_replace(COALESCE(c.telefono, ''), '\\D', '', 'g') AS tel
                      FROM empresa_contacto c JOIN empresa e ON e.id = c.empresa_id
                     WHERE c.activo AND e.es_prueba IS NOT TRUE AND e.organizacion_id IS NOT DISTINCT FROM $3::uuid
                    UNION ALL
                    SELECT e.nombre_rep, 'representante', e.id, e.razon_social, ${PLANO('e.nombre_rep')}, ''
                      FROM empresa e WHERE NULLIF(TRIM(e.nombre_rep), '') IS NOT NULL AND e.es_prueba IS NOT TRUE AND e.organizacion_id IS NOT DISTINCT FROM $3::uuid) x
                  WHERE x.texto LIKE ALL($1::text[]) OR ($2::text IS NOT NULL AND x.tel LIKE $2) ORDER BY x.nombre LIMIT 12`,
                [palabras, tel, req.user?.organizacionId || null]),
            pool.query(
                `SELECT p.id, concat_ws(' ', p.nombre, p.segundo_nombre, p.apellidos) AS nombre, p.estado_comercial AS etapa
                   FROM persona p
                  WHERE p.activo AND p.estado = 'prospecto' AND p.es_prueba IS NOT TRUE AND ${w}
                    AND (${PLANO("concat_ws(' ', p.nombre, p.segundo_nombre, p.apellidos)")} LIKE ALL($1::text[])
                         OR EXISTS (SELECT 1 FROM persona_correo pc WHERE pc.persona_id = p.id AND lower(pc.correo) LIKE ALL($1::text[]))
                         OR ($2::text IS NOT NULL AND EXISTS (SELECT 1 FROM persona_telefono pt WHERE pt.persona_id = p.id AND regexp_replace(COALESCE(pt.telefono_norm, ''), '\\D', '', 'g') LIKE $2)))
                  ORDER BY p.nombre LIMIT 5`, params),
        ]);
        // La misma persona puede ser contacto y representante de la misma empresa.
        const vistos = new Set(); const personas = [];
        for (const c of contactos.rows) {
            const k = `${c.empresa_id}|${String(c.nombre).trim().toLowerCase()}`;
            if (vistos.has(k) || personas.length >= 5) continue;
            vistos.add(k); personas.push({ tipo: 'contacto', nombre: String(c.nombre).trim(), rol: c.rol, empresaId: c.empresa_id, empresa: c.empresa });
        }
        return res.json({ success: true, personas: [...personas, ...prospectos.rows.map((p) => ({ tipo: 'prospecto', id: p.id, nombre: p.nombre, etapa: p.etapa }))] });
    } catch (error) {
        console.error('❌ Dashboard · personas:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo buscar a la persona.' });
    }
};

// ── El inicio de cada uno (services/inicioPersona.js) ───────────────────────
const deLaPersona = (que, fn) => async (req, res) => {
    try { return res.json({ success: true, ...await fn(req) }); } catch (error) {
        console.error(`❌ Inicio · ${que}:`, error.message);
        return res.status(500).json({ success: false, message: `No se pudo ${que}.` });
    }
};
export const verPreferencias = deLaPersona('leer tus atajos', (req) => leerInicio(req.user.usuarioId));
export const guardarPreferencias = deLaPersona('guardar tus atajos', async (req) => ({ guardado: await guardarInicio(req.user.usuarioId, req.body) }));
export const contarUso = deLaPersona('anotar el uso', async (req) => ({ anotado: await anotarUso(req.user.usuarioId, req.body?.clave) }));
export const verUsoDelEquipo = deLaPersona('leer el uso', async (req) => ({ uso: await usoDelEquipo(req.user.organizacionId || null) }));
