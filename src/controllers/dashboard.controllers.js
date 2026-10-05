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

        res.json({
            success: true,
            ingresosMes: Math.round(ventas.rows[0].total),
            gastosMes: Math.round(compras.rows[0].total),
            dteEmitidos: ventas.rows[0].dte,
            empleadosActivos: trab.rows[0].n,
            chartData,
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
