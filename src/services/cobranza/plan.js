// ============================================================================
// PLAN DE COBRANZA · la base · 21-12-2026
// ----------------------------------------------------------------------------
// Las reglas viven en src/lib/cobranzaPlan.js; acá se leen y guardan. Tablas:
// migración 2026-12-21_plan_cobranza.sql. Mientras no esté aplicada, hayPlan()
// da false: el tope de avisos igual rige (sale de cobro_gestion, que ya existe)
// y lo que necesita tablas nuevas responde «falta la migración».
// ============================================================================
import { pool } from '../../database/db.js';
import { hoyChile } from '../../lib/hoyChile.js';
import { diasEntre, telefonoWhatsapp } from '../../lib/cobranza.js';
import { saldoDeCobro } from '../../lib/montosCobro.js';
import {
  normalizarPlan, superaTope, motivoDeFreno, estadoDeAcuerdo, estadoInicialDeCaso, CASOS, armarCuotas,
  empiezanAAtrasarse, eficaciaPorCanal, pasoDeSecuencia, plantillaQueToca,
} from '../../lib/cobranzaPlan.js';

export class ErrorCobranza extends Error {
  constructor(mensaje, estado = 400, extra = {}) { super(mensaje); this.estado = estado; Object.assign(this, extra); }
}

let listo = false; let miradoAt = 0;
/** ¿Están las tablas nuevas? Un «sí» se recuerda; un «no» se vuelve a mirar al minuto. */
export async function hayPlan() {
  if (listo) return true;
  if (Date.now() - miradoAt < 60_000) return false;
  miradoAt = Date.now();
  try {
    const { rows: [r] } = await pool.query(`SELECT to_regclass('public.cobranza_caso') IS NOT NULL AS ok`);
    listo = r.ok;
    return listo;
  } catch (e) {
    // Un tropiezo de la base no es «no hay»: el perfil restringido depende de esto.
    miradoAt = 0;
    throw e;
  }
}
export const olvidarPlan = () => { listo = false; miradoAt = 0; };
const exigirPlan = async () => {
  if (!await hayPlan()) throw new ErrorCobranza('Falta aplicar la migración de Cobranza (2026-12-21_plan_cobranza.sql).', 503);
};

const VENCIDA = `cm.estado = 'PENDIENTE_PAGO' AND cm.es_prueba IS NOT TRUE AND cm.fecha_vencimiento < (now() AT TIME ZONE 'America/Santiago')::date`;
const FALTA_COLS = `cm.id, cm.empresa_id, TRIM(cm.folio) AS folio, cm.estado, cm.tipo_dte::text AS tipo_dte, cm.monto_esperado, cm.monto_facturado, cm.monto_anulado,
  to_char(cm.fecha_vencimiento, 'YYYY-MM-DD') AS vence,
  COALESCE((SELECT SUM(a.monto) FROM cobro_abono a WHERE a.cobro_id = cm.id), 0) AS pagado`;
const faltaDe = (r) => saldoDeCobro({
  montoEsperado: Number(r.monto_esperado) || 0, montoFacturado: r.monto_facturado === null ? null : Number(r.monto_facturado),
  montoAnulado: Number(r.monto_anulado) || 0, tipoDte: r.tipo_dte, estado: r.estado, montoPagado: Number(r.pagado) || 0,
}).falta;

// ── CONFIGURACIÓN ───────────────────────────────────────────────────────────
export async function leerPlan(org) {
  if (!await hayPlan()) return normalizarPlan({});
  const { rows: [c] } = await pool.query('SELECT plan FROM cobranza_config WHERE organizacion_id = $1', [org]);
  return normalizarPlan(c?.plan || {});
}
export async function guardarPlan(org, plan, usuario) {
  await exigirPlan();
  const limpio = normalizarPlan(plan);
  await pool.query(
    `INSERT INTO cobranza_config (organizacion_id, plan, updated_por, updated_at) VALUES ($1, $2, $3, now())
     ON CONFLICT (organizacion_id) DO UPDATE SET plan = $2, updated_por = $3, updated_at = now()`,
    [org, JSON.stringify(limpio), usuario?.nombre || null]);
  return limpio;
}

// ── CASOS ───────────────────────────────────────────────────────────────────
const caso = (r) => ({
  id: r.id, empresaId: r.empresa_id, razonSocial: r.razon_social, cobroId: r.cobro_id, folio: r.folio || null, tipo: r.tipo, nombre: CASOS[r.tipo]?.nombre,
  estado: r.estado, motivo: r.motivo, detalle: r.detalle || {}, pedidoPor: r.pedido_nombre, pedidoPorId: r.pedido_por,
  resueltoPor: r.resuelto_nombre, resueltoAt: r.resuelto_at, fecha: r.created_at,
});
/** Los casos vivos (pedidos y aprobados), con el avance de los acuerdos. */
export async function casosVivos(org, { empresaId = null } = {}) {
  if (!await hayPlan()) return [];
  const { rows } = await pool.query(
    `SELECT k.*, e.razon_social, TRIM(c.folio) AS folio,
            CASE WHEN k.tipo = 'acuerdo' THEN COALESCE((SELECT SUM(a.monto) FROM cobro_abono a JOIN cobro_mensual x ON x.id = a.cobro_id
                 WHERE x.empresa_id = k.empresa_id AND a.created_at >= k.created_at), 0)
              + COALESCE((SELECT SUM((d->>'falta')::numeric) FROM jsonb_array_elements(COALESCE(k.detalle->'facturas', '[]'::jsonb)) d
                 JOIN cobro_mensual x ON x.id = (d->>'id')::uuid
                WHERE x.estado = 'PAGADA' AND NOT EXISTS (SELECT 1 FROM cobro_abono a WHERE a.cobro_id = x.id AND a.created_at >= k.created_at)), 0) END AS pagado_desde
       FROM cobranza_caso k JOIN empresa e ON e.id = k.empresa_id LEFT JOIN cobro_mensual c ON c.id = k.cobro_id
      WHERE k.organizacion_id IS NOT DISTINCT FROM $1::uuid AND k.estado IN ('pedido', 'aprobado')
        AND ($2::uuid IS NULL OR k.empresa_id = $2)
      ORDER BY k.created_at DESC`, [org, empresaId]);
  const hoy = hoyChile();
  return rows.map((r) => ({ ...caso(r), ...(r.tipo === 'acuerdo' ? { acuerdo: estadoDeAcuerdo(r.detalle?.cuotas || [], r.pagado_desde, hoy) } : {}) }));
}

export async function abrirCaso({ org, usuario, empresaId, cobroId = null, tipo, motivo = '', detalle = {} }) {
  await exigirPlan();
  if (!CASOS[tipo]) throw new ErrorCobranza('Ese tipo de caso no existe.');
  const texto = String(motivo || '').trim().slice(0, 1000);
  if (['disputa', 'suspension', 'incobrable'].includes(tipo) && texto.length < 5) throw new ErrorCobranza('Escribe el motivo (al menos 5 letras).');
  if (CASOS[tipo].porFactura && !cobroId) throw new ErrorCobranza('Falta la factura.');
  const { rows: [e] } = await pool.query(
    `SELECT e.razon_social, ($3::uuid IS NULL OR EXISTS (SELECT 1 FROM cobro_mensual c WHERE c.id = $3 AND c.empresa_id = e.id)) AS ok
       FROM empresa e WHERE e.id = $1 AND e.organizacion_id IS NOT DISTINCT FROM $2::uuid`, [empresaId, org, cobroId]);
  if (!e?.ok) throw new ErrorCobranza('No existe esa empresa o factura.', 404);
  try {
    const { rows: [k] } = await pool.query(
      `INSERT INTO cobranza_caso (organizacion_id, empresa_id, cobro_id, tipo, estado, motivo, detalle, pedido_por, pedido_nombre)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
      [org, empresaId, CASOS[tipo].porFactura ? cobroId : null, tipo, estadoInicialDeCaso(tipo), texto || null, JSON.stringify(detalle),
        usuario?.usuarioId || null, usuario?.nombre || null]);
    return { ...caso(k), razonSocial: e.razon_social };
  } catch (err) {
    if (err.code === '23505') throw new ErrorCobranza(`Ya hay un caso abierto de «${CASOS[tipo].nombre}».`, 409);
    throw err;
  }
}

/** accion: aprobar | rechazar | cerrar. Quien lo pidió no puede aprobarlo. */
export async function resolverCaso({ org, usuario, id, accion }) {
  await exigirPlan();
  const a = { aprobar: 'aprobado', rechazar: 'rechazado', cerrar: 'cerrado' }[accion];
  if (!a) throw new ErrorCobranza('Acción no válida.');
  const { rows: [k] } = await pool.query(
    `SELECT k.*, e.razon_social, (SELECT count(*) FROM usuario u WHERE u.organizacion_id = k.organizacion_id AND u.activo AND u.rol::text = 'Administrador'
              AND u.id IS DISTINCT FROM k.pedido_por AND u.solo_cobranza IS NOT TRUE)::int AS otros
       FROM cobranza_caso k JOIN empresa e ON e.id = k.empresa_id WHERE k.id = $1 AND k.organizacion_id IS NOT DISTINCT FROM $2::uuid`, [id, org]);
  if (!k) throw new ErrorCobranza('No existe ese caso.', 404);
  if (accion === 'cerrar' ? !['pedido', 'aprobado'].includes(k.estado) : k.estado !== 'pedido') throw new ErrorCobranza('Ese caso ya se resolvió.', 409);
  if (accion === 'aprobar') {
    if (usuario?.soloCobranza) throw new ErrorCobranza('Lo tiene que aprobar un administrador.', 403);
    if (k.pedido_por && k.pedido_por === usuario?.usuarioId && k.otros > 0) throw new ErrorCobranza('Lo pediste tú: lo tiene que aprobar otra persona.', 403);
  }
  const { rows: [r] } = await pool.query(
    `UPDATE cobranza_caso SET estado = $2, resuelto_por = $3, resuelto_nombre = $4, resuelto_at = now() WHERE id = $1 AND estado = $5 RETURNING *`,
    [id, a, usuario?.usuarioId || null, usuario?.nombre || null, k.estado]);
  if (!r) throw new ErrorCobranza('Ese caso cambió mientras lo resolvías: recarga.', 409);
  return { ...caso(r), razonSocial: k.razon_social };
}

/** Acuerdo en cuotas por TODO lo que el cliente debe vencido hoy. */
export async function crearAcuerdo({ org, usuario, empresaId, cuotas, primera, motivo }) {
  await exigirPlan();
  const { rows } = await pool.query(`SELECT ${FALTA_COLS} FROM cobro_mensual cm WHERE cm.empresa_id = $1 AND cm.organizacion_id IS NOT DISTINCT FROM $2::uuid AND ${VENCIDA} ORDER BY cm.fecha_vencimiento`, [empresaId, org]);
  const facturas = rows.map((r) => ({ id: r.id, folio: r.folio, falta: faltaDe(r) })).filter((f) => f.falta > 0);
  if (!facturas.length) throw new ErrorCobranza('El cliente no tiene facturas vencidas: no hay qué acordar.');
  if (String(primera || '') < hoyChile()) throw new ErrorCobranza('La primera cuota no puede ser en una fecha pasada.');
  const total = facturas.reduce((a, f) => a + f.falta, 0);
  const plan = armarCuotas(total, cuotas, primera);
  if (!plan.length) throw new ErrorCobranza('Elige entre 2 y 12 cuotas y una fecha para la primera.');
  return abrirCaso({ org, usuario, empresaId, tipo: 'acuerdo', motivo, detalle: { total, facturas, cuotas: plan } });
}

// ── EL FRENO: a quién NO se le escribe hoy ──────────────────────────────────
/**
 * Devuelve una función ({ id, empresaId }) → motivo | null. `tope`: además
 * revisa el máximo de avisos por semana. La suspensión no usa el tope: es el
 * último paso y siempre pide confirmación.
 */
export async function frenosDeCobranza(org, { tope = true, ahora = new Date() } = {}) {
  const plan = await leerPlan(org);
  const casos = await casosVivos(org);
  const { rows: g } = await pool.query(
    `SELECT empresa_id, cobro_id, tipo, created_at, promesa_estado, to_char(promesa_fecha, 'YYYY-MM-DD') AS promesa FROM cobro_gestion
      WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid
        AND ((tipo IN ('correo', 'whatsapp', 'suspension') AND created_at > now() - interval '8 days') OR (tipo = 'promesa' AND promesa_estado = 'pendiente'))`, [org]);
  const avisos = new Map(); const promesas = new Map();
  for (const x of g) {
    if (x.tipo === 'promesa') { if (!x.cobro_id) promesas.set(x.empresa_id, x.promesa); else promesas.set(x.cobro_id, x.promesa); } else {
      if (!avisos.has(x.empresa_id)) avisos.set(x.empresa_id, []);
      avisos.get(x.empresa_id).push(x.created_at);
    }
  }
  const hoy = hoyChile();
  return ({ id, empresaId }) => motivoDeFreno({ id }, { casos: casos.filter((c) => c.empresaId === empresaId), promesa: promesas.get(id) || promesas.get(empresaId) || null }, hoy)
    || (tope ? superaTope(avisos.get(empresaId) || [], plan, ahora) : null);
}

export async function feriadosDe(anio) {
  const { rows } = await pool.query(`SELECT to_char(fecha, 'YYYY-MM-DD') AS d FROM feriado WHERE extract(year FROM fecha) = $1`, [anio]).catch(() => ({ rows: [] }));
  return new Set(rows.map((r) => r.d));
}

// ── WHATSAPP: cómo quedó lo que se mandó ────────────────────────────────────
/**
 * Por empresa: el último mensaje que salió, si llegó o se leyó, y si el cliente
 * contestó después. SOLO de los WhatsApp del usuario: los chats de otra persona
 * no se ven (decisión del 05-10-2026).
 */
export async function estadoDeWhatsapp(org, usuarioId) {
  if (!usuarioId) return {};
  const { rows } = await pool.query(
    `SELECT DISTINCT ON (c.empresa_id) c.empresa_id, c.id AS conv, c.no_leidos, o.estado, o.created_at AS enviado,
            r.cuerpo AS respuesta, r.tipo AS respuesta_tipo, r.created_at AS respondio
       FROM whatsapp_conversacion c JOIN whatsapp_sesion s ON s.id = c.sesion_id AND s.activo AND s.creado_por = $2 AND s.organizacion_id = $1
       JOIN LATERAL (SELECT estado, created_at FROM whatsapp_mensaje m WHERE m.conversacion_id = c.id AND m.direccion = 'out' ORDER BY m.created_at DESC LIMIT 1) o ON true
       LEFT JOIN LATERAL (SELECT cuerpo, tipo, created_at FROM whatsapp_mensaje m WHERE m.conversacion_id = c.id AND m.direccion = 'in' AND m.created_at > o.created_at - interval '30 days' ORDER BY m.created_at DESC LIMIT 1) r ON true
      WHERE c.empresa_id IS NOT NULL AND EXISTS (SELECT 1 FROM cobro_gestion g WHERE g.empresa_id = c.empresa_id AND g.tipo = 'whatsapp' AND g.created_at > now() - interval '60 days')
      ORDER BY c.empresa_id, o.created_at DESC`, [org, usuarioId]);
  return Object.fromEntries(rows.map((r) => [r.empresa_id, {
    conversacionId: r.conv, estado: r.estado, enviado: r.enviado, noLeidos: r.no_leidos || 0,
    respuesta: r.respondio && new Date(r.respondio) > new Date(r.enviado) ? { texto: String(r.respuesta || '').slice(0, 300), tipo: r.respuesta_tipo, fecha: r.respondio } : null,
  }]));
}

// ── MI COBRANZA DE HOY ──────────────────────────────────────────────────────
const NOMBRE_RESP = `COALESCE(uc.nombre, u.nombre)`;
export async function cobranzaDeHoy(org, usuario) {
  const hoy = hoyChile();
  const con = await hayPlan();
  const plan = await leerPlan(org);
  const { rows } = await pool.query(
    `SELECT ${FALTA_COLS}, e.razon_social, ${con ? `COALESCE(e.cobranza_responsable_id, e.responsable_id)` : 'e.responsable_id'} AS resp_id,
            ${con ? NOMBRE_RESP : 'u.nombre'} AS resp,
            COALESCE(NULLIF(e.whatsapp, ''), NULLIF(e.telefono_corporativo, ''), (SELECT ec.telefono FROM empresa_contacto ec WHERE ec.empresa_id = e.id
                AND ec.activo IS NOT FALSE AND NULLIF(ec.telefono, '') IS NOT NULL ORDER BY (ec.rol = 'pagador') DESC, ec.created_at LIMIT 1)) AS telefono,
            e.nombre_rep,
            (SELECT max(g.created_at) FROM cobro_gestion g WHERE g.empresa_id = e.id AND g.tipo IN ('correo', 'whatsapp', 'llamada', 'suspension')) AS ultimo,
            (SELECT max(g.created_at) FROM cobro_gestion g WHERE g.empresa_id = e.id AND g.tipo IN ('llamada', 'promesa')) AS ultima_llamada
       FROM cobro_mensual cm JOIN empresa e ON e.id = cm.empresa_id LEFT JOIN usuario u ON u.id = e.responsable_id
       ${con ? 'LEFT JOIN usuario uc ON uc.id = e.cobranza_responsable_id' : ''}
      WHERE cm.organizacion_id IS NOT DISTINCT FROM $1::uuid AND ${VENCIDA} AND e.es_principal IS NOT TRUE
      ORDER BY cm.fecha_vencimiento`, [org]);
  const clientes = new Map();
  for (const r of rows) {
    const falta = faltaDe(r);
    if (!(falta > 0)) continue;
    if (!clientes.has(r.empresa_id)) clientes.set(r.empresa_id, { empresaId: r.empresa_id, razonSocial: r.razon_social, responsableId: r.resp_id, responsable: r.resp || null, telefono: r.telefono, nombreRep: r.nombre_rep, ultimo: r.ultimo, ultimaLlamada: r.ultima_llamada, facturas: [], falta: 0, atraso: 0 });
    const c = clientes.get(r.empresa_id);
    c.facturas.push({ id: r.id, folio: r.folio, falta, fechaVencimiento: r.vence });
    c.falta += falta; c.atraso = Math.max(c.atraso, diasEntre(r.vence, hoy));
  }
  const casos = await casosVivos(org);
  const frena = await frenosDeCobranza(org);
  const wa = await estadoDeWhatsapp(org, usuario?.usuarioId);
  const sinWa = new Set(casos.filter((k) => k.tipo === 'sin_whatsapp' && k.estado === 'aprobado').map((k) => k.empresaId));
  const { rows: promesas } = await pool.query(
    `SELECT g.id, g.empresa_id, to_char(g.promesa_fecha, 'YYYY-MM-DD') AS fecha, g.promesa_monto, e.razon_social, e.responsable_id FROM cobro_gestion g JOIN empresa e ON e.id = g.empresa_id
      WHERE g.organizacion_id IS NOT DISTINCT FROM $1::uuid AND g.tipo = 'promesa' AND g.promesa_estado = 'pendiente' AND g.promesa_fecha <= $2::date ORDER BY g.promesa_fecha`, [org, hoy]);

  const items = [];
  const de = (id) => clientes.get(id) || {};
  const poner = (tipo, orden, x) => items.push({ tipo, orden, responsable: de(x.empresaId).responsable || null, responsableId: de(x.empresaId).responsableId || null, falta: de(x.empresaId).falta || 0, facturas: de(x.empresaId).facturas || [], ...x });
  for (const [empresaId, w] of Object.entries(wa)) if (w.respuesta && w.noLeidos > 0 && clientes.has(empresaId)) poner('respondio', 1, { empresaId, razonSocial: de(empresaId).razonSocial, detalle: w.respuesta.texto || '[archivo]', fecha: w.respuesta.fecha });
  for (const k of casos) {
    if (k.tipo === 'comprobante') poner('comprobante', 1, { empresaId: k.empresaId, razonSocial: k.razonSocial, casoId: k.id, detalle: k.motivo || 'Mandó un comprobante: revisa si el pago entró.', fecha: k.fecha });
    if (k.estado === 'pedido') poner('aprobar', 2, { empresaId: k.empresaId, razonSocial: k.razonSocial, casoId: k.id, casoTipo: k.tipo, folio: k.folio, pedidoPorId: k.pedidoPorId, detalle: `${k.nombre} pedida por ${k.pedidoPor || '—'}: ${k.motivo}`, fecha: k.fecha });
    if (k.tipo === 'suspension' && k.estado === 'aprobado' && !clientes.has(k.empresaId)) poner('reactivar', 1, { empresaId: k.empresaId, razonSocial: k.razonSocial, casoId: k.id, detalle: 'Ya no debe nada: reactiva su servicio.', fecha: hoy });
    if (k.tipo === 'acuerdo' && k.acuerdo?.terminado) poner('acuerdo_listo', 4, { empresaId: k.empresaId, razonSocial: k.razonSocial, casoId: k.id, detalle: 'Pagó todas las cuotas: cierra el acuerdo.', fecha: hoy });
    const q = k.tipo === 'acuerdo' && k.acuerdo?.proxima;
    if (q && ['vencida', 'hoy'].includes(q.estado)) poner('cuota', q.estado === 'vencida' ? 1 : 2, { empresaId: k.empresaId, razonSocial: k.razonSocial, casoId: k.id, detalle: `Cuota ${q.n} de ${k.acuerdo.cuotas.length} por $${Number(q.monto).toLocaleString('es-CL')}, ${q.estado === 'vencida' ? 'vencida' : 'vence hoy'}.`, fecha: q.fecha });
  }
  for (const p of promesas) poner('promesa', p.fecha < hoy ? 1 : 2, { empresaId: p.empresa_id, razonSocial: p.razon_social, gestionId: p.id, detalle: `${p.fecha < hoy ? 'Prometió pagar y no pagó' : 'Prometió pagar hoy'}${p.promesa_monto ? ` $${Number(p.promesa_monto).toLocaleString('es-CL')}` : ''}.`, fecha: p.fecha, responsableId: de(p.empresa_id).responsableId || p.responsable_id });
  for (const c of clientes.values()) {
    // Solo las facturas que hoy se pueden cobrar; si ninguna, el cliente no aparece.
    const libres = c.facturas.filter((f) => !frena({ id: f.id, empresaId: c.empresaId }));
    if (!libres.length) continue;
    const sinLlamar = !c.ultimaLlamada || diasEntre(new Date(c.ultimaLlamada).toISOString().slice(0, 10), hoy) >= 7;
    const base = { empresaId: c.empresaId, razonSocial: c.razonSocial, telefono: c.telefono, nombreRep: c.nombreRep, fecha: c.facturas[0].fechaVencimiento, atraso: c.atraso, facturas: libres, falta: libres.reduce((a, f) => a + f.falta, 0) };
    if (c.atraso >= plan.llamada.dias && sinLlamar) poner('llamar', 3, { ...base, detalle: `${c.atraso} días de atraso${c.ultimo ? '' : ' y sin ningún contacto'}: llámalo.` });
    else if (telefonoWhatsapp(c.telefono) && !sinWa.has(c.empresaId)) poner('whatsapp', 4, { ...base, plantilla: plantillaQueToca(c.atraso, c.ultimo ? 1 : 0), detalle: `${c.atraso} días de atraso.` });
  }
  items.sort((a, b) => a.orden - b.orden || (b.falta - a.falta));
  return { hoy, hayPlan: con, items };
}

/** La meta del mes: de lo que vence este mes, cuánto entró (con IVA). */
export async function metaDelMes(org, hoy = hoyChile()) {
  const plan = await leerPlan(org);
  const { rows } = await pool.query(
    `SELECT ${FALTA_COLS} FROM cobro_mensual cm WHERE cm.organizacion_id IS NOT DISTINCT FROM $1::uuid AND cm.es_prueba IS NOT TRUE AND cm.estado NOT IN ('POR_EMITIR', 'ANULADA')
        AND cm.fecha_vencimiento >= date_trunc('month', $2::date) AND cm.fecha_vencimiento < date_trunc('month', $2::date) + interval '1 month'`, [org, hoy]);
  let porCobrar = 0; let cobrado = 0;
  for (const r of rows) {
    const bruto = saldoDeCobro({ montoEsperado: Number(r.monto_esperado) || 0, montoFacturado: r.monto_facturado === null ? null : Number(r.monto_facturado), montoAnulado: Number(r.monto_anulado) || 0, tipoDte: r.tipo_dte, estado: r.estado, montoPagado: 0 }).bruto;
    porCobrar += bruto; cobrado += bruto - faltaDe(r);
  }
  return { mes: hoy.slice(0, 7), porCobrar, cobrado, pct: porCobrar > 0 ? Math.round((cobrado / porCobrar) * 100) : null, objetivo: plan.metaPct, faltaParaMeta: Math.max(0, Math.round(porCobrar * plan.metaPct / 100 - cobrado)) };
}

// ── CONTROL ─────────────────────────────────────────────────────────────────
export async function controlDeCobranza(org) {
  const hoy = hoyChile();
  const plan = await leerPlan(org);
  const { rows: cobros } = await pool.query(
    `SELECT ${FALTA_COLS}, e.razon_social, to_char(cm.periodo, 'YYYY-MM') AS periodo, to_char(cm.fecha_pago AT TIME ZONE 'America/Santiago', 'YYYY-MM-DD') AS pago,
            COALESCE(NULLIF(e.whatsapp, ''), NULLIF(e.telefono_corporativo, ''), (SELECT ec.telefono FROM empresa_contacto ec WHERE ec.empresa_id = e.id AND ec.activo IS NOT FALSE AND NULLIF(ec.telefono, '') IS NOT NULL LIMIT 1)) AS telefono
       FROM cobro_mensual cm JOIN empresa e ON e.id = cm.empresa_id
      WHERE cm.organizacion_id IS NOT DISTINCT FROM $1::uuid AND cm.es_prueba IS NOT TRUE AND cm.periodo > ($2::date - interval '13 months') ORDER BY cm.periodo, cm.fecha_vencimiento`, [org, hoy]);
  const filas = cobros.map((r) => ({ id: r.id, empresaId: r.empresa_id, razonSocial: r.razon_social, folio: r.folio, estado: r.estado, periodo: r.periodo, vence: r.vence, pago: r.pago, falta: faltaDe(r), telefono: r.telefono }));

  const { rows: avisos } = await pool.query(
    `SELECT g.tipo, g.cobro_id AS "cobroId", to_char(g.created_at AT TIME ZONE 'America/Santiago', 'YYYY-MM-DD') AS fecha, to_char(c.fecha_pago AT TIME ZONE 'America/Santiago', 'YYYY-MM-DD') AS pago
       FROM cobro_gestion g JOIN cobro_mensual c ON c.id = g.cobro_id WHERE g.organizacion_id IS NOT DISTINCT FROM $1::uuid AND g.tipo IN ('correo', 'whatsapp', 'llamada') AND g.created_at > now() - interval '120 days'`, [org]);

  const vencidas = filas.filter((f) => f.estado === 'PENDIENTE_PAGO' && f.vence < hoy);
  const sinTelefono = [...new Map(vencidas.filter((f) => !telefonoWhatsapp(f.telefono)).map((f) => [f.empresaId, { empresaId: f.empresaId, razonSocial: f.razonSocial }])).values()];
  const atrasos = new Map();
  for (const f of filas) {
    const tarde = f.vence && (f.estado === 'PAGADA' ? f.pago && diasEntre(f.vence, f.pago) > 3 : f.estado === 'PENDIENTE_PAGO' && diasEntre(f.vence, hoy) > 3);
    if (tarde) atrasos.set(f.empresaId, { empresaId: f.empresaId, razonSocial: f.razonSocial, n: (atrasos.get(f.empresaId)?.n || 0) + 1 });
  }
  return {
    hoy, plan, hayPlan: await hayPlan(),
    meta: await metaDelMes(org, hoy),
    canales: eficaciaPorCanal(avisos, hoy),
    alertas: empiezanAAtrasarse(filas, hoy),
    duplicadas: await posiblesDuplicadas(org),
    sinTelefono,
    tarjeta: await candidatosATarjeta(org, [...atrasos.values()].filter((x) => x.n >= 3).sort((a, b) => b.n - a.n)),
    casos: await casosVivos(org),
  };
}

/** Los que se atrasan siempre y todavía no tienen la tarjeta inscrita. */
async function candidatosATarjeta(org, lista) {
  if (!lista.length) return [];
  const { rows } = await pool.query(`SELECT empresa_id FROM flow_cliente WHERE organizacion_id = $1 AND estado = 'activa'`, [org]).catch(() => ({ rows: [] }));
  const con = new Set(rows.map((r) => r.empresa_id));
  return lista.filter((x) => !con.has(x.empresaId)).slice(0, 12);
}

/** Dos facturas del mismo cliente, por el mismo monto y a 3 días o menos, sin nota de crédito. */
export async function posiblesDuplicadas(org, dias = 200) {
  const { rows } = await pool.query(
    `SELECT e.id AS empresa_id, e.razon_social, a.folio::text AS f1, b.folio::text AS f2, a.monto_total::float8 AS monto,
            to_char(a.fecha_emision AT TIME ZONE 'America/Santiago', 'YYYY-MM-DD') AS d1, to_char(b.fecha_emision AT TIME ZONE 'America/Santiago', 'YYYY-MM-DD') AS d2
       FROM documentos_emitidos a JOIN documentos_emitidos b ON b.empresa_id = a.empresa_id AND b.tipo_dte = a.tipo_dte AND b.monto_total = a.monto_total
            AND b.folio::bigint > a.folio::bigint AND b.fecha_emision::date - a.fecha_emision::date BETWEEN 0 AND 3
       JOIN empresa e ON e.id = a.empresa_id
      WHERE a.tipo_dte IN (33, 34) AND e.organizacion_id IS NOT DISTINCT FROM $1::uuid AND a.fecha_emision > now() - make_interval(days => $2)
        AND NOT EXISTS (SELECT 1 FROM documentos_emitidos n WHERE n.tipo_dte = 61 AND n.empresa_id = a.empresa_id AND TRIM(n.folio_ref::text) IN (a.folio::text, b.folio::text))
      ORDER BY a.fecha_emision DESC LIMIT 30`, [org, dias]);
  return rows.map((r) => ({ empresaId: r.empresa_id, razonSocial: r.razon_social, folios: [r.f1, r.f2], monto: r.monto, fechas: [r.d1, r.d2] }));
}

// ── VARIOS ──────────────────────────────────────────────────────────────────
export async function asignarResponsable(org, empresaId, usuarioId) {
  await exigirPlan();
  if (usuarioId) {
    const { rowCount } = await pool.query('SELECT 1 FROM usuario WHERE id = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid AND activo', [usuarioId, org]);
    if (!rowCount) throw new ErrorCobranza('Esa persona no es del equipo.', 404);
  }
  const { rows: [e] } = await pool.query('UPDATE empresa SET cobranza_responsable_id = $3 WHERE id = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid RETURNING razon_social', [empresaId, org, usuarioId || null]);
  if (!e) throw new ErrorCobranza('No existe esa empresa.', 404);
  return e.razon_social;
}

/** Guarda el teléfono en la ficha SOLO si no tenía uno que sirva. */
export async function guardarTelefono(org, empresaId, telefono) {
  const tel = telefonoWhatsapp(telefono);
  if (!tel) throw new ErrorCobranza('El número no es válido. Usa uno chileno, por ejemplo 9 1234 5678.');
  const { rows: [e] } = await pool.query('SELECT whatsapp FROM empresa WHERE id = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid', [empresaId, org]);
  if (!e) throw new ErrorCobranza('No existe esa empresa.', 404);
  if (telefonoWhatsapp(e.whatsapp)) return false;
  await pool.query('UPDATE empresa SET whatsapp = $2 WHERE id = $1', [empresaId, `+${tel}`]);
  return true;
}

/** A quién escribirle: ficha, representantes y contactos con teléfono. */
export async function contactosDe(org, empresaId) {
  const { rows } = await pool.query(
    `SELECT 'Teléfono de la ficha' AS rol, NULL AS nombre, COALESCE(NULLIF(e.whatsapp, ''), e.telefono_corporativo) AS telefono, 1 AS o FROM empresa e WHERE e.id = $1 AND e.organizacion_id IS NOT DISTINCT FROM $2::uuid
     UNION ALL SELECT COALESCE(ec.rol, 'contacto'), ec.nombre, ec.telefono, CASE WHEN ec.rol = 'pagador' THEN 0 ELSE 2 END FROM empresa_contacto ec JOIN empresa e ON e.id = ec.empresa_id
       WHERE ec.empresa_id = $1 AND ec.activo IS NOT FALSE AND e.organizacion_id IS NOT DISTINCT FROM $2::uuid ORDER BY 4`, [empresaId, org]);
  const vistos = new Set();
  return rows.map((r) => ({ rol: r.rol, nombre: r.nombre, telefono: telefonoWhatsapp(r.telefono) })).filter((r) => r.telefono && !vistos.has(r.telefono) && vistos.add(r.telefono));
}

/** Todo lo que se hizo con los cobros del cliente: quién y cuándo. */
export async function historialDe(org, empresaId) {
  const { rows } = await pool.query(
    `SELECT b.created_at AS fecha, b.usuario_nombre AS usuario, b.accion, b.descripcion FROM bitacora_sistema b
      WHERE b.organizacion_id IS NOT DISTINCT FROM $1::uuid AND b.modulo IN ('cobros', 'cobranza')
        AND (b.entidad_id = $2::text OR b.entidad_id IN (SELECT c.id::text FROM cobro_mensual c WHERE c.empresa_id = $2::uuid))
      ORDER BY b.created_at DESC LIMIT 100`, [org, empresaId]);
  return rows;
}

const MIMES = { 'application/pdf': 'pdf', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
const FIRMA = { 'application/pdf': (b) => b.subarray(0, 4).toString() === '%PDF', 'image/png': (b) => b[0] === 0x89 && b[1] === 0x50, 'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8, 'image/webp': (b) => b.subarray(8, 12).toString() === 'WEBP' };
export async function guardarComprobante({ org, usuario, cobroId, nombre, mime, base64 }) {
  await exigirPlan();
  if (!MIMES[mime]) throw new ErrorCobranza('Sube una foto (JPG, PNG o WEBP) o un PDF.');
  const datos = Buffer.from(String(base64 || '').replace(/^data:[^,]*,/, ''), 'base64');
  if (!datos.length || !FIRMA[mime](datos)) throw new ErrorCobranza('El archivo no corresponde a una foto o PDF.');
  if (datos.length > 5 * 1024 * 1024) throw new ErrorCobranza('El archivo pesa más de 5 MB.');
  const { rows: [c] } = await pool.query('SELECT 1 FROM cobro_mensual WHERE id = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid', [cobroId, org]);
  if (!c) throw new ErrorCobranza('No existe esa factura.', 404);
  const { rows: [r] } = await pool.query(
    `INSERT INTO cobro_comprobante (organizacion_id, cobro_id, nombre, mime, tamano, contenido, usuario_nombre) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id, nombre`,
    [org, cobroId, String(nombre || `comprobante.${MIMES[mime]}`).replace(/[^\p{L}\p{N}._ -]/gu, '').slice(0, 180) || `comprobante.${MIMES[mime]}`, mime, datos.length, datos, usuario?.nombre || null]);
  return r;
}
export async function comprobantesDe(org, empresaId) {
  if (!await hayPlan()) return [];
  const { rows } = await pool.query(
    `SELECT p.id, p.cobro_id AS "cobroId", TRIM(c.folio) AS folio, p.nombre, p.tamano, p.usuario_nombre AS usuario, p.created_at AS fecha FROM cobro_comprobante p JOIN cobro_mensual c ON c.id = p.cobro_id
      WHERE c.empresa_id = $2 AND p.organizacion_id IS NOT DISTINCT FROM $1::uuid ORDER BY p.created_at DESC`, [org, empresaId]);
  return rows;
}
export async function leerComprobante(org, id) {
  await exigirPlan();
  const { rows: [r] } = await pool.query('SELECT nombre, mime, contenido FROM cobro_comprobante WHERE id = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid', [id, org]);
  if (!r) throw new ErrorCobranza('No existe ese archivo.', 404);
  return r;
}

/** Las facturas a las que hoy les toca un paso de la secuencia. */
export async function tocaHoyLaSecuencia(org, dias, hoy = hoyChile()) {
  const { rows } = await pool.query(
    `SELECT cm.id, TRIM(cm.folio) AS folio, cm.empresa_id, to_char(cm.fecha_vencimiento, 'YYYY-MM-DD') AS vence FROM cobro_mensual cm JOIN empresa e ON e.id = cm.empresa_id
      WHERE cm.organizacion_id = $1 AND cm.estado = 'PENDIENTE_PAGO' AND cm.es_prueba IS NOT TRUE AND e.es_principal IS NOT TRUE AND NULLIF(TRIM(cm.folio), '') IS NOT NULL`, [org]);
  return rows.map((r) => ({ ...r, paso: pasoDeSecuencia(r.vence, hoy, dias) })).filter((r) => r.paso !== null);
}
