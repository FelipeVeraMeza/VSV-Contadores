// ============================================================================
// CONTRATOS DE CONTABILIDAD · lo que hace el equipo · 24-12-2026
// ----------------------------------------------------------------------------
// El valor del contrato es SIEMPRE el valor base de la plantilla (el tramo más
// bajo). Generar un contrato nunca cambia lo que se le factura al cliente.
// Sin plantilla aprobada, sin quién firma por nosotros o con un dato faltante, no
// se envía nada: solo se pueden hacer pruebas, que van marcadas.
// ============================================================================
import { randomInt } from 'node:crypto';
import { pool } from '../../database/db.js';
import { encrypt, generateHash } from '../../utils/crypto.js';
import { cleanRut, validateRut } from '../../lib/rut.js';
import { hoyChile, diaDe } from '../../lib/hoyChile.js';
import * as D from '../../lib/documentoFirma.js';
import { documentoPdf } from './pdf.js';
import {
  ErrorFirma, exigirFirma, leerConfig, conTransaccion, anotar, guardarArchivo, archivoDe, leerPdf, leerTrazo, guardarDatos, leerDatos, descifrar, enlaceDe, recortar,
} from './base.js';
import { correoFirma, correoCopia, mandar } from './correos.js';

const PIE = 'SIMPLE PYME';
export const rutVista = (r) => { const l = cleanRut(String(r || '')); const [n, dv] = l.includes('-') ? l.split('-') : [l.slice(0, -1), l.slice(-1)]; return n ? `${Number(n).toLocaleString('es-CL')}-${String(dv).toUpperCase()}` : ''; };
const quien = (u) => recortar(u?.nombre || 'Sistema', 150);

// ---------------------------------------------------------------------------
// Los clientes de contabilidad y su contrato
// ---------------------------------------------------------------------------
async function planesDeContabilidad(org, cfg, c = pool) {
  const { rows } = await c.query('SELECT id, nombre, precio_base FROM plan WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid ORDER BY nombre', [org]);
  const elegidos = cfg.planes?.length ? new Set(cfg.planes) : null;
  return rows.map((p) => ({ id: p.id, nombre: p.nombre, precioBase: Number(p.precio_base) || 0, incluido: elegidos ? elegidos.has(p.id) : !D.NO_ES_CONTABILIDAD.test(p.nombre) }));
}

const SQL_CLIENTES = `
  SELECT e.id, e.razon_social, e.tipo_cliente, e.rut_encrypted, e.rut_rep_encrypted, e.nombre_rep, e.email_corporativo, e.created_at,
         p.id AS plan_id, p.nombre AS plan, ep.inicio, ep.asignado_at, s.direccion, s.comuna, r.nombre AS rep2, r.rut_encrypted AS rutrep2,
         (c.web_password_encrypted IS NOT NULL) AS tiene_clave
    FROM empresa e
    JOIN LATERAL (SELECT ep.plan_id, ep.fecha_inicio AS inicio, ep.created_at AS asignado_at FROM empresa_plan ep
                   WHERE ep.empresa_id = e.id AND ep.fecha_termino IS NULL AND ep.plan_id = ANY($2::uuid[])
                   ORDER BY ep.principal DESC NULLS LAST, ep.created_at LIMIT 1) ep ON true
    JOIN plan p ON p.id = ep.plan_id
    LEFT JOIN empresa_credenciales c ON c.empresa_id = e.id
    LEFT JOIN LATERAL (SELECT direccion, comuna FROM sucursal WHERE empresa_id = e.id ORDER BY es_casa_matriz DESC NULLS LAST, created_at LIMIT 1) s ON true
    LEFT JOIN LATERAL (SELECT nombre, rut_encrypted FROM empresa_representante WHERE empresa_id = e.id ORDER BY principal DESC, orden LIMIT 1) r ON true
   WHERE e.organizacion_id IS NOT DISTINCT FROM $1::uuid AND e.activo IS NOT FALSE AND e.en_cartera IS NOT FALSE AND e.es_prueba IS NOT TRUE`;

function valoresDe(e, plantilla, cfg, hoy = hoyChile()) {
  const persona = String(e.tipo_cliente || '').toLowerCase() === 'persona';
  return {
    razon_social: e.razon_social || '', rut_empresa: rutVista(descifrar(e.rut_encrypted)), domicilio: e.direccion || '', comuna: e.comuna || '',
    representante: e.nombre_rep || e.rep2 || (persona ? e.razon_social : '') || '',
    rut_representante: rutVista(descifrar(e.rut_rep_encrypted) || descifrar(e.rutrep2) || (persona ? descifrar(e.rut_encrypted) : '')),
    correo: D.primerCorreo(e.email_corporativo) || '', plan: e.plan || '',
    valor: Number(plantilla?.precio_base) > 0 ? D.pesos(plantilla.precio_base) : '',
    fecha: D.fechaLarga(hoy), inicio_servicio: D.fechaLarga(e.inicio ? diaDe(e.inicio) : hoy),
    firmante_empresa: cfg.firma_nombre || '', rut_firmante_empresa: rutVista(cfg.firma_rut),
  };
}
const RUT_MALO = (v) => ['rut_empresa', 'rut_representante'].filter((k) => v[k] && !validateRut(cleanRut(v[k])));

const plantillaPara = async (c, org, planId, estados = ['aprobada']) => (await c.query(
  `SELECT * FROM firma_plantilla WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid AND tipo = $2 AND estado = ANY($3::text[])
      AND (plan_id = $4::uuid OR plan_id IS NULL) ORDER BY (plan_id IS NOT NULL) DESC, (estado = 'aprobada') DESC LIMIT 1`, [org, D.TIPO, estados, planId])).rows[0] || null;

const verDoc = (d) => (d ? {
  id: d.id, codigo: d.codigo, estado: d.estado, plan: d.plan_nombre, planId: d.plan_id, motivo: d.motivo, manual: d.firma_manual, prueba: d.es_prueba,
  correo: d.correo, firmante: d.firmante_nombre, version: d.plantilla_version, creado: d.created_at, enviado: d.enviado_at, visto: d.visto_at,
  firmado: d.firmado_at, vence: d.enlace_vence_at, recordatorios: d.recordatorios, observacion: d.observacion, revisadoPor: d.revisado_por, razonSocial: d.razon_social,
} : null);

export async function listar(org, { hoy = hoyChile() } = {}) {
  await exigirFirma();
  const cfg = await leerConfig(org);
  const planes = await planesDeContabilidad(org, cfg);
  const incluidos = planes.filter((p) => p.incluido).map((p) => p.id);
  const { rows: clientes } = await pool.query(`${SQL_CLIENTES} ORDER BY e.razon_social`, [org, incluidos]);
  const { rows: docs } = await pool.query(
    `SELECT DISTINCT ON (empresa_id) * FROM (
       SELECT d.*, CASE WHEN estado = ANY($3::text[]) THEN 0 WHEN estado = 'firmado' THEN 1 ELSE 2 END AS orden
         FROM firma_documento d WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid AND tipo = $2 AND NOT es_prueba AND empresa_id IS NOT NULL) x
      ORDER BY empresa_id, orden, created_at DESC`, [org, D.TIPO, D.VIVOS]);
  const { rows: plantillas } = await pool.query(
    `SELECT id, plan_id, version, titulo, cuerpo, precio_base, estado, aprobada_por, aprobada_at, updated_at FROM firma_plantilla
      WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid AND tipo = $2 AND estado <> 'retirada'`, [org, D.TIPO]);
  const de = new Map(docs.map((d) => [d.empresa_id, d]));
  const aprobada = (planId) => plantillas.find((p) => p.estado === 'aprobada' && p.plan_id === planId) || plantillas.find((p) => p.estado === 'aprobada' && !p.plan_id) || null;
  const items = clientes.map((e) => {
    const p = aprobada(e.plan_id);
    const v = valoresDe(e, p, cfg, hoy);
    // La falta de plantilla o de firmante es nuestra, no un dato del cliente: va aparte.
    const faltan = D.faltantes({ ...v, valor: v.valor || '—x', firmante_empresa: 'x', rut_firmante_empresa: 'x' }, p?.cuerpo).concat(RUT_MALO(v));
    const d = de.get(e.id) || null;
    const conContrato = d && (D.VIVOS.includes(d.estado) || d.estado === 'firmado');
    return {
      empresaId: e.id, empresa: e.razon_social, rut: v.rut_empresa, plan: e.plan, planId: e.plan_id, conPlantilla: Boolean(p), tieneClave: e.tiene_clave,
      datos: { domicilio: v.domicilio, comuna: v.comuna, representante: v.representante, rutRepresentante: v.rut_representante, correo: v.correo },
      faltan: [...new Set(faltan)].map((k) => D.nombreVariable(k)),
      estado: conContrato ? d.estado : (faltan.length ? 'datos_pendientes' : (d?.estado || 'sin_contrato')),
      cambioPlan: Boolean(d?.estado === 'firmado' && d.plan_id && d.plan_id !== e.plan_id), doc: verDoc(d),
    };
  });
  const cuenta = {}; for (const i of items) cuenta[i.estado] = (cuenta[i.estado] || 0) + 1;
  const firmados = items.filter((i) => i.estado === 'firmado').length;
  return {
    items,
    // Lista de pares y no un objeto: el cliente de la API cambia las claves con guion bajo.
    resumen: { total: items.length, firmados, porcentaje: items.length ? Math.round((firmados / items.length) * 100) : 0, completos: items.filter((i) => !i.faltan.length).length, porEstado: Object.entries(cuenta).map(([estado, n]) => ({ estado, n })) },
    planes: planes.map((p) => ({ ...p, clientes: items.filter((i) => i.planId === p.id).length })),
    plantillas: plantillas.map((p) => ({ id: p.id, planId: p.plan_id, version: p.version, titulo: p.titulo, cuerpo: p.cuerpo, precioBase: Number(p.precio_base) || null, estado: p.estado, aprobadaPor: p.aprobada_por, aprobadaAt: p.aprobada_at, updatedAt: p.updated_at })),
    config: verConfig(cfg),
  };
}

const verConfig = (c) => ({
  vigenciaDias: c.vigencia_dias, recordatorios: c.recordatorios, alertaDias: c.alerta_dias, recordatoriosActivos: c.recordatorios_activos, automatico: c.automatico,
  automaticoDesde: c.automatico_desde, firmaNombre: c.firma_nombre || '', firmaRut: rutVista(c.firma_rut), firmaCargo: c.firma_cargo || '', tieneImagen: Boolean(c.firma_imagen),
});

// ---------------------------------------------------------------------------
// Plantillas y ajustes
// ---------------------------------------------------------------------------
async function planDe(c, org, planId) {
  if (!planId) return null;
  const { rows: [p] } = await c.query('SELECT id FROM plan WHERE id = $1::uuid AND organizacion_id IS NOT DISTINCT FROM $2::uuid', [planId, org]);
  if (!p) throw new ErrorFirma('No existe ese plan.', 404);
  return p.id;
}
/** Guarda el borrador. La aprobada no se toca: sigue vigente hasta aprobar la nueva. */
export async function guardarPlantilla(org, { planId = null, titulo, cuerpo, precioBase }, usuario) {
  await exigirFirma();
  const t = String(titulo || '').trim(); const x = String(cuerpo || '').trim(); const precio = Number(precioBase);
  if (!t || t.length > 200) throw new ErrorFirma('Escribe un título de hasta 200 letras.');
  if (!x || x.length > 60_000) throw new ErrorFirma('Escribe el texto del contrato (hasta 60.000 letras).');
  return conTransaccion(async (c) => {
    const plan = await planDe(c, org, planId);
    const { rows: [p] } = await c.query(
      `INSERT INTO firma_plantilla (organizacion_id, tipo, plan_id, version, titulo, cuerpo, precio_base, creada_por)
       VALUES ($1::uuid, $2::varchar, $3::uuid, (SELECT COALESCE(max(version), 0) + 1 FROM firma_plantilla WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid AND tipo = $2::varchar AND plan_id IS NOT DISTINCT FROM $3::uuid AND estado <> 'borrador'), $4, $5, $6, $7)
       ON CONFLICT (organizacion_id, tipo, plan_id, estado) WHERE estado IN ('borrador', 'aprobada')
       DO UPDATE SET titulo = EXCLUDED.titulo, cuerpo = EXCLUDED.cuerpo, precio_base = EXCLUDED.precio_base, creada_por = EXCLUDED.creada_por, updated_at = now()
       RETURNING id, version`, [org, D.TIPO, plan, t, x, precio > 0 ? precio : null, quien(usuario)]);
    return { id: p.id, version: p.version, problemas: D.problemasDePlantilla({ titulo: t, cuerpo: x, precioBase: precio }) };
  });
}
export async function aprobarPlantilla(org, id, usuario) {
  await exigirFirma();
  return conTransaccion(async (c) => {
    const { rows: [p] } = await c.query(`SELECT * FROM firma_plantilla WHERE id = $1::uuid AND organizacion_id IS NOT DISTINCT FROM $2::uuid FOR UPDATE`, [id, org]);
    if (!p) throw new ErrorFirma('No existe esa plantilla.', 404);
    if (p.estado !== 'borrador') throw new ErrorFirma('Esa versión ya no es un borrador.', 409);
    const problemas = D.problemasDePlantilla({ titulo: p.titulo, cuerpo: p.cuerpo, precioBase: p.precio_base });
    if (problemas.length) throw new ErrorFirma(`Todavía no se puede aprobar. ${problemas.join(' ')}`, 409, { problemas });
    await c.query(`UPDATE firma_plantilla SET estado = 'retirada', updated_at = now() WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid AND tipo = $2 AND plan_id IS NOT DISTINCT FROM $3::uuid AND estado = 'aprobada'`, [org, p.tipo, p.plan_id]);
    await c.query(`UPDATE firma_plantilla SET estado = 'aprobada', aprobada_por = $2, aprobada_at = now(), updated_at = now() WHERE id = $1`, [p.id, quien(usuario)]);
    return { id: p.id, version: p.version };
  });
}
/** La vista previa: con los datos de un cliente o con los de ejemplo. */
export async function vistaPlantilla(org, { titulo, cuerpo, precioBase, planId = null, empresaId = null }) {
  const hoy = hoyChile(); let valores = { ...D.EJEMPLO, fecha: D.fechaLarga(hoy), valor: Number(precioBase) > 0 ? D.pesos(precioBase) : D.EJEMPLO.valor };
  if (empresaId) { const cfg = await leerConfig(org); const [e] = await clientesDe(pool, org, cfg, [empresaId]); if (!e) throw new ErrorFirma('No existe ese cliente.', 404); valores = valoresDe(e, { precio_base: precioBase }, cfg, hoy); }
  else if (planId) { const { rows: [p] } = await pool.query('SELECT nombre FROM plan WHERE id = $1::uuid AND organizacion_id IS NOT DISTINCT FROM $2::uuid', [planId, org]); valores.plan = p?.nombre || valores.plan; }
  const texto = String(cuerpo || '').slice(0, 60_000);
  return documentoPdf({
    titulo: recortar(String(titulo || 'Contrato').replace(/\{\{.*?\}\}/g, ''), 200), bloques: D.renderizar(texto, valores, { tolerante: true }), codigo: 'VISTA PREVIA', fecha: hoy, pie: PIE, marca: 'VISTA PREVIA',
    partes: [{ nombre: valores.firmante_empresa || '[Quién firma por nosotros]', rut: valores.rut_firmante_empresa, cargo: 'Simple Pyme' }, { nombre: valores.representante || '[Representante]', rut: valores.rut_representante, cargo: valores.razon_social }],
  });
}

export async function guardarConfig(org, x = {}, usuario) {
  await exigirFirma();
  const antes = await leerConfig(org);
  const n = (v, min, max, que) => { const y = Number(v); if (!Number.isInteger(y) || y < min || y > max) throw new ErrorFirma(`${que}: un número entre ${min} y ${max}.`); return y; };
  const vigencia = n(x.vigenciaDias ?? antes.vigencia_dias, 1, 365, 'Días que sirve el enlace');
  const alerta = n(x.alertaDias ?? antes.alerta_dias, 1, 365, 'Días para la alerta');
  const plazos = x.recordatorios === undefined ? antes.recordatorios : D.leerPlazos(x.recordatorios);
  const rut = x.firmaRut === undefined ? antes.firma_rut : (String(x.firmaRut || '').trim() ? cleanRut(String(x.firmaRut)) : null);
  if (rut && !validateRut(rut)) throw new ErrorFirma('El RUT de quien firma no es válido.');
  const imagen = x.firmaImagen === undefined ? antes.firma_imagen : (x.firmaImagen ? leerTrazo(x.firmaImagen) : null);
  const automatico = x.automatico === undefined ? antes.automatico : x.automatico === true;
  const recordar = x.recordatoriosActivos === undefined ? antes.recordatorios_activos : x.recordatoriosActivos === true;
  let planes = antes.planes;
  if (Array.isArray(x.planes)) {
    const { rows } = await pool.query('SELECT id FROM plan WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid AND id::text = ANY($2::text[])', [org, x.planes.map(String)]);
    planes = rows.length ? rows.map((r) => r.id) : null;
  }
  const nombre = x.firmaNombre === undefined ? antes.firma_nombre : recortar(String(x.firmaNombre || '').trim(), 150) || null;
  const cargo = x.firmaCargo === undefined ? antes.firma_cargo : recortar(String(x.firmaCargo || '').trim(), 100) || null;
  if (automatico && !(nombre && rut)) throw new ErrorFirma('Antes de encender el envío automático falta quién firma por nosotros.', 409);
  await pool.query(
    `INSERT INTO firma_config (organizacion_id, vigencia_dias, recordatorios, alerta_dias, recordatorios_activos, automatico, automatico_desde, planes, firma_nombre, firma_rut, firma_cargo, firma_imagen, updated_por)
     VALUES ($1::uuid, $2, $3::int[], $4, $5, $6, CASE WHEN $6 THEN now() END, $7::uuid[], $8, $9, $10, $11, $12)
     ON CONFLICT (organizacion_id) DO UPDATE SET vigencia_dias = $2, recordatorios = $3::int[], alerta_dias = $4, recordatorios_activos = $5, automatico = $6,
       automatico_desde = CASE WHEN $6 AND NOT firma_config.automatico THEN now() WHEN $6 THEN firma_config.automatico_desde END,
       planes = $7::uuid[], firma_nombre = $8, firma_rut = $9, firma_cargo = $10, firma_imagen = $11, updated_por = $12, updated_at = now()`,
    [org, vigencia, plazos, alerta, recordar, automatico, planes, nombre, rut, cargo, imagen, quien(usuario)]);
  return verConfig(await leerConfig(org));
}

// ---------------------------------------------------------------------------
// Generar
// ---------------------------------------------------------------------------
async function clientesDe(c, org, cfg, ids) {
  const incluidos = (await planesDeContabilidad(org, cfg, c)).filter((p) => p.incluido).map((p) => p.id);
  return (await c.query(`${SQL_CLIENTES} AND e.id = ANY($3::uuid[])`, [org, incluidos, ids])).rows;
}
const nuevoCodigo = (prueba) => `${prueba ? 'PRUEBA' : 'CC'}-${hoyChile().slice(0, 4)}-${String(randomInt(0, 1e8)).padStart(8, '0')}`;
const partesDe = (v, cfg, { trazo = null, conNuestra = false } = {}) => [
  { nombre: v.firmante_empresa, rut: v.rut_firmante_empresa, cargo: cfg.firma_cargo || 'Simple Pyme', imagen: conNuestra ? cfg.firma_imagen || null : null },
  { nombre: v.representante, rut: v.rut_representante, cargo: v.razon_social, imagen: trazo },
];
/** El texto sale de la copia congelada en el propio contrato: un borrador que cambia no cambia lo ya mostrado. */
export const armarPdf = (d, v, cfg, extra = {}) => documentoPdf({
  titulo: D.renderizar(v._plantilla.titulo, v)[0]?.texto || v._plantilla.titulo, bloques: D.renderizar(v._plantilla.cuerpo, v), codigo: d.codigo, version: v._plantilla.version,
  fecha: diaDe(d.fecha_contrato), pie: `${PIE} · ${v.razon_social}`, marca: d.es_prueba ? 'PRUEBA · SIN VALIDEZ' : null, partes: partesDe(v, cfg, extra), constancia: extra.constancia || null,
});

/** Las pruebas van solo al correo de quien las pide. */
export const correoDeUsuario = async (id) => descifrar((await pool.query('SELECT email_encrypted FROM usuario WHERE id = $1 AND activo', [id])).rows[0]?.email_encrypted);

/** Uno. `prueba`: marcado, va a tu correo y no cuenta. `reemplazar`: anula el que está en curso. */
export async function generar(org, empresaId, usuario, { reemplazar = false, prueba = false, correoPrueba = null, motivo = null, hoy = hoyChile() } = {}) {
  await exigirFirma();
  try {
    return await conTransaccion(async (c) => {
      await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`firma:${empresaId}`]);
      const cfg = await leerConfig(org, c);
      const [e] = await clientesDe(c, org, cfg, [empresaId]);
      if (!e) throw new ErrorFirma('No es un cliente activo con plan de contabilidad.', 404);
      const p = await plantillaPara(c, org, e.plan_id, prueba ? ['aprobada', 'borrador'] : ['aprobada']);
      if (!p) throw new ErrorFirma(`El plan ${e.plan} no tiene una plantilla aprobada.`, 409);
      const v = valoresDe(e, p, cfg, hoy);
      if (prueba) {
        const para = D.primerCorreo(correoPrueba);
        if (!para) throw new ErrorFirma('Tu usuario no tiene un correo para mandarte la prueba.');
        // En la prueba lo que falta se rellena con el ejemplo y el correo es el tuyo.
        for (const x of D.VARIABLES) if (!v[x.clave]) v[x.clave] = x.ejemplo;
        v.correo = para;
      } else {
        const faltan = [...new Set([...D.faltantes(v, p.cuerpo), ...RUT_MALO(v)])];
        if (!cfg.firma_nombre || !cfg.firma_rut) faltan.push('firmante_empresa');
        if (faltan.length) throw new ErrorFirma(`Faltan datos: ${[...new Set(faltan)].map(D.nombreVariable).join(', ')}.`, 409, { faltan });
        const { rows: ant } = await c.query(`SELECT id, codigo, estado, plan_id FROM firma_documento WHERE empresa_id = $1 AND tipo = $2 AND NOT es_prueba AND (estado = 'firmado' OR estado = ANY($3::text[])) FOR UPDATE`, [e.id, D.TIPO, D.VIVOS]);
        const vivo = ant.find((x) => x.estado !== 'firmado');
        if (vivo && !reemplazar) throw new ErrorFirma(`Ya tiene un contrato en curso (${vivo.codigo}).`, 409);
        if (vivo && !D.puede('regenerar', vivo.estado)) throw new ErrorFirma('El cliente subió un contrato firmado: valídalo o devuélvelo antes de hacer otro.', 409);
        if (!vivo && ant.some((x) => x.plan_id === e.plan_id) && !reemplazar) throw new ErrorFirma('Ya tiene firmado el contrato de este plan.', 409);
        if (vivo) { await c.query(`UPDATE firma_documento SET estado = 'anulado', updated_at = now() WHERE id = $1`, [vivo.id]); await anotar(c, vivo.id, 'anulado', { detalle: 'Se reemplazó por uno nuevo.', actor: quien(usuario) }); }
        motivo = motivo || (ant.some((x) => x.estado === 'firmado') ? 'cambio_plan' : 'actual');
      }
      v._plantilla = { titulo: p.titulo, cuerpo: p.cuerpo, version: p.version };
      const { rows: [d] } = await c.query(
        `INSERT INTO firma_documento (organizacion_id, tipo, codigo, empresa_id, razon_social, plan_id, plan_nombre, plantilla_id, plantilla_version, motivo, estado, datos_encrypted, precio_base, correo, firmante_nombre, firmante_rut_encrypted, fecha_contrato, es_prueba, creado_por)
         VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17::date, $18, $19) RETURNING *`,
        [org, D.TIPO, nuevoCodigo(prueba), e.id, e.razon_social, e.plan_id, e.plan, p.id, p.version, prueba ? 'prueba' : motivo, prueba ? 'generado' : 'por_revisar',
          guardarDatos(v), p.precio_base, v.correo, v.representante, encrypt(cleanRut(v.rut_representante)), hoy, prueba, quien(usuario)]);
      const { pdf } = await armarPdf(d, v, cfg);
      const huella = await guardarArchivo(c, d.id, 'original', pdf, quien(usuario));
      await c.query('UPDATE firma_documento SET sha256_original = $2 WHERE id = $1', [d.id, huella]);
      await anotar(c, d.id, 'generado', { detalle: `Plantilla versión ${p.version}. Valor base ${v.valor}.`, actor: quien(usuario) });
      return verDoc({ ...d, sha256_original: huella });
    });
  } catch (err) {
    if (err.code === '23505') throw new ErrorFirma('Ya tiene un contrato en curso.', 409);
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Moverlo
// ---------------------------------------------------------------------------
async function mio(c, org, id) {
  const { rows: [d] } = await c.query('SELECT * FROM firma_documento WHERE id = $1::uuid AND organizacion_id IS NOT DISTINCT FROM $2::uuid FOR UPDATE', [id, org]);
  if (!d) throw new ErrorFirma('No existe ese contrato.', 404);
  return d;
}
const exigir = (accion, d) => { if (!D.puede(accion, d.estado)) throw new ErrorFirma(`Está «${D.ESTADOS[d.estado]}»: no se puede hacer eso.`, 409); };

export async function aprobar(org, id, usuario) {
  await exigirFirma();
  return conTransaccion(async (c) => {
    const d = await mio(c, org, id); exigir('aprobar', d);
    await c.query(`UPDATE firma_documento SET estado = 'generado', revisado_por = $2, revisado_at = now(), updated_at = now() WHERE id = $1`, [d.id, quien(usuario)]);
    await anotar(c, d.id, 'aprobado', { actor: quien(usuario) });
    return { id: d.id, estado: 'generado' };
  });
}

/** Manda (o reenvía) el correo. El estado cambia solo si el correo salió. */
export async function enviar(org, id, usuario, { recordatorio = false } = {}) {
  await exigirFirma();
  const cfg = await leerConfig(org);
  const d = await conTransaccion(async (c) => {
    const x = await mio(c, org, id); exigir('enviar', x);
    if (!x.correo) throw new ErrorFirma('No tiene correo.', 409);
    // Dos clics seguidos no mandan dos correos.
    if (!recordatorio && x.enviado_at && Date.now() - new Date(x.updated_at).getTime() < 20_000 && x.estado === 'enviado') throw new ErrorFirma('Se acaba de enviar.', 409);
    const { rows: [y] } = await c.query(
      `UPDATE firma_documento SET enlace_vence_at = CASE WHEN $3 THEN enlace_vence_at ELSE now() + make_interval(days => $2) END, updated_at = now() WHERE id = $1 RETURNING *`, [x.id, cfg.vigencia_dias, recordatorio]);
    return y;
  });
  const enlace = enlaceDe(d);
  if (!enlace) throw new ErrorFirma('El servidor no puede armar enlaces seguros (falta ENLACES_SECRETO).', 503);
  const correo = correoFirma({ motivo: d.motivo, plan: d.plan_nombre, enlace, vence: d.enlace_vence_at, recordatorio, prueba: d.es_prueba });
  try {
    await mandar({ para: d.correo, ...correo, doc: d });
  } catch (e) {
    await conTransaccion(async (c) => {
      if (!recordatorio) await c.query(`UPDATE firma_documento SET estado = CASE WHEN enviado_at IS NULL THEN 'error_envio' ELSE estado END, observacion = $2, updated_at = now() WHERE id = $1 AND estado = ANY($3::text[])`, [d.id, recortar(e.message, 300), ['generado', 'error_envio', 'enviado', 'visto']]);
      await anotar(c, d.id, 'error_envio', { detalle: e.message, actor: quien(usuario) });
    });
    throw new ErrorFirma(`No salió el correo: ${recortar(e.message, 160)}`, 502);
  }
  await conTransaccion(async (c) => {
    await c.query(`UPDATE firma_documento SET estado = CASE WHEN estado IN ('generado', 'error_envio') THEN 'enviado' ELSE estado END, enviado_at = CASE WHEN $2 THEN enviado_at ELSE now() END,
      recordatorios = CASE WHEN $2 THEN recordatorios + 1 ELSE 0 END, recordatorio_at = CASE WHEN $2 THEN now() END, alerta_at = CASE WHEN $2 THEN alerta_at END, observacion = NULL, updated_at = now()
      WHERE id = $1 AND estado = ANY($3::text[])`, [d.id, recordatorio, ['generado', 'error_envio', 'enviado', 'visto']]);
    await anotar(c, d.id, recordatorio ? 'recordatorio' : 'enviado', { detalle: `A ${d.correo}`, actor: quien(usuario) });
  });
  return { id: d.id, estado: 'enviado', para: d.correo };
}

export async function anular(org, id, usuario, motivo = '') {
  await exigirFirma();
  return conTransaccion(async (c) => {
    const d = await mio(c, org, id);
    if (d.estado === 'firmado') throw new ErrorFirma('Un contrato firmado no se anula: haz uno nuevo o un anexo.', 409);
    exigir('anular', d);
    await c.query(`UPDATE firma_documento SET estado = 'anulado', enlace_n = enlace_n + 1, observacion = $2, updated_at = now() WHERE id = $1`, [d.id, recortar(motivo, 500)]);
    await anotar(c, d.id, 'anulado', { detalle: motivo, actor: quien(usuario) });
    return { id: d.id, estado: 'anulado' };
  });
}
/** El enlace que ya se mandó deja de servir; queda listo para enviar otro. */
export async function revocar(org, id, usuario) {
  await exigirFirma();
  return conTransaccion(async (c) => {
    const d = await mio(c, org, id); exigir('revocar', d);
    await c.query(`UPDATE firma_documento SET estado = 'generado', enlace_n = enlace_n + 1, enlace_vence_at = NULL, updated_at = now() WHERE id = $1`, [d.id]);
    await anotar(c, d.id, 'enlace_revocado', { actor: quien(usuario) });
    return { id: d.id, estado: 'generado' };
  });
}

/** Lo que el cliente subió firmado a mano: se acepta o se le devuelve. */
export async function validarManual(org, id, usuario, { aceptar, motivo = '' }) {
  await exigirFirma();
  const d = await conTransaccion(async (c) => {
    const x = await mio(c, org, id); exigir('validar', x);
    if (!aceptar) {
      if (!String(motivo).trim()) throw new ErrorFirma('Escribe qué hay que corregir.');
      await c.query(`UPDATE firma_documento SET estado = 'enviado', observacion = $2, updated_at = now() WHERE id = $1`, [x.id, recortar(motivo, 500)]);
      await anotar(c, x.id, 'devuelto', { detalle: motivo, actor: quien(usuario) });
      return null;
    }
    const { rows: [a] } = await c.query(`SELECT sha256 FROM firma_archivo WHERE documento_id = $1 AND clase = 'manual' ORDER BY created_at DESC LIMIT 1`, [x.id]);
    if (!a) throw new ErrorFirma('No hay un archivo subido.', 409);
    const { rows: [y] } = await c.query(`UPDATE firma_documento SET estado = 'firmado', firma_manual = true, firmado_at = now(), sha256_final = $2, observacion = NULL, updated_at = now() WHERE id = $1 RETURNING *`, [x.id, a.sha256]);
    await anotar(c, x.id, 'firmado', { detalle: 'Firma a mano, validada por el equipo.', actor: quien(usuario) });
    return y;
  });
  if (d) await enviarCopia(d.id).catch((e) => console.warn('⚠️ [CONTRATOS] Sin copia al cliente:', e.message));
  return { id, estado: d ? 'firmado' : 'enviado' };
}

/** Un contrato que ya estaba firmado en papel o PDF: se carga directo como firmado. */
export async function cargarFirmado(org, empresaId, usuario, { archivo, fecha }) {
  await exigirFirma();
  const pdf = leerPdf(archivo); const hoy = hoyChile(); const dia = diaDe(fecha || hoy);
  if (!dia || dia > hoy) throw new ErrorFirma('La fecha de la firma no es válida.');
  return conTransaccion(async (c) => {
    await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`firma:${empresaId}`]);
    const cfg = await leerConfig(org, c); const [e] = await clientesDe(c, org, cfg, [empresaId]);
    if (!e) throw new ErrorFirma('No es un cliente activo con plan de contabilidad.', 404);
    const { rows: [vivo] } = await c.query(`SELECT codigo FROM firma_documento WHERE empresa_id = $1 AND tipo = $2 AND NOT es_prueba AND estado = ANY($3::text[])`, [e.id, D.TIPO, D.VIVOS]);
    if (vivo) throw new ErrorFirma(`Tiene un contrato en curso (${vivo.codigo}): anúlalo antes.`, 409);
    const v = valoresDe(e, null, cfg, dia);
    const { rows: [d] } = await c.query(
      `INSERT INTO firma_documento (organizacion_id, tipo, codigo, empresa_id, razon_social, plan_id, plan_nombre, motivo, estado, correo, firmante_nombre, fecha_contrato, creado_por)
       VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, 'actual', 'por_validar', $8, $9, $10::date, $11) RETURNING *`,
      [org, D.TIPO, nuevoCodigo(false), e.id, e.razon_social, e.plan_id, e.plan, v.correo || null, v.representante || null, dia, quien(usuario)]);
    const huella = await guardarArchivo(c, d.id, 'manual', pdf, quien(usuario));
    await c.query(`UPDATE firma_documento SET estado = 'firmado', firma_manual = true, firmado_at = ($2::date + time '12:00') AT TIME ZONE 'America/Santiago', sha256_final = $3 WHERE id = $1`, [d.id, dia, huella]);
    await anotar(c, d.id, 'cargado', { detalle: `Contrato firmado el ${dia.split('-').reverse().join('-')}, cargado por el equipo.`, actor: quien(usuario) });
    return { id: d.id, codigo: d.codigo, estado: 'firmado' };
  });
}

/** Completa la ficha del cliente con lo que faltaba para el contrato. Solo lo que viene. */
export async function completarDatos(org, empresaId, x = {}) {
  await exigirFirma();
  const t = (v, n) => (v === undefined ? undefined : String(v || '').trim().slice(0, n));
  const v = { domicilio: t(x.domicilio, 250), comuna: t(x.comuna, 100), representante: t(x.representante, 200), correo: t(x.correo, 250) };
  const rut = x.rutRepresentante ? cleanRut(String(x.rutRepresentante)) : null;
  if (rut && !validateRut(rut)) throw new ErrorFirma('El RUT del representante no es válido.');
  if (v.correo && !D.primerCorreo(v.correo)) throw new ErrorFirma('El correo no es válido.');
  return conTransaccion(async (c) => {
    const { rows: [e] } = await c.query('SELECT id, nombre_rep, email_corporativo FROM empresa WHERE id = $1::uuid AND organizacion_id IS NOT DISTINCT FROM $2::uuid FOR UPDATE', [empresaId, org]);
    if (!e) throw new ErrorFirma('No existe esa empresa.', 404);
    const cambios = [];
    if (v.representante) { await c.query('UPDATE empresa SET nombre_rep = $2, updated_at = now() WHERE id = $1', [e.id, v.representante]); cambios.push('representante'); }
    if (rut) { await c.query('UPDATE empresa SET rut_rep_encrypted = $2, rut_rep_hash = $3, updated_at = now() WHERE id = $1', [e.id, encrypt(rut), generateHash(rut)]); cambios.push('RUT del representante'); }
    // Los otros correos de la ficha se conservan: el del firmante pasa a ser el primero.
    if (v.correo && D.primerCorreo(e.email_corporativo) !== D.primerCorreo(v.correo)) {
      const nuevo = D.primerCorreo(v.correo);
      const otros = String(e.email_corporativo || '').split(/[;,\s]+/).filter((y) => y && y.toLowerCase() !== nuevo);
      await c.query('UPDATE empresa SET email_corporativo = $2, updated_at = now() WHERE id = $1', [e.id, [nuevo, ...otros].join(', ').slice(0, 250)]); cambios.push('correo');
    }
    if (v.representante || rut) await c.query(
      `UPDATE empresa_representante SET nombre = COALESCE($2, nombre), rut_encrypted = COALESCE($3, rut_encrypted), rut_hash = COALESCE($4, rut_hash), updated_at = now() WHERE empresa_id = $1 AND principal`,
      [e.id, v.representante || null, rut ? encrypt(rut) : null, rut ? generateHash(rut) : null]);
    if (v.domicilio || v.comuna) {
      const { rowCount } = await c.query(
        `UPDATE sucursal SET direccion = COALESCE($2, direccion), comuna = COALESCE($3, comuna), updated_at = now()
          WHERE id = (SELECT id FROM sucursal WHERE empresa_id = $1 ORDER BY es_casa_matriz DESC NULLS LAST, created_at LIMIT 1)`, [e.id, v.domicilio || null, v.comuna || null]);
      if (!rowCount) {
        if (!v.domicilio || !v.comuna) throw new ErrorFirma('Escribe la dirección y la comuna: la ficha no tiene ninguna.');
        await c.query(`INSERT INTO sucursal (empresa_id, direccion, comuna, ciudad, es_casa_matriz) VALUES ($1, $2, $3, $3, true)`, [e.id, v.domicilio, v.comuna]);
      }
      cambios.push('domicilio');
    }
    return { cambios };
  });
}

export async function ver(org, id) {
  await exigirFirma();
  const { rows: [d] } = await pool.query('SELECT * FROM firma_documento WHERE id = $1::uuid AND organizacion_id IS NOT DISTINCT FROM $2::uuid', [id, org]);
  if (!d) throw new ErrorFirma('No existe ese contrato.', 404);
  const [{ rows: eventos }, { rows: otros }, { rows: archivos }] = await Promise.all([
    pool.query('SELECT accion, detalle, actor, ip, created_at FROM firma_evento WHERE documento_id = $1 ORDER BY id DESC LIMIT 60', [d.id]),
    pool.query('SELECT * FROM firma_documento WHERE empresa_id = $1 AND id <> $2 ORDER BY created_at DESC LIMIT 20', [d.empresa_id, d.id]),
    pool.query('SELECT clase, sha256, tamano, created_at FROM firma_archivo WHERE documento_id = $1 ORDER BY created_at', [d.id]),
  ]);
  const v = leerDatos(d.datos_encrypted);
  return { ...verDoc(d), valor: d.precio_base ? Number(d.precio_base) : null, domicilio: v.domicilio || null, comuna: v.comuna || null, huella: d.sha256_final || d.sha256_original, enlace: D.FIRMABLES.includes(d.estado) ? enlaceDe(d) : null, eventos, archivos, otros: otros.map(verDoc) };
}
export async function descargar(org, id, clase = null) {
  await exigirFirma();
  const { rows: [d] } = await pool.query('SELECT id, codigo FROM firma_documento WHERE id = $1::uuid AND organizacion_id IS NOT DISTINCT FROM $2::uuid', [id, org]);
  const a = d && await archivoDe(d.id, clase ? [clase] : undefined);
  if (!a) throw new ErrorFirma('No existe ese archivo.', 404);
  return { ...a, nombre: `${d.codigo}${a.clase === 'original' ? '' : '-firmado'}.pdf` };
}

/** La copia definitiva para las partes. */
export async function enviarCopia(id) {
  const { rows: [d] } = await pool.query('SELECT * FROM firma_documento WHERE id = $1', [id]);
  const a = await archivoDe(id, ['firmado', 'manual']);
  if (!d?.correo || !a) return false;
  await mandar({ para: d.correo, ...correoCopia({ empresa: d.razon_social, codigo: d.codigo, titulo: 'Contrato de servicios de contabilidad', huella: a.sha256, prueba: d.es_prueba }), adjunto: { nombre: `${d.codigo}-firmado.pdf`, contenido: a.contenido }, doc: d, idempotencia: `contrato-copia-${d.id}` });
  await anotar(pool, d.id, 'copia_enviada', { detalle: `A ${d.correo}` });
  return true;
}
