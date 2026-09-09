/**
 * =============================================================================
 * Verificación · unicidad de plan.nombre y servicio.slug POR ORGANIZACIÓN
 * =============================================================================
 *
 * PARA QUÉ
 * Acompaña a la migración 2026-09-08_plan_servicio_unicos_por_organizacion.sql,
 * que cambia dos restricciones globales por sus equivalentes acotadas a la
 * organización. Un cambio de esquema no se aplica a ciegas: se mide antes para
 * saber si es seguro, y se mide después para saber si quedó como se quería.
 *
 * CÓMO SE USA
 *     node src/DatabaseThings/migrations/verificar_2026-09-08_plan_servicio_unicos.mjs antes
 *     node src/DatabaseThings/migrations/verificar_2026-09-08_plan_servicio_unicos.mjs despues
 *
 * ANTES  · solo lee. Da un veredicto SEGURO / NO APLICAR.
 * DESPUÉS· comprueba que las restricciones nuevas existen y que se comportan
 *          como se quiere. Las pruebas que escriben van dentro de una
 *          transacción que SIEMPRE termina en ROLLBACK: no dejan rastro.
 *
 * CÓMO SE LEE EL RESULTADO
 * Cada línea afirma el comportamiento que DEBERÍA haber. Una que pase a rojo
 * después de haber estado verde es una regresión.
 * =============================================================================
 */
import 'dotenv/config';
import { pool } from '../../database/db.js';

const ok = (b, t) => console.log(`   ${b ? '✔' : '✖'}  ${t}`);
const titulo = (t) => console.log(`\n${'─'.repeat(72)}\n${t}`);
let fallos = 0;
const afirmar = (b, t) => { if (!b) fallos++; ok(b, t); };

const indices = async (tabla) => (await pool.query(
  `SELECT i.relname AS nombre, x.indisunique, x.indnullsnotdistinct,
          pg_get_indexdef(i.oid) AS def
     FROM pg_class c JOIN pg_index x ON x.indrelid = c.oid
     JOIN pg_class i ON i.oid = x.indexrelid
    WHERE c.relname = $1`, [tabla])).rows;

// ── ANTES ───────────────────────────────────────────────────────────────────
const antes = async () => {
  titulo('1 · ESQUEMA ACTUAL');
  for (const t of ['plan', 'servicio'])
    for (const i of await indices(t))
      console.log(`   ${t}.${i.nombre}${i.indisunique ? ' [UNIQUE]' : ''}  ${i.def}`);

  titulo('2 · ¿HAY DUPLICADOS QUE BLOQUEEN LA MIGRACIÓN?');
  const dupPlan = (await pool.query(
    `SELECT organizacion_id, nombre, COUNT(*)::int n FROM plan
      GROUP BY organizacion_id, nombre HAVING COUNT(*) > 1`)).rows;
  afirmar(dupPlan.length === 0, `plan · 0 nombres repetidos dentro de una organización (hay ${dupPlan.length})`);
  dupPlan.forEach(r => console.log(`        ← ${r.nombre} ×${r.n}`));

  const dupServ = (await pool.query(
    `SELECT organizacion_id, slug, COUNT(*)::int n FROM servicio
      GROUP BY organizacion_id, slug HAVING COUNT(*) > 1`)).rows;
  afirmar(dupServ.length === 0, `servicio · 0 slugs repetidos dentro de una organización (hay ${dupServ.length})`);
  dupServ.forEach(r => console.log(`        ← ${r.slug} ×${r.n}`));

  titulo('3 · FILAS SIN ORGANIZACIÓN');
  // Con NULLS NOT DISTINCT, dos filas sin organización y con el mismo nombre
  // pasarían a chocar. Hay que saber cuántas hay ANTES, no descubrirlo al aplicar.
  for (const [t, col] of [['plan', 'nombre'], ['servicio', 'slug']]) {
    const n = (await pool.query(
      `SELECT COUNT(*)::int n FROM ${t} WHERE organizacion_id IS NULL`)).rows[0].n;
    const choca = (await pool.query(
      `SELECT COUNT(*)::int n FROM (SELECT ${col} FROM ${t} WHERE organizacion_id IS NULL
        GROUP BY ${col} HAVING COUNT(*) > 1) x`)).rows[0].n;
    console.log(`   ${t} · filas sin organización: ${n}`);
    afirmar(choca === 0, `${t} · ninguna de ellas chocaría entre sí con NULLS NOT DISTINCT`);
  }

  titulo('4 · NADA REFERENCIAL DEPENDE DEL NOMBRE');
  const fks = (await pool.query(
    `SELECT tc.table_name, kcu.column_name
       FROM information_schema.table_constraints tc
       JOIN information_schema.key_column_usage kcu ON kcu.constraint_name = tc.constraint_name
       JOIN information_schema.constraint_column_usage ccu ON ccu.constraint_name = tc.constraint_name
      WHERE tc.constraint_type = 'FOREIGN KEY' AND ccu.table_name = 'plan'`)).rows;
  console.log(`   ${fks.length} clave(s) foránea(s) apuntan a plan:`);
  fks.forEach(f => console.log(`        · ${f.table_name}.${f.column_name}`));
  afirmar(fks.every(f => f.column_name.endsWith('_id')), 'todas apuntan por id, ninguna por nombre');

  titulo('5 · LA BASE SOPORTA LA REGLA ELEGIDA');
  const v = (await pool.query('SHOW server_version')).rows[0].server_version;
  afirmar(parseInt(v) >= 15, `PostgreSQL ${v} soporta UNIQUE NULLS NOT DISTINCT (necesita 15+)`);

  titulo(fallos === 0
    ? 'VEREDICTO · SEGURO DE APLICAR'
    : `VEREDICTO · NO APLICAR — ${fallos} comprobación(es) en rojo`);
};

// ── DESPUÉS ─────────────────────────────────────────────────────────────────
const despues = async () => {
  titulo('1 · LAS RESTRICCIONES GLOBALES YA NO ESTÁN');
  const iPlan = await indices('plan');
  const iServ = await indices('servicio');
  afirmar(!iPlan.some(i => i.nombre === 'plan_nombre_key'), 'plan_nombre_key eliminado');
  afirmar(!iServ.some(i => i.nombre === 'servicio_slug_key'), 'servicio_slug_key eliminado');

  titulo('2 · LAS NUEVAS EXISTEN Y SON POR ORGANIZACIÓN');
  const nPlan = iPlan.find(i => i.nombre === 'plan_nombre_org_key');
  const nServ = iServ.find(i => i.nombre === 'servicio_slug_org_key');
  afirmar(!!nPlan, 'plan_nombre_org_key existe');
  afirmar(!!nServ, 'servicio_slug_org_key existe');
  afirmar(nPlan?.indisunique === true, 'plan_nombre_org_key es UNIQUE');
  afirmar(nPlan?.indnullsnotdistinct === true, 'plan_nombre_org_key usa NULLS NOT DISTINCT');
  afirmar(nServ?.indnullsnotdistinct === true, 'servicio_slug_org_key usa NULLS NOT DISTINCT');
  afirmar(/organizacion_id/.test(nPlan?.def || ''), 'plan_nombre_org_key incluye organizacion_id');

  titulo('3 · COMPORTAMIENTO REAL · todo dentro de una transacción con ROLLBACK');
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const orgs = (await c.query('SELECT id FROM organizacion ORDER BY nombre LIMIT 2')).rows;
    const A = orgs[0]?.id, B = orgs[1]?.id;
    const NOMBRE = `__verif_${Date.now().toString(36)}`;
    const inserta = async (org, nombre) => {
      try {
        await c.query('SAVEPOINT s');
        await c.query('INSERT INTO plan (nombre, precio_base, organizacion_id) VALUES ($1,0,$2)', [nombre, org]);
        return true;
      } catch { await c.query('ROLLBACK TO SAVEPOINT s'); return false; }
    };

    afirmar(await inserta(A, NOMBRE), 'organización A puede crear un plan con nombre nuevo');
    afirmar(!(await inserta(A, NOMBRE)), 'organización A NO puede repetir ese nombre (409 esperado en la app)');
    if (B) {
      afirmar(await inserta(B, NOMBRE), 'organización B SÍ puede usar el mismo nombre — esto es lo que la migración habilita');
      afirmar(!(await inserta(B, NOMBRE)), 'organización B tampoco puede repetirlo dentro de sí misma');
    } else {
      console.log('   (solo hay una organización: el caso entre organizaciones no se puede probar acá)');
    }
    afirmar(await inserta(null, NOMBRE), 'una fila SIN organización con ese nombre entra');
    afirmar(!(await inserta(null, NOMBRE)), 'y una segunda SIN organización choca — esto es NULLS NOT DISTINCT funcionando');
  } finally {
    await c.query('ROLLBACK');   // no queda absolutamente nada
    c.release();
  }

  titulo('4 · LOS DATOS SIGUEN INTACTOS');
  for (const r of (await pool.query(
    `SELECT p.nombre, COUNT(e.id)::int n FROM plan p LEFT JOIN empresa e ON e.plan_id = p.id
      GROUP BY p.nombre ORDER BY n DESC`)).rows)
    console.log(`   ${String(r.nombre).padEnd(20)} ${r.n} empresas`);
  const huerfanas = (await pool.query(
    `SELECT COUNT(*)::int n FROM empresa e JOIN plan p ON p.id = e.plan_id
      WHERE e.organizacion_id IS DISTINCT FROM p.organizacion_id`)).rows[0].n;
  afirmar(huerfanas === 0, 'ninguna empresa quedó apuntando al plan de otra organización');

  titulo(fallos === 0 ? 'MIGRACIÓN VERIFICADA · todo en verde' : `${fallos} comprobación(es) en rojo`);
};

// ── RESPALDO ────────────────────────────────────────────────────────────────
// Punto de recuperación proporcionado al cambio. NO reemplaza al backup de la
// base (eso se toma desde el panel de Supabase): guarda las dos tablas que la
// migración toca y el estado de sus restricciones, que es lo único que podría
// necesitarse para reconstruir si algo saliera mal.
const respaldo = async () => {
  const { writeFileSync } = await import('fs');
  const datos = {
    tomado_en: new Date().toISOString(),
    migracion: '2026-09-08_plan_servicio_unicos_por_organizacion.sql',
    indices: { plan: await indices('plan'), servicio: await indices('servicio') },
    plan: (await pool.query('SELECT * FROM plan ORDER BY nombre')).rows,
    servicio: (await pool.query('SELECT * FROM servicio ORDER BY slug')).rows,
    empresas_por_plan: (await pool.query(
      `SELECT p.id, p.nombre, COUNT(e.id)::int n FROM plan p
        LEFT JOIN empresa e ON e.plan_id = p.id GROUP BY p.id, p.nombre`)).rows,
  };
  const archivo = `respaldo_plan_servicio_${new Date().toISOString().slice(0,10)}.json`;
  writeFileSync(archivo, JSON.stringify(datos, null, 2), 'utf8');
  console.log(`Respaldo escrito en ${archivo}`);
  console.log(`   planes: ${datos.plan.length} · servicios: ${datos.servicio.length}`);
  console.log('   OJO: esto NO es un backup de la base. El backup completo se toma desde Supabase.');
};

const modo = (process.argv[2] || '').toLowerCase();
if (!['antes', 'despues', 'respaldo'].includes(modo)) {
  console.error('Uso: node ...verificar_2026-09-08_plan_servicio_unicos.mjs <antes|respaldo|despues>');
  process.exitCode = 2;
} else {
  await (modo === 'antes' ? antes() : modo === 'respaldo' ? respaldo() : despues());
  if (fallos > 0) process.exitCode = 1;
}
await pool.end();
