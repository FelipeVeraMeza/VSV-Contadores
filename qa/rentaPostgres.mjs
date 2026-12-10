// ============================================================================
// POSTGRES DESECHABLE PARA OPERACIÓN RENTA · 04-12-2026
// ----------------------------------------------------------------------------
// Las pruebas que ESCRIBEN (contratos, links, pagos, facturas, altas) no van
// contra la base de producción: corren contra un Postgres en memoria (PGlite)
// con la estructura copiada de producción (qa/fixtures/esquema-renta.sql, ver
// qa/generar-esquema-renta.mjs) más las migraciones de la renta. Se borra solo
// al terminar.
//
// El código de la app se usa TAL CUAL, con su pool de `pg`: este archivo
// levanta un servidor que habla el protocolo de Postgres en 127.0.0.1 y apunta
// DBS_* ahí ANTES de que se cargue src/database/db.js.
//
// Apagado a propósito: correo (claves en VACÍO, no borradas: dotenv no las
// repone), Flow (sin claves) y el SII (QA_SIN_SII=1 y sin DTE_*).
//
// USO (siempre así, con import dinámico DESPUÉS de abrir):
//   import { abrirPostgres } from '../rentaPostgres.mjs';
//   const pg = await abrirPostgres();          // en before()
//   const servicio = await import('../../src/services/renta/servicio.js');
//   ...                                         // pg.sql(...) para mirar la base
//   await pg.cerrar();                          // en after()
// ============================================================================
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const PUERTO = 55000 + Math.floor(Math.random() * 4000);
export const ORG = '11111111-1111-4111-8111-111111111111';
export const OTRA_ORG = '22222222-2222-4222-8222-222222222222';

// Esto corre al importar el archivo: antes que cualquier import de la app.
Object.assign(process.env, {
  DBS_HOST: '127.0.0.1', DBS_PORT: String(PUERTO), DBS_USER: 'postgres', DBS_PASSWORD: 'postgres',
  DBS_DATABASE: 'postgres', DBS_SSL: '0',
  QA_SIN_SII: '1', DTE_RUT: '', DTE_DV: '', DTE_PASS: '', SII_PFX_PASS: '', DTE_ORGANIZACION_ID: ORG,
  FLOW_API_KEY: '', FLOW_SECRET_KEY: '',
  RESEND_API_KEY: '', GMAIL_CLIENT_ID: '', GMAIL_CLIENT_SECRET: '', GMAIL_REFRESH_TOKEN: '',
  GMAIL_EMAIL_Masivo: '', GMAIL_PASSWORD_Masivo: '', GMAIL_EMAIL_PRINCIPAL: '', GMAIL_PASSWORD_PRINCIPAL: '',
});

const archivo = (ruta) => readFileSync(fileURLToPath(new URL(ruta, import.meta.url)), 'utf8');
const MIGRACIONES = [
  '../src/DatabaseThings/migrations/2026-12-04_renta_servicio.sql',
  './fixtures/renta-cartola.sql',
  '../src/DatabaseThings/migrations/2026-12-10_renta_pago_y_etapas.sql',
  '../src/DatabaseThings/migrations/2026-12-10_renta_precio_lista.sql',
];

export async function abrirPostgres({ migrar = true, esquema = './fixtures/esquema-renta.sql', migraciones = MIGRACIONES } = {}) {
  const { PGlite } = await import('@electric-sql/pglite');
  const { PGLiteSocketServer } = await import('@electric-sql/pglite-socket');
  const db = await PGlite.create();
  await db.exec(archivo(esquema));
  if (migrar) for (const m of migraciones) await db.exec(archivo(m));
  await db.exec(`INSERT INTO organizacion (id, nombre) VALUES ('${ORG}', 'Firma QA'), ('${OTRA_ORG}', 'Otra firma QA')`);
  const servidor = new PGLiteSocketServer({ db, port: PUERTO, host: '127.0.0.1', maxConnections: 10 });
  await servidor.start();

  // EL FRENO: si el pool de la app no apunta a este Postgres, no se prueba nada.
  const { pool } = await import('../src/database/db.js');
  if (pool.options.host !== '127.0.0.1' || String(pool.options.port) !== String(PUERTO)) {
    await servidor.stop(); await db.close();
    throw new Error(`El pool apunta a ${pool.options.host}:${pool.options.port}, no al Postgres desechable. Se detiene sin tocar nada.`);
  }
  const { rows: [{ n }] } = await pool.query(`SELECT count(*)::int AS n FROM organizacion`);
  if (n !== 2) throw new Error('La base del pool no es la desechable recién creada.');

  return {
    pool, db,
    sql: async (q, p = []) => (await db.query(q, p)).rows,
    async cerrar() {
      await pool.end().catch(() => {});
      await servidor.stop().catch(() => {});
      await db.close().catch(() => {});
    },
  };
}
