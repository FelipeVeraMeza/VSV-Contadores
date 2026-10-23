// EMPRESAS FACTURADAS «SIN PLAN ASIGNADO» · 23-10-2026
// ----------------------------------------------------------------------------
// Las facturas manuales a un RUT nuevo creaban la empresa SIN plan (el robot
// la crea con lo mínimo): el folio 1614 de TRANSPORTE MOISES PEREZ decía «sin
// plan asignado». Desde el 23-10 la factura manual elige el plan del catálogo;
// esto arregla las que ya quedaron así.
//
// Regla «sin duda»: el neto de su última factura (no anulada) es el precio de
// lista de UN SOLO plan del catálogo. Si calza con ninguno o con varios, se
// lista para que Felipe decida y NO se toca.
//
//   node src/DatabaseThings/backfill_planes_sin_plan.mjs            → solo muestra
//   node src/DatabaseThings/backfill_planes_sin_plan.mjs --aplicar  → asigna los «sin duda»
//
// Asignar usa la misma regla que la factura manual (services/planDeFactura.js):
// queda el plan principal, su fila en empresa_plan y la línea en el historial.
import 'dotenv/config';
import { pool } from '../database/db.js';

const aplicar = process.argv.includes('--aplicar');

const { rows: empresas } = await pool.query(`
  SELECT e.id, e.razon_social, e.organizacion_id, p.nombre AS plan_actual,
         u.monto, u.folio, to_char(u.periodo, 'YYYY-MM') AS periodo
    FROM empresa e
    LEFT JOIN plan p ON p.id = e.plan_id
    JOIN LATERAL (
      SELECT COALESCE(cm.monto_facturado, cm.monto_esperado) AS monto, TRIM(cm.folio) AS folio, cm.periodo
        FROM cobro_mensual cm
       WHERE cm.empresa_id = e.id AND cm.folio IS NOT NULL AND cm.estado <> 'ANULADA'
       ORDER BY cm.periodo DESC, cm.created_at DESC LIMIT 1) u ON true
   WHERE e.activo IS NOT FALSE
     AND COALESCE((to_jsonb(e)->>'es_prueba')::boolean, false) = false
     AND (e.plan_id IS NULL OR upper(p.nombre) = 'FREE')
     AND NOT EXISTS (SELECT 1 FROM empresa_plan ep JOIN plan x ON x.id = ep.plan_id
                      WHERE ep.empresa_id = e.id AND ep.fecha_termino IS NULL AND upper(x.nombre) <> 'FREE')
   ORDER BY e.razon_social`);

const planesPorOrg = new Map();
const planesDe = async (org) => {
  if (!planesPorOrg.has(org)) {
    const { rows } = await pool.query(`SELECT id, nombre, precio_base FROM plan WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid`, [org]);
    planesPorOrg.set(org, rows);
  }
  return planesPorOrg.get(org);
};

const seguros = []; const dudosos = [];
for (const e of empresas) {
  const calzan = (await planesDe(e.organizacion_id))
    .filter((p) => Math.round(Number(p.precio_base)) === Math.round(Number(e.monto)) && Number(p.precio_base) > 0);
  if (calzan.length === 1) seguros.push({ ...e, plan: calzan[0] });
  else dudosos.push({ ...e, opciones: calzan.map((p) => p.nombre) });
}

console.log(`\nSin plan con factura: ${empresas.length}`);
console.log(`\n· Sin duda (${seguros.length}):`);
for (const e of seguros) console.log(`  ${e.razon_social} · folio ${e.folio} (${e.periodo}) · $${Math.round(e.monto).toLocaleString('es-CL')} → ${e.plan.nombre}`);
console.log(`\n· Para decidir (${dudosos.length}):`);
for (const e of dudosos) console.log(`  ${e.razon_social} · folio ${e.folio} (${e.periodo}) · $${Math.round(e.monto).toLocaleString('es-CL')} → ${e.opciones.length ? `calza con ${e.opciones.join(' o ')}` : 'no calza con ningún plan'}`);

if (aplicar && seguros.length) {
  const { aplicarPlanDeFactura } = await import('../services/planDeFactura.js');
  let ok = 0;
  for (const e of seguros) {
    try {
      await aplicarPlanDeFactura({
        organizacionId: e.organizacion_id, empresaId: e.id, planId: e.plan.id, accion: 'asignar',
        precio: e.monto, periodoServicio: e.periodo, folio: e.folio,
        usuario: { nombre: 'Arreglo 23-10-2026 (facturas sin plan)' },
      });
      ok++;
    } catch (err) {
      console.error(`  ✖ ${e.razon_social}: ${err.message}`);
    }
  }
  console.log(`\n✅ Plan asignado a ${ok} de ${seguros.length}.`);
} else if (!aplicar) {
  console.log('\n(Solo se mostró. Para asignar los «sin duda»: --aplicar)');
}
await pool.end();
