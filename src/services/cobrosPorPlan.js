// ============================================================================
// COBRO POR PLAN CONTRATADO · 28-10-2026
// ----------------------------------------------------------------------------
// «Si a un cliente no se le dio de baja el plan, se le debe facturar igual. Hoy
// se da de baja el cliente completo, pero debería darse de baja el plan que
// tiene contratado» (Felipe, 28-10-2026).
//
// Hasta hoy el Cobro del Mes era UNO por cliente y mes, y la generación no le
// creaba la mensualidad a quien ya tuviera CUALQUIER cobro en el mes. En
// octubre de 2026 eso dejó sin mensualidad, en silencio, a AMIL (dos facturas
// extra a comienzos de mes) y a Inversiones AYE (su oficina virtual anual).
//
// La regla ahora:
//   · cada plan vigente (empresa_plan sin fecha_termino) genera SU cobro cuando
//     le toca según la periodicidad de su plan: GO todos los meses, la oficina
//     virtual una vez al año contando desde su última factura;
//   · una factura puntual (cobro sin plan) no bloquea a ningún plan;
//   · dar de baja un plan deja de cobrarlo desde ya; si era el último plan del
//     cliente, el cliente pasa a «De baja»;
//   · un plan FREE (o en $0) mantiene al cliente activo pero nunca genera cobro.
//
// empresa.plan_id y empresa.precio_mensual siguen existiendo porque los leen el
// CRM y muchos informes: los mantiene `sincronizarFicha` desde empresa_plan.
// ============================================================================
import { SQL_PERIODICIDAD_PLAN } from '../utils/planPeriodico.js';
import { MESES_POR_PERIODICIDAD } from '../lib/periodicidades.js';

// EMPRESA FACTURABLE — el CRM manda (ver la explicación en cobros.controllers.js).
// La tabla empresa se referencia siempre como `e`.
export const SQL_EMPRESA_FACTURABLE = `
    e.es_prueba IS NOT TRUE
    AND e.en_cartera IS NOT FALSE
    AND e.activo IS NOT FALSE
    AND (
        SELECT u.rol::text FROM audita a JOIN usuario u ON a.usuario_id = u.id
        WHERE a.empresa_id = e.id ORDER BY a.fecha_asignacion ASC LIMIT 1
    ) IS DISTINCT FROM 'Cliente'
    AND NOT (
        EXISTS (SELECT 1 FROM empresa_servicio es WHERE es.empresa_id = e.id)
        AND NOT EXISTS (SELECT 1 FROM empresa_servicio es WHERE es.empresa_id = e.id AND es.estado = 'Activo')
    )`;

// El precio de un plan contratado: el pactado, o el de lista. `ep` = empresa_plan, `p` = plan.
export const SQL_PRECIO_PLAN = `COALESCE(ep.precio_pactado, p.precio_base, 0)`;

// Cada cuántos meses se cobra el plan `p` (una sola vez → NULL).
const SQL_MESES = `(CASE ${SQL_PERIODICIDAD_PLAN} ${
    Object.entries(MESES_POR_PERIODICIDAD).map(([k, v]) => `WHEN '${k}' THEN ${v}`).join(' ')
} WHEN 'una_vez' THEN NULL ELSE 1 END)`;

/**
 * ¿Le toca cobro al plan contratado `ep` (con su plan `p`) en el mes `mes`?
 * Un plan de cada N meses se cobra si no tiene ningún cobro (no anulado) en los
 * N−1 meses anteriores; «una sola vez», si nunca se le cobró. Se miran solo los
 * cobros DE ESE PLAN: una factura puntual o de otro plan no cuenta.
 */
export const sqlPlanToca = (mes) => `(
    COALESCE(${SQL_MESES}, 0) = 1
    OR NOT EXISTS (
        SELECT 1 FROM cobro_mensual u
         WHERE u.empresa_plan_id = ep.id
           AND u.estado::text <> 'ANULADA'
           AND u.periodo < ${mes}
           AND (${SQL_MESES} IS NULL OR u.periodo > (${mes} - make_interval(months => ${SQL_MESES})))
    ))`;

/**
 * LOS PLANES A LOS QUE LES FALTA SU COBRO DEL MES. Una sola regla para crearlos
 * (generarCobrosDelMes) y para contarlos (cobrosSinCrear): si fueran dos, la
 * pantalla prometería un número y el botón crearía otro.
 */
const sqlFaltaCobro = (mes) => `
           FROM empresa_plan ep
           JOIN empresa e ON e.id = ep.empresa_id
           JOIN plan p ON p.id = ep.plan_id
          WHERE ($1::uuid IS NULL OR e.organizacion_id = $1)
            AND ($2::uuid[] IS NULL OR e.id = ANY($2::uuid[]))
            AND ${SQL_EMPRESA_FACTURABLE}
            AND ep.fecha_termino IS NULL
            AND ep.fecha_inicio < (${mes} + INTERVAL '1 month')
            -- FREE o en $0: el cliente sigue activo, pero no hay nada que cobrar.
            AND ${SQL_PRECIO_PLAN} > 0
            AND ${sqlPlanToca(mes)}
            -- Ya tiene su cobro de este mes (emitido o no): no se toca.
            AND NOT EXISTS (SELECT 1 FROM cobro_mensual c WHERE c.empresa_plan_id = ep.id AND c.periodo = ${mes})`;

/**
 * Cuántos cobros del mes faltan por crear y cuánto suman (neto). Solo lee.
 * `conFactura`: los que ya tienen otra factura este mes; conviene mirarlos antes
 * de emitir para no cobrar dos veces lo mismo.
 */
export async function cobrosSinCrear(cliente, { organizacionId = null, mes, empresaIds = null }) {
    const { rows: [r] } = await cliente.query(
        `SELECT COUNT(*)::int AS n, COALESCE(SUM(${SQL_PRECIO_PLAN}), 0)::float8 AS monto,
                COUNT(*) FILTER (WHERE EXISTS (
                    SELECT 1 FROM cobro_mensual o WHERE o.empresa_id = e.id AND o.periodo = ${mes}
                       AND o.estado::text NOT IN ('ANULADA', 'POR_EMITIR')))::int AS con_factura
         ${sqlFaltaCobro(mes)}`,
        [organizacionId, empresaIds]);
    return { n: r?.n || 0, monto: r?.monto || 0, conFactura: r?.con_factura || 0 };
}

/**
 * Crea los cobros del mes (uno por plan vigente al que le toque) y depura los
 * por emitir que ya no corresponden. Idempotente.
 * @param {object} cliente  pg client (idealmente en una transacción)
 * @param {object} opciones
 * @param {string|null} opciones.organizacionId
 * @param {string} opciones.mes        expresión SQL de tipo date (día 1 del mes), p. ej. MES_EN_CURSO_SQL
 * @param {string[]|null} [opciones.empresaIds]  acota a esas empresas (las pruebas)
 * @returns {Promise<{generados: number, removidos: number}>}
 */
export async function generarCobrosDelMes(cliente, { organizacionId = null, mes, empresaIds = null }) {
    const ins = await cliente.query(
        `INSERT INTO cobro_mensual
            (organizacion_id, empresa_id, empresa_plan_id, periodo, monto_esperado, estado,
             fecha_vencimiento, servicio_desde, servicio_hasta)
         SELECT e.organizacion_id, e.id, ep.id, ${mes}, ${SQL_PRECIO_PLAN}, 'POR_EMITIR',
                (${mes} + INTERVAL '1 month' + INTERVAL '4 days')::date,
                -- Un plan de varios meses dice en la factura qué período cubre:
                -- «octubre de 2026 a septiembre de 2027».
                CASE WHEN COALESCE(${SQL_MESES}, 1) > 1 THEN ${mes} END,
                CASE WHEN COALESCE(${SQL_MESES}, 1) > 1
                     THEN (${mes} + make_interval(months => ${SQL_MESES} - 1))::date END
         ${sqlFaltaCobro(mes)}
         ON CONFLICT DO NOTHING`,
        [organizacionId, empresaIds]);

    // Lo POR EMITIR del mes que ya no corresponde: el plan se cerró, quedó en
    // $0, o el cliente ya no es facturable. Las facturas emitidas no se tocan.
    const del = await cliente.query(
        `DELETE FROM cobro_mensual cm
          WHERE cm.periodo = ${mes}
            AND cm.estado = 'POR_EMITIR'
            AND (cm.folio IS NULL OR TRIM(cm.folio) = '')
            AND ($1::uuid IS NULL OR cm.organizacion_id = $1)
            AND ($2::uuid[] IS NULL OR cm.empresa_id = ANY($2::uuid[]))
            AND CASE
                WHEN cm.empresa_plan_id IS NOT NULL THEN NOT EXISTS (
                    SELECT 1 FROM empresa_plan ep
                      JOIN empresa e ON e.id = ep.empresa_id
                      JOIN plan p ON p.id = ep.plan_id
                     WHERE ep.id = cm.empresa_plan_id AND ep.fecha_termino IS NULL
                       AND ${SQL_PRECIO_PLAN} > 0 AND ${SQL_EMPRESA_FACTURABLE})
                -- Cobro sin plan (puntual o anterior a esta regla): se va solo si
                -- el cliente dejó de ser facturable, como antes.
                ELSE NOT EXISTS (SELECT 1 FROM empresa e WHERE e.id = cm.empresa_id AND ${SQL_EMPRESA_FACTURABLE})
            END`,
        [organizacionId, empresaIds]);

    return { generados: ins.rowCount, removidos: del.rowCount };
}

/**
 * Deja la ficha de la empresa diciendo lo mismo que sus planes:
 *   empresa.plan_id       → el plan principal vigente;
 *   empresa.precio_mensual → la suma de los planes MENSUALES vigentes (= honorario_neto).
 *                            Si no tiene planes mensuales (solo oficina virtual anual), NULL.
 * No toca `activo`: eso lo deciden las bajas explícitas.
 */
export async function sincronizarFicha(cliente, empresaId) {
    await cliente.query(
        `UPDATE empresa e
            SET plan_id = COALESCE(s.plan_principal, e.plan_id),
                precio_mensual = s.mensual,
                honorario_neto = s.mensual,
                updated_at = now()
           FROM (
                SELECT (SELECT ep.plan_id FROM empresa_plan ep
                         WHERE ep.empresa_id = $1 AND ep.fecha_termino IS NULL
                         ORDER BY ep.principal DESC, ep.created_at LIMIT 1) AS plan_principal,
                       (SELECT SUM(${SQL_PRECIO_PLAN}) FROM empresa_plan ep JOIN plan p ON p.id = ep.plan_id
                         WHERE ep.empresa_id = $1 AND ep.fecha_termino IS NULL
                           AND ${SQL_PERIODICIDAD_PLAN} = 'mensual') AS mensual,
                       (SELECT COUNT(*) FROM empresa_plan ep WHERE ep.empresa_id = $1 AND ep.fecha_termino IS NULL) AS vigentes
           ) s
          WHERE e.id = $1 AND s.vigentes > 0`,
        [empresaId]);
}

/** Planes vigentes de una empresa, con lo que necesita la pantalla. */
export async function planesVigentes(cliente, empresaId) {
    const { rows } = await cliente.query(
        `SELECT ep.id, ep.plan_id AS "planId", p.nombre, ep.principal, ep.fecha_inicio AS "fechaInicio",
                ${SQL_PRECIO_PLAN}::numeric AS precio, ${SQL_PERIODICIDAD_PLAN} AS periodicidad
           FROM empresa_plan ep JOIN plan p ON p.id = ep.plan_id
          WHERE ep.empresa_id = $1 AND ep.fecha_termino IS NULL
          ORDER BY ep.principal DESC, p.nombre`, [empresaId]);
    return rows;
}

// El cobro POR EMITIR del mes en curso (sin folio) de un plan: al darlo de baja
// se va con él. Las facturas ya emitidas siguen su curso.
const borrarPorEmitirDelMes = (cliente, condicion, valores) => cliente.query(
    `DELETE FROM cobro_mensual
      WHERE ${condicion}
        AND periodo = date_trunc('month', (now() AT TIME ZONE 'America/Santiago')::date)::date
        AND estado = 'POR_EMITIR' AND (folio IS NULL OR TRIM(folio) = '')
      RETURNING id, monto_esperado`, valores);

/**
 * Da de baja UN plan contratado. Si era el último plan vigente del cliente, el
 * cliente pasa a «De baja».
 * @returns {{ plan, empresaId, razonSocial, cobrosBorrados, clienteDeBaja }}
 */
export async function darDeBajaPlan(cliente, { empresaPlanId, organizacionId = null }) {
    const { rows: [ep] } = await cliente.query(
        `SELECT ep.id, ep.empresa_id, p.nombre AS plan, e.razon_social, ep.principal
           FROM empresa_plan ep JOIN plan p ON p.id = ep.plan_id JOIN empresa e ON e.id = ep.empresa_id
          WHERE ep.id = $1 AND ep.fecha_termino IS NULL
            AND e.organizacion_id IS NOT DISTINCT FROM $2::uuid
          FOR UPDATE OF ep`, [empresaPlanId, organizacionId]);
    if (!ep) return null;
    await cliente.query(
        `UPDATE empresa_plan SET fecha_termino = GREATEST(fecha_inicio, (now() AT TIME ZONE 'America/Santiago')::date),
                principal = false, updated_at = now() WHERE id = $1`, [ep.id]);
    const borrados = await borrarPorEmitirDelMes(cliente, 'empresa_plan_id = $1', [ep.id]);
    // Si era el principal y quedan otros, el más antiguo pasa a principal.
    if (ep.principal) {
        await cliente.query(
            `UPDATE empresa_plan SET principal = true, updated_at = now()
              WHERE id = (SELECT id FROM empresa_plan WHERE empresa_id = $1 AND fecha_termino IS NULL
                           ORDER BY created_at LIMIT 1)`, [ep.empresa_id]);
    }
    const { rows: [{ quedan }] } = await cliente.query(
        `SELECT COUNT(*)::int AS quedan FROM empresa_plan WHERE empresa_id = $1 AND fecha_termino IS NULL`, [ep.empresa_id]);
    if (quedan === 0) {
        await cliente.query(`UPDATE empresa SET activo = false, updated_at = now() WHERE id = $1`, [ep.empresa_id]);
    } else {
        await sincronizarFicha(cliente, ep.empresa_id);
    }
    return {
        plan: ep.plan, empresaId: ep.empresa_id, razonSocial: ep.razon_social,
        cobrosBorrados: borrados.rows.map(r => ({ id: r.id, monto: Number(r.monto_esperado) })),
        clienteDeBaja: quedan === 0,
    };
}

/**
 * Agrega un plan contratado (se SUMA a los que tiene). Si el cliente estaba de
 * baja, vuelve a Activos. Si no tenía otro plan vigente, este queda de principal.
 */
export async function agregarPlan(cliente, { empresaId, planId, precioPactado = null, organizacionId = null }) {
    const { rows: [pl] } = await cliente.query(
        `SELECT id, nombre FROM plan WHERE id = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid`, [planId, organizacionId]);
    if (!pl) return { error: 'Ese plan no existe en tu catálogo.' };
    const { rows: [e] } = await cliente.query(
        `SELECT id, razon_social, activo FROM empresa WHERE id = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid FOR UPDATE`,
        [empresaId, organizacionId]);
    if (!e) return { error: 'Empresa no encontrada.', status: 404 };
    const { rows: ya } = await cliente.query(
        `SELECT 1 FROM empresa_plan WHERE empresa_id = $1 AND plan_id = $2 AND fecha_termino IS NULL`, [empresaId, planId]);
    if (ya.length) return { error: `${e.razon_social} ya tiene contratado ${pl.nombre}.` };
    const { rows: [{ hay }] } = await cliente.query(
        `SELECT COUNT(*)::int AS hay FROM empresa_plan WHERE empresa_id = $1 AND fecha_termino IS NULL`, [empresaId]);
    const precio = precioPactado === null || precioPactado === undefined || String(precioPactado).trim() === ''
        ? null : Math.round(Number(precioPactado));
    if (precio !== null && !(precio >= 0)) return { error: 'El precio tiene que ser un número mayor o igual a cero.' };
    const { rows: [nuevo] } = await cliente.query(
        `INSERT INTO empresa_plan (empresa_id, plan_id, precio_pactado, principal, fecha_inicio)
         VALUES ($1, $2, $3, $4, date_trunc('month', (now() AT TIME ZONE 'America/Santiago')::date)::date)
         RETURNING id`, [empresaId, planId, precio, hay === 0]);
    if (e.activo === false) await cliente.query(`UPDATE empresa SET activo = true, updated_at = now() WHERE id = $1`, [empresaId]);
    await sincronizarFicha(cliente, empresaId);
    return { id: nuevo.id, plan: pl.nombre, razonSocial: e.razon_social, reactivado: e.activo === false };
}

/** Cambia el precio pactado de un plan contratado y el cobro por emitir del mes que venía de ese precio. */
export async function cambiarPrecioPlan(cliente, { empresaPlanId, precio, organizacionId = null }) {
    const valor = precio === null || precio === undefined || String(precio).trim() === '' ? null : Math.round(Number(precio));
    if (valor !== null && !(valor >= 0)) return { error: 'El precio tiene que ser un número mayor o igual a cero.' };
    const { rows: [ep] } = await cliente.query(
        `SELECT ep.id, ep.empresa_id, ${SQL_PRECIO_PLAN} AS antes, p.precio_base, p.nombre AS plan, e.razon_social
           FROM empresa_plan ep JOIN plan p ON p.id = ep.plan_id JOIN empresa e ON e.id = ep.empresa_id
          WHERE ep.id = $1 AND ep.fecha_termino IS NULL AND e.organizacion_id IS NOT DISTINCT FROM $2::uuid
          FOR UPDATE OF ep`, [empresaPlanId, organizacionId]);
    if (!ep) return { error: 'Ese plan no está vigente.', status: 404 };
    await cliente.query(`UPDATE empresa_plan SET precio_pactado = $2, updated_at = now() WHERE id = $1`, [ep.id, valor]);
    const nuevo = valor ?? Number(ep.precio_base) ?? 0;
    // Igual que al cambiar el honorario: solo si el monto venía del precio anterior.
    await cliente.query(
        `UPDATE cobro_mensual SET monto_esperado = $2, updated_at = now()
          WHERE empresa_plan_id = $1 AND estado = 'POR_EMITIR' AND (folio IS NULL OR TRIM(folio) = '')
            AND periodo = date_trunc('month', (now() AT TIME ZONE 'America/Santiago')::date)::date
            AND ROUND(monto_esperado) = ROUND($3::numeric)`, [ep.id, nuevo, ep.antes]);
    await sincronizarFicha(cliente, ep.empresa_id);
    return { plan: ep.plan, razonSocial: ep.razon_social, empresaId: ep.empresa_id, antes: Number(ep.antes), ahora: nuevo };
}

/** Dar de baja al cliente completo = cerrar todos sus planes (y sus cobros por emitir del mes). */
export async function cerrarPlanesDeEmpresa(cliente, empresaId) {
    await cliente.query(
        `UPDATE empresa_plan SET fecha_termino = GREATEST(fecha_inicio, (now() AT TIME ZONE 'America/Santiago')::date),
                updated_at = now()
          WHERE empresa_id = $1 AND fecha_termino IS NULL`, [empresaId]);
    const borrados = await borrarPorEmitirDelMes(cliente, 'empresa_id = $1', [empresaId]);
    return borrados.rowCount;
}

/**
 * Reactivar un cliente sin planes vigentes: vuelve con el plan de su ficha y el
 * precio que tenía. Si ya tiene planes vigentes, no hace nada.
 */
export async function reabrirPlanPrincipal(cliente, empresaId) {
    const { rows } = await cliente.query(
        `INSERT INTO empresa_plan (empresa_id, plan_id, precio_pactado, principal, fecha_inicio)
         SELECT e.id, e.plan_id, e.precio_mensual, true,
                date_trunc('month', (now() AT TIME ZONE 'America/Santiago')::date)::date
           FROM empresa e
          WHERE e.id = $1 AND e.plan_id IS NOT NULL
            AND NOT EXISTS (SELECT 1 FROM empresa_plan ep WHERE ep.empresa_id = e.id AND ep.fecha_termino IS NULL)
         RETURNING id`, [empresaId]);
    return rows.length > 0;
}

/**
 * El plan principal pasa a ser `planId` (cambio de plan desde la ficha). Si el
 * cliente ya tenía ese plan como adicional, ese pasa a principal; si no, el
 * principal actual cambia de plan conservando su precio pactado.
 * Devuelve el empresa_plan principal resultante.
 */
export async function cambiarPlanPrincipal(cliente, { empresaId, planId }) {
    const { rows: [yaLoTiene] } = await cliente.query(
        `SELECT id FROM empresa_plan WHERE empresa_id = $1 AND plan_id = $2 AND fecha_termino IS NULL`, [empresaId, planId]);
    if (yaLoTiene) {
        await cliente.query(`UPDATE empresa_plan SET principal = false, updated_at = now() WHERE empresa_id = $1 AND principal AND fecha_termino IS NULL AND id <> $2`, [empresaId, yaLoTiene.id]);
        await cliente.query(`UPDATE empresa_plan SET principal = true, updated_at = now() WHERE id = $1`, [yaLoTiene.id]);
        return yaLoTiene.id;
    }
    // El precio pactado se conserva si fue negociado. Si venía del plan —vacío,
    // en $0 o igual al precio de lista del plan anterior— pasa a seguir al plan
    // nuevo: es la misma regla que el cobro del mes usa desde el caso CASTINOX.
    const { rows: [principal] } = await cliente.query(
        `UPDATE empresa_plan ep
            SET precio_pactado = CASE
                    WHEN ep.precio_pactado IS NULL OR ep.precio_pactado = 0
                      OR ep.precio_pactado = (SELECT pa.precio_base FROM plan pa WHERE pa.id = ep.plan_id)
                    THEN NULL ELSE ep.precio_pactado END,
                plan_id = $2, updated_at = now()
          WHERE ep.id = (SELECT id FROM empresa_plan WHERE empresa_id = $1 AND fecha_termino IS NULL
                          ORDER BY principal DESC, created_at LIMIT 1)
         RETURNING ep.id`, [empresaId, planId]);
    if (principal) return principal.id;
    // No tenía ningún plan vigente: el nuevo nace con el honorario de la ficha.
    const { rows: [nuevo] } = await cliente.query(
        `INSERT INTO empresa_plan (empresa_id, plan_id, precio_pactado, principal, fecha_inicio)
         SELECT $1, $2, e.precio_mensual, true, date_trunc('month', (now() AT TIME ZONE 'America/Santiago')::date)::date
           FROM empresa e WHERE e.id = $1
         RETURNING id`, [empresaId, planId]);
    return nuevo?.id || null;
}
