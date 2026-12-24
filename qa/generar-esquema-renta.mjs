// ============================================================================
// ESQUEMA DE PRODUCCIÓN PARA EL POSTGRES DESECHABLE · 04-12-2026
// ----------------------------------------------------------------------------
// Copia la ESTRUCTURA (nunca los datos) de las tablas que toca Operación Renta
// a qa/fixtures/esquema-renta.sql, para que las pruebas con escrituras corran
// contra un Postgres desechable (PGlite) con las mismas columnas, CHECK y
// únicos que producción, y no contra un esquema inventado.
//
// Solo lee, y dentro de BEGIN READ ONLY (el 6543 es un pooler: nada de SET de
// sesión). Una consulta por tabla, de a una.
//
//   node qa/generar-esquema-renta.mjs
// ============================================================================
import 'dotenv/config';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

// `node qa/generar-esquema-renta.mjs bancos` copia las de Tesorería (05-12-2026).
const BANCOS = process.argv[2] === 'bancos';
// `node qa/generar-esquema-renta.mjs tickets` copia las del módulo de Tickets (23-12-2026).
const TICKETS = process.argv[2] === 'tickets';
const TABLAS = TICKETS ? [
  'organizacion', 'usuario', 'audita', 'plan', 'empresa', 'persona', 'proyecto', 'proyecto_integrante', 'tarea', 'tarea_colaborador',
  'tarea_comentario', 'tarea_adjunto', 'tarea_vinculo', 'notificacion', 'bitacora_sistema',
] : BANCOS ? [
  'organizacion', 'usuario', 'audita', 'plan', 'empresa', 'empresa_contacto', 'persona', 'persona_empresa', 'persona_correo',
  'cuenta_bancaria', 'movimientos_bancarios', 'pago_flow', 'cobro_mensual', 'cobro_abono', 'conciliacion_pago', 'saldo_favor', 'renta_formulario',
  'comprobantes', 'comprobantes_detalle', 'movimientos_caja', 'documentos_emitidos', 'documentos_emitidos_empresa',
  'documentos_recibidos', 'documentos_recibidos_empresa', 'honorario_recibido', 'rem_liquidacion', 'gasto_menor_envio', 'gasto_menor',
  'retiro_socio', 'f29_declaracion', 'crm_config', 'notificacion', 'bitacora_sistema',
] : [
  'organizacion', 'usuario', 'audita', 'plan', 'empresa', 'empresa_credenciales', 'empresa_plan',
  'empresa_ficha_tributaria', 'pago_flow', 'cobro_mensual', 'tarea', 'bitacora_sistema', 'proceso_en_curso',
  'renta_formulario', 'renta_evento',
];
const SALIDA = fileURLToPath(new URL(`./fixtures/esquema-${TICKETS ? 'tickets' : BANCOS ? 'bancos' : 'renta'}.sql`, import.meta.url));

const c = new pg.Client({
  user: process.env.DBS_USER, password: process.env.DBS_PASSWORD, host: process.env.DBS_HOST,
  port: process.env.DBS_PORT, database: process.env.DBS_DATABASE, ssl: { rejectUnauthorized: false },
});
await c.connect();
const partes = [
  '-- GENERADO por qa/generar-esquema-renta.mjs desde producción (solo estructura, sin datos).',
  `-- ${new Date().toISOString()} · NO editar a mano: volver a generar.`,
];
try {
  await c.query('BEGIN READ ONLY');
  await c.query("SET LOCAL statement_timeout = '15s'");

  // Los enum que usan esas tablas.
  const { rows: enums } = await c.query(
    `SELECT t.typname, array_agg(e.enumlabel::text ORDER BY e.enumsortorder) AS valores
       FROM pg_type t JOIN pg_enum e ON e.enumtypid = t.oid
      WHERE t.oid IN (SELECT a.atttypid FROM pg_attribute a
                       WHERE a.attrelid = ANY($1::regclass[]) AND a.attnum > 0 AND NOT a.attisdropped)
      GROUP BY t.typname ORDER BY t.typname`, [TABLAS.map((t) => `public.${t}`)]);
  for (const e of enums) {
    partes.push(`CREATE TYPE ${e.typname} AS ENUM (${e.valores.map((v) => `'${v.replace(/'/g, "''")}'`).join(', ')});`);
  }

  const secuencias = new Set();
  const despues = [];
  for (const t of TABLAS) {
    const { rows: cols } = await c.query(
      `SELECT a.attname, format_type(a.atttypid, a.atttypmod) AS tipo, a.attnotnull,
              pg_get_expr(d.adbin, d.adrelid) AS defecto
         FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
        WHERE a.attrelid = $1::regclass AND a.attnum > 0 AND NOT a.attisdropped ORDER BY a.attnum`, [`public.${t}`]);
    const lineas = cols.map((col) => {
      let def = col.defecto;
      const seq = def?.match(/nextval\('([^']+)'::regclass\)/)?.[1];
      if (seq) secuencias.add(seq.replace(/^public\./, ''));
      // Un default con una función propia de producción no se puede copiar.
      if (def && /\w+\(/.test(def) && !/^(nextval|now|gen_random_uuid|CURRENT_|timezone|\(now\(\)|'|ARRAY|NULL)/i.test(def)) def = null;
      return `  "${col.attname}" ${col.tipo}${def ? ` DEFAULT ${def}` : ''}${col.attnotnull ? ' NOT NULL' : ''}`;
    });
    const { rows: cons } = await c.query(
      `SELECT conname, contype, pg_get_constraintdef(oid) AS def, confrelid::regclass::text AS ref
         FROM pg_constraint WHERE conrelid = $1::regclass AND contype IN ('p', 'u', 'c', 'f') ORDER BY contype, conname`, [`public.${t}`]);
    for (const k of cons) {
      if (k.contype === 'f') {
        const ref = k.ref.replace(/^public\./, '');
        if (TABLAS.includes(ref)) despues.push(`ALTER TABLE "${t}" ADD CONSTRAINT "${k.conname}" ${k.def};`);
      } else {
        lineas.push(`  CONSTRAINT "${k.conname}" ${k.def}`);
      }
    }
    partes.push(`CREATE TABLE "${t}" (\n${lineas.join(',\n')}\n);`);
    // Los únicos que son índices (parciales, por ejemplo los de cobro_mensual).
    const { rows: idx } = await c.query(
      `SELECT indexdef FROM pg_indexes WHERE schemaname = 'public' AND tablename = $1 AND indexdef ILIKE 'CREATE UNIQUE INDEX%'
          AND indexname NOT IN (SELECT conname FROM pg_constraint WHERE conrelid = $2::regclass)`, [t, `public.${t}`]);
    for (const i of idx) despues.push(`${i.indexdef};`);
  }
  partes.splice(3, 0, ...[...secuencias].map((s) => `CREATE SEQUENCE IF NOT EXISTS ${s};`));
  partes.push(...despues);
  await c.query('ROLLBACK');
} finally { await c.end(); }

mkdirSync(new URL('./fixtures/', import.meta.url), { recursive: true });
writeFileSync(SALIDA, `${partes.join('\n\n')}\n`);
console.log(`✅ ${SALIDA}: ${TABLAS.length} tablas`);
