// Las dos páginas que abre un cliente desde su correo: «Me interesa» y «qué
// quiero recibir». Sin sesión (no tiene cuenta): vale la firma del enlace.
// Abrir la página NO hace nada: los antivirus abren los enlaces solos.
import { pool } from '../database/db.js';
import { leerTokenBaja } from './correos.controllers.js';
import { envioDe, firmaValida, registrarInteres } from '../services/correo/interes.js';

const ES_UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const pagina = (res, titulo, cuerpo, estado = 200) => res.status(estado).set('Cache-Control', 'no-store').type('html').send(`<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(titulo)}</title>
<style>body{margin:0;background:#faf7f2;color:#1f2937;font:16px/1.6 system-ui,-apple-system,'Segoe UI',sans-serif}main{max-width:460px;margin:8vh auto;padding:28px;background:#fff;border-top:4px solid #1fa34a;border-radius:10px}h1{font-size:22px;line-height:1.25;margin:0 0 10px}label{display:block;margin:16px 0 6px}input[type=text]{width:100%;box-sizing:border-box;padding:11px;font:inherit;border:1px solid #cbd5e1;border-radius:6px}button{margin-top:18px;min-height:46px;padding:0 22px;font:inherit;font-weight:600;color:#fff;background:#178a3d;border:0;border-radius:6px;cursor:pointer}</style></head>
<body><main><h1>${esc(titulo)}</h1>${cuerpo}</main></body></html>`);
const malo = (res) => pagina(res, 'Este enlace no es válido', '<p>Responde el correo que recibiste y te ayudamos.</p>', 400);
const falla = (res, e) => { console.error('❌ [CORREO PÚBLICO]', e.message); return pagina(res, 'No se pudo guardar', '<p>Intenta de nuevo en unos minutos o responde el correo.</p>', 500); };

const buscar = async (req) => {
  const { e, f } = req.query;
  return ES_UUID.test(String(e || '')) && firmaValida(e, f) ? envioDe(e) : null;
};
export const verInteres = async (req, res) => {
  try {
    if (!await buscar(req)) return malo(res);
    return pagina(res, '¿Quieres que te contactemos?', '<form method="post"><label for="h">¿Qué día y hora te acomoda? (opcional)</label><input type="text" id="h" name="horario" maxlength="200" placeholder="Ej: martes en la mañana"><button>Sí, contáctenme</button></form>');
  } catch (e) { return falla(res, e); }
};
export const confirmarInteres = async (req, res) => {
  try {
    const envio = await buscar(req);
    if (!envio) return malo(res);
    await registrarInteres(envio, String(req.body?.horario || '').trim().slice(0, 200) || null);
    return pagina(res, '¡Gracias! Te vamos a contactar', '<p>Ya le avisamos a nuestro equipo. Puedes cerrar esta página.</p>');
  } catch (e) { return falla(res, e); }
};

export const verPreferencias = async (req, res) => {
  if (!leerTokenBaja(req.query.t)) return malo(res);
  return pagina(res, '¿Qué quieres recibir?', `<p>Las facturas y los avisos de impuestos se siguen enviando.</p><form method="post"><label><input type="radio" name="ofertas" value="si" required> También ofertas y servicios nuevos</label><label><input type="radio" name="ofertas" value="no" required> Solo lo necesario, sin ofertas</label><button>Guardar</button></form>`);
};
export const guardarPreferencias = async (req, res) => {
  try {
    const d = leerTokenBaja(req.query.t);
    if (!d || !['si', 'no'].includes(req.body?.ofertas)) return malo(res);
    const si = req.body.ofertas === 'si';
    for (const correo of d.correos?.length ? d.correos : [d.correo]) await pool.query(
      `INSERT INTO correo_preferencia (organizacion_id, correo, ofertas, acepta_at) VALUES ($1, lower($2), $3, CASE WHEN $3 THEN now() END)
       ON CONFLICT (organizacion_id, lower(correo)) DO UPDATE SET ofertas = $3, acepta_at = CASE WHEN $3 THEN now() END, updated_at = now()`, [d.org, correo, si]);
    return pagina(res, 'Listo, quedó guardado', `<p>${si ? 'Te avisaremos cuando tengamos algo que te sirva.' : 'No te enviaremos más ofertas.'}</p>`);
  } catch (e) { return falla(res, e); }
};
