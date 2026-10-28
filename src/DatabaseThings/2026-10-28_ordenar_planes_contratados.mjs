// ORDENAR LOS PLANES CONTRATADOS · 28-10-2026 (va con 2026-10-28_cobro_por_plan.sql)
// ----------------------------------------------------------------------------
// Desde hoy el Cobro del Mes sale de `empresa_plan` (un cobro por plan
// vigente), así que esa tabla tiene que decir exactamente lo que se factura.
// Medido antes de correr esto: 76 clientes activos bien, 12 sin su plan en la
// tabla, 6 con otro plan, 13 con un precio pactado viejo y 59 clientes de baja
// con planes todavía abiertos.
//
// Regla: NADIE cambia de monto. Cada activo queda con su plan principal =
// empresa.plan_id y precio pactado = lo que se le factura hoy
// (empresa.precio_mensual, o el precio del plan si no tiene honorario propio).
//
// Decisiones de Felipe (28-10-2026):
//   · CAREGIVER: único cliente con oficina virtual de $10.000 MENSUAL → plan
//     nuevo «OFICINA VIRTUAL MENSUAL».
//   · INVERSIONES AYE: FULL EMPRENDEDOR $60.504 mensual + OFICINA VIRTUAL
//     $70.000 anual desde octubre (la 1612 es esa oficina virtual).
//   · A&R: GO mensual + OFICINA VIRTUAL anual (la 1617).
//   · EXOVET: de baja, ya no tiene plan.
//   · NOVA TECH y las facturas extra de AMIL (1603 a 1605, 1608): facturas
//     puntuales, no son de ningún plan.
//
// Uso:  node src/DatabaseThings/2026-10-28_ordenar_planes_contratados.mjs            (vista previa)
//       node src/DatabaseThings/2026-10-28_ordenar_planes_contratados.mjs --aplicar
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pool } from '../database/db.js';
import { registrar } from '../utils/bitacora.js';

const APLICAR = process.argv.includes('--aplicar');
const ORG = 'e5815fad-7ecb-4903-a28c-0c2188583e24';
const req = { user: { nombre: 'Claude (a pedido de Felipe)', rol: 'Administrador', organizacionId: ORG } };
const PUNTUALES = { 'AMIL SPA': ['1603', '1604', '1605', '1608'] };
const OFICINA_ANUAL = { 'COMERCIALIZADORA A&R LIMITADA': '1617', 'INVERSIONES AYE SPA': '1612' };

const c = await pool.connect();
const log = [];
const anotar = (empresa, que) => { log.push(`${empresa}: ${que}`); };
try {
  await c.query('BEGIN');

  // Respaldo de lo que había, por si hay que volver atrás a mano.
  const { rows: respaldo } = await c.query(
    `SELECT ep.* FROM empresa_plan ep JOIN empresa e ON e.id = ep.empresa_id WHERE e.organizacion_id = $1`, [ORG]);
  const planDe = async (nombre) => (await c.query(
    `SELECT id, precio_base FROM plan WHERE organizacion_id = $1 AND nombre = $2`, [ORG, nombre])).rows[0];

  // 1. Plan nuevo para Caregiver.
  let ovMensual = await planDe('OFICINA VIRTUAL MENSUAL');
  if (!ovMensual) {
    ovMensual = (await c.query(
      `INSERT INTO plan (nombre, precio_base, organizacion_id, periodicidad) VALUES ('OFICINA VIRTUAL MENSUAL', 10000, $1, 'mensual')
       RETURNING id, precio_base`, [ORG])).rows[0];
    anotar('Catálogo', 'se crea el plan OFICINA VIRTUAL MENSUAL ($10.000 mensual)');
  }
  const caregiver = (await c.query(`SELECT id FROM empresa WHERE organizacion_id = $1 AND razon_social = 'CAREGIVER SPA'`, [ORG])).rows[0];
  if (caregiver) {
    await c.query(`UPDATE empresa SET plan_id = $2, updated_at = now() WHERE id = $1`, [caregiver.id, ovMensual.id]);
    anotar('CAREGIVER SPA', 'plan OFICINA VIRTUAL (anual) → OFICINA VIRTUAL MENSUAL, sigue en $10.000');
  }

  // 2. Exovet de baja.
  const exo = await c.query(`UPDATE empresa SET activo = false, updated_at = now()
                              WHERE organizacion_id = $1 AND razon_social = 'EXOVET LABORATORIO LIMITADA' AND activo IS NOT FALSE RETURNING id`, [ORG]);
  if (exo.rowCount) anotar('EXOVET LABORATORIO LIMITADA', 'de baja (ya no tiene plan)');

  // 3. Clientes de baja: se cierran sus planes abiertos.
  const cerrados = await c.query(
    `UPDATE empresa_plan ep SET fecha_termino = GREATEST(ep.fecha_inicio, CURRENT_DATE), updated_at = now()
       FROM empresa e WHERE e.id = ep.empresa_id AND e.organizacion_id = $1 AND e.activo = false AND ep.fecha_termino IS NULL
     RETURNING ep.id`, [ORG]);
  anotar('Clientes de baja', `${cerrados.rowCount} plan(es) abiertos se cierran`);

  // 4. Cada activo con su plan principal y el precio que se le factura hoy.
  const { rows: activos } = await c.query(
    `SELECT e.id, e.razon_social, e.plan_id, e.precio_mensual, p.nombre AS plan, p.precio_base,
            (SELECT min(periodo) FROM cobro_mensual cm WHERE cm.empresa_id = e.id) AS primer_cobro
       FROM empresa e JOIN plan p ON p.id = e.plan_id
      WHERE e.organizacion_id = $1 AND e.activo IS NOT FALSE AND e.es_prueba IS NOT TRUE
      ORDER BY e.razon_social`, [ORG]);
  for (const e of activos) {
    const precio = e.precio_mensual !== null ? Number(e.precio_mensual) : Number(e.precio_base);
    const { rows: vig } = await c.query(
      `SELECT ep.id, ep.plan_id, ep.precio_pactado, ep.principal, pl.nombre FROM empresa_plan ep JOIN plan pl ON pl.id = ep.plan_id
        WHERE ep.empresa_id = $1 AND ep.fecha_termino IS NULL`, [e.id]);
    const extrasLegitimos = OFICINA_ANUAL[e.razon_social] ? ['OFICINA VIRTUAL'] : [];
    // Lo que no es el plan principal ni un extra decidido, se cierra.
    for (const v of vig.filter((v) => v.plan_id !== e.plan_id && !extrasLegitimos.includes(v.nombre))) {
      await c.query(`UPDATE empresa_plan SET fecha_termino = GREATEST(fecha_inicio, CURRENT_DATE), principal = false, updated_at = now() WHERE id = $1`, [v.id]);
      anotar(e.razon_social, `se cierra ${v.nombre} (no es su plan)`);
    }
    await c.query(`UPDATE empresa_plan SET principal = false, updated_at = now() WHERE empresa_id = $1 AND fecha_termino IS NULL AND plan_id <> $2`, [e.id, e.plan_id]);
    const actual = vig.find((v) => v.plan_id === e.plan_id);
    if (actual) {
      if (actual.precio_pactado === null || Math.round(actual.precio_pactado) !== Math.round(precio) || !actual.principal) {
        await c.query(`UPDATE empresa_plan SET precio_pactado = $2, principal = true, updated_at = now() WHERE id = $1`, [actual.id, precio]);
        if (actual.precio_pactado !== null && Math.round(actual.precio_pactado) !== Math.round(precio)) {
          anotar(e.razon_social, `${e.plan}: precio pactado $${Math.round(actual.precio_pactado)} → $${precio} (lo que se factura)`);
        }
      }
    } else {
      const desde = e.primer_cobro || new Date().toISOString().slice(0, 8) + '01';
      await c.query(`INSERT INTO empresa_plan (empresa_id, plan_id, precio_pactado, principal, fecha_inicio) VALUES ($1, $2, $3, true, $4::date)`,
        [e.id, e.plan_id, precio, desde]);
      anotar(e.razon_social, `se registra ${e.plan} $${precio}`);
    }
    // Oficina virtual anual de A&R y AYE.
    if (OFICINA_ANUAL[e.razon_social]) {
      const ov = await planDe('OFICINA VIRTUAL');
      const ya = vig.find((v) => v.plan_id === ov.id);
      if (!ya) {
        await c.query(`INSERT INTO empresa_plan (empresa_id, plan_id, precio_pactado, principal, fecha_inicio) VALUES ($1, $2, 70000, false, '2026-10-01')`, [e.id, ov.id]);
        anotar(e.razon_social, 'se agrega OFICINA VIRTUAL $70.000 anual desde octubre');
      } else if (ya.precio_pactado === null) {
        await c.query(`UPDATE empresa_plan SET precio_pactado = 70000, updated_at = now() WHERE id = $1`, [ya.id]);
      }
    }
  }

  // 5. Cada cobro de un cliente activo queda ligado a su plan.
  for (const e of activos) {
    const { rows: [principal] } = await c.query(
      `SELECT id FROM empresa_plan WHERE empresa_id = $1 AND principal AND fecha_termino IS NULL`, [e.id]);
    const puntuales = PUNTUALES[e.razon_social] || [];
    const folioOV = OFICINA_ANUAL[e.razon_social] || null;
    await c.query(
      `UPDATE cobro_mensual SET empresa_plan_id = $2
        WHERE empresa_id = $1 AND empresa_plan_id IS NULL
          AND NOT (COALESCE(TRIM(folio), '') = ANY($3::text[]))
          AND COALESCE(TRIM(folio), '') IS DISTINCT FROM $4`,
      [e.id, principal.id, puntuales, folioOV]);
    if (folioOV) {
      await c.query(
        `UPDATE cobro_mensual cm SET empresa_plan_id = ep.id
           FROM empresa_plan ep JOIN plan pl ON pl.id = ep.plan_id
          WHERE cm.empresa_id = $1 AND TRIM(cm.folio) = $2 AND ep.empresa_id = $1 AND pl.nombre = 'OFICINA VIRTUAL' AND ep.fecha_termino IS NULL`,
        [e.id, folioOV]);
      anotar(e.razon_social, `la ${folioOV} queda como su oficina virtual`);
    }
    if (puntuales.length) anotar(e.razon_social, `${puntuales.join(', ')} quedan como facturas puntuales`);
  }

  // Comprobaciones antes de confirmar.
  const { rows: [chk] } = await c.query(
    `SELECT
       (SELECT count(*) FROM empresa e WHERE e.organizacion_id = $1 AND e.activo IS NOT FALSE AND e.es_prueba IS NOT TRUE AND e.plan_id IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM empresa_plan ep WHERE ep.empresa_id = e.id AND ep.principal AND ep.fecha_termino IS NULL AND ep.plan_id = e.plan_id)) AS sin_principal,
       (SELECT count(*) FROM empresa e WHERE e.organizacion_id = $1 AND e.activo = false
          AND EXISTS (SELECT 1 FROM empresa_plan ep WHERE ep.empresa_id = e.id AND ep.fecha_termino IS NULL)) AS baja_con_plan,
       (SELECT count(*) FROM cobro_mensual cm JOIN empresa e ON e.id = cm.empresa_id
         WHERE cm.organizacion_id = $1 AND cm.periodo = '2026-10-01' AND cm.estado = 'POR_EMITIR' AND cm.empresa_plan_id IS NULL AND e.activo IS NOT FALSE) AS oct_sin_plan,
       (SELECT count(*) FROM cobro_mensual cm JOIN empresa_plan ep ON ep.id = cm.empresa_plan_id
         WHERE cm.organizacion_id = $1 AND cm.periodo = '2026-10-01' AND cm.estado = 'POR_EMITIR'
           AND ROUND(cm.monto_esperado) <> ROUND(COALESCE(ep.precio_pactado, 0))) AS oct_monto_distinto`, [ORG]);
  console.log('Comprobaciones:', chk);
  if (Number(chk.sin_principal) || Number(chk.baja_con_plan)) throw new Error('Quedó algún cliente sin plan principal o de baja con plan.');

  // El respaldo va a la carpeta temporal: no es parte del repositorio.
  const archivoRespaldo = join(tmpdir(), 'respaldo_empresa_plan_2026-10-28.json');
  writeFileSync(archivoRespaldo, JSON.stringify(respaldo, null, 1));
  console.log('Respaldo de empresa_plan en', archivoRespaldo);
  if (!APLICAR) { await c.query('ROLLBACK'); console.log('\nVISTA PREVIA (no se guardó nada):'); }
  else { await c.query('COMMIT'); console.log('\nAPLICADO:'); }
  log.forEach((l) => console.log(' -', l));
  if (APLICAR) {
    await registrar(req, { modulo: 'clientes', accion: 'ordenar_planes', entidad: 'organizacion', entidadId: ORG,
      descripcion: 'Planes contratados ordenados para el cobro por plan: cada activo con su plan y el precio que se le factura',
      detalle: { cambios: log, comprobaciones: chk } });
  }
} catch (e) {
  await c.query('ROLLBACK').catch(() => {});
  console.error('❌ No se aplicó nada:', e.message);
  process.exitCode = 1;
} finally {
  c.release();
  await pool.end();
}
