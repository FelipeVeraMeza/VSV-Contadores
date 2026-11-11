// BANCO DE PRUEBAS DE VSV AI · pantalla → backend → VSV AI → backend → base falsa.
//
//   node qa/ia/banco.mjs armar    → instala lo que falte, crea la base y siembra datos falsos
//   node qa/ia/banco.mjs levantar → levanta base, backend (4100) y VSV AI (8001)
//   node qa/ia/banco.mjs guarda   → comprueba que el backend no pueda salir de la máquina
//   node qa/ia/banco.mjs bajar    → detiene solo lo que este script levantó
//
// NUNCA toca la base compartida:
//   · el backend arranca en una carpeta vacía, sin el .env, y con variables falsas
//   · soloLocal.mjs corta toda conexión que no sea a 127.0.0.1
//   · este script escribe el host a mano: 127.0.0.1:55432
// No toca los puertos 4000 ni 8000. Lo pesado vive en %LOCALAPPDATA%\vsv-qa-ia, fuera de
// OneDrive, porque un Postgres no sobrevive a que le sincronicen los archivos.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(AQUI, '../..');
const LOCAL = path.join(process.env.LOCALAPPDATA || os.tmpdir(), 'vsv-qa-ia');
const DATOS = path.join(LOCAL, 'data');
const IMAGEN = path.join(LOCAL, 'imagen');
const VACIA = path.join(LOCAL, 'cwd');
const REGISTROS = path.join(LOCAL, 'registros');
const PIDS = path.join(LOCAL, 'pids.json');
export const SESIONES = path.join(LOCAL, 'sesiones.json');
const PY = path.join(LOCAL, 'venv', 'Scripts', 'python.exe');
const BIN = path.join(LOCAL, 'node_modules', '@embedded-postgres', 'windows-x64', 'native', 'bin');
const PUERTO_BASE = 55432;
const API = 'http://127.0.0.1:4100/api';
const CLAVE_FALSA = 'clave-de-prueba-local';
const LLAVE_FALSA = 'qa-ia-llave-falsa-de-32-bytes-00';
const MIGRACIONES = ['2026-11-04_ia_memoria.sql'];

const correr = (cmd, args, opciones = {}) => {
  const r = spawnSync(cmd, args, { stdio: 'inherit', ...opciones });
  if (r.status !== 0) throw new Error(`Falló ${path.basename(cmd)} ${args.join(' ')}`.slice(0, 200));
};
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

// Solo lo imprescindible del sistema: ninguna clave real entra por herencia.
const entornoLimpio = (extra) => {
  const base = {};
  for (const k of ['SystemRoot', 'SYSTEMROOT', 'TEMP', 'TMP', 'PATH', 'Path', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'ComSpec', 'windir']) {
    if (process.env[k]) base[k] = process.env[k];
  }
  return { ...base, ...extra };
};

const instalar = () => {
  fs.mkdirSync(LOCAL, { recursive: true });
  fs.mkdirSync(VACIA, { recursive: true });
  fs.mkdirSync(REGISTROS, { recursive: true });
  if (!fs.existsSync(BIN)) {
    fs.writeFileSync(path.join(LOCAL, 'package.json'), JSON.stringify({ name: 'vsv-qa-ia', private: true }));
    correr('npm', ['install', 'embedded-postgres@17.5.0-beta.15', '--no-audit', '--no-fund'], { cwd: LOCAL, shell: true });
  }
  if (!fs.existsSync(PY)) {
    correr('python', ['-m', 'venv', path.join(LOCAL, 'venv')]);
    correr(PY, ['-m', 'pip', 'install', '-q', '-r', path.join(REPO, 'vsv-ai', 'requirements.txt')]);
  }
};

const pgActivo = () => spawnSync(path.join(BIN, 'pg_ctl.exe'), ['status', '-D', DATOS], { stdio: 'ignore' }).status === 0;

const levantarBase = async () => {
  if (!fs.existsSync(path.join(DATOS, 'PG_VERSION'))) {
    correr(path.join(BIN, 'initdb.exe'), ['-D', DATOS, '-U', 'postgres', '-A', 'trust', '-E', 'UTF8', '--locale=C'], { stdio: 'ignore' });
  }
  if (!pgActivo()) {
    // Con «ignore» pg_ctl no deja a esta terminal esperando a Postgres.
    correr(path.join(BIN, 'pg_ctl.exe'), ['start', '-w', '-D', DATOS, '-l', path.join(REGISTROS, 'pg.log'),
      '-o', `-p ${PUERTO_BASE} -c listen_addresses=127.0.0.1 -c fsync=off -c synchronous_commit=off -c full_page_writes=off`], { stdio: 'ignore' });
  }
};

const conectarBase = async () => {
  const require = createRequire(path.join(REPO, 'package.json'));
  const pg = require('pg');
  const c = new pg.Client({ host: '127.0.0.1', port: PUERTO_BASE, user: 'postgres', database: 'postgres' });
  await c.connect();
  return c;
};

const crearEstructura = async (c) => {
  const e = JSON.parse(fs.readFileSync(path.join(AQUI, 'estructura.json'), 'utf8'));
  const errores = [];
  const sql = async (texto, etiqueta) => { try { await c.query(texto); } catch (err) { errores.push(`${etiqueta}: ${err.message.slice(0, 110)}`); } };
  await c.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  for (const x of ['pgcrypto', 'uuid-ossp']) await sql(`CREATE EXTENSION IF NOT EXISTS "${x}"`, x);
  const lista = (v) => (Array.isArray(v) ? v : String(v).replace(/^\{|\}$/g, '').split(',').map((x) => x.replace(/^"|"$/g, '')));
  for (const t of e.enums) await sql(`CREATE TYPE "${t.nombre}" AS ENUM (${lista(t.valores).map((v) => `'${v.replace(/'/g, "''")}'`).join(',')})`, t.nombre);
  for (const s of e.secuencias) await sql(`CREATE SEQUENCE "${s.nombre}"`, s.nombre);
  const tablas = {};
  for (const col of e.columnas) (tablas[col.tabla] ||= []).push(col);
  for (const [tabla, cols] of Object.entries(tablas)) {
    const defs = cols.map((k) => {
      let d = `"${k.columna}" ${k.tipo}`;
      if (k.identidad === 'a') d += ' GENERATED ALWAYS AS IDENTITY';
      else if (k.identidad === 'd') d += ' GENERATED BY DEFAULT AS IDENTITY';
      else if (k.generada === 's') d += ` GENERATED ALWAYS AS (${k.defecto}) STORED`;
      else if (k.defecto) d += ` DEFAULT ${k.defecto}`;
      if (k.nn) d += ' NOT NULL';
      return d;
    });
    await sql(`CREATE TABLE "${tabla}" (${defs.join(', ')})`, tabla);
  }
  for (const tipo of ['p', 'u', 'c', 'f']) {
    for (const r of e.restricciones.filter((x) => x.tipo === tipo)) await sql(`ALTER TABLE "${r.tabla}" ADD CONSTRAINT "${r.nombre}" ${r.def}`, r.nombre);
  }
  for (const i of e.indices) await sql(i.def, i.def.slice(0, 60));
  for (const v of e.vistas) await sql(`CREATE VIEW "${v.nombre}" AS ${v.def}`, v.nombre);
  for (const m of MIGRACIONES) await sql(fs.readFileSync(path.join(REPO, 'src/DatabaseThings/migrations', m), 'utf8'), m);
  if (errores.length) console.log(`  estructura: ${errores.length} avisos\n   ${errores.slice(0, 12).join('\n   ')}`);
};

// La misma imagen de producción: el motor sin su semilla (vsv-ai/.dockerignore), para que
// responda con lo que lee de la base y no con lo que trae en archivos.
const prepararImagen = () => {
  fs.rmSync(IMAGEN, { recursive: true, force: true });
  fs.cpSync(path.join(REPO, 'vsv-ai'), IMAGEN, {
    recursive: true,
    filter: (o) => !/[\\/](__pycache__|tests|reports|iniciar\.py)($|[\\/])/.test(o.slice(path.join(REPO, 'vsv-ai').length)),
  });
  for (const f of ['motor/modelo.json', 'motor/base_conocimiento.py', 'motor/ejemplos.py', 'motor/sembrar.py', 'evaluation/conocimiento_prueba.json']) {
    fs.rmSync(path.join(IMAGEN, f), { force: true });
  }
};

const lanzar = (nombre, cmd, args, opciones) => {
  const salida = fs.openSync(path.join(REGISTROS, `${nombre}.log`), 'w');
  const p = spawn(cmd, args, { detached: true, windowsHide: true, stdio: ['ignore', salida, salida], ...opciones });
  p.unref();
  return p.pid;
};

const levantarServicios = async () => {
  await bajarServicios();
  prepararImagen();
  const preload = pathToFileURL(path.join(AQUI, 'soloLocal.mjs')).href;
  const backend = lanzar('backend', process.execPath, ['--import', preload, path.join(REPO, 'src', 'server.js')], {
    cwd: VACIA,
    env: entornoLimpio({
      QA_SOLO_API: '1', PORT: '4100', WHATSAPP_AUTOCONECTAR: '0', OV_BARRIDO: '0', DECLARACIONES_AUTO: '0', TZ: 'America/Santiago',
      DBS_HOST: '127.0.0.1', DBS_PORT: String(PUERTO_BASE), DBS_USER: 'postgres', DBS_PASSWORD: 'x', DBS_DATABASE: 'postgres',
      ENCRYPTION_KEY: LLAVE_FALSA, VSV_AI_URL: 'http://127.0.0.1:8001', VSV_AI_CLAVE_INTERNA: CLAVE_FALSA,
    }),
  });
  const ia = lanzar('vsv-ai', PY, [path.join(AQUI, 'guarda_red.py'), '-m', 'uvicorn', 'api.main:app', '--host', '127.0.0.1', '--port', '8001', '--log-level', 'warning'], {
    cwd: IMAGEN,
    env: entornoLimpio({
      // QA_IA_PROVEEDOR=mixto mide el motor con el modelo de lenguaje detrás. El modelo
      // corre en el Ollama de esta máquina (127.0.0.1): la guarda de red lo deja pasar y
      // nada sale. Sin la variable, el motor solo, como en producción hasta el 07-11.
      VSV_AI_PROVEEDOR: process.env.QA_IA_PROVEEDOR || 'vsv', VSV_API_URL: API, VSV_AI_MODELO: 'vsv-motor', VSV_AI_CLAVE_INTERNA: CLAVE_FALSA,
      VSV_AI_NO_REGISTRAR: '1', LOG_LEVEL: process.env.QA_IA_LOG || 'WARNING', PYTHONDONTWRITEBYTECODE: '1', PYTHONUTF8: '1',
      OLLAMA_HOST: 'http://127.0.0.1:11434',
      ...Object.fromEntries(['VSV_AI_RESPALDO', 'VSV_AI_MODELO_RESPALDO', 'VSV_AI_MIXTO_SEGURIDAD', 'VSV_AI_RESPALDO_TIEMPO', 'OLLAMA_CONTEXTO']
        .filter((k) => process.env[k]).map((k) => [k, process.env[k]])),
    }),
  });
  fs.writeFileSync(PIDS, JSON.stringify({ backend, ia }));
  for (let i = 0; i < 60; i += 1) {
    await esperar(1000);
    const vivo = await Promise.all([`${API}/health`, 'http://127.0.0.1:8001/salud'].map((u) => fetch(u, { signal: AbortSignal.timeout(900) }).then((r) => r.status).catch(() => 0)));
    if (vivo[1] === 200 && vivo[0] > 0) { console.log(`  backend PID ${backend} · VSV AI PID ${ia}`); return; }
  }
  throw new Error(`No levantó. Revisa ${REGISTROS}`);
};

// Solo detiene un PID si su línea de comandos es de este banco: los números se reciclan.
const bajarServicios = async () => {
  if (!fs.existsSync(PIDS)) return;
  const pids = JSON.parse(fs.readFileSync(PIDS, 'utf8'));
  for (const pid of Object.values(pids)) {
    const q = spawnSync('powershell', ['-NoProfile', '-Command', `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`], { encoding: 'utf8' });
    if (/soloLocal\.mjs|guarda_red\.py/.test(q.stdout || '')) spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
  }
  fs.rmSync(PIDS, { force: true });
  await esperar(800);
};

const sembrarMemoria = (sesion) => {
  correr(PY, [path.join(AQUI, 'guarda_red.py'), '-m', 'motor.sembrar'], {
    cwd: path.join(REPO, 'vsv-ai'),
    env: entornoLimpio({ VSV_API_URL: API, VSV_SESION: sesion, PYTHONUTF8: '1', PYTHONDONTWRITEBYTECODE: '1' }),
  });
};

const comprobarGuarda = () => {
  const prueba = `
    const salir = async (u) => { try { await fetch(u, { signal: AbortSignal.timeout(4000) }); return 'SALIÓ'; } catch (e) { return String(e.cause?.message || e.message); } };
    const { default: pg } = await import(${JSON.stringify(pathToFileURL(path.join(REPO, 'node_modules/pg/esm/index.mjs')).href)}).catch(async () => ({ default: (await import('node:module')).createRequire(${JSON.stringify(path.join(REPO, 'package.json'))})('pg') }));
    console.log('fetch a internet ->', await salir('https://example.com'));
    const c = new pg.Client({ host: 'aws-0.pooler.supabase.com', port: 6543, user: 'x', database: 'x' });
    console.log('pg a otra base ->', await c.connect().then(() => 'SALIÓ', (e) => e.message));
    process.exit(0);`;
  const r = spawnSync(process.execPath, ['--import', pathToFileURL(path.join(AQUI, 'soloLocal.mjs')).href, '--input-type=module', '-e', prueba], { encoding: 'utf8', cwd: VACIA, env: entornoLimpio({}) });
  console.log((r.stdout || '').trim());
  const py = spawnSync(PY, [path.join(AQUI, 'guarda_red.py'), path.join(AQUI, 'probar_guarda.py')], { encoding: 'utf8', cwd: VACIA, env: entornoLimpio({ PYTHONUTF8: '1' }) });
  console.log((py.stdout || py.stderr || '').trim());
};

const orden = process.argv[2];
if (orden === 'armar') {
  instalar();
  await levantarBase();
  const c = await conectarBase();
  await crearEstructura(c);
  const { sembrar } = await import(pathToFileURL(path.join(AQUI, 'datos_falsos.mjs')).href);
  const sesiones = await sembrar(c, LLAVE_FALSA);
  await c.end();
  fs.writeFileSync(SESIONES, JSON.stringify(sesiones, null, 2));
  await levantarServicios();
  sembrarMemoria(sesiones.usuarios.adminA);
  console.log(`Listo. Sesiones falsas en ${SESIONES}`);
} else if (orden === 'levantar') {
  await levantarBase();
  await levantarServicios();
} else if (orden === 'guarda') {
  comprobarGuarda();
} else if (orden === 'bajar') {
  await bajarServicios();
  if (fs.existsSync(BIN) && pgActivo()) spawnSync(path.join(BIN, 'pg_ctl.exe'), ['stop', '-m', 'fast', '-D', DATOS], { stdio: 'ignore' });
  console.log('Banco detenido.');
} else {
  console.log('Uso: node qa/ia/banco.mjs armar | levantar | guarda | bajar');
}
