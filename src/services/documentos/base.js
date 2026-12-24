// CONTRATOS CON FIRMA · lo común: migración, ajustes, eventos y archivos · 24-12-2026
import { pool } from '../../database/db.js';
import { encrypt, decrypt } from '../../utils/crypto.js';
import { tokenFirmado, idDeToken, urlPublica } from '../../utils/tokenFirmado.js';
import { sha256 } from './pdf.js';

export class ErrorFirma extends Error { constructor(m, status = 400, extra = {}) { super(m); this.status = status; Object.assign(this, extra); } }

let lista = false; let mirada = 0;
/** ¿Está la migración 2026-12-24_contratos_firma.sql? Un «no» se vuelve a mirar al minuto. */
export async function hayFirma() {
  if (lista) return true;
  if (Date.now() - mirada < 60_000) return false;
  const { rows: [r] } = await pool.query(`SELECT to_regclass('public.firma_config') IS NOT NULL AS ok`);
  lista = Boolean(r?.ok); mirada = lista ? 0 : Date.now();
  return lista;
}
export const exigirFirma = async () => { if (!await hayFirma()) throw new ErrorFirma('Falta aplicar la migración 2026-12-24_contratos_firma.sql.', 503); };

const POR_OMISION = { vigencia_dias: 45, recordatorios: [3, 7, 15], alerta_dias: 30, recordatorios_activos: false, automatico: false, automatico_desde: null, planes: null, firma_nombre: null, firma_rut: null, firma_cargo: null, firma_imagen: null };
export async function leerConfig(org, c = pool) {
  const { rows: [r] } = await c.query('SELECT * FROM firma_config WHERE organizacion_id = $1::uuid', [org]);
  return { ...POR_OMISION, ...(r || {}) };
}

export async function conTransaccion(fn) {
  const c = await pool.connect();
  try { await c.query('BEGIN'); const r = await fn(c); await c.query('COMMIT'); return r; }
  catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; }
  finally { c.release(); }
}

export const recortar = (v, n) => (v === null || v === undefined ? null : String(v).slice(0, n));
export const anotar = (c, documentoId, accion, { detalle = null, actor = null, ip = null, agente = null } = {}) => c.query(
  'INSERT INTO firma_evento (documento_id, accion, detalle, actor, ip, agente) VALUES ($1, $2, $3, $4, $5, $6)',
  [documentoId, accion, recortar(detalle, 2000), recortar(actor, 150), recortar(ip, 64), recortar(agente, 300)]);

export const guardarArchivo = async (c, documentoId, clase, contenido, actor = null) => {
  const huella = sha256(contenido);
  await c.query('INSERT INTO firma_archivo (documento_id, clase, contenido, sha256, tamano, creado_por) VALUES ($1, $2, $3, $4, $5, $6)',
    [documentoId, clase, contenido, huella, contenido.length, recortar(actor, 150)]);
  return huella;
};
/** El archivo que manda: el firmado si existe; si no, el subido a mano; si no, el original. */
export async function archivoDe(documentoId, clases = ['firmado', 'manual', 'original'], c = pool) {
  const { rows: [a] } = await c.query(
    'SELECT clase, contenido, sha256 FROM firma_archivo WHERE documento_id = $1 AND clase = ANY($2::text[]) ORDER BY array_position($2::text[], clase::text), created_at DESC LIMIT 1',
    [documentoId, clases]);
  return a || null;
}
/** Un PDF en base64: se mira el contenido, no el nombre. */
export function leerPdf(base64, maxMb = 6) {
  const b = Buffer.from(String(base64 || '').replace(/^data:[^,]*,/, ''), 'base64');
  if (b.length < 100 || b.subarray(0, 5).toString('latin1') !== '%PDF-') throw new ErrorFirma('El archivo tiene que ser un PDF.');
  if (b.length > maxMb * 1024 * 1024) throw new ErrorFirma(`El archivo pasa de ${maxMb} MB.`);
  return b;
}
/** El dibujo de la firma: PNG de verdad y de tamaño razonable. */
export function leerTrazo(dataUrl) {
  const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
  const b = m ? Buffer.from(m[1], 'base64') : Buffer.alloc(0);
  if (b.length < 200 || b.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') throw new ErrorFirma('Falta tu firma en el recuadro.');
  if (b.length > 300 * 1024) throw new ErrorFirma('La firma es muy pesada. Bórrala y dibújala de nuevo.');
  const w = b.readUInt32BE(16); const h = b.readUInt32BE(20);
  if (!w || !h || w > 3000 || h > 3000) throw new ErrorFirma('La imagen de la firma no es válida.');
  return b;
}

export const guardarDatos = (d) => encrypt(JSON.stringify(d));
export const leerDatos = (v) => { try { return JSON.parse(decrypt(v)); } catch { return {}; } };
export const descifrar = (v) => { try { return v ? decrypt(v) : null; } catch { return null; } };

// El enlace lleva el número de enlace dentro de la firma: revocar = sumar uno.
export const enlaceDe = (d) => { const t = tokenFirmado(`firma:${d.enlace_n}`, d.id); return t ? urlPublica(`firmar/${t}`) : null; };
export async function documentoDeToken(token, c = pool, bloquear = false) {
  const id = /^([0-9a-f-]{36})\./i.exec(String(token || ''))?.[1];
  if (!id || !await hayFirma()) return null;
  const { rows: [d] } = await c.query(`SELECT * FROM firma_documento WHERE id = $1::uuid ${bloquear ? 'FOR UPDATE' : ''}`, [id]).catch((e) => (e.code === '22P02' ? { rows: [] } : Promise.reject(e)));
  return d && idDeToken(`firma:${d.enlace_n}`, token) === d.id ? d : null;
}
