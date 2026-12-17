// OFICINA VIRTUAL · EL EXPEDIENTE · 20-10-2026
// ----------------------------------------------------------------------------
// Todo lo que toca `ov_solicitud` desde el lado del cliente:
//   crear (paso 2, con el enlace de Flow) → pago confirmado → datos (paso 3) y
//   borrador → aceptación → devolución si la pide.
// Lo interno (MiGrup, firmado, correo final, alta en el CRM) está en admin.js.
//
// LAS TRES REGLAS DE ESTE ARCHIVO
//   1. Cada cambio de estado pasa por `transicionar`: valida contra la tabla de
//      src/lib/ovSolicitud.js, escribe `ov_evento` en la MISMA transacción y
//      trabaja sobre la fila tomada con FOR UPDATE. Un doble clic o un aviso de
//      Flow repetido no dejan dos eventos ni dos documentos.
//   2. El cliente entra solo con su token (32 bytes al azar). En la base está
//      el sha256 y el token cifrado; nunca se le muestra el id.
//   3. Los efectos hacia afuera (correos, avisos, robot del SII) van DESPUÉS
//      del COMMIT: un correo que dice «recibimos tu pago» no puede salir de
//      una transacción que después se deshizo.
// ============================================================================
import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import { pool } from '../../database/db.js';
import { FRONTEND_URL } from '../../../config.js';
import { encrypt, decrypt, generateHash } from '../../utils/crypto.js';
import { organizacionDelSistema } from '../../utils/credencialesFacturacion.js';
import { feriados } from '../../utils/declaracionesComun.js';
import * as pf from '../flow/pagosFlow.js';
import { hoyChile, sumarDias, instanteChile } from '../../lib/hoyChile.js';
import {
  ETIQUETA_ESTADO, PLAN_ANUAL, planOv, planDeSolicitud, ESTADOS_EDITABLES, puedeTransicionar, puedePedirDevolucion, pasoDelCliente,
  validarCorreo, validarDatos, validarDevolucion, limpiarUtm, documentoTributario, finDeVigencia, fechaCorta, pesos,
  rutParaMostrar, esVisitaInterna, normalizarTelefono,
} from '../../lib/ovSolicitud.js';
import { generarContratoPdf } from './contratoPdf.js';
import { validarExtras, textoExtras } from '../../lib/ovServiciosExtra.js';
import { crearTarea, avisarEquipo } from './avisos.js';
import * as correos from './correos.js';
import { nombreDelClienteFila } from '../../lib/ovNombreArchivo.js';

export class ErrorOv extends Error {
  constructor(mensaje, status = 400, extra = {}) { super(mensaje); this.status = status; this.extra = extra; }
}

/** La organización que vende (V&O). */
export const orgOv = async () => process.env.OV_ORGANIZACION_ID || organizacionDelSistema();

export async function enTransaccion(fn) {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const r = await fn(c);
    await c.query('COMMIT');
    return r;
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

// ---------------------------------------------------------------------------
// El token del cliente
// ---------------------------------------------------------------------------
export const TOKEN_VALIDO = /^[A-Za-z0-9_-]{43}$/;
export const hashToken = (t) => createHash('sha256').update(String(t)).digest('hex');
export function nuevoToken() {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: hashToken(token), enc: encrypt(token) };
}
export const tokenDe = (s) => decrypt(s?.token_enc) || null;

/** La solicitud de ese token, o null. Un token mal formado ni llega a la base. */
export async function buscarPorToken(c, token, { bloquear = false } = {}) {
  if (!TOKEN_VALIDO.test(String(token || ''))) return null;
  const { rows: [s] } = await c.query(
    `SELECT * FROM ov_solicitud WHERE token_hash = $1${bloquear ? ' FOR UPDATE' : ''}`, [hashToken(token)]);
  if (!s) return null;
  // Segunda comprobación en tiempo constante contra el token guardado (si la
  // clave de cifrado está). El hash ya basta; esto cuesta nada.
  const guardado = tokenDe(s);
  if (guardado) {
    const a = Buffer.from(guardado); const b = Buffer.from(String(token));
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  }
  return s;
}

export async function bloquearPorId(c, id, organizacionId) {
  const { rows: [s] } = await c.query(
    `SELECT * FROM ov_solicitud WHERE id = $1::uuid AND organizacion_id IS NOT DISTINCT FROM $2::uuid FOR UPDATE`, [id, organizacionId]);
  return s || null;
}

// ---------------------------------------------------------------------------
// Estados
// ---------------------------------------------------------------------------
// Las columnas que se pueden escribir junto con un cambio de estado. Una lista
// cerrada: el nombre de la columna va dentro del SQL.
const COLUMNAS = new Set([
  'pago_flow_id', 'pagado_at', 'tipo_cliente', 'categoria_sii', 'razon_social', 'rut_empresa_enc', 'rut_empresa_hash',
  'rep_nombre', 'rep_rut_enc', 'rep_rut_hash', 'rep_direccion', 'rep_comuna', 'rep_region', 'rep_correo', 'rep_telefono',
  'giro', 'codigo_actividad', 'situacion', 'domicilio_actual', 'doc_tipo', 'doc_estado', 'doc_folio', 'doc_emitido_at',
  'doc_error', 'doc_intentos', 'doc_tomado_at', 'contrato_version', 'fecha_contrato', 'inicio_vigencia', 'fin_vigencia',
  'aceptado_at', 'aceptado_ip', 'aceptado_ua', 'migrup_estado', 'migrup_enviado_at', 'firmado_at', 'correo_entregado_at',
  'correo_resultado', 'devolucion_solicitada_at', 'devolucion_datos_enc', 'devolucion_hecha_at', 'rechazo_motivo',
  'empresa_id', 'persona_id', 'tarea_id', 'alta_at', 'vencida_at', 'actividades',
  'migrup_id', 'migrup_error', 'migrup_intentos', 'migrup_tomado_at',
  // Contratos del equipo (14-11-2026): el equipo edita el correo, el monto y
  // el plazo del borrador mientras no se envía (contratosEquipo.js).
  'correo', 'monto', 'plan_meses', 'precio_neto', 'acuerdos_especiales', 'motivo',
  // Contrato nuevo (16-11-2026): actividad y lugar real, y si lleva el poder.
  'operacion', 'con_poder',
]);

function sets(campos, desde) {
  const partes = []; const valores = [];
  for (const [k, v] of Object.entries(campos)) {
    if (!COLUMNAS.has(k)) throw new Error(`Columna no permitida: ${k}`);
    valores.push(v);
    partes.push(`${k} = $${desde + valores.length}`);
  }
  return { partes, valores };
}

// La columna `actividades` llega con la migración del 22-10-2026. Hasta que se
// aplique, se guarda un solo giro (en `giro` y `codigo_actividad`) y el
// formulario no se cae. Se recuerda solo el «sí»: al aplicar la migración se
// nota sin reiniciar el servidor.
let hayColumnaActividades = false;
// Lo mismo con `plan_meses` (migración del 12-11-2026, planes de 3 y 5 años).
// Sin la columna, el plan se deduce del monto (planDeSolicitud).
let hayColumnaPlanMeses = false;
export async function tieneColumnaPlanMeses(c = pool) {
  if (hayColumnaPlanMeses) return true;
  const { rows } = await c.query(
    `SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'ov_solicitud' AND column_name = 'plan_meses'`);
  hayColumnaPlanMeses = rows.length > 0;
  return hayColumnaPlanMeses;
}

// Contrato nuevo (migración 2026-11-16): `operacion` y `con_poder`. Sin ellas
// el código no se cae: no guarda esos dos datos (y el contrato los pide igual).
let hayColumnasContratoNuevo = false;
export async function tieneColumnasContratoNuevo(c = pool) {
  if (hayColumnasContratoNuevo) return true;
  const { rows } = await c.query(
    `SELECT count(*)::int AS n FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'ov_solicitud' AND column_name IN ('operacion', 'con_poder')`);
  hayColumnasContratoNuevo = rows[0].n === 2;
  return hayColumnasContratoNuevo;
}

export async function tieneColumnaActividades(c = pool) {
  if (hayColumnaActividades) return true;
  const { rows } = await c.query(
    `SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'ov_solicitud' AND column_name = 'actividades'`);
  hayColumnaActividades = rows.length > 0;
  return hayColumnaActividades;
}

/** Escribe columnas sin cambiar el estado. */
export async function actualizar(c, id, campos) {
  const { partes, valores } = sets(campos, 1);
  if (!partes.length) {
    const { rows: [s] } = await c.query('SELECT * FROM ov_solicitud WHERE id = $1', [id]);
    return s;
  }
  const { rows: [s] } = await c.query(`UPDATE ov_solicitud SET ${partes.join(', ')} WHERE id = $1 RETURNING *`, [id, ...valores]);
  return s;
}

/** Deja constancia de algo que no cambia el estado. */
export async function anotar(c, s, detalle, { actor = 'Sistema', usuarioId = null } = {}) {
  await c.query(
    `INSERT INTO ov_evento (solicitud_id, de, a, detalle, actor, usuario_id, created_at) VALUES ($1, $2, $2, $3, $4, $5::uuid, clock_timestamp())`,
    [s.id, s.estado, detalle, actor, usuarioId]);
}

/** EL ÚNICO camino para cambiar el estado (ver la cabecera). */
export async function transicionar(c, s, a, { detalle = null, actor = 'Sistema', usuarioId = null, campos = {} } = {}) {
  if (!puedeTransicionar(s.estado, a)) {
    throw new ErrorOv(`La solicitud está en «${ETIQUETA_ESTADO[s.estado] || s.estado}» y no puede pasar a «${ETIQUETA_ESTADO[a] || a}».`, 409);
  }
  const { partes, valores } = sets(campos, 2);
  const { rows: [n] } = await c.query(
    `UPDATE ov_solicitud SET estado = $2${partes.length ? `, ${partes.join(', ')}` : ''} WHERE id = $1 RETURNING *`,
    [s.id, a, ...valores]);
  await c.query(
    `INSERT INTO ov_evento (solicitud_id, de, a, detalle, actor, usuario_id, created_at) VALUES ($1, $2, $3, $4, $5, $6::uuid, clock_timestamp())`,
    [s.id, s.estado, a, detalle, actor, usuarioId]);
  return n;
}

// ---------------------------------------------------------------------------
// Lectura para el cliente
// ---------------------------------------------------------------------------
/** «2026-10-20» desde lo que devuelve pg para una columna date (o un texto). */
export function dia(v) {
  if (!v) return null;
  if (typeof v === 'string') return v.slice(0, 10);
  if (v instanceof Date && !Number.isNaN(v.getTime())) {
    // pg arma las columnas `date` a medianoche LOCAL: se leen con los getters locales.
    return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`;
  }
  return null;
}

/** Los datos del paso 3 en claro (para regenerar el contrato o mostrarlos). */
export function datosDe(s) {
  if (!s?.tipo_cliente) return null;
  return {
    tipoCliente: s.tipo_cliente, categoriaSii: s.categoria_sii, razonSocial: s.razon_social,
    rutEmpresa: decrypt(s.rut_empresa_enc), repNombre: s.rep_nombre, repRut: decrypt(s.rep_rut_enc),
    repDireccion: s.rep_direccion, repComuna: s.rep_comuna, repRegion: s.rep_region, repCorreo: s.rep_correo,
    repTelefono: s.rep_telefono, giro: s.giro, codigoActividad: s.codigo_actividad, situacion: s.situacion,
    domicilioActual: s.domicilio_actual,
    // El plazo del contrato (12, 36 o 60 meses): lo necesita la plantilla.
    meses: planDeSolicitud(s).meses,
    // Contratos del equipo (14-11-2026): precio pactado y acuerdos especiales.
    precioNeto: s.precio_neto ?? null,
    acuerdos: s.acuerdos_especiales ?? '',
    // Contrato nuevo (16-11-2026): folio (el código), actividad y lugar real, y
    // si lleva el mandato para la patente.
    folio: s.codigo,
    operacion: s.operacion ?? '',
    conPoder: Boolean(s.con_poder),
    // Varios giros del SII (22-10-2026). Un expediente anterior, o sin la
    // migración, tiene uno solo: el de `giro` y `codigo_actividad`.
    actividades: Array.isArray(s.actividades) && s.actividades.length
      ? s.actividades
      : (s.codigo_actividad ? [{ codigo: s.codigo_actividad, glosa: s.giro }] : []),
  };
}

async function extrasPublicos(c, s) {
  const { rows: [borrador] } = await c.query(
    `SELECT sha256, version, contrato_version, fecha_contrato FROM ov_documento
      WHERE solicitud_id = $1 AND tipo = 'borrador' AND vigente`, [s.id]);
  const { rows: [firmado] } = await c.query(
    `SELECT 1 FROM ov_documento WHERE solicitud_id = $1 AND tipo = 'firmado' LIMIT 1`, [s.id]);
  let urlPago = null;
  if (['iniciada', 'pago_pendiente', 'pago_rechazado'].includes(s.estado) && s.pago_flow_id) {
    const { rows: [p] } = await c.query(
      `SELECT url FROM pago_flow WHERE id = $1 AND estado = 'pendiente' AND vence_at > now()`, [s.pago_flow_id]);
    urlPago = p?.url || null;
  }
  return { borrador, firmado: Boolean(firmado), urlPago };
}

/** Lo que ve el cliente: solo su solicitud y solo lo que él escribió. */
export function vistaPublica(s, { borrador = null, firmado = false, urlPago = null } = {}) {
  const d = datosDe(s);
  return {
    codigo: s.codigo,
    prueba: esPrueba(s),
    estado: s.estado,
    etiquetaEstado: ETIQUETA_ESTADO[s.estado] || s.estado,
    paso: pasoDelCliente(s.estado),
    correo: s.correo,
    monto: Number(s.monto),
    plan: (({ id, nombre, plazo, plazoLargo, meses, neto, iva, total }) => ({ id, nombre, plazo, plazoLargo, meses, neto, iva, total }))(planDeSolicitud(s)),
    pagadoAt: s.pagado_at,
    urlPago,
    datos: d ? { ...d, rutEmpresa: rutParaMostrar(d.rutEmpresa), repRut: rutParaMostrar(d.repRut) } : null,
    // Lo que dejó al contratar (17-12-2026): rellena el formulario de datos.
    contacto: d ? null : { nombre: s.rep_nombre || '', telefono: s.rep_telefono || '' },
    borrador: borrador ? {
      sha256: borrador.sha256, version: borrador.version, contratoVersion: borrador.contrato_version,
      fechaContrato: dia(borrador.fecha_contrato),
    } : null,
    contrato: s.fecha_contrato ? {
      version: s.contrato_version, fechaContrato: dia(s.fecha_contrato), inicio: dia(s.inicio_vigencia), fin: dia(s.fin_vigencia),
    } : null,
    aceptadoAt: s.aceptado_at,
    migrupEstado: s.migrup_estado,
    firmadoAt: s.firmado_at,
    entregadoAt: s.estado === 'entregada' ? s.correo_entregado_at : null,
    hayFirmado: firmado,
    documentoTributario: s.doc_tipo ? { tipo: s.doc_tipo, emitido: s.doc_estado === 'emitido', folio: s.doc_estado === 'emitido' ? s.doc_folio : null } : null,
    puedeDevolucion: puedePedirDevolucion(s.estado),
    devolucionSolicitadaAt: s.devolucion_solicitada_at,
    devolucionHechaAt: s.devolucion_hecha_at,
  };
}

// ---------------------------------------------------------------------------
// Pago
// ---------------------------------------------------------------------------
const ESTADOS_DE_PAGO = ['iniciada', 'pago_pendiente', 'pago_rechazado'];
// Con una de estas, el mismo correo no abre otra compra sin decirlo («otra»).
const ESTADOS_YA_COMPRADO = ['pagada', 'datos_completos', 'borrador_generado', 'aceptada', 'en_firma', 'firmada', 'entregada', 'error'];

/**
 * Pago confirmado: pasa a `pagada` una sola vez. Devuelve { s, recien }.
 * Si el monto de Flow no es el del expediente (no debería pasar: lo fija el
 * servidor), NO avanza y queda anotado para revisarlo.
 */
// ---------------------------------------------------------------------------
// PAGOS QUE NO CALZAN (16-12-2026). Antes se ignoraban en silencio:
//   · un SEGUNDO pago de Flow (el enlace viejo y el nuevo después de corregir,
//     o dos pestañas) en algo ya pagado: la plata entraba dos veces y nadie
//     se enteraba;
//   · un pago sobre un expediente cerrado (rechazado, devuelto);
//   · un monto distinto: se anotaba en CADA barrido (cada 10 minutos).
// Ahora se anota UNA vez por orden de Flow y se avisa al equipo; un pago doble
// deja además la tarea de devolver uno.
// ---------------------------------------------------------------------------
const PAGO_PARA_REVISAR = 'Pago para revisar';
export const POSIBLE_PAGO_DOBLE = 'Posible pago doble';
async function yaAnotadoParaOrden(c, s, prefijo, orden) {
  const { rows } = await c.query(
    `SELECT 1 FROM ov_evento WHERE solicitud_id = $1 AND detalle LIKE $2 AND strpos(detalle, $3) > 0 LIMIT 1`, [s.id, `${prefijo}%`, orden]);
  return rows.length > 0;
}
/** Anota (una vez por orden) un pago que no se puede aplicar solo. */
async function pagoParaRevisar(c, s, pago, motivo) {
  const orden = String(pago?.commerce_order || pago?.id || '—');
  if (await yaAnotadoParaOrden(c, s, PAGO_PARA_REVISAR, orden)) return { s, recien: false };
  await anotar(c, s, `${PAGO_PARA_REVISAR} (orden ${orden}): ${motivo}`);
  return { s, recien: false, revisar: motivo };
}
/** Un segundo pago sobre algo ya pagado: se anota una vez y queda la tarea de devolver. */
async function pagoDoble(c, s, pago, antes) {
  const orden = String(pago?.commerce_order || pago?.id || '—');
  if (await yaAnotadoParaOrden(c, s, POSIBLE_PAGO_DOBLE, orden)) return { s, recien: false };
  const motivo = `Flow confirmó un pago de ${pesos(pago.monto)} (orden ${orden}) y ${s.codigo} ya estaba pagado ${antes}`;
  await anotar(c, s, `${POSIBLE_PAGO_DOBLE}: ${motivo}. Revísalo en «Pagos por aprobar» y devuelve uno.`);
  await crearTarea(c, {
    organizacionId: s.organizacion_id, prioridad: 'alta',
    titulo: `Devolver ${pesos(pago.monto)} · oficina virtual ${s.codigo} (posible pago doble)`,
    descripcion: `${motivo}.\nConfirma en Flow que son dos cobros al mismo cliente y devuelve uno (Flow o transferencia). No se emite otra factura.`,
  });
  return { s, recien: false, pagoDoble: true, motivo };
}
/** El pago de Flow es otro que el ya ligado al expediente pagado. */
const esOtroPago = (s, pago) => Boolean(s.pagado_at && pago?.id && s.pago_flow_id && String(pago.id) !== String(s.pago_flow_id));

export async function marcarPagada(c, s, pago) {
  if (esOtroPago(s, pago)) return pagoDoble(c, s, pago, 'con otra orden de Flow');
  if (!ESTADOS_DE_PAGO.includes(s.estado)) {
    // Sin pago anterior y en un estado que ya no recibe pagos (rechazada…).
    if (!s.pagado_at && pago?.id) return pagoParaRevisar(c, s, pago, `llegó un pago de ${pesos(pago.monto)} y la solicitud está «${s.estado}»: no avanzó. Revisa si hay que devolverlo.`);
    return { s, recien: false };
  }
  if (Math.round(Number(pago.monto)) !== Math.round(Number(s.monto))) {
    return pagoParaRevisar(c, s, pago, `Flow informó un pago de ${pesos(pago.monto)} y el expediente es por ${pesos(s.monto)}: revisar antes de continuar.`);
  }
  // Un pago que llega estando en «iniciada» (el enlace se creó pero no alcanzó
  // a quedar ligado) pasa primero por «pago pendiente».
  let actual = s;
  if (actual.estado === 'iniciada') actual = await transicionar(c, actual, 'pago_pendiente', { detalle: 'Enlace de Flow ligado al confirmar el pago', campos: { pago_flow_id: pago.id } });
  const n = await transicionar(c, actual, 'pagada', {
    detalle: `Pago confirmado por Flow (orden ${pago.commerce_order || '—'})`,
    campos: { pagado_at: pago.fecha_pago || new Date(), pago_flow_id: pago.id },
  });
  return { s: n, recien: true };
}

/** Mira el pago de Flow ligado y, si cambió, mueve el expediente. */
export async function sincronizarPago(c, s) {
  if (!ESTADOS_DE_PAGO.includes(s.estado) || !s.pago_flow_id) return { s, recien: false };
  const { rows: [p] } = await c.query(
    `SELECT id, estado, monto, fecha_pago, commerce_order FROM pago_flow WHERE id = $1`, [s.pago_flow_id]);
  if (!p) return { s, recien: false };
  if (p.estado === 'pagado') return marcarPagada(c, s, p);
  if (['rechazado', 'anulado'].includes(p.estado) && s.estado === 'pago_pendiente') {
    return { s: await transicionar(c, s, 'pago_rechazado', { detalle: `Flow informó el pago como ${p.estado}` }), recien: false };
  }
  return { s, recien: false };
}

/** Lo que pasa después del COMMIT cuando un expediente queda pagado. Nunca lanza. */
export async function efectosDePagada(s, token = null) {
  const t = token || tokenDe(s);
  if (t) await correos.correoPagoRecibido(s, t).catch((e) => console.warn(`⚠️ [OV] ${s.codigo}: no salió el correo de pago recibido:`, e.message));
  await avisarEquipo(s.organizacion_id, { titulo: `Oficina virtual ${s.codigo}: pago recibido`, descripcion: `${s.correo} pagó ${pesos(s.monto)}. Falta que complete sus datos.`, solicitudId: s.id });
}

// ---------------------------------------------------------------------------
// CONTRATOS DEL EQUIPO · el pago (14-11-2026)
// ---------------------------------------------------------------------------
// En la landing se paga primero y después se firma. En un contrato que arma el
// equipo (renovación o cliente nuevo) el cliente recibe JUNTOS el enlace de
// Flow y el contrato para firmar: el pago puede llegar con el contrato ya
// aceptado, en firma o firmado. No mueve el estado: deja `pagado_at` y la
// factura pendiente. La cláusula 3ª exige las dos cosas para habilitar, así que
// el alta en el CRM y el correo final salen cuando están el pago Y la firma.
const ESTADOS_PAGO_EQUIPO = ['aceptada', 'en_firma', 'firmada', 'entregada', 'error'];
export const esDelEquipo = (s) => s?.origen === 'equipo';

// ---------------------------------------------------------------------------
// PAGO POR TRANSFERENCIA (17-11-2026). «Es el mismo paso pero como si ya
// hubiera pagado… se marcaría como pagado o por pagar y hace todo el
// recorrido» (Felipe). Un administrador deja constancia de que el cliente pagó
// fuera de Flow y el contrato sigue el MISMO camino que un pago de Flow
// (factura, alta en el CRM, cobro pagado y correo final).
//
// La constancia es un evento con el texto PAGO_MANUAL, escrito en la misma
// transacción que `pagado_at`. Es la única llave para emitir una factura sin
// un pago confirmado de Flow (documentoTributario.js): un `pagado_at` suelto,
// como el del modo prueba, sigue sin abrirla (OV-2026-0092, 22-10-2026).
// ---------------------------------------------------------------------------
export const PAGO_MANUAL = 'Pago por transferencia registrado';

/** El evento que dice quién registró la transferencia y cuándo, o null. */
export async function pagoManualDe(c, solicitudId) {
  const { rows: [e] } = await c.query(
    `SELECT detalle, actor, usuario_id, created_at FROM ov_evento
      WHERE solicitud_id = $1 AND detalle LIKE $2 ORDER BY created_at DESC LIMIT 1`, [solicitudId, `${PAGO_MANUAL}%`]);
  return e || null;
}

/**
 * Deja pagado un contrato del equipo por transferencia. La validación (quién,
 * fecha, estado) la hace quien llama (contratosEquipo.js). El enlace de Flow
 * que se le hubiera mandado se suelta: si el cliente igual paga por ahí, el
 * pago llega como «posible pago doble» (marcarPagadoEquipo), no se cobra solo.
 */
export async function marcarPagoManualEquipo(c, s, { fecha, nota = '' }, usuario) {
  const enlaceViejo = s.pago_flow_id || null;
  const n = await actualizar(c, s.id, {
    pagado_at: instanteChile(fecha, 12), pago_flow_id: null,
    ...(s.doc_tipo === 'factura' && !s.doc_estado ? { doc_estado: 'pendiente' } : {}),
  });
  const quien = { actor: usuario?.nombre || 'Equipo', usuarioId: usuario?.usuarioId || null };
  await anotar(c, n, `${PAGO_MANUAL} por ${quien.actor}: ${pesos(s.monto)} el ${fechaCorta(fecha)}${nota ? ` · ${nota}` : ''}`, quien);
  if (enlaceViejo) {
    await anotar(c, n, 'El enlace de Flow que se le mandó antes sigue cobrable (Flow no los anula por API): anúlalo en el panel de Flow para que no pague dos veces.');
  }
  return n;
}

export async function marcarPagadoEquipo(c, s, pago) {
  if (!esDelEquipo(s)) return { s, recien: false };
  // Ya pagado (por transferencia, o por Flow con OTRA orden) y llega un pago de
  // Flow: no se marca nada; queda anotado una vez por orden, con la tarea de devolver.
  if (s.pagado_at && pago?.id) {
    if (await pagoManualDe(c, s.id)) return pagoDoble(c, s, pago, 'por transferencia');
    if (esOtroPago(s, pago)) return pagoDoble(c, s, pago, 'con otra orden de Flow');
    return { s, recien: false };
  }
  if (s.pagado_at) return { s, recien: false };
  if (!ESTADOS_PAGO_EQUIPO.includes(s.estado)) {
    return pago?.id ? pagoParaRevisar(c, s, pago, `llegó un pago de ${pesos(pago.monto)} y el contrato está «${s.estado}»: no avanzó. Revisa si hay que devolverlo.`) : { s, recien: false };
  }
  if (Math.round(Number(pago.monto)) !== Math.round(Number(s.monto))) {
    return pagoParaRevisar(c, s, pago, `Flow informó un pago de ${pesos(pago.monto)} y el contrato es por ${pesos(s.monto)}: revisar.`);
  }
  const n = await actualizar(c, s.id, {
    pagado_at: pago.fecha_pago || new Date(), pago_flow_id: pago.id,
    ...(s.doc_tipo === 'factura' && !s.doc_estado ? { doc_estado: 'pendiente' } : {}),
  });
  await anotar(c, n, `Pago confirmado por Flow (orden ${pago.commerce_order || '—'})`);
  return { s: n, recien: true };
}

/**
 * Boleta o sin documento: el sistema no los emite, así que queda la tarea. La
 * landing la crea al aceptar (ya pagó); un contrato del equipo, al pagar
 * (16-12-2026: antes un contrato del equipo con boleta no dejaba ninguna).
 */
export async function tareaDocumentoNoFactura(c, s, { medio = 'Flow', hoy = hoyChile() } = {}) {
  if (s.doc_tipo === 'boleta') {
    return crearTarea(c, {
      organizacionId: s.organizacion_id, prioridad: 'alta', venceAt: instanteChile(sumarDias(hoy, 1), 18),
      titulo: `Oficina virtual ${s.codigo}: emitir boleta a ${s.rep_nombre || s.razon_social}`,
      descripcion: `Persona natural con inicio de actividades en segunda categoría: le corresponde boleta, no factura.\nNombre: ${s.rep_nombre || '—'}\nRUT: ${s.rep_rut_enc ? rutParaMostrar(decrypt(s.rep_rut_enc)) : '—'}\nCorreo: ${s.rep_correo || s.correo}\nMonto: ${pesos(s.monto)} (IVA incluido), pagado por ${medio}. Plan: ${planDeSolicitud(s).plazoLargo}.\nEl sistema todavía no emite la boleta electrónica de venta (39): emítela en el SII y anota el folio en el expediente.`,
    });
  }
  if (s.doc_tipo === 'ninguno') {
    return crearTarea(c, {
      organizacionId: s.organizacion_id, prioridad: 'baja',
      titulo: `Oficina virtual ${s.codigo}: facturar cuando ${s.rep_nombre || s.razon_social} tenga RUT de empresa`,
      descripcion: `Persona natural sin inicio de actividades: por ahora no se emite documento tributario (Matías, 20-10-2026). Cuando informe su RUT de empresa, emitir la factura por ${s.precio_neto ? pesos(s.precio_neto) : '$45.000'} neto.`,
    });
  }
  return null;
}

/** Después del COMMIT de un pago del equipo: aviso, documento tributario, correo al cliente, MiGrup y, si ya firmó, alta y correo final. Nunca lanza. */
export async function efectosDePagoEquipo(s, deps = {}) {
  await avisarEquipo(s.organizacion_id, { titulo: `Oficina virtual ${s.codigo}: pago recibido`, descripcion: `${s.razon_social || s.correo} pagó ${pesos(s.monto)}.`, solicitudId: s.id }).catch(() => {});
  const prueba = /^PRUEBA-/.test(String(s.codigo || ''));
  if (!prueba && ['boleta', 'ninguno'].includes(s.doc_tipo)) {
    await enTransaccion((c) => tareaDocumentoNoFactura(c, s, { medio: deps.medio || 'Flow' }))
      .catch((e) => console.error(`❌ [OV] ${s.codigo}: tarea del documento tributario:`, e.message));
  }
  // El cliente sabe que se recibió y qué sigue. Firmado ya: le llega el correo final.
  if (['aceptada', 'en_firma'].includes(s.estado)) {
    await (deps.correoPago || correos.correoPagoEquipo)(s, { medio: deps.medio || 'Flow' })
      .catch((e) => console.warn(`⚠️ [OV] ${s.codigo}: no salió el correo de pago recibido:`, e.message));
  }
  if (s.doc_estado === 'pendiente') {
    // `deps.emitir` en las pruebas: nunca abren el robot del SII.
    const emitir = deps.emitir || ((id) => import('./documentoTributario.js').then((m) => m.emitirDocumento(id)));
    setImmediate(() => { Promise.resolve(emitir(s.id)).catch((e) => console.error(`❌ [OV] ${s.codigo}: emisión del documento:`, e.message)); });
  }
  // Primero el pago, después MiGrup (16-12-2026): con el pago, el contrato
  // enviado sube a firma. Uno ya en MiGrup (enviado antes de este cambio) sigue igual.
  if (s.estado === 'aceptada' && ['pendiente', 'error'].includes(s.migrup_estado)) {
    const { alPagarSubirAMigrup } = await import('./contratosEquipo.js');
    await alPagarSubirAMigrup(s, { firmar: deps.firmar });
  }
  if (s.estado === 'firmada') {
    try {
      const adm = await import('./admin.js');
      await adm.altaAutomatica(s.organizacion_id, s.id, { nombre: 'Sistema' });
      await adm.enviarCorreoFinal(s.organizacion_id, s.id, { nombre: 'Sistema' });
    } catch (e) { console.error(`❌ [OV] ${s.codigo}: cierre después del pago:`, e.message); }
  }
}

/** Lo llama flow.controllers.js (efectosDePago) cuando Flow confirma un pago. */
export async function alConfirmarPagoFlow(pago) {
  if (pago?.origen !== 'oficina_virtual') return null;
  const r = await enTransaccion(async (c) => {
    const { rows: [s] } = await c.query(
      `SELECT * FROM ov_solicitud
        WHERE pago_flow_id = $1::uuid OR id = NULLIF($2, '')::uuid
        ORDER BY (pago_flow_id = $1::uuid) DESC LIMIT 1 FOR UPDATE`,
      [pago.id, String(pago.detalle?.ovSolicitud || '').match(/^[0-9a-f-]{36}$/i)?.[0] || '']);
    if (!s) return null;
    return esDelEquipo(s) ? { ...(await marcarPagadoEquipo(c, s, pago)), equipo: true } : marcarPagada(c, s, pago);
  });
  if (r?.recien) await (r.equipo ? efectosDePagoEquipo(r.s) : efectosDePagada(r.s));
  await avisarPagoQueNoCalza(r);
  return r?.s || null;
}

/** El aviso al equipo de un pago doble o para revisar. Nunca lanza. */
export async function avisarPagoQueNoCalza(r) {
  if (!r?.s || !(r.pagoDoble || r.revisar)) return;
  await avisarEquipo(r.s.organizacion_id, {
    titulo: `Oficina virtual ${r.s.codigo}: ${r.pagoDoble ? 'posible pago doble' : 'pago para revisar'}`, prioridad: 'alta', solicitudId: r.s.id,
    descripcion: r.pagoDoble ? `${r.motivo}. Quedó la tarea de devolver uno.` : r.revisar,
  }).catch(() => {});
}

/**
 * A dónde vuelve el cliente desde Flow: a SU solicitud. Flow devuelve al
 * navegador de quien pagó con el token de Flow (secreto de ese pago), así que
 * llevarlo de vuelta con su acceso no se lo entrega a nadie más.
 */
export async function urlDeRetorno(pago) {
  if (pago?.origen !== 'oficina_virtual') return null;
  const idDetalle = String(pago.detalle?.ovSolicitud || '').match(/^[0-9a-f-]{36}$/i)?.[0] || null;
  const { rows: [s] } = await pool.query(
    `SELECT * FROM ov_solicitud WHERE pago_flow_id = $1::uuid OR id = $2::uuid ORDER BY (pago_flow_id = $1::uuid) DESC LIMIT 1`,
    [pago.id, idDetalle]);
  const t = s ? tokenDe(s) : null;
  return t ? `${correos.enlaceSolicitud(t)}?pago=${encodeURIComponent(pago.estado || '')}` : null;
}

// ---------------------------------------------------------------------------
// MODO PRUEBA · 21-10-2026
// ---------------------------------------------------------------------------
// «Queremos hacer pruebas, ¿puedes omitir el tema del pago?» (Felipe). Con
// OV_MODO_PRUEBA=1 el paso 2 no pasa por Flow: la solicitud queda pagada sin
// cobrar y el cliente sigue directo a los datos, el contrato y la firma.
// Para que una prueba no deje nada real:
//   · el código es PRUEBA-AAAA-NNNN (así se reconoce en todas partes);
//   · NO se emite factura en el SII (ver aceptar y documentoTributario.js);
//   · NO se da de alta en el CRM (admin.js · darDeAlta).
// OJO: mientras esté encendido, CUALQUIERA que entre a la landing pasa sin
// pagar. Se prende solo para probar y se apaga después.
export const modoPrueba = (env = process.env) => env.OV_MODO_PRUEBA === '1';
export const esPrueba = (s) => /^PRUEBA-/.test(String(s?.codigo || ''));
export const rutaSolicitud = (token) => `/oficina-virtual/solicitud/${encodeURIComponent(token)}`;

/**
 * PASO 2 · el cliente escribe su correo y va a pagar.
 * `tokenPrevio` es el que el navegador ya tenía: volver o recargar no abre otro
 * expediente (RF-06). Sin él, un correo que ya compró NO recibe el token de esa
 * compra (cualquiera que escriba ese correo entraría a los datos de otro): se le
 * manda el enlace a ese correo.
 */
export async function crearSolicitud({ nombre = null, correo, whatsapp = null, utm, tokenPrevio = null, otra = false, plan: planPedido = null, extras = [], equipo = false } = {}, deps = {}) {
  const email = validarCorreo(correo);
  if (!email) throw new ErrorOv('Escribe un correo válido: Flow te manda ahí el comprobante.');
  // WHATSAPP AL CONTRATAR · 17-12-2026 (Felipe): para escribirle si no termina
  // de pagar (src/services/ov/seguimiento.js). La página lo pide; acá es
  // opcional para no romper a quien llame sin él, pero si viene tiene que servir.
  const telefono = whatsapp === null || whatsapp === undefined || String(whatsapp).trim() === '' ? null : normalizarTelefono(whatsapp);
  if (whatsapp && String(whatsapp).trim() && !telefono) throw new ErrorOv('Escribe un WhatsApp válido, por ejemplo 9 1234 5678.');
  // NOMBRE AL CONTRATAR · 17-12-2026 (Felipe: «no sabemos el nombre de las
  // personas»). Opcional en la API, igual que el WhatsApp. Queda en rep_nombre
  // hasta que el cliente llene sus datos (ahí lo reemplaza el representante).
  const nombreContacto = String(nombre || '').replace(/\s+/g, ' ').trim().slice(0, 120) || null;
  if (nombreContacto && !/\p{L}/u.test(nombreContacto)) throw new ErrorOv('Escribe tu nombre.');
  // El plan lo elige el cliente; el MONTO sale de acá, nunca del navegador.
  // Sin plan es el anual (lo que había antes del 12-11-2026).
  const plan = planPedido === null || planPedido === undefined || planPedido === '' ? PLAN_ANUAL : planOv(planPedido);
  if (!plan) throw new ErrorOv('Elige uno de los planes: anual, 3 años o 5 años.');
  const org = await (deps.orgOv || orgOv)();
  if (!org) throw new ErrorOv('La venta online no está configurada en este servidor (falta OV_ORGANIZACION_ID).', 503);
  const crearEnlace = deps.crearEnlace || pf.crearEnlace;
  const correoEnlace = deps.correoEnlace || correos.correoEnlaceSolicitud;
  const prueba = deps.modoPrueba !== undefined ? deps.modoPrueba : modoPrueba();

  let sol = null; let token = null;
  if (tokenPrevio) {
    const s = await buscarPorToken(pool, tokenPrevio);
    // En modo prueba NO se reutiliza una solicitud normal (OV-…): quedaría
    // «pagada» sin pago y sin la marca PRUEBA, y el robot saldría a emitir una
    // factura real (pasó con la OV-2026-0092, 22-10-2026). Se abre una PRUEBA-….
    // Otro plan es otra compra (otro monto): esa solicitud sin pagar se deja.
    if (s && s.organizacion_id === org && ESTADOS_DE_PAGO.includes(s.estado) && s.correo === email && !s.vencida_at
        && (!prueba || esPrueba(s)) && planDeSolicitud(s).meses === plan.meses) {
      sol = s; token = tokenPrevio;
    }
  }
  if (!sol) {
    // En modo prueba se repite la compra con el mismo correo muchas veces: el
    // «ya tienes una pagada» solo estorba (Felipe, 22-10-2026).
    if (!otra && !prueba) {
      const { rows: [previa] } = await pool.query(
        `SELECT * FROM ov_solicitud
          WHERE organizacion_id = $1::uuid AND lower(correo) = $2 AND estado = ANY($3::text[])
            AND created_at > now() - interval '13 months'
          ORDER BY created_at DESC LIMIT 1`, [org, email, ESTADOS_YA_COMPRADO]);
      if (previa) {
        const t = tokenDe(previa);
        if (t) await correoEnlace(previa, t).catch((e) => console.warn('⚠️ [OV] No salió el correo con el enlace:', e.message));
        throw new ErrorOv('Este correo ya tiene una oficina virtual pagada. Te enviamos el enlace para continuar con esa solicitud.', 409, { yaExiste: true });
      }
    }
    const t = nuevoToken();
    if (!t.enc) throw new ErrorOv('El servidor no tiene configurado el cifrado (ENCRYPTION_KEY).', 503);
    const conPlan = await (deps.tieneColumnaPlanMeses || tieneColumnaPlanMeses)();
    const origen = limpiarUtm(utm);
    // Del equipo (sesión en Octopus, prueba del píxel…): no cuenta en el embudo.
    const conInterna = esVisitaInterna(origen, equipo === true) && await tieneColumnasEmbudo();
    sol = await enTransaccion(async (c) => {
      const extra = [...(conPlan ? ['plan_meses'] : []), ...(conInterna ? ['interna'] : [])];
      const valores = [...(conPlan ? [plan.meses] : []), ...(conInterna ? [true] : [])];
      const { rows: [s] } = await c.query(
        `INSERT INTO ov_solicitud (organizacion_id, numero, codigo, token_hash, token_enc, correo, monto, utm${extra.map((k) => `, ${k}`).join('')})
         SELECT $1::uuid, n.v, $7::text || to_char(now() AT TIME ZONE 'America/Santiago', 'YYYY') || '-' || lpad(n.v::text, 4, '0'),
                $2, $3, $4, $5, $6::jsonb${valores.map((_, i) => `, $${8 + i}`).join('')}
           FROM (SELECT nextval('ov_solicitud_numero_seq') AS v) n
         RETURNING *`,
        [org, t.hash, t.enc, email, plan.total, JSON.stringify(origen), prueba ? 'PRUEBA-' : 'OV-', ...valores]);
      await c.query(
        `INSERT INTO ov_evento (solicitud_id, de, a, detalle, actor, created_at) VALUES ($1, NULL, 'iniciada', $2, 'Cliente', clock_timestamp())`,
        [s.id, `${otra ? 'Solicitud nueva (el correo ya tenía otra)' : 'Solicitud creada desde la landing'} · plan ${plan.nombre.toLowerCase()}`]);
      return s;
    });
    token = t.token;
  }

  await registrarExtras(sol, email, extras);

  // El nombre y el WhatsApp que dejó (o corregidos al volver): mientras no
  // pague y no haya llenado sus datos.
  if (ESTADOS_DE_PAGO.includes(sol.estado) && !sol.tipo_cliente) {
    const campos = {
      ...(telefono && telefono !== sol.rep_telefono ? { rep_telefono: telefono } : {}),
      ...(nombreContacto && nombreContacto !== sol.rep_nombre ? { rep_nombre: nombreContacto } : {}),
    };
    if (Object.keys(campos).length) sol = await enTransaccion((c) => actualizar(c, sol.id, campos));
  }

  // TRAMITACIÓN DE PATENTE (16-11-2026): quien la pide en la landing recibe el
  // contrato «con poder» (el mandato para tramitarla en Providencia). La
  // tramitación se cotiza aparte, como dice la misma cláusula.
  const quierePatente = validarExtras(extras).some((x) => x.servicio === 'patente');
  if (quierePatente !== Boolean(sol.con_poder) && await tieneColumnasContratoNuevo()) {
    sol = await enTransaccion((c) => actualizar(c, sol.id, { con_poder: quierePatente }));
  }

  // Modo prueba: sin Flow. Queda pagada y el cliente va directo a sus datos.
  if (prueba) {
    const pagada = await enTransaccion(async (c) => {
      let s = (await c.query('SELECT * FROM ov_solicitud WHERE id = $1 FOR UPDATE', [sol.id])).rows[0];
      if (s.estado === 'iniciada' || s.estado === 'pago_rechazado') {
        s = await transicionar(c, s, 'pago_pendiente', { actor: 'Sistema', detalle: 'Modo prueba: sin enlace de Flow' });
      }
      if (s.estado === 'pago_pendiente') {
        s = await transicionar(c, s, 'pagada', { actor: 'Sistema', detalle: 'Modo prueba: pago omitido, no se cobró nada', campos: { pagado_at: new Date() } });
      }
      return s;
    });
    await efectosDePagada(pagada, token);
    return { token, codigo: pagada.codigo, urlPago: `${rutaSolicitud(token)}?pago=prueba`, prueba: true };
  }

  let enlace;
  try {
    enlace = await crearEnlace({
      organizacionId: org, origen: 'oficina_virtual', asunto: `Oficina virtual Simple Pyme · ${planDeSolicitud(sol).plazoLargo} · ${sol.codigo}`,
      // El monto lo pone el servidor, siempre (RF-04): el de la solicitud.
      monto: Number(sol.monto), email, detalle: { ovSolicitud: sol.id },
    });
  } catch (e) {
    console.error(`❌ [OV] ${sol.codigo}: no se pudo crear el enlace de Flow:`, e.message);
    // Queda en el historial (16-11-2026): la OV-2026-1184 quedó «iniciada» sin
    // enlace y sin rastro de por qué. El cliente ve el aviso de reintentar.
    await enTransaccion((c) => anotar(c, sol, `No se pudo crear el enlace de pago de Flow: ${String(e.message).slice(0, 300)}`)).catch(() => {});
    throw new ErrorOv('No pudimos conectar con el medio de pago. Intenta de nuevo en un momento.', 502, { token, codigo: sol.codigo });
  }

  await enTransaccion(async (c) => {
    const { rows: [s] } = await c.query('SELECT * FROM ov_solicitud WHERE id = $1 FOR UPDATE', [sol.id]);
    const campos = { pago_flow_id: enlace.pago.id };
    if (s.estado === 'pago_pendiente') await actualizar(c, s.id, campos);
    else if (['iniciada', 'pago_rechazado'].includes(s.estado)) {
      await transicionar(c, s, 'pago_pendiente', { actor: 'Cliente', detalle: enlace.reutilizado ? 'Enlace de Flow vigente reutilizado' : 'Enlace de Flow creado', campos });
    }
  });
  return { token, codigo: sol.codigo, urlPago: enlace.enlace };
}

/**
 * Servicios extra marcados al contratar (12-11-2026): se cotizan, no se cobran.
 * Quedan en el historial y en una tarea para el equipo, una sola vez por
 * solicitud y lista (volver a pagar con lo mismo no repite la tarea). Nunca
 * lanza: un problema acá no puede impedir el pago.
 */
async function registrarExtras(sol, email, extras) {
  const lineas = textoExtras(validarExtras(extras));
  if (!lineas.length) return;
  const detalle = `Pidió cotizar: ${lineas.join('; ')}`.slice(0, 1000);
  try {
    await enTransaccion(async (c) => {
      const { rows: [s] } = await c.query('SELECT * FROM ov_solicitud WHERE id = $1 FOR UPDATE', [sol.id]);
      const { rows: [ya] } = await c.query('SELECT 1 FROM ov_evento WHERE solicitud_id = $1 AND detalle = $2 LIMIT 1', [s.id, detalle]);
      if (ya) return;
      await anotar(c, s, detalle, { actor: 'Cliente' });
      await crearTarea(c, {
        organizacionId: s.organizacion_id, prioridad: 'alta', esPrueba: esPrueba(s),
        venceAt: instanteChile(sumarDias(hoyChile(), 1), 12),
        titulo: `Cotizar servicios extra · ${email} (${s.codigo})`,
        descripcion: [
          `Al contratar la oficina virtual (${s.codigo}, plan ${planDeSolicitud(s).nombre.toLowerCase()}) pidió cotizar:`,
          ...lineas.map((l) => `• ${l}`),
          '',
          `Correo: ${email}`,
          'No se cobró nada de esto: el pago de Flow es solo la oficina virtual. Escríbele con la cotización.',
          'Ojo: revisa que el giro se pueda con oficina virtual antes de ofrecer la creación de empresa.',
        ].join('\n'),
      });
    });
  } catch (e) {
    console.warn(`⚠️ [OV] ${sol.codigo}: no se registraron los servicios extra:`, e.message);
  }
}

/** GET del cliente. De paso, si Flow ya confirmó el pago, avanza. */
export async function verSolicitud(token) {
  const r = await enTransaccion(async (c) => {
    const s0 = await buscarPorToken(c, token, { bloquear: true });
    if (!s0) return null;
    const { s, recien } = await sincronizarPago(c, s0);
    return { s, recien, extras: await extrasPublicos(c, s) };
  });
  if (!r) throw new ErrorOv('No encontramos esa solicitud. Revisa el enlace del correo.', 404);
  if (r.recien) await efectosDePagada(r.s, token);
  return vistaPublica(r.s, r.extras);
}

// Una consulta a Flow por solicitud cada 15 s como máximo: el botón «Ya pagué»
// no puede convertirse en una forma de martillar la API de Flow.
const ultimaConsulta = new Map();
export async function verificarPago(token, deps = {}) {
  const s = await buscarPorToken(pool, token);
  if (!s) throw new ErrorOv('No encontramos esa solicitud.', 404);
  if (ESTADOS_DE_PAGO.includes(s.estado) && s.pago_flow_id) {
    const ahora = Date.now();
    if (ahora - (ultimaConsulta.get(s.id) || 0) > 15_000) {
      ultimaConsulta.set(s.id, ahora);
      const { rows: [p] } = await pool.query('SELECT token FROM pago_flow WHERE id = $1', [s.pago_flow_id]);
      if (p?.token) {
        try { await (deps.confirmarPorToken || pf.confirmarPorToken)(p.token); }
        catch (e) { console.warn(`⚠️ [OV] ${s.codigo}: Flow no respondió al verificar el pago:`, e.message); }
      }
    }
  }
  return verSolicitud(token);
}

// ---------------------------------------------------------------------------
// Paso 3 y 4 · datos y borrador
// ---------------------------------------------------------------------------
export async function siguienteVersion(c, solicitudId, tipo) {
  const { rows: [r] } = await c.query(
    `SELECT COALESCE(MAX(version), 0) + 1 AS v FROM ov_documento WHERE solicitud_id = $1 AND tipo = $2`, [solicitudId, tipo]);
  return Number(r.v);
}

/**
 * Genera (o confirma) el borrador con la fecha `hoy`. Si el PDF sale idéntico
 * al vigente no se guarda otro: recargar o volver a enviar los mismos datos no
 * crea un contrato nuevo (RF-06).
 */
export async function generarBorrador(c, s, datos, hoy, { actor = 'Cliente', detalle = null } = {}) {
  const { meses } = planDeSolicitud(s);
  const fin = finDeVigencia(hoy, meses);
  const { pdf, sha256, version } = await generarContratoPdf({
    ...datos, meses, folio: s.codigo, conPoder: Boolean(s.con_poder), fechaContrato: hoy, inicioVigencia: hoy, finVigencia: fin,
  });
  const { rows: [vigente] } = await c.query(
    `SELECT id, sha256, fecha_contrato FROM ov_documento WHERE solicitud_id = $1 AND tipo = 'borrador' AND vigente`, [s.id]);
  // Igual al vigente Y del mismo día: no hay nada nuevo. (Solo el sha256 no
  // basta: un borrador con otra fecha en la columna tiene que rehacerse igual.)
  if (vigente?.sha256 === sha256 && dia(vigente.fecha_contrato) === hoy && s.estado === 'borrador_generado') return s;
  await c.query(`UPDATE ov_documento SET vigente = false WHERE solicitud_id = $1 AND tipo = 'borrador' AND vigente`, [s.id]);
  const n = await siguienteVersion(c, s.id, 'borrador');
  await c.query(
    `INSERT INTO ov_documento (solicitud_id, tipo, version, contrato_version, fecha_contrato, sha256, contenido, tamano, vigente, creado_por)
     VALUES ($1, 'borrador', $2, $3, $4::date, $5, $6, $7, true, $8)`,
    [s.id, n, version, hoy, sha256, pdf, pdf.length, actor]);
  return transicionar(c, s, 'borrador_generado', {
    actor, detalle: detalle || `Borrador v${n} del ${fechaCorta(hoy)}`,
    campos: { contrato_version: version, fecha_contrato: hoy, inicio_vigencia: hoy, fin_vigencia: fin },
  });
}

/** Los datos validados (validarDatos) como columnas de ov_solicitud, con los RUT cifrados. */
export async function camposDeDatos(c, d) {
  const rutEmpresaEnc = encrypt(d.rutEmpresa); const repRutEnc = encrypt(d.repRut);
  if (!rutEmpresaEnc || !repRutEnc) throw new ErrorOv('El servidor no tiene configurado el cifrado (ENCRYPTION_KEY).', 503);
  return {
    tipo_cliente: d.tipoCliente, categoria_sii: d.categoriaSii, razon_social: d.razonSocial,
    rut_empresa_enc: rutEmpresaEnc, rut_empresa_hash: generateHash(d.rutEmpresa),
    rep_nombre: d.repNombre, rep_rut_enc: repRutEnc, rep_rut_hash: generateHash(d.repRut),
    rep_direccion: d.repDireccion, rep_comuna: d.repComuna, rep_region: d.repRegion,
    rep_correo: d.repCorreo, rep_telefono: d.repTelefono, giro: d.giro, codigo_actividad: d.codigoActividad,
    situacion: d.situacion, domicilio_actual: d.domicilioActual,
    ...(await tieneColumnasContratoNuevo(c) ? { operacion: d.operacion } : {}),
    ...(await tieneColumnaActividades(c) ? { actividades: JSON.stringify(d.actividades) } : {}),
  };
}

/** PUT de los datos: valida, guarda y genera el borrador. */
export async function guardarDatos(token, entrada, { hoy = hoyChile() } = {}) {
  const v = validarDatos(entrada);
  if (!v.ok) throw new ErrorOv('Revisa los datos marcados.', 400, { errores: v.errores });
  const d = v.datos;
  const r = await enTransaccion(async (c) => {
    const s0 = await buscarPorToken(c, token, { bloquear: true });
    if (!s0) return null;
    let { s, recien } = await sincronizarPago(c, s0);
    if (!ESTADOS_EDITABLES.includes(s.estado)) {
      throw new ErrorOv(ESTADOS_DE_PAGO.includes(s.estado)
        ? 'Todavía no tenemos la confirmación del pago. Espera unos segundos y vuelve a intentar.'
        : 'El contrato ya fue aceptado: los datos no se pueden cambiar.', 409);
    }
    const campos = await camposDeDatos(c, d);
    const corrige = s.estado !== 'pagada';
    s = s.estado === 'pagada'
      ? await transicionar(c, s, 'datos_completos', { actor: 'Cliente', detalle: 'Datos del contrato completados', campos })
      : await actualizar(c, s.id, campos);
    s = await generarBorrador(c, s, d, hoy, { actor: 'Cliente', detalle: corrige ? 'Datos corregidos: borrador nuevo' : null });
    return { s, recien, extras: await extrasPublicos(c, s) };
  });
  if (!r) throw new ErrorOv('No encontramos esa solicitud.', 404);
  if (r.recien) await efectosDePagada(r.s, token);
  return vistaPublica(r.s, r.extras);
}

/** El PDF que corresponde mostrar: el firmado, si no el aceptado, si no el borrador vigente. */
export async function contratoPublico(token) {
  const s = await buscarPorToken(pool, token);
  if (!s) throw new ErrorOv('No encontramos esa solicitud.', 404);
  const { rows: [d] } = await pool.query(
    `SELECT tipo, version, contenido, sha256 FROM ov_documento
      WHERE solicitud_id = $1 AND (tipo IN ('firmado', 'aceptado') OR (tipo = 'borrador' AND vigente))
      ORDER BY CASE tipo WHEN 'firmado' THEN 0 WHEN 'aceptado' THEN 1 ELSE 2 END, version DESC LIMIT 1`, [s.id]);
  if (!d) throw new ErrorOv('Todavía no hay un contrato generado.', 404);
  return { ...d, codigo: s.codigo, cliente: nombreDelClienteFila(s) };
}

// ---------------------------------------------------------------------------
// Paso 4 · aceptar
// ---------------------------------------------------------------------------
export const ADMIN_URL = () =>`${(process.env.FRONTEND_URL || FRONTEND_URL).replace(/\/+$/, '')}/oficina-virtual-admin`;

/**
 * Acepta el borrador que el cliente vio (su sha256). Si el borrador es de otro
 * día, se regenera con la fecha de hoy y se le pide revisarlo de nuevo (RF-09):
 * el contrato dice «En Providencia, a [fecha]» y empieza ese día.
 */
export async function aceptar(token, { sha256, ip = null, ua = null } = {}, { hoy = hoyChile(), emitir = null, firmar = null } = {}) {
  const r = await enTransaccion(async (c) => {
    let s = await buscarPorToken(c, token, { bloquear: true });
    if (!s) return null;
    if (s.estado !== 'borrador_generado') {
      throw new ErrorOv(['aceptada', 'en_firma', 'firmada', 'entregada', 'error'].includes(s.estado)
        ? 'Ya aceptaste este contrato.' : 'Todavía no hay un contrato para aceptar.', 409);
    }
    const { rows: [b] } = await c.query(
      `SELECT * FROM ov_documento WHERE solicitud_id = $1 AND tipo = 'borrador' AND vigente`, [s.id]);
    if (!b) throw new ErrorOv('Todavía no hay un contrato para aceptar.', 409);
    if (!sha256 || String(sha256) !== b.sha256) {
      throw new ErrorOv('El contrato cambió desde que lo abriste. Revisa la versión vigente antes de aceptar.', 409, { cambio: true });
    }
    if (dia(b.fecha_contrato) !== hoy) {
      const datos = datosDe(s);
      s = await generarBorrador(c, s, datos, hoy, { actor: 'Sistema', detalle: `El borrador era del ${fechaCorta(dia(b.fecha_contrato))}: se regeneró con la fecha de hoy antes de aceptar` });
      return { regenerado: true, s, extras: await extrasPublicos(c, s) };
    }
    const version = await siguienteVersion(c, s.id, 'aceptado');
    await c.query(
      `INSERT INTO ov_documento (solicitud_id, tipo, version, contrato_version, fecha_contrato, sha256, contenido, tamano, vigente, creado_por)
       VALUES ($1, 'aceptado', $2, $3, $4::date, $5, $6, $7, true, 'Cliente')`,
      [s.id, version, b.contrato_version, dia(b.fecha_contrato), b.sha256, b.contenido, b.tamano]);
    const doc = documentoTributario({ tipoCliente: s.tipo_cliente, categoriaSii: s.categoria_sii });
    // Una solicitud de prueba NUNCA emite un documento tributario real. Desde
    // el 23-10-2026 su factura queda «pendiente» igual que una real, pero
    // emitirDocumento la SIMULA (folio P-NNNN, sin abrir el SII) y manda el
    // correo con [PRUEBA]: así se prueba el flujo completo.
    const prueba = esPrueba(s);
    s = await transicionar(c, s, 'aceptada', {
      actor: 'Cliente', detalle: `Contrato aceptado (versión ${b.contrato_version}, sha256 ${b.sha256.slice(0, 12)}…)`,
      campos: {
        aceptado_at: new Date(), aceptado_ip: ip ? String(ip).slice(0, 64) : null, aceptado_ua: ua ? String(ua).slice(0, 500) : null,
        doc_tipo: doc, doc_estado: doc === 'factura' ? 'pendiente' : 'tarea_manual', migrup_estado: 'pendiente',
        ...(prueba && doc !== 'factura' ? { doc_error: 'Modo prueba: no se emite documento tributario.' } : {}),
      },
    });

    const org = s.organizacion_id;
    const nombreCliente = s.tipo_cliente === 'persona' ? s.rep_nombre : `${s.razon_social} (representante: ${s.rep_nombre})`;
    const tareaMigrup = await crearTarea(c, {
      organizacionId: org, prioridad: 'alta', venceAt: instanteChile(sumarDias(hoy, 1), 18),
      titulo: `Oficina virtual ${s.codigo}: enviar el contrato a firma en MiGrup`,
      descripcion: [
        `${nombreCliente} aceptó el contrato el ${fechaCorta(hoy)}.`,
        '',
        'Modo guiado (sin API de MiGrup):',
        `1. Descarga el contrato ACEPTADO desde Oficina Virtual → Solicitudes → ${s.codigo} (${ADMIN_URL()}).`,
        `2. Súbelo a MiGrup con 2 firmantes: Matías Olivos por Simple Pyme y ${s.rep_nombre} (${s.rep_correo}). El orden da igual.`,
        '3. En el sistema, marca «Enviado a MiGrup».',
        '4. Cuando firmen los dos, sube el PDF firmado: el correo final con los anexos sale solo.',
        'No le pidas claves al cliente: MiGrup le escribe directo.',
      ].join('\n'),
    });
    s = await actualizar(c, s.id, { tarea_id: tareaMigrup });
    if (prueba) {
      // Sin tareas de boleta ni de factura: no hay nada que emitir.
    } else {
      await tareaDocumentoNoFactura(c, s, { hoy });
    }
    return { regenerado: false, s, pdf: b.contenido, extras: await extrasPublicos(c, s) };
  });
  if (!r) throw new ErrorOv('No encontramos esa solicitud.', 404);
  if (!r.regenerado) {
    await correos.correoAceptado(r.s, token, r.pdf).catch((e) => console.warn(`⚠️ [OV] ${r.s.codigo}: no salió el correo de aceptación:`, e.message));
    await avisarEquipo(r.s.organizacion_id, { titulo: `Oficina virtual ${r.s.codigo}: contrato aceptado`, descripcion: 'Hay que enviarlo a firma en MiGrup (quedó la tarea).', solicitudId: r.s.id, prioridad: 'alta' });
    if (r.s.doc_estado === 'pendiente') {
      // El robot del SII tarda un minuto: no se espera. Si falla, queda una tarea.
      const lanzar = emitir || ((id) => import('./documentoTributario.js').then((m) => m.emitirDocumento(id)));
      setImmediate(() => { Promise.resolve(lanzar(r.s.id)).catch((e) => console.error(`❌ [OV] ${r.s.codigo}: emisión del documento:`, e.message)); });
    }
    // 04-11-2026: el robot de MiGrup, apagado salvo MIGRUP_AUTOMATICO=1. Tampoco
    // se espera: si falla, sigue abierta la tarea manual creada arriba.
    const lanzarFirma = firmar || ((id) => import('./firmaMigrup.js').then((m) => m.enviarAFirma(id)));
    setImmediate(() => { Promise.resolve(lanzarFirma(r.s.id)).catch((e) => console.error(`❌ [OV] ${r.s.codigo}: envío a MiGrup:`, e.message)); });
  }
  return { regenerado: r.regenerado, solicitud: vistaPublica(r.s, r.extras) };
}

// ---------------------------------------------------------------------------
// Devolución (RF-12)
// ---------------------------------------------------------------------------
/** `dia` más `n` días hábiles (sin sábados, domingos ni feriados). */
export function sumarDiasHabiles(diaInicio, n, festivos = new Set()) {
  let d = diaInicio; let cuenta = 0;
  while (cuenta < n) {
    d = sumarDias(d, 1);
    const dow = new Date(`${d}T12:00:00Z`).getUTCDay();
    if (dow !== 0 && dow !== 6 && !festivos.has(d)) cuenta++;
  }
  return d;
}

export async function solicitarDevolucion(token, entrada, { hoy = hoyChile(), festivos = null, anularMigrup = null } = {}) {
  const v = validarDevolucion(entrada);
  if (!v.ok) throw new ErrorOv('Revisa los datos de la cuenta.', 400, { errores: v.errores });
  const vence = sumarDiasHabiles(hoy, 10, festivos || await feriados());
  const r = await enTransaccion(async (c) => {
    let s = await buscarPorToken(c, token, { bloquear: true });
    if (!s) return null;
    if (!puedePedirDevolucion(s.estado)) {
      throw new ErrorOv(s.estado === 'devolucion_solicitada' ? 'Ya pediste la devolución.' : 'Esta solicitud no admite devolución.', 409);
    }
    const datosEnc = encrypt(JSON.stringify(v.datos));
    if (!datosEnc) throw new ErrorOv('El servidor no tiene configurado el cifrado (ENCRYPTION_KEY).', 503);
    const org = s.organizacion_id;
    const enFirma = s.estado === 'en_firma';
    const conFactura = s.doc_estado === 'emitido' && s.doc_folio;
    const emitiendo = s.doc_estado === 'emitiendo';
    await crearTarea(c, {
      organizacionId: org, prioridad: 'alta', venceAt: instanteChile(vence, 18),
      titulo: `Devolver ${pesos(s.monto)} · oficina virtual ${s.codigo} (vence ${fechaCorta(vence)})`,
      descripcion: [
        `${s.rep_nombre || s.correo} pidió la devolución el ${fechaCorta(hoy)}. Plazo: 10 días hábiles (${fechaCorta(vence)}).`,
        'Devolver en Flow o por transferencia. Los datos de la cuenta están en Oficina Virtual → Solicitudes (van cifrados: no se copian acá).',
        'Al terminar, marca «Devolución hecha» en el expediente.',
      ].join('\n'),
    });
    // En firma: el documento de MiGrup se anula solo después del COMMIT
    // (16-12-2026, firmaMigrup.anularContratoEnMigrup); si no se puede, ahí
    // queda la tarea de anularlo a mano.
    if (conFactura || emitiendo) {
      await crearTarea(c, {
        organizacionId: org, prioridad: 'alta',
        titulo: `Oficina virtual ${s.codigo}: nota de crédito${conFactura ? ` por la factura N° ${s.doc_folio}` : ''}`,
        descripcion: conFactura
          ? 'Se devuelve el dinero de una venta ya facturada: hay que anular la factura con una nota de crédito. No se devuelve dejando la factura viva.'
          : 'El robot estaba emitiendo la factura cuando el cliente pidió la devolución. Revisa en el SII si salió y, si salió, emite la nota de crédito.',
      });
    }
    const campos = { devolucion_solicitada_at: new Date(), devolucion_datos_enc: datosEnc };
    // Una factura que todavía no sale ya no tiene que salir.
    if (s.doc_estado === 'pendiente') Object.assign(campos, { doc_estado: 'tarea_manual', doc_error: 'Devolución solicitada antes de emitir: no emitir.' });
    s = await transicionar(c, s, 'devolucion_solicitada', { actor: 'Cliente', detalle: `Devolución solicitada; plazo ${fechaCorta(vence)}`, campos });
    return { s, enFirma, extras: await extrasPublicos(c, s) };
  });
  if (!r) throw new ErrorOv('No encontramos esa solicitud.', 404);
  if (r.enFirma) {
    const anular = anularMigrup || ((sid, o) => import('./firmaMigrup.js').then((f) => f.anularContratoEnMigrup(sid, o)));
    setImmediate(() => { Promise.resolve(anular(r.s.id, { motivo: 'con devolución solicitada' })).catch((e) => console.error(`❌ [OV] ${r.s.codigo}: anular en MiGrup tras la devolución:`, e.message)); });
  }
  await correos.correoDevolucion(r.s, vence).catch((e) => console.warn(`⚠️ [OV] ${r.s.codigo}: no salió el correo de devolución:`, e.message));
  await avisarEquipo(r.s.organizacion_id, { titulo: `Oficina virtual ${r.s.codigo}: devolución solicitada`, descripcion: `Plazo: ${fechaCorta(vence)}.`, solicitudId: r.s.id, prioridad: 'alta' });
  return { vence, solicitud: vistaPublica(r.s, r.extras) };
}

// ---------------------------------------------------------------------------
// Visitas a la landing (embudo, RF-14). Una por sesión del navegador.
// ---------------------------------------------------------------------------
const SESION_VALIDA = /^[A-Za-z0-9_-]{16,64}$/;

// `contratar_at` e `interna` llegan con la migración 2026-11-20_ov_embudo_detalle.
// Sin ellas se registra la visita como antes (sin el paso ni la marca).
let hayColumnasEmbudo = false;
export async function tieneColumnasEmbudo(c = pool) {
  if (hayColumnasEmbudo) return true;
  const { rows: [r] } = await c.query(
    `SELECT count(*)::int AS n FROM information_schema.columns
      WHERE table_schema = 'public' AND ((table_name = 'ov_visita' AND column_name IN ('contratar_at', 'interna'))
         OR (table_name = 'ov_solicitud' AND column_name = 'interna'))`);
  hayColumnasEmbudo = r.n === 3;
  return hayColumnasEmbudo;
}

/**
 * Una visita por sesión del navegador. Con `paso: 'contratar'` además anota
 * que llegó al paso «Contratar» (la primera vez); si entró directo ahí, la
 * visita se crea en ese momento. `equipo`: el navegador tiene sesión en Octopus.
 */
export async function registrarVisita({ sesion, utm, equipo = false, paso = null } = {}) {
  if (!SESION_VALIDA.test(String(sesion || ''))) throw new ErrorOv('Sesión inválida.');
  if (paso !== null && paso !== 'contratar') throw new ErrorOv('Paso desconocido.');
  const org = await orgOv();
  if (!org) return { ok: false };
  const limpio = limpiarUtm(utm);
  if (!(await tieneColumnasEmbudo())) {
    await pool.query(
      `INSERT INTO ov_visita (organizacion_id, sesion, utm) VALUES ($1::uuid, $2, $3::jsonb) ON CONFLICT (sesion) DO NOTHING`,
      [org, sesion, JSON.stringify(limpio)]);
    return { ok: true };
  }
  const interna = esVisitaInterna(limpio, equipo === true);
  const contratar = paso === 'contratar';
  // La marca de equipo solo se suma (nunca se borra): quien inicia sesión en
  // Octopus a mitad de camino deja de contar desde ahí.
  await pool.query(
    `INSERT INTO ov_visita (organizacion_id, sesion, utm, interna, contratar_at)
     VALUES ($1::uuid, $2, $3::jsonb, $4, CASE WHEN $5 THEN clock_timestamp() END)
     ON CONFLICT (sesion) DO UPDATE SET
       interna = ov_visita.interna OR EXCLUDED.interna,
       contratar_at = COALESCE(ov_visita.contratar_at, EXCLUDED.contratar_at)`,
    [org, sesion, JSON.stringify(limpio), interna, contratar]);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Barrido: lo que Flow confirmó sin avisar, y los expedientes abandonados
// ---------------------------------------------------------------------------
export async function barridoPagos() {
  const { rows } = await pool.query(
    `SELECT s.id FROM ov_solicitud s JOIN pago_flow p ON p.id = s.pago_flow_id
      WHERE s.estado IN ('iniciada', 'pago_pendiente', 'pago_rechazado')
        AND (p.estado = 'pagado' OR (p.estado IN ('rechazado', 'anulado') AND s.estado = 'pago_pendiente'))`);
  let pagadas = 0;
  for (const { id } of rows) {
    const r = await enTransaccion(async (c) => {
      const { rows: [s] } = await c.query('SELECT * FROM ov_solicitud WHERE id = $1 FOR UPDATE', [id]);
      return s ? sincronizarPago(c, s) : null;
    }).catch((e) => { console.error('❌ [OV] barrido de pagos:', e.message); return null; });
    if (r?.recien) { pagadas++; await efectosDePagada(r.s); }
    await avisarPagoQueNoCalza(r);
  }
  // Contratos del equipo con el pago de Flow ya confirmado y sin marcar (si el
  // aviso de Flow no llegó). Sin la columna `origen` no hay ninguno.
  const { rows: equipo } = await pool.query(
    `SELECT s.id FROM ov_solicitud s JOIN pago_flow p ON p.id = s.pago_flow_id
      WHERE to_jsonb(s)->>'origen' = 'equipo' AND s.pagado_at IS NULL AND p.estado = 'pagado'
        AND s.estado = ANY($1::text[])`, [ESTADOS_PAGO_EQUIPO]);
  for (const { id } of equipo) {
    const r = await enTransaccion(async (c) => {
      const { rows: [s] } = await c.query('SELECT * FROM ov_solicitud WHERE id = $1 FOR UPDATE', [id]);
      const { rows: [p] } = await c.query('SELECT id, estado, monto, fecha_pago, commerce_order FROM pago_flow WHERE id = $1', [s?.pago_flow_id]);
      return s && p ? marcarPagadoEquipo(c, s, p) : null;
    }).catch((e) => { console.error('❌ [OV] barrido de pagos (equipo):', e.message); return null; });
    if (r?.recien) { pagadas++; await efectosDePagoEquipo(r.s); }
    await avisarPagoQueNoCalza(r);
  }
  // Sin pagar por más de 7 días: vencida (no se borra; sale del embudo activo).
  const { rowCount: vencidas } = await pool.query(
    `UPDATE ov_solicitud SET vencida_at = now()
      WHERE estado IN ('iniciada', 'pago_pendiente', 'pago_rechazado') AND vencida_at IS NULL
        AND created_at < now() - interval '7 days'`);
  return { revisadas: rows.length + equipo.length, pagadas, vencidas };
}
