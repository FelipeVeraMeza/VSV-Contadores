// Acceso de punta a punta, con el banco levantado: VSV AI directo (con la clave falsa),
// contra el backend y la base falsa de verdad. Nada simulado.
import fs from 'node:fs';
import path from 'node:path';

const S = JSON.parse(fs.readFileSync(path.join(process.env.LOCALAPPDATA, 'vsv-qa-ia', 'sesiones.json'), 'utf8')).usuarios;
const AI = 'http://127.0.0.1:8001';
const CLAVE = 'clave-de-prueba-local';
const AUDIO = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(4000)]).toString('base64');

const pedir = async (metodo, ruta, sesion, cuerpo) => {
  const r = await fetch(`${AI}${ruta}`, {
    method: metodo,
    headers: { 'Content-Type': 'application/json', 'x-vsv-ai-clave': CLAVE, ...(sesion ? { 'x-session-id': sesion } : {}) },
    ...(cuerpo ? { body: JSON.stringify(cuerpo) } : {}),
  });
  return { status: r.status, texto: await r.text() };
};

const rutas = [
  ['POST', '/api/resumen', { usuario: 'Alguien' }],
  ['POST', '/api/transcribir', { audio_base64: AUDIO, formato: 'audio/webm' }],
  ['POST', '/api/acciones/no-existe/confirmar'],
  ['POST', '/api/acciones/no-existe/cancelar'],
  ['DELETE', '/api/chat/un-hilo'],
  ['POST', '/api/entrenar'],
];
const quienes = [
  ['sesión inventada', '00000000-0000-4000-8000-000000000000'],
  ['sesión sin formato', 'cualquier-cosa'],
  ['consultor', S.consultor],
  ['cliente', S.cliente],
];

let bien = 0;
let total = 0;
for (const [metodo, ruta, cuerpo] of rutas) {
  for (const [nombre, sesion] of quienes) {
    const r = await pedir(metodo, ruta, sesion, cuerpo);
    total += 1;
    if (r.status === 403) bien += 1;
    else console.log(`  FALLA ${ruta} con ${nombre}: ${r.status}`);
  }
}
console.log(`Rechazos: ${bien}/${total} dieron 403`);

const admin = await pedir('POST', '/api/resumen', S.adminA, { usuario: 'Carla Demo' });
console.log('Administradora, resumen:', admin.status, /Buenas|Buenos/.test(admin.texto) ? 'con saludo' : admin.texto.slice(0, 120));
const adminBorrar = await pedir('DELETE', '/api/chat/un-hilo', S.adminA);
console.log('Administradora, borrar su hilo:', adminBorrar.status);
const adminTarjeta = await pedir('POST', '/api/acciones/no-existe/confirmar', S.adminA);
console.log('Administradora, tarjeta inexistente:', adminTarjeta.status);
const adminVoz = await pedir('POST', '/api/transcribir', S.adminA, { audio_base64: AUDIO, formato: 'audio/webm' });
console.log('Administradora, voz:', adminVoz.status, '(503 esperado: el banco no tiene proveedor de voz)');
