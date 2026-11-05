// Deja la base desechable como estaba: borra lo que una conversación creó o enseñó, para
// que no contamine a la siguiente. Uso: node limpiar.mjs <fecha ISO de inicio>
// Solo se conecta a la base falsa: el host está escrito acá.
import { createRequire } from 'node:module';

const require = createRequire(new URL('../../package.json', import.meta.url));
const pg = require('pg');
const desde = process.argv[2];
if (!desde) { console.error('Falta la fecha.'); process.exit(2); }
const c = new pg.Client({ host: '127.0.0.1', port: 55432, user: 'postgres', database: 'postgres' });
await c.connect();
const borrar = async (sql) => { try { await c.query(sql, [desde]); } catch (e) { console.error(e.message.slice(0, 160)); } };

for (const t of ['persona_correo', 'persona_telefono', 'persona_empresa', 'nota', 'persona_accion', 'persona_etiqueta', 'persona_estado_historial', 'persona_servicio_interes']) {
  await borrar(`DELETE FROM ${t} WHERE persona_id IN (SELECT id FROM persona WHERE created_at >= $1)`);
}
await borrar(`DELETE FROM nota WHERE created_at >= $1`);
await borrar(`DELETE FROM reunion_tarea WHERE reunion_id IN (SELECT id FROM reunion WHERE created_at >= $1)`);
await borrar(`DELETE FROM reunion_participante WHERE reunion_id IN (SELECT id FROM reunion WHERE created_at >= $1)`);
await borrar(`DELETE FROM reunion WHERE created_at >= $1`);
await borrar(`DELETE FROM tarea_colaborador WHERE tarea_id IN (SELECT id FROM tarea WHERE created_at >= $1)`);
await borrar(`DELETE FROM tarea WHERE created_at >= $1`);
await borrar(`DELETE FROM persona WHERE created_at >= $1`);
await borrar(`DELETE FROM notificacion WHERE created_at >= $1`);
await borrar(`DELETE FROM ia_regla WHERE created_at >= $1`);
await borrar(`DELETE FROM ia_conocimiento WHERE created_at >= $1`);
await borrar(`DELETE FROM ia_ejemplo WHERE created_at >= $1`);
await c.end();
