// ============================================================================
// OFICINA VIRTUAL · CONTRATOS QUE ARMA EL EQUIPO (RENOVACIONES) · 14-11-2026
// ----------------------------------------------------------------------------
// «Seleccionar una empresa y del contrato que ya tenemos poder editarlo… ver
// cómo vamos viendo el contrato al mismo tiempo y hacer las mejoras o cambios
// que el cliente necesite, y cuando estemos ok hacer la información en MiGrup»
// (Felipe, 14-11-2026). Decisiones del mismo día:
//   · se editan los DATOS, el plazo, el precio y las fechas, más una cláusula
//     de «acuerdos especiales»; las cláusulas de Matías no se tocan;
//   · el cliente paga por un enlace de Flow que le llega con el contrato;
//   · se puede elegir cualquier empresa del CRM (los contratos viejos de MiGrup
//     son de clientes que no siempre tienen el plan en el CRM).
//
// Un contrato del equipo es una ov_solicitud con origen 'equipo': usa el MISMO
// circuito que la venta en línea (PDF, robot de MiGrup, revisión de firmados,
// correo final con anexos, alta en el CRM, avisos de renovación). Lo distinto:
//   borrador (el equipo lo edita) → «Enviar» = queda fijo (aceptado), sale el
//   correo con el contrato y el enlace de pago → PAGO → recién ahí va a MiGrup
//   (16-12-2026: «el tipo paga y se hace el contrato») → firma → alta en el CRM
//   y correo final. Mientras no paga, corregirlo no deja nada vivo en MiGrup.
// El pago lo maneja solicitudes.js (marcarPagadoEquipo); la firma, admin.js.
// ============================================================================
import { pool } from '../../database/db.js';
import { decrypt, generateHash } from '../../utils/crypto.js';
import { cleanRut, validateRut } from '../../lib/rut.js';
import {
  validarDatos, planOv, finDeVigencia, documentoTributario, fechaCorta, pesos, rutParaMostrar, conPrecioPactado, PLAN_ANUAL,
} from '../../lib/ovSolicitud.js';
import { hoyChile, sumarDias, instanteChile } from '../../lib/hoyChile.js';
import {
  enTransaccion, actualizar, anotar, transicionar, datosDe, dia, ErrorOv, modoPrueba, nuevoToken, tokenDe,
  siguienteVersion, camposDeDatos, ADMIN_URL, tieneColumnasContratoNuevo, marcarPagoManualEquipo, pagoManualDe, efectosDePagoEquipo,
} from './solicitudes.js';
import { errorDePagoManual } from '../../lib/pagoDeCobro.js';
import { generarContratoPdf } from './contratoPdf.js';
import { facturaAnulada, anularFactura } from './documentoTributario.js';
import { crearTarea, avisarEquipo } from './avisos.js';
import * as correos from './correos.js';
import * as pf from '../flow/pagosFlow.js';
import { MESES_POR_PERIODICIDAD } from '../../lib/periodicidades.js';
import { buscarComuna } from '../../lib/comunasChile.js';
import { domicilioRepDesdeContrato } from '../../utils/domicilioRep.js';

export const MOTIVOS = ['nuevo', 'renovacion'];
export const MAX_ACUERDOS = 4000;
const EDITABLES = ['datos_completos', 'borrador_generado'];
// Enviado y sin la firma del cliente: se puede corregir (04-12-2026).
const CORREGIBLES = ['aceptada', 'en_firma'];
const corregible = (s) => CORREGIBLES.includes(s.estado) && !s.firmado_at;
const ES_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ES_DIA = /^\d{4}-\d{2}-\d{2}$/;
const exigirUuid = (id, que = 'Identificador') => { if (!ES_UUID.test(String(id || ''))) throw new ErrorOv(`${que} inválido.`, 400); };
const quien = (u) => ({ actor: u?.nombre || 'Equipo', usuarioId: u?.usuarioId || null });

// ---------------------------------------------------------------------------
// UN CONTRATO VIVO POR EMPRESA (11-12-2026). Matías rechazó el OV-2026-2021 de
// Isidora Torres (enviado, pagado y con la factura 1830) para cambiarle el
// objeto, e hizo otro: el sistema registró un segundo pago, salió a emitir una
// segunda factura y creó la tarea de devolverle la plata. Ya había pasado con
// OCARANZA (1726 y 1727). Mientras el cliente no firma, el contrato se
// CORRIGE: mismo código, mismo pago y misma factura. Hacer otro queda cerrado.
// ---------------------------------------------------------------------------
const VIVOS = ['aceptada', 'en_firma'];
export async function contratoVivoDeEmpresa(c, organizacionId, { empresaId = null, rutHash = null, excluirId = null, prueba = false }) {
  if (!empresaId && !rutHash) return null;
  const { rows: [v] } = await c.query(
    `SELECT id, codigo, estado, origen, doc_folio FROM ov_solicitud
      WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid AND estado = ANY($2::text[]) AND firmado_at IS NULL
        AND ($3::uuid IS NULL OR id <> $3::uuid)
        AND ((codigo LIKE 'PRUEBA-%') = $6)
        AND (($4::uuid IS NOT NULL AND empresa_id = $4::uuid) OR ($5::text IS NOT NULL AND rut_empresa_hash = $5::text))
      ORDER BY created_at DESC LIMIT 1`,
    [organizacionId, VIVOS, excluirId, empresaId, rutHash, prueba]);
  return v || null;
}
const mensajeContratoVivo = (v) => (v.origen === 'equipo'
  ? `Esta empresa ya tiene el contrato ${v.codigo} enviado y sin firmar${v.doc_folio ? ` (factura N° ${v.doc_folio})` : ''}. No hagas otro: ábrelo en Contratos y usa «Corregir contrato». Es el mismo contrato y no se emite otra factura.`
  : `Esta empresa ya tiene la solicitud ${v.codigo} de la página web, pagada o por pagar y sin firmar. Revísala en Solicitudes antes de hacer un contrato nuevo.`);
async function exigirSinOtroContrato(c, organizacionId, datos) {
  const v = await contratoVivoDeEmpresa(c, organizacionId, datos);
  if (v) throw new ErrorOv(mensajeContratoVivo(v), 409, { contratoVivo: { id: v.id, codigo: v.codigo, origen: v.origen } });
}

// ---------------------------------------------------------------------------
// Elegir la empresa
// ---------------------------------------------------------------------------
/** Empresas del CRM por nombre o RUT; primero las que ya tienen oficina virtual. */
export async function buscarEmpresas(organizacionId, q = '') {
  const texto = String(q || '').trim().slice(0, 80);
  const rut = cleanRut(texto);
  const rutHash = validateRut(rut) ? generateHash(rut) : null;
  const { rows } = await pool.query(
    `SELECT * FROM (
       SELECT e.id, e.razon_social, e.rut_encrypted, e.activo,
              (SELECT string_agg(p.nombre, ', ') FROM empresa_plan ep JOIN plan p ON p.id = ep.plan_id
                WHERE ep.empresa_id = e.id AND ep.fecha_termino IS NULL AND p.nombre ILIKE 'OFICINA VIRTUAL%') AS plan_ov,
              (SELECT max(s.fin_vigencia) FROM ov_solicitud s
                WHERE s.empresa_id = e.id AND s.estado IN ('firmada', 'entregada', 'error')) AS fin_contrato
         FROM empresa e
        WHERE e.organizacion_id IS NOT DISTINCT FROM $1::uuid AND e.es_prueba IS NOT TRUE
          AND CASE WHEN $3::text IS NOT NULL THEN e.rut_hash = $3
                   ELSE ($2 = '' OR e.razon_social ILIKE '%' || $2 || '%') END
     ) x
     ORDER BY (x.plan_ov IS NOT NULL) DESC, x.razon_social LIMIT 25`,
    [organizacionId, texto, rutHash]);
  return rows.map((r) => ({
    id: r.id, razonSocial: r.razon_social, rut: rutParaMostrar(decrypt(r.rut_encrypted)), activo: r.activo !== false,
    planOv: r.plan_ov || null, finContrato: r.fin_contrato ? dia(r.fin_contrato) : null,
  }));
}

/**
 * Lo que se sabe de una empresa para empezar su contrato: los datos de su
 * último contrato en el sistema (los más completos) o, si no tiene, los del CRM.
 * Sugiere el motivo y el inicio (el día después del contrato anterior).
 */
export async function prepararDesdeEmpresa(organizacionId, empresaId, { hoy = hoyChile() } = {}) {
  exigirUuid(empresaId, 'Empresa');
  const { rows: [e] } = await pool.query(
    `SELECT * FROM empresa WHERE id = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid`, [empresaId, organizacionId]);
  if (!e) throw new ErrorOv('No existe esa empresa en tu CRM.', 404);
  const { rows: [ultimo] } = await pool.query(
    `SELECT * FROM ov_solicitud
      WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid AND codigo NOT LIKE 'PRUEBA-%' AND tipo_cliente IS NOT NULL
        AND (empresa_id = $2 OR (rut_empresa_hash IS NOT NULL AND rut_empresa_hash = $3))
      ORDER BY created_at DESC LIMIT 1`, [organizacionId, e.id, e.rut_hash]);
  const { rows: [per] } = await pool.query(
    `SELECT p.*, (SELECT correo FROM persona_correo WHERE persona_id = p.id ORDER BY principal DESC LIMIT 1) AS correo,
            (SELECT telefono FROM persona_telefono WHERE persona_id = p.id ORDER BY principal DESC LIMIT 1) AS telefono
       FROM persona_empresa pe JOIN persona p ON p.id = pe.persona_id
      WHERE pe.empresa_id = $1 ORDER BY pe.principal DESC NULLS LAST LIMIT 1`, [e.id]);
  const { rows: planes } = await pool.query(
    `SELECT p.nombre, p.periodicidad, COALESCE(ep.precio_pactado, p.precio_base) AS precio,
            (SELECT max(cm.periodo) FROM cobro_mensual cm WHERE cm.empresa_plan_id = ep.id AND cm.estado::text <> 'ANULADA') AS ultimo_cobro
       FROM empresa_plan ep JOIN plan p ON p.id = ep.plan_id
      WHERE ep.empresa_id = $1 AND ep.fecha_termino IS NULL AND p.nombre ILIKE 'OFICINA VIRTUAL%'`, [e.id]);

  const nombrePersona = per ? [per.nombre, per.segundo_nombre, per.apellidos].filter(Boolean).join(' ').trim() : '';
  const desdeCrm = {
    tipoCliente: String(e.tipo_cliente || '').toLowerCase() === 'persona' ? 'persona' : 'empresa',
    categoriaSii: null,
    razonSocial: e.razon_social || '',
    rutEmpresa: rutParaMostrar(decrypt(e.rut_encrypted)),
    repNombre: e.nombre_rep || nombrePersona || '',
    repRut: rutParaMostrar(decrypt(e.rut_rep_encrypted) || decrypt(per?.rut_encrypted)),
    repDireccion: e.direccion_rep || per?.direccion || '',
    repComuna: e.direccion_rep ? (e.comuna_rep || '') : (per?.comuna || ''),
    repCorreo: per?.correo || e.email_corporativo || '',
    repTelefono: per?.telefono || e.telefono_corporativo || '',
    actividades: [],
    operacion: '',
  };
  const previo = ultimo ? datosDe(ultimo) : null;
  const datos = previo
    ? { ...previo, rutEmpresa: rutParaMostrar(previo.rutEmpresa), repRut: rutParaMostrar(previo.repRut) }
    : desdeCrm;
  // El CRM manda en la razón social (si se corrigió en la ficha después).
  if (previo && e.razon_social && datos.tipoCliente === 'empresa') datos.razonSocial = e.razon_social;
  // Y en el domicilio del representante, si la ficha es de la misma persona.
  if (previo && e.direccion_rep && e.rut_rep_hash === generateHash(cleanRut(String(previo.repRut || '')))) {
    datos.repDireccion = e.direccion_rep;
    datos.repComuna = e.comuna_rep || datos.repComuna;
    datos.repRegion = buscarComuna(datos.repComuna)?.region || datos.repRegion;
  }

  const finAnterior = ultimo?.fin_vigencia ? dia(ultimo.fin_vigencia) : null;
  // El plan que tiene hoy, con su vencimiento (exacto o estimado, ver arriba).
  const actuales = await planesOvConVencimiento(pool, organizacionId, { empresaId: e.id, hoy });
  const actual = actuales.filter((x) => x.vence).sort((a, b) => b.vence.localeCompare(a.vence))[0] || actuales[0] || null;
  // La renovación empieza el día después del vencimiento, aunque ya haya pasado
  // (renovación atrasada, 10-12-2026), salvo que venciera hace más de un año.
  const vence = actual?.vence || finAnterior;
  const inicio = vence && sumarDias(vence, 1) >= sumarDias(hoy, -366) ? sumarDias(vence, 1) : hoy;
  // Si ya tiene uno enviado y sin firmar, se avisa antes de escribir nada (11-12-2026).
  const vivo = await contratoVivoDeEmpresa(pool, organizacionId, { empresaId: e.id, rutHash: e.rut_hash || null, prueba: modoPrueba() });
  return {
    contratoVivo: vivo ? { id: vivo.id, codigo: vivo.codigo, origen: vivo.origen, folio: vivo.doc_folio || null, mensaje: mensajeContratoVivo(vivo) } : null,
    empresa: { id: e.id, razonSocial: e.razon_social, rut: rutParaMostrar(decrypt(e.rut_encrypted)), giroCrm: e.giro || null },
    datos,
    origenDatos: previo ? `su contrato ${ultimo.codigo}` : 'la ficha del CRM',
    planesOv: planes.map((p) => ({ nombre: p.nombre, periodicidad: p.periodicidad, precio: Number(p.precio), ultimoCobro: p.ultimo_cobro ? dia(p.ultimo_cobro) : null })),
    contratoAnterior: ultimo ? { codigo: ultimo.codigo, inicio: dia(ultimo.inicio_vigencia), fin: finAnterior, meses: ultimo.plan_meses } : null,
    planActual: actual,
    sugerido: {
      motivo: planes.length || ultimo ? 'renovacion' : 'nuevo',
      // El mismo plazo que tiene (1, 3 o 5 años); un plan mensual o raro, anual.
      meses: [12, 36, 60].includes(Number(actual?.meses)) ? Number(actual.meses) : Number(ultimo?.plan_meses) || 12,
      inicio,
      // Si su último contrato llevaba el poder (patente), la renovación también.
      conPoder: Boolean(ultimo?.con_poder),
    },
  };
}

// ---------------------------------------------------------------------------
// VENCIMIENTOS · qué oficina virtual vence y con qué plan (14-11-2026)
// ---------------------------------------------------------------------------
// «Si se me vence cualquier plan me debería indicar qué plan tiene y así
// renovar… seamos muy rigurosos» (Felipe). Cada cliente con un plan de oficina
// virtual vigente en el CRM, con la fecha en que vence y DE DÓNDE sale:
//   · «contrato»: el último contrato hecho en el sistema (landing o equipo),
//     firmado. Es la fecha exacta.
//   · «factura»: los clientes antiguos (contratos Word en MiGrup) no tienen la
//     fecha en el sistema. Se ESTIMA con su último cobro del plan: el período
//     facturado más los meses del plan (anual: factura de oct-2026 → vence el
//     30-09-2027). Se muestra como estimada, con el folio, para revisarla.
//   · un plan mensual no vence (se cobra cada mes) y uno sin cobros ni
//     contrato queda «sin fecha»: nunca se inventa.
export const DIAS_AVISO_VENCIMIENTO = 60;
const diasEntre = (desde, hasta) => Math.round((Date.parse(`${hasta}T12:00:00Z`) - Date.parse(`${desde}T12:00:00Z`)) / 86_400_000);

async function planesOvConVencimiento(c, organizacionId, { empresaId = null, hoy }) {
  const { rows } = await c.query(
    `SELECT e.id AS empresa_id, e.razon_social, e.activo, ep.id AS ep_id, p.nombre AS plan, p.periodicidad,
            COALESCE(ep.precio_pactado, p.precio_base) AS precio, ep.precio_pactado IS NOT NULL AS pactado,
            u.periodo AS cobro_periodo, u.folio AS cobro_folio, u.estado AS cobro_estado,
            k.id AS contrato_id, k.codigo AS contrato_codigo, k.inicio_vigencia AS contrato_inicio, k.fin_vigencia AS contrato_fin, k.plan_meses AS contrato_meses,
            r.id AS curso_id, r.codigo AS curso_codigo, r.estado AS curso_estado
       FROM empresa_plan ep
       JOIN plan p ON p.id = ep.plan_id
       JOIN empresa e ON e.id = ep.empresa_id
       LEFT JOIN LATERAL (
         SELECT cm.periodo, cm.folio, cm.estado::text AS estado FROM cobro_mensual cm
          WHERE cm.empresa_plan_id = ep.id AND cm.estado::text NOT IN ('ANULADA', 'POR_EMITIR')
          ORDER BY cm.periodo DESC LIMIT 1) u ON true
       LEFT JOIN LATERAL (
         SELECT s.id, s.codigo, s.inicio_vigencia, s.fin_vigencia, s.plan_meses FROM ov_solicitud s
          WHERE s.empresa_id = e.id AND s.codigo NOT LIKE 'PRUEBA-%' AND s.estado IN ('firmada', 'entregada', 'error') AND s.fin_vigencia IS NOT NULL
          ORDER BY s.fin_vigencia DESC LIMIT 1) k ON true
       LEFT JOIN LATERAL (
         SELECT s.id, s.codigo, s.estado FROM ov_solicitud s
          WHERE s.empresa_id = e.id AND s.origen = 'equipo' AND s.codigo NOT LIKE 'PRUEBA-%'
            AND s.estado IN ('datos_completos', 'borrador_generado', 'aceptada', 'en_firma')
          ORDER BY s.created_at DESC LIMIT 1) r ON true
      WHERE ep.fecha_termino IS NULL AND p.nombre ILIKE 'OFICINA VIRTUAL%'
        AND e.organizacion_id IS NOT DISTINCT FROM $1::uuid AND e.es_prueba IS NOT TRUE
        AND ($2::uuid IS NULL OR e.id = $2::uuid)`,
    [organizacionId, empresaId]);
  return rows.map((x) => {
    const meses = MESES_POR_PERIODICIDAD[x.periodicidad] ?? null;
    let vence = null; let fuente;
    if (x.periodicidad === 'mensual') fuente = { tipo: 'mensual', texto: 'Se cobra cada mes: no vence.' };
    else if (x.contrato_fin) {
      vence = dia(x.contrato_fin);
      fuente = { tipo: 'contrato', exacta: true, codigo: x.contrato_codigo, texto: `Fecha del contrato ${x.contrato_codigo}` };
    } else if (x.cobro_periodo && meses) {
      vence = finDeVigencia(dia(x.cobro_periodo), meses);
      const mes = new Date(`${dia(x.cobro_periodo)}T12:00:00Z`).toLocaleDateString('es-CL', { month: 'short', year: 'numeric', timeZone: 'UTC' });
      fuente = { tipo: 'factura', exacta: false, folio: x.cobro_folio, texto: `Estimada por ${x.cobro_folio ? `la factura N° ${x.cobro_folio}` : 'el cobro'} de ${mes} (${meses} meses)` };
    } else fuente = { tipo: 'sin_datos', texto: 'Sin contrato ni cobros del plan: no se puede saber cuándo vence.' };
    const dias = vence ? diasEntre(hoy, vence) : null;
    const estado = x.periodicidad === 'mensual' ? 'mensual' : vence === null ? 'sin_fecha'
      : dias < 0 ? 'vencido' : dias <= DIAS_AVISO_VENCIMIENTO ? 'por_vencer' : 'vigente';
    return {
      empresaId: x.empresa_id, razonSocial: x.razon_social, clienteActivo: x.activo !== false,
      plan: x.plan, periodicidad: x.periodicidad, meses, precio: Number(x.precio), pactado: x.pactado,
      vence, dias, estado, fuente,
      renovacionEnCurso: x.curso_id ? { id: x.curso_id, codigo: x.curso_codigo, estado: x.curso_estado } : null,
    };
  });
}

const ORDEN_ESTADO = { vencido: 0, por_vencer: 1, sin_fecha: 2, vigente: 3, mensual: 4 };
/** Todos los clientes con oficina virtual: primero lo vencido y lo que vence antes. */
export async function vencimientos(organizacionId, { hoy = hoyChile() } = {}) {
  const lista = await planesOvConVencimiento(pool, organizacionId, { hoy });
  lista.sort((a, b) => (ORDEN_ESTADO[a.estado] - ORDEN_ESTADO[b.estado]) || ((a.dias ?? 1e9) - (b.dias ?? 1e9)) || a.razonSocial.localeCompare(b.razonSocial));
  const cuenta = (e) => lista.filter((x) => x.estado === e).length;
  return { hoy, diasAviso: DIAS_AVISO_VENCIMIENTO, lista, resumen: { vencidos: cuenta('vencido'), porVencer: cuenta('por_vencer'), sinFecha: cuenta('sin_fecha'), total: lista.length } };
}

// ---------------------------------------------------------------------------
// Listar y ver
// ---------------------------------------------------------------------------
export async function listarContratos(organizacionId) {
  const { rows } = await pool.query(
    `SELECT id, codigo, estado, motivo, razon_social, empresa_id, plan_meses, monto, precio_neto, inicio_vigencia, fin_vigencia,
            pagado_at, migrup_estado, firmado_at, correo_entregado_at, preparado_por, created_at, updated_at
       FROM ov_solicitud WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid AND origen = 'equipo'
      ORDER BY created_at DESC LIMIT 200`, [organizacionId]);
  return rows.map((s) => ({
    id: s.id, codigo: s.codigo, estado: s.estado, motivo: s.motivo, razonSocial: s.razon_social, empresaId: s.empresa_id,
    plan: planOv(s.plan_meses)?.nombre || '', monto: Number(s.monto), precioPactado: s.precio_neto !== null,
    inicio: dia(s.inicio_vigencia), fin: dia(s.fin_vigencia), pagado: Boolean(s.pagado_at), firmado: Boolean(s.firmado_at),
    entregado: Boolean(s.correo_entregado_at), migrup: s.migrup_estado, preparadoPor: s.preparado_por,
    editable: EDITABLES.includes(s.estado), creado: s.created_at, actualizado: s.updated_at,
  }));
}

async function deLaOrganizacion(c, organizacionId, id, { bloquear = false } = {}) {
  exigirUuid(id);
  const { rows: [s] } = await c.query(
    `SELECT * FROM ov_solicitud WHERE id = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid AND origen = 'equipo'${bloquear ? ' FOR UPDATE' : ''}`,
    [id, organizacionId]);
  if (!s) throw new ErrorOv('No existe ese contrato.', 404);
  return s;
}

/** Lo que necesita el editor para seguir con un contrato guardado. */
export async function verContrato(organizacionId, id) {
  const s = await deLaOrganizacion(pool, organizacionId, id);
  const d = datosDe(s);
  const { rows: docs } = await pool.query(
    `SELECT id, tipo, version, created_at FROM ov_documento WHERE solicitud_id = $1 ORDER BY created_at DESC`, [s.id]);
  const manual = s.pagado_at && !s.pago_flow_id ? await pagoManualDe(pool, s.id) : null;
  return {
    id: s.id, codigo: s.codigo, estado: s.estado, motivo: s.motivo, empresaId: s.empresa_id, editable: EDITABLES.includes(s.estado),
    corregible: corregible(s), facturaAnulada: facturaAnulada(s),
    meses: Number(s.plan_meses) || 12, precioNeto: s.precio_neto, inicio: dia(s.inicio_vigencia), fin: dia(s.fin_vigencia),
    conPoder: Boolean(s.con_poder),
    acuerdos: s.acuerdos_especiales || '', preparadoPor: s.preparado_por,
    datos: d ? { ...d, rutEmpresa: rutParaMostrar(d.rutEmpresa), repRut: rutParaMostrar(d.repRut) } : null,
    pagado: Boolean(s.pagado_at), firmado: Boolean(s.firmado_at), entregado: Boolean(s.correo_entregado_at),
    // 'flow' | 'transferencia' | 'prueba' (pago omitido) | null (sin pagar)
    pagoMedio: !s.pagado_at ? null : manual ? 'transferencia' : s.pago_flow_id ? 'flow' : 'prueba',
    pagoDetalle: manual?.detalle || null, pagadoEl: s.pagado_at ? dia(s.pagado_at) : null,
    migrup: s.migrup_estado, migrupError: s.migrup_error, docFolio: s.doc_folio, monto: Number(s.monto),
    documentos: docs.map((x) => ({ id: x.id, tipo: x.tipo, version: x.version, fecha: x.created_at })),
  };
}

// ---------------------------------------------------------------------------
// Guardar el borrador
// ---------------------------------------------------------------------------
/** Revisa lo que manda el editor. Devuelve lo limpio o lanza con los errores por campo. */
export function validarContrato(entrada = {}, { hoy = hoyChile() } = {}) {
  const errores = {};
  const motivo = MOTIVOS.includes(entrada.motivo) ? entrada.motivo : null;
  if (!motivo) errores.motivo = 'Indica si es un contrato nuevo o una renovación.';
  const plan = planOv(entrada.meses) || null;
  if (!plan) errores.meses = 'Elige el plazo: 1, 3 o 5 años.';
  let precioNeto = entrada.precioNeto === '' || entrada.precioNeto === null || entrada.precioNeto === undefined
    ? null : Math.round(Number(String(entrada.precioNeto).replace(/[^\d]/g, '')));
  if (precioNeto !== null && !(precioNeto >= 1000)) errores.precioNeto = 'El precio neto tiene que ser de al menos $1.000.';
  if (plan && precioNeto === plan.neto) precioNeto = null;   // el de lista no es «pactado»
  const inicio = String(entrada.inicio || '');
  if (!ES_DIA.test(inicio) || Number.isNaN(Date.parse(`${inicio}T12:00:00Z`))) errores.inicio = 'Elige la fecha de inicio.';
  // RENOVACIÓN ATRASADA (10-12-2026, Matías): el cliente siguió usando la
  // dirección después de vencer y renueva tarde; la renovación parte el día
  // después del vencimiento, aunque ya pasó, para que no quede un hueco.
  // CONTRATO NUEVO CON FECHA PASADA (16-12-2026, Felipe): también, hasta un año
  // atrás. FERNANDO FERRUZOLA (OV-2026-2837) usa la dirección desde el 04-11 y
  // no tenía oficina antes: marcarlo «Renovación» le decía «renovación» en el
  // correo y en el cobro. La fecha del contrato (la de la firma) sigue siendo hoy.
  else if (inicio < sumarDias(hoy, -366)) errores.inicio = 'El inicio no puede ser de hace más de un año.';
  else if (inicio > sumarDias(hoy, 366)) errores.inicio = 'El inicio no puede ser en más de un año.';
  const acuerdos = String(entrada.acuerdos ?? '').replace(/\r/g, '').trim();
  if (acuerdos.length > MAX_ACUERDOS) errores.acuerdos = `Los acuerdos especiales no pueden pasar de ${MAX_ACUERDOS} caracteres.`;
  // Los datos del cliente: la misma validación de la landing. La «situación»
  // (empresa nueva o traslado) no va en el contrato: en uno del equipo, si no
  // viene, es «nueva».
  const v = validarDatos({ situacion: 'nueva', ...(entrada.datos || {}) });
  Object.assign(errores, v.errores);
  if (Object.keys(errores).length) throw new ErrorOv('Revisa los datos marcados.', 400, { errores });
  const fin = finDeVigencia(inicio, plan.meses);
  // CONTRATO CON PODER (16-11-2026): si el cliente contrató la tramitación de la
  // patente, el contrato lleva el mandato especial (cláusula 19ª).
  const conPoder = entrada.conPoder === true;
  return { motivo, plan: conPrecioPactado(plan, precioNeto), meses: plan.meses, precioNeto, inicio, fin, acuerdos, conPoder, datos: v.datos };
}

/**
 * La empresa del CRM a la que va el contrato (17-11-2026: «debe quedar guardado
 * al 100%»). El alta copia los datos del contrato a esa ficha, así que el RUT
 * tiene que ser el suyo: si no, se escribirían en la empresa equivocada. Si la
 * ficha no tiene RUT, el del contrato no puede ser de otra empresa del CRM.
 */
async function empresaDelContrato(c, organizacionId, empresaId, rutContrato) {
  const rut = cleanRut(String(rutContrato || ''));
  const mismoRut = async (excluir) => {
    const { rows: [otra] } = await c.query(
      `SELECT id, razon_social FROM empresa
        WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid AND rut_hash = $2 AND es_prueba IS NOT TRUE AND id <> $3::uuid
        LIMIT 1`, [organizacionId, generateHash(rut), excluir]);
    return otra || null;
  };
  const { rows: [emp] } = await c.query(
    `SELECT id, razon_social, rut_encrypted FROM empresa WHERE id = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid`, [empresaId, organizacionId]);
  if (!emp) throw new ErrorOv('No existe esa empresa en tu CRM.', 404);
  const rutFicha = cleanRut(String(decrypt(emp.rut_encrypted) || ''));
  if (rutFicha && rut && rutFicha !== rut) {
    throw new ErrorOv(`El RUT del contrato (${rutParaMostrar(rut)}) no es el de ${emp.razon_social} en el CRM (${rutParaMostrar(rutFicha)}). Corrige el RUT o elige la empresa correcta.`, 409,
      { errores: { rutEmpresa: `En el CRM, ${emp.razon_social} tiene el RUT ${rutParaMostrar(rutFicha)}.` } });
  }
  if (!rutFicha && rut) {
    const otra = await mismoRut(emp.id);
    if (otra) {
      throw new ErrorOv(`El RUT ${rutParaMostrar(rut)} es de ${otra.razon_social} en el CRM: elige esa empresa.`, 409,
        { errores: { rutEmpresa: `Ese RUT es de ${otra.razon_social} en el CRM.` } });
    }
  }
  return emp;
}

/** Crea o actualiza el borrador de un contrato del equipo y genera su PDF. */
export async function guardarContrato(organizacionId, entrada = {}, usuario, { hoy = hoyChile() } = {}) {
  if (!organizacionId) throw new ErrorOv('Sin organización.', 400);
  exigirUuid(entrada.empresaId, 'Empresa');
  const x = validarContrato(entrada, { hoy });
  const prueba = modoPrueba();
  const id = await enTransaccion(async (c) => {
    const emp = await empresaDelContrato(c, organizacionId, entrada.empresaId, x.datos.rutEmpresa);
    const campos = {
      ...(await camposDeDatos(c, x.datos)),
      correo: x.datos.repCorreo, monto: x.plan.total, plan_meses: x.meses, precio_neto: x.precioNeto,
      acuerdos_especiales: x.acuerdos || null, motivo: x.motivo, empresa_id: emp.id,
      ...(await tieneColumnasContratoNuevo(c) ? { con_poder: x.conPoder } : {}),
    };
    let s;
    if (entrada.id) {
      s = await deLaOrganizacion(c, organizacionId, entrada.id, { bloquear: true });
      if (!EDITABLES.includes(s.estado)) throw new ErrorOv(corregible(s) ? 'Este contrato ya se envió: usa «Corregir contrato».' : 'Este contrato ya no se puede editar.', 409);
      s = await actualizar(c, s.id, campos);
    } else {
      await exigirSinOtroContrato(c, organizacionId, { empresaId: emp.id, rutHash: generateHash(cleanRut(String(x.datos.rutEmpresa || ''))), prueba });
      const t = nuevoToken();
      if (!t.enc) throw new ErrorOv('El servidor no tiene configurado el cifrado (ENCRYPTION_KEY).', 503);
      const { rows: [nuevo] } = await c.query(
        `INSERT INTO ov_solicitud (organizacion_id, numero, codigo, token_hash, token_enc, correo, monto, plan_meses, estado,
                                   origen, preparado_por, utm)
         SELECT $1::uuid, n.v, $2::text || to_char(now() AT TIME ZONE 'America/Santiago', 'YYYY') || '-' || lpad(n.v::text, 4, '0'),
                $3, $4, $5, $6, $7, 'datos_completos', 'equipo', $8, '{}'::jsonb
           FROM (SELECT nextval('ov_solicitud_numero_seq') AS v) n
         RETURNING *`,
        [organizacionId, prueba ? 'PRUEBA-' : 'OV-', t.hash, t.enc, x.datos.repCorreo, x.plan.total, x.meses, usuario?.nombre || null]);
      await c.query(
        `INSERT INTO ov_evento (solicitud_id, de, a, detalle, actor, created_at) VALUES ($1, NULL, 'datos_completos', $2, $3, clock_timestamp())`,
        [nuevo.id, `Contrato ${x.motivo === 'renovacion' ? 'de renovación' : 'nuevo'} preparado por el equipo · plan ${x.plan.nombre.toLowerCase()}`, usuario?.nombre || 'Equipo']);
      s = await actualizar(c, nuevo.id, campos);
    }
    await generarBorradorEquipo(c, s, x, hoy, usuario);
    // Si la ficha no tenía el domicilio, queda desde el borrador: así no se vuelve
    // a escribir aunque el contrato se descarte (04-12-2026).
    if (!prueba) await domicilioRepDesdeContrato(c, emp.id, x.datos, { rutHash: generateHash(cleanRut(String(x.datos.repRut || ''))) });
    return s.id;
  });
  return verContrato(organizacionId, id);
}

// ---------------------------------------------------------------------------
// LA VISTA PREVIA ES EL PDF REAL (17-11-2026). «En la previsualización no sale
// la marca de agua… el documento completo al 100%» (Felipe). La vista HTML era
// una copia: sin logo, sin pie, sin páginas y sin la marca. Ahora el editor
// pide este PDF con lo que hay en pantalla (sin guardar nada) y lo muestra.
// La marca «PRUEBA — NO FIRMAR» va cuando el contrato es de prueba, como el
// que sube el robot a MiGrup.
// ---------------------------------------------------------------------------
const CAMPOS_VISTA = [
  'tipoCliente', 'categoriaSii', 'razonSocial', 'rutEmpresa', 'repNombre', 'repRut', 'repDireccion', 'repComuna', 'repRegion',
  'repCorreo', 'repTelefono', 'giro', 'codigoActividad', 'situacion', 'domicilioActual', 'operacion', 'acuerdos', 'folio',
  'fechaContrato', 'inicioVigencia', 'finVigencia',
];
export async function vistaPdf(entrada = {}, { hoy = hoyChile() } = {}) {
  const d = {};
  for (const k of CAMPOS_VISTA) if (entrada[k] !== undefined && entrada[k] !== null) d[k] = String(entrada[k]).slice(0, k === 'acuerdos' ? MAX_ACUERDOS : 2000);
  d.actividades = (Array.isArray(entrada.actividades) ? entrada.actividades : []).slice(0, 10)
    .map((a) => ({ codigo: String(a?.codigo ?? '').slice(0, 10), glosa: String(a?.glosa ?? '').slice(0, 300) }));
  d.meses = Number(entrada.meses) || PLAN_ANUAL.meses;
  d.precioNeto = Number(entrada.precioNeto) > 0 ? Math.round(Number(entrada.precioNeto)) : null;
  d.conPoder = entrada.conPoder === true;
  for (const k of ['fechaContrato', 'inicioVigencia', 'finVigencia']) if (!/^\d{4}-\d{2}-\d{2}$/.test(d[k] || '')) delete d[k];
  d.fechaContrato = d.fechaContrato || hoy;
  const prueba = d.folio ? d.folio.startsWith('PRUEBA-') : modoPrueba();
  const { MARCA_PRUEBA } = await import('./firmaMigrup.js');
  const { pdf } = await generarContratoPdf(d, { tolerante: true, marca: prueba ? MARCA_PRUEBA : null });
  return pdf;
}

/** El borrador con las fechas que eligió el equipo (la landing usa siempre «hoy»). */
async function generarBorradorEquipo(c, s, x, hoy, usuario) {
  const { pdf, sha256, version } = await generarContratoPdf({
    ...x.datos, meses: x.meses, precioNeto: x.precioNeto, acuerdos: x.acuerdos,
    folio: s.codigo, conPoder: x.conPoder ?? Boolean(s.con_poder),
    fechaContrato: hoy, inicioVigencia: x.inicio, finVigencia: x.fin,
  });
  const { rows: [vigente] } = await c.query(
    `SELECT sha256 FROM ov_documento WHERE solicitud_id = $1 AND tipo = 'borrador' AND vigente`, [s.id]);
  const fechas = { contrato_version: version, fecha_contrato: hoy, inicio_vigencia: x.inicio, fin_vigencia: x.fin };
  if (vigente?.sha256 === sha256) return s.estado === 'borrador_generado' ? actualizar(c, s.id, fechas) : transicionar(c, s, 'borrador_generado', { ...quien(usuario), campos: fechas });
  await c.query(`UPDATE ov_documento SET vigente = false WHERE solicitud_id = $1 AND tipo = 'borrador' AND vigente`, [s.id]);
  const n = await siguienteVersion(c, s.id, 'borrador');
  await c.query(
    `INSERT INTO ov_documento (solicitud_id, tipo, version, contrato_version, fecha_contrato, sha256, contenido, tamano, vigente, creado_por)
     VALUES ($1, 'borrador', $2, $3, $4::date, $5, $6, $7, true, $8)`,
    [s.id, n, version, hoy, sha256, pdf, pdf.length, usuario?.nombre || 'Equipo']);
  return transicionar(c, s, 'borrador_generado', {
    ...quien(usuario), detalle: `Borrador v${n}: ${pesos(x.plan.neto)} + IVA, del ${fechaCorta(x.inicio)} al ${fechaCorta(x.fin)}${x.acuerdos ? ', con acuerdos especiales' : ''}`,
    campos: fechas,
  });
}

/** Un borrador que no se envió se puede descartar. Lo enviado queda (es un contrato). */
export async function descartarContrato(organizacionId, id) {
  return enTransaccion(async (c) => {
    const s = await deLaOrganizacion(c, organizacionId, id, { bloquear: true });
    if (!EDITABLES.includes(s.estado)) throw new ErrorOv('Este contrato ya se envió al cliente: no se puede descartar.', 409);
    await c.query(`DELETE FROM ov_solicitud WHERE id = $1`, [s.id]);
    return { ok: true, codigo: s.codigo };
  });
}

// ---------------------------------------------------------------------------
// PAGO POR TRANSFERENCIA (17-11-2026): «se marcaría como pagado o por pagar y
// hace todo el recorrido» (Felipe). Al enviar se elige «Ya pagó» (sin enlace de
// Flow) o «Por pagar» (con enlace, como siempre); y un contrato enviado sin
// pagar se puede marcar pagado después. Solo un administrador: es dejar algo
// pagado sin que lo confirme ningún banco.
// ---------------------------------------------------------------------------
export const DIAS_ATRAS_PAGO = 180;
const exigirAdmin = (usuario) => {
  if (usuario?.rol !== 'Administrador') throw new ErrorOv('Solo un administrador puede marcar un contrato como pagado sin Flow.', 403);
};

/** La fecha y la nota de la transferencia. Sin fecha = hoy. */
export function validarPagoManual(entrada = {}, { hoy = hoyChile() } = {}) {
  const fecha = String(entrada?.fecha || hoy).slice(0, 10);
  const nota = String(entrada?.nota ?? '').replace(/\s+/g, ' ').trim().slice(0, 300);
  const error = errorDePagoManual({ medio: 'transferencia', fecha, nota }, hoy)
    || (fecha < sumarDias(hoy, -DIAS_ATRAS_PAGO) ? `La fecha de pago es de hace más de ${DIAS_ATRAS_PAGO} días: revísala.` : null);
  if (error) throw new ErrorOv(error, 400, { errores: { fechaPago: error } });
  return { fecha, nota };
}

/**
 * «Ya pagó» en un contrato enviado y sin pagar: queda pagado por
 * transferencia y sigue solo (factura; si ya está firmado, alta y correo final).
 */
export async function registrarPagoContrato(organizacionId, id, usuario, entrada = {}, deps = {}) {
  exigirAdmin(usuario);
  const hoy = deps.hoy || hoyChile();
  const pago = validarPagoManual(entrada, { hoy });
  const s = await enTransaccion(async (c) => {
    const x = await deLaOrganizacion(c, organizacionId, id, { bloquear: true });
    if (x.pagado_at) throw new ErrorOv('Este contrato ya figura pagado.', 409);
    if (EDITABLES.includes(x.estado)) throw new ErrorOv('El contrato todavía no se envía: márcalo como «Ya pagó» al enviarlo.', 409);
    if (!['aceptada', 'en_firma', 'firmada'].includes(x.estado)) throw new ErrorOv('Este contrato ya no admite registrar un pago.', 409);
    if ((deps.modoPrueba ?? modoPrueba()) && !esPruebaCodigo(x)) throw new ErrorOv('El modo prueba está encendido: no se registran pagos de contratos reales.', 409);
    // Si Flow ya confirmó el pago (y el barrido no alcanzó a marcarlo), no se
    // registra otro: sería cobrarle dos veces.
    if (x.pago_flow_id) {
      const { rows: [p] } = await c.query(`SELECT estado FROM pago_flow WHERE id = $1`, [x.pago_flow_id]);
      if (p?.estado === 'pagado') throw new ErrorOv('Flow ya confirmó el pago de este contrato: en unos minutos queda pagado solo.', 409);
    }
    return marcarPagoManualEquipo(c, x, pago, usuario);
  });
  await efectosDePagoEquipo(s, { emitir: deps.emitir, firmar: deps.firmar, correoPago: deps.correoPago, medio: 'transferencia' });
  return { contrato: await verContrato(organizacionId, s.id) };
}

/**
 * La tarea por si el robot no alcanza a subir el contrato a MiGrup. Se crea
 * cuando el contrato está PAGADO (16-12-2026): antes no hay nada que subir, y
 * una tarea «enviar a firma» con un contrato sin pagar invitaba a subirlo a mano.
 */
const tareaDeMigrup = (c, s, usuario, hoy, { corregido = false } = {}) => crearTarea(c, {
  organizacionId: s.organizacion_id, prioridad: 'alta', venceAt: instanteChile(sumarDias(hoy, 1), 18),
  titulo: `Oficina virtual ${s.codigo}: enviar el contrato a firma en MiGrup`,
  descripcion: [
    `Contrato ${s.motivo === 'renovacion' ? 'de renovación' : 'nuevo'}${corregido ? ' CORREGIDO (reemplaza al anterior)' : ''} de ${s.razon_social} preparado por ${usuario?.nombre || 'el equipo'}, pagado. Tarea del ${fechaCorta(hoy)}.`,
    '',
    'Si el robot no alcanzó a subirlo a MiGrup (esta tarea sigue abierta):',
    `1. Descarga el contrato desde Oficina Virtual → Contratos → ${s.codigo} (${ADMIN_URL()}?sub=contratos).`,
    `2. Súbelo a MiGrup con 2 firmantes: Matías Olivos por Simple Pyme y ${s.rep_nombre} (${s.rep_correo}).`,
    '3. Cuando firmen los dos, sube el PDF firmado en la solicitud: el correo final con los anexos sale cuando además esté pagado.',
  ].join('\n'),
});

// ---------------------------------------------------------------------------
// Enviar: el contrato queda fijo, el cliente recibe el contrato y el enlace de
// pago, y va a firma en MiGrup.
// ---------------------------------------------------------------------------
export async function enviarContrato(organizacionId, id, usuario, deps = {}) {
  const hoy = deps.hoy || hoyChile();
  const prueba = deps.modoPrueba !== undefined ? deps.modoPrueba : modoPrueba();
  // «Ya pagó» (transferencia): en modo prueba no hace falta, el pago se omite igual.
  let pagoManual = null;
  if (deps.pago?.yaPagado && !prueba) {
    exigirAdmin(usuario);
    pagoManual = validarPagoManual(deps.pago, { hoy });
  }
  const r = await enTransaccion(async (c) => {
    let s = await deLaOrganizacion(c, organizacionId, id, { bloquear: true });
    if (s.estado !== 'borrador_generado') throw new ErrorOv(EDITABLES.includes(s.estado) ? 'Guarda el contrato antes de enviarlo.' : 'Este contrato ya se envió.', 409);
    // Un contrato REAL con el modo prueba encendido quedaba «pagado» sin cobrar y
    // con la firma simulada (16-12-2026). Igual que corregir y registrar pago.
    if (prueba && !esPruebaCodigo(s)) throw new ErrorOv('El modo prueba está encendido: un contrato real no se envía (quedaría pagado sin cobrarle). Apaga el modo prueba o prepara un contrato de prueba.', 409);
    // Un borrador viejo de la misma empresa no puede salir al lado de otro vivo.
    await exigirSinOtroContrato(c, organizacionId, { empresaId: s.empresa_id, rutHash: s.rut_empresa_hash, excluirId: s.id, prueba: esPruebaCodigo(s) });
    // El contrato lleva la fecha del día en que se envía.
    if (dia(s.fecha_contrato) !== hoy) {
      const d = datosDe(s);
      s = await generarBorradorEquipo(c, s, {
        datos: d, meses: d.meses, precioNeto: s.precio_neto, acuerdos: s.acuerdos_especiales || '', conPoder: Boolean(s.con_poder), inicio: dia(s.inicio_vigencia), fin: dia(s.fin_vigencia),
        plan: conPrecioPactado(planOv(d.meses) || PLAN_ANUAL, s.precio_neto),
      }, hoy, { nombre: 'Sistema' });
    }
    const { rows: [b] } = await c.query(`SELECT * FROM ov_documento WHERE solicitud_id = $1 AND tipo = 'borrador' AND vigente`, [s.id]);
    if (!b) throw new ErrorOv('El contrato no tiene borrador: guárdalo de nuevo.', 409);
    const version = await siguienteVersion(c, s.id, 'aceptado');
    await c.query(
      `INSERT INTO ov_documento (solicitud_id, tipo, version, contrato_version, fecha_contrato, sha256, contenido, tamano, vigente, creado_por)
       VALUES ($1, 'aceptado', $2, $3, $4::date, $5, $6, $7, true, $8)`,
      [s.id, version, b.contrato_version, dia(b.fecha_contrato), b.sha256, b.contenido, b.tamano, usuario?.nombre || 'Equipo']);
    const doc = documentoTributario({ tipoCliente: s.tipo_cliente, categoriaSii: s.categoria_sii });
    s = await transicionar(c, s, 'aceptada', {
      ...quien(usuario), detalle: `Contrato enviado al cliente para pagar y firmar (versión ${b.contrato_version}, sha256 ${b.sha256.slice(0, 12)}…)`,
      campos: {
        aceptado_at: new Date(), aceptado_ua: `Equipo: ${usuario?.nombre || '—'}`.slice(0, 500),
        // La factura sale cuando paga (marcarPagadoEquipo); boleta o sin
        // inicio de actividades quedan como tarea, igual que en la landing.
        doc_tipo: doc, doc_estado: doc === 'factura' ? null : 'tarea_manual', migrup_estado: 'pendiente',
      },
    });
    if (prueba) {
      s = await actualizar(c, s.id, { pagado_at: new Date(), ...(doc === 'factura' ? { doc_estado: 'pendiente' } : {}) });
      await anotar(c, s, 'Modo prueba: pago omitido, no se cobró nada');
    } else if (pagoManual) {
      s = await marcarPagoManualEquipo(c, s, pagoManual, usuario);
    }
    // Pagado: va a MiGrup ahora. Sin pagar: sube cuando llegue el pago (alPagarSubirAMigrup).
    if (s.pagado_at) s = await actualizar(c, s.id, { tarea_id: await tareaDeMigrup(c, s, usuario, hoy) });
    else await anotar(c, s, 'El contrato sube a MiGrup para firmar cuando llegue el pago.', quien(usuario));
    return s;
  });
  const { avisos, urlPago } = await entregarAlCliente(r, usuario, deps);
  if ((prueba || pagoManual) && r.doc_estado === 'pendiente') {
    const emitir = deps.emitir || ((sid) => import('./documentoTributario.js').then((m) => m.emitirDocumento(sid)));
    setImmediate(() => { Promise.resolve(emitir(r.id)).catch((e) => console.error(`❌ [OV] ${r.codigo}: emisión del documento:`, e.message)); });
  }
  await avisarEquipo(organizacionId, {
    titulo: `Oficina virtual ${r.codigo}: contrato enviado a ${r.razon_social}`,
    descripcion: pagoManual ? `Pagado por transferencia (${pesos(r.monto)}): falta la firma en MiGrup.` : `Para pagar ${pesos(r.monto)}. Cuando pague, el contrato sube solo a MiGrup para firmar.`, solicitudId: r.id,
  }).catch(() => {});
  return { contrato: await verContrato(organizacionId, r.id), avisos, urlPago };
}

/**
 * Llegó el pago de un contrato enviado (Flow o «Ya pagó»): queda la tarea de
 * respaldo y el robot lo sube a MiGrup. Lo llama efectosDePagoEquipo después
 * del COMMIT del pago. Nunca lanza.
 */
export async function alPagarSubirAMigrup(s, deps = {}) {
  try {
    const listo = await enTransaccion(async (c) => {
      const { rows: [x] } = await c.query('SELECT * FROM ov_solicitud WHERE id = $1 FOR UPDATE', [s.id]);
      if (!x || x.origen !== 'equipo' || !x.pagado_at || x.estado !== 'aceptada') return null;
      // Pagado con un envío anterior que falló (como OV-2026-2837): el robot no
      // lo reintenta solo (puede haber quedado a medias en MiGrup). Se avisa.
      if (x.migrup_estado === 'error') {
        await anotar(c, x, 'Pagado, pero el envío anterior a MiGrup quedó con error: usa «Revisar en MiGrup».');
        return { conError: x };
      }
      if (x.migrup_estado !== 'pendiente') return null;
      const { rows: [t] } = x.tarea_id
        ? await c.query(`SELECT 1 FROM tarea WHERE id = $1 AND estado NOT IN ('completada', 'cancelada')`, [x.tarea_id]) : { rows: [] };
      // migrup_tomado_at: si el servidor se reinicia antes del envío, el barrido
      // de firmas lo retoma (sin esa marca no reintenta nada).
      await actualizar(c, x.id, {
        migrup_tomado_at: new Date(),
        ...(t ? {} : { tarea_id: await tareaDeMigrup(c, x, { nombre: 'Sistema' }, deps.hoy || hoyChile()) }),
      });
      await anotar(c, x, 'Pagado: el contrato sube a MiGrup para firmar.');
      return x;
    });
    if (!listo) return { omitida: true };
    if (listo.conError) {
      const x = listo.conError;
      await avisarEquipo(x.organizacion_id, {
        titulo: `Oficina virtual ${x.codigo}: pagado, falta subirlo a MiGrup`, prioridad: 'alta', solicitudId: x.id,
        descripcion: `${x.razon_social} pagó, pero el envío anterior a MiGrup quedó con error${x.migrup_error ? ` (${String(x.migrup_error).slice(0, 200)})` : ''}. En Oficina Virtual → Contratos → ${x.codigo}, usa «Revisar en MiGrup»: si no está, lo sube.`,
      }).catch(() => {});
      return { ok: false, conError: true };
    }
    const firmar = deps.firmar || ((sid) => import('./firmaMigrup.js').then((m) => m.enviarAFirma(sid, { activo: true })));
    setImmediate(() => { Promise.resolve(firmar(listo.id)).catch((e) => console.error(`❌ [OV] ${listo.codigo}: envío a MiGrup tras el pago:`, e.message)); });
    return { ok: true };
  } catch (e) {
    console.error(`❌ [OV] ${s?.codigo}: subir a MiGrup tras el pago:`, e.message);
    return { ok: false, motivo: e.message };
  }
}

/** Después del COMMIT: el enlace de pago (si falta), el correo con el contrato y la subida a MiGrup. */
async function entregarAlCliente(r, usuario, deps = {}, { corregido = false } = {}) {
  const avisos = [];
  let urlPago = null;
  // Ya pagado (prueba o transferencia): no se le manda a pagar.
  if (!r.pagado_at) {
    try {
      const enlace = await (deps.crearEnlace || pf.crearEnlace)({
        organizacionId: r.organizacion_id, origen: 'oficina_virtual', empresaId: r.empresa_id,
        asunto: `Oficina virtual Simple Pyme · ${r.motivo === 'renovacion' ? 'renovación ' : ''}${planOv(r.plan_meses)?.plazoLargo || ''} · ${r.codigo}`,
        monto: Number(r.monto), email: r.rep_correo || r.correo, detalle: { ovSolicitud: r.id }, creadoPor: usuario?.usuarioId || null,
      });
      urlPago = enlace.enlace;
      await enTransaccion(async (c) => {
        const x = await actualizar(c, r.id, { pago_flow_id: enlace.pago.id });
        await anotar(c, x, enlace.reutilizado ? 'Enlace de Flow vigente reutilizado' : 'Enlace de pago de Flow creado', quien(usuario));
      });
    } catch (e) {
      avisos.push(`No se pudo crear el enlace de pago de Flow (${e.message}). El correo sale sin enlace: usa «Reenviar al cliente» cuando Flow responda.`);
    }
  }
  const { rows: [aceptado] } = await pool.query(
    `SELECT contenido FROM ov_documento WHERE solicitud_id = $1 AND tipo = 'aceptado' ORDER BY version DESC LIMIT 1`, [r.id]);
  try {
    await (deps.correo || correos.correoContratoEquipo)(r, { urlPago, pdf: aceptado?.contenido || null, corregido });
    await enTransaccion((c) => anotar(c, r, `Correo con el contrato${corregido ? ' corregido' : ''}${urlPago ? ' y el enlace de pago' : ''} enviado a ${correos.destinatarios(r)}`, quien(usuario)));
  } catch (e) {
    avisos.push(`El correo al cliente no salió (${e.message}).`);
  }
  // A MiGrup. El envío es un clic explícito del equipo, así que el robot sube el
  // contrato aunque el envío AUTOMÁTICO de la landing (MIGRUP_AUTOMATICO) esté
  // apagado. Si el robot falla, queda la tarea manual. En modo prueba se simula
  // (o va con la marca «PRUEBA — NO FIRMAR» si MIGRUP_EN_PRUEBA=1), igual que en
  // la landing. 16-12-2026 («el tipo paga y se hace el contrato», Felipe): SOLO
  // si ya está pagado; si no, sube cuando pague (alPagarSubirAMigrup).
  if (r.pagado_at) {
    const firmar = deps.firmar || ((sid) => import('./firmaMigrup.js').then((m) => m.enviarAFirma(sid, { activo: true })));
    setImmediate(() => { Promise.resolve(firmar(r.id)).catch((e) => console.error(`❌ [OV] ${r.codigo}: envío a MiGrup:`, e.message)); });
  }
  return { avisos, urlPago };
}

// ---------------------------------------------------------------------------
// CORREGIR UN CONTRATO YA ENVIADO (04-12-2026): «que se permita editar el
// contrato si el cliente no lo firma aún» (Simple Pyme). Es el MISMO contrato:
// conserva su código, su pago y su factura; no se emite otra. El anterior sigue
// valiendo hasta que se presiona «Guardar y reenviar», y ahí se reemplaza de una
// vez. Queda guardado como versión anterior (es inmutable).
// ---------------------------------------------------------------------------
const exigirCorregible = (s) => {
  if (s.firmado_at || ['firmada', 'entregada', 'error'].includes(s.estado)) throw new ErrorOv('El cliente ya firmó este contrato: no se puede corregir.', 409);
  if (!corregible(s)) throw new ErrorOv('Solo se corrige un contrato enviado y todavía sin firmar.', 409);
};

/**
 * Pagado: no puede cambiar nada que ya esté en la factura, salvo que se haya
 * anulado desde el mismo panel (documentoTributario.js · anularFactura). Lo que
 * el cliente pagó por Flow no cambia nunca: es plata que entró por ese monto.
 */
const QUE_CAMBIA = { precioNeto: 'el precio', meses: 'el plazo', rutEmpresa: 'el RUT', categoriaSii: 'el tipo de cliente' };
/** Lo que cambia respecto de lo pagado/facturado: precio, plazo, RUT o tipo de cliente. */
function cambiosALaFactura(s, x) {
  const errores = {};
  const factura = s.doc_folio ? `la factura N° ${s.doc_folio}` : 'el pago';
  if (Math.round(Number(s.monto)) !== x.plan.total) errores.precioNeto = `Ya está pagado por ${pesos(s.monto)}: el precio tiene que seguir igual a ${factura}.`;
  if ((Number(s.plan_meses) || 12) !== x.meses) errores.meses = `Ya está pagado: el plazo tiene que seguir igual a ${factura}.`;
  if (s.rut_empresa_hash !== generateHash(x.datos.rutEmpresa)) errores.rutEmpresa = `Ya está pagado: el RUT tiene que seguir igual a ${factura}.`;
  if (s.tipo_cliente !== x.datos.tipoCliente || (s.categoria_sii || null) !== (x.datos.categoriaSii || null)) errores.categoriaSii = `Ya está pagado: el tipo de cliente tiene que seguir igual a ${factura}.`;
  return errores;
}
/** Pagado, con su factura emitida y vigente: lo que hay que anular para cambiar lo facturado. */
const conFacturaVigente = (s) => Boolean(s.pagado_at) && s.doc_estado === 'emitido' && Boolean(s.doc_folio) && !facturaAnulada(s);

async function exigirIgualALaFactura(c, s, x) {
  if (!s.pagado_at) return;
  if (facturaAnulada(s)) {
    if (Math.round(Number(s.monto)) !== x.plan.total && !(await pagoManualDe(c, s.id))) {
      const m = `El cliente ya pagó ${pesos(s.monto)} por Flow: el precio total tiene que seguir igual.`;
      throw new ErrorOv(m, 409, { errores: { precioNeto: m } });
    }
    return;
  }
  const errores = cambiosALaFactura(s, x);
  if (Object.keys(errores).length) throw new ErrorOv(`${Object.values(errores)[0]}${s.doc_folio ? ' Para cambiarlo, anula primero la factura.' : ''}`, 409, { errores });
}

export async function corregirContrato(organizacionId, entrada = {}, usuario, deps = {}) {
  exigirUuid(entrada.id, 'Contrato');
  const hoy = deps.hoy || hoyChile();
  const prueba = deps.modoPrueba ?? modoPrueba();
  let previo = await deLaOrganizacion(pool, organizacionId, entrada.id);
  exigirCorregible(previo);
  if (prueba && !esPruebaCodigo(previo)) throw new ErrorOv('El modo prueba está encendido: no se corrigen contratos reales.', 409);
  const x = validarContrato(entrada, { hoy });

  // CAMBIA LO FACTURADO (11-12-2026): «se puede modificar el contrato, pero si
  // cambia el monto se debe hacer una nota de crédito y volver a realizar»
  // (Felipe). Antes eran dos pasos (anular aparte y después guardar) y no se
  // encontraba: se terminaba rechazando y haciendo otro contrato. Ahora, con la
  // confirmación del administrador, el mismo «Guardar y reenviar» emite la nota
  // de crédito y la factura nueva. Todo lo que puede fallar se revisa ANTES de
  // la nota, que no se deshace.
  const cambios = conFacturaVigente(previo) ? cambiosALaFactura(previo, x) : {};
  const anular = Object.keys(cambios).length > 0;
  if (anular) {
    if (entrada.anularFactura !== true) {
      throw new ErrorOv(`Cambiaste algo que está en la factura N° ${previo.doc_folio} (${Object.keys(cambios).map((k) => QUE_CAMBIA[k]).join(', ')}). Para guardarlo se anula con una nota de crédito y se emite una nueva: confírmalo.`, 409,
        { errores: cambios, anularFactura: { folio: previo.doc_folio } });
    }
    if (usuario?.rol !== 'Administrador') throw new ErrorOv('Solo un administrador puede anular la factura para cambiar el precio, el plazo o el RUT.', 403);
    if (Math.round(Number(previo.monto)) !== x.plan.total && !(await pagoManualDe(pool, previo.id))) {
      const m = `El cliente ya pagó ${pesos(previo.monto)} por Flow: el precio total tiene que seguir igual.`;
      throw new ErrorOv(m, 409, { errores: { precioNeto: m } });
    }
    if (previo.rut_empresa_hash !== generateHash(x.datos.rutEmpresa)) await empresaDelContrato(pool, organizacionId, previo.empresa_id, x.datos.rutEmpresa);
  } else {
    await exigirIgualALaFactura(pool, previo, x);
  }
  // Si el anterior sigue por firmar en MiGrup, el robot lo anula y lo comprueba
  // (16-12-2026); si no puede, no se sigue y se pide hacerlo a mano.
  const enMigrup = await (deps.revisarMigrup || ((s, o) => import('./firmaMigrup.js').then((m) => m.exigirSinContratoVivo(s, o))))(previo, { anulado: entrada.anuladoEnMigrup === true });
  const anuladosEnMigrup = Array.isArray(enMigrup?.anulados) ? enMigrup.anulados : [];
  if (anular) {
    await (deps.anularFactura || anularFactura)(organizacionId, previo.id, usuario, { revisadoSii: entrada.revisadoSii === true, ...(deps.nota || {}) });
    previo = await deLaOrganizacion(pool, organizacionId, entrada.id);
    await exigirIgualALaFactura(pool, previo, x);
  }

  const r = await enTransaccion(async (c) => {
    let s = await deLaOrganizacion(c, organizacionId, entrada.id, { bloquear: true });
    exigirCorregible(s);
    // Entre la revisión y ahora pudo subirse a MiGrup o pagarse.
    if (s.estado !== previo.estado || s.migrup_estado !== previo.migrup_estado || s.migrup_id !== previo.migrup_id) {
      throw new ErrorOv('El contrato cambió mientras lo corregías. Ábrelo de nuevo y repite el cambio.', 409);
    }
    await exigirIgualALaFactura(c, s, x);
    if (!s.pagado_at && s.pago_flow_id) {
      const { rows: [p] } = await c.query('SELECT estado FROM pago_flow WHERE id = $1', [s.pago_flow_id]);
      if (p?.estado === 'pagado') throw new ErrorOv('Flow acaba de confirmar el pago de este contrato. Espera unos minutos y vuelve a intentar.', 409);
    }
    // Con el mismo RUT ya se validó al crearlo, y la factura pudo dejar ese RUT en otra ficha.
    if (s.rut_empresa_hash !== generateHash(x.datos.rutEmpresa)) await empresaDelContrato(c, organizacionId, s.empresa_id, x.datos.rutEmpresa);

    const { pdf, sha256, version } = await generarContratoPdf({
      ...x.datos, meses: x.meses, precioNeto: x.precioNeto, acuerdos: x.acuerdos, folio: s.codigo, conPoder: x.conPoder,
      fechaContrato: hoy, inicioVigencia: x.inicio, finVigencia: x.fin,
    });
    const n = await siguienteVersion(c, s.id, 'aceptado');
    await c.query(
      `INSERT INTO ov_documento (solicitud_id, tipo, version, contrato_version, fecha_contrato, sha256, contenido, tamano, vigente, creado_por)
       VALUES ($1, 'aceptado', $2, $3, $4::date, $5, $6, $7, true, $8)`,
      [s.id, n, version, hoy, sha256, pdf, pdf.length, usuario?.nombre || 'Equipo']);

    const doc = documentoTributario({ tipoCliente: x.datos.tipoCliente, categoriaSii: x.datos.categoriaSii });
    const campos = {
      ...(await camposDeDatos(c, x.datos)),
      correo: x.datos.repCorreo, monto: x.plan.total, plan_meses: x.meses, precio_neto: x.precioNeto,
      acuerdos_especiales: x.acuerdos || null, motivo: x.motivo,
      ...(await tieneColumnasContratoNuevo(c) ? { con_poder: x.conPoder } : {}),
      contrato_version: version, fecha_contrato: hoy, inicio_vigencia: x.inicio, fin_vigencia: x.fin,
      aceptado_at: new Date(), aceptado_ua: `Equipo: ${usuario?.nombre || '—'}`.slice(0, 500),
      // Pagado: la factura queda como está (es lo que evita emitir otra), salvo
      // que se haya anulado: ahí sale la nueva con los datos corregidos.
      ...(facturaAnulada(s) ? { doc_tipo: doc, doc_estado: doc === 'factura' ? 'pendiente' : 'tarea_manual', doc_error: null }
        : s.pagado_at ? {} : { doc_tipo: doc, doc_estado: doc === 'factura' ? null : 'tarea_manual' }),
      migrup_estado: 'pendiente', migrup_id: null, migrup_error: null, migrup_intentos: 0, migrup_tomado_at: null, migrup_enviado_at: null,
    };
    const detalle = `Contrato corregido antes de la firma del cliente (versión ${n}, sha256 ${sha256.slice(0, 12)}…): reemplaza al anterior`;
    const tareaVieja = s.tarea_id;
    if (anuladosEnMigrup.length) await anotar(c, s, `Anulado en MiGrup por el sistema antes de corregir: ${anuladosEnMigrup.join(', ')}. Queda «Cancelado» allá.`, quien(usuario));
    if (s.estado === 'en_firma') s = await transicionar(c, s, 'aceptada', { ...quien(usuario), detalle, campos });
    else { s = await actualizar(c, s.id, campos); await anotar(c, s, detalle, quien(usuario)); }
    if (tareaVieja) await c.query(`UPDATE tarea SET estado = 'cancelada' WHERE id = $1 AND estado NOT IN ('completada', 'cancelada')`, [tareaVieja]);
    // Sin pagar: el corregido sube a MiGrup cuando pague; la tarea sale ahí.
    if (!s.pagado_at) {
      await anotar(c, s, 'El contrato corregido sube a MiGrup para firmar cuando llegue el pago.', quien(usuario));
      return actualizar(c, s.id, { tarea_id: null });
    }
    return actualizar(c, s.id, { tarea_id: await tareaDeMigrup(c, s, usuario, hoy, { corregido: true }) });
  });

  const { avisos, urlPago } = await entregarAlCliente(r, usuario, deps, { corregido: true });
  const facturaNueva = facturaAnulada(previo) && r.doc_estado === 'pendiente';
  if (facturaNueva) {
    const emitir = deps.emitir || ((sid) => import('./documentoTributario.js').then((m) => m.emitirDocumento(sid)));
    setImmediate(() => { Promise.resolve(emitir(r.id)).catch((e) => console.error(`❌ [OV] ${r.codigo}: factura nueva:`, e.message)); });
  }
  if (r.pagado_at && Math.round(Number(previo.monto)) !== Math.round(Number(r.monto))) {
    avisos.push(`La transferencia estaba registrada por ${pesos(previo.monto)} y la factura nueva sale por ${pesos(r.monto)}: revisa que sea lo que pagó el cliente.`);
  }
  if (!r.pagado_at && previo.pago_flow_id && Math.round(Number(previo.monto)) !== Math.round(Number(r.monto))) {
    avisos.push(`Cambió el precio: el enlace de pago anterior (${pesos(previo.monto)}) sigue cobrable. Anúlalo en el panel de Flow.`);
  }
  if (anuladosEnMigrup.length) avisos.push(`El contrato anterior quedó anulado en MiGrup (${anuladosEnMigrup.join(', ')}).`);
  await avisarEquipo(organizacionId, {
    titulo: `Oficina virtual ${r.codigo}: contrato corregido y reenviado a ${r.razon_social}`,
    descripcion: facturaNueva ? 'La factura anterior se anuló y se está emitiendo la nueva. Falta la firma en MiGrup.' : r.pagado_at ? 'Ya estaba pagado: no se emite otra factura. Falta la firma en MiGrup.' : `Para pagar ${pesos(r.monto)}. Cuando pague, el contrato sube solo a MiGrup para firmar.`, solicitudId: r.id,
  }).catch(() => {});
  return { contrato: await verContrato(organizacionId, r.id), avisos, urlPago };
}

/** Vuelve a mandar el contrato al cliente (y crea el enlace de pago si falta). */
export async function reenviarContrato(organizacionId, id, usuario, deps = {}) {
  const s = await deLaOrganizacion(pool, organizacionId, id);
  if (!['aceptada', 'en_firma', 'firmada'].includes(s.estado)) throw new ErrorOv('Solo se reenvía un contrato enviado y todavía sin cerrar.', 409);
  let urlPago = null;
  if (!s.pagado_at && !esPruebaCodigo(s)) {
    const enlace = await (deps.crearEnlace || pf.crearEnlace)({
      organizacionId, origen: 'oficina_virtual', empresaId: s.empresa_id,
      asunto: `Oficina virtual Simple Pyme · ${s.motivo === 'renovacion' ? 'renovación ' : ''}${planOv(s.plan_meses)?.plazoLargo || ''} · ${s.codigo}`,
      monto: Number(s.monto), email: s.rep_correo || s.correo, detalle: { ovSolicitud: s.id }, creadoPor: usuario?.usuarioId || null,
    });
    urlPago = enlace.enlace;
    if (s.pago_flow_id !== enlace.pago.id) await enTransaccion((c) => actualizar(c, s.id, { pago_flow_id: enlace.pago.id }));
  }
  const { rows: [aceptado] } = await pool.query(
    `SELECT contenido FROM ov_documento WHERE solicitud_id = $1 AND tipo = 'aceptado' ORDER BY version DESC LIMIT 1`, [s.id]);
  await (deps.correo || correos.correoContratoEquipo)(s, { urlPago, pdf: aceptado?.contenido || null });
  await enTransaccion((c) => anotar(c, s, `Contrato reenviado al cliente${urlPago ? ' con el enlace de pago' : ''}`, quien(usuario)));
  return { contrato: await verContrato(organizacionId, s.id), urlPago };
}
const esPruebaCodigo = (s) => /^PRUEBA-/.test(String(s?.codigo || ''));

// Para que el enlace del cliente (Flow vuelve a su solicitud) siga funcionando.
export const enlaceCliente = (s) => { const t = tokenDe(s); return t ? correos.enlaceSolicitud(t) : null; };
