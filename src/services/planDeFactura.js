// EL PLAN DE LA FACTURA MANUAL QUEDA EN LA FICHA · 23-10-2026
// Ver src/lib/planDeFactura.js (qué hacer) y qa/casos/plan-de-factura.test.mjs.
//
// La ficha tiene tres lugares que deben decir lo mismo:
//   · empresa.plan_id          → el plan PRINCIPAL (lo leen el Cobro del Mes,
//                                 la facturación y el detalle del folio);
//   · empresa_plan              → todos los planes vigentes (uno principal), con
//                                 su precio pactado y desde/hasta cuándo;
//   · empresa.precio_mensual    → el honorario del mes = la suma de los planes
//     (= honorario_neto)           MENSUALES. Los anuales (Oficina Virtual) no
//                                 suman: se cobran cuando les toca (planPeriodico).
// Y cada cambio deja una línea en empresa_plan_historial.
import { pool } from '../database/db.js';
import { decidirPlan, primerDia, mesSiguiente, esPlanVacio } from '../lib/planDeFactura.js';

export class ErrorPlan extends Error {
  constructor(mensaje, status = 400, extra = {}) { super(mensaje); this.status = status; this.extra = extra; }
}

/** Los planes vigentes de una empresa, como los manda el CRM. */
export async function planesDeEmpresa(empresaId, cliente = pool) {
  if (!empresaId) return [];
  const { rows } = await cliente.query(
    `SELECT ep.plan_id AS "planId", pl.nombre, ep.precio_pactado AS "precioPactado", ep.principal,
            pl.precio_base AS "precioBase", COALESCE(to_jsonb(pl)->>'periodicidad', 'mensual') AS periodicidad
       FROM empresa_plan ep JOIN plan pl ON pl.id = ep.plan_id
      WHERE ep.empresa_id = $1::uuid AND ep.fecha_termino IS NULL
      ORDER BY ep.principal DESC, pl.nombre`, [empresaId]);
  // Empresas viejas con plan_id y sin fila en empresa_plan: el plan_id cuenta.
  if (!rows.length) {
    const { rows: [e] } = await cliente.query(
      `SELECT e.plan_id AS "planId", pl.nombre, pl.precio_base AS "precioBase",
              COALESCE(to_jsonb(pl)->>'periodicidad', 'mensual') AS periodicidad
         FROM empresa e JOIN plan pl ON pl.id = e.plan_id WHERE e.id = $1::uuid`, [empresaId]);
    if (e) return [{ ...e, precioPactado: null, principal: true, soloEnFicha: true }];
  }
  return rows;
}

const mensual = (p) => (p?.periodicidad || 'mensual') === 'mensual';
const precioDe = (p) => Number(p.precioPactado ?? p.precioBase ?? 0) || 0;

/**
 * Valida ANTES de emitir (no se abre el SII si la decisión no está clara).
 * Para una empresa nueva (EXTERNO) basta con el plan: se asigna.
 */
export async function validarPlanAntesDeEmitir({ organizacionId, empresaId, planId, accion, concepto }, cliente = pool) {
  if (planId) {
    const { rows: [pl] } = await cliente.query(
      `SELECT id FROM plan WHERE id = $1::uuid AND organizacion_id IS NOT DISTINCT FROM $2::uuid`, [planId, organizacionId || null]);
    if (!pl) throw new ErrorPlan('Ese plan no existe en tu catálogo.');
  }
  const actuales = /^[0-9a-f-]{36}$/i.test(String(empresaId || '')) ? await planesDeEmpresa(empresaId, cliente) : [];
  const d = decidirPlan({ planesActuales: actuales, planId, accion, concepto });
  if (!d.ok) throw new ErrorPlan(d.error, 400, { pregunta: !!d.pregunta });
  return d;
}

/**
 * Deja el plan en la ficha DESPUÉS de emitir. Corre en su propia transacción:
 * la factura ya existe en el SII, así que si esto falla se avisa y no se
 * deshace nada (la pantalla lo muestra para arreglarlo en la ficha).
 * @returns {{ accion, plan, aviso }}
 */
// LA FACTURA QUEDA LIGADA A SU PLAN · 28-10-2026
// Con el cobro por plan (services/cobrosPorPlan.js), un plan anual sabe que ya
// se cobró porque tiene un cobro suyo. Una oficina virtual facturada a mano
// sin esta liga quedaba «sin cobrar» y la generación del mes siguiente la
// volvía a facturar. Solo se liga un cobro sin plan: nunca se le cambia el
// plan a uno que ya lo tenía.
async function ligarFolioAlPlan(c, { empresaId, planId, folio }) {
  if (!folio) return;
  await c.query(
    `UPDATE cobro_mensual cm SET empresa_plan_id = ep.id
       FROM empresa_plan ep
      WHERE ep.empresa_id = $1 AND ep.plan_id = $2 AND ep.fecha_termino IS NULL
        AND cm.empresa_id = $1 AND TRIM(cm.folio) = $3 AND cm.empresa_plan_id IS NULL`,
    [empresaId, planId, String(folio).trim()]);
}

export async function aplicarPlanDeFactura({
  organizacionId, empresaId, planId, accion, precio, periodoServicio, folio = null, usuario = null,
}) {
  if (planId && accion === 'ya_tiene') {
    await ligarFolioAlPlan(pool, { empresaId, planId, folio }).catch((e) => console.error('⚠️ No se pudo ligar la factura a su plan:', e.message));
    return { accion, plan: null, aviso: null };
  }
  if (!planId || ['puntual', 'libre'].includes(accion)) return { accion, plan: null, aviso: null };
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const { rows: [emp] } = await c.query(
      `SELECT e.id, e.razon_social, e.plan_id, e.precio_mensual, pl.nombre AS plan_nombre
         FROM empresa e LEFT JOIN plan pl ON pl.id = e.plan_id
        WHERE e.id = $1::uuid AND e.organizacion_id IS NOT DISTINCT FROM $2::uuid FOR UPDATE OF e`, [empresaId, organizacionId || null]);
    if (!emp) throw new ErrorPlan('No se encontró la empresa para dejarle el plan.', 404);
    const { rows: [plan] } = await c.query(
      `SELECT id, nombre, precio_base, COALESCE(to_jsonb(pl)->>'periodicidad', 'mensual') AS periodicidad
         FROM plan pl WHERE id = $1::uuid AND organizacion_id IS NOT DISTINCT FROM $2::uuid`, [planId, organizacionId || null]);
    if (!plan) throw new ErrorPlan('Ese plan no existe en tu catálogo.');

    let actuales = await planesDeEmpresa(emp.id, c);
    // Se vuelve a decidir con lo que hay AHORA (otra persona pudo cambiar la ficha).
    const d = decidirPlan({ planesActuales: actuales, planId, accion });
    if (!d.ok) throw new ErrorPlan(d.error);
    if (['ya_tiene', 'puntual', 'libre'].includes(d.accion)) {
      if (d.accion === 'ya_tiene') await ligarFolioAlPlan(c, { empresaId: emp.id, planId: plan.id, folio });
      await c.query('COMMIT');
      return { accion: d.accion, plan: plan.nombre, aviso: null };
    }

    // Empresa vieja con plan_id y sin filas en empresa_plan: se deja la fila de
    // su plan antes de sumar o reemplazar, o el CRM mostraría solo el nuevo.
    if (actuales[0]?.soloEnFicha) {
      await c.query(
        `INSERT INTO empresa_plan (empresa_id, plan_id, precio_pactado, principal) VALUES ($1, $2, NULL, true)`,
        [emp.id, actuales[0].planId]);
      actuales = await planesDeEmpresa(emp.id, c);
    }

    const precioPlan = Math.round(Number(precio) || 0) || Number(plan.precio_base) || 0;
    let desde = primerDia(periodoServicio) || new Date().toLocaleDateString('en-CA', { timeZone: 'America/Santiago' }).slice(0, 8) + '01';
    let aviso = null;

    // Si el mes del servicio ya tenía su cobro emitido con OTRA factura, un
    // cambio de plan rige desde el mes siguiente (ese mes ya se cobró).
    if (d.accion === 'cambiar' && periodoServicio) {
      const { rows: [ya] } = await c.query(
        `SELECT TRIM(folio) AS folio FROM cobro_mensual
          WHERE empresa_id = $1 AND periodo = $2::date AND estado NOT IN ('POR_EMITIR', 'ANULADA')
            AND folio IS NOT NULL AND TRIM(folio) IS DISTINCT FROM $3 LIMIT 1`, [emp.id, desde, folio ? String(folio).trim() : null]);
      if (ya) {
        desde = primerDia(mesSiguiente(periodoServicio));
        aviso = `El mes del servicio ya se facturó (folio ${ya.folio}): el cambio de plan rige desde ${desde.slice(5, 7)}-${desde.slice(0, 4)}.`;
      }
    }

    const historial = (anterior, motivo) => c.query(
      `INSERT INTO empresa_plan_historial
          (empresa_id, plan_anterior_id, plan_nuevo_id, plan_anterior_nombre, plan_nuevo_nombre, usuario_id, usuario_nombre, motivo)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [emp.id, anterior?.planId || null, plan.id, anterior?.nombre || null, plan.nombre,
       usuario?.usuarioId || usuario?.id || null, usuario?.nombre || null, motivo]);
    const otrosMensuales = (excluir) => actuales
      .filter((p) => p.planId !== excluir && !p.soloEnFicha && !esPlanVacio(p.nombre) && mensual(p))
      .reduce((s, p) => s + precioDe(p), 0);
    const factura = folio ? ` (factura N° ${folio})` : '';

    if (d.accion === 'asignar') {
      // No tenía plan, o solo FREE: este pasa a ser el principal.
      const free = actuales.find((p) => esPlanVacio(p.nombre) && !p.soloEnFicha);
      if (free) await c.query(`UPDATE empresa_plan SET fecha_termino = GREATEST(fecha_inicio, $2::date - 1), principal = false, updated_at = now() WHERE empresa_id = $1 AND plan_id = $3 AND fecha_termino IS NULL`, [emp.id, desde, free.planId]);
      await c.query(`UPDATE empresa_plan SET principal = false, updated_at = now() WHERE empresa_id = $1 AND principal AND fecha_termino IS NULL`, [emp.id]);
      await c.query(
        `INSERT INTO empresa_plan (empresa_id, plan_id, precio_pactado, principal, fecha_inicio) VALUES ($1, $2, $3, true, $4::date)`,
        [emp.id, plan.id, precioPlan, desde]);
      const honorario = mensual(plan) ? precioPlan + otrosMensuales(plan.id) : (otrosMensuales(plan.id) || null);
      await c.query(
        `UPDATE empresa SET plan_id = $2, precio_mensual = $3, honorario_neto = $3, fecha_cambio_plan = now(), updated_at = now() WHERE id = $1`,
        [emp.id, plan.id, honorario]);
      await historial(free || (emp.plan_id ? { planId: emp.plan_id, nombre: emp.plan_nombre } : null), `Asignado al emitir una factura manual${factura}`);
    } else if (d.accion === 'adicional') {
      await c.query(
        `INSERT INTO empresa_plan (empresa_id, plan_id, precio_pactado, principal, fecha_inicio) VALUES ($1, $2, $3, false, $4::date)`,
        [emp.id, plan.id, precioPlan, desde]);
      if (mensual(plan)) {
        // El honorario del mes suma el plan nuevo. Si no había honorario propio,
        // se parte de lo que se cobraba (el precio de su plan principal).
        const base = emp.precio_mensual !== null ? Number(emp.precio_mensual) : otrosMensuales(plan.id);
        await c.query(`UPDATE empresa SET precio_mensual = $2, honorario_neto = $2, updated_at = now() WHERE id = $1`, [emp.id, base + precioPlan]);
      }
      const principal = actuales.find((p) => p.principal) || actuales[0];
      await historial(principal, `Servicio adicional al emitir una factura manual${factura}: se suma a ${principal?.nombre || 'su plan'}`);
    } else if (d.accion === 'cambiar') {
      const anterior = actuales.find((p) => p.principal) || actuales[0];
      if (anterior && !anterior.soloEnFicha) {
        await c.query(
          `UPDATE empresa_plan SET fecha_termino = GREATEST(fecha_inicio, $3::date - 1), principal = false, updated_at = now()
            WHERE empresa_id = $1 AND plan_id = $2 AND fecha_termino IS NULL`, [emp.id, anterior.planId, desde]);
      }
      await c.query(
        `INSERT INTO empresa_plan (empresa_id, plan_id, precio_pactado, principal, fecha_inicio) VALUES ($1, $2, $3, true, $4::date)`,
        [emp.id, plan.id, precioPlan, desde]);
      const resto = otrosMensuales(anterior?.planId);
      const honorario = mensual(plan) ? precioPlan + resto : (resto || null);
      await c.query(
        `UPDATE empresa SET plan_id = $2, precio_mensual = $3, honorario_neto = $3, fecha_cambio_plan = now(), updated_at = now() WHERE id = $1`,
        [emp.id, plan.id, honorario]);
      await historial(anterior, `Cambio de plan al emitir una factura manual${factura}, desde ${desde.slice(5, 7)}-${desde.slice(0, 4)}`);
    }
    await ligarFolioAlPlan(c, { empresaId: emp.id, planId: plan.id, folio });
    await c.query('COMMIT');
    return { accion: d.accion, plan: plan.nombre, aviso };
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

/** Después de que el robot creó una empresa nueva (EXTERNO): la busca por RUT. */
export async function empresaPorRut(organizacionId, rutHash, cliente = pool) {
  const { rows: [e] } = await cliente.query(
    `SELECT id FROM empresa WHERE rut_hash = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid AND es_prueba IS NOT TRUE LIMIT 1`,
    [rutHash, organizacionId || null]);
  return e?.id || null;
}
