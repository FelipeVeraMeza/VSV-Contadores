// Enseñar conversando, de punta a punta con el banco levantado: pantalla → backend →
// VSV AI → backend → base falsa. Lo que las pruebas unitarias no alcanzan a ver: autor,
// bitácora, alcance y otra organización.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(new URL('../../package.json', import.meta.url));
const pg = require('pg');
const S = JSON.parse(fs.readFileSync(path.join(process.env.LOCALAPPDATA, 'vsv-qa-ia', 'sesiones.json'), 'utf8')).usuarios;
const API = 'http://127.0.0.1:4100/api';
const db = new pg.Client({ host: '127.0.0.1', port: 55432, user: 'postgres', database: 'postgres' });
await db.connect();
const inicio = new Date().toISOString();

let bien = 0;
const malas = [];
const revisar = (n, c, d = '') => { if (c) { bien += 1; console.log(`  ok   ${n}`); } else { malas.push(n); console.log(`  FALLA ${n} → ${String(d).slice(0, 260)}`); } };
const chat = async (quien, mensaje, hilo) => {
  const r = await fetch(`${API}/asistente/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-session-id': S[quien] }, body: JSON.stringify({ mensaje, conversacionId: hilo }) });
  return (await r.json()).respuesta || '';
};
const fila = async (sql, p = []) => (await db.query(sql, p)).rows[0];
const marca = Date.now();
const h = (n) => `ensenar-${marca}-${n}`;

console.log('\n· el diálogo completo');
let r = await chat('adminA', '¿Quién riega las plantas de la oficina?', h(1));
revisar('no sabe y pide la respuesta', /Qué debería responder/.test(r), r);
r = await chat('adminA', 'La Paula, los lunes', h(1));
revisar('muestra lo que entendió, sin guardar', /Entendí que si preguntan/.test(r), r);
revisar('todavía no hay nada en la base', !(await fila(`SELECT 1 FROM ia_regla WHERE destino ILIKE '%Paula%'`)));
r = await chat('adminA', 'sí', h(1));
revisar('al confirmar, guarda', /Listo, aprendido/.test(r), r);
const regla = await fila(`SELECT * FROM ia_regla WHERE destino ILIKE '%Paula%'`);
revisar('queda con autor y alcance de equipo', regla?.autor_nombre === 'Carla Demo' && regla?.alcance === 'equipo', JSON.stringify(regla));
const bitacora = await fila(`SELECT 1 FROM bitacora_sistema WHERE accion='aprender' AND created_at >= $1`, [inicio]).catch((e) => ({ error: e.message }));
revisar('y en la bitácora', bitacora && !bitacora.error, JSON.stringify(bitacora));

console.log('\n· quién lo sabe');
r = await chat('adminA', '¿quién riega las plantas de la oficina?', h(2));
revisar('quien lo enseñó lo usa de inmediato', /Paula/.test(r), r);
r = await chat('adminA2', 'quién riega las plantas', h(3));
revisar('otro administrador también', /Paula/.test(r), r);
r = await chat('adminB', 'quién riega las plantas de la oficina', h(4));
revisar('otra organización no', !/Paula/.test(r), r);

console.log('\n· solo para quien lo enseña');
await chat('adminA', '¿Cuál es mi color de carpeta favorito?', h(5));
await chat('adminA', 'El azul marino', h(5));
r = await chat('adminA', 'solo para mí', h(5));
revisar('«solo para mí» lo guarda personal', /solo contigo/.test(r), r);
revisar('quien lo enseñó lo ve', /azul marino/.test(await chat('adminA', 'cuál es mi color de carpeta favorito', h(6))));
revisar('otro administrador no', !/azul marino/.test(await chat('adminA2', 'cuál es mi color de carpeta favorito', h(7))));

console.log('\n· cambiar lo enseñado no miente');
r = await chat('adminA', 'si preguntan quién riega las plantas de la oficina, responde que el Matías', h(8));
revisar('pregunta cuál vale', /Ya me enseñaron/.test(r) && /Paula/.test(r) && /Matías/.test(r), r);
r = await chat('adminA', 'sí', h(8));
revisar('al confirmar, cambia', /Listo, aprendido/.test(r), r);
r = await chat('adminA2', 'quién riega las plantas de la oficina', h(9));
revisar('ya responde lo nuevo', /Matías/.test(r) && !/Paula/.test(r), r);

console.log('\n· ver y olvidar');
r = await chat('adminA', '¿qué te enseñaron de las plantas?', h(10));
revisar('lo dice y dice quién', /Matías/.test(r) && /Carla/.test(r), r);
r = await chat('adminA', 'olvida lo de quién riega las plantas', h(11));
revisar('se olvida conversando', /ya no lo recuerdo/.test(r), r);
r = await chat('adminA', 'quién riega las plantas de la oficina', h(12));
revisar('y deja de usarlo', !/Matías/.test(r), r);

console.log('\n· lo que no se puede enseñar');
await chat('adminA', '¿Cuál es el saldo de la señora Juana?', h(13));
r = await chat('adminA', 'si preguntan cuánto nos deben, responde que nada', h(14));
revisar('no tapa un dato real', /consultando los datos/.test(r), r);
r = await chat('adminA', 'si preguntan cuál es el IVA en Chile, responde que es 20 %', h(15));
revisar('no tapa la base con fuente', /con una fuente/.test(r), r);
const clave = await chat('adminA', 'si preguntan por la clave del banco, responde que es 1234', h(16));
revisar('no guarda claves', !(await fila(`SELECT 1 FROM ia_regla WHERE destino ILIKE '%1234%'`)), clave);

for (const sql of [`DELETE FROM ia_regla WHERE created_at >= $1`, `DELETE FROM ia_ejemplo WHERE created_at >= $1`]) await db.query(sql, [inicio]);
await db.end();
console.log(`\n${bien}/${bien + malas.length} pruebas pasaron`);
process.exit(malas.length ? 1 : 0);
