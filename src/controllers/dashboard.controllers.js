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

// Serie de 12 meses, proveedores, actividad, cobranza y vencimientos (30-11-2026).
// Cada parte por separado: si una falla, el resto del panel igual sale.
const intentar = async (fn, porDefecto) => { try { return await fn(); } catch (e) { console.warn('⚠️ Dashboard:', e.message); return porDefecto; } };

export async function datosExtra({ firma, org, empresaId, tablaVentas, filtroVentas, valVentas, tablaCompras }) {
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
          WHERE d.empresa_id = $1::uuid AND ${TIPOS} AND date_trunc('month', d.fecha_emision) = ${MES_CHILE}
          GROUP BY 1 HAVING ${SUMA_NETA} > 0 ORDER BY 2 DESC LIMIT 5`, [empresaId])).rows
        .map((r) => ({ nombre: r.nombre, monto: Math.round(r.monto), documentos: r.documentos })), []);

    // La bitácora de la organización (la firma) o lo que toca a esta empresa.
    const actividad = await intentar(async () => (await pool.query(
        `SELECT modulo, accion, descripcion, usuario_nombre, created_at
           FROM bitacora_sistema
          WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid
            AND ($2::boolean OR entidad_id::text = $3::text)
            AND COALESCE(resultado, 'ok') <> 'error'
            -- Lo que crean las pruebas automáticas (marca «QA-…» o «QA ») no es
            -- actividad del negocio.
            AND COALESCE(descripcion, '') !~ '(^|[^A-Za-z])QA[- ]'
          ORDER BY created_at DESC LIMIT 6`, [org, firma, String(empresaId)])).rows, []);

    if (!firma) return { serie, proveedores, actividad, cobranza: null, vencimientos: null, oficinas: null };

    // Cobranza real de la oficina: saldo con IVA y abonos (la misma cuenta del resto).
    const cobranza = await intentar(async () => {
        const { saldoDeCobro } = await import('../lib/montosCobro.js');
        const { rows } = await pool.query(
            `SELECT cm.empresa_id, e.razon_social, cm.monto_esperado, cm.monto_facturado, cm.monto_anulado, cm.tipo_dte,
                    cm.estado, to_char(cm.fecha_vencimiento, 'YYYY-MM-DD') AS vence,
                    COALESCE((SELECT SUM(a.monto) FROM cobro_abono a WHERE a.cobro_id = cm.id), 0) AS pagado
               FROM cobro_mensual cm JOIN empresa e ON e.id = cm.empresa_id
              WHERE cm.organizacion_id IS NOT DISTINCT FROM $1::uuid AND cm.estado = 'PENDIENTE_PAGO'
                AND cm.es_prueba IS NOT TRUE AND e.es_principal IS NOT TRUE`, [org]);
        const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
        let porCobrar = 0; let vencido = 0;
        const deuda = new Map();
        for (const r of rows) {
            const falta = saldoDeCobro({
                montoEsperado: Number(r.monto_esperado) || 0, montoFacturado: r.monto_facturado == null ? null : Number(r.monto_facturado),
                montoAnulado: Number(r.monto_anulado) || 0, tipoDte: r.tipo_dte, estado: r.estado, montoPagado: Number(r.pagado) || 0,
            }).falta;
            if (falta <= 0) continue;
            porCobrar += falta;
            const d = deuda.get(r.empresa_id) || { nombre: r.razon_social, monto: 0, vencido: 0, dias: 0 };
            d.monto += falta;
            if (r.vence && r.vence < hoy) {
                vencido += falta; d.vencido += falta;
                d.dias = Math.max(d.dias, Math.round((new Date(`${hoy}T12:00:00`) - new Date(`${r.vence}T12:00:00`)) / 864e5));
            }
            deuda.set(r.empresa_id, d);
        }
        const deudores = [...deuda.values()].filter((d) => d.vencido > 0)
            .sort((a, b) => b.dias - a.dias || b.vencido - a.vencido).slice(0, 3)
            .map((d) => ({ nombre: d.nombre, monto: Math.round(d.vencido), dias: d.dias }));
        return { porCobrar: Math.round(porCobrar), vencido: Math.round(vencido), clientesConDeuda: deuda.size, deudores };
    }, null);

    // Lo que viene, con conteos reales (las fechas las arma la pantalla).
    const vencimientos = await intentar(async () => {
        const [lote, facturas, f29, previred] = await Promise.all([
            pool.query(`SELECT COUNT(*)::int n FROM cobro_mensual WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid
                          AND estado = 'POR_EMITIR' AND periodo = ${MES_CHILE} AND es_prueba IS NOT TRUE`, [org]),
            pool.query(`SELECT COUNT(*)::int n FROM cobro_mensual WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid
                          AND estado = 'PENDIENTE_PAGO' AND es_prueba IS NOT TRUE
                          AND fecha_vencimiento >= (now() AT TIME ZONE 'America/Santiago')::date`, [org]),
            pool.query(`SELECT COUNT(*)::int n FROM empresa WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid
                          AND activo AND upper(COALESCE(estado_f29, '')) = 'PENDIENTE'`, [org]),
            pool.query(`SELECT COUNT(DISTINCT t.empresa_id)::int n FROM rem_trabajador t JOIN empresa e ON e.id = t.empresa_id
                         WHERE e.organizacion_id IS NOT DISTINCT FROM $1::uuid AND t.estado_contrato = 'activo'`, [org]),
        ]);
        return [
            { clave: 'lote', titulo: 'Emitir el lote del mes', dia: 28, detalle: `${lote.rows[0].n} cobro(s) por emitir` },
            { clave: 'vencen', titulo: 'Vencen las facturas del mes', dia: 5, detalle: `${facturas.rows[0].n} factura(s) por cobrar en plazo` },
            { clave: 'previred', titulo: 'Cotizaciones Previred', dia: 13, detalle: `${previred.rows[0].n} empresa(s) con trabajadores` },
            { clave: 'f29', titulo: 'Declaración F29', dia: 20, detalle: `${f29.rows[0].n} empresa(s) pendientes` },
        ];
    }, null);

    // Oficinas virtuales (01-12-2026, tarea «DASHBOARD · Indicador de oficinas
    // virtuales»): la MISMA cuenta que «Oficina virtual → Por renovar», para que
    // el número del inicio y el de esa pantalla no puedan diferir. Cuentan los
    // planes «OFICINA VIRTUAL…» vigentes en el CRM; la fecha sale del contrato
    // o, en los antiguos, se estima por su última factura.
    const oficinas = await intentar(async () => {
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

    return { serie, proveedores, actividad, cobranza, vencimientos, oficinas };
}

export const getDashboardData = async (req, res) => {
    const { empresaId } = req.query;

    if (!empresaId) {
        return res.status(400).json({
            success: false,
            message: "Contexto insuficiente: Se requiere ID de entidad para extraer métricas."
        });
    }

    try {
        const empresa = await empresaPermitida(req, empresaId);
        if (!empresa) return res.status(404).json({ success: false, message: 'Empresa no encontrada.' });

        const { rows: [e] } = await pool.query('SELECT es_principal FROM empresa WHERE id = $1', [empresaId]);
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
                  WHERE ${filtroVentas} AND ${TIPOS} AND date_trunc('month', d.fecha_emision) = ${MES_CHILE}`,
                [valVentas]),
            pool.query(
                `SELECT ${SUMA_NETA} AS total
                   FROM ${tablaCompras} d
                  WHERE d.empresa_id = $1::uuid AND ${TIPOS} AND date_trunc('month', d.fecha_emision) = ${MES_CHILE}`,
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
        const extra = await datosExtra({ firma, org, empresaId, tablaVentas, filtroVentas, valVentas, tablaCompras });

        res.json({
            success: true,
            ingresosMes: Math.round(ventas.rows[0].total),
            gastosMes: Math.round(compras.rows[0].total),
            dteEmitidos: ventas.rows[0].dte,
            empleadosActivos: trab.rows[0].n,
            chartData,
            ...extra,
            message: "Sincronización de métricas completada."
        });
    } catch (error) {
        console.error("❌ Error en Dashboard Controller:", error.message);
        res.status(500).json({
            success: false,
            message: "Fallo en el puente de datos del búnker."
        });
    }
};
