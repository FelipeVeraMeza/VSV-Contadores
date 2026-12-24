// ============================================================================
// LA FIRMA DEL CLIENTE · página pública /firmar/<enlace> · 24-12-2026
// ----------------------------------------------------------------------------
// Sin cuenta: el enlace firmado identifica el contrato y un código enviado al
// correo de la ficha comprueba que quien firma tiene acceso a ese correo. Queda
// guardado quién, cuándo, desde dónde y la huella de lo que se le mostró.
// ============================================================================
import { randomInt, timingSafeEqual } from 'node:crypto';
import { pool } from '../../database/db.js';
import { cleanRut } from '../../lib/rut.js';
import { tokenFirmado } from '../../utils/tokenFirmado.js';
import { notificarA } from '../../utils/notificaciones.js';
import * as D from '../../lib/documentoFirma.js';
import { sha256 } from './pdf.js';
import { ErrorFirma, leerConfig, conTransaccion, anotar, guardarArchivo, archivoDe, leerPdf, leerTrazo, leerDatos, descifrar, documentoDeToken, recortar } from './base.js';
import { correoCodigo, mandar } from './correos.js';
import { armarPdf, enviarCopia } from './contratos.js';

const MINUTOS = 15; const INTENTOS = 5; const POR_HORA = 5; const ESPERA_S = 60;
export const TEXTO_ACEPTO = 'Leí el contrato completo y lo acepto. Firmo en representación de la empresa, con firma electrónica simple (Ley 19.799).';

const noSirve = () => { throw new ErrorFirma('Este enlace no sirve. Ábrelo desde el último correo que te mandamos, o respóndelo y te ayudamos.', 404, { estado: 'invalido' }); };
const buscar = async (token, c, bloquear) => (await documentoDeToken(token, c, bloquear)) || noSirve();
const vencido = (d) => Boolean(d.enlace_vence_at && new Date(d.enlace_vence_at) < new Date());
function exigirFirmable(d) {
  if (d.estado === 'firmado') throw new ErrorFirma('Este contrato ya está firmado.', 409);
  if (!D.FIRMABLES.includes(d.estado)) throw new ErrorFirma('Este contrato ya no se puede firmar. Responde el correo y te ayudamos.', 409);
  if (vencido(d)) throw new ErrorFirma('El enlace venció. Responde el correo y te mandamos otro.', 410);
}
const huellaCodigo = (d, codigo) => { const t = tokenFirmado(`codigo-firma:${codigo}`, d.id); if (!t) throw new ErrorFirma('No se puede firmar en este momento.', 503); return sha256(t); };
const iguales = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const origen = (o = {}) => ({ actor: 'Cliente', ip: o.ip, agente: o.agente });

const avisar = async (d, titulo, descripcion, prioridad = 'media') => {
  try {
    const { administradores } = await import('../bancos/avisos.js');
    await notificarA(await administradores(d.organizacion_id), { tipo: 'contrato_firma', organizacionId: d.organizacion_id, entidad: 'contrato', entidadId: d.id, titulo, descripcion, prioridad });
  } catch (e) { console.warn('⚠️ [CONTRATOS] No se pudo avisar:', e.message); }
};

export async function ver(token, o) {
  const d = await buscar(token);
  if (d.estado === 'enviado' && !vencido(d)) {
    const { rowCount } = await pool.query(`UPDATE firma_documento SET estado = 'visto', visto_at = COALESCE(visto_at, now()), updated_at = now() WHERE id = $1 AND estado = 'enviado'`, [d.id]);
    if (rowCount) { d.estado = 'visto'; await anotar(pool, d.id, 'visto', origen(o)); }
  }
  const v = leerDatos(d.datos_encrypted);
  const firmable = D.FIRMABLES.includes(d.estado) && !vencido(d);
  return {
    // El texto (que trae los RUT) viaja solo mientras se puede firmar: en el teléfono se lee mejor que un PDF.
    titulo: firmable && v._plantilla ? D.renderizar(v._plantilla.titulo, v)[0]?.texto : null, bloques: firmable && v._plantilla ? D.renderizar(v._plantilla.cuerpo, v) : [],
    codigo: d.codigo, empresa: d.razon_social, plan: d.plan_nombre, valor: d.precio_base ? D.pesos(d.precio_base) : null, firmante: d.firmante_nombre,
    correo: D.taparCorreo(d.correo), estado: firmable ? 'firmable' : D.FIRMABLES.includes(d.estado) ? 'vencido' : d.estado,
    vence: d.enlace_vence_at, firmado: d.firmado_at, prueba: d.es_prueba, observacion: d.estado === 'visto' ? d.observacion : null, fecha: v.fecha || null, acepto: TEXTO_ACEPTO,
  };
}

export async function pdf(token) {
  const d = await buscar(token);
  // El firmado se puede bajar 30 días más; después queda en el correo y en nuestro sistema.
  const cerrado = d.estado === 'firmado' ? vencido(d) && Date.now() - new Date(d.firmado_at).getTime() > 30 * 86_400_000 : vencido(d);
  if (cerrado || ['anulado', 'rechazado', 'por_revisar', 'generado', 'error_envio'].includes(d.estado)) noSirve();
  const a = await archivoDe(d.id, d.estado === 'firmado' ? undefined : ['original']);
  if (!a) throw new ErrorFirma('No encontramos el archivo.', 404);
  return { contenido: a.contenido, nombre: `${d.codigo}${d.estado === 'firmado' ? '-firmado' : ''}.pdf` };
}

export async function pedirCodigo(token, o) {
  const codigo = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const { d, fila } = await conTransaccion(async (c) => {
    const x = await buscar(token, c, true); exigirFirmable(x);
    const { rows: [h] } = await c.query(`SELECT count(*)::int AS n, max(created_at) AS ultimo FROM firma_codigo WHERE documento_id = $1 AND created_at > now() - interval '1 hour'`, [x.id]);
    const van = h.ultimo ? (Date.now() - new Date(h.ultimo).getTime()) / 1000 : Infinity;
    if (van < ESPERA_S) throw new ErrorFirma(`Ya te mandamos un código. Espera ${Math.ceil(ESPERA_S - van)} segundos para pedir otro.`, 429);
    if (h.n >= POR_HORA) throw new ErrorFirma('Pediste muchos códigos. Intenta de nuevo en una hora.', 429);
    // Solo sirve el último.
    await c.query('UPDATE firma_codigo SET vence_at = now() WHERE documento_id = $1 AND usado_at IS NULL AND vence_at > now()', [x.id]);
    const { rows: [f] } = await c.query(`INSERT INTO firma_codigo (documento_id, codigo_hash, vence_at) VALUES ($1, $2, now() + make_interval(mins => $3)) RETURNING id`, [x.id, huellaCodigo(x, codigo), MINUTOS]);
    return { d: x, fila: f.id };
  });
  try {
    await mandar({ para: d.correo, ...correoCodigo({ codigo, minutos: MINUTOS, titulo: 'Contrato de contabilidad' }), doc: d, guardarCuerpo: false });
  } catch (e) {
    await pool.query('UPDATE firma_codigo SET vence_at = now() WHERE id = $1', [fila]).catch(() => {});
    console.error('❌ [CONTRATOS] No salió el código:', e.message);
    throw new ErrorFirma('No pudimos mandar el código. Intenta de nuevo en un minuto.', 502);
  }
  await anotar(pool, d.id, 'codigo_enviado', { ...origen(o), detalle: `A ${D.taparCorreo(d.correo)}` });
  return { correo: D.taparCorreo(d.correo), minutos: MINUTOS };
}

const momento = (f) => `${new Date(f).toLocaleString('es-CL', { timeZone: 'America/Santiago', dateStyle: 'long', timeStyle: 'medium' })} (hora de Chile)`;

export async function firmar(token, x = {}, o) {
  if (x.acepta !== true) throw new ErrorFirma('Marca que leíste y aceptas el contrato.');
  const nombre = String(x.nombre || '').trim().replace(/\s+/g, ' ');
  if (nombre.length < 5 || nombre.length > 150) throw new ErrorFirma('Escribe tu nombre completo.');
  const trazo = leerTrazo(x.firma);
  const codigo = String(x.codigo || '').replace(/\D/g, '');
  if (codigo.length !== 6) throw new ErrorFirma('Escribe los 6 números del código.');

  const r = await conTransaccion(async (c) => {
    const d = await buscar(token, c, true); exigirFirmable(d);
    // Estos errores se DEVUELVEN en vez de lanzarse: el intento gastado tiene que quedar guardado.
    if (cleanRut(String(x.rut || '')) !== cleanRut(descifrar(d.firmante_rut_encrypted) || '-')) return { error: 'El RUT no es el del representante que figura en el contrato. Si cambió, usa «Hay un dato que corregir».' };
    const { rows: [k] } = await c.query('SELECT * FROM firma_codigo WHERE documento_id = $1 AND usado_at IS NULL AND vence_at > now() ORDER BY created_at DESC LIMIT 1 FOR UPDATE', [d.id]);
    if (!k) return { error: 'El código venció. Pide otro.' };
    if (k.intentos >= INTENTOS) return { error: 'Demasiados intentos. Pide otro código.' };
    if (!iguales(k.codigo_hash, huellaCodigo(d, codigo))) {
      await c.query('UPDATE firma_codigo SET intentos = intentos + 1 WHERE id = $1', [k.id]);
      await anotar(c, d.id, 'codigo_malo', origen(o));
      const quedan = INTENTOS - k.intentos - 1;
      return { error: quedan > 0 ? `El código no es correcto. Te quedan ${quedan} intento${quedan === 1 ? '' : 's'}.` : 'Demasiados intentos. Pide otro código.' };
    }
    await c.query('UPDATE firma_codigo SET usado_at = now() WHERE id = $1', [k.id]);
    const original = await archivoDe(d.id, ['original'], c);
    if (!original || sha256(original.contenido) !== d.sha256_original) throw new ErrorFirma('El documento no coincide con el que te mandamos. Responde el correo y te ayudamos.', 409);
    const v = leerDatos(d.datos_encrypted); const ahora = new Date();
    const { pdf: firmado } = await armarPdf(d, v, await leerConfig(d.organizacion_id, c), {
      trazo, conNuestra: true,
      constancia: {
        filas: [
          ['Documento', `${d.codigo} · versión ${d.plantilla_version || 1}`], ['Empresa', `${d.razon_social} · RUT ${v.rut_empresa}`],
          ['Firmó', `${nombre} · RUT ${v.rut_representante}`], ['Fecha y hora', momento(ahora)],
          ['Correo comprobado', `${d.correo}, con un código de un solo uso enviado el ${momento(k.created_at)}`],
          ['Aceptación', TEXTO_ACEPTO], ['Dirección IP', o?.ip || '—'], ['Dispositivo', recortar(o?.agente, 300) || '—'],
          ['Huella del documento original (SHA-256)', d.sha256_original],
        ],
        nota: 'Documento firmado con firma electrónica simple, conforme a la Ley N° 19.799 sobre documentos electrónicos. La huella identifica el texto exacto que se mostró antes de firmar; cualquier cambio posterior la altera. Simple Pyme conserva el original, este documento y el registro de cada paso.',
      },
    });
    const huella = await guardarArchivo(c, d.id, 'firmado', firmado, 'Cliente');
    await anotar(c, d.id, 'firmado', { ...origen(o), detalle: `${nombre}. Huella ${huella}` });
    await c.query(`UPDATE firma_documento SET estado = 'firmado', firmado_at = $2, sha256_final = $3, observacion = NULL, updated_at = now() WHERE id = $1`, [d.id, ahora, huella]);
    return { d, huella };
  });
  if (r.error) throw new ErrorFirma(r.error, 409);
  // La firma ya quedó: que falle el correo no la deshace. La copia también se descarga en la página.
  let copia = true;
  await enviarCopia(r.d.id).catch((e) => { copia = false; console.warn('⚠️ [CONTRATOS] Sin copia al cliente:', e.message); return anotar(pool, r.d.id, 'error_copia', { detalle: e.message }).catch(() => {}); });
  if (!r.d.es_prueba) await avisar(r.d, 'Contrato firmado', `${r.d.razon_social} firmó su contrato de contabilidad (${r.d.codigo}).`);
  return { estado: 'firmado', copia, huella: r.huella };
}

/** «Hay un dato que corregir» o «no quiero firmarlo». */
export async function responder(token, { tipo, texto } = {}, o) {
  const t = String(texto || '').trim();
  if (!['observado', 'rechazado'].includes(tipo)) throw new ErrorFirma('Opción no válida.');
  if (t.length < 5) throw new ErrorFirma('Cuéntanos brevemente el motivo.');
  const d = await conTransaccion(async (c) => {
    const x = await buscar(token, c, true); exigirFirmable(x);
    await c.query('UPDATE firma_documento SET estado = $2, observacion = $3, updated_at = now() WHERE id = $1', [x.id, tipo, recortar(t, 1000)]);
    await anotar(c, x.id, tipo, { ...origen(o), detalle: recortar(t, 1000) });
    return x;
  });
  if (!d.es_prueba) await avisar(d, tipo === 'observado' ? 'Un cliente pidió corregir su contrato' : 'Un cliente rechazó su contrato', `${d.razon_social}: ${recortar(t, 200)}`, 'alta');
  return { estado: tipo };
}

/** Firmado a mano o con firma avanzada: queda por validar. */
export async function subir(token, archivo, o) {
  const contenido = leerPdf(archivo);
  const d = await conTransaccion(async (c) => {
    const x = await buscar(token, c, true); exigirFirmable(x);
    const huella = await guardarArchivo(c, x.id, 'manual', contenido, 'Cliente');
    if (huella === x.sha256_original) throw new ErrorFirma('Ese es el contrato sin firmar. Sube el archivo ya firmado.');
    await c.query(`UPDATE firma_documento SET estado = 'por_validar', observacion = NULL, updated_at = now() WHERE id = $1`, [x.id]);
    await anotar(c, x.id, 'subido', { ...origen(o), detalle: `Huella ${huella}` });
    return x;
  });
  if (!d.es_prueba) await avisar(d, 'Contrato firmado por validar', `${d.razon_social} subió su contrato firmado: revísalo en CRM, Contratos.`, 'alta');
  return { estado: 'por_validar' };
}
